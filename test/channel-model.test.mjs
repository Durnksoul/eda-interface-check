import test from 'node:test'
import assert from 'node:assert/strict'
import { channelCases, localizedLoads, returnCoverage } from '../src/channel-discontinuities.mjs'
import { dphyOperatingProfile, esdModel, routeConditions } from '../src/signal-components.mjs'
import { hdmiEndpoint, hdmiEndpointCheck } from '../src/hdmi-endpoints.mjs'
import { collectSpanMarks, readCopperGraph, readCopperPath } from '../src/signal-route.mjs'
import { sampleSpan } from '../src/hdmi-layout.mjs'
import { hdmiPortDecision, resolveHdmiMode } from '../src/hdmi-mode.mjs'
import { prepare, simulateHdmi, transfer } from '../src/hdmi-channel.mjs'
import { resolveSignalMode } from '../src/signal-modes.mjs'
import { signalAnalysisFailure, simulateSignal } from '../src/signal-channel.mjs'
import { estimateUsbReturnPadNetwork, evaluateUsbReturnPaths, inspectUsbReturnPaths } from '../src/usb-return-path.mjs'
import { modelUsbNetwork, usbNetworkResponse } from '../src/usb2-network.mjs'
import { readSignalLayout } from '../src/signal-layout.mjs'

const section = { reference: 'GND2', height: 0.21, thickness: 0.035, er: 4.4 }
const line = (layer, a, b) => ({ layer, a, b, width: 4 })
const pad = (parentId, layerId, x, y) => ({
  parentId, layerId, num: '1', center: { x, y }, defaultPadShapeAspect: ['RECT', 12, 16, 0],
})

test('HDMI pins identify source and sink specs and prevent an eye pass from overriding the published format', () => {
  const pair = { connector: 'J1', lane: 'D0', p: 'P', n: 'N' }
  const device = (ref, model, p, n) => ({ ref, model, pins: [{ net: 'P', number: p }, { net: 'N', number: n }] })
  const source = hdmiEndpoint([device('M1', 'CM0', '26', '25')], pair)
  const sink = hdmiEndpoint([device('U5', 'TC358743', 'D1', 'D2')], pair)
  assert.deepEqual(source, { id: 'CM0', ref: 'M1' })
  assert.deepEqual(sink, { id: 'TC358743', ref: 'U5' })
  assert.equal(hdmiEndpoint([device('M1', 'CM0', '19', '18')], pair), undefined)
  const trace = { section, length: 3, width: 0.15, gap: 0.17, ground: true }
  const layout = { spans: [{ section, layer: 1, length: 3, lines: [trace] }], vias: [], loading: [] }
  assert.equal(hdmiEndpointCheck(source, resolveHdmiMode({ refreshHz: 30 })).decision, 'works')
  assert.equal(hdmiEndpointCheck(sink, resolveHdmiMode({ refreshHz: 60 })).decision, 'works')
  const result = simulateHdmi({ ...layout, endpoint: source }, 'D0', resolveHdmiMode({ refreshHz: 60 }), false)
  assert.equal(result.pcbDecision, 'works')
  assert.equal(result.decision, 'fails')
  assert.match(result.endpointCheck.reason, /1080p30/)
})

