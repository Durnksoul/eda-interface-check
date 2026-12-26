import { memoryTiming, timingText } from './memory-timing.mjs'
import { calculationStatus } from './result-status.mjs'
import { canUseModel, chooseBoardDepth } from './ai-models.mjs'
import { currentBoard } from './pcb-board.mjs'
import { readBoardRouting, scanBoardRouting } from './board-routing.mjs'
import { readBoardGeometry, readHdmiLayout } from './hdmi-layout.mjs'
import { defaultHdmiMode, hdmiComparisonModes, hdmiFrlModes, hdmiLanes, tmdsUnavailable } from './hdmi-mode.mjs'
import { simulateHdmi } from './hdmi-channel.mjs'
import { hdmiEndpoint, hdmiEndpointCheck, hdmiEndpointVerdict } from './hdmi-endpoints.mjs'
import { identifyLocalSignals, loadSignalInventory, memoryCandidate, protocolLabels } from './signal-identification.mjs'
import { resolveSignalMode, signalModes } from './signal-modes.mjs'
import { prepareChannel } from './channel-run.mjs'
import { signalAnalysisFailure } from './signal-channel.mjs'
import { readPartModels } from './part-model-library.mjs'
import { isBasicProtocol } from './signal-endpoint-profiles.mjs'
import { screenBasicSignals } from './basic-screening.mjs'

const now = () => globalThis.performance?.now?.() ?? Date.now()
const pause = () => new Promise(resolve => setTimeout(resolve, 0))
const asError = error => String(error?.message ?? error)
const protocolIndexes = Object.keys(protocolLabels)
const context = '覆盖读到的有网名信号铜线。几何首筛采用近似叠层、参考面采样和并行耦合模型。通道结果只覆盖板内所列档位。'
const defaultMode = candidate => candidate.protocol === 'hdmi' ? {
  ...defaultHdmiMode, targetOhms: 100, rateMHz: defaultHdmiMode.requiredTmdsLaneGbps * 1000,
} : resolveSignalMode(candidate.protocol, undefined, candidate.role, candidate.operatingProfile)

function jobsFor(routingReport, candidates) {
  const netIndex = new Map(routingReport.nets.map(net => [net.net, net]))
  const grouped = candidates.filter(candidate => !candidate.reserved && candidate.nets.every(net => netIndex.has(net)))
  const linked = new Set(grouped.flatMap(candidate => candidate.nets))
  const jobs = grouped.concat(routingReport.nets.filter(({ net, endpoints, risk, lengthMm, edgePs }) =>
    !linked.has(net) && endpoints.length >= 2 && (risk >= 28 || lengthMm * 6 >= edgePs / 6))
    .map(({ net }) => ({ protocol: 'generic', nets: [net], id: net, role: 'data' })))
  return jobs.map((candidate, id) => {
    const rows = candidate.nets.map(net => netIndex.get(net))
    const [item] = rows
    return { candidate, id, risk: Math.max(...rows.map(row => row.risk)), rows,
      lengthMm: Math.max(...rows.map(row => row.lengthMm)), edgePs: item.edgePs,
      uncoveredMm: Math.max(...rows.map(row => row.uncoveredMm)),
      vias: Math.max(...rows.map(row => row.vias)), branches: Math.max(...rows.map(row => row.branchNodes)),
      terminals: Math.max(...rows.map(row => row.endpoints.length)) }
  }).sort((a, b) => b.risk - a.risk || Number(a.candidate.protocol === 'generic') - Number(b.candidate.protocol === 'generic') ||
    b.lengthMm / b.edgePs - a.lengthMm / a.edgePs)
}

export function assignBoardDepth(jobs, limit, chosenIds = []) {
  const mandatory = jobs.filter(job => job.risk >= 65).slice(0, limit)
  const lookup = new Map(jobs.map(job => [job.id, job]))
  const suggested = chosenIds.map(id => lookup.get(id)).filter(Boolean)
  const firstPerProtocol = new Map()
  for (const job of [...suggested, ...jobs]) {
    const protocol = job.candidate?.protocol
    if (protocol && protocol !== 'generic' && !firstPerProtocol.has(protocol)) firstPerProtocol.set(protocol, job)
  }
  const picked = new Map()
  for (const job of [mandatory[0], ...firstPerProtocol.values(), ...mandatory, ...suggested, ...jobs].filter(Boolean)) {
    if (picked.size === limit) break
    picked.set(job.id, job)
  }
  return [...picked.values()]
}

