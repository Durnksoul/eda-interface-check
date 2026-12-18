import { analyzeBoard, boardReportSummary } from '../src/board-report.mjs'
import { loadHdmiPairs, readBoardGeometry, readHdmiLayout } from '../src/hdmi-layout.mjs'
import { simulateHdmi } from '../src/hdmi-channel.mjs'
import { hdmiComparisonModes, hdmiPortDecision, resolveHdmiMode, tmdsUnavailable } from '../src/hdmi-mode.mjs'
import { loadSignalNets } from '../src/signal-nets.mjs'
import { readSignalLayout } from '../src/signal-layout.mjs'
import { resolveSignalMode, signalModes, signalProtocols } from '../src/signal-modes.mjs'
import { signalAnalysisFailure, signalVerdicts, simulateSignal } from '../src/signal-channel.mjs'
import { loadSignalInventory, identificationInput, readIdentifiedSignals } from '../src/signal-identification.mjs'
import { hdmiEndpoint, hdmiEndpointCheck, hdmiEndpointVerdict } from '../src/hdmi-endpoints.mjs'

function assertBoard(snapshot, boardId) {
  if (boardId !== undefined && boardId !== snapshot.board.uuid) {
    throw new Error('当前 PCB 已切换，请重新运行 inventory。')
  }
}

async function routedInventory(api, boardId) {
  const snapshot = await loadSignalInventory(api)
  assertBoard(snapshot, boardId)
  if (snapshot.routingError) throw new Error(snapshot.routingError)
  return snapshot
}

function verifySignals(inventory, rows) {
  if (!Array.isArray(rows)) throw new Error('请传入由 [接口, P 网或单线网, N 网或 null, 用途] 组成的 signals 数组。')
  const { names, hints } = identificationInput(inventory)
  const netIds = new Map(names.map((name, i) => [name, i + 1]))
  const signals = rows.map(row => {
    if (!Array.isArray(row) || row.length !== 4) return row
    const [protocol, p, n, role] = row
    return [protocol, netIds.get(p) ?? 0, n === null ? null : netIds.get(n) ?? 0, role]
  })
  return readIdentifiedSignals(inventory, names, hints, JSON.stringify({ signals }))
}

async function identificationBoard(api, boardId) {
  if (typeof boardId !== 'string' || !boardId) throw new Error('请传入 inventory 返回的 board.id 作为 boardId。')
  return routedInventory(api, boardId)
}

function summarizeChannel({ result, layout, pair }, plotData) {
  const cases = Object.fromEntries(Object.entries(result.cases).map(([name, value]) => [name, {
    lengthMm: value.length,
    nyquistLossDb: value.loss,
    nyquistReflectionDb: value.s11,
    upperLossDb: value.upperLoss,
    loss3GHzDb: value.loss3,
    clockLossDb: value.clockLoss,
    ...(result.mode.nyquistMHz === 742.5 ? { loss742MHzDb: value.loss, reflection742MHzDb: value.s11 } : {}),
    ...(result.mode.clockMHz === 148.5 ? { clockLoss148MHzDb: value.clockLoss } : {}),
    eyeHeight: value.eye?.height,
    eyeWidthUi: value.eye?.width,
  }]))
  const sections = result.cases.typical.order.filter(section => Number.isFinite(section.ohms))
  return {
    lane: pair.lane, connector: pair.connector, source: layout.source, p: pair.p, n: pair.n,
    decision: result.decision, verdict: result.verdict, upperLossMHz: result.upperLossMHz, cases,
    pcbDecision: result.pcbDecision, endpointCheck: result.endpointCheck, usesExternalModels: result.usesExternalModels,
    referencedSpans: result.summary,
    returnPath: result.coverage, loading: result.loading, conditions: result.conditions, limits: result.limits,
    unmodeledPads: result.unmodeledPads, failedChecks: result.failedChecks,
    layerChangesPerTrace: layout.vias.length,
    longestImpedanceSection: result.longestImpedanceSection,
    ...(plotData ? { plotData: {
      stressSweep: result.cases.stress.sweep,
      stressEye: result.cases.stress.eye?.traces.filter((_, i) => i % 5 === 0),
      impedance: sections.map(section => ({ startMm: section.from, lengthMm: section.length, ohms: section.ohms })),
    } } : {}),
  }
}

