import { arcTracks, indexReferencePlanes, MIL, planeAt } from './hdmi-layout.mjs'
import { isPowerReference } from './channel-discontinuities.mjs'
import { isGroundNet, isSupply } from './signal-components.mjs'
import { channelSection, differentialFactor, lineParameters, sectionReferences, copperLayerSpan } from './stackup-channel.mjs'

const C_MM_PER_PS = 0.299792458
const within = (value, min, max) => Math.min(max, Math.max(min, value))
const along = ({ a, b }, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
const mag = ([x, y]) => Math.hypot(x, y)
const dot = ([x, y], [a, b]) => x * a + y * b
const sub = ([x, y], [a, b]) => [x - a, y - b]
const loc = (segment, fraction) => ({ layer: segment.layer, pointMm: along(segment, fraction), primitiveIds: [segment.id].filter(Boolean) })
const pause = () => new Promise(resolve => setTimeout(resolve, 0))

export async function readBoardRouting(api) {
  const traces = await Promise.all([
    api.pcb_PrimitiveLine.getAll(), api.pcb_PrimitiveArc.getAll(), api.pcb_PrimitiveVia.getAll(),
  ])
  if (!traces.every(Array.isArray)) throw new Error('客户端没有返回完整的直线、圆弧和过孔列表。')
  const [lines, arcs, vias] = traces
  const byNet = new Map()
  let unnamed = 0
  for (const [items, kind] of [[lines, 'line'], [arcs, 'arc'], [vias, 'via']]) for (const item of items) {
    const net = item.getState_Net()
    if (!net) { unnamed++; continue }
    if (!byNet.has(net)) byNet.set(net, { segments: [], vias: [], unavailable: 0, readErrors: new Set() })
    const group = byNet.get(net)
    try {
      const id = item.getState_PrimitiveId()
      if (kind === 'via') {
        const pointMm = [item.getState_X() * MIL, item.getState_Y() * MIL]
        if (!pointMm.every(Number.isFinite)) throw new Error('无效过孔位置')
        group.vias.push({ id, pointMm })
        continue
      }
      const a = [item.getState_StartX(), item.getState_StartY()], b = [item.getState_EndX(), item.getState_EndY()]
      const layer = item.getState_Layer(), width = item.getState_LineWidth()
      if (![...a, ...b, width].every(Number.isFinite) || !(width > 0) || !Number.isInteger(layer)) {
        throw new Error('无效走线几何')
      }
      const pieces = kind === 'line' ? [{ a, b, layer, width }] : arcTracks({
        startX: a[0], startY: a[1], endX: b[0], endY: b[1], layerId: layer, width, arcAngle: item.getState_ArcAngle(),
      })
      for (const piece of pieces) {
        const length = mag(sub(piece.b, piece.a)) * MIL
        if (!(length > 0)) { group.unavailable++; group.readErrors.add('线段长度无效'); continue }
        group.segments.push({ id, net, layer, width: width * MIL, length,
          a: piece.a.map(value => value * MIL), b: piece.b.map(value => value * MIL) })
      }
    } catch (error) {
      group.unavailable++
      group.readErrors.add(kind + ' · ' + String(error?.message ?? error))
    }
  }
  return { byNet, unnamed }
}

function addIssue(item, issue) {
  item.risk = Math.max(item.risk, issue.score)
  item.issueCount++
  item.issues.push(issue)
  item.issues.sort((a, b) => b.score - a.score)
  // Group nearby findings so a long segmented trace cannot hide separate hotspots.
  const key = value => [value.kind, value.neighbor, value.where.layer ?? value.where.layers.join('/'),
    ...value.where.pointMm.map(axis => Math.floor(axis / 2))].join(':')
  const kept = new Set()
  item.issues = item.issues.filter(value => !kept.has(key(value)) && kept.add(key(value))).slice(0, 12)
}

function assumptions(net, candidate, getMode) {
  const mode = candidate && getMode(candidate)
  if (mode) {
    const edgePs = mode.edgePs?.[0] ?? (mode.rateMHz ? Math.min(500, 300000 / mode.rateMHz) : 500)
    const target = candidate.nets.length === 1 && mode.id !== 'edge' ? mode.targetOhms : null
    return { edgePs, from: mode.label, target }
  }
  if (/(?:^|[_-])(?:I2C|SCL|SDA)(?:$|\d|[_-])/i.test(net)) return { edgePs: 1000, from: 'I²C，假设 1 ns 边沿' }
  return { edgePs: 500, from: '未读到驱动器边沿，按 0.5 ns 筛查' }
}

function measureLine(segment, section, planeLayers) {
  const parameters = lineParameters(segment.width, section)
  const refs = sectionReferences(section)
  const step = Math.min(0.5, Math.max(0.1, (section.height || 0.5) / 2))
  const count = Math.ceil(segment.length / step)
  const referenceAvailable = refs.length > 0 && refs.every(id => planeLayers.get(id)?.length)
  let missing = 0, at = null, reference = '', opening = false
  let run = 0, worstRun = 0, worstAt = null
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count
    const point = along(segment, t).map(value => value / MIL)
    const nets = refs.map(id => planeAt(planeLayers.get(id) ?? [], point))
    if (nets.length && nets.every(net => net === nets[0] && isGroundNet(net))) {
      run = 0
      continue
    }
    missing++
    if (at === null) at = t
    run++
    if (run > worstRun) {
      worstRun = run
      worstAt = t - (run - 1) / (2 * count)
      reference = nets.filter(Boolean).join(' / ')
      opening = referenceAvailable && nets.some(net => !net)
    }
  }
  return { parameters, uncoveredMm: missing * segment.length / count, runMm: worstRun * segment.length / count,
    at: worstAt ?? at, reference, opening, referenceAvailable, stepMm: segment.length / count }
}

