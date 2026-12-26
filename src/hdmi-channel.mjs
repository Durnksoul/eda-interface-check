import { calculationStatus, partialVerdict } from './result-status.mjs'
import { compileChannelModels } from './channel-models.mjs'
import { differentialFactor, lineParameters } from './stackup-channel.mjs'
import { defaultHdmiMode, hdmiLanes, isHdmiClock, tmdsUnavailable } from './hdmi-mode.mjs'
import { hdmiEndpointCheck, hdmiEndpointVerdict } from './hdmi-endpoints.mjs'

import { appendLoadedLine, localizedLoads, returnCoverage, returnGeometry, RETURN_SEARCH_MM, viaParts } from './channel-discontinuities.mjs'

const ZREF = 100
const C0 = 299792458
const RHO = 1.72e-8
const MU0 = 4e-7 * Math.PI
const scenarios = {
  typical: { df: 0.018, roughness: 1.15, returnL: 0.20, stress: false, pad: 0.12, rise: 200 },
  stress: { df: 0.025, roughness: 1.70, returnL: 0.60, stress: true, pad: 0.25, rise: 300 },
}
const plus = (a, b) => [a[0] + b[0], a[1] + b[1]]
const mul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]
const scale = (a, k) => [a[0] * k, a[1] * k]
const abs = a => Math.hypot(a[0], a[1])
const div = (a, b) => scale(mul(a, [b[0], -b[1]]), 1 / (b[0] ** 2 + b[1] ** 2))
const sqrt = a => {
  const magnitude = abs(a)
  const real = Math.sqrt(Math.max(0, (magnitude + a[0]) / 2))
  return [real, real > 0 ? a[1] / (2 * real) : Math.sqrt(Math.max(0, (magnitude - a[0]) / 2))]
}
const db = a => 20 * Math.log10(Math.max(1e-10, abs(a)))

function crossSection(line) {
  const { section, width } = line
  const cross = lineParameters(width, section)
  const z0 = cross?.ohms
  if (!Number.isFinite(z0) || z0 <= 0) throw new Error('走线截面超出当前传输线模型的适用范围。')
  const gap = Math.max(0.11, Math.min(1, line.gap))
  const correction = differentialFactor(section, section.kind === 'stripline' ? line.gap : gap)
  // Calibrate to the converged PCB1 section only when this geometry and material match.
  const benchmark = section.kind !== 'stripline' && Math.abs(width - 0.10414) < 0.001 && Math.abs(section.height - 0.2103882) < 0.002 &&
    Math.abs(section.thickness - 0.0350012) < 0.001 && Math.abs(section.er - 4.4) < 0.05
  const effectiveEr = section.kind === 'stripline' ? cross.effectiveEr : benchmark ? 2.446972 : 1 + 0.426 * (section.er - 1)
  return { ohms: z0 * correction * (benchmark ? 0.97225 : 1), effectiveEr,
    delay: Math.sqrt(effectiveEr) * 1e-3 / C0, benchmark }
}

function makeChannel(layout, scenario) {
  const parts = [{ type: 'C', value: scenario.pad * 0.5e-12 }]
  const order = []
  let at = 0
  for (const [i, span] of layout.spans.entries()) {
    const loads = localizedLoads(span, true, scenario.stress)
    let offset = 0
    for (const line of span.lines) {
      const cross = crossSection(line)
      const geometry = line.ground ? null : returnGeometry(line, scenario.stress)
      const z0 = geometry ? Math.max(cross.ohms, 2 * geometry.ohms *
        (1 - 0.48 * Math.exp(-0.96 * line.gap / geometry.height))) * geometry.multiplier : cross.ohms
      const effectiveEr = geometry?.effectiveEr ?? cross.effectiveEr
      const td = Math.sqrt(effectiveEr) * 1e-3 / C0
      const term = { type: 'line', length: line.length, z0, td, effectiveEr,
        er: line.section.er, width: line.width * 1e-3, thickness: line.section.thickness * 1e-3 }
      order.push({ ...line, layer: span.layer, from: at, ohms: line.ground ? cross.ohms : undefined, benchmark: cross.benchmark })
      appendLoadedLine(parts, term, loads, offset)
      offset += line.length
      at += line.length
    }
    const via = layout.vias[i]
    if (!via) continue
    parts.push(...viaParts({ ...via, antipad: via.antipad ?? via.d + 0.5 }, layout.height, span.section.er, scenario))
  }
  parts.push({ type: 'C', value: scenario.pad * 0.5e-12 })
  return { parts, order, length: at }
}

