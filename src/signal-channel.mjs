import { calculationStatus, partialVerdict } from './result-status.mjs'
import { sdModeForSignal } from './microsd-profile.mjs'
import { compileChannelModels } from './channel-models.mjs'
import { makeEye, prepare, transfer } from './hdmi-channel.mjs'
import { appendLoadedLine, channelCases, isPowerReference, localizedLoads, referenceLine, returnCoverage,
  returnGeometry, RETURN_SEARCH_MM, SPEED_OF_LIGHT, viaParts } from './channel-discontinuities.mjs'
import { differentialFactor, lineParameters } from './stackup-channel.mjs'
import { estimateUsbReturnPadNetwork, evaluateUsbReturnPaths } from './usb-return-path.mjs'
import { prepareUsbNetwork, usbNetworkCoverage, usbNetworkResponse } from './usb2-network.mjs'
import { dphyRatingsFromNetlist } from './signal-components.mjs'
import { usb2OperatingProfile } from './signal-endpoint-profiles.mjs'
import { solveUsbReturnMesh } from './usb-return-solve.mjs'

const db = pair => 20 * Math.log10(Math.max(1e-10, Math.hypot(...pair)))

export const signalVerdicts = {
  works: '预计能用（选中走线初筛）',
  fails: '预计不能用（选中走线初筛）',
  conditional: '满足所列条件时预计能用',
  unknown: '数据不足，无法判断能否使用',
}

const dphyOverRate = (endpoints, mode) => endpoints.filter(item => Number.isFinite(item.maxLaneMbps) && mode.rateMHz > item.maxLaneMbps)
const dphyRateReason = ({ ref, model, maxLaneMbps }) => `${ref} ${model} 最高 ${maxLaneMbps / 1000} Gb/s/通道。`
const dphyRateVerdict = '预计不能用（超过端点速率）'

export function signalAnalysisFailure(error, candidate, mode, components, stage = 'MISSING_ROUTE') {
  const usb = candidate.protocol === 'usb2' && (candidate.operatingProfile ?? usb2OperatingProfile(components, candidate.nets))
  if (usb?.usbModes && !usb.usbModes.includes(mode.id)) return { mode, decision: 'fails', verdict: dphyRateVerdict, status: 'FAIL', reasonCodes: ['ENDPOINT_RATE'],
    detail: usb.reason, limits: [], conditions: [], problems: [usb.reason] }
  const detail = String(error?.message || error)
  const endpoints = dphyRatingsFromNetlist(candidate, components)
  const overRate = dphyOverRate(endpoints, mode)
  const problems = overRate.map(dphyRateReason)
  const result = { mode, status: overRate.length ? 'FAIL' : 'INSUFFICIENT',
    reasonCodes: [overRate.length ? 'ENDPOINT_RATE' : error?.missingSeries ? 'MISSING_MODEL' : stage],
    decision: overRate.length ? 'fails' : 'unknown',
    verdict: overRate.length ? dphyRateVerdict : signalVerdicts.unknown, detail, stage, limits: [detail], problems }
  if (error?.missingSeries) result.unmodeledPads = [{ ref: error.missingSeries, reason: 'series' }]
  return overRate.length ? { ...result, dphy: { endpoints, overRate, requestedLaneMbps: mode.rateMHz,
    pcbDecision: 'unknown', reason: problems.join(' ') } } : result
}

function assemble(layout, differential, scenario, candidate) {
  const { stress } = scenario
  const parts = [{ type: 'C', value: (stress ? 0.30 : 0.12) * 1e-12 }]
  const sections = [], loading = []
  let lengthMm = 0, delay = 0, skew = 0
  for (const [i, span] of layout.spans.entries()) {
    const loads = localizedLoads(span, differential, stress, { height: layout.height, scenario })
    loading.push(...loads.map(({ part, ...item }) => ({ ...item, at: lengthMm + item.at })))
    let spanDelay = 0, offset = 0
    for (const original of span.lines) {
      const line = referenceLine(original, scenario)
      const { section, width } = line
      const cross = lineParameters(width, section)
      if (!cross || !Number.isFinite(cross.ohms)) throw new Error('走线截面超出传输线模型范围。')
      const coupling = height => differential ? differentialFactor({ ...section, height }, line.gap) : 1
      const ordinary = coupling(section.height) * cross.ohms
      const hasReference = line.ground || (scenario.modeledRails ?
        scenario.modeledRails.has(line.ref) : scenario.adjacentPower && isPowerReference(line.ref))
      const changed = hasReference ? null : returnGeometry(line, stress)
      const z0 = changed ? Math.max(ordinary, coupling(changed.height) * changed.ohms) * changed.multiplier : ordinary
      const effectiveEr = changed?.effectiveEr ?? cross.effectiveEr
      const td = Math.sqrt(effectiveEr) * 1e-3 / SPEED_OF_LIGHT
      sections.push({ startMm: lengthMm, lengthMm: line.length, ohms: original.ground ? ordinary : null,
        estimatedOhms: z0, layer: span.layer, reference: span.section.reference, net: line.ref, lateralMm: line.lateral })
      appendLoadedLine(parts, { type: 'line', length: line.length, z0, td, er: section.er, effectiveEr,
        width: width * 1e-3, thickness: section.thickness * 1e-3 }, loads, offset)
      lengthMm += line.length
      offset += line.length
      spanDelay += line.length * td
    }
    delay += spanDelay
    if (differential) skew += (span.pLength - span.nLength) * spanDelay / span.length
    const joint = layout.joints[i]
    if (!joint) continue
    if (joint.via) parts.push(...viaParts(joint.via, layout.height, span.section.er, scenario))
    else {
      if (joint.series[0].type === 'L') {
        parts.push({ type: 'L', value: joint.series.reduce((sum, item) => sum + item.value, 0) })
        continue
      }
      const resistive = joint.series[0].type === 'R'
      const values = joint.series.map(item => item.value)
      const r = resistive ? values.reduce((total, item) => total + item, 0) : values.length * (stress ? 0.07 : 0.03)
      const l = values.length * (resistive ? (stress ? 0.32 : 0.14) : (stress ? 0.65 : 0.25)) * 1e-9
      const c = resistive ? 0 : 1 / values.reduce((total, item) => total + 1 / item, 0)
      parts.push({ type: 'series', r, l, c })
    }
  }
  if (['usb2', 'usb3', 'lvds'].includes(candidate.protocol)) {
    parts.push({ type: 'L', value: (stress ? 1.6 : 0.65) * 1e-9 })
  }
  parts.push({ type: 'C', value: (stress ? 0.50 : 0.17) * 1e-12 })
  return { parts, sections, lengthMm, delay, skew, loading }
}

