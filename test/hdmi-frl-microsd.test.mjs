import assert from 'node:assert/strict'
import test from 'node:test'
import { simulateHdmi } from '../src/hdmi-channel.mjs'
import { hdmiLanes, hdmiLaneLabel, hdmiPortDecision, hdmiComparisonModes, resolveHdmiMode } from '../src/hdmi-mode.mjs'
import { microSdPorts, sdModesForBus, suggestedSdBus } from '../src/microsd-profile.mjs'
import { simulateMicroSdBus } from '../src/microsd-bus.mjs'
import { prepareCodexRecognition } from '../cli/codex-recognition.mjs'
import { run } from '../cli/eda-tools.mjs'

const section = { height: 0.21, thickness: 0.035, er: 4.4, reference: 'GND', referenceId: 15 }
const pair = { width: 0.11, length: 10, gap: 0.14, ground: 'GND', ref: 'GND', pLength: 10, nLength: 10, section }
const diffLayout = {
  spans: [{ layer: 1, section, length: 10, pLength: 10, nLength: 10, lines: [pair], marks: [] }],
  vias: [], joints: [], loading: [], endpoints: [['U1:3', 'U1:4'], ['J1:1', 'J1:2']],
}
const sdPins = ['SD_DAT2', 'SPI_CS', 'SPI_MOSI', '3V3', 'SPI_SCK', 'GND', 'SPI_MISO', 'SD_DAT1']
const availableNets = new Set(['SPI_SCK', 'SPI_CS', 'SPI_MOSI', 'SPI_MISO'])
const sdSocket = { ref: 'J8', model: 'TF-01 microSD', pins: sdPins.map((net, index) => ({ net, number: index + 1 })) }

test('FRL lists all six rates and treats HDMI CLK as data only in four-lane modes', () => {
  const modes = hdmiComparisonModes({ transport: 'frl' })
  assert.deepEqual(modes.map(mode => [mode.lanes, mode.laneGbps, mode.wireGbps]),
    [[3, 3, 9], [3, 6, 18], [4, 6, 24], [4, 8, 32], [4, 10, 40], [4, 12, 48]])
  assert.deepEqual(hdmiLanes(modes[1]), ['D0', 'D1', 'D2'])
  assert.deepEqual(hdmiLanes(modes[2]), ['D0', 'D1', 'D2', 'CLK'])
  assert.throws(() => simulateHdmi(diffLayout, 'CLK', modes[0]), /不使用/)
  assert.throws(() => resolveHdmiMode({ transport: 'tmds', frl: 'frl3' }), /传输方式/)
  assert.equal(hdmiLaneLabel('CLK', modes[5]), 'Lane 3')
  const clock = simulateHdmi(diffLayout, 'CLK', resolveHdmiMode(), false).cases.typical
  const lane3 = simulateHdmi(diffLayout, 'CLK', modes[5], true).cases.typical
  assert.equal(clock.eye, null)
  assert.ok(Number.isFinite(clock.clockLoss))
  assert.equal(lane3.clockLoss, null)
  assert.ok(lane3.eye.height > 0 && lane3.eye.width > 0 && lane3.delayPs > 0)
  assert.ok(lane3.sweep.some(point => point.frequency > 6e9))
  assert.equal(hdmiPortDecision(Array.from({ length: 3 }, () => ({ decision: 'conditional' })), modes[2]), 'unknown')
  const legacy = simulateHdmi({ ...diffLayout, endpoint: { id: 'TC358743', ref: 'U1' } }, 'D0', modes[0], false)
  assert.equal(legacy.decision, 'fails')
  assert.match(legacy.endpointCheck.reason, /TMDS.*FRL/)
})

test('microSD recognition checks socket pinout, keeps SPI CS and excludes eMMC', () => {
  const [socket] = microSdPorts([sdSocket, { ...sdSocket, model: '8 GB eMMC' },
    { ...sdSocket, pins: sdSocket.pins.filter(pin => pin.number !== 6) }])
  assert.equal(microSdPorts([{ ...sdSocket, model: '8 GB eMMC' }]).length, 0)
  assert.equal(socket.signals.DAT3.net, 'SPI_CS')
  assert.equal(socket.signals.CLK.pin, '5')
  assert.equal(suggestedSdBus(socket, availableNets), 'spi')
  const { review } = prepareCodexRecognition({
    nets: [[1, 'SPI_SCK', [['J8', '5']]], [2, 'SPI_CS', [['J8', '2']]]],
    components: [['J8', 'TF-01 microSD']], namingHints: [['microsd', 1], ['microsd', 2]],
  })
  assert.deepEqual(review, [[1, 'microsd', 1, null, 'clock'], [2, 'microsd', 2, null, 'data']])
  assert.deepEqual(sdModesForBus('sd4').map(({ clockMHz, voltage }) => [clockMHz, voltage]),
    [[25, 3.3], [50, 3.3], [25, 1.8], [50, 1.8], [100, 1.8], [50, 1.8], [208, 1.8]])
  assert.equal(sdModesForBus('sd4').find(mode => mode.id === 'ddr50').rateMHz, 100)
  assert.deepEqual(sdModesForBus('sd1').map(mode => mode.id), ['default', 'high'])
})