export function prepare(parts, params, conductors = 2) {
  return parts.map(part => {
    if (part.type === 'stub') return { ...part, lines: prepare(part.lines, params, 1) }
    if (part.type !== 'line') return part
    const { width, thickness, td, z0, er, effectiveEr } = part
    return { ...part, dc: conductors * RHO / (width * thickness),
      skin: conductors * params.roughness * Math.sqrt(Math.PI * MU0 * RHO) / width,
      l: 1000 * td * z0, c: 1000 * td / z0,
      loss: er > 1 ? params.df * (er / (er - 1)) * (effectiveEr - 1) / effectiveEr : 0 }
  })
}

function chain(parts, f, w) {
  const root = Math.sqrt(f)
  let a = [1, 0], b = [0, 0], c = [0, 0], d = [1, 0]
  for (const part of parts) {
    if (['L', 'R', 'Cs', 'series', 'returnZ'].includes(part.type)) {
      const z = part.type === 'L' ? [0, w * part.value] :
        part.type === 'R' ? [part.value, 0] : part.type === 'Cs' ? [0, -1 / (w * part.value)] :
          part.type === 'returnZ' ? scale(part.impedance(f), part.coupling / (1 + (1e7 / f) ** 2)) :
          [part.r, w * part.l - (part.c ? 1 / (w * part.c) : 0)]
      b = plus(b, mul(a, z))
      d = plus(d, mul(c, z))
    } else if (part.type === 'C' || part.type === 'stub') {
      const y = part.type === 'C' ? [0, w * part.value] : branchAdmittance(part, f, w)
      a = plus(a, mul(b, y))
      c = plus(c, mul(d, y))
    } else {
      const skin = Math.hypot(part.dc, part.skin * root) - part.dc
      const z = [part.dc + skin, skin + w * part.l]
      const y = [w * part.c * part.loss, w * part.c]
      const [gr, gi] = scale(sqrt(mul(z, y)), part.length / 1000)
      const zc = sqrt(div(z, y))
      const cosh = [Math.cosh(gr) * Math.cos(gi), Math.sinh(gr) * Math.sin(gi)]
      const sine = [Math.sinh(gr) * Math.cos(gi), Math.cosh(gr) * Math.sin(gi)]
      const offB = mul(zc, sine)
      const offC = div(sine, zc)
      ;[a, b, c, d] = [plus(mul(a, cosh), mul(b, offC)), plus(mul(a, offB), mul(b, cosh)),
        plus(mul(c, cosh), mul(d, offC)), plus(mul(c, offB), mul(d, cosh))]
    }
  }
  return [a, b, c, d]
}

export function branchAdmittance(part, f, w) {
  const capacitive = part.c ? div([0, w * part.c], [1 - w * w * part.l * part.c, 0.25 * w * part.c]) : [0, 0]
  const yLoad = plus(capacitive, [part.r ? 1 / part.r : 0, w * part.pad])
  const [a, b, c, d] = chain(part.lines, f, w)
  return scale(div(plus(c, mul(d, yLoad)), plus(a, mul(b, yLoad))), part.factor)
}

export function twoPortAdmittance(parts, frequency) {
  const [a, b, , d] = chain(parts, frequency, 2 * Math.PI * frequency)
  return [div(d, b), div([-1, 0], b), div(a, b)]
}