function modeKey(mode) {
  return mode.id ?? [mode.width, mode.height, mode.refreshHz, mode.color, mode.depth, mode.pixelClockMHz].join('/')
}

function briefMode(result, mode, protocol) {
  const eye = protocol === 'hdmi' ? result.cases?.stress?.eye : result.eye
  const status = result.status ?? calculationStatus(result.decision, false)
  return { modeId: modeKey(mode), status, reasonCodes: result.reasonCodes ?? (result.unmodeledPads?.length ? ['MISSING_MODEL'] : []),
    delayPs: result.delayPs, impedanceMin: result.impedanceMin, impedanceMax: result.impedanceMax,
    branches: result.branches, uncoveredMm: result.uncoveredMm, lengthMm: result.lengthMm,
    mode: mode.label, decision: result.decision, verdict: result.verdict, stage: result.stage, detail: result.detail,
    lossDb: protocol === 'hdmi' ? result.cases?.stress?.loss ?? null : result.lossDb ?? null,
    eye: eye ? { height: eye.height, width: eye.width } : null,
    impedanceOhms: result.longestImpedanceSection?.ohms ?? result.impedanceOhms ?? null,
    limits: result.limits ?? [], conditions: result.conditions ?? [], problems: result.problems ?? result.failedChecks ?? [],
    missingParts: result.unmodeledPads?.map(({ ref, pin, net, reason }) => ({ ref, pin, net, reason })) ?? [],
    orientations: result.orientations?.map(item => ({ orientation: item.orientation, verdict: item.verdict,
      status: item.status, reasonCodes: item.reasonCodes, decision: item.decision,
      lossDb: item.lossDb ?? null, limits: item.limits ?? [], conditions: item.conditions ?? [] })),
    returnPath: result.returnPath ?? result.coverage ?? null,
    vias: result.vias ?? [],
  }
}

async function solveJob(api, inventory, job, geometry, allModes, shared) {
  const { candidate, rows } = job
  const { protocol, role, operatingProfile } = candidate
  const hdmi = protocol === 'hdmi'
  if (isBasicProtocol(protocol)) {
    const [result] = await screenBasicSignals(api, inventory, [candidate], {
      context: { ...shared, geometry, rows }, plot: false,
    })
    const mode = briefMode({ ...result, lossDb: result.frequencyResponse?.insertionLossDb,
      conditions: result.frequencyResponse ? ['按 50 Ω 参考端接计算。'] : [] }, result.mode, protocol)
    mode.missingParts.forEach(part => annotatePart(part, inventory))
    return { protocol, nets: candidate.nets, role, source: candidate.source ?? 'generic',
      busId: candidate.memory?.id, assumedDefault: true, modes: [mode] }
  }
  const modes = allModes ? hdmi ? [...hdmiComparisonModes(), ...hdmiFrlModes.filter(mode => hdmiLanes(mode).includes(candidate.pair.lane))] :
    signalModes(protocol, role, operatingProfile).map(({ id }) => resolveSignalMode(protocol, id, role, operatingProfile)) : [defaultMode(candidate)]
  const outcomes = []
  let layout, layoutError
  const solve = hdmi ? null : await prepareChannel(api, inventory, candidate, modes, { geometry, ...shared })
  if (hdmi) {
    try { layout = await readHdmiLayout(api, { ...inventory, pairs: [candidate.pair] }, candidate.pair, geometry, shared) }
    catch (error) { layoutError = error }
  }
  for (const mode of modes) {
    await pause()
    if (hdmi && !mode.supported) {
      outcomes.push(briefMode({ decision: 'fails', verdict: 'TMDS 预计不能用', limits: [tmdsUnavailable] }, mode, protocol))
      continue
    }
    try {
      if (layoutError) throw layoutError
      const result = hdmi ? simulateHdmi(layout, candidate.pair.lane, mode, false) : solve(mode)
      outcomes.push(briefMode(result, mode, protocol))
    } catch (error) {
      const endpointCheck = hdmi && hdmiEndpointCheck(hdmiEndpoint(inventory.components, candidate.pair), mode)
      const failedEndpoint = endpointCheck?.decision === 'fails'
      const failure = failedEndpoint ? { decision: 'fails', verdict: hdmiEndpointVerdict, problems: [endpointCheck.reason],
        limits: [asError(error)] } : signalAnalysisFailure(error, candidate, mode, inventory.components, layoutError ? 'LAYOUT_READ' : 'SOLVER_ERROR')
      outcomes.push(briefMode(failure, mode, protocol))
    }
  }
  for (const outcome of outcomes) outcome.missingParts.forEach(part => annotatePart(part, inventory))
  return { protocol, nets: candidate.nets, role, connector: candidate.pair?.connector,
    lane: candidate.pair?.lane, source: candidate.source ?? 'generic', defaultModeId: modeKey(defaultMode(candidate)), assumedDefault: !allModes, modes: outcomes }
}

