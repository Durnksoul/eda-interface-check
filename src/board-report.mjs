import { canUseModel, chooseBoardDepth } from './ai-models.mjs'
import { currentBoard } from './pcb-board.mjs'
import { readBoardRouting, scanBoardRouting } from './board-routing.mjs'
import { readBoardGeometry, readHdmiLayout } from './hdmi-layout.mjs'
import { defaultHdmiMode, hdmiComparisonModes, tmdsUnavailable } from './hdmi-mode.mjs'
import { simulateHdmi } from './hdmi-channel.mjs'
import { identifyLocalSignals, loadSignalInventory, protocolLabels } from './signal-identification.mjs'
import { resolveSignalMode, signalModes } from './signal-modes.mjs'
import { readSignalLayout } from './signal-layout.mjs'
import { signalAnalysisFailure, simulateSignal } from './signal-channel.mjs'
import { readPartModels } from './part-model-library.mjs'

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

function briefMode(result, mode, protocol) {
  const eye = protocol === 'hdmi' ? result.cases?.stress?.eye : result.eye
  return { mode: mode.label, decision: result.decision, verdict: result.verdict,
    lossDb: protocol === 'hdmi' ? result.cases?.stress?.loss ?? null : result.lossDb ?? null,
    eye: eye ? { height: eye.height, width: eye.width } : null,
    impedanceOhms: result.longestImpedanceSection?.ohms ?? result.impedanceOhms ?? null,
    limits: result.limits ?? [], conditions: result.conditions ?? [], problems: result.problems ?? result.failedChecks ?? [],
    missingParts: result.unmodeledPads?.map(({ ref, pin, net, reason }) => ({ ref, pin, net, reason })) ?? [],
    orientations: result.orientations?.map(item => ({ orientation: item.orientation, verdict: item.verdict,
      lossDb: item.lossDb ?? null, limits: item.limits ?? [], conditions: item.conditions ?? [] })),
    returnPath: result.returnPath ?? result.coverage ?? null,
    vias: result.vias ?? [],
  }
}

async function solveJob(api, inventory, job, geometry, allModes, shared) {
  const { candidate, rows } = job
  const { protocol, role, operatingProfile } = candidate
  const hdmi = protocol === 'hdmi', generic = protocol === 'generic'
  const genericMode = { id: 'edge', label: '按 ' + rows[0].edgePs + ' ps 假设边沿的频点估算', targetOhms: 50,
    frequencyMHz: 350000 / rows[0].edgePs, edgePs: [rows[0].edgePs, rows[0].edgePs], waveform: 'sweep' }
  const modes = generic ? [genericMode] : allModes ? hdmi ? hdmiComparisonModes() :
    signalModes(protocol, role, operatingProfile).map(({ id }) => resolveSignalMode(protocol, id, role, operatingProfile)) : [defaultMode(candidate)]
  const outcomes = []
  let layout, layoutError
  try {
    layout = hdmi ? await readHdmiLayout(api, { ...inventory, pairs: [candidate.pair] }, candidate.pair, geometry, shared) :
      await readSignalLayout(api, { ...inventory, candidates: [candidate] }, candidate, geometry,
        { usbHigh: modes.some(mode => protocol === 'usb2' && mode.id === 'high'), ...shared })
  } catch (error) { layoutError = error }
  for (const mode of modes) {
    await pause()
    if (hdmi && !mode.supported) {
      outcomes.push(briefMode({ decision: 'fails', verdict: 'TMDS 预计不能用', limits: [tmdsUnavailable] }, mode, protocol))
      continue
    }
    try {
      if (!layout) throw layoutError
      const result = hdmi ? simulateHdmi(layout, candidate.pair.lane, mode, false) : simulateSignal(layout, candidate, mode, false)
      if (generic) {
        result.decision = 'unknown'
        result.verdict = '已估算板内频响，缺实际端接与工作条件'
        result.conditions.push('按 50 Ω 参考端接计算。需实际驱动器边沿、端接或负载才能判断能否使用。')
        result.problems = result.problems.filter(text => !text.startsWith('已知截面超过'))
      }
      outcomes.push(briefMode(result, mode, protocol))
    } catch (error) {
      outcomes.push(briefMode(signalAnalysisFailure(error, candidate, mode, inventory.components), mode, protocol))
    }
  }
  for (const outcome of outcomes) for (const missing of outcome.missingParts) {
    const part = inventory.partsByRef.get(missing.ref)
    missing.partNumber = part?.manufacturerPart || part?.partNumber || null
  }
  return { protocol, nets: candidate.nets, role, connector: candidate.pair?.connector,
    lane: candidate.pair?.lane, source: candidate.source ?? 'generic', assumedDefault: !allModes && !generic, modes: outcomes }
}

