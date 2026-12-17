import assert from 'node:assert/strict'
import test from 'node:test'
import { parseTouchstone, readIbis, ibisReceiver } from '../src/model-file.mjs'
import { compileChannelModels } from '../src/channel-models.mjs'
import { simulateHdmi } from '../src/hdmi-channel.mjs'
import { resolveHdmiMode } from '../src/hdmi-mode.mjs'
import { simulateSignal } from '../src/signal-channel.mjs'
import { resolveSignalMode } from '../src/signal-modes.mjs'

const section = { height: 0.21, thickness: 0.035, er: 4.4, reference: 'GND', referenceId: 15 }
const line = { length: 10, width: 0.11, gap: 0.14, ground: 'GND', ref: 'GND',
  pLength: 10, nLength: 10, section }
const layout = {
  spans: [{ layer: 1, section, length: 10, pLength: 10, nLength: 10, lines: [line], marks: [] }],
  vias: [], joints: [], loading: [], endpoints: [['U1:3', 'U1:4'], ['J1:1', 'J1:2']],
  modelParts: [{ ref: 'U1', manufacturerPart: 'Receiver-123' }],
}
const optionsFor = text => ({ fixture: { name: 'example.s2p', ref: 'J1', pcbPort: 1, differential: true, text } })
const through = magnitude => '# MHz S RI R 100\n0 0 0 ' + magnitude + ' 0 ' + magnitude +
  ' 0 0 0\n24000 0 0 ' + magnitude + ' 0 ' + magnitude + ' 0 0 0'
const matched = { s11: [0, 0], s22: [0, 0], s21: [1, 0], s12: [1, 0] }
const band = { low: 1e6, high: 12e9 }
const ibis = cap => [
  '[IBIS Ver] 5.1', '[Component] Receiver-123', '[Manufacturer] Example',
  '[Package]', 'R_pkg 50mOhm 40mOhm 60mOhm', 'L_pkg 0.8nH NA NA', 'C_pkg .18pF NA NA',
  '[Pin] signal_name model_name R_pin L_pin C_pin',
  '3 P SelectRX NA NA NA', '4 N SelectRX NA NA NA', '5 OTHER POWER NA NA NA',
  '[Model Selector] SelectRX', 'RX Input setting', 'RX_SMALL Alternate setting',
  '[Model] RX', 'Model_type Input', 'C_comp ' + cap + 'pF NA NA',
  '[Model] RX_SMALL', 'Model_type Input', 'C_comp 1pF NA NA', '[End]',
].join('\n')
const receiver = cap => ({ receiver: { name: 'rx.ibs', ref: 'U1', modelName: 'RX', text: ibis(cap) } })

test('matched Touchstone loss affects the HDMI sweep and numerical eye', () => {
  const timing = resolveHdmiMode({ resolution: '1080p', refreshHz: 60 })
  const baseline = simulateHdmi(layout, 'D0', timing, false).cases.typical
  const result = simulateHdmi(layout, 'D0', timing, true, optionsFor(through(0.5)))
  assert.ok(Math.abs(result.cases.typical.loss - baseline.loss - 20 * Math.log10(2)) < 1e-8)
  assert.ok(Math.abs(result.cases.typical.eye.height / baseline.eye.height - 0.5) < 1e-8)
  assert.ok(result.cases.typical.sweep.every(row => row.s21 < -6))
  assert.match(result.conditions.join(' '), /example\.s2p.*J1.*100 Ω/)
})

test('forward USB and matched fixture preserve reference and physical direction', () => {
  const candidate = { protocol: 'usb2', role: 'data', nets: ['P', 'N'] }
  const timing = resolveSignalMode('usb2', 'high', 'data')
  const baseline = simulateSignal(layout, candidate, timing, false)
  const result = simulateSignal(layout, candidate, timing, false, optionsFor(through(0.5)))
  assert.ok(result.lossDb > baseline.lossDb + 5.9)
  assert.ok(result.eye.height < baseline.eye.height * 0.6)
  const setup = optionsFor('# MHz S RI R 100\n0 0 0 0.25 0 0.75 0 0 0\n24000 0 0 0.25 0 0.75 0 0 0')
  setup.fixture.pcbPort = 2
  const model = compileChannelModels(setup, layout, true, 100, band)
  assert.ok(Math.abs(model.wrap(matched, false, 240e6, undefined, false).s21[0] - 0.75) < 1e-12)
  assert.ok(Math.abs(model.wrap(matched, false, 240e6, undefined, true).s21[0] - 0.25) < 1e-12)
})

