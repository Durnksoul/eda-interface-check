import assert from 'node:assert/strict'
import test from 'node:test'
import { boardCoverage, analyzeBoard, assignBoardDepth, boardReportMarkdown, boardReportSummary, describeBoardDepth, describeBoardFinding, topBoardFinding } from '../src/board-report.mjs'
import { sameApiTarget, chooseBoardDepth } from '../src/ai-models.mjs'
import { channelSection, lineParameters } from '../src/stackup-channel.mjs'
import { readCopperGraph } from '../src/signal-route.mjs'
import { readSignalLayout } from '../src/signal-layout.mjs'
import { resolveSignalMode } from '../src/signal-modes.mjs'
import { simulateSignal } from '../src/signal-channel.mjs'
import { run } from '../cli/eda-tools.mjs'
import { focusBoardFinding } from '../src/board-locate.mjs'
import { boardPrototypeAdvice } from '../src/board-prototype-advice.mjs'

const adviceRow = (net, assumption = '默认档', extra = {}) => ({
  net, assumption, protocol: 'usb2', endpoints: [['U1', '1'], ['J1', '2']],
  risk: 0, issues: [], missing: [], ...extra,
})
const adviceMode = (mode, decision, extra = {}) => ({ mode, decision, ...extra })

test('prototype advice checks the representative mode and ignores higher failure in an all-mode comparison', () => {
  const result = boardPrototypeAdvice({
    nets: [adviceRow('DP'), adviceRow('DM')], issues: [],
    channels: [{ protocol: 'usb2', nets: ['DP', 'DM'],
      defaultModeId: 'full', modes: [adviceMode('高速档', 'fails', { modeId: 'high' }), adviceMode('默认档', 'works', { modeId: 'full' })] }],
  })
  assert.equal(result.state, 'ready')
  assert.equal(result.blockers.length, 0)
  assert.equal(result.pending.length, 0)
})

test('prototype advice counts a failing differential channel once and shows the cause', () => {
  const result = boardPrototypeAdvice({
    nets: [adviceRow('DP'), adviceRow('DM')], issues: [],
    channels: [{ protocol: 'usb2', nets: ['DP', 'DM'], assumedDefault: true,
      modes: [adviceMode('默认档', 'fails', { problems: ['端点速率不支持。'] })] }],
  })
  assert.equal(result.state, 'blocked')
  assert.equal(result.blockers.length, 1)
  assert.equal(result.blockers[0].reason, '端点速率不支持。')
  assert.equal(result.blockers[0].where, undefined)
})

test('prototype advice stays pending with only a geometry scan or missing representative modes', () => {
  const nets = [adviceRow('PWM', '假设边沿', { protocol: null })]
  assert.equal(boardPrototypeAdvice({ nets, channels: [], issues: [] }).state, 'review')
  const result = boardPrototypeAdvice({
    nets: [adviceRow('DP'), adviceRow('DM')], issues: [],
    channels: [{ protocol: 'usb2', nets: ['DP', 'DM'], modes: [adviceMode('较高档', 'works')] }],
  })
  assert.equal(result.state, 'review')
  assert.match(result.pending[0].reason, /默认工作档位/)
})

test('prototype advice groups uncovered memory lines and retains precise locations for independent findings', () => {
  const where = { layer: 'TOP', pointMm: [4, 3] }
  const result = boardPrototypeAdvice({
    nets: [adviceRow('ADDR0'), adviceRow('ADDR1'), adviceRow('CLK', '默认档', {
      risk: 80, issues: [{ kind: 'via', score: 80, where, nearestGroundMm: 6 }],
    })],
    issues: [],
    memoryBuses: [{ id: 'mem', host: 'U1', ref: 'U2', nets: ['ADDR0', 'ADDR1'] }],
    channels: [{ protocol: 'usb2', nets: ['CLK'], assumedDefault: true, modes: [adviceMode('默认档', 'works')] }],
  })
  assert.equal(result.state, 'review')
  assert.deepEqual(result.pending.map(item => [item.name, item.where]), [['U1 / U2', undefined], ['CLK', where]])
})