test('the four verified Toshiba/CM0 pairs and clock add driver rates without inventing a CM0 maximum', () => {
  const lanePins = [['C8', 'C7', '52', '53'], ['E8', 'E7', '58', '59'], ['D8', 'D7', '55', '56'],
    ['B8', 'B7', '49', '50'], ['A8', 'A7', '46', '47']]
  const tx = { ref: 'U5', model: 'TC358743XBG', pins: [{ number: 'H5', net: 'REF' }] }
  const rx = { ref: 'M1', model: 'CM0', pins: [] }
  for (const [i, [tp, tn, rp, rn]] of lanePins.entries()) {
    tx.pins.push({ number: tp, net: 'P' + i }, { number: tn, net: 'N' + i })
    rx.pins.push({ number: rp, net: 'P' + i }, { number: rn, net: 'N' + i })
  }
  const oscillator = { ref: 'X2', value: '27MHz', pins: [{ number: '3', net: 'REF' }] }
  const routed = new Set(rx.pins.map(pin => pin.net))
  const candidate = { protocol: 'dphy', nets: ['P1', 'N1'], endpoints: ['M1', 'U5'], role: 'data' }
  assert.equal(dphyOperatingProfile(candidate, [tx, rx], routed), undefined)
  const profile = dphyOperatingProfile(candidate, [tx, rx, oscillator], routed)
  assert.deepEqual(profile.ratesMbps, [594, 972])
  const trace = { section, length: 3, width: 0.15, gap: 0.17, ground: true }
  const layout = { spans: [{ section, layer: 1, length: 3, pLength: 3, nLength: 3, lines: [trace] }], joints: [], loading: [],
    dphyEndpoints: [{ ref: 'M1', model: 'Raspberry Pi CM0', missing: '缺单通道最高速率。' },
      { ref: 'U5', model: 'TC358743XBG', maxLaneMbps: 1000 }] }
  const checked = { ...candidate, operatingProfile: profile }
  const known = simulateSignal(layout, checked, resolveSignalMode('dphy', '0.972', 'data', profile), false)
  assert.equal(known.decision, 'conditional')
  assert.match(known.conditions.join(' '), /486 MHz/)
  const unspecified = simulateSignal(layout, checked, resolveSignalMode('dphy', '1', 'data', profile), false)
  assert.equal(unspecified.decision, 'unknown')
})

test('D-PHY separates the verified device limit, absent display data and the copper estimate', () => {
  const candidate = { protocol: 'dphy', nets: ['CSI_D0_P', 'CSI_D0_N'], role: 'data' }
  const tc = { ref: 'U5', model: 'TC358743 BGA-64', pins: [{ number: 'E8', net: candidate.nets[0] },
    { number: 'E7', net: candidate.nets[1] }] }
  const cm = { ref: 'M1', model: 'CM0 CM0', pins: [] }
  const fpc = { ref: 'CN1', model: 'HC-FPC-05-09-22RLTAG', pins: [] }
  const parts = new Map([tc, cm, fpc].map(part => [part.ref, part]))
  const links = routeConditions(candidate, ['U5', 'M1'], parts, [['E8', 'E7'], ['58', '59']])
  const trace = { section, width: 0.18, gap: 0.16, length: 10, ground: true }
  const layout = { spans: [{ section, length: 10, pLength: 10.10, nLength: 9.9, lines: [trace] }], joints: [],
    endpoints: [['U5:E8', 'U5:E7'], ['M1:58', 'M1:59']], loading: [], ...links }
  assert.equal(links.dphyEndpoints[0].maxLaneMbps, 1000)
  const high = resolveSignalMode('dphy', '4.5', 'data')
  const exceeded = simulateSignal(layout, candidate, high, false)
  assert.equal(exceeded.decision, 'fails')
  assert.match(exceeded.dphy.reason, /U5 TC358743XBG 最高 1/)
  assert.ok(Number.isFinite(exceeded.lossDb))
  const lower = simulateSignal(layout, candidate, resolveSignalMode('dphy', '1', 'data'), false)
  assert.equal(lower.decision, 'unknown')
  assert.equal(lower.dphy.overRate.length, 0)
  assert.match(lower.dphy.reason, /CM0 缺单通道最高速率/)
  assert.ok(lower.problems.some(item => item.includes('0.15 mm')))

  const display = { ...candidate, nets: ['DSI_CK_P', 'DSI_CK_N'], role: 'clock' }
  const dsi = simulateSignal({ ...layout, ...routeConditions(display, ['M1', 'CN1'], parts) }, display,
    resolveSignalMode('dphy', '6', 'clock'), false)
  assert.equal(dsi.decision, 'unknown')
  assert.match(dsi.dphy.reason, /CN1 缺排线和外接屏/)
  assert.equal(dsi.dphy.overRate.length, 0)
  assert.ok(Number.isFinite(dsi.delayPs) && Number.isFinite(dsi.skewPs))

  const failure = signalAnalysisFailure(new Error('几何缺失'), candidate, high, [tc, cm])
  assert.equal(failure.decision, 'fails')
  assert.equal(failure.dphy.pcbDecision, 'unknown')
  assert.deepEqual(failure.limits, ['几何缺失'])
  const unrelated = routeConditions(candidate, ['U5', 'M1'], parts, [['D1', 'D2'], ['58', '59']])
  assert.equal(unrelated.dphyEndpoints[0].maxLaneMbps, undefined)
})

