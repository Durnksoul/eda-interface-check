import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeBoard, assignBoardDepth, boardReportMarkdown, boardReportSummary, describeBoardDepth, describeBoardFinding, topBoardFinding } from '../src/board-report.mjs'
import { chooseBoardDepth } from '../src/ai-models.mjs'
import { channelSection, lineParameters } from '../src/stackup-channel.mjs'
import { readCopperGraph } from '../src/signal-route.mjs'
import { readSignalLayout } from '../src/signal-layout.mjs'
import { resolveSignalMode } from '../src/signal-modes.mjs'
import { simulateSignal } from '../src/signal-channel.mjs'
import { run } from '../cli/eda-tools.mjs'

const copper = layerId => ({ kind: 'copper', layerId, thickness: 0.035 })
const dielectric = (thickness = 0.25) => ({ kind: 'dielectric', thickness, permittivity: 4 })
const stackup = { unit: 'mm', totalThickness: 1.21, layers: [
  copper(1), dielectric(), copper(15), dielectric(), copper(16), dielectric(), copper(17), dielectric(), copper(2),
] }
const rectangle = [-10, -20, 200, -20, 200, 200, -10, 200]
const coverageWithHole = [rectangle, [20, 65, 80, 65, 80, 75, 20, 75]]
const board = { uuid: 'fixture-board', parentProjectUuid: 'fixture-project', name: 'Report fixture' }
const trace = (id, net, width, y, layer = 16) => ({
  getState_Net: () => net, getState_Layer: () => layer, getState_LineWidth: () => width,
  getState_PrimitiveId: () => id, getState_StartX: () => 0, getState_EndX: () => 1200,
  getState_StartY: () => y, getState_EndY: () => y,
})
function fixture() {
  const traces = [trace('t-data', 'DATA', 6, 30), trace('t-spi', 'SPI_CLK', 6, 38), trace('t-rx', 'RX', 6, 45),
    trace('t-led', 'LED_EN', 6, 700), trace('t-pwr', 'VDD_3V3', 12, 1500)]
  const fill = layer => ({
    getState_Layer: () => layer, getState_PourPrimitiveId: () => 'p' + layer,
    getState_PourFills: () => [{ fill: true, path: { complexPolygon: layer === 15 ? coverageWithHole : [rectangle] } }],
  })
  const pinInfoMap = Object.fromEntries(traces.map(track => [track.getState_Net(), { net: track.getState_Net(), number: track.getState_Net() }]))
  const api = {
    dmt_Pcb: { getCurrentPcbInfo: async () => board },
    pcb_PrimitiveLine: { getAll: async net => net ? traces.filter(line => line.getState_Net() === net) : traces },
    pcb_PrimitiveArc: { getAll: async () => [] },
    pcb_PrimitiveVia: { getAll: async () => [] },
    pcb_PrimitiveComponent: { getAll: async () => ['U1', 'U2'].map(ref => ({
      getState_PrimitiveId: () => ref, getState_Designator: () => ref,
    })) },
    pcb_PrimitivePoured: { getAll: async () => [fill(15), fill(17)] },
    pcb_PrimitivePour: { getAll: async () => [15, 17].map(id => ({
      getState_PrimitiveId: () => 'p' + id, getState_Net: () => 'GND',
    })) },
    pcb_Layer: { getStackup: async () => stackup },
    pcb_Net: {
      getAllNetsName: async () => [...Object.keys(pinInfoMap), 'UNROUTED', 'GND'],
      getNetlist: async () => JSON.stringify({ components: {
        U1: { props: { Designator: 'U1' }, pinInfoMap }, U2: { props: { Designator: 'U2' }, pinInfoMap },
      } }),
      getAllPrimitivesByNet: async net => {
        const y = traces.find(track => track.getState_Net() === net).getState_StartY()
        return [0, 1200].map((x, i) => ({ pcbItemPrimitiveType: 'ComponentPad', parentId: 'U' + (i + 1),
          layerId: 16, num: net, center: { x, y } }))
      },
    },
  }
  return api
}

test('whole board lists low speed, keeps supply separate, localizes coupling and a gap, then solves a generic inner channel', async () => {
  const api = fixture()
  const snapshots = []
  const result = await analyzeBoard(api, { maxChannels: 4, onUpdate: report => snapshots.push(report.channels.length) })
  assert.equal(snapshots[0], 0)
  assert.deepEqual(result.nets.map(item => item.net).sort(), ['DATA', 'LED_EN', 'RX', 'SPI_CLK'])
  assert.deepEqual(result.references, ['VDD_3V3'])
  const data = result.nets.find(item => item.net === 'DATA')
  const coupling = data.issues.find(item => item.kind === 'coupling')
  assert.ok(coupling.where.primitiveIds.includes('t-data'))
  assert.ok(coupling.nextPercent > 0)
  assert.ok(coupling.suggestion.after < coupling.suggestion.before)
  assert.equal(describeBoardFinding(coupling).label, '相邻走线耦合')
  assert.equal(data.concurrentNext.count, 2)
  const led = result.nets.find(item => item.net === 'LED_EN')
  assert.ok(led.uncoveredMm > 10)
  assert.ok(led.issues.some(item => item.kind === 'return' && item.where.layer === 16))
  assert.equal(topBoardFinding(led).label, '参考面开口')
  assert.match(topBoardFinding(led).detail, /mm 缺可核对地铜/)
  assert.deepEqual(describeBoardFinding({ kind: 'impedance', ohms: 75, targetOhms: 100, differential: true }).detail,
    '75.0 Ω / 目标 100 Ω，低 25%')
  const solved = result.channels.find(item => item.nets.includes('DATA')).modes[0]
  assert.ok(Number.isFinite(solved.lossDb))
  assert.equal(solved.decision, 'unknown')
  assert.equal(boardReportSummary(result).counts.signals, 4)
  assert.match(boardReportMarkdown(result), /优化情景[\s\S]+LED_EN|LED_EN[\s\S]+优化情景/)
  const cli = await run(api, { operation: 'board-report', boardId: board.uuid, maxChannels: 0, summaryOnly: true })
  assert.equal(cli.counts.channelRuns, 0)
  await assert.rejects(run(api, { operation: 'board-report', boardId: 'wrong', maxChannels: 0 }), /已切换/)
})

