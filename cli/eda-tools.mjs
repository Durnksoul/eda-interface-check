import { memoryTiming } from '../src/memory-timing.mjs'
import { analyzeBoard, boardReportSummary } from '../src/board-report.mjs'
import { loadHdmiPairs, readBoardGeometry, readHdmiLayout } from '../src/hdmi-layout.mjs'
import { simulateHdmi } from '../src/hdmi-channel.mjs'
import { hdmiComparisonModes, hdmiLaneLabel, hdmiLanes, hdmiPortDecision, resolveHdmiMode, tmdsUnavailable } from '../src/hdmi-mode.mjs'
import { isBasicProtocol } from '../src/signal-endpoint-profiles.mjs'
import { screenBasicSignals } from '../src/basic-screening.mjs'
import { prepareChannel } from '../src/channel-run.mjs'
import { resolveSignalMode, signalModes, signalProtocols } from '../src/signal-modes.mjs'
import { signalVerdicts } from '../src/signal-channel.mjs'
import { loadSignalInventory, identificationInput, identifyLocalSignals, memoryCandidate, readIdentifiedSignals } from '../src/signal-identification.mjs'
import { hdmiEndpoint, hdmiEndpointCheck, hdmiEndpointVerdict } from '../src/hdmi-endpoints.mjs'
import { readMicroSdBus, simulateMicroSdBus } from '../src/microsd-bus.mjs'
import { sdBusFormats, sdModesForBus, suggestedSdBus } from '../src/microsd-profile.mjs'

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
  return readIdentifiedSignals(inventory, names, hints, JSON.stringify({ signals }), 'ai', true)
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
    clockLossDb: value.clockLoss, delayPs: value.delayPs,
    ...(result.mode.nyquistMHz === 742.5 ? { loss742MHzDb: value.loss, reflection742MHzDb: value.s11 } : {}),
    ...(result.mode.clockMHz === 148.5 ? { clockLoss148MHzDb: value.clockLoss } : {}),
    eyeHeight: value.eye?.height,
    eyeWidthUi: value.eye?.width,
  }]))
  const sections = result.cases.typical.order.filter(section => Number.isFinite(section.ohms))
  return {
    lane: pair.lane, laneName: hdmiLaneLabel(pair.lane, result.mode), connector: pair.connector, source: layout.source, p: pair.p, n: pair.n,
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
import { powerNets, analyzePower, assessPower } from '../src/pi.mjs'

export async function run(api, args) {
  if (args.operation === 'power-board') return assessPower(api,args)
  if (args.operation === 'power-nets') return powerNets(api)
  if (args.operation === 'analyze-power') return analyzePower(api,args)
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
  if (args.operation === 'memory-buses' || args.operation === 'analyze-memory') {
    const snapshot = await routedInventory(api, args.boardId)
    const board = { id: snapshot.board.uuid, name: snapshot.board.name }
    if (args.operation === 'memory-buses') return { board, groups: snapshot.memoryBuses }
    if (!args.boardId) throw new Error('请传入 memory-buses 返回的 board.id。')
    const bus = snapshot.memoryBuses.find(item => item.id === args.group)
    if (!bus) throw new Error('请选择 memory-buses 返回的存储总线组。')
    const lines = bus.lines.map(line => memoryCandidate(bus, line))
    const reports = await screenBasicSignals(api, snapshot, lines, { details: false })
    return { board, group: bus, lines: reports, timing: memoryTiming(bus, reports, args.timing) }
  }
  if (args.operation === 'sd-buses' || args.operation === 'analyze-sd') return runSdBus(api, args)
  if (args.operation === 'signals' || args.operation === 'analyze-signal') return runSignal(api, args)
  const snapshot = await loadHdmiPairs(api)
  assertBoard(snapshot, args.boardId)
  const board = { name: snapshot.board.name, id: snapshot.board.uuid }
  if (args.operation === 'pairs') return { board, pairs: snapshot.pairs }
  if (args.operation !== 'analyze') throw new Error('Unknown PCB operation.')
  const transport = args.transport ?? args.mode?.transport ?? (args.mode?.frl ? 'frl' : 'tmds')
  if (!['tmds', 'frl'].includes(transport)) throw new Error('请选择 TMDS 或 FRL。')
  const laneAliases = { L0: 'D0', L1: 'D1', L2: 'D2', L3: 'CLK' }
  const requestedLane = transport === 'frl' ? laneAliases[args.lane] ?? args.lane : args.lane
  if (typeof args.connector !== 'string' || !args.connector.trim() ||
      !['CLK', 'D0', 'D1', 'D2', 'ALL'].includes(requestedLane)) {
    throw new Error('请选择 pairs 返回的 HDMI 位号和 CLK、D0–D2、FRL 的 L0–L3 或 ALL。')
  }
  const candidates = snapshot.pairs.filter(pair => pair.connector === args.connector)
  if (!candidates.length) throw new Error(`No HDMI connector ${args.connector} was found on the active PCB.`)
  if (args.channelModels && args.lane === 'ALL') throw new Error('使用外接模型时，请明确指定一个 HDMI lane。')
  if (args.mode !== undefined && args.mode !== 'ALL' && (typeof args.mode !== 'object' || !args.mode || Array.isArray(args.mode))) {
    throw new Error('传入 HDMI 档位对象或 ALL。')
  }
  const modes = args.mode === 'ALL' ? hdmiComparisonModes({ transport }) : [resolveHdmiMode({ ...args.mode, transport })]
  const scope = 'PCB HDMI ' + transport.toUpperCase() + ' screening' +
    (args.channelModels ? ' with selected external models' : '') + ', simulated'
  const required = [...new Set(modes.flatMap(hdmiLanes))]
  const lanes = requestedLane === 'ALL' ? required : required.includes(requestedLane) ? [requestedLane] : []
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
    const active = hdmiLanes(mode)
    if (requestedLane !== 'ALL' && !active.includes(requestedLane)) return { mode, decision: 'unknown',
      verdict: '该通道在本档不使用', channels: [] }
    const channels = ready.filter(item => active.includes(item.lane)).map(({ lane, pair, layout, detail }) => {
      try {
        if (!layout) throw new Error(detail)
        const result = simulateHdmi(layout, lane, mode, plotData, args.channelModels)
        return summarizeChannel({ result, layout, pair }, plotData)
      } catch (error) {
        const endpointCheck = pair && hdmiEndpointCheck(hdmiEndpoint(snapshot.components, pair), mode)
        return { lane, laneName: hdmiLaneLabel(lane, mode), decision: endpointCheck?.decision === 'fails' ? 'fails' : 'unknown',
          pcbDecision: 'unknown', detail: String(error?.message || error), endpointCheck }
      }
    })
    const decision = channels.length === 1 ? channels[0].decision : hdmiPortDecision(channels, mode)
    const delays = channels.map(item => item.cases?.typical.delayPs).filter(Number.isFinite)
    const delaySpreadPs = mode.link === 'frl' && requestedLane === 'ALL' && delays.length === mode.lanes ?
      Math.max(...delays) - Math.min(...delays) : null
    return { mode, decision, channels, delaySpreadPs, verdict: channels.some(item => item.endpointCheck?.decision === 'fails') ?
      hdmiEndpointVerdict : signalVerdicts[decision] }
  })
  return { board, scope, ...(args.mode === 'ALL' ? { modes: results } : results[0]) }
}

