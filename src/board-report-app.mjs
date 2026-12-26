import { timingText } from './memory-timing.mjs'
import { sameApiTarget, describeAgent, getAgentStatus, getModelConfig, providerLabels, usesAgent, usesApiKey } from './ai-models.mjs'
import { openModelSettings } from './index.js'
import { focusBoardFinding } from './board-locate.mjs'
import { boardPrototypeAdvice } from './board-prototype-advice.mjs'
import { protocolLabels } from './signal-identification.mjs'
import { boardBaseline, compareBoards, comparisonTitle, coverageText, analyzeBoard, boardReportMarkdown, boardReportSummary, describeBoardDepth, describeBoardFinding,
  describeOptimization, topBoardFinding } from './board-report.mjs'

import { workbench } from './workbench.mjs'
const get = id => document.getElementById(id)
function node(tag, value, className) {
  const item = document.createElement(tag)
  if (value !== undefined) item.textContent = value
  if (className) item.className = className
  return item
}
const status = message => { get('status').textContent = message }
const errorText = error => String(error?.message ?? error)
const f = (value, n = 2) => Number.isFinite(value) ? value.toFixed(n) : '—'
const nPerPage = 36
const decisionLabels = { works: '预计能用', conditional: '满足条件时预计能用', fails: '预计不能用', unknown: '数据不足', partial: '部分算出' }
let baseline
let report, selected, config, finished, page = 0, busy = false, readingConfig = false, configError = false
let agentState, agentError = ''

function aiControls() {
  const configured = Boolean(providerLabels[config?.provider])
  const agent = usesAgent(config?.provider)
  const ready = configured && (!agent || (agentState?.cli && agentState.auth !== 'signed-out'))
  const enabled = Number(get('depth').value) > 0
  get('run').disabled = busy
  get('ai-settings').disabled = busy || readingConfig
  get('reload-ai').disabled = busy || readingConfig
  get('run-ai').disabled = busy || readingConfig || !ready || !enabled
  get('all-modes').disabled = busy || !enabled
  get('depth').disabled = busy
  get('key').disabled = busy || readingConfig
  get('key-field').hidden = !usesApiKey(config?.provider)
  const indicator = get('ai-state')
  indicator.dataset.state = ready ? 'ready' : 'unavailable'
  indicator.textContent = readingConfig ? '正在读取配置' : configError ? '读取配置失败 · ' + configError :
    configured ? providerLabels[config.provider] + ' · ' + (config.model === 'auto' ? '默认模型' : config.model) : '未配置联网模型'
  get('ai-hint').textContent = !configured ? '在 AI 设置中选择本机 Agent 或 API。' :
    !enabled ? '选定深入通道上限后，可运行 AI 分配。' : '候选通道超过上限时才请求 AI 分配。仿真由本机完成。'
  const connection = get('agent-state')
  connection.hidden = !agent
  connection.textContent = readingConfig ? '正在检测所选 Agent。' : agentError || describeAgent(agentState)
}

async function refreshModel(force = false) {
  if (busy || readingConfig) return
  readingConfig = true
  aiControls()
  agentState = undefined
  agentError = ''
  configError = false
  const previous = config
  try { config = await getModelConfig(eda, force) }
  catch (error) { config = undefined; configError = errorText(error) }
  if (!sameApiTarget(previous, config)) get('key').value = ''
  if (usesAgent(config?.provider)) {
    try { agentState = (await getAgentStatus(eda, config.provider, force)).find(item => item.agent === config.provider) }
    catch (error) { agentError = errorText(error) }
  }
  readingConfig = false
  aiControls()
}

function modesFor(item) {
  return item.calculations.flatMap(index => report.channels[index].modes)
}

function studyStatus(item) {
  if (item.depth?.source === 'ai-added') return 'AI 推荐入选 · 第 ' + item.depth.order + ' 条'
  if (item.depth?.source === 'ai-agrees') return 'AI 也推荐 · 第 ' + item.depth.order + ' 条'
  if (item.depth) return '本地规则入选 · 第 ' + item.depth.order + ' 条'
  if (!finished) return report.depth?.state === 'ranking' ? 'AI 正在分配深入计算' : '当前显示整板首筛结果'
  return '本次只做首筛，尚无档位结论'
}