const makeBoard = (includeHdmi = false, nativeSd = false) => {
  const socketPins = nativeSd ? ['SD_DAT2', 'SD_DAT3', 'SD_CMD', '3V3', 'SD_CLK', 'GND', 'SD_DAT0', 'SD_DAT1'] : sdPins
  const routed = nativeSd ? socketPins.filter((_, index) => index !== 3 && index !== 5) : [...availableNets]
  const board = { uuid: 'sd-fixture', parentProjectUuid: 'p', name: 'SPI socket' }
  const hdmiPins = includeHdmi ? new Map([[1, 'HDMI_D2P'], [3, 'HDMI_D2N'], [4, 'HDMI_D1P'], [6, 'HDMI_D1N'],
    [7, 'HDMI_D0P'], [9, 'HDMI_D0N'], [10, 'HDMI_CLKP'], [12, 'HDMI_CLKN']]) : new Map()
  const hdmi = [...hdmiPins.values()]
  const tracks = [...routed, ...hdmi].map((net, index) => {
    const hdmiIndex = index - routed.length
    const y = hdmiIndex < 0 ? 100 + 50 * index : 300 + 28 * Math.floor(hdmiIndex / 2) + 10 * (hdmiIndex % 2)
    return { getState_Net: () => net, getState_Layer: () => 1, getState_LineWidth: () => hdmiIndex < 0 ? 14 : 5,
      getState_PrimitiveId: () => 'line-' + net, getState_StartX: () => 0, getState_EndX: () => 160,
      getState_StartY: () => y, getState_EndY: () => y }
  })
  const pinInfoMap = Object.fromEntries(socketPins.map((net, index) => [index + 1, { net, number: String(index + 1) }]))
  const host = Object.fromEntries(Object.entries(pinInfoMap).filter(([, pin]) => routed.includes(pin.net)))
  const hdmiMap = Object.fromEntries([...hdmiPins].map(([number, net]) => [number, { net, number: String(number) }]))
  const copper = layerId => ({ kind: 'copper', layerId, thickness: 0.035 })
  const dielectric = { kind: 'dielectric', thickness: 0.21, permittivity: 4.4 }
  return {
    dmt_Pcb: { getCurrentPcbInfo: async () => board },
    pcb_PrimitiveLine: { getAll: async net => net ? tracks.filter(track => track.getState_Net() === net) : tracks },
    pcb_PrimitiveArc: { getAll: async () => [] }, pcb_PrimitiveVia: { getAll: async () => [] },
    pcb_Layer: { getStackup: async () => ({ unit: 'mm', totalThickness: 0.525,
      layers: [copper(1), dielectric, copper(15), dielectric, copper(2)] }) },
    pcb_PrimitivePoured: { getAll: async () => [{
      getState_Layer: () => 15, getState_PourPrimitiveId: () => 'plane',
      getState_PourFills: () => [{ fill: true, path: { complexPolygon: [[-10, -10, 40, -10, 40, 60, -10, 60]] } }],
    }] },
    pcb_PrimitivePour: { getAll: async () => [{ getState_PrimitiveId: () => 'plane', getState_Net: () => 'GND' }] },
    pcb_PrimitiveComponent: { getAll: async () => ['U1', 'J8', ...(includeHdmi ? ['U2', 'J9'] : [])].map(ref => ({
      getState_PrimitiveId: () => ref, getState_Designator: () => ref,
    })) },
    pcb_Net: {
      getAllNetsName: async () => [...socketPins, ...hdmi],
      getNetlist: async () => JSON.stringify({ components: {
        U1: { props: { Designator: 'U1', Value: 'Host' }, pinInfoMap: host },
        J8: { props: { Designator: 'J8', Value: sdSocket.model }, pinInfoMap },
        ...(includeHdmi ? { U2: { props: { Designator: 'U2', Value: 'Host' }, pinInfoMap: hdmiMap },
          J9: { props: { Designator: 'J9', Value: 'HDMI Type A' }, pinInfoMap: hdmiMap } } : {}),
      } }),
      getAllPrimitivesByNet: async net => {
        const y = tracks.find(track => track.getState_Net() === net)?.getState_StartY()
        if (y === undefined) return []
        const hdmiPin = Object.values(hdmiMap).find(pin => pin.net === net)?.number
        const ends = hdmiPin ? ['U2', 'J9'] : ['U1', 'J8']
        return [0, 160].map((x, index) => ({ pcbItemPrimitiveType: 'ComponentPad', parentId: ends[index],
          layerId: 1, num: hdmiPin ?? String(socketPins.indexOf(net) + 1), center: { x, y } }))
      },
    },
  }
}

