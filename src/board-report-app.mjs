import { codexBridge, connectCodex, getCodexStatus, getModelProfiles, saveModelConfig, usesApiKey } from './ai-models.mjs'
import { openModelSettings } from './index.js'
import { currentBoard } from './pcb-board.mjs'
import { protocolLabels } from './signal-identification.mjs'
import { analyzeBoard, boardReportMarkdown, boardReportSummary, describeBoardDepth, describeBoardFinding,
  describeLocation, describeOptimization, topBoardFinding } from './board-report.mjs'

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
const providerLabels = { codex: 'Codex', openai: 'OpenAI Chat Completions', responses: 'OpenAI Responses', claude: 'Claude' }
const decisionLabels = { works: '预计能用', conditional: '满足条件时预计能用', fails: '预计不能用', unknown: '数据不足' }
let report, selected, config, finished, page = 0, busy = false, readingConfig = false, configError = false
let codexState, codexError = '', checkingCodex = false, loginPoll

function aiControls() {
  const configured = Boolean(providerLabels[config?.provider])
  const codex = config?.provider === 'codex'
  const ready = configured && (!codex || Boolean(codexState?.connected))
  const enabled = Number(get('depth').value) > 0
  get('run').disabled = busy
  get('ai-settings').disabled = busy || readingConfig || checkingCodex
  get('choose-codex').disabled = busy || readingConfig || checkingCodex
  get('choose-codex').hidden = codex && Boolean(codexState?.connected)
  get('codex-login').disabled = busy || readingConfig || checkingCodex || Boolean(codexState?.pending)
  get('codex-login').hidden = !codex || !codexState || codexState.connected
  get('reload-ai').disabled = busy || readingConfig || checkingCodex
  get('run-ai').disabled = busy || readingConfig || checkingCodex || !ready || !enabled
  get('all-modes').disabled = busy || !enabled
  get('depth').disabled = busy
  get('key').disabled = busy
  get('key-field').hidden = !configured || !usesApiKey(config.provider)
  const indicator = get('ai-state')
  indicator.dataset.state = ready && !configError ? 'ready' : 'unavailable'
  indicator.textContent = readingConfig && !configured ? '正在读取配置' : configError ? '读取配置失败' :
    configured ? providerLabels[config.provider] + ' · ' + (config.model === codexBridge.autoModel ? '默认模型' : config.model) : '未配置联网模型'
  get('ai-hint').textContent = !configured ? '可直接选择 Codex，也可在模型设置中选 OpenAI 或 Claude。' :
    !enabled ? '深入通道上限设为 4 条或更多后，可运行 AI 分配。' :
      '候选通道超过上限时才请求 AI 分配。仿真由本机完成。'
  const login = get('codex-state')
  login.hidden = !codex && !codexError
  login.textContent = checkingCodex ? '正在检查本机 Codex 登录。' : codexError ? codexError :
    codexState?.connected ? '已连接本机 Codex 的 ChatGPT 登录。' : codexState?.pending ?
      '等待浏览器登录。完成后会自动复查，也可点击「刷新配置」。' :
      codexState ? '本机桥接可用。请点击「登录 Codex」，用当前 ChatGPT 账号完成授权。' : ''
}

async function readCodexConnection() {
  codexError = ''
  if (config?.provider !== 'codex') {
    stopLoginPoll()
    codexState = undefined
    return
  }
  try {
    codexState = await getCodexStatus(eda)
    if (codexState.connected) stopLoginPoll()
  } catch (error) {
    codexState = undefined
    codexError = errorText(error)
    stopLoginPoll()
  }
}

async function refreshModel() {
  if (busy || readingConfig || checkingCodex) return
  readingConfig = true
  aiControls()
  try {
    config = (await getModelProfiles(eda)).selected
    configError = false
    await readCodexConnection()
  } catch {
    config = undefined
    codexState = undefined
    codexError = ''
    stopLoginPoll()
    configError = true
  } finally {
    readingConfig = false
    aiControls()
  }
}

async function chooseCodex() {
  if (busy || readingConfig || checkingCodex) return
  checkingCodex = true
  aiControls()
  try {
    const { profiles } = await getModelProfiles(eda)
    config = await saveModelConfig(eda, profiles.codex ?? { provider: 'codex' })
    configError = false
    if (get('depth').value === '0') get('depth').value = '8'
    await readCodexConnection()
  } catch (error) {
    codexError = errorText(error)
  } finally {
    checkingCodex = false
    aiControls()
  }
}

function stopLoginPoll() {
  clearTimeout(loginPoll)
  loginPoll = undefined
}