function locate(where, board) {
  const action = node('div')
  const go = node('button', '跳到 PCB 并放大')
  const feedback = node('p', '', 'aside')
  feedback.hidden = true
  feedback.setAttribute('role', 'status')
  go.type = 'button'
  go.addEventListener('click', async () => {
    go.disabled = true
    feedback.hidden = true
    try {
      const hidden = await focusBoardFinding(eda, where, board)
      status('已跳到 PCB 问题点并放大。')
      if (!hidden) {
        feedback.textContent = 'PCB 已放大。收起报告即可查看。'
        feedback.hidden = false
      }
    } catch (error) {
      feedback.textContent = errorText(error)
      feedback.hidden = false
    } finally { go.disabled = false }
  })
  action.append(go, feedback)
  return action
}

function renderModes(target, item) {
  const modes = modesFor(item)
  if (!modes.length) return
  target.append(node('h3', '深入仿真依据'))
  for (const mode of modes) {
    const card = node('article')
    card.append(node('strong', mode.mode), node('p', mode.verdict))
    if (mode.detail) card.append(node('p', (mode.stage === 'SOLVER_ERROR' ? '通道计算失败 · ' : '核对走线与端点 · ') + mode.detail))
    if (Number.isFinite(mode.delayPs)) card.append(node('p', '路径时延约 ' + f(mode.delayPs, 1) + ' ps'))
    if (mode.lossDb != null) card.append(node('p', '插损 ' + f(mode.lossDb) + ' dB' +
      (mode.eye ? ' · 眼高 ' + f(mode.eye.height * 100, 0) + '% · 眼宽 ' + f(mode.eye.width) + ' UI' : '')))
    const basis = [...new Set([...mode.limits, ...mode.conditions, ...mode.problems])].filter(note => note !== mode.detail)
    if (basis.length || mode.missingParts.length) {
      const notes = node('ul')
      notes.append(...basis.map(text => node('li', text)), ...mode.missingParts.map(part =>
        node('li', '待核对器件 ' + [part.ref, part.partNumber, part.pin].filter(Boolean).join(' · '))))
      card.append(notes)
    }
    for (const orientation of mode.orientations ?? []) {
      const details = node('details')
      details.append(node('summary', '插向 ' + orientation.orientation + ' · ' + orientation.verdict))
      if (orientation.lossDb != null) details.append(node('p', '保守插损 ' + f(orientation.lossDb) + ' dB'))
      details.append(...[...new Set([...orientation.limits, ...orientation.conditions])].map(text => node('p', text)))
      card.append(details)
    }
    target.append(card)
  }
}

