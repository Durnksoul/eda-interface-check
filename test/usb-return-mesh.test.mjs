import assert from 'node:assert/strict'
import test from 'node:test'
import { copperPolygon } from '../src/hdmi-layout.mjs'
import { meshUsbReturn } from '../src/usb-return-mesh.mjs'
import { solveUsbReturnMesh } from '../src/usb-return-solve.mjs'
import { simulateSignal } from '../src/signal-channel.mjs'
import { resolveSignalMode } from '../src/signal-modes.mjs'

const bore = { key: 'via', point: [35, 40], layer: 16, net: 'VBUS' }
const section = { reference: 'POW03', referenceId: 16, height: 0.21, thickness: 0.035, er: 4.3 }
const rectangle = (x1, x2) => [x1, 0, 'L', x2, 0, x2, 80, x1, 80, x1, 0]
const stackup = { unit: 'mil', layers: [
  { kind: 'copper', layerId: 15, thickness: 0.6 },
  { kind: 'dielectric', layerId: 362, thickness: 42, permittivity: 4.3 },
  { kind: 'copper', layerId: 16, thickness: 0.6 },
] }
const padPoint = (net, x) => ({ net, layer: 16, point: [x, 40] })
const planeFor = id => id === 15 ? [{ net: 'GND', paths: [copperPolygon(rectangle(-20, 430), 1)] }] :
  [{ net: 'VBUS', paths: [copperPolygon(rectangle(0, 80), 1), copperPolygon(rectangle(205, 250), 1)] },
    { net: '+5V', paths: [copperPolygon(rectangle(277, 410), 1)] }]
const standalone = { pcbItemPrimitiveType: 'Polygon', layerId: 16, type: 'Fill Region', pathString: [rectangle(75, 210)] }
const terminals = [
  { ref: 'D2', first: padPoint('VBUS', 225), c: 10e-12, type: 'diode' },
  { ref: 'F2', first: padPoint('VBUS', 238), second: padPoint('+5V', 291), type: 'feed' },
  { ref: 'C36', first: padPoint('+5V', 388), c: 10e-6, type: 'cap' },
]
const geometry = { stackup, groundLayerId: 15, planeFor, terminals, ports: [bore],
  copper: new Map([['VBUS', [standalone]], ['+5V', []]]) }

test('the power plane remains disconnected until independent copper joins the islands', () => {
  assert.throws(() => meshUsbReturn({ ...geometry, copper: new Map([['VBUS', []], ['+5V', []]]) }), /未连通/)
  const mesh = meshUsbReturn(geometry)
  assert.deepEqual(mesh.terms.map(term => term.ref), ['D2', 'F2', 'C36'])
  assert.ok(mesh.elements.length)
  const signal = solveUsbReturnMesh(mesh, false)
  const atNyquist = signal.response('via', 240e6)
  assert.ok(atNyquist[0] > 0)
  assert.notDeepEqual(atNyquist, signal.response('via', 700e6))
})

test('the complex return network agrees with a single known series RLC branch', () => {
  const network = { caps: [0], elements: [], terms: [{ a: 0, b: -1, type: 'diode', c: 10e-12 }],
    ports: [{ key: 'p', node: 0 }] }
  const result = solveUsbReturnMesh(network, false).response('p', 240e6)
  const w = 2 * Math.PI * 240e6
  assert.ok(Math.abs(result[0] - 0.05) < 1e-5)
  assert.ok(Math.abs(result[1] - (w * 0.25e-9 - 1 / (w * 10e-12))) < 1e-5)
})

test('USB high speed includes the modeled return in both directions and preserves unknown for genuine gaps', () => {
  const main = { section, width: 0.15, gap: 0.14, length: 9, ground: false, lateral: null, ref: 'VBUS' }
  const gnd = { ...main, ground: true, lateral: 0, ref: 'GND' }
  const span = line => ({ section, length: 9, pLength: 9, nLength: 9, lines: [line], marks: [] })
  const via = { d: 0.4, hole: 0.2, spacing: 0.5, returnDistance: 0.65, antipad: 0.7, returnPorts: [bore, bore] }
  const mesh = meshUsbReturn(geometry)
  const route = { spans: [span(gnd), span(main)], joints: [{ via }], height: 1.6, endpoints: [],
    powerReferences: [{ rail: 'VBUS', capacitors: [], protection: ['D2'], indirect: [] }], loading: [] }
  const mode = resolveSignalMode('usb2', 'high', 'data')
  const candidate = { protocol: 'usb2', nets: ['D+', 'D-'] }
  const before = simulateSignal(route, candidate, mode, false)
  const modeled = { ...route, usbReturnMeshes: [{ ...mesh, rail: 'VBUS' }] }
  const after = simulateSignal(modeled, candidate, mode, true)
  assert.equal(before.decision, 'unknown')
  assert.equal(after.decision, 'conditional')
  assert.equal(after.status, 'CONDITIONAL')
  assert.match(after.verdict, /满足.*预计能用/)
  assert.equal(after.usbReturn.boardMesh.complete, true)
  assert.equal(after.usbReturn.boardMesh.checks.length, 6)
  assert.ok(after.cases.stress.reverseEye)
  assert.notEqual(after.lossDb, before.lossDb)
  assert.ok(after.eye.traces.length)
  const actualGap = simulateSignal({ ...modeled, spans: [span(gnd), span({ ...main, ref: '' })] }, candidate, mode, false)
  assert.equal(actualGap.decision, 'unknown')
  assert.equal(actualGap.status, 'PARTIAL')
  assert.ok(actualGap.reasonCodes.includes('RETURN_UNCONFIRMED'))
  assert.equal(actualGap.usbReturn.boardMesh.uncoveredMm, 9)
})