function watchCodexLogin(until) {
  stopLoginPoll()
  loginPoll = setTimeout(async () => {
    await refreshModel()
    if (config?.provider === 'codex' && codexState?.pending && Date.now() < until) watchCodexLogin(until)
  }, 4000)
}

async function loginCodex() {
  if (busy || readingConfig || checkingCodex || config?.provider !== 'codex') return
  checkingCodex = true
  codexError = ''
  aiControls()
  try {
    const state = await connectCodex(eda)
    codexState = { connected: Boolean(state.connected), pending: !state.connected }
    if (codexState.pending) watchCodexLogin(Date.now() + 120000)
  } catch (error) {
    codexError = errorText(error)
    stopLoginPoll()
  } finally {
    checkingCodex = false
    aiControls()
  }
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

function locate(issue, board) {
  const go = node('button', '在 PCB 里选中')
  go.type = 'button'
  go.addEventListener('click', async () => {
    try {
      await currentBoard(eda, { uuid: board.id, parentProjectUuid: board.projectId })
      if (!(await eda.pcb_SelectControl.doSelectPrimitives(issue.where.primitiveIds))) throw new Error('客户端未能选中图元。')
      status('已选中图元。关闭报告即可在 PCB 查看。')
    } catch (error) { status(errorText(error) + ' 可按报告里的图层与坐标查看。') }
  })
  return go
}

function renderModes(target, item) {
  const modes = modesFor(item)
  if (!modes.length) return
  target.append(node('h3', '深入仿真依据'))
  for (const mode of modes) {
    const card = node('article')
    card.append(node('strong', mode.mode), node('p', mode.verdict))
    if (mode.lossDb != null) card.append(node('p', '插损 ' + f(mode.lossDb) + ' dB' +
      (mode.eye ? ' · 眼高 ' + f(mode.eye.height * 100, 0) + '% · 眼宽 ' + f(mode.eye.width) + ' UI' : '')))
    const basis = [...new Set([...mode.limits, ...mode.conditions, ...mode.problems])]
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
    for (const mode of modes) totals.set(mode.decision, (totals.get(mode.decision) ?? 0) + 1)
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
      node('p', describeLocation(item.concurrentNext.where), 'aside'))
    if (item.concurrentNext.where.primitiveIds.length) aggregate.append(locate(item.concurrentNext, report.board))
    target.append(aggregate)
  }
  for (const issue of item.issues) {
    const finding = describeBoardFinding(issue)
    const card = node('article')
    card.append(node('strong', finding.label), node('p', finding.detail),
      node('p', describeLocation(issue.where), 'aside'))
    if (issue.suggestion) card.append(node('p', describeOptimization(issue.suggestion)))
    if (issue.where.primitiveIds.length) card.append(locate(issue, report.board))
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
  if (key === 'data') return item.missing.length > 0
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
      const conclusion = modes.length === 1 ? decisionLabels[modes[0].decision] ?? modes[0].verdict : '已计算 ' + modes.length + ' 个档位'
      evidence.append(node('span', '深入仿真 · ' + conclusion, 'done-text'))
    } else if (item.depth) {
      evidence.append(node('span', studyStatus(item), 'done-text'))
    }
    tr.append(name, evidence)
    return tr
  }))
  renderDetails()
}

function render(result) {
  report = result
  const { counts, time } = boardReportSummary(report)
  get('results').hidden = false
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
  const labels = { all: '所有信号', impedance: '阻抗偏差', return: '参考回流', via: '过孔回流', coupling: '相邻串扰', data: '待补数据', done: '已深入计算' }
  for (const option of get('filter').options) {
    option.textContent = labels[option.value] + '（' + report.nets.filter(item => hasFinding(item, option.value)).length + '）'
  }
  const allocation = describeBoardDepth(report.depth)
  get('run-depth').textContent = allocation.title + '。' + allocation.detail
  renderRows()
}

async function run(online) {
  if (busy || (online && get('run-ai').disabled)) return
  const maxChannels = Number(get('depth').value)
  let apiKey = online ? get('key').value.trim() : ''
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
  if (online) get('key').value = ''
  try {
    const result = await analyzeBoard(eda, {
      maxChannels, allModes: get('all-modes').checked,
      config: online ? config : undefined, apiKey,
      onUpdate: (partial, phase) => { render(partial); status(phase) },
    })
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
get('choose-codex').addEventListener('click', chooseCodex)
get('codex-login').addEventListener('click', loginCodex)
get('ai-settings').addEventListener('click', openModelSettings)
get('reload-ai').addEventListener('click', refreshModel)
window.addEventListener('focus', refreshModel)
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