function solveCase(channel, scenario, candidate, mode, target, plotData, edgePs, eyeCache, external) {
  const { stress } = scenario
  const prepared = channel.legs ? [] : prepare(channel.parts, scenario, candidate.nets.length)
  const reversed = [...prepared].reverse()
  const responseAt = (frequency, ending, reverse = false) => {
    if (!external) return channel.legs ? usbNetworkResponse(channel.legs, frequency, target, ending, reverse) :
      transfer(reverse ? reversed : prepared, frequency, target, ending)
    const forward = channel.legs ? usbNetworkResponse(channel.legs, frequency, target) : transfer(prepared, frequency, target)
    if (channel.legs) {
      const backward = usbNetworkResponse(channel.legs, frequency, target, undefined, true)
      forward.s12 = backward.s21
      forward.s22 = backward.s11
    }
    return external.wrap(forward, stress, frequency, ending, reverse !== external.reverseForward)
  }
  const sd = candidate.protocol === 'microsd'
  const cmos = candidate.protocol === 'rgmii' || sd
  const reverse = sd && mode.reverse
  const f = mode.frequencyMHz * 1e6
  const termination = cmos ? { sourceOhms: stress ? 38 : 24, loadF: (stress ? 8 : 4) * 1e-12 } :
    stress ? { sourceOhms: 0.9 * target, loadOhms: 1.1 * target } : undefined
  const response = responseAt(f, channel.legs && !external ? undefined : termination, reverse)
  const loss = -db(response.s21)
  const reflection = db(response.s11)
  const harmonic = mode.waveform === 'clock' ? responseAt(3 * f, termination, reverse) : null
  const clockHarmonicLossDb = harmonic ? -db(harmonic.voltage ?? harmonic.s21) : null
  const ui = mode.rateMHz ? 1e-6 / mode.rateMHz : null
  const risePs = edgePs ?? mode.edgePs?.[candidate.protocol === 'usb2' ? 0 : Number(stress)] ??
    (cmos ? (stress ? 900 : 580) : Math.min(stress ? 325 : 230, ui * 1e12 * 0.30))
  const evaluateEye = ['nrz', 'cmos'].includes(mode.waveform)
  const recoverClock = candidate.protocol === 'usb3'
  const timing = { ui, risePs, eyeBandwidth: Math.min(24e9, 8 / ui), recoverClock, fixedPhase: !recoverClock, symmetricMask: true, plotData }
  const eyeResponse = (frequency, reverse) => {
    const cache = eyeCache[Number(reverse)]
    if (!cache.has(frequency)) cache.set(frequency, responseAt(frequency, termination, reverse))
    return cache.get(frequency)
  }
  const forward = { ...timing, ...(channel.legs || external ? { delay: channel.delay + (external?.delay ?? 0) } : {}),
    ...(eyeCache ? { sampleResponse: f => eyeResponse(f, false) } : channel.legs || external ? { sampleResponse: f => responseAt(f, termination, reverse) } : {}) }
  const eye = evaluateEye ? makeEye(reverse ? reversed : prepared, forward, target, termination) : null
  // With matched ends the passive reciprocal channel has the same S21 in both directions.
  const reverseEye = eye && (candidate.protocol === 'usb2' || sd && mode.bidirectional) ? (termination || external ?
    makeEye(reversed, { ...forward, plotData: false,
      ...(eyeCache ? { sampleResponse: f => eyeResponse(f, true) } :
        channel.legs || external ? { sampleResponse: f => responseAt(f, termination, true) } : {}) }, target, termination) : eye) : null
  const referenceEqualizedEye = eye && candidate.protocol === 'usb3' && mode.rateMHz === 5000 ?
    makeEye(prepared, { ...forward, eq: true, plotData: false }, target, termination) : null
  if (![loss, reflection, ...(clockHarmonicLossDb === null ? [] : [clockHarmonicLossDb]),
    ...[eye, reverseEye, referenceEqualizedEye].filter(Boolean).flatMap(item => [item.height, item.width])].every(Number.isFinite)) {
    throw new Error('通道仿真没有得到有限结果。')
  }
  return { responseAt, loss, reflection, clockHarmonicLossDb, eye, reverseEye, referenceEqualizedEye,
    risePs: evaluateEye ? risePs : null, clockAmplitude: db(response.voltage ?? response.s21) }
}