function annotatePart(missing, inventory) {
  const part = inventory.partsByRef.get(missing.ref)
  missing.partNumber = part?.manufacturerPart || part?.partNumber || null
}

export function boardCoverage(report) {
  const counts = { PASS: 0, CONDITIONAL: 0, FAIL: 0, PARTIAL: 0, INSUFFICIENT: 0 }
  const measured = new Set(), attempted = new Set()
  for (const channel of report.channels) {
    for (const net of channel.nets) attempted.add(net)
    for (const mode of channel.modes) {
      counts[mode.status]++
      if ([mode.lossDb, mode.delayPs, mode.impedanceOhms, mode.impedanceMin].some(Number.isFinite)) {
        for (const net of channel.nets) measured.add(net)
      }
    }
  }
  const total = report.nets.length
  return { total, measured: measured.size, attemptedOnly: attempted.size - measured.size,
    screenOnly: total - attempted.size, percent: total ? Math.round(1000 * measured.size / total) / 10 : null, counts }
}

export function coverageText(c) {
  const n = c.counts
  return '深入计算取得插损、时延或阻抗的网络 ' + c.measured + ' / ' + c.total +
    (c.percent == null ? '' : '（' + c.percent + '%）') + ' · 仅首筛 ' + c.screenOnly + ' · 已尝试但无上述数值 ' + c.attemptedOnly +
    '。按通道档位统计，预计能用 ' + n.PASS + ' · 有条件能用 ' + n.CONDITIONAL + ' · 预计不能用 ' + n.FAIL +
    ' · 部分算出 ' + n.PARTIAL + ' · 数据不足 ' + n.INSUFFICIENT + '。'
}

export function boardReportSummary(report) {
  const outcomes = report.channels.flatMap(channel => channel.modes)
  return { coverage: boardCoverage(report), board: report.board, version: report.version, scope: report.scope, counts: {
    signals: report.nets.length, references: report.references.length, unnamedPrimitives: report.unnamed,
    recognizedNets: report.nets.filter(net => net.protocol !== null).length,
    recognizedProtocols: [...new Set(report.nets.map(net => net.protocol).filter(Boolean))],
    priority: report.nets.filter(net => net.risk >= 65).length, needsReview: report.nets.filter(net => net.risk >= 28 && net.risk < 65).length,
    geometryOnly: report.nets.filter(net => net.calculations.length === 0).length,
    channelRuns: report.channels.length, modes: outcomes.length, partial: outcomes.filter(mode => mode.status === 'PARTIAL').length, unknown: outcomes.filter(mode => mode.status === 'INSUFFICIENT').length,
  }, time: report.time, issues: report.issues, strategy: report.strategy, depth: report.depth }
}