test('four single-ended ports project to differential transmission and double the reference', () => {
  const header = '# GHz S RI R 50'
  // P/N are interleaved as PCB P, external P, PCB N, external N.
  const rows = [0, 24].flatMap(f => [
    f + ' 0 0 0.8 0 0 0 0 0',
    '0.8 0 0 0 0 0 0 0',
    '0 0 0 0 0 0 0.8 0',
    '0 0 0 0 0.8 0 0 0',
  ]).join('\n')
  const spec = { fixture: { name: 'test.s4p', text: header + '\n' + rows, ref: 'J1', portOrder: [1, 3, 2, 4] } }
  assert.equal(parseTouchstone(spec.fixture.name, spec.fixture.text).rows.length, 2)
  const { wrap, conditions } = compileChannelModels(spec, layout, true, 100, band)
  assert.ok(Math.abs(wrap(matched, false, 6e9, undefined, false).s21[0] - 0.8) < 1e-12)
  assert.match(conditions.join(' '), /100 Ω.*1\/3\/2\/4/)
  spec.fixture.portOrder = [1, 1, 3, 4]
  assert.throws(() => compileChannelModels(spec, layout, true, 100, band), /四端口/)
})

test('two-port mismatch is renormalized and invalid files or assignments stop the model run', () => {
  const fiftyOhms = optionsFor('# MHz S RI R 50\n0 0.6 0 0.8 0 0.8 0 -0.6 0\n24000 0.6 0 0.8 0 0.8 0 -0.6 0')
  const result = compileChannelModels(fiftyOhms, layout, true, 100, band).wrap(matched, false, 5e9, undefined, false)
  assert.notEqual(result.s11[0], 0.6)
  assert.throws(() => compileChannelModels(optionsFor(through(1.2)), layout, true, 100, band), /非无源/)
  assert.throws(() => compileChannelModels(optionsFor(through(0.5).replace('24000', '100')), layout, true, 100, band), /频率范围不足/)
  assert.throws(() => compileChannelModels(optionsFor(through(0.5)), { ...layout, endpoints: [['U1:3'], ['J1:1']] }, false, 50, band), /端口模式/)
  assert.throws(() => compileChannelModels(receiver(5), { ...layout, modelParts: [{ ref: 'U1', manufacturerPart: 'Other-123' }] }, true, 100, band), /完整料号/)
})

test('IBIS selector, pin overrides and package RLC affect the numerical receiver eye', () => {
  const data = readIbis(ibis(8))
  assert.throws(() => ibisReceiver(data, 'Receiver-123', ['3', '4']), /需要|明确选择/)
  const parsed = ibisReceiver(data, 'Receiver-123', ['3', '4'], 'RX')
  assert.equal(parsed.typical.die, 4e-12)
  assert.ok(Math.abs(parsed.stress.r - 0.12) < 1e-14)
  const timing = resolveHdmiMode({ resolution: '1080p', refreshHz: 60 })
  const small = simulateHdmi(layout, 'D0', timing, false, receiver(1))
  const large = simulateHdmi(layout, 'D0', timing, false, receiver(12))
  assert.ok(large.cases.typical.loss > small.cases.typical.loss + 1)
  assert.ok(large.cases.typical.eye.height < small.cases.typical.eye.height - 0.1)
  assert.match(large.conditions.join(' '), /U1 Receiver-123.*3\/RX、4\/RX/)
  const bad = ibis(4).replace('4 N SelectRX NA NA NA', '4 N SelectRX NA NA 3pF')
  assert.throws(() => ibisReceiver(readIbis(bad), 'Receiver-123', ['3', '4'], 'RX'), /不同/)
})
