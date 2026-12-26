import assert from 'node:assert/strict'
import test from 'node:test'
import { run } from '../cli/eda-tools.mjs'
import { buildSignal, identifyLocalSignals, loadSignalInventory } from '../src/signal-identification.mjs'
import { resolveSignalMode, signalModes } from '../src/signal-modes.mjs'
import { shortestCopperMetrics } from '../src/basic-screening.mjs'

const copper = layerId => ({ kind: 'copper', layerId, thickness: 0.035 })
const dielectric = { kind: 'dielectric', thickness: 0.21, permittivity: 4.4 }
const stackup = { unit: 'mm', totalThickness: 0.525, layers: [
  copper(1), dielectric, copper(15), dielectric, copper(2),
] }
const board = { uuid: 'memory-board', parentProjectUuid: 'fixture-project', name: 'Endpoint verification' }
const part = (Designator, model, pins) => ({ props: { Designator, Value: model, 'Manufacturer Part': model },
  pinInfoMap: Object.fromEntries(Object.entries(pins).map(([number, net]) => [number, { number, net }])) })
const fixture = () => {
  const components = {
    U1: part('U1', 'STM32F407ZGT6', { 1: 'opaque_a', 2: 'opaque_d', 3: 'opaque_oe', 4: 'opaque_we', 5: 'opaque_ce',
      73: 'hidden_cs', 74: 'hidden_clk', 75: 'hidden_miso', 76: 'hidden_mosi', 103: 'usb_n', 104: 'usb_p',
      117: 'unknown_clock', 127: 'FSMC-NE4' }),
    U3: part('U3', 'IS62WV51216EBLL-45TLI', { 5: 'opaque_a', 6: 'opaque_ce', 7: 'opaque_d', 17: 'opaque_we', 41: 'opaque_oe' }),
    U2: part('U2', 'W25Q128JVSIM', { 1: 'hidden_cs', 2: 'hidden_miso', 3: 'VDD_3V3', 5: 'hidden_mosi', 6: 'hidden_clk', 7: 'VDD_3V3' }),
    U8: part('U8', 'External device', { 1: 'FSMC-NE4', 2: 'opaque_d', 3: 'unknown_clock' }),
    J1: part('J1', 'USB Type-C', { A6: 'usb_p', B6: 'usb_p', A7: 'usb_n', B7: 'usb_n' }),
  }
  const names = [...new Set(Object.values(components).flatMap(item => Object.values(item.pinInfoMap).map(pin => pin.net)))]
  return {
    dmt_Pcb: { getCurrentPcbInfo: async () => board },
    pcb_SelectControl: { getAllSelectedPrimitives: async () => [{ getState_Net: () => 'FSMC-NE4' }] },
    pcb_PrimitiveLine: { getAll: async () => names.map(net => ({ getState_Net: () => net })) },
    pcb_PrimitiveArc: { getAll: async () => [] },
    pcb_Net: { getAllNetsName: async () => names, getNetlist: async () => JSON.stringify({ components }) },
  }
}

test('verified physical pins group SRAM and SPI even with opaque nets and put the LCD chip select in fallback', async () => {
  const api = fixture()
  const { groups } = await run(api, { operation: 'memory-buses', boardId: board.uuid })
  const ram = groups.find(bus => bus.protocol === 'sram'), flash = groups.find(bus => bus.protocol === 'spiflash')
  assert.deepEqual([ram.host, ram.ref], ['U1', 'U3'])
  assert.deepEqual(ram.lines.map(line => line.wire), ['A0', 'D0', 'CE', 'OE', 'WE'])
  assert.deepEqual(ram.lines.find(line => line.wire === 'D0').sink, { ref: 'U3', pin: '7' })
  assert.equal(flash.quad, false)
  assert.deepEqual(flash.lines.map(line => line.wire), ['CLK', 'CS', 'IO0', 'IO1'])
  const result = await run(api, { operation: 'signals', boardId: board.uuid })
  assert.equal(result.candidates.find(item => item.id === 'FSMC-NE4').protocol, 'generic')
  assert.ok(!ram.lines.some(line => line.net === 'FSMC-NE4'))
  assert.ok(!result.candidates.some(item => item.id === 'VDD_3V3'))
})

test('USB physical FS pins constrain menus and refuse explicit 480 Mb/s in the CLI', async () => {
  const api = fixture(), inventory = await loadSignalInventory(api)
  const local = identifyLocalSignals(inventory).candidates.find(item => item.protocol === 'usb2')
  const manual = buildSignal(inventory, { protocol: 'usb2', p: 'usb_p', n: 'usb_n' }, 'manual')
  for (const item of [local, manual]) {
    assert.deepEqual(signalModes(item.protocol, item.role, item.operatingProfile).map(mode => mode.id), ['low','full'])
    assert.equal(resolveSignalMode(item.protocol, undefined, item.role, item.operatingProfile).id, 'full')
  }
  const args = { operation: 'analyze-signal', boardId: board.uuid, mode: 'high' }
  await assert.rejects(run(api, { ...args, protocol: 'usb2', signal: 'usb_p' }), /最高 12 Mb\/s/)
  await assert.rejects(run(api, { ...args, selection: ['usb2', 'usb_p', 'usb_n', 'data'] }), /最高 12 Mb\/s/)
})

test('unfamiliar candidates preserve only checkable copper and explain invalid and mixed pairs', async () => {
  const result = await run(fixture(), { operation: 'verify-signals', boardId: board.uuid, signals: [
    ['vendorlink', 'FSMC-NE4', null, 'data'],
    ['usb3', 'FSMC-NE4', 'usb_p', 'data'],
    ['generic', 'missing_net', null, 'data'],
    ['generic', 'unknown_clock', null, 'invalid-role'],
    ['spiflash', 'unknown_clock', null, 'clock'],
  ] })
  assert.equal(result.skipped, 5)
  assert.deepEqual(result.rejected.map(item => item.category), ['unsupported', 'evidence', 'evidence', 'format', 'evidence'])
  assert.match(result.rejected[1].reason, /一个器件/)
  assert.deepEqual(result.candidates.map(item => [item.protocol, item.id]), [['generic', 'FSMC-NE4'], ['generic', 'unknown_clock']])
})

test('a shared routed data pin yields the SRAM endpoint delay and separate off-path copper', () => {
  const node = (ref, pin) => ({ layer: 1, pads: ref ? [{ ref, pin }] : [], edges: [] })
  const [mcu, fork, ram, lcd] = [node('U1', '2'), node(), node('U3', '7'), node('FPC1', '11')]
  const connect = (a, b, length) => {
    const edge = { a, b, layer: 1, length, width: 12 }
    a.edges.push(edge)
    b.edges.push(edge)
  }
  connect(mcu, fork, 300)
  connect(fork, ram, 400)
  connect(fork, lcd, 200)
  const graph = { nodes: [mcu, fork, ram, lcd] }
  const item = shortestCopperMetrics(graph, { stackup }, { source: { ref: 'U1', pin: '2' }, sink: { ref: 'U3', pin: '7' } })
  assert.deepEqual(item.endpoints, ['U1:2', 'U3:7'])
  assert.equal(item.branches, 1)
  assert.ok(Math.abs(item.lengthMm - 17.78) < 1e-8)
  assert.ok(Math.abs(item.offPathMm - 5.08) < 1e-8)
  assert.ok(item.delayPs > 85 && item.delayPs < 135)
  assert.equal(shortestCopperMetrics(graph, { stackup }).delayPs, undefined)
})