function renderDetails() {
  const target = get('details')
  target.replaceChildren()
  const item = selected
  if (!item) { target.append(node('p', '选择一条网络查看依据和位置。', 'aside')); return }
  target.append(node('h2', item.net), node('p', item.assumption, 'aside'))
  const basic = [f(item.lengthMm) + ' mm', '图层 ' + (item.layers.join(' / ') || '—'), item.vias + ' 个过孔']
  if (item.branchNodes) basic.push(item.branchNodes + ' 个走线分叉点')
  if (item.impedanceMin != null) basic.push('单线阻抗估算 ' + f(item.impedanceMin, 1) + '–' + f(item.impedanceMax, 1) + ' Ω')
  if (item.delayPs != null) basic.push('各走线段的估算传播时延合计 ' + f(item.delayPs, 0) + ' ps')
  target.append(node('p', basic.join(' · ')))

  const modes = modesFor(item)
  const verdict = node('section', undefined, 'verdict')
  verdict.append(node('strong', '档位结论'), node('p', studyStatus(item), 'aside'))
  if (modes.length === 1) {
    verdict.dataset.decision = modes[0].decision
    verdict.append(node('p', modes[0].verdict + ' · ' + modes[0].mode))
  } else if (modes.length) {
    const totals = new Map()
    for (const mode of modes) {
      const key = mode.status === 'PARTIAL' ? 'partial' : mode.decision
      totals.set(key, (totals.get(key) ?? 0) + 1)
    }
    verdict.append(node('p', Object.entries(decisionLabels).filter(([decision]) => totals.has(decision))
      .map(([decision, label]) => label + ' ' + totals.get(decision) + ' 档').join(' · ')))
  } else if (item.depth) {
    verdict.append(node('p', '已排队，结果计算完成后显示。'))
  }
  target.append(verdict)

  target.append(node('h3', '首筛发现与位置'))
  const mainFinding = topBoardFinding(item)
  if (mainFinding.kind === 'clear') target.append(node('p', mainFinding.label + '。', 'aside'))
  if (item.concurrentNext) {
    const aggregate = node('article')
    aggregate.append(node('strong', '多条邻线可能同时耦合'),
      node('p', item.concurrentNext.count + ' 条邻线 · 同时切换情景估算 ' + f(item.concurrentNext.percent, 1) + '%'),
      node('p','独立切换均方根约 ' + f(item.concurrentNext.rmsPercent) + '% · 各邻线独立扩大间距后同向叠加约 ' + f(item.concurrentNext.afterPercent) + '%'),
      locate(item.concurrentNext.where, report.board))
    target.append(aggregate)
  }
  for (const issue of item.issues) {
    const finding = describeBoardFinding(issue)
    const card = node('article')
    card.append(node('strong', finding.label), node('p', finding.detail))
    if (issue.suggestion) card.append(node('p', describeOptimization(issue.suggestion)))
    card.append(locate(issue.where, report.board))
    target.append(card)
  }
  if (item.missing.length) {
    target.append(node('h3', '待补数据'))
    const missing = node('ul')
    missing.append(...item.missing.map(text => node('li', text)))
    target.append(missing)
  }
  renderModes(target, item)
  if (item.endpoints.length) {
    target.append(node('h3', '网表端点'),
      node('p', item.endpoints.slice(0, 40).map(pin => pin[0] + '.' + pin[1]).join('、'), 'aside'))
  }
}

function hasFinding(item, key) {
  if (key === 'all') return true
  if (key === 'done') return item.calculations.length > 0
  if (key === 'data') return item.missing.length > 0 || modesFor(item).some(mode => mode.decision === 'unknown' || mode.missingParts.length)
  return item.issues.some(issue => issue.kind === key && issue.referenceState !== 'missing-data') ||
    key === 'coupling' && Boolean(item.concurrentNext)
}

function findingForFilter(item, filter) {
  const main = topBoardFinding(item)
  if (filter === 'data') return { kind: 'data', label: '待补数据', detail: item.missing[0] }
  if (main.kind !== filter && filter !== 'all' && filter !== 'done') {
    const matching = item.issues.find(issue => issue.kind === filter && issue.referenceState !== 'missing-data')
    if (matching) return describeBoardFinding(matching)
  }
  return main
}

function renderRows() {
  if (!report) return
  const filter = get('filter').value
  const query = get('query').value.trim().toLowerCase()
  const matches = report.nets.filter(item => hasFinding(item, filter) &&
    [item.net, protocolLabels[item.protocol], ...item.endpoints.flat()].join(' ').toLowerCase().includes(query))
  const pages = Math.max(1, Math.ceil(matches.length / nPerPage))
  page = Math.min(page, pages - 1)
  const visible = matches.slice(page * nPerPage, (page + 1) * nPerPage)
  if (!visible.includes(selected)) selected = visible[0]
  get('page').textContent = (page + 1) + ' / ' + pages + ' · ' + matches.length + ' 个网络'
  get('prev').disabled = page <= 0
  get('next').disabled = page + 1 >= pages
  get('empty').hidden = Boolean(visible.length)
  get('nets').replaceChildren(...visible.map(item => {
    const tr = node('tr')
    tr.dataset.selected = String(item === selected)
    const name = node('td'), button = node('button', item.net)
    button.type = 'button'
    if (item === selected) button.setAttribute('aria-current', 'true')
    tr.addEventListener('click', () => {
      if (selected === item) return
      const previous = get('nets').querySelector('[aria-current=true]')
      previous?.removeAttribute('aria-current')
      if (previous) previous.closest('tr').dataset.selected = 'false'
      selected = item
      tr.dataset.selected = 'true'
      button.setAttribute('aria-current', 'true')
      renderDetails()
    })
    name.append(button, node('span', (protocolLabels[item.protocol] ?? '通用信号') + ' · ' + f(item.lengthMm, 1) + ' mm', 'subline'))
    const finding = findingForFilter(item, filter)
    const evidence = node('td'), pill = node('span', finding.label, 'pill')
    pill.dataset.level = finding.kind === 'data' ? 'unknown' : item.risk >= 65 ? 'priority' : finding.kind === 'clear' ? 'low' : 'review'
    evidence.append(pill)
    if (finding.detail) evidence.append(node('span', finding.detail, 'finding-evidence'))
    const modes = modesFor(item)
    if (modes.length) {
      const conclusion = modes.length === 1 ? modes[0].verdict : '已计算 ' + modes.length + ' 个档位'
      evidence.append(node('span', '深入仿真 · ' + conclusion, 'done-text'))
    } else if (item.depth) {
      evidence.append(node('span', studyStatus(item), 'done-text'))
    }
    tr.append(name, evidence)
    return tr
  }))
  renderDetails()
}