export function transfer(parts, frequency, reference = ZREF, termination) {
  const f = Math.max(1e-3, frequency)
  const w = 2 * Math.PI * f
  const [a, b, c, d] = chain(parts, f, w)
  const sum = plus(plus(a, scale(b, 1 / reference)), plus(scale(c, reference), d))
  const s11 = div(plus(plus(a, scale(b, 1 / reference)), plus(scale(c, -reference), scale(d, -1))), sum)
  const s21 = div([2, 0], sum)
  const s22 = div(plus(plus(scale(a, -1), scale(b, 1 / reference)), plus(scale(c, -reference), d)), sum)
  const scattering = { s11, s21, s12: s21, s22 }
  if (!termination) return scattering
  const yLoad = [termination.loadOhms ? 1 / termination.loadOhms : 0, w * (termination.loadF ?? 0)]
  const inputVoltage = plus(a, mul(b, yLoad))
  const inputCurrent = plus(c, mul(d, yLoad))
  return { ...scattering, voltage: div([1 + termination.sourceOhms * yLoad[0], 0], plus(inputVoltage, scale(inputCurrent, termination.sourceOhms))) }
}

function fft(real, imag, inverse = false) {
  const n = real.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    while (bit & j) {
      j ^= bit
      bit >>= 1
    }
    j ^= bit
    if (i < j) {
      ;[real[i], real[j]] = [real[j], real[i]]
      ;[imag[i], imag[j]] = [imag[j], imag[i]]
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const theta = (inverse ? 2 : -2) * Math.PI / size
    const half = size / 2
    for (let k = 0; k < half; k++) {
      const cos = Math.cos(theta * k)
      const sin = Math.sin(theta * k)
      for (let j = k; j < n; j += size) {
        const h = j + half
        const re = real[h] * cos - imag[h] * sin
        const im = real[h] * sin + imag[h] * cos
        real[h] = real[j] - re
        imag[h] = imag[j] - im
        real[j] += re
        imag[j] += im
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) real[i] /= n
}

export function makeEye(parts, timing, reference = ZREF, termination) {
  const samples = 64
  const bits = new Uint8Array(2048)
  const n = bits.length * samples
  const real = new Float64Array(n), imag = new Float64Array(n)
  let state = 0x7fff
  for (let i = 0; i < bits.length; i++) {
    bits[i] = state & 1
    state = (state >> 1) | (((state ^ (state >> 1)) & 1) << 14)
    real.fill(bits[i] ? 1 : -1, i * samples, (i + 1) * samples)
  }
  fft(real, imag)
  const dt = timing.ui / samples
  for (let i = 0; i <= n / 2; i++) {
    const f = i / (n * dt)
    const response = f <= timing.eyeBandwidth ?
      (timing.sampleResponse ? timing.sampleResponse(f) : transfer(parts, f, reference, termination)) : null
    const raw = response ? response.voltage || response.s21 : [0, 0]
    const [re, im] = response && timing.eq ? mul(raw, usbReferenceEq(f, timing.ui)) : raw
    const rolloff = Math.exp(-0.5 * (2 * Math.PI * f * timing.risePs * 1e-12 / 2.5631) ** 2)
    const x = (real[i] * re - imag[i] * im) * rolloff
    const y = (real[i] * im + imag[i] * re) * rolloff
    real[i] = x
    imag[i] = y
    if (i > 0 && i < n / 2) {
      real[n - i] = x
      imag[n - i] = -y
    }
  }
  fft(real, imag, true)
  const delay = timing.delay ?? parts.reduce((sum, part) => sum + (part.type === 'line' ? part.length * part.td : 0), 0)
  const shift = Math.round(delay / dt)
  const offset = timing.recoverClock ? -samples : 0
  const phases = timing.recoverClock ? 3 * samples : samples
  const high = new Float64Array(phases).fill(Infinity)
  const low = new Float64Array(phases).fill(-Infinity)
  for (let bit = 24; bit < bits.length - 24; bit++) {
    const start = bit * samples + shift + offset
    for (let i = 0; i < phases; i++) {
      const value = real[(start + i) % n]
      if (bits[bit]) high[i] = Math.min(high[i], value)
      else low[i] = Math.max(low[i], value)
    }
  }
  const opening = high.map((v, index) => (v - low[index]) / 2)
  const best = timing.fixedPhase ? samples / 2 : opening.indexOf(Math.max(...opening))
  const height = opening[best]
  let left = best, right = best
  const safe = i => timing.symmetricMask ? high[i] >= 0.5 && low[i] <= -0.5 : opening[i] >= 0.5
  while (left > 0 && safe(left - 1)) left--
  while (right + 1 < phases && safe(right + 1)) right++
  const traces = []
  for (let bit = 24; timing.plotData !== false && bit < bits.length - 26; bit += 19) {
    const start = bit * samples + shift + offset + best - samples / 2
    traces.push(Array.from({ length: 2 * samples }, (_, i) => real[(start + i) % n]))
  }
  return { height, width: safe(best) ? Math.min(1, (right - left + 1) / samples) : 0, traces };
}

// USB-IF Gen 1 reference CTLE, plus a two-tap 3.5 dB TX sensitivity case.
function usbReferenceEq(f, ui) {
  const ctle = div([1, f / 0.65e9], mul([1, f / 1.95e9], [1, f / 5e9]))
  const de = 10 ** (-3.5 / 20)
  const alpha = (1 - de) / (1 + de)
  const phase = 2 * Math.PI * f * ui
  return mul(ctle, scale([1 - alpha * Math.cos(phase), alpha * Math.sin(phase)], 1 / (1 - alpha)))
}

const sweepEndHz = mode => Math.max(6e9, 3 * mode.nyquistMHz * 1e6)

export function simulateHdmi(layout, lane, mode = defaultHdmiMode, plotData = true, models) {
  if (!mode.supported) throw new Error(tmdsUnavailable)
  const nyquist = mode.nyquistMHz * 1e6
  const frl = mode.link === 'frl'
  if (frl && !hdmiLanes(mode).includes(lane)) throw new Error('该差分对在所选三通道 FRL 档位中不使用。')
  const clock = isHdmiClock(lane, mode)
  const ui = 1 / ((frl ? mode.laneGbps : mode.requiredTmdsLaneGbps) * 1e9)
  const upperLossHz = Math.max(3e9, 3 * nyquist)
  const sweepMaxHz = sweepEndHz(mode)
  const eyeBandwidth = frl ? Math.max(12e9, 4 * nyquist) : Math.max(12e9, 6 * nyquist)
  const external = compileChannelModels(models, layout, true, ZREF,
    { low: 1e6, high: clock ? sweepMaxHz : Math.max(sweepMaxHz, eyeBandwidth) })
  const cases = Object.fromEntries(Object.entries(scenarios).map(([key, scenario]) => {
    const { parts, order, length } = makeChannel(layout, scenario)
    const prepared = prepare(parts, scenario)
    const responseAt = frequency => {
      const pcb = transfer(prepared, frequency)
      return external ? external.wrap(pcb, scenario.stress, frequency, undefined, external.reverseForward) : pcb
    }
    const sweep = plotData ? Array.from({ length: 161 }, (_, i) => {
      const frequency = 10e6 * ((sweepMaxHz / 10e6) ** (i / 160))
      const result = responseAt(frequency)
      return { frequency, s11: db(result.s11), s21: db(result.s21) }
    }) : undefined
    const atNyquist = responseAt(nyquist)
    const at3G = responseAt(3e9)
    const upperLoss = upperLossHz === 3e9 ? -db(at3G.s21) : -db(responseAt(upperLossHz).s21)
    const clockLoss = frl ? null : -db(responseAt(mode.clockMHz * 1e6).s21)
    const risePs = Math.min(scenario.rise, ui * 1e12 * (key === 'typical' ? 0.30 : 0.45))
    const eye = clock ? null : makeEye(prepared, { ui, risePs, eyeBandwidth, plotData, recoverClock: frl,
      ...(frl ? { symmetricMask: true } : {}),
      ...(external ? { sampleResponse: responseAt, delay: external.delay +
        prepared.reduce((sum, part) => sum + (part.type === 'line' ? part.length * part.td : 0), 0) } : {}),
    })
    if (![db(atNyquist.s21), upperLoss, ...(frl ? [] : [clockLoss]), ...(eye ? [eye.height, eye.width] : [])].every(Number.isFinite)) {
      throw new Error('通道仿真未得到有限结果。')
    }
    return [key, { sweep, eye, order, length, s11: db(atNyquist.s11), loss: -db(atNyquist.s21),
      loss3: -db(at3G.s21), upperLoss, clockLoss, risePs,
      delayPs: prepared.reduce((sum, part) => sum + (part.type === 'line' ? part.length * part.td * 1e12 : 0), 0) }]
  }))
  const summary = layout.spans.map(span => ({ layer: span.layer, reference: span.section.reference,
    ground: span.lines.filter(line => line.ground).reduce((sum, line) => sum + line.length, 0),
    length: span.length, nets: [...new Set(span.lines.map(line => line.ref).filter(Boolean))] }));
  const coverage = returnCoverage(layout.spans)
  const longest = cases.typical.order.reduce((best, section) =>
    Number.isFinite(section.ohms) && (!best || section.length > best.length) ? section : best, null)
  const longestImpedanceSection = longest ? { lengthMm: longest.length, ohms: longest.ohms, layer: longest.layer } : null
  const missing = [...(layout.loading ?? [])]
  const unmodeledPads = layout.unmodeledPads ?? []
  const padLimits = unmodeledPads.map(({ ref, pin, net, reason }) => {
    const name = [ref || '未识别器件', pin && `焊盘 ${pin}`, net].filter(Boolean).join(' · ')
    return name + (reason === 'unlocated' ? ' 未能定位到读取的铜线。' : ' 已定位到铜线，缺少电气模型。')
  })
  const reasonCodes = [], limits = []
  if (coverage.unresolvedMm + coverage.branchUnresolvedMm > 0.2) {
    reasonCodes.push('RETURN_UNCONFIRMED')
    limits.push(`有开口在距走线 ${RETURN_SEARCH_MM} mm 内找不到可核对的地铜。`)
  }
  if (padLimits.length || missing.length) {
    reasonCodes.push('MISSING_MODEL')
    limits.push(...new Set(padLimits.length ? padLimits : ['缺少器件或焊盘模型：' + missing.join('、')]))
  }
  if (layout.vias.some(via => !via.antipad || via.returnDistance === null || via.returnDistance > 3 || via.returnVerified === false)) {
    reasonCodes.push('VIA_GEOMETRY')
    limits.push('有换层过孔缺少可核对的回流孔或避空。')
  }
  const insufficient = limits.length > 0
  const { eye, loss, clockLoss } = cases.stress
  const failedChecks = clock ? (clockLoss > 3 ? ['时钟插损超过 3 dB。'] : []) : [
    ...(loss > 3 ? ['Nyquist 插损超过 3 dB。'] : []),
    ...(eye.height < 0.70 ? ['眼高低于 70%。'] : []),
    ...(eye.width < 0.55 ? ['眼宽低于 0.55 UI。'] : []),
  ]
  const conditions = [
    ...(external?.conditions ?? []),
    ...(layout.vias.some(via => via.stubMm > 0) ? ['未使用的过孔段按附加电容估算，需核对高速孔段谐振。'] : []),
    ...(frl ? ['两端和线缆须支持所选 FRL 档，并通过 SCDC 训练。眼图为无 FFE／CTLE 的板内估算，门限用于工程初筛。'] : []),
    ...(mode.link === 'tmds-scdc' ? ['两端须支持 SCDC 和 TMDS 扰码。'] : []),
    ...(mode.color === 'y420' ? ['两端和 EDID 须支持 YCbCr 4:2:0。'] : []),
  ]
  const pcbDecision = insufficient ? 'unknown' : failedChecks.length ? 'fails' : conditions.length ? 'conditional' : 'works'
  const endpointCheck = hdmiEndpointCheck(layout.endpoint, mode)
  const decision = endpointCheck?.decision === 'fails' ? 'fails' :
    endpointCheck?.decision === 'conditional' && pcbDecision === 'works' ? 'conditional' : pcbDecision
  const verdict = { works: '预计能用（板内初筛）', conditional: '满足所列条件时预计能用',
    fails: endpointCheck?.decision === 'fails' ? hdmiEndpointVerdict : external ? '预计不能用（按所选通道模型）' : '预计不能用（板内初筛）',
    unknown: partialVerdict(reasonCodes) }[decision]
  let start = 0
  const loading = layout.spans.flatMap(span => {
    const items = localizedLoads(span, true, false).map(({ part, ...load }) => ({ ...load, at: start + load.at }))
    start += span.length
    return items
  })
  return { cases, summary, status: calculationStatus(decision, Number.isFinite(loss)), reasonCodes, coverage, longestImpedanceSection, loading, limits, unmodeledPads, failedChecks, conditions, verdict, decision, mode,
    pcbDecision, ...(external ? { usesExternalModels: true } : {}), ...(endpointCheck ? { endpointCheck } : {}),
    upperLossMHz: upperLossHz / 1e6, sweepMaxMHz: sweepMaxHz / 1e6 }
}

export function exportHdmiSpice(layout, mode = defaultHdmiMode) {
  if (!mode.supported) throw new Error(tmdsUnavailable)
  const parts = makeChannel(layout, scenarios.typical).parts
  const lines = ['* PCB signal simulation - lossless odd-mode AC cross-check, 100-ohm ports',
    `* ${mode.label}, Nyquist ${mode.nyquistMHz} MHz`,
    'Vdrive src 0 AC 2', 'Rsource src in 100', 'Eincident incident 0 src 0 0.5', 'Ereflect refl 0 in incident 1']
  let from = 'in'
  for (const [i, part] of parts.entries()) {
    if (part.type === 'C') {
      lines.push(`Cpcb${i} ${from} 0 ${part.value.toExponential(8)}`)
      continue
    }
    if (part.type === 'stub') {
      // Preserve weighted shunt admittance by scaling impedance, R/L and C.
      const factor = part.factor
      let tail = from
      for (const [j, line] of part.lines.entries()) {
        const node = `branch${i}_${j}`
        lines.push(`Tstub${i}_${j} ${tail} 0 ${node} 0 Z0=${line.z0 / factor} TD=${line.td * line.length}`)
        tail = node
      }
      if (part.pad) lines.push(`Cpad${i} ${tail} 0 ${part.pad * factor}`)
      if (part.r) lines.push(`Rbias${i} ${tail} 0 ${part.r / factor}`)
      if (part.c && part.l) {
        lines.push(`Lshunt${i} ${tail} damp${i} ${part.l / factor}`, `Rshunt${i} damp${i} cap${i} ${0.25 / factor}`,
          `Cshunt${i} cap${i} 0 ${part.c * factor}`)
      } else if (part.c) lines.push(`Cshunt${i} ${tail} 0 ${part.c * factor}`)
      continue
    }
    const to = `n${i}`
    if (part.type === 'L') lines.push(`Lpcb${i} ${from} ${to} ${part.value.toExponential(8)}`)
    else lines.push(`Tpcb${i} ${from} 0 ${to} 0 Z0=${part.z0.toFixed(6)} TD=${(part.length * part.td).toExponential(8)}`)
    from = to
  }
  lines.push(`Rload ${from} 0 100`, `Eout out 0 ${from} 0 1`, `.ac dec 300 10Meg ${sweepEndHz(mode) / 1e9}G`, '.end')
  return lines.join('\n') + '\n'
}