export async function analyzeBoard(api, { boardId, maxChannels = 8, allModes = false, config, apiKey, onUpdate } = {}) {
  if (!Number.isInteger(maxChannels) || maxChannels < 0 || maxChannels > 32) throw new Error('深入计算数量应为 0 至 32。')
  const start = now()
  const board = await currentBoard(api)
  if (boardId !== undefined && boardId !== board.uuid) throw new Error('当前 PCB 已切换，请重新读取。')
  const routingPromise = readBoardRouting(api)
  const geometryPromise = readBoardGeometry(api).then(value => ({ value }), error => ({ error }))
  const [inventory, routing, geometryResult] = await Promise.all([loadSignalInventory(api, routingPromise), routingPromise, geometryPromise])
  await currentBoard(api, board)
  const local = identifyLocalSignals(inventory)
  const report = { schema: 1, version: typeof __EXTENSION_VERSION__ === 'string' ? __EXTENSION_VERSION__ : 'development',
    board: { id: board.uuid, name: board.name, projectId: board.parentProjectUuid }, scope: context, channels: [], strategy: '本地规则', time: {},
    ...await scanBoardRouting(routing, geometryResult.value, inventory, local.candidates, defaultMode),
    memoryBuses: inventory.memoryBuses.map(({ lines, ...bus }) => ({ ...bus, nets: lines.map(line => line.net) })),
  }
  await currentBoard(api, board)
  if (geometryResult.error) report.issues.unshift('叠层或覆铜读取失败。' + asError(geometryResult.error))
  if (report.unnamed) report.issues.push('有未分配网名的铜线或过孔，无法归入信号报告。')
  report.time.firstPassMs = Math.round(now() - start)
  const jobs = jobsFor(report, local.candidates)
  const state = !maxChannels ? 'screen-only' : !geometryResult.value ? 'no-geometry' : !jobs.length ? 'no-candidates' :
    !config ? 'local' : jobs.length <= maxChannels ? 'all-fit' : canUseModel(config, apiKey) ? 'ranking' : 'unavailable'
  const scheduled = geometryResult.value ? Math.min(jobs.length, maxChannels) : 0
  const depth = report.depth = { state, candidates: jobs.length, limit: maxChannels, scheduled }
  onUpdate?.(report, state === 'ranking' ? '首轮扫描完成，联网 AI 正在分配深入计算。' : '首轮扫描完成。')
  const selectionStart = now()
  let selectedIds = []
  if (state === 'ranking') {
    try {
      const shown = jobs.slice(0, Math.min(64, maxChannels * 4))
      const input = { limit: maxChannels, rows: shown.map(job => [job.id, protocolIndexes.indexOf(job.candidate.protocol) + 1,
        Math.round(job.risk), Math.round(job.lengthMm), Math.ceil(job.edgePs), Math.ceil(job.uncoveredMm), job.vias, job.branches, job.terminals]),
        families: protocolIndexes }
      const result = await chooseBoardDepth(api, config, input, apiKey)
      depth.state = 'ranked'
      depth.model = result.model
      report.strategy = result.model + ' 与本地风险规则'
      selectedIds = result.ids
    } catch (error) {
      depth.state = 'fallback'
      depth.detail = asError(error)
    }
  }
  report.time.depthSelectionMs = Math.round(now() - selectionStart)
  const picked = geometryResult.value ? assignBoardDepth(jobs, maxChannels, selectedIds) : []
  const baseline = selectedIds.length ? assignBoardDepth(jobs, maxChannels) : picked
  const localOrder = new Map(baseline.map((job, i) => [job.id, i + 1]))
  const recommended = new Set(selectedIds)
  depth.scheduled = picked.length
  if (depth.state === 'ranked') {
    depth.recommended = recommended.size
    depth.accepted = picked.filter(job => recommended.has(job.id)).length
    depth.added = picked.filter(job => !localOrder.has(job.id)).length
    depth.orderChanged = picked.some((job, i) => localOrder.get(job.id) !== i + 1)
  }
  for (const [i, job] of picked.entries()) for (const item of job.rows) {
    item.depth = { order: i + 1, source: recommended.has(job.id) ?
      localOrder.has(job.id) ? 'ai-agrees' : 'ai-added' : 'local' }
  }
  if (picked.length) {
    const deepStart = now()
    const shared = { boardPartModels: await readPartModels(api, inventory.components, inventory.board), sideCache: new Map() }
    for (const job of picked) {
      await pause()
      await currentBoard(api, board)
      onUpdate?.(report, '正在深入计算 ' + (report.channels.length + 1) + ' / ' + picked.length)
      const solved = await solveJob(api, inventory, job, geometryResult.value, allModes, shared)
      for (const item of job.rows) item.calculations.push(report.channels.length)
      report.channels.push(solved)
    }
    const selectedBuses = new Set(picked.map(job => job.candidate.memory?.id).filter(Boolean))
    report.timings = []
    for (const bus of inventory.memoryBuses.filter(b => selectedBuses.has(b.id))) {
      onUpdate?.(report, '正在核对总线时序 · ' + bus.ref)
      const rows = report.nets.filter(row => bus.lines.some(line => line.net === row.net))
      const paths = await screenBasicSignals(api, inventory, bus.lines.map(line => memoryCandidate(bus, line)),
        { details: false, context: { ...shared, geometry: geometryResult.value, rows } })
      report.timings.push(memoryTiming(bus, paths))
    }
    report.time.channelsMs = Math.round(now() - deepStart)
  }
  await currentBoard(api, board)
  report.optimizations = optimizationPlan(report.nets)
  report.coverage = boardCoverage(report)
  report.time.totalMs = Math.round(now() - start)
  return report
}

