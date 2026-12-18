import { getModelConfig, usesApiKey } from './ai-models.mjs'
import { currentBoard } from './pcb-board.mjs'
import { protocolLabels } from './signal-identification.mjs'
import { analyzeBoard, boardReportMarkdown, boardReportSummary, describeLocation, describeOptimization, issueLabels } from './board-report.mjs'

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
let report, selected, config, finished, page = 0

function renderDetails() {
  const det = get('details')
  det.replaceChildren()
  const item = selected
  if (!item) { det.append(node('p', '选中网络后查看计算结果、风险位置和优化建议。', 'aside')); return }
  det.append(node('h2', item.net), node('p', item.screening + ' · ' + item.assumption, 'aside'))
  const basic = [f(item.lengthMm) + ' mm', '图层 ' + (item.layers.join(' / ') || '—'), item.vias + ' 个过孔']
  if (item.branchNodes) basic.push(item.branchNodes + ' 个走线分叉点')
  if (item.impedanceMin != null) basic.push('单线阻抗估算 ' + f(item.impedanceMin, 1) + '–' + f(item.impedanceMax, 1) + ' Ω')
  if (item.delayPs != null) basic.push('各走线段的估算传播时延合计  ' + f(item.delayPs, 0) + ' ps')
  det.append(node('p', basic.join(' · ')))
  if (item.endpoints.length) det.append(node('p', item.endpoints.slice(0, 40).map(pin => pin[0] + '.' + pin[1]).join('、'), 'aside'))
  if (item.missing.length) {
    det.append(node('h3', '待补数据'))
    const missing = node('ul')
    missing.append(...item.missing.map(text => node('li', text)))
    det.append(missing)
  }
  det.append(node('h3', '风险位置与优化建议'))
  if (!item.issues.length) det.append(node('p', '本次首筛未发现明显几何风险。', 'aside'))
  for (const issue of item.issues) {
    const card = node('article')
    card.append(node('strong', issueLabels[issue.kind] + (issue.neighbor ? ' · ' + issue.neighbor : '')),
      node('p', describeLocation(issue.where), 'aside'))
    if (issue.kind === 'coupling') card.append(node('p', '平行 ' + f(issue.overlapMm) + ' mm · 间距 ' + f(issue.spacingMm) +
      ' mm · 风险指数 ' + f(issue.couplingIndex, 0) + (issue.nextPercent != null ? ' · 单对估算近端峰值 ' + f(issue.nextPercent, 1) + '%' : '')))
    if (issue.kind === 'impedance') card.append(node('p', (issue.differential ? '差分' : '单线') + '估算阻抗 ' + f(issue.ohms, 1) +
      ' Ω · 目标 ' + f(issue.targetOhms, 0) + ' Ω · 该段 ' + f(issue.lengthMm, 1) + ' mm'))
    if (issue.kind === 'return') card.append(node('p', '开口采样估计 ' + f(issue.lengthMm) + ' mm' +
      (issue.reference ? ' · 参考网 ' + issue.reference : '')))
    if (issue.suggestion) card.append(node('p', describeOptimization(issue.suggestion)))
    if (issue.where.primitiveIds.length) {
      const go = node('button', '在 PCB 里选中')
      go.type = 'button'
      go.addEventListener('click', async () => {
        try {
          await currentBoard(eda, { uuid: report.board.id, parentProjectUuid: report.board.projectId })
          if (!(await eda.pcb_SelectControl.doSelectPrimitives(issue.where.primitiveIds))) throw new Error('客户端未能选中图元。')
          status('已选中图元。关闭报告即可在 PCB 查看。')
        } catch (error) { status(errorText(error) + ' 可按报告里的图层与坐标查看。') }
      })
      card.append(go)
    }
    det.append(card)
  }
  if (item.concurrentNext) det.append(node('p', '同层同时切换情景估算近端耦合峰值 ' + f(item.concurrentNext.percent, 1) +
    '%，包含 ' + item.concurrentNext.count + ' 个相近段。'))
  det.append(node('h3', '深入仿真'))
  if (!item.calculations.length) det.append(node('p', finished ? '本次仅做了几何和回流首筛。' : '等待深入计算结果。', 'aside'))
  for (const index of item.calculations) {
    const channel = report.channels[index]
    for (const mode of channel.modes) {
      const card = node('article')
      card.append(node('strong', mode.mode), node('p', mode.verdict))
      if (mode.lossDb != null) card.append(node('p', '插损 ' + f(mode.lossDb) + ' dB' +
        (mode.eye ? ' · 眼高 ' + f(mode.eye.height * 100, 0) + '% · 眼宽 ' + f(mode.eye.width) + ' UI' : '')))
      if ([...mode.limits, ...mode.conditions, ...mode.problems].length) {
        const notes = node('ul')
        notes.append(...[...new Set([...mode.limits, ...mode.conditions, ...mode.problems])].map(text => node('li', text)))
        card.append(notes)
      }
      if (mode.missingParts.length) {
        const parts = node('ul')
        parts.append(...mode.missingParts.map(part => node('li', '待核对器件 ' + [part.ref, part.partNumber, part.pin].filter(Boolean).join(' · '))))
        card.append(parts)
      }
      for (const orientation of mode.orientations ?? []) {
        const details = node('details')
        details.append(node('summary', '插向 ' + orientation.orientation + ' · ' + orientation.verdict))
        if (orientation.lossDb != null) details.append(node('p', '保守插损 ' + f(orientation.lossDb) + ' dB'))
        details.append(...[...orientation.limits, ...orientation.conditions].map(text => node('p', text)))
        card.append(details)
      }
      det.append(card)
    }
  }
}