function passesEye(eye) {
  return !eye || (eye.height >= 0.70 && eye.width >= 0.55)
}

function compactCase({ loss, reflection, clockHarmonicLossDb, eye, reverseEye, referenceEqualizedEye }) {
  const metrics = item => item ? { height: item.height, width: item.width } : null
  return { lossDb: loss, reflectionDb: reflection, clockHarmonicLossDb,
    eye: metrics(eye), reverseEye: metrics(reverseEye), referenceEqualizedEye: metrics(referenceEqualizedEye) }
}

function usbReturnTiming(layout, mode, jointVias) {
  const delayMm = (length, section) => length * Math.sqrt(section.er)
  if (layout.network) {
    const copper = Math.max(...layout.network.legs.map(({ links }) => links.reduce((sum, link) => sum +
      link.lines.reduce((total, line) => total + delayMm(line.via ? layout.height : line.length, line.section), 0), 0)))
    const roundTripPs = 2 * copper * 1e9 / SPEED_OF_LIGHT
    const edgePs = mode.edgePs[0]
    return { roundTripPs, edgePs, edgeFraction: roundTripPs / edgePs }
  }
  const main = layout.spans.reduce((sum, span) =>
    sum + delayMm(Math.max(span.pLength, span.nLength), span.section), 0)
  const er = Math.max(...layout.spans.map(span => span.section.er))
  const mainVias = jointVias.length ? jointVias.length * delayMm(layout.height, { er }) : 0
  const branches = layout.spans.flatMap(span => (span.marks ?? []).filter(mark => mark.branch))
  const longestBranch = Math.max(0, ...branches.map(mark => mark.branch.lines.reduce((sum, line) =>
    sum + delayMm(line.via ? layout.height : line.length, line.section), 0)))
  const roundTripPs = 2 * (main + mainVias + longestBranch) * 1e9 / SPEED_OF_LIGHT
  const edgePs = mode.edgePs[0]
  return { roundTripPs, edgePs, edgeFraction: roundTripPs / edgePs }
}

function describePowerReturns(references) {
  return references.map(({ rail, capacitors, protection, indirect }) => {
    const direct = capacitors.length ? '直连去耦 ' + capacitors.join('、') : '网表未找到直连去耦电容'
    const shunts = protection.length ? '，另有对地二极管 ' + protection.join('、') : ''
    const bridges = indirect.map(path => `，经 ${path.ref} 接 ${path.rail} 去耦 ${path.capacitors.join('、')}`).join('')
    return `${rail} 覆铜参考段有待确认回流。${direct}${shunts}${bridges}。这些路径的高频阻抗未核实。`
  })
}

function describeUsbReturnPaths(paths) {
  return paths.map(path => {
    const route = path.capacitor ? `${path.ref} → ${path.capacitor} → GND` : `${path.ref} → GND`
    const model = path.dcResistanceOhms ?
      `保险丝数据表的直流电阻参数 ${path.dcResistanceOhms.join('/')} Ω，后级电容并联标称 ${path.capacitanceUf.toFixed(1)} µF。` :
      path.idealCapacitiveReactanceOhms === undefined ? '' :
        `按 ${path.capacitancePf} pF 计算，器件理想容抗在 ${path.frequencyMHz} MHz 为 ${path.idealCapacitiveReactanceOhms.toFixed(1)} Ω。`
    const dielectric = path.straightPlaneDelayPs === undefined ? '' :
      `按参考层间介质估算，直线往返约 ${path.straightPlaneDelayPs.toFixed(0)} ps。`
    return `${path.rail} 经 ${route}。换层点到首个焊盘直线 ${path.toPadMm.toFixed(1)} mm，` +
      `完整支路几何下界 ${path.minimumPathMm.toFixed(1)} mm（即使按光速传播也至少 ${path.minimumDelayPs.toFixed(0)} ps）。${dielectric}` +
      `首段直线投影上同网参考铜覆盖约 ${(100 * path.projectedPlaneCoverage).toFixed(0)}%。${model}`
  })
}

function describeUsbPadNetwork(estimates) {
  const show = values => values.map(value => value.toFixed(2)).join(' / ') + ' Ω'
  return estimates.flatMap(({ rail, samples }) => {
    return samples.flatMap(({ frequencyMHz, cases: [low, high] }) => {
      if (!low.branches.length) return []
      const branches = low.branches.map((branch, i) =>
        branch.ref + ' ' + show([branch.magnitudeOhms, high.branches[i].magnitudeOhms]))
      const combined = low.branches.length > 1 ? '，所列支路并联估算 ' + show([low.parallelOhms, high.parallelOhms]) : ''
      return [`${rail} 器件端 ${frequencyMHz} MHz，低 / 高寄生假设下 ${branches.join('，')}${combined}。`]
    })
  })
}