export const issueLabels = { return: '参考回流', via: '换层回流', coupling: '相邻串扰', impedance: '阻抗偏差' }

export function describeBoardDepth(depth) {
  if (!depth) return { title: '正在读取走线', detail: '首轮扫描结束后分配深入计算。' }
  const input = depth.candidates + ' 条候选通道，最多算 ' + depth.limit + ' 条。'
  switch (depth.state) {
    case 'ranking': return { title: '联网 AI 正在分配深入计算', detail: input }
    case 'ranked': {
      const effect = depth.added ? '新增入选 ' + depth.added + ' 条。' :
        depth.orderChanged ? '调整了计算顺序。' : '计算名单和顺序与本地规则一致。'
      return { title: '联网 AI 已参与分配', detail: depth.model + ' 建议 ' + depth.recommended + ' 条，采纳 ' + depth.accepted +
        ' 条。' + effect + ' 本机计算 ' + depth.scheduled + ' 条通道。' }
    }
    case 'fallback': return { title: 'AI 请求未完成，已改用本地规则', detail: depth.detail }
    case 'all-fit': return { title: '全部候选可直接计算', detail: input + ' 通过本地规则直接计算，未请求 AI。' }
    case 'unavailable': return { title: '本地规则分配', detail: '联网配置或本次凭据不可用。' }
    case 'screen-only': return { title: '本次只做整板首筛', detail: '深入通道数量设为 0。' }
    case 'no-geometry': return { title: '本次只做整板首筛', detail: '叠层或覆铜资料读取失败，无法启动深入计算。' }
    case 'no-candidates': return { title: '本次只做整板首筛', detail: '当前没有符合深入计算条件的通道。' }
    default: return { title: '本地规则分配', detail: '本机计算 ' + depth.scheduled + ' 条通道。' }
  }
}

export function describeBoardFinding(issue) {
  const num = (value, digits = 2) => value.toFixed(digits)
  switch (issue.kind) {
    case 'impedance': {
      const offset = (issue.ohms / issue.targetOhms - 1) * 100
      return { kind: issue.kind,
        label: (issue.differential ? '差分阻抗' : '单线阻抗') + (offset < 0 ? '偏低' : '偏高'),
        detail: num(issue.ohms, 1) + ' Ω / 目标 ' + num(issue.targetOhms, 0) + ' Ω，' +
          (offset < 0 ? '低 ' : '高 ') + num(Math.abs(offset), 0) + '%', where: issue.where }
    }
    case 'return': {
      if (issue.referenceState === 'missing-data') return { kind: 'data', label: '参考层资料不全',
        detail: '约 ' + num(issue.lengthMm) + ' mm 无法核对覆铜', where: issue.where }
      const opening = issue.referenceState === 'opening' || !issue.reference
      return { kind: issue.kind, label: opening ? '参考面开口' : '参考回流待确认',
        detail: '约 ' + num(issue.lengthMm) + ' mm' + (opening ? ' 缺可核对地铜' : '') +
          (issue.reference ? ' · 读到 ' + issue.reference : ''), where: issue.where }
    }
    case 'via': return { kind: issue.kind, label: '换层地过孔待核对',
      detail: issue.nearestGroundMm == null ? (issue.stitch?.nearest != null ? '最近地孔 ' + num(issue.stitch.nearest) + ' mm，未找到各参考层同地铜连续采样路径' : '未读到可比对的贯通地过孔') : '通过地铜采样的最近地孔约 ' + num(issue.nearestGroundMm) + ' mm',
      where: issue.where }
    case 'coupling': return { kind: issue.kind, label: '相邻走线耦合',
      detail: '与 ' + issue.neighbor + ' 平行约 ' + num(issue.overlapMm) + ' mm，间距 ' + num(issue.spacingMm) + ' mm',
      where: issue.where }
    default: return { kind: issue.kind, label: issueLabels[issue.kind] ?? '待核对', detail: '', where: issue.where }
  }
}