function renderRows() {
  if (!report) return
  const filter = get('filter').value
  const query = get('query').value.trim().toLowerCase()
  const matches = report.nets.filter(item =>
    (filter === 'all' || (filter === 'risk' && item.risk >= 28) ||
      (filter === 'coupling' && item.issues.some(issue => issue.kind === 'coupling')) ||
      (filter === 'done' && item.calculations.length)) &&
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
    button.addEventListener('click', () => {
      selected = item
      renderRows()
      get('nets').querySelector('[aria-current=true]')?.focus()
    })
    name.append(button, node('span', protocolLabels[item.protocol] ?? '通用信号', 'subline'))
    const flag = node('td'), pill = node('span', item.risk < 28 ? '未见明显风险' : item.screening, 'pill')
    pill.dataset.level = item.risk >= 65 ? 'priority' : item.risk >= 28 ? 'review' : 'low'
    flag.append(pill)
    tr.append(name, flag, node('td', f(item.lengthMm, 1) + ' mm'))
    return tr
  }))
  renderDetails()
}

function render(result) {
  report = result
  const { counts, time } = boardReportSummary(report)
  get('results').hidden = false
  get('board').textContent = (report.board.name || '当前 PCB') + ' · ' + report.strategy
  get('notes').replaceChildren(...report.issues.map(text => node('li', text)))
  get('notes').hidden = !report.issues.length
  const stats = [[counts.signals, '信号网络'], [counts.references, '参考及供电网'], [counts.priority, '优先复核'],
    [counts.channelRuns, '深入通道'], [f(time.firstPassMs / 1000, 1) + ' s', '首轮']]
  if (finished) stats.push([f(time.totalMs / 1000, 1) + ' s', '总计'])
  get('metrics').replaceChildren(...stats.map(([value, name]) => {
    const item = node('div', undefined, 'metric')
    item.append(node('strong', value), node('span', name))
    return item
  }))
  renderRows()
}

async function run() {
  get('run').disabled = true
  get('save-md').disabled = get('save-json').disabled = true
  status('正在读取 PCB 走线、叠层和覆铜。')
  finished = false
  report = selected = undefined
  page = 0
  get('results').hidden = true
  let apiKey = get('key').value.trim()
  get('key').value = ''
  try {
    const result = await analyzeBoard(eda, {
      maxChannels: Number(get('depth').value), allModes: get('all-modes').checked,
      config: get('ai-on').checked ? config : undefined, apiKey,
      onUpdate: (partial, phase) => { render(partial); status(phase) },
    })
    finished = true
    render(result)
    get('save-md').disabled = get('save-json').disabled = false
    status('仿真完成。选择网络查看板内结果、待补数据和优化建议。')
  } catch (error) { status(errorText(error)) }
  finally { apiKey = ''; get('run').disabled = false }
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
get('run').addEventListener('click', run)
get('save-md').addEventListener('click', () => save('md'))
get('save-json').addEventListener('click', () => save('json'))
get('prev').addEventListener('click', () => { page--; renderRows() })
get('next').addEventListener('click', () => { page++; renderRows() })
get('query').addEventListener('input', () => { page = 0; renderRows() })
get('filter').addEventListener('change', () => { page = 0; renderRows() })
get('ai-on').addEventListener('change', () => { get('key-field').hidden = !get('ai-on').checked || !usesApiKey(config?.provider) })
getModelConfig(eda).then(value => {
  config = value
  get('ai-on').disabled = config.provider === 'off'
}).catch(() => {})