export function boardReportSummary(report) {
  const outcomes = report.channels.flatMap(channel => channel.modes)
  return { board: report.board, version: report.version, scope: report.scope, counts: {
    signals: report.nets.length, references: report.references.length, unnamedPrimitives: report.unnamed,
    recognizedNets: report.nets.filter(net => net.protocol !== null).length,
    recognizedProtocols: [...new Set(report.nets.map(net => net.protocol).filter(Boolean))],
    priority: report.nets.filter(net => net.risk >= 65).length, needsReview: report.nets.filter(net => net.risk >= 28 && net.risk < 65).length,
    geometryOnly: report.nets.filter(net => net.calculations.length === 0).length,
    channelRuns: report.channels.length, modes: outcomes.length, unknown: outcomes.filter(mode => mode.decision === 'unknown').length,
  }, time: report.time, issues: report.issues, strategy: report.strategy }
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
  }
  await currentBoard(api, board)
  if (geometryResult.error) report.issues.unshift('叠层或覆铜读取失败。' + asError(geometryResult.error))
  if (report.unnamed) report.issues.push('有未分配网名的铜线或过孔，无法归入信号报告。')
  report.time.firstPassMs = Math.round(now() - start)
  const jobs = jobsFor(report, local.candidates)
  onUpdate?.(report, '首轮扫描完成')
  const selectionStart = now()
  let selectedIds = []
  if (maxChannels && jobs.length > maxChannels && canUseModel(config, apiKey)) {
    onUpdate?.(report, 'AI 正在分配深入计算')
    try {
      const shown = jobs.slice(0, Math.min(64, maxChannels * 4))
      const input = { limit: maxChannels, rows: shown.map(job => [job.id, protocolIndexes.indexOf(job.candidate.protocol) + 1,
        Math.round(job.risk), Math.round(job.lengthMm), Math.ceil(job.edgePs), Math.ceil(job.uncoveredMm), job.vias, job.branches, job.terminals]),
        families: protocolIndexes }
      const result = await chooseBoardDepth(api, config, input, apiKey)
      report.strategy = result.model + ' 与本地风险规则'
      selectedIds = result.ids
    } catch (error) {
      report.issues.push('AI 分配未完成，已使用本地规则。' + asError(error))
    }
  }
  report.time.depthSelectionMs = Math.round(now() - selectionStart)
  const picked = assignBoardDepth(jobs, maxChannels, selectedIds)
  if (picked.length && geometryResult.value) {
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
    report.time.channelsMs = Math.round(now() - deepStart)
  }
  await currentBoard(api, board)
  report.time.totalMs = Math.round(now() - start)
  return report
}

export const issueLabels = { return: '参考回流', via: '换层回流', coupling: '相邻串扰', impedance: '阻抗偏差' }

export function describeLocation({ layer, layers, pointMm }) {
  return '层 ' + (layers ?? [layer]).join('/') + '，X ' + pointMm[0].toFixed(2) + '，Y ' + pointMm[1].toFixed(2) + ' mm'
}

export function describeOptimization(item) {
  if (!item) return ''
  return [item.action, item.basis,
    Number.isFinite(item.after) ? (Number.isFinite(item.before) ? item.before.toFixed(2) : '未确认') + ' → ' + item.after.toFixed(2) + ' ' + item.unit : '',
    item.spacingMm ? '情景边缘间距 ' + item.spacingMm.toFixed(2) + ' mm' : '',
    item.widthMm ? '情景线宽 ' + item.widthMm.toFixed(3) + ' mm' : '',
  ].filter(Boolean).join('。')
}

function plain(value) { return String(value ?? '').replace(/[\r\n]/g, ' ').replace(/[<>]/g, '') }

export function boardReportMarkdown(report) {
  const { counts } = boardReportSummary(report)
  const lines = ['# PCB 整板仿真报告', '', '板名 ' + plain(report.board.name), '扩展版本 ' + report.version,
    report.scope, '', '信号 ' + counts.signals + ' · 深入通道 ' + counts.channelRuns + ' · 档位 ' + counts.modes,
    '首轮 ' + (report.time.firstPassMs / 1000).toFixed(2) + ' s · 总计 ' + (report.time.totalMs / 1000).toFixed(2) + ' s · ' + plain(report.strategy),
    ...report.issues.map(plain), '']
  for (const net of report.nets) {
    lines.push('## ' + plain(net.net), '', net.screening + ' · ' + net.lengthMm.toFixed(2) + ' mm · ' + plain(net.assumption))
    for (const detail of net.missing) lines.push('- ' + plain(detail))
    if (net.concurrentNext) lines.push('- 同时切换情景的近端耦合估计 ' + net.concurrentNext.percent.toFixed(1) + '%，' + describeLocation(net.concurrentNext.where))
    for (const issue of net.issues) {
      const neighbor = issue.neighbor ? '，相邻网 ' + plain(issue.neighbor) : ''
      lines.push('- ' + issueLabels[issue.kind] + neighbor + ' · ' + describeLocation(issue.where))
      if (issue.suggestion) lines.push('  - 优化情景 · ' + describeOptimization(issue.suggestion))
    }
    for (const index of net.calculations) {
      const channel = report.channels[index]
      for (const mode of channel.modes) {
        lines.push('- ' + plain(mode.mode) + ' · ' + plain(mode.verdict))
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