test('CLI extracts and solves a routed SPI socket and rejects four-bit SD on missing pins', async () => {
  const api = makeBoard()
  const found = await run(api, { operation: 'sd-buses' })
  assert.equal(found.connectors.length, 1)
  assert.equal(found.connectors[0].suggestedMode, 'spi')
  const args = { operation: 'analyze-sd', boardId: found.board.id, connector: 'J8' }
  const spi = await run(api, { ...args, bus: 'spi', mode: 'ALL' })
  assert.deepEqual(spi.modes.map(row => row.mode.clockMHz), [0.4, 12.5, 25])
  for (const row of spi.modes) {
    assert.deepEqual(row.lines.map(line => line.label), ['SCK', 'MOSI', 'MISO', 'CS'])
    assert.ok(row.lines.every(line => line.lossDb !== undefined), JSON.stringify(row.lines))
    assert.ok(row.lines.find(line => line.label === 'MISO').eye.height > 0)
    assert.ok(row.timing.clockDelayPs > 0)
    assert.equal(row.decision, 'conditional')
  }
  const sd1 = await run(api, { ...args, bus: 'sd1', mode: 'high' })
  assert.ok(sd1.lines.find(line => line.label === 'DAT0').reverseEye.height > 0)
  await assert.rejects(run(api, { ...args, bus: 'sd1', mode: 'sdr104' }), /有效的速率档位/)
  const sd4 = await run(api, { ...args, bus: 'sd4', mode: 'sdr104' })
  assert.equal(sd4.decision, 'fails')
  assert.match(sd4.conditions.join(' '), /1\.8 V.*调谐/)
  assert.deepEqual(sd4.lines.filter(line => line.unconnected).map(line => line.wire), ['DAT1', 'DAT2'])
  await assert.rejects(run(api, { ...args, bus: 'spi', mode: 'sdr104' }), /有效的速率档位/)
  await assert.rejects(run(api, { ...args, boardId: 'other' }), /PCB|board/i)
})

test('CLI calculates the required FRL lanes from a Type A layout across all six rates', async () => {
  const api = makeBoard(true)
  const found = await run(api, { operation: 'pairs' })
  assert.equal(found.pairs.length, 4)
  const args = { operation: 'analyze', boardId: found.board.id, connector: 'J9', transport: 'frl' }
  const result = await run(api, { ...args, lane: 'ALL', mode: 'ALL' })
  assert.equal(result.modes.length, 6)
  assert.deepEqual(result.modes.map(row => row.channels.length), [3, 3, 4, 4, 4, 4])
  for (const row of result.modes) {
    assert.ok(Number.isFinite(row.delaySpreadPs), JSON.stringify(row.channels))
    assert.ok(row.channels.every(channel => channel.laneName.startsWith('Lane ')))
  }
  const lane3 = await run(api, { ...args, lane: 'L3', mode: { frl: 'frl3' }, plotData: true })
  assert.equal(lane3.channels[0].laneName, 'Lane 3')
  assert.equal(lane3.channels[0].lane, 'CLK')
  const inactive = await run(api, { ...args, lane: 'L3', mode: { frl: 'frl1' } })
  assert.equal(inactive.channels.length, 0)
})

test('CLI evaluates all native four-bit speeds with bidirectional CMD and DAT eyes', async () => {
  const api = makeBoard(false, true)
  const found = await run(api, { operation: 'sd-buses' })
  assert.equal(found.connectors[0].suggestedMode, 'sd4')
  const { modes } = await run(api, { operation: 'analyze-sd', boardId: found.board.id, connector: 'J8', mode: 'ALL' })
  assert.equal(modes.length, 7)
  for (const result of modes) {
    assert.equal(result.lines.length, 6)
    assert.ok(result.lines.every(line => Number.isFinite(line.lossDb)))
    assert.ok(result.lines.slice(1).every(line => line.eye?.height > 0 && line.reverseEye?.height > 0))
    assert.ok(Number.isFinite(result.timing.largestFromClockPs))
  }
})

test('SD distinguishes missing route evidence from physically missing required wiring', () => {
  const input = { bus: 'sd1', port: { ref: 'J8' }, routes: [
    { wire: 'CLK', label: 'CLK', net: 'SCK', candidate: { protocol: 'microsd', nets: ['SCK'] }, detail: '路径被断开' },
  ], components: [] }
  assert.equal(simulateMicroSdBus(input, 'default').decision, 'unknown')
  input.routes.push({ wire: 'DAT0', label: 'DAT0', detail: '缺线', unconnected: true })
  assert.equal(simulateMicroSdBus(input, 'default').decision, 'fails')
})