test('two, three and four reconvergent routes retain all copper and solve as parallel lines', () => {
  const lossless = { type: 'line', length: 40, dc: 0, skin: 0, l: 45 / 1.5e8, c: 1 / (45 * 1.5e8), loss: 0 }
  for (const count of [2, 3, 4]) {
    const makeSide = (net, y) => {
      const first = [20, y], last = [160, y]
      const sides = Array.from({ length: count }, (_, i) => {
        const offset = 20 * (i + 1)
        const points = [first, [50, y + offset], [130, y + offset], last]
        return points.slice(1).map((point, j) => line(1, points[j], point))
      })
      return { net, lines: [line(1, [0, y], first), ...sides.flat(), line(1, last, [200, y])], vias: [],
        pads: [pad('source', 1, 0, y), pad('sink', 1, 200, y)] }
    }
    const sides = [makeSide('D+', 0), makeSide('D-', 125)]
    const refs = { source: 'M1', sink: 'J1' }
    assert.throws(() => readCopperPath(sides[0], refs, new Map()), /闭合铜线支路/)
    const layout = modelUsbNetwork(sides.map(side => ({ net: side.net, ...readCopperGraph(side, refs, new Map()) })),
      steps => {
        const span = sampleSpan([steps], section, [])
        return { length: span.length, lines: span.lines.map(item => ({ ...item, ground: true, layer: 1 })) }
      }, 1.6)
    assert.ok(layout.topology.every(leg => leg.loops === count - 1 && leg.junctions === 2))
    assert.ok(layout.network.legs.every(leg => leg.links.length === count + 2))
    const leg = { size: 2, starts: [0, 1], loads: [],
      links: Array.from({ length: count }, () => ({ from: 0, to: 1, parts: [lossless] })) }
    const expected = transfer([{ ...lossless, l: lossless.l / count, c: lossless.c * count }], 820e6, 45)
    const actual = usbNetworkResponse([leg, leg], 820e6, 90)
    for (const key of ['s21', 's11']) assert.ok(actual[key].every((value, i) => Math.abs(value - expected[key][i]) < 1e-10))
    if (count === 4) {
      const candidate = { protocol: 'usb2', nets: ['D+', 'D-'] }
      const outcome = simulateSignal(layout, candidate, resolveSignalMode('usb2', 'high', 'data'), true)
      assert.ok(outcome.eye.traces.length > 0 && outcome.sweep.length > 0)
      assert.ok(Number.isFinite(outcome.lossDb) && outcome.topology.every(item => item.loops === 3))
    }
  }
})

test('four connector contacts can be selected one at a time with the other contacts open', () => {
  const contacts = ['A6', 'B6', 'A7', 'B7']
  const sides = ['D+', 'D-'].map((net, leg) => {
    const base = 100 * leg, fork = [40, base]
    const ends = contacts.map((_, i) => [90, base + 17 * (i + 1)])
    return { net, vias: [], lines: [line(1, [0, base], fork), ...ends.map(point => line(1, fork, point))],
      pads: [pad('source', 1, 0, base), ...ends.map(([x, y], i) => ({ ...pad('connectors', 1, x, y), num: contacts[i] }))] }
  })
  const geometry = steps => {
    const span = sampleSpan([steps], section, [])
    return { length: span.length, lines: span.lines.map(item => ({ ...item, ground: true, layer: 1 })) }
  }
  const refs = { source: 'M1', connectors: 'J1' }
  for (const pin of contacts) {
    const sink = { ref: 'J1', pin, openPins: contacts.filter(item => item !== pin).map(item => ({ ref: 'J1', pin: item })) }
    const layout = modelUsbNetwork(sides.map(side => ({ net: side.net, sink, ...readCopperGraph(side, refs, new Map(), sink) })),
      geometry, 1.6)
    assert.deepEqual(layout.endpoints[1], [`J1:${pin}`, `J1:${pin}`])
    assert.ok(layout.topology.every(leg => leg.inactiveContacts.length === 3 && leg.junctions === 1))
  }
  assert.throws(() => modelUsbNetwork(sides.map(side => ({ net: side.net, ...readCopperGraph(side, refs, new Map()) })),
    geometry, 1.6), /有源端.*阻抗/)
})