// Runs inside an official EDA CLI session and dispatches fixed read-only operations.
export async function run(api, args) {
  if (args.operation === 'board-report') {
    const result = await analyzeBoard(api, { boardId: args.boardId, maxChannels: args.maxChannels, allModes: args.allModes === true })
    return args.summaryOnly === true ? { ...boardReportSummary(result),
      highRisk: result.nets.filter(net => net.risk >= 65).slice(0, 20).map(({ net, protocol, risk, missing }) => ({ net, protocol, risk, missing })),
      channels: result.channels.map(({ nets, modes, protocol }) => ({ nets, protocol, modes })),
    } : result
  }
  if (args.operation === 'inventory') {
    const snapshot = await routedInventory(api, args.boardId)
    const input = identificationInput(snapshot)
    return { board: { id: snapshot.board.uuid, name: snapshot.board.name }, selected: snapshot.selected,
      routedNetworkCount: input.names.length, ...JSON.parse(input.input) }
  }
  if (args.operation === 'verify-signals') {
    const snapshot = await identificationBoard(api, args.boardId)
    return { board: { id: snapshot.board.uuid, name: snapshot.board.name }, ...verifySignals(snapshot, args.signals) }
  }
  if (args.operation === 'signals' || args.operation === 'analyze-signal') return runSignal(api, args)
  const snapshot = await loadHdmiPairs(api)
  assertBoard(snapshot, args.boardId)
  const board = { name: snapshot.board.name, id: snapshot.board.uuid }
  if (args.operation === 'pairs') return { board, pairs: snapshot.pairs }
  if (args.operation !== 'analyze') throw new Error('Unknown PCB operation.')
  if (typeof args.connector !== 'string' || !args.connector.trim() ||
      !['CLK', 'D0', 'D1', 'D2', 'ALL'].includes(args.lane)) {
    throw new Error('Pass a connector from the pairs operation and a lane of CLK, D0, D1, D2 or ALL.')
  }
  const candidates = snapshot.pairs.filter(pair => pair.connector === args.connector)
  if (!candidates.length) throw new Error(`No HDMI connector ${args.connector} was found on the active PCB.`)
  if (args.channelModels && args.lane === 'ALL') throw new Error('使用外接模型时，请明确指定一个 HDMI lane。')
  const modes = args.mode === 'ALL' ? hdmiComparisonModes() : [resolveHdmiMode(args.mode)]
  const scope = args.channelModels ? 'HDMI TMDS screening with user-supplied channel models, simulated' :
    'PCB-only HDMI TMDS screening, simulated, no hardware measurement'
  const lanes = args.lane === 'ALL' ? ['CLK', 'D0', 'D1', 'D2'] : [args.lane]
  let geometry
  const ready = modes.some(mode => mode.supported) ? await Promise.all(lanes.map(async lane => {
    const pair = candidates.find(item => item.lane === lane)
    if (!pair) return { lane, detail: 'No matching pair was identified.' }
    try {
      geometry ??= readBoardGeometry(api)
      const layout = await readHdmiLayout(api, snapshot, pair, geometry)
      return { lane, pair, layout }
    } catch (error) {
      return { lane, pair, detail: String(error?.message || error) }
    }
  })) : []
  const results = modes.map(mode => {
    if (!mode.supported) return { mode, decision: 'unknown', verdict: 'TMDS 预计不能用', channels: [], detail: tmdsUnavailable }
    const plotData = args.plotData === true && lanes.length === 1 && args.mode !== 'ALL'
    const channels = ready.map(({ lane, pair, layout, detail }) => {
      try {
        if (!layout) throw new Error(detail)
        const result = simulateHdmi(layout, lane, mode, plotData, args.channelModels)
        return summarizeChannel({ result, layout, pair }, plotData)
      } catch (error) {
        const endpointCheck = pair && hdmiEndpointCheck(hdmiEndpoint(snapshot.components, pair), mode)
        return { lane, decision: endpointCheck?.decision === 'fails' ? 'fails' : 'unknown',
          pcbDecision: 'unknown', detail: String(error?.message || error), endpointCheck }
      }
    })
    const decision = channels.length === 1 ? channels[0].decision : hdmiPortDecision(channels)
    return { mode, decision, channels, verdict: channels.some(item => item.endpointCheck?.decision === 'fails') ?
      hdmiEndpointVerdict : signalVerdicts[decision] }
  })
  return { board, scope, ...(args.mode === 'ALL' ? { modes: results } : results[0]) }
}

async function runSignal(api, args) {
  const identified = args.operation === 'analyze-signal' && args.selection !== undefined
  const snapshot = identified ? await identificationBoard(api, args.boardId) : await loadSignalNets(api)
  assertBoard(snapshot, args.boardId)
  const board = { name: snapshot.board.name, id: snapshot.board.uuid }
  const scope = args.channelModels ? 'Signal-integrity screening with user-supplied channel models, simulated' :
    'PCB-only, per-route signal-integrity screening, simulated, no compliance or hardware validation'
  if (args.operation === 'signals') {
    if (args.protocol !== undefined && !Object.hasOwn(signalProtocols, args.protocol)) throw new Error('Unknown protocol.')
    return { board, candidates: snapshot.candidates.filter(item => !args.protocol || args.protocol === item.protocol),
      selected: snapshot.selected, protocols: signalProtocols }
  }
  const candidates = identified ? verifySignals(snapshot, [args.selection]).candidates : snapshot.candidates
  const candidate = identified ? candidates[0] : candidates.find(item => item.protocol === args.protocol && item.id === args.signal)
  if (!candidate) throw new Error(identified ? '所选网络未通过当前 PCB 的布线和端点核对。' :
    'Pass the protocol and signal (candidate id) returned by the signals operation.')
  if (candidate.protocol === 'hdmi') throw new Error('HDMI 请使用 analyze，传入已核对的 connector 和 lane。')
  const modes = args.mode === 'ALL' ? signalModes(candidate.protocol, candidate.role, candidate.operatingProfile).map(item =>
    resolveSignalMode(candidate.protocol, item.id, candidate.role, candidate.operatingProfile)) :
    [resolveSignalMode(candidate.protocol, args.mode, candidate.role, candidate.operatingProfile)]
  let layout, layoutError
  try {
    layout = await readSignalLayout(api, identified ? { ...snapshot, candidates } : snapshot, candidate, undefined,
      { usbHigh: candidate.protocol === 'usb2' && modes.some(mode => mode.id === 'high') })
  } catch (error) { layoutError = error }
  const results = modes.map(mode => {
    try {
      if (layoutError) throw layoutError
      return simulateSignal(layout, candidate, mode, args.plotData === true && args.mode !== 'ALL', args.channelModels)
    } catch (error) { return signalAnalysisFailure(error, candidate, mode, snapshot.components) }
  })
  return { board, candidate, scope, ...(args.mode === 'ALL' ? { modes: results } : results[0]) }
}