export function topBoardFinding(item) {
  const first = item.issues[0]
  if (item.concurrentNext && item.concurrentNext.score > (first?.score ?? 0)) {
    const { percent, count, where } = item.concurrentNext
    return { kind: 'coupling', label: '多条邻线可能同时耦合',
      detail: count + ' 条邻线 · 同时切换情景估算 ' + percent.toFixed(1) + '%', where }
  }
  if (first) return describeBoardFinding(first)
  if (item.missing.length) return { kind: 'data', label: '待补数据', detail: item.missing[0] }
  return { kind: 'clear', label: '首筛未见明显几何风险', detail: '' }
}

export function describeLocation({ layer, layers, pointMm }) {
  return '层 ' + (layers ?? [layer]).join('/') + '，X ' + pointMm[0].toFixed(2) + '，Y ' + pointMm[1].toFixed(2) + ' mm'
}

// Store only comparable metrics; never nest prior reports or compare different boards.
export function boardBaseline(report) {
  const metrics = report.nets.map(n => ({ key: JSON.stringify(['net',n.net]), name:n.net,
    values:[n.lengthMm,n.uncoveredMm,n.vias,n.risk,n.concurrentNext?.percent] }))
  for (const c of report.channels) for (const m of c.modes) {
    metrics.push({ key:JSON.stringify([c.protocol,c.nets,c.role,c.connector,c.lane,c.busId,m.modeId]), name:c.nets.join('/')+' · '+m.mode,
      values:[m.delayPs,m.lossDb,m.eye?.width,m.impedanceOhms], verdict:m.verdict, channel:true })
  }
  return { board:report.board, metrics }
}

export function compareBoards(previous, current) {
  if (!previous?.board.id || previous.board.id !== current.board.id ||
      previous.board.projectId !== current.board.projectId) return null
  const prior = new Map(previous.metrics.map(item => [item.key,item]))
  const changes = []
  let added = 0
  for (const next of current.metrics) {
    const old = prior.get(next.key)
    if (!old) { added++; continue }
    prior.delete(next.key)
    const labels = next.channel ? ['时延 ps','插损 dB','眼宽 UI','阻抗 Ω'] : ['长度 mm','未覆盖 mm','过孔数','风险分','多线耦合 %']
    const notes = []
    const fmt = v => Number.isFinite(v) ? String(Number(v.toFixed(3))) : '未算出'
    next.values.forEach((v,i) => {
      if (fmt(v)!==fmt(old.values[i])) notes.push(labels[i]+' '+fmt(old.values[i])+' → '+fmt(v))
    })
    if (old.verdict !== next.verdict) notes.push(old.verdict+' → '+next.verdict)
    if (notes.length) changes.push(next.name+' · '+notes.join('，'))
  }
  return { changes, added, absent:prior.size }
}

export function comparisonTitle(diff) {
  return '与上次同板复算对比 · '+diff.changes.length+' 项变化，新增 '+diff.added+' 项，本次未覆盖 '+diff.absent+' 项'
}

export function optimizationPlan(nets) {
  const rows = []
  const seen = new Set()
  for (const net of nets) for (const issue of net.issues) {
    const s = issue.suggestion
    if (!s?.history || !Number.isFinite(s.before) || !Number.isFinite(s.after)) continue
    const ids = [...issue.where.primitiveIds].sort()
    const key = JSON.stringify([issue.kind,ids.length ? ids : [net.net,issue.where.pointMm]])
    if (seen.has(key)) continue
    seen.add(key)
    rows.push({ net:net.net, neighbor:issue.neighbor, where:issue.where, kind:issue.kind,
      score:issue.score, ...s, history:undefined, trials:s.history.length })
  }
  return rows.sort((a,b)=>b.score-a.score)
}

export function describeOptimization(item) {
  if (!item) return ''
  return [item.action, item.basis,
    Number.isFinite(item.after) ? (Number.isFinite(item.before) ? item.before.toFixed(2) : '未确认') + ' → ' + item.after.toFixed(2) + ' ' + item.unit : '',
    item.history || item.trials ? '复算 ' + (item.trials ?? item.history.length) + ' 种参数' : '',
    Number.isFinite(item.target) ? '情景目标 ' + item.target.toFixed(2) + ' ' + item.unit + (item.widthMm ? ' ±15%' : ' 以内') : '',
    item.reached == null ? '' : item.reached ? '达到局部目标' : '仍未达到局部目标',
    item.spacingMm ? '情景边缘间距 ' + item.spacingMm.toFixed(2) + ' mm' : '',
    item.widthMm ? '情景线宽 ' + item.widthMm.toFixed(3) + ' mm' : '',
  ].filter(Boolean).join('。')
}