// Geometry-only sweeps. Do not treat a local improvement as a routed solution.
export function clearanceSweep(start, height, evaluate, limit) {
  const history = [0, 0.25, 0.5, 1, 1.5, 2, 3, 4].map(k => {
    const gap = start + k * height
    return { gap, value: evaluate(gap) }
  })
  const target = Math.min(limit, history[0].value * 0.75)
  const best = history.slice(1).find(row => row.value <= target) ?? history.at(-1)
  return { spacingMm: best.gap, before: history[0].value, after: best.value, history, target, reached: best.value <= target }
}

// Check the local copper corridor, not just the Euclidean distance to a via.
// This cannot establish global DC connectivity or barrel/plane thermal relief.
export function inspectStitch(point, refs, grounds, layers) {
  const ranked = []
  let nearest = null
  for (const p of grounds) {
    const distance = mag(sub(point,p))
    if (nearest == null || distance < nearest) nearest = distance
    if (distance <= 5) ranked.push({p, distance})
  }
  ranked.sort((a,b)=>a.distance-b.distance)
  const candidates = ranked.slice(0,16)
  for (const {p,distance} of candidates) {
    const count = Math.max(3,Math.ceil(distance/0.15))
    const samples = []
    for (let i=1; i<count; i++) {
      const at = along({a:point,b:p},i/count).map(v=>v/MIL)
      samples.push(refs.map(id=>planeAt(layers.get(id) ?? [],at)))
    }
    const ground = samples[0][0]
    if (refs.length && ground === 'GND' && samples.every(row=>row.every(net=>net===ground)))
      return { nearest, distance, ground, pointMm:p, samples:count-1 }
  }
  return { nearest, distance:null }
}

function widthSuggestion(width, section, target, factor = 1) {
  const options = []
  for (let i = -10; i <= 10; i++) {
    const next = width * (1 + i * 0.05)
    const ohms = (lineParameters(next, section)?.ohms ?? NaN) * factor
    if (Number.isFinite(ohms)) options.push({ next, ohms, error: Math.abs(ohms - target) })
  }
  const best = options.reduce((a,b) => !a || b.error < a.error ? b : a, null)
  return best && { ...best, history: options }
}