function renderPrototypeAdvice() {
  const panel = get('prototype-advice')
  panel.hidden = !finished
  if (!finished) return
  const advice = boardPrototypeAdvice(report)
  panel.dataset.state = advice.state
  get('prototype-verdict').textContent = advice.title
  get('prototype-blockers').textContent = advice.blockers.length
  get('prototype-pending').textContent = advice.pending.length

  const items = [...advice.blockers, ...advice.pending]
  const details = get('prototype-details')
  details.hidden = !items.length
  details.open = false
  get('prototype-items').replaceChildren(...items.map(item => {
    const entry = node('li')
    entry.append(node('strong', [item.blocked ? '阻断' : '待确认', item.name, item.mode].filter(Boolean).join(' · ')),
      node('p', item.reason))
    if (item.where) {
      entry.append(locate(item.where, report.board))
    } else if (item.net) {
      const button = node('button', '查看网络报告')
      button.type = 'button'
      button.addEventListener('click', () => {
        const index = report.nets.findIndex(row => row.net === item.net)
        if (index < 0) return
        get('filter').value = 'all'
        get('query').value = ''
        selected = report.nets[index]
        page = Math.floor(index / nPerPage)
        renderRows()
        get('details').scrollIntoView({ block: 'start' })
      })
      entry.append(button)
    }
    return entry
  }))
}

function render(result) {
  report = result
  const { counts, time, coverage } = boardReportSummary(report)
  const plan = get('optimization-results')
  plan.replaceChildren()
  if (report.comparison) {
    const diff = node('details')
    diff.append(node('summary',comparisonTitle(report.comparison)),...report.comparison.changes.map(text=>node('p',text)))
    plan.append(diff)
  }
  if (report.optimizations?.length) {
    const panel = node('details')
    panel.append(node('summary', '自动优化前后对比 · ' + report.optimizations.length + ' 项'),
      node('p','各处独立试算，未改动 PCB。布线空间、线宽和孔距需另做 DRC。','aside'))
    for (const item of report.optimizations) {
      const card = node('article')
      card.append(node('strong', [item.net,item.neighbor].filter(Boolean).join(' / ')),
        node('p',describeOptimization(item)),locate(item.where,report.board))
      panel.append(card)
    }
    plan.append(panel)
  }
  get('memory-timings').replaceChildren(...(report.timings ?? []).map(timing => {
    const panel = node('details')
    panel.append(node('summary', '总线时序与分档 · ' + timing.model + ' · ' + timing.ref),
      ...timingText(timing).map(text => node('p', text)))
    return panel
  }))
  get('coverage').textContent = coverageText(coverage)
  get('results').hidden = false
  get('no-report').hidden = true
  get('si-preview').textContent=finished ? boardReportMarkdown(report) : '计算中，完成后生成报告。'
  get('board').textContent = report.board.name || '当前 PCB'
  get('notes').replaceChildren(...report.issues.map(text => node('li', text)))
  get('notes').hidden = !report.issues.length
  const scheduled = report.depth?.scheduled
  const stats = [[counts.signals, '信号网络'], [report.nets.filter(item => item.issues.length || item.concurrentNext).length, '有首筛发现'],
    scheduled ? [counts.channelRuns + ' / ' + scheduled, '深入仿真完成'] : ['仅首筛', '计算范围'],
    [f(time.firstPassMs / 1000, 1) + ' s', '首轮']]
  if (finished) stats.push([f(time.totalMs / 1000, 1) + ' s', '总计'])
  get('metrics').replaceChildren(...stats.map(([value, name]) => {
    const item = node('div', undefined, 'metric')
    item.append(node('strong', value), node('span', name))
    return item
  }))
  const labels = { all: '所有信号', impedance: '阻抗偏差', return: '参考回流', via: '过孔回流', coupling: '相邻串扰', data: '待补数据', done: '已尝试深入计算' }
  for (const option of get('filter').options) {
    option.textContent = labels[option.value] + '（' + report.nets.filter(item => hasFinding(item, option.value)).length + '）'
  }
  const allocation = describeBoardDepth(report.depth)
  get('run-depth').textContent = allocation.title + '。' + allocation.detail
  renderPrototypeAdvice()
  renderRows()
}