function plain(value) { return String(value ?? '').replace(/[\r\n]/g, ' ').replace(/[<>]/g, '') }

export function boardReportMarkdown(report) {
  const { counts } = boardReportSummary(report)
  const allocation = describeBoardDepth(report.depth)
  const lines = ['# PCB 整板仿真报告', '', '板名 ' + plain(report.board.name), '扩展版本 ' + report.version,
    report.scope, coverageText(boardCoverage(report)), '', '信号 ' + counts.signals + ' · 深入通道 ' + counts.channelRuns + ' · 档位 ' + counts.modes,
    '首轮 ' + (report.time.firstPassMs / 1000).toFixed(2) + ' s · 总计 ' + (report.time.totalMs / 1000).toFixed(2) + ' s · ' + plain(report.strategy),
    ...report.issues.map(plain), '', plain(allocation.title + '。' + allocation.detail), '']
  if (report.comparison) lines.push('## ' + comparisonTitle(report.comparison), ...report.comparison.changes.map(text => '- ' + plain(text)), '')
  if (report.optimizations?.length) lines.push('## 自动优化前后对比（独立情景，未改板）',
    ...report.optimizations.map(item => '- ' + plain(item.net) + ' · ' + describeLocation(item.where) + ' · ' + describeOptimization(item)), '')
  for (const timing of report.timings ?? []) lines.push('## 存储总线时序', ...timingText(timing).map(text => '- ' + plain(text)), '')
  for (const net of report.nets) {
    const finding = topBoardFinding(net)
    lines.push('## ' + plain(net.net), '', plain([finding.label, finding.detail, net.lengthMm.toFixed(2) + ' mm', net.assumption].filter(Boolean).join(' · ')))
    for (const detail of net.missing) lines.push('- ' + plain(detail))
    if (net.concurrentNext) lines.push('- 同时切换情景的近端耦合估计 ' + net.concurrentNext.percent.toFixed(1) + '%，独立切换均方根 ' + net.concurrentNext.rmsPercent.toFixed(1) + '%，逐对拉开后同向叠加约 ' + net.concurrentNext.afterPercent.toFixed(1) + '%，' + describeLocation(net.concurrentNext.where))
    for (const issue of net.issues) {
      const neighbor = issue.neighbor ? '，相邻网 ' + plain(issue.neighbor) : ''
      lines.push('- ' + issueLabels[issue.kind] + neighbor + ' · ' + describeLocation(issue.where))
      if (issue.suggestion) lines.push('  - 优化情景 · ' + describeOptimization(issue.suggestion))
    }
    for (const index of net.calculations) {
      const channel = report.channels[index]
      for (const mode of channel.modes) {
        lines.push('- ' + plain(mode.mode) + ' · ' + plain(mode.verdict))
        if (Number.isFinite(mode.delayPs)) lines.push('  - 路径时延约 ' + mode.delayPs.toFixed(1) + ' ps')
        if (mode.lossDb != null) lines.push('  - 插损 ' + mode.lossDb.toFixed(2) + ' dB' +
          (mode.eye ? '，眼高 ' + (mode.eye.height * 100).toFixed(0) + '%，眼宽 ' + mode.eye.width.toFixed(2) + ' UI' : ''))
        for (const condition of [...mode.limits, ...mode.conditions, ...mode.problems]) lines.push('  - ' + plain(condition))
        for (const part of mode.missingParts) lines.push('  - 待核对器件 ' + plain([part.ref, part.partNumber, part.pin].filter(Boolean).join(' · ')))
        for (const orientation of mode.orientations ?? []) {
          lines.push('  - 插向 ' + plain(orientation.orientation) + ' · ' + plain(orientation.verdict))
          for (const detail of [...orientation.limits, ...orientation.conditions]) lines.push('    - ' + plain(detail))
        }
      }
    }
    lines.push('')
  }
  return lines.join('\n')
}