async function runSdBus(api, args) {
  const snapshot = args.operation === 'analyze-sd' ? await identificationBoard(api, args.boardId) :
    await routedInventory(api, args.boardId)
  const board = { id: snapshot.board.uuid, name: snapshot.board.name }
  if (args.operation === 'sd-buses') return { board, connectors: snapshot.microSd.map(port => ({
    ...port, suggestedMode: suggestedSdBus(port, snapshot.routed),
  })) }
  const port = snapshot.microSd.find(item => item.ref === args.connector)
  if (!port) throw new Error('请传入 sd-buses 核对过的卡座位号。')
  const bus = args.bus ?? suggestedSdBus(port, snapshot.routed)
  if (!Object.hasOwn(sdBusFormats, bus)) throw new Error('总线方式须为 spi、sd1 或 sd4。')
  const modes = sdModesForBus(bus)
  const ids = args.mode === 'ALL' ? modes.map(item => item.id) : [args.mode ?? modes[0].id]
  if (ids.some(id => !modes.some(mode => mode.id === id))) throw new Error('请选择该总线有效的速率档位。')
  const input = await readMicroSdBus(api, snapshot, port, bus)
  const results = ids.map(id => simulateMicroSdBus(input, id))
  return { board, scope: 'microSD board-only bus screening, simulated', ...(args.mode === 'ALL' ? { modes: results } : results[0]) }
}

async function runSignal(api, args) {
  const identified = args.operation === 'analyze-signal' && args.selection !== undefined
  const snapshot = identified ? await identificationBoard(api, args.boardId) : await routedInventory(api, args.boardId)
  const locallyIdentified = identified ? [] : identifyLocalSignals(snapshot).candidates
  const board = { name: snapshot.board.name, id: snapshot.board.uuid }
  const scope = args.channelModels ? 'Signal-integrity screening with user-supplied channel models, simulated' :
    'PCB-only, per-route signal-integrity screening, simulated, no compliance or hardware validation'
  if (args.operation === 'signals') {
    if (args.protocol !== undefined && !Object.hasOwn(signalProtocols, args.protocol)) throw new Error('Unknown protocol.')
    return { board, candidates: locallyIdentified.filter(item => !args.protocol || args.protocol === item.protocol),
      selected: snapshot.selected, protocols: signalProtocols }
  }
  const candidates = identified ? verifySignals(snapshot, [args.selection]).candidates : locallyIdentified
  const matches = identified ? candidates.filter(item => item.protocol === args.selection?.[0]) :
    candidates.filter(item => item.protocol === args.protocol && item.id === args.signal &&
      (!args.group || item.memory?.id === args.group))
  if (matches.length > 1) throw new Error('网络映射到多个器件端点，请传入存储总线组 ID。')
  const [candidate] = matches
  if (!candidate) throw new Error(identified ? '所选网络未通过当前 PCB 的布线和端点核对。' :
    'Pass the protocol and signal (candidate id) returned by the signals operation.')
  if (candidate.protocol === 'hdmi') throw new Error('HDMI 请使用 analyze，传入已核对的 connector 和 lane。')
  const modes = args.mode === 'ALL' ? signalModes(candidate.protocol, candidate.role, candidate.operatingProfile).map(item =>
    resolveSignalMode(candidate.protocol, item.id, candidate.role, candidate.operatingProfile)) :
    [resolveSignalMode(candidate.protocol, args.mode, candidate.role, candidate.operatingProfile)]
  if (isBasicProtocol(candidate.protocol)) {
    const reports = await screenBasicSignals(api, snapshot, [candidate], { models: args.channelModels, plot: args.plotData === true })
    return { board, candidate, scope: 'PCB basic geometry and timing estimates', ...(args.mode === 'ALL' ? { modes: reports } : reports[0]) }
  }
  const solve = await prepareChannel(api, snapshot, candidate, modes)
  const results = modes.map(mode => solve(mode, args.plotData === true && args.mode !== 'ALL', args.channelModels))
  return { board, candidate, scope, ...(args.mode === 'ALL' ? { modes: results } : results[0]) }
}