function returnScenarios(meshes) {
  const modeledRails = new Set(meshes.map(mesh => mesh.rail))
  return [false, true].map(stress => {
    const responses = new Map()
    const summary = []
    for (const mesh of meshes) {
      const solved = solveUsbReturnMesh(mesh, stress)
      for (const port of solved.summary) {
        const previous = responses.get(port.key)
        const response = frequency => solved.response(port.key, frequency)
        // More than one plane can share a via. Retain the larger sensitivity contribution.
        responses.set(port.key, previous ? frequency => {
          const a = previous(frequency), b = response(frequency)
          return Math.hypot(...a) > Math.hypot(...b) ? a : b
        } : response)
      }
      summary.push({ rail: mesh.rail, resolutionMm: mesh.resolutionMm, nodes: mesh.caps.length,
        refs: mesh.terms.map(term => term.ref), ports: solved.summary })
    }
    return { modeledRails, usbReturn: responses, summary }
  })
}

function simulateChannel(layout, candidate, mode, plotData, models) {
  const differential = candidate.nets.length === 2
  const usb2 = candidate.protocol === 'usb2'
  const dphy = candidate.protocol === 'dphy'
  const dphyEndpoints = layout.dphyEndpoints ?? []
  const profile = candidate.operatingProfile
  const knownOperatingRate = dphy && profile?.ratesMbps.includes(mode.rateMHz) &&
    dphyEndpoints.some(item => item.ref === profile.receiver && item.model === 'Raspberry Pi CM0') &&
    dphyEndpoints.some(item => item.ref === profile.transmitter && item.model === 'TC358743XBG')
  const overRate = dphyOverRate(dphyEndpoints, mode)
  const endpointProblems = overRate.map(dphyRateReason)
  const missingEndpoint = dphyEndpoints.filter(item => item.missing && !(knownOperatingRate && item.ref === profile.receiver))
    .map(({ ref, model, role, missing }) => `${ref}${model && role !== 'FPC' ? ' ' + model : ''} ${missing}`)
  const powerReferences = layout.powerReferences ?? []
  const adjacentPower = usb2 && powerReferences.length > 0
  const target = dphyEndpoints.find(item => Number.isFinite(item.targetOhms))?.targetOhms ??
    (candidate.protocol === 'pcie' && candidate.role === 'clock' ? 100 : mode.targetOhms)
  const external = compileChannelModels(models, layout, differential, target, {
    low: Math.min(1e6, mode.frequencyMHz * 1e3),
    high: Math.max(3 * mode.frequencyMHz * 1e6, ['nrz', 'cmos'].includes(mode.waveform) ? Math.min(24e9, 8e6 * mode.rateMHz) : 0),
  })
  let meshCases, meshDetail = layout.usbReturnMeshDetail
  if ((!usb2 || differential && mode.id === 'high') && layout.usbReturnMeshes?.length) {
    try { meshCases = returnScenarios(layout.usbReturnMeshes) }
    catch (error) { meshDetail = String(error?.message || error) }
  }
  const model = scenario => layout.network ? prepareUsbNetwork(layout, scenario) : assemble(layout, differential, scenario, candidate)
  const stressScenario = meshCases ? { ...channelCases.stress, ...meshCases[1], returnCoupling: 0.20 } : channelCases.stress
  const channel = model(stressScenario)
  const typicalScenario = meshCases ? { ...channelCases.typical, ...meshCases[0], returnCoupling: 0.05 } :
    adjacentPower ? { ...channelCases.typical, adjacentPower: true } : channelCases.typical
  const typicalChannel = model(typicalScenario)
  const typical = solveCase(typicalChannel, typicalScenario, candidate, mode, target, false, undefined, undefined, external)
  const meshChecks = []
  let stress
  if (meshCases && usb2) {
    const crossScenario = { ...stressScenario, ...meshCases[0] }
    const strong = [{ profile: 'stress', route: channel, scenario: stressScenario },
      { profile: 'typical', route: model(crossScenario), scenario: crossScenario }]
    for (const { profile, route, scenario } of strong) {
      const cache = [new Map(), new Map()]
      for (const edge of [100, 300, 500]) {
        const result = solveCase(route, scenario, candidate, mode, target, false, edge, cache, external)
        const height = Math.min(result.eye.height, result.reverseEye.height)
        const width = Math.min(result.eye.width, result.reverseEye.width)
        const margin = Math.min(height / 0.7, width / 0.55, 3 / Math.max(result.loss, 1e-6))
        meshChecks.push({ profile, edgePs: edge, height, width, lossDb: result.loss, margin, route, scenario, result, cache })
      }
    }
    const worst = meshChecks.reduce((a, b) => a.margin <= b.margin ? a : b)
    stress = plotData ? solveCase(worst.route, worst.scenario, candidate, mode, target, true, worst.edgePs, worst.cache, external) : worst.result
  } else stress = solveCase(channel, stressScenario, candidate, mode, target, plotData, undefined, undefined, external)
  const { eye, loss, reflection, clockHarmonicLossDb, risePs } = stress
  const ground = layout.network ? usbNetworkCoverage(layout.network) : returnCoverage(layout.spans)
  const known = channel.sections.filter(section => section.ohms !== null)
  const lengthInRange = known.filter(section => Math.abs(section.ohms - target) <= 0.15 * target)
    .reduce((total, section) => total + section.lengthMm, 0)
  const longest = known.reduce((best, item) => !best || item.lengthMm > best.lengthMm ? item : best, null)
  const joints = layout.joints ?? []
  const graphVias = links => links.flatMap(link => link.lines.filter(line => line.via).map(line => line.via))
  const vias = layout.network ? graphVias(layout.network.legs[0].main.map(item => item.link)) :
    joints.filter(joint => joint.via).map(joint => joint.via)
  const branchVias = layout.network ? layout.network.legs.flatMap(leg => graphVias(leg.branches)) :
    layout.spans.flatMap(span => span.marks ?? []).flatMap(mark => mark.branch?.lines ?? []).filter(line => line.via).map(line => line.via)
  const allVias = [...vias, ...branchVias]
  if (layout.network) allVias.push(...graphVias(layout.network.legs[1].main.map(item => item.link)))
  const series = joints.filter(joint => joint.series).flatMap(joint => joint.series)
  const coverage = 1 - ground.openingMm / channel.lengthMm
  const groundThresholdMm = Math.min(0.5, 0.05 * channel.lengthMm)
  const unconfirmedReferences = new Map()
  const referenceLines = layout.network ? layout.referenceSpans.flatMap(span => span.lines.filter(line => !line.ground).map(line => ({
    ohms: null, lateralMm: line.lateral, reference: line.section.reference, lengthMm: line.length / 2,
  }))) : channel.sections
  for (const section of referenceLines.filter(item => item.ohms === null && item.lateralMm == null)) {
    const ref = section.reference || '未识别参考层'
    unconfirmedReferences.set(ref, (unconfirmedReferences.get(ref) ?? 0) + section.lengthMm)
  }
  const unconfirmedGround = [...unconfirmedReferences].map(([reference, lengthMm]) => ({ reference, lengthMm }))
  const skewUi = differential ? Math.abs(channel.skew) * 1e6 *
    (mode.waveform === 'clock' ? mode.frequencyMHz : mode.rateMHz) : null
  const referenceUnresolved = ground.unresolvedMm + ground.branchUnresolvedMm > groundThresholdMm
  const uncovered = meshCases ? (layout.network ?
    layout.network.legs.flatMap(leg => leg.links.flatMap(link => link.lines)) :
    layout.spans.flatMap(span => [...span.lines, ...(span.marks ?? []).flatMap(mark => mark.branch?.lines ?? [])]))
    .filter(line => !line.via && !line.ground && line.lateral == null && !line.backing &&
      !meshCases[0].modeledRails.has(line.ref) && !meshCases[0].modeledRails.has(line.nearbyPower?.net))
    .reduce((sum, line) => sum + line.length / (layout.network ? 2 : 1), 0) : null
  const meshCoversReturn = Boolean(meshCases && uncovered <= groundThresholdMm && !meshDetail)
  const usbTiming = usb2 && differential && referenceUnresolved ? usbReturnTiming(layout, mode, vias) : null
  const remotePaths = usbTiming && mode.id === 'high' ?
    evaluateUsbReturnPaths(layout.usbReturnPaths ?? [], mode.frequencyMHz, usbTiming.edgePs) : []
  const padNetwork = remotePaths.length ? estimateUsbReturnPadNetwork(remotePaths, mode.frequencyMHz, usbTiming.edgePs) : []
  const usbShortEstimate = usbTiming && ['low', 'full'].includes(mode.id) && usbTiming.edgeFraction <= 0.1 &&
    [stress, typical].every(item => item.eye && item.reverseEye &&
      passesEye(item.eye) && passesEye(item.reverseEye) && item.loss <= 3) && skewUi <= 0.10
  const groundReason = `在距走线 ${RETURN_SEARCH_MM} mm 内，主线 ${ground.unresolvedMm.toFixed(2)} mm、支线合计 ${ground.branchUnresolvedMm.toFixed(2)} mm` +
    ` 的参考层未找到可核对的地铜（${unconfirmedGround.map(item => item.reference).join('、') || '支线参考层'}）。`
  const timingReason = usbTiming ? `按${layout.network ? '每线全部铜线和过孔的长度上界' : '主线、过孔和最长支线'}估算往返时延约 ${usbTiming.roundTripPs.toFixed(0)} ps，` +
    `占此档最快边沿的 ${(100 * usbTiming.edgeFraction).toFixed(1)}%。` : ''
  const constraints = [
    ['RETURN_UNCONFIRMED', referenceUnresolved && !usbShortEstimate && !meshCoversReturn, meshCases ?
      [uncovered > groundThresholdMm ? `还有 ${uncovered.toFixed(2)} mm 走线缺可核对的参考铜。` : '', meshDetail].filter(Boolean).join(' ') :
      groundReason + (usbTiming ?
      (meshDetail ? ' ' + meshDetail : timingReason + (remotePaths.length ? '缺换层点到地的高频回流模型。' :
        '缺可核对的高频回流路径。')) : `未确认长度超过 ${groundThresholdMm.toFixed(2)} mm 门限。`)],
    ['VIA_GEOMETRY', allVias.some(via => via.returnDistance === null && via.antipad === null),
      '有换层过孔缺少可核对的回流孔和避空。'],
    ['RETURN_UNCONFIRMED', !usb2 && !meshCoversReturn && allVias.some(via => via.returnVerified === false),
      '有信号换层的两参考面之间缺可核对的高频回流。'],
    ['MISSING_MODEL', layout.loading.length, '这些中途焊盘或器件缺少寄生模型：' + layout.loading.join('、') + '。'],
    ['MODE_CONVERSION', joints.some(joint => joint.mismatched), '差分两侧串联器件数值不同，缺少模式转换模型。'],
    ['MISSING_ENDPOINT', layout.sharedSataWithoutEndpoint, 'USB/SATA 复用网络未接到可确认的 SATA 接口。'],
    ['MISSING_HIGH_RATE_MODEL', mode.highRate && !dphy, '此高速档位需要收发器均衡和器件、过孔的详细模型。'],
    ['MISSING_LANES', mode.lanes > 1, `此档位需要 ${mode.lanes} 条数据通道，当前只复核了所选通道。`],
  ].filter(([, applies]) => applies)
  const pcbLimits = constraints.map(([, , reason]) => reason)
  const reasonCodes = [...new Set(constraints.map(([code]) => code))]
  const dphyLimits = dphy && !overRate.length ? (missingEndpoint.length ? missingEndpoint :
    mode.highRate ? ['缺该档位的收发端高频模型。'] : []) : []
  if (dphyLimits.length) reasonCodes.push(missingEndpoint.length ? 'MISSING_ENDPOINT' : 'MISSING_HIGH_RATE_MODEL')
  if (overRate.length) reasonCodes.push('ENDPOINT_RATE')
  const limits = [...pcbLimits, ...dphyLimits]
  const maskFailed = !passesEye(eye) || !passesEye(stress.reverseEye) || meshChecks.some(item => item.height < 0.70 || item.width < 0.55)
  const nominalPass = passesEye(typical.eye) && passesEye(typical.reverseEye)
  const equalizerPass = stress.referenceEqualizedEye && passesEye(stress.referenceEqualizedEye)
  const marginMissing = maskFailed || candidate.protocol === 'usb3' && loss > 3
  const marginal = marginMissing && (nominalPass && typical.loss <= 3 || equalizerPass)
  const lossExceeded = mode.waveform === 'clock' ?
    stress.clockAmplitude < -3 || !['dphy', 'rgmii'].includes(candidate.protocol) && clockHarmonicLossDb > 3 :
    loss > 3 || meshChecks.some(item => item.lossDb > 3)
  const skewExceeded = skewUi !== null && skewUi > (mode.waveform === 'clock' ? 0.05 : 0.10)
  const copperFailed = skewExceeded || (lossExceeded || maskFailed) && !marginal
  const pLengthMm = layout.network ? layout.network.legs[0].length : layout.spans.reduce((sum, span) => sum + span.pLength, 0)
  const nLengthMm = layout.network ? layout.network.legs[1].length : differential ? layout.spans.reduce((sum, span) => sum + span.nLength, 0) : null
  const pairLengthMismatchMm = nLengthMm === null ? null : Math.abs(pLengthMm - nLengthMm)
  const pairLengthGuide = dphyEndpoints.find(item => Number.isFinite(item.maxPairLengthMismatchMm))
  const boardProblems = [
    [lengthInRange < 0.8 * (channel.lengthMm - ground.openingMm), '已知截面超过 20% 长度偏离目标阻抗 ±15%。'],
    [pairLengthGuide && pairLengthMismatchMm > pairLengthGuide.maxPairLengthMismatchMm,
      pairLengthGuide && `P/N 长差 ${pairLengthMismatchMm?.toFixed(2)} mm，超过 ${pairLengthGuide.ref} 建议的 ${pairLengthGuide.maxPairLengthMismatchMm} mm。`],
    [skewExceeded, '差分线内的估算时延差超过初筛阈值。'],
    [loss > 3, '评估频点的板内插损大于 3 dB。'],
    [clockHarmonicLossDb !== null && clockHarmonicLossDb > 3, '时钟三次谐波衰减大于 3 dB。'],
    [maskFailed, '保守模型的归一化眼高或眼宽低于 70% 或 0.55 UI。'],
  ].filter(([applies]) => applies).map(([, reason]) => reason)
  const problems = [...endpointProblems, ...boardProblems]
  const conditions = [...(layout.conditions ?? []), ...(external?.conditions ?? [])]
  if (mode.id === 'low' && candidate.operatingProfile?.usbModes?.includes('low')) {
    conditions.push('低速档需由主机模式及所连接设备确认。')
  }
  if (candidate.protocol === 'microsd') conditions.push(mode.voltage === 1.8 ?
    'UHS-I 需要 4 位数据总线，主机与卡须支持所选档和 1.8 V I/O 切换。卡座 VDD 按卡的供电要求核对。' :
    '主机与卡须支持所选时钟及 3.3 V 信号电平。')
  for (const item of series.filter(item => item.type === 'L')) {
    conditions.push(item.ref + ' 按理想串联电感 ' + Number((item.value * 1e9).toPrecision(5)) +
      ' nH 估算，需确认工作频带低于自谐振频率且损耗可忽略。')
  }
  if (knownOperatingRate) {
    conditions.push(`按 Raspberry Pi TC358743 驱动的 ${mode.rateMHz} Mb/s/通道评估，按视频模式配置 2 或 4 条 CSI 通道及 ${mode.rateMHz / 2} MHz 的 link-frequency。`)
  }
  if (layout.network) {
    conditions.push('分支与汇合按铜线网络共同求解。P/N 分别以参考面建模，线间耦合和共模转换需另行确认。')
    if (layout.topology.some(leg => leg.inactiveContacts.length)) conditions.push('本档采用一个活动触点，其余连接器触点开路。')
  }
  if (usbShortEstimate) {
    conditions.push(timingReason + '板内路径相对该档边沿较短，两组模型的双向眼图及插损达到初筛门限。' +
      '须由两端支持并正确配置所选速率。' + groundReason)
  }
  if (meshCases) {
    conditions.push(usb2 ? '覆铜、过孔、保护器件和去耦组成回流网格。换层点阻抗已纳入眼图，按 5%／20% 差分耦合和 100／300／500 ps 边沿初筛。' :
      '板内回流网格已纳入通道计算。按 5%／20% 回流寄生耦合及所选档位边沿估算。')
    for (const entry of meshCases[1].summary) {
      const nyquist = [...meshCases[0].summary.find(item => item.rail === entry.rail).ports, ...entry.ports]
        .map(port => port.nyquistOhms)
      conditions.push(`${entry.rail} 换层点在 240 MHz 的回流阻抗为 ${Math.min(...nyquist).toFixed(1)}–${Math.max(...nyquist).toFixed(1)} Ω。器件包括 ${[...new Set(entry.refs)].join('、')}。`)
    }
  } else if (referenceUnresolved && powerReferences.length) conditions.push(...describePowerReturns(powerReferences))
  if (remotePaths.length && !meshCases) {
    conditions.push(...describeUsbReturnPaths(remotePaths))
    const padSummary = describeUsbPadNetwork(padNetwork)
    if (padSummary.length) {
      conditions.push(...padSummary)
      conditions.push('器件端估算采用两组寄生假设。仍需换层点到器件的覆铜与过孔模型，才能将完整回流计入眼图。')
    }
    if (remotePaths.some(path => path.edgeFraction > 0.1 || path.projectedPlaneCoverage < 1)) {
      conditions.push('这些支路的距离或覆铜投影不满足局部回流近似，保留为独立回流证据；眼图仍按板内走线模型估算。')
    }
  } else if (usbTiming && mode.id === 'high' && layout.usbReturnPathDetail) {
    conditions.push('未能核对回流器件的焊盘几何。' + layout.usbReturnPathDetail)
  }
  if (allVias.some(via => via.incompleteClearance || via.antipad === null)) {
    conditions.push('部分换层的避空无法完整核对，过孔电容采用近似值。')
  }
  if (allVias.some(via => via.returnDistance === null || via.returnDistance > 3)) {
    conditions.push('部分换层的最近地过孔距离无法确认或超过 3 mm，需核对过孔回流。')
  }
  if (allVias.some(via => via.stubMm > 0)) conditions.push('内层接入的未使用过孔段按附加电容估算。高速档位需核对孔段谐振。')
  const openBranchLengths = channel.loading.filter(load => load.pin).map(load => load.lengthMm)
  if ((candidate.typeC || candidate.typeCPorts) && mode.id === 'high' && openBranchLengths.some(length => length > 2.5)) {
    conditions.push('最长 Type-C 开路支线为 ' + Math.max(...openBranchLengths).toFixed(2) +
      ' mm，超过 2.5 mm 布局参考值，需实测该插向的高速余量。')
  }
  if (layout.magnetics && mode.id === '10' && candidate.protocol === 'ethernet') {
    conditions.push('G2406S 资料列出 100/1000BASE-T。10BASE-T 需确认磁性器件和 PHY 支持。')
  }
  if (marginal) conditions.push(equalizerPass ?
    '5 Gb/s 参考均衡能恢复初筛眼图，需核对实际收发器均衡、ESD 电容及接收端余量。' :
    '典型模型达到门限，须确认实际保护器件、回流和端点参数接近典型模型，并验证眼图余量。')
  const decision = overRate.length ? 'fails' : limits.length ? 'unknown' :
    copperFailed ? 'fails' : conditions.length ? 'conditional' : 'works'
  const sweepStartMHz = Math.max(0.01, Math.min(10, mode.frequencyMHz / 10))
  const sweepEndMHz = 3 * mode.frequencyMHz
  const sweep = plotData ? Array.from({ length: 121 }, (_, i) => {
    const frequencyMHz = sweepStartMHz * (sweepEndMHz / sweepStartMHz) ** (i / 120)
    const sample = stress.responseAt(frequencyMHz * 1e6, undefined, mode.reverse)
    return { frequencyMHz, s21: db(sample.s21), s11: db(sample.s11) }
  }) : undefined
  const verdict = overRate.length ? dphyRateVerdict :
    decision === 'unknown' ? partialVerdict(reasonCodes) :
      decision === 'fails' && external ? '预计不能用（按所选通道模型）' : signalVerdicts[decision]
  const pcbDecision = pcbLimits.length ? 'unknown' : copperFailed ? 'fails' : marginal ? 'conditional' : 'works'
  return { decision, verdict, status: calculationStatus(decision, Number.isFinite(loss)), reasonCodes, mode, targetOhms: target, ...(external ? { usesExternalModels: true } : {}),
    endpoints: layout.endpoints, lengthMm: channel.lengthMm, pLengthMm, nLengthMm,
    ...(dphy ? { dphy: { endpoints: dphyEndpoints, requestedLaneMbps: mode.rateMHz, overRate, pcbDecision,
      ...(knownOperatingRate ? { operatingProfile: profile } : {}),
      pairLengthMismatchMm, reason: endpointProblems.join(' ') || dphyLimits.join(' ') || pcbLimits[0] || '' } } : {}),
    ...(layout.topology ? { topology: layout.topology } : {}),
    viaCount: vias.length, vias, ...(branchVias.length ? { branchVias } : {}),
    series, delayPs: channel.delay * 1e12, skewPs: differential ? Math.abs(channel.skew) * 1e12 : null,
    lossDb: loss, reflectionDb: reflection, clockHarmonicLossDb, risePs,
    impedanceOhms: longest?.ohms ?? null, groundCoverage: coverage, unconfirmedGround, groundThresholdMm,
    returnPath: ground, loading: channel.loading, unmodeledPads: layout.unmodeledPads ?? [], conditions, limits, problems,
    ...(usbTiming ? { usbReturn: { ...usbTiming, shortPathEstimate: Boolean(usbShortEstimate), powerReferences,
      ...(remotePaths.length ? { paths: remotePaths, padNetwork } : {}),
      ...(meshCases ? { boardMesh: { complete: meshCoversReturn, uncoveredMm: uncovered,
        typical: meshCases[0].summary, stress: meshCases[1].summary,
        checks: meshChecks.map(({ profile, edgePs, height, width, lossDb }) => ({ profile, edgePs, height, width, lossDb })) } } : {}),
    } } : {}),
    ...(adjacentPower && !meshCases ? { typicalReference: '假设电源覆铜可作为交流参考' } : {}),
    cases: { typical: { ...compactCase(typical), loading: typicalChannel.loading }, stress: compactCase(stress) },
    eye: eye ? { height: eye.height, width: eye.width, ...(plotData ? { traces: eye.traces } : {}) } : null,
    ...(plotData ? { sweep, sections: channel.sections, sweepStartMHz, sweepEndMHz } : {}),
  }
}