async function run(online) {
  if (busy || (online && get('run-ai').disabled)) return
  const maxChannels = Number(get('depth').value)
  let apiKey = online && usesApiKey(config?.provider) ? get('key').value.trim() : ''
  if (online && usesApiKey(config?.provider) && !apiKey) {
    const message = '请填入本次 API Key，或点击「用本地规则仿真」。'
    get('key-error').textContent = message
    get('key-error').hidden = false
    get('key').setAttribute('aria-invalid', 'true')
    get('key').focus()
    return
  }
  get('key-error').hidden = true
  get('key').removeAttribute('aria-invalid')
  busy = true
  aiControls()
  get('save-md').disabled = get('save-json').disabled = true
  status('正在读取 PCB 走线、叠层和覆铜。')
  get('run-depth').textContent = online ? '等待首轮结果，随后判断是否需要向 ' + providerLabels[config.provider] + ' 请求分配。' : '本次使用本地规则。'
  finished = false
  report = selected = undefined
  page = 0
  get('results').hidden = true
  get('no-report').hidden = false
  if (online) get('key').value = ''
  try {
    const result = await analyzeBoard(eda, {
      maxChannels, allModes: get('all-modes').checked,
      config: online ? config : undefined, apiKey,
      onUpdate: (partial, phase) => { render(partial); status(phase) },
    })
    const next = boardBaseline(result)
    result.comparison = compareBoards(baseline,next)
    baseline = next
    finished = true
    render(result)
    get('save-md').disabled = get('save-json').disabled = false
    status('仿真完成')
  } catch (error) { status(errorText(error)) }
  finally { apiKey = ''; busy = false; aiControls() }
}

async function save(format) {
  try {
    const result = format === 'json' ? JSON.stringify(report, null, 2) : boardReportMarkdown(report)
    const file = 'pcb-board-report.' + format
    const saved = await eda.sys_FileSystem.saveFile(new Blob([result], {
      type: format === 'json' ? 'application/json' : 'text/markdown;charset=utf-8',
    }), file)
    status(saved ? '已导出 ' + file : '已取消导出。')
  } catch (error) { status(errorText(error)) }
}
get('run').addEventListener('click', () => run(false))
get('run-ai').addEventListener('click', () => run(true))
get('ai-settings').addEventListener('click', openModelSettings)
get('reload-ai').addEventListener('click', () => refreshModel(true))
window.addEventListener('focus', () => refreshModel())
get('depth').addEventListener('change', aiControls)
get('key').addEventListener('input', () => {
  get('key-error').hidden = true
  get('key').removeAttribute('aria-invalid')
})
get('save-md').addEventListener('click', () => save('md'))
get('save-json').addEventListener('click', () => save('json'))
get('prev').addEventListener('click', () => { page--; renderRows() })
get('next').addEventListener('click', () => { page++; renderRows() })
get('query').addEventListener('input', () => { page = 0; renderRows() })
get('filter').addEventListener('change', () => { page = 0; renderRows() })
void refreshModel()

workbench(async view=>{
  if (view!=='interface') return
  const host=get('interface-host')
  if (!host.shadowRoot) {
    const root=host.attachShadow({mode:'open'})
    root.append(get('interface-view').content.cloneNode(true))
    try { await import('./signal-app.mjs') }
    catch(error) { root.prepend(node('p','接口面板加载失败 · '+errorText(error))) }
  }
  window.dispatchEvent(new Event('resize'))
})