test('prototype advice shows a missing device even when a channel yielded a provisional result', () => {
  const result = boardPrototypeAdvice({
    nets: [adviceRow('RX')], issues: [],
    channels: [{ protocol: 'usb2', nets: ['RX'], assumedDefault: true,
      modes: [adviceMode('默认档', 'conditional', { missingParts: [{ ref: 'D3', partNumber: 'ESD123' }] })] }],
  })
  assert.equal(result.state, 'review')
  assert.match(result.pending[0].reason, /D3.*ESD123/)
})

test('board findings select the source and zoom to a local rectangle in PCB units before hiding the report', async () => {
  const calls = []
  const api = {
    dmt_Pcb: { getCurrentPcbInfo: async () => ({ uuid: 'board', parentProjectUuid: 'project' }) },
    dmt_EditorControl: {
      openDocument: async uuid => { calls.push(['open', uuid]); return 'tab' },
      zoomToRegion: async (...args) => { calls.push(['zoom', ...args]); return true },
    },
    pcb_SelectControl: { doSelectPrimitives: async ids => { calls.push(['select', ids]); return true } },
    sys_IFrame: { hideIFrame: async id => { calls.push(['hide', id]); return true } },
  }
  const info = { id: 'board', projectId: 'project' }
  assert.equal(await focusBoardFinding(api, { pointMm: [2.54, -5.08], primitiveIds: ['line'] }, info), true)
  assert.deepEqual(calls.map(call => call[0]), ['open', 'select', 'zoom', 'hide'])
  const [, l, r, t, b, tab] = calls[2]
  assert.equal(tab, 'tab')
  assert.ok(Math.abs((l + r) / 2 - 100) < 1e-9)
  assert.ok(Math.abs((t + b) / 2 + 200) < 1e-9)
  assert.ok(Math.abs((r - l) * 0.0254 - 4) < 1e-9)
  await assert.rejects(focusBoardFinding(api, { pointMm: [0, 0] }, { ...info, id: 'another' }), /已切换/)
  assert.equal(calls.length, 4)
})

test('a coordinate-only finding can use exact-center zoom when region zoom is unsupported', async () => {
  const coordinate = []
  const api = {
    dmt_Pcb: { getCurrentPcbInfo: async () => ({ uuid: 'board' }) },
    dmt_EditorControl: { zoomToRegion: async () => false,
      zoomTo: async (...args) => { coordinate.push(...args); return { left: -40, right: 40, top: -10, bottom: 10 } } },
  }
  assert.equal(await focusBoardFinding(api, { pointMm: [0, 0], primitiveIds: [] }, { id: 'board' }), false)
  assert.deepEqual(coordinate, [0, 0, 200, undefined])
})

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
  assert.equal(solved.status, 'PARTIAL')
  assert.ok(solved.reasonCodes.includes('MISSING_OPERATING_POINT'))
  assert.ok(Number.isFinite(solved.delayPs))
  assert.deepEqual(result.coverage, boardReportSummary(result).coverage)
  assert.match(boardReportMarkdown(result), /路径时延约/)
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


test('temporary API key is scoped to the exact provider and base', () => {
  const target = { provider: 'openai', base: 'https://api.openai.com/v1' }
  assert.equal(sameApiTarget(target, { ...target }), true)
  for (const other of [undefined, { ...target, provider: 'responses' }, { ...target, base: 'https://other.invalid' },
    { provider: 'codex' }]) assert.equal(sameApiTarget(target, other), false)
})

test('board coverage counts nets once and does not count failed reads as measurements', () => {
  const report = { nets: ['DP', 'DM', 'CLK', 'IO'], channels: [
    { nets: ['DP', 'DM'], modes: [{ status: 'PASS', lossDb: 0 }, { status: 'FAIL', lossDb: 3 }] },
    { nets: ['CLK'], modes: [{ status: 'INSUFFICIENT' }] },
  ] }
  assert.deepEqual(boardCoverage(report), { total: 4, measured: 2, percent: 50, attemptedOnly: 1, screenOnly: 1,
    counts: { PASS: 1, CONDITIONAL: 0, FAIL: 1, PARTIAL: 0, INSUFFICIENT: 1 } })
  assert.equal(boardCoverage({ nets: [], channels: [] }).percent, null)
})