test('the USB layout entry retains a four-way split and rejoin from the EDA copper data', async () => {
  const candidate = { protocol: 'usb2', nets: ['D+', 'D-'] }
  const board = { uuid: 'usb-loop-fixture' }
  const fixture = Object.fromEntries(candidate.nets.map((net, leg) => {
    const y = 100 * leg
    const first = [30, y], join = [180, y]
    const branches = [10, 20, 30, 40].flatMap(offset => {
      const a = [65, y + offset], b = [140, y + offset]
      return [line(1, first, a), line(1, a, b), line(1, b, join)]
    })
    return [net, { tracks: [line(1, [0, y], first), ...branches, line(1, join, [210, y])],
      pads: [pad('host', 1, 0, y), pad('port', 1, 210, y)].map(p => ({ ...p, pcbItemPrimitiveType: 'Pad' })) }]
  }))
  const api = {
    dmt_Pcb: { getCurrentPcbInfo: async () => board },
    pcb_PrimitiveLine: { getAll: async net => fixture[net].tracks.map((track, id) => ({
      getState_PrimitiveId: () => id, getState_Layer: () => track.layer, getState_LineWidth: () => track.width,
      getState_StartX: () => track.a[0], getState_StartY: () => track.a[1],
      getState_EndX: () => track.b[0], getState_EndY: () => track.b[1],
    })) },
    pcb_PrimitiveVia: { getAll: async () => [] },
    pcb_Net: { getAllPrimitivesByNet: async net => fixture[net].pads },
  }
  const geometry = { stackup: { unit: 'mm', totalThickness: 1.6, layers: [{ kind: 'copper', layerId: 1, thickness: 0.035 },
    { kind: 'dielectric', thickness: 0.21, permittivity: 4.4 }, { kind: 'copper', layerId: 15 }] }, grounds: [],
  refs: { host: 'U1', port: 'J1' }, planes: [{ layer: 15, net: 'GND', fills: [{ fill: true,
    path: { complexPolygon: [[-10, -10, 40, -10, 40, 40, -10, 40]] } }] }] }
  const layout = await readSignalLayout(api, { board, candidates: [candidate], components: [] }, candidate, geometry)
  assert.ok(layout.topology.every(leg => leg.loops === 3 && leg.junctions === 2))
  assert.ok(layout.network.legs.every(leg => leg.links.length === 6))
  assert.deepEqual(layout.loading, [])
})

test('copper joins off-center pads, via annuli and a loaded physical stub', () => {
  const side = { net: 'RX', lines: [line(1, [0, 0], [100, 0]), line(2, [102, 0], [200, 0]),
    line(2, [150, 0], [150, 20])], vias: [{ point: [100, 0], d: 16, hole: 8 }],
    pads: [pad('source', 1, -3, 0), pad('sink', 2, 203, 0), pad('resistor', 2, 150, 20)] }
  const parts = new Map([['R1', { ref: 'R1', value: '4.7k', pins: [{ net: 'RX', number: '1' }, { net: 'GND', number: '2' }] }]])
  const route = readCopperPath(side, { source: 'U1', sink: 'CN1', resistor: 'R1' }, parts)
  assert.deepEqual(route.terminals.map(item => item.ref), ['U1', 'CN1'])
  assert.equal(route.steps.filter(step => step.via).length, 1)
  assert.equal(route.steps.filter(step => step.a).reduce((sum, step) => sum + step.length, 0), 200)
  const block = route.steps.slice(2)
  const span = { ...sampleSpan([block], section, []), section }
  const marks = collectSpanMarks([block], span, [], sampleSpan)
  assert.equal(marks.length, 1)
  assert.equal(marks[0].ref, 'R1')
  assert.equal(marks[0].branch.length, 0.508)
  assert.equal(marks[0].load.value, 4700)
})