function inspectNet(net, group, { candidate, getMode, sections, planeLayers, groundVias, stackup, pins }) {
  const setup = assumptions(net, candidate, getMode)
  const junctions = new Map()
  for (const segment of group.segments) for (const end of [segment.a, segment.b]) {
    const key = segment.layer + ':' + end.map(axis => Math.round(axis / 0.01)).join('/')
    junctions.set(key, (junctions.get(key) ?? 0) + 1)
  }
  const branchNodes = [...junctions.values()].filter(degree => degree >= 3).length
  const layers = [...new Set(group.segments.map(item => item.layer))]
  const item = { net, protocol: candidate?.protocol ?? null, endpoints: pins, layers, lengthMm: 0,
    vias: group.vias.length, branchNodes, delayPs: 0, uncoveredMm: 0, impedanceMin: null, impedanceMax: null, risk: 0, issueCount: 0,
    issues: [], stitches: [], assumption: setup.from, edgePs: setup.edgePs, missing: [], calculations: [] }
  for (const segment of group.segments) {
    const section = sections.get(segment.layer)
    item.lengthMm += segment.length
    const measured = measureLine(segment, section, planeLayers)
    item.uncoveredMm += measured.uncoveredMm
    const params = measured.parameters
    if (!params) item.missing.push('图层 ' + segment.layer + ' 缺可用叠层参数或截面超出模型范围。')
    if (params && !measured.uncoveredMm) {
      item.delayPs += segment.length * Math.sqrt(params.effectiveEr) / C_MM_PER_PS
      item.impedanceMin = Math.min(item.impedanceMin ?? Infinity, params.ohms)
      item.impedanceMax = Math.max(item.impedanceMax ?? -Infinity, params.ohms)
      if (setup.target && Math.abs(params.ohms / setup.target - 1) > 0.15) {
        const next = widthSuggestion(segment.width, section, setup.target)
        addIssue(item, { kind: 'impedance', score: Math.min(95, 55 + 50 * Math.abs(params.ohms / setup.target - 1)),
          where: loc(segment, 0.5), ohms: params.ohms, targetOhms: setup.target, lengthMm: segment.length,
          ...(next && next.error < Math.abs(params.ohms - setup.target) ? { suggestion: {
            action: '在线宽和净距允许时调整该段线宽', basis: '同一截面模型，目标 ' + setup.target + ' Ω',
            unit: 'Ω', before: params.ohms, after: next.ohms, widthMm: next.next, history: next.history, target: setup.target, reached: next.error <= setup.target * 0.15,
          } } : {}),
        })
      }
    } else item.partialDelay = true
    if (measured.uncoveredMm > 0) {
      if (!measured.referenceAvailable) item.missing.push('图层 ' + segment.layer + ' 缺可核对的参考层覆铜资料。')
      const speed = Math.sqrt(params?.effectiveEr ?? 4) / C_MM_PER_PS
      const part = 2 * measured.runMm * speed / setup.edgePs
      addIssue(item, { kind: 'return', score: Math.min(100, 25 + 130 * part),
        where: loc(segment, measured.at), reference: measured.reference, lengthMm: measured.runMm, samplePitchMm: measured.stepMm,
        referenceState: !measured.referenceAvailable ? 'missing-data' : measured.opening ? 'opening' : 'unverified',
        suggestion: { action: measured.reference ? '核对参考铜是否有就近的低阻抗回到信号地路径，或改走连续地参考区' :
          '核对同层叠层与覆铜，优先把该段走在连续地参考铜上',
        basis: '本段按采样点核对参考铜，回流开口的实际边界与完整回路仍需核查。' } })
    }
  }
  if (group.unavailable) item.missing.push(group.unavailable + ' 个图元没有有效几何。', ...(group.readErrors ?? []))
  if (!group.segments.length) item.missing.push('未读到可求解的走线几何。')
  for (const via of group.vias) {
    const connectedLayers = [...new Set(group.segments.filter(line => {
      const d = sub(line.b, line.a)
      return mag(sub(along(line, within(dot(sub(via.pointMm, line.a), d) / line.length ** 2, 0, 1)), via.pointMm)) <=
        (line.width / 2 + 0.35)
    }).map(line => line.layer))]
    if (connectedLayers.length < 2) continue
    const refs = [...new Set(connectedLayers.flatMap(layer => sectionReferences(sections.get(layer) ?? {})))]
    if (refs.length === 1 && connectedLayers.every(layer=>sectionReferences(sections.get(layer) ?? {}).length)) continue
    const stitch = inspectStitch(via.pointMm, refs, groundVias, planeLayers)
    const nearest = stitch.distance
    const spans = connectedLayers.flatMap((layer,i) => connectedLayers.slice(i+1).map(other => copperLayerSpan(stackup,layer,other)))
    const depth = spans.every(Number.isFinite) ? Math.max(...spans) : null
    item.stitches.push({ via: via.id, refs, ...stitch })
    if (nearest != null && nearest <= 1) continue
    const history = depth && nearest != null ? [1,0.8,0.6,0.5].map(distance => ({distance, area: depth * distance})) : []
    addIssue(item, { kind: 'via', score: nearest == null || nearest > 3 ? 73 : 48, where: { layers: connectedLayers, pointMm: via.pointMm,
      primitiveIds: [via.id].filter(Boolean) }, nearestGroundMm: nearest, stitch,
      suggestion: history.length ? { action: '将回流孔靠近换层点，候选中心距 0.5 mm',
        basis: '按跨层厚度乘孔距估算局部回路面积，需核对孔径、避空、地铜和 DRC',
        unit: 'mm²', before: depth*nearest, after: history.at(-1).area, history } :
        { action:'核对换层位置能否增加同地回流孔', basis:'5 mm 内最多抽查 16 个候选，未核实跨层地铜或厚度。' } })
  }
  item.missing = [...new Set(item.missing)]
  if (item.missing.length || item.uncoveredMm > 0) item.risk = Math.max(item.risk, 28)
  return item
}