test('unidentified low risk net prevents a blanket pass, modes use IDs not translated text', () => {
  const report = { nets: [adviceRow('DP'), adviceRow('AUX', null, { protocol: null })], issues: [],
    channels: [{ nets: ['DP'], defaultModeId: 'full', modes: [{ modeId: 'full', mode: 'FS', decision: 'works' }] }] }
  assert.equal(boardPrototypeAdvice(report).state, 'review')
  report.nets.pop()
  assert.equal(boardPrototypeAdvice(report).state, 'ready')
})

test('CLI and board use the same endpoint path and response for a generic inner trace', async () => {
  const api = fixture()
  const report = await analyzeBoard(api, { maxChannels: 4 })
  const mode = report.channels.find(channel => channel.nets.includes('DATA')).modes[0]
  const single = await run(api, { boardId: board.uuid, operation: 'analyze-signal', selection: ['generic', 'DATA', null, 'data'] })
  assert.equal(mode.delayPs, single.delayPs)
  assert.equal(mode.lossDb, single.frequencyResponse.insertionLossDb)
  assert.equal(mode.verdict, single.verdict)
  assert.equal(mode.status, single.status)
  assert.deepEqual(mode.reasonCodes, single.reasonCodes)
})

test('invalid primitive retains the original failure in the board and in Markdown', async () => {
  const api = fixture()
  const lines = await api.pcb_PrimitiveLine.getAll()
  api.pcb_PrimitiveLine.getAll = async () => [...lines, {
    getState_Net: () => 'DATA', getState_PrimitiveId: () => { throw new Error('sample geometry failure') },
  }]
  const report = await analyzeBoard(api, { maxChannels: 0 })
  assert.match(report.nets.find(row => row.net === 'DATA').missing.join(' '), /sample geometry failure/)
  assert.match(boardReportMarkdown(report), /sample geometry failure/)
})

test('a matching display label without a stable mode ID is not evidence of a pass', () => {
  const report = { nets: [adviceRow('A')], issues: [],
    channels: [{ nets: ['A'], modes: [adviceMode('默认档', 'works')] }] }
  assert.equal(boardPrototypeAdvice(report).state, 'review')
})

test('board and CLI time the same flash bus including all four paths',async()=>{
  const api=fixture()
  const map={DATA:'2',SPI_CLK:'6',RX:'5',LED_EN:'1'}
  const pinInfoMap=Object.fromEntries(Object.entries(map).map(([net,number])=>[number,{number,net}]))
  const part=(Designator,model)=>({props:{Designator,'Manufacturer Part':model},pinInfoMap})
  api.pcb_Net.getNetlist=async()=>JSON.stringify({components:{U1:part('U1','STM32F407ZGT6'),U2:part('U2','W25Q128JVSIQ')}})
  const read=api.pcb_Net.getAllPrimitivesByNet
  api.pcb_Net.getAllPrimitivesByNet=async net=>(await read(net)).map(p=>({...p,num:map[net]}))
  const cli=await run(api,{operation:'analyze-memory',boardId:board.uuid,group:'spiflash:U1:U2'})
  assert.equal(cli.timing.measured,4)
  const report=await analyzeBoard(api,{maxChannels:1})
  assert.equal(report.channels.length,1)
  assert.equal(report.timings[0].maxMHz,cli.timing.maxMHz)
  assert.ok(report.timings[0].modes.length>0)
  assert.match(boardReportMarkdown(report),/总线时序/)
  assert.ok(report.optimizations.length)
  assert.ok(report.nets.find(n=>n.net==='DATA').concurrentNext.afterPercent < report.nets.find(n=>n.net==='DATA').concurrentNext.percent)
})