test('coincident copper within tolerance is a shared trace and does not create a false loop', () => {
  const side = { net: 'MDI', lines: [line(1, [0, 0], [30, 0]), line(1, [30, 0], [60, 0]),
    line(1, [30, 0], [33, 0.005])], vias: [], pads: [pad('source', 1, 0, 0), pad('sink', 1, 60, 0)] }
  const route = readCopperPath(side, { source: 'U1', sink: 'L1' }, new Map())
  assert.equal(route.steps.length, 3)
  assert.ok(route.steps.every(step => !step.startMarks.length && !step.endMarks.length))
})

test('the Type-C unused pin is an open stub in either orientation, including its through via', () => {
  const side = { net: 'D+', lines: [line(1, [0, 0], [100, 0]), line(1, [100, 0], [150, 0]),
    line(2, [100, 0], [140, 0])], vias: [{ point: [100, 0], d: 16, hole: 8 }],
    pads: [pad('source', 1, 0, 0), { ...pad('sink', 1, 150, 0), num: 'A6' },
      { ...pad('sink', 2, 140, 0), num: 'B6' }] }
  const refs = { source: 'M1', sink: 'USB6' }
  const parts = new Map()
  const a = readCopperPath(side, refs, parts, { ref: 'USB6', pin: 'A6', openPin: 'B6' })
  const b = readCopperPath(side, refs, parts, { ref: 'USB6', pin: 'B6', openPin: 'A6' })
  const [aStub] = a.steps[0].endMarks
  const [bStub] = b.steps[0].endMarks
  assert.deepEqual(a.terminals.map(item => item.pin), ['1', 'A6'])
  assert.deepEqual(b.terminals.map(item => item.pin), ['1', 'B6'])
  assert.equal(aStub.pin, 'B6')
  assert.equal(bStub.pin, 'A6')
  assert.equal(aStub.lines[0].via, side.vias[0])
  assert.equal(bStub.lines.length, 1)
  assert.equal(b.steps[1].via, side.vias[0])
  assert.throws(() => readCopperPath({ ...side, pads: side.pads.slice(0, 2) }, refs, parts,
    { ref: 'USB6', pin: 'A6', openPin: 'B6' }), /悬空焊盘/)

  const trace = { section, width: 0.15, length: 1, ground: true }
  const via = { section, via: { spacing: null, d: 0.4, hole: 0.2, antipad: 0.64, returnDistance: 1 } }
  const scenario = channelCases.stress
  const modeled = lines => localizedLoads({ marks: [{ ...aStub, leg: 0, at: 0, branch: { length: 1, lines } }] },
    true, true, { height: 1.6, scenario })[0]
  const withVia = modeled([via, trace])
  const withoutVia = modeled([trace])
  assert.equal(withVia.viaCount, 1)
  assert.equal(withVia.pin, 'B6')
  assert.deepEqual(withVia.part.lines.map(item => item.type), ['C', 'L', 'C', 'line'])
  assert.notDeepEqual(transfer(prepare([withVia.part], scenario), 2e9, 90).s21,
    transfer(prepare([withoutVia.part], scenario), 2e9, 90).s21)
})

test('a measured USB Type-C orientation cannot hide an unresolved opposite orientation', () => {
  const line = { section, width: 0.15, gap: 0.14, length: 10, ground: true }
  const route = { spans: [{ section, length: 10, pLength: 10, nLength: 10, lines: [line] }],
    joints: [], endpoints: [], loading: [] }
  const result = simulateSignal({ orientations: [{ orientation: 'A', layout: route },
    { orientation: 'B', detail: '缺少 B 组焊盘' }] },
    { protocol: 'usb2', nets: ['D+', 'D-'], typeC: 'USB6' }, resolveSignalMode('usb2', 'high', 'data'), true)
  assert.equal(result.decision, 'unknown')
  assert.equal(result.displayOrientation, 'A')
  assert.ok(result.eye.traces.length)
  assert.deepEqual(result.orientations.map(item => item.decision), ['works', 'unknown'])
  assert.deepEqual(result.orientations[1].limits, ['缺少 B 组焊盘'])
})