function parallel(a, b) {
  const forward = sub(a.b, a.a).map(value => value / a.length)
  const reverse = sub(b.b, b.a).map(value => value / b.length)
  if (Math.abs(dot(forward, reverse)) < 0.97) return
  const alignment = Math.abs(dot(forward, reverse))
  const [first, last] = [dot(sub(b.a, a.a), forward), dot(sub(b.b, a.a), forward)].sort((x, y) => x - y)
  const low = Math.max(0, first), high = Math.min(a.length, last)
  const overlap = high - low
  if (overlap < 0.4) return
  const fraction = (low + high) / (2 * a.length)
  const center = along(a, fraction)
  const neighborFraction = within(dot(sub(center, b.a), reverse) / b.length, 0, 1)
  const gap = mag(sub(center, along(b, neighborFraction))) - (a.width + b.width) / 2
  return { overlap, gap, fraction, neighborFraction, alignment }
}

function backedAt(segment, fraction, section, planeLayers, offset) {
  const layers = sectionReferences(section)
  return layers.length > 0 && [-1, 0, 1].every(sign => {
    const point = along(segment, within(fraction + sign * offset / segment.length, 0, 1)).map(value => value / MIL)
    const nets = layers.map(layer => planeAt(planeLayers.get(layer) ?? [], point))
    return isGroundNet(nets[0]) && nets.every(net => net === nets[0])
  })
}

function nearEndPercent(section, parameters, gap, overlap, edgePs) {
  // Matched symmetric pair estimate. Infer even mode from the isolated and odd impedances.
  // https://www.signalintegrityjournal.com/articles/2722-coupled-transmission-lines-and-crosstalk
  const factor = differentialFactor(section, gap) / 2
  const delayPs = overlap * Math.sqrt(parameters.effectiveEr) / C_MM_PER_PS
  return 50 * (1 - factor ** 2) / (1 + factor ** 2) * Math.min(1, 2 * delayPs / edgePs)
}

function scoreCoupling(gap, overlap, height, edgePs, er) {
  const transit = 2 * overlap * Math.sqrt(er) / (C_MM_PER_PS * edgePs)
  return 100 * Math.exp(-Math.max(0, gap) / height) * Math.min(1, transit)
}

function comparePairImpedance(first, second, a, b, match, section, parameters, target) {
  const width = (a.width + b.width) / 2
  const factor = differentialFactor(section, match.gap)
  const ohms = parameters.ohms * factor
  const difference = Math.abs(ohms / target - 1)
  if (difference <= 0.15) return
  const next = widthSuggestion(width, section, target, factor)
  for (const [item, trace, other, fraction] of [[first, a, b, match.fraction], [second, b, a, match.neighborFraction]]) {
    const where = loc(trace, fraction)
    if (other.id) where.primitiveIds.push(other.id)
    addIssue(item, { kind: 'impedance', score: Math.min(95, 55 + 50 * difference), where,
      differential: true, neighbor: other.net, ohms, targetOhms: target, lengthMm: match.overlap,
      ...(next && next.error < Math.abs(ohms - target) ? { suggestion: {
        action: '在线距和净距允许时调整两侧线宽，保持边缘间距', basis: '同一差分截面模型，目标 ' + target + ' Ω',
        unit: 'Ω', before: ohms, after: next.ohms, widthMm: next.next, history: next.history, target, reached: next.error <= target * 0.15,
      } } : {}),
    })
  }
}