export function simulateSignal(layout, candidate, mode, plotData = true, models) {
  if (candidate.operatingProfile?.usbModes && !candidate.operatingProfile.usbModes.includes(mode.id)) {
    return signalAnalysisFailure(new Error(candidate.operatingProfile.reason), candidate, mode, [])
  }
  if (candidate.protocol === 'microsd') mode = sdModeForSignal(mode, candidate.role, candidate.sd?.wire)
  if (!layout.orientations) return simulateChannel(layout, candidate, mode, plotData, models)
  const outcomes = layout.orientations.map(({ orientation, layout: route, detail, missingSeries }) => {
    try {
      if (!route) throw new Error(detail)
      return { orientation, ...simulateChannel(route, candidate, mode, plotData, models) }
    } catch (error) {
      return { orientation, mode, status: 'INSUFFICIENT', reasonCodes: [missingSeries ? 'MISSING_MODEL' : 'MISSING_ROUTE'], decision: 'unknown', verdict: signalVerdicts.unknown,
        ...(missingSeries ? { unmodeledPads: [{ ref: missingSeries, reason: 'series' }] } : {}),
        limits: [String(error?.message || error)], conditions: [], problems: [] }
    }
  })
  const severity = { works: 0, conditional: 1, unknown: 2, fails: 3 }
  const worstFirst = (a, b) => severity[b.decision] - severity[a.decision] ||
    Math.min(a.eye?.width ?? 1, a.cases?.stress.reverseEye?.width ?? 1) -
    Math.min(b.eye?.width ?? 1, b.cases?.stress.reverseEye?.width ?? 1) || b.lossDb - a.lossDb
  const ranked = [...outcomes].sort(worstFirst)
  const display = ranked.find(item => Number.isFinite(item.lengthMm)) ?? ranked[0]
  const { decision, verdict } = ranked[0]
  const orientations = outcomes.map(({ sweep, sections, eye, ...summary }) =>
    ({ ...summary, eye: eye ? { height: eye.height, width: eye.width } : null }))
  const alternates = outcomes.filter(item => item !== display && item.sweep).map(alternate => ({
    orientation: alternate.orientation, lengthMm: alternate.lengthMm, risePs: alternate.risePs, eye: alternate.eye,
    sections: alternate.sections, sweep: alternate.sweep, sweepStartMHz: alternate.sweepStartMHz,
    sweepEndMHz: alternate.sweepEndMHz, targetOhms: alternate.targetOhms,
  }))
  const status = calculationStatus(decision, outcomes.some(item => Number.isFinite(item.lossDb)))
  const reasonCodes = [...new Set(ranked.flatMap(item => item.reasonCodes ?? []))]
  return { ...display, decision, verdict: status === 'PARTIAL' ? partialVerdict(reasonCodes) : verdict,
    status, reasonCodes, displayOrientation: display.orientation, orientations,
    ...(alternates.length ? { alternatePlot: alternates[0] } : {}),
    ...(alternates.length > 1 ? { alternatePlots: alternates } : {}) }
}