test('USB 2.0 keeps uncertain high-speed return evidence while allowing a conditional short-path estimate at lower rates', () => {
  const line = { section, width: 0.15, gap: 0.14, length: 18, ground: false, lateral: null, ref: 'VBUS' }
  const span = { section, length: 18, pLength: 18, nLength: 18, lines: [line] }
  const power = { rail: 'VBUS', capacitors: [], protection: ['D2'],
    indirect: [{ ref: 'F2', rail: '+5V', capacitors: ['C1'] }] }
  const route = { spans: [span], joints: [], endpoints: [], loading: [], powerReferences: [power] }
  const candidate = { protocol: 'usb2', nets: ['D+', 'D-'], role: 'data', typeC: 'USB6' }
  const screen = (id, layout = route) => simulateSignal(layout, candidate, resolveSignalMode('usb2', id, 'data'), false)
  const full = screen('full')
  const high = screen('high')
  assert.equal(full.decision, 'conditional')
  assert.equal(full.usbReturn.shortPathEstimate, true)
  assert.equal(full.usbReturn.edgePs, 4000)
  assert.ok(full.usbReturn.edgeFraction < 0.1)
  assert.match(full.conditions.join(' '), /VBUS.*D2.*F2.*\+5V.*C1/)
  assert.equal(high.decision, 'unknown')
  assert.ok(high.usbReturn.edgeFraction > 0.1)
  assert.match(high.verdict, /回流未确认/)
  assert.notEqual(high.cases.typical.reflectionDb, high.cases.stress.reflectionDb)
  const long = { ...span, length: 60, pLength: 60, nLength: 60, lines: [{ ...line, length: 60 }] }
  assert.equal(screen('full', { ...route, spans: [long] }).decision, 'unknown')
  assert.equal(screen('full', { ...route, loading: ['U3'] }).decision, 'unknown')
})

test('USB power-return evidence separates pad-side impedance and the remote geometric path', () => {
  const rail = { rail: 'VBUS', layerId: 16, groundLayerId: 15, capacitors: [], protection: ['D2'],
    indirect: [{ ref: 'F2', rail: '+5V', capacitors: ['C1'] }] }
  const partList = [{ ref: 'D2', partNumber: 'C152024' }, { ref: 'F2', partNumber: 'C883112' },
    { ref: 'C1', value: '100nF' }]
  const positions = [['D2', 'VBUS', 1000], ['D2', 'GND', 990], ['F2', 'VBUS', 1100],
    ['F2', '+5V', 1110], ['C1', '+5V', 1180], ['C1', 'GND', 1190]]
  const pads = positions.map(([ref, net, x]) => ({ ref, net, layer: 1, point: [x, 0] }))
  const powerPlane = [{ net: 'VBUS', paths: [{ xy: [[0, -10], [500, -10], [500, 10], [0, 10]], bounds: [0, -10, 500, 10] }] }]
  const stackup = { layers: [{ layerId: 15 }, { kind: 'dielectric', permittivity: 4.4 }, { layerId: 16 }] }
  const paths = evaluateUsbReturnPaths(inspectUsbReturnPaths([rail], [[0, 0]],
    new Map(partList.map(part => [part.ref, part])), pads, () => powerPlane, stackup), 240, 500)
  assert.equal(paths.length, 2)
  const [diode, fuse] = paths
  assert.ok(Math.abs(diode.idealCapacitiveReactanceOhms - 66.3) < 0.1)
  assert.equal(diode.toPadMm, 25.4)
  assert.ok(diode.minimumDelayPs > 160 && diode.edgeFraction > 0.3)
  assert.ok(diode.straightPlaneDelayPs > diode.minimumDelayPs * 2)
  assert.ok(Math.abs(diode.projectedPlaneCoverage - 0.5) < 0.01)
  assert.equal(fuse.capacitor, 'C1')
  assert.equal(fuse.capacitanceUf, 0.1)
  assert.deepEqual(fuse.dcResistanceOhms, [0.04, 0.27])
  assert.ok(fuse.minimumDelayPs > diode.minimumDelayPs)
  assert.equal(fuse.idealCapacitiveReactanceOhms, undefined)
  const [network] = estimateUsbReturnPadNetwork(paths, 240, 500)
  assert.deepEqual(network.samples.map(item => item.frequencyMHz), [240, 700])
  const [low, high] = network.samples[0].cases
  assert.deepEqual(low.branches.map(item => item.ref), ['D2', 'F2'])
  assert.ok(low.branches[0].magnitudeOhms > 65 && low.branches[0].magnitudeOhms < 66.5)
  assert.ok(Math.abs(low.branches[1].magnitudeOhms - 1.503) < 0.002)
  assert.ok(Math.abs(high.branches[1].magnitudeOhms - 7.543) < 0.003)
  assert.notEqual(low.parallelOhms, low.branches[1].magnitudeOhms)
  const [unverified] = estimateUsbReturnPadNetwork([diode, { ...fuse, decoupling: [{ ref: 'C1' }] }], 240, 500)
  assert.deepEqual(unverified.samples[0].cases[0].branches.map(item => item.ref), ['D2'])
})