async function pairRisks(segments, byNet, neighbors, targets, sections, planeLayers, stackup) {
  const grid = new Map()
  const cellSize = 3
  const copper = stackup?.layers?.filter(row => row.kind === 'copper').map(row => row.layerId) ?? []
  const bands = new Map(), summed = new Map()
  for (const a of copper) for (const b of copper) {
    const between = copper.slice(Math.min(copper.indexOf(a), copper.indexOf(b)) + 1, Math.max(copper.indexOf(a), copper.indexOf(b)))
    bands.set(a + '/' + b, { between, depth: copperLayerSpan(stackup, a, b) })
  }
  for (const [i, a] of segments.entries()) {
    if (i && i % 350 === 0) await pause()
    // Trace-sized grid along its axis, with neighbors searched in adjacent cells.
    const cells = new Map()
    const count = Math.ceil(a.length / (0.65 * cellSize))
    for (let k = 0; k <= count; k++) {
      const xy = along(a, k / count).map(p => Math.floor(p / cellSize))
      cells.set(xy.join('/'), xy)
    }
    const candidates = new Set()
    for (const [x, y] of cells.values()) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const item of grid.get((x + dx) + '/' + (y + dy)) ?? []) candidates.add(item)
    }
    for (const b of candidates) {
      if (a.net === b.net) continue
      const intendedPair = neighbors.get(a.net)?.has(b.net)
      const za = sections.get(a.layer), zb = sections.get(b.layer)
      const sameLayer = a.layer === b.layer
      const band = bands.get(a.layer + '/' + b.layer)
      if (!sameLayer && (intendedPair || !(band?.depth > 0 && band.depth < 1))) continue
      const match = parallel(a, b)
      if (!match) continue
      const height = Math.max(a.width, b.width, Math.min(0.8, za?.height || zb?.height || 0.20))
      if (!sameLayer && band.between.some(layer => [-0.4, 0, 0.4].every(offset => {
        const sample = along(a, match.fraction + offset * match.overlap / a.length).map(value => value / MIL)
        return isGroundNet(planeAt(planeLayers.get(layer) ?? [], sample))
      }))) continue
      const spacing = sameLayer ? Math.max(0, match.gap) : Math.hypot(Math.max(0, match.gap), band.depth)
      if (spacing > 3) continue
      const first = byNet.get(a.net), second = byNet.get(b.net)
      const edgePs = Math.min(first.edgePs, second.edgePs)
      const er = Math.max(za?.er || 4, zb?.er || 4)
      const before = scoreCoupling(spacing, match.overlap, height, edgePs, er)
      if (before < 8 && !intendedPair) continue
      const width = (a.width + b.width) / 2
      const parameters = sameLayer && match.alignment >= 0.999 && match.gap >= 0 &&
        Math.abs(a.width - b.width) < 0.2 * width && lineParameters(width, za)
      const modeled = parameters && backedAt(a, match.fraction, za, planeLayers, match.overlap * 0.4) &&
        backedAt(b, match.neighborFraction, za, planeLayers, match.overlap * 0.4)
      if (intendedPair) {
        const target = targets.get(a.net)
        if (modeled && target && spacing <= Math.max(1, 4 * za.height)) {
          comparePairImpedance(first, second, a, b, match, za, parameters, target)
        }
        continue
      }
      const nextPercent = modeled ? nearEndPercent(za, parameters, spacing, match.overlap, edgePs) : null
      const sweep = clearanceSweep(Math.max(0,match.gap), height, gap => modeled ?
        nearEndPercent(za,parameters,gap,match.overlap,edgePs) :
        scoreCoupling(sameLayer ? gap : Math.hypot(gap,band.depth),match.overlap,height,edgePs,er), modeled ? 5 : 15)
      const suggestion = { action:'增大平面边缘间距', unit: modeled ? '% 近端耦合' : '风险指数',
        basis:'按同一边沿与平行长度复算，优先选达到情景目标的最小改动，需核对净距', ...sweep }
      for (const [item, line, other, fraction] of [[first, a, b, match.fraction], [second, b, a, match.neighborFraction]]) {
        const where = loc(line, fraction)
        if (other.id) where.primitiveIds.push(other.id)
        addIssue(item, { kind: 'coupling', score: Math.min(100, 30 + before), couplingIndex: before, neighbor: other.net,
          neighborLayer: other.layer, spacingMm: spacing, overlapMm: match.overlap, where, suggestion, nextPercent })
        if (nextPercent != null) {
          if (!summed.has(item)) summed.set(item, new Map())
          const bins = summed.get(item)
          const key = [line.layer, ...where.pointMm.map(value => Math.floor(value / 2))].join('/')
          if (!bins.has(key)) bins.set(key, { where, byAggressor: new Map() })
          const active = bins.get(key).byAggressor
          const previous = active.get(other.net)
          if (!previous || previous.before < nextPercent) active.set(other.net, {before:nextPercent, after:sweep.after})
        }
      }
    }
    for (const key of cells.keys()) {
      if (!grid.has(key)) grid.set(key, [])
      grid.get(key).push(a)
    }
  }
  for (const [item, bins] of summed) {
    for (const { where, byAggressor } of bins.values()) {
      if (byAggressor.size < 2) continue
      const contributions = [...byAggressor.values()]
      const percent = contributions.reduce((a,b)=>a+b.before,0)
      const afterPercent = contributions.reduce((a,b)=>a+b.after,0)
      const rmsPercent = Math.hypot(...contributions.map(x=>x.before))
      const score = Math.min(100, 45 + 3 * percent)
      if (!item.concurrentNext || percent > item.concurrentNext.percent) {
        item.concurrentNext = { percent, afterPercent, rmsPercent, score, count: byAggressor.size, where, aggressors: [...byAggressor.keys()] }
      }
      item.risk = Math.max(item.risk, score)
    }
  }
}