test('verified stripline and inner via geometry participate in the channel', async () => {
  const inner = channelSection(stackup, 16)
  assert.deepEqual(inner.referenceIds, [15, 17])
  assert.ok(lineParameters(0.15, inner).ohms > 50)
  assert.equal(lineParameters(0.15, { ...inner, supported: false }), null)
  const graph = readCopperGraph({ net: 'A', pads: [], lines: [
    { a: [0, 0], b: [100, 0], width: 7, layer: 1 },
    { a: [100, 0], b: [200, 0], width: 7, layer: 16 },
  ], vias: [{ point: [100, 0], hole: 10, d: 24, layers: [1, 16], barrelMm: 0.53, stubMm: 0.5 }] }, {}, new Map())
  assert.ok(graph.nodes.find(node => node.layer === 16).edges.some(edge => edge.via?.stubMm === 0.5))
  const api = fixture()
  const candidate = { protocol: 'usb3', nets: ['DATA', 'SPI_CLK'], role: 'data' }
  const layout = await readSignalLayout(api, { board, candidates: [candidate], components: [
    { ref: 'U1', pins: [] }, { ref: 'U2', pins: [] },
  ] }, candidate)
  const result = simulateSignal(layout, candidate, resolveSignalMode('usb3', 'gen1', 'data'), false)
  assert.ok(result.eye.width > 0)
  assert.equal(result.groundCoverage, 1)
  assert.ok(result.impedanceOhms > 0)
})

test('whole-board report explains AI adoption, skipped requests and offline fallback', async () => {
  const api = fixture()
  let requests = 0, allowAi = true
  const states = []
  api.sys_ClientUrl = { request: async (_url, _method, body) => {
    requests++
    if (!allowAi) return { ok: false, status: 429 }
    const { rows } = JSON.parse(JSON.parse(body).input)
    return { ok: true, json: async () => ({ output_text: JSON.stringify({ ids: [rows[0][0]] }) }) }
  } }
  const opts = { config: { provider: 'responses', model: 'test-model' }, apiKey: 'fixture' }
  const report = await analyzeBoard(api, { ...opts, maxChannels: 1, onUpdate: current => states.push(current.depth.state) })
  assert.equal(states[0], 'ranking')
  assert.equal(report.depth.state, 'ranked')
  assert.equal(report.depth.accepted, 1)
  assert.equal(report.depth.scheduled, 1)
  assert.equal(report.nets.find(net => net.calculations.length).depth.source, 'ai-agrees')
  assert.match(boardReportMarkdown(report), /联网 AI 已参与分配[\s\S]+采纳 1 条/)
  const allFit = await analyzeBoard(api, { ...opts, maxChannels: 8 })
  assert.equal(allFit.depth.state, 'all-fit')
  assert.match(describeBoardDepth(allFit.depth).detail, /未请求 AI/)
  assert.equal(requests, 1)
  allowAi = false
  const fallback = await analyzeBoard(api, { ...opts, maxChannels: 1 })
  assert.equal(fallback.depth.state, 'fallback')
  assert.equal(fallback.channels.length, 1)
  assert.match(describeBoardDepth(fallback.depth).detail, /429/)
  assert.equal(fallback.nets.find(net => net.calculations.length).depth.source, 'local')
})

test('AI depth choices cannot hide critical jobs or add unknown IDs', async () => {
  const jobs = [{ id: 8, risk: 90 }, { id: 1, risk: 62 }, { id: 2, risk: 10 }]
  assert.deepEqual(assignBoardDepth(jobs, 2, [42, 2, 2]).map(item => item.id), [8, 2])
  assert.deepEqual(assignBoardDepth(jobs, 1, [1]).map(item => item.id), [8])
  const mixed = [...jobs, { id: 22, risk: 5, candidate: { protocol: 'usb2' } }]
  assert.deepEqual(assignBoardDepth(mixed, 2).map(item => item.id), [8, 22])
  const crowded = [{ id: 8, risk: 90, candidate: { protocol: 'hdmi' } },
    { id: 9, risk: 89, candidate: { protocol: 'hdmi' } }, { id: 22, risk: 30, candidate: { protocol: 'usb2' } }]
  assert.deepEqual(assignBoardDepth(crowded, 2).map(item => item.id), [8, 22])
  const config = { provider: 'responses', model: 'test-model' }
  const input = { limit: 1, rows: [[8, 1, 90, 30, 55, 0, 3, 0, 2]], families: ['hdmi'] }
  let answer = '{"ids":[8]}'
  let sent
  const api = { sys_ClientUrl: { request: async (_url, _method, body) => {
    sent = JSON.parse(body)
    return { ok: true, json: async () => ({ output_text: answer }) }
  } } }
  assert.deepEqual((await chooseBoardDepth(api, config, input, 'key')).ids, [8])
  assert.deepEqual(JSON.parse(sent.input).rows, input.rows)
  answer = '{"ids":[101]}'
  await assert.rejects(chooseBoardDepth(api, config, input, 'key'), /没有返回有效/)
})