test('USB 480 Mb/s reports both orientation pad estimates and keeps unverified return out of the eye verdict', () => {
  const geometry = { section: { ...section, reference: 'POW03' }, width: 0.15, gap: 0.14, ground: false, lateral: null, ref: 'VBUS' }
  const baseline = { spans: [{ section: geometry.section, length: 18, pLength: 18, nLength: 18,
    lines: [{ ...geometry, length: 18 }] }], joints: [], endpoints: [], loading: [] }
  const common = { rail: 'VBUS', projectedPlaneCoverage: 0.52, minimumDelayPs: 239, minimumPathMm: 71.8, toPadMm: 36.4 }
  const paths = [{ ...common, ref: 'D2', type: 'diode', capacitancePf: 10 },
    { ...common, ref: 'F2', type: 'indirect', capacitor: 'C1', capacitanceUf: 0.1,
      decoupling: [{ ref: 'C1', capacitanceF: 100e-9 }], dcResistanceOhms: [0.04, 0.27] }]
  const candidate = { protocol: 'usb2', nets: ['D+', 'D-'], typeC: 'USB6' }
  const mode = resolveSignalMode('usb2', 'high', 'data')
  const result = simulateSignal({ orientations: ['A', 'B'].map(orientation =>
    ({ orientation, layout: { ...baseline, usbReturnPaths: paths } })) }, candidate, mode, false)
  for (const orientation of result.orientations) {
    assert.equal(orientation.decision, 'unknown')
    assert.match(orientation.limits.join(' '), /POW03.*缺换层点到地的高频回流模型/)
    assert.match(orientation.conditions.join(' '), /器件端 240 MHz.*D2.*F2.*并联估算/)
    assert.equal(orientation.usbReturn.padNetwork[0].samples[1].frequencyMHz, 700)
    assert.deepEqual(orientation.eye, simulateSignal(baseline, candidate, mode, false).eye)
  }
})

test('flow-through ESD pads on both legs contribute one paired capacitance', () => {
  const esd = esdModel({ partNumber: 'C907837' })
  const span = { marks: [[7, 0], [7, 1], [7.85, 0], [7.85, 1]]
    .map(([at, leg]) => ({ at, leg, ref: 'D1', branch: null, esd })) }
  const typical = localizedLoads(span, true, false)
  const stress = localizedLoads(span, true, true)
  assert.equal(typical.length, 1)
  assert.equal(typical[0].capacitancePf, 0.35)
  assert.equal(stress[0].capacitancePf, 0.75)
  assert.ok(Math.hypot(...transfer([stress[0].part], 5e9, 90).s21) <
    Math.hypot(...transfer([typical[0].part], 5e9, 90).s21))
})