export async function scanBoardRouting(routing, geometry, inventory, candidates, getMode) {
  const { stackup, planes = [], grounds: groundVias = [] } = geometry ?? {}
  const known = new Map(), neighbors = new Map(), targets = new Map()
  for (const candidate of candidates) for (const net of candidate.nets) {
    if (!known.has(net)) known.set(net, candidate)
    if (candidate.nets.length === 2) targets.set(net, getMode(candidate).targetOhms)
    if (!neighbors.has(net)) neighbors.set(net, new Set())
    for (const other of candidate.nets) if (net !== other) neighbors.get(net).add(other)
  }
  const byNet = new Map(), sections = new Map(), planeLayers = new Map(), segments = [], references = new Set()
  const issues = []
  for (const [net, group] of routing.byNet) {
    const voltageRail = /^(?:(?:SOC|CPU|CORE|IO|SYS|AUX|PWR|VDD|VCC)[_-])?(?:\d{1,2}V\d{0,2})(?:$|[_-](?:AUX|IO|CORE|SYS)$)/i.test(net)
    if (!known.has(net) && (voltageRail || /^(?:VBAT|VSYS|AVSS|DVSS)(?:$|[_-])/i.test(net) ||
        isSupply(net) || isPowerReference(net) || isGroundNet(net))) {
      references.add(net)
      continue
    }
    segments.push(...group.segments)
    for (const segment of group.segments) if (!sections.has(segment.layer)) sections.set(segment.layer, channelSection(stackup, segment.layer))
  }
  const referenceLayers = [...new Set([...sections.values()].flatMap(sectionReferences).concat(planes.map(plane => plane.layer)))]
  for (const referenceId of referenceLayers) {
    const usable = []
    for (const plane of planes.filter(plane => plane.layer === referenceId)) {
      try { usable.push(...indexReferencePlanes([plane], [{ referenceId }])) }
      catch (error) { issues.push('图层 ' + referenceId + ' 覆铜读取失败。' + String(error?.message ?? error)) }
    }
    planeLayers.set(referenceId, usable)
  }
  const groundsMm = groundVias.map(point => point.map(value => value * MIL))
  for (const [net, group] of routing.byNet) {
    if (references.has(net)) continue
    if (byNet.size && byNet.size % 60 === 0) await pause()
    const item = inspectNet(net, group, { candidate: known.get(net), getMode, sections, planeLayers,
      groundVias: groundsMm, stackup, pins: inventory.pinsByNet.get(net) ?? [] })
    byNet.set(net, item)
  }
  await pairRisks(segments, byNet, neighbors, targets, sections, planeLayers, stackup)
  const nets = [...byNet.values()].sort((a, b) => b.risk - a.risk || a.net.localeCompare(b.net))
  for (const item of nets) {
    item.screening = item.risk >= 65 ? '优先复核' : item.risk >= 28 ? '需核对' : '未发现明显几何风险'
    if (item.partialDelay) item.delayPs = null
    delete item.partialDelay
  }
  return { nets, references: [...references], unnamed: routing.unnamed, issues: [...new Set(issues)] }
}