test('RClamp0524PA loads only the data-sheet input pads on the copper route', () => {
  const esd = esdModel({ partNumber: 'C40960' })
  assert.equal(esdModel({ model: 'RClamp0524PATCT_C40960' }), esd)
  assert.equal(esdModel({ model: 'RClamp0524PATCT' }), esd)
  assert.equal(esdModel({ model: 'RClamp0524PA' }), esd)
  assert.equal(esdModel({ model: 'RClamp0524PAX' }), undefined)
  const pins = [['1', 'P'], ['10', 'P'], ['2', 'N'], ['9', 'N'], ['3', 'GND'], ['8', 'GND']]
    .map(([number, net]) => ({ number, net }))
  const parts = new Map([['D3', { partNumber: 'C40960', pins }]])
  const refs = { source: 'M1', sink: 'CN1', diode: 'D3' }
  const routes = [['1', '10'], ['2', '9']].map(([input, output], leg) => {
    const y = leg * 15
    const side = { net: leg ? 'N' : 'P', vias: [], lines: [line(1, [0, y], [100, y])],
      pads: [pad('source', 1, 0, y), { ...pad('diode', 1, 30, y), num: input },
        { ...pad('diode', 1, 65, y), num: output }, pad('sink', 1, 100, y)] }
    const route = readCopperPath(side, refs, parts, { ref: 'CN1', pin: '1' })
    assert.deepEqual(route.extra, [])
    assert.deepEqual(route.steps.flatMap(item => item.startMarks).map(mark => mark.pin), [input])
    return route.steps
  })
  const span = { length: 2.54, section, marks: collectSpanMarks(routes, { length: 2.54, section }, [], sampleSpan) }
  for (const stress of [false, true]) {
    const loads = localizedLoads(span, true, stress)
    assert.equal(loads.length, 1)
    assert.ok(Math.abs(loads[0].at - 0.762) < 1e-9)
    assert.equal(loads[0].capacitancePf, stress ? 0.4 : 0.3)
  }
})

test('HDMI reports blocked copper and component details with the computed metrics', () => {
  const trace = { section, width: 0.15, gap: 0.17, length: 10, ground: true }
  const layout = { spans: [{ section, layer: 1, length: 10, lines: [trace] }], vias: [], loading: ['D3', 'D4'],
    unmodeledPads: [{ ref: 'D3', pin: '4', net: 'CLK_P', reason: 'model' },
      { ref: 'D4', pin: '2', net: 'CLK_N', reason: 'unlocated' }] }
  const result = simulateHdmi(layout, 'CLK', undefined, false)
  assert.equal(result.decision, 'unknown')
  assert.match(result.limits[0], /D3.*4.*CLK_P.*缺少电气模型/)
  assert.match(result.limits[1], /D4.*2.*CLK_N.*未能定位/)
  assert.ok(Number.isFinite(result.cases.stress.clockLoss))
  assert.equal(result.longestImpedanceSection.lengthMm, 10)
})

test('local openings participate in the channel while missing nearby reference triggers an unknown verdict', () => {
  const mode = resolveSignalMode('ethernet', '1000', 'data')
  const candidate = { protocol: 'ethernet', nets: ['LAN_P', 'LAN_N'], role: 'data' }
  const lines = [
    { section, width: 0.15, gap: 0.14, length: 10, ground: true, lateral: 0, ref: 'GND' },
    { section, width: 0.15, gap: 0.14, length: 2, ground: false, lateral: 0.55 },
  ]
  const span = { section, length: 12, pLength: 12, nLength: 12, lines }
  const layout = { spans: [span], joints: [], endpoints: [], loading: [] }
  assert.equal(returnCoverage(layout.spans).openingMm, 2)
  assert.equal(simulateSignal(layout, candidate, mode, false).decision, 'works')
  lines[1].lateral = null
  assert.equal(simulateSignal(layout, candidate, mode, false).decision, 'unknown')
})

test('RGMII finds a PHY delay strap through the series resistor and does not assume firmware state', () => {
  const parts = new Map([
    ['U1', { ref: 'U1', model: 'RTL8211F-CG', pins: [{ net: 'RX_D1', number: '25' }] }],
    ['R1', { ref: 'R1', value: '22Ω', pins: [{ net: 'RX_D1', number: '1' }, { net: 'RXD1', number: '2' }] }],
    ['R2', { ref: 'R2', value: '4.7k', pins: [{ net: 'RXD1', number: '1' }, { net: 'GND', number: '2' }] }],
  ])
  const { conditions } = routeConditions({ protocol: 'rgmii', id: 'PHY_RXCLK', role: 'clock' }, ['U1', 'CN1'], parts)
  assert.match(conditions[0], /RXDLY.*下拉.*固件.*1\.5–2 ns/)
  assert.equal(hdmiPortDecision(['works', 'works', 'works', 'conditional'].map(decision => ({ decision }))), 'conditional')
})
