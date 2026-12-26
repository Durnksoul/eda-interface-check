import { readPcbSnapshot } from './pcb-board.mjs'
import { discoverPower } from './pi-discovery.mjs'
import { modelOptions, readPowerLibrary, savePowerRecords } from './part-model-store.mjs'
import { categoryNames as baseCategories, profiles } from './model-profiles.mjs'
import { inspectModelFile } from './model-file.mjs'
import { builtinPartModels, expandedPartModels, expandedCatalogRevision } from './part-model-catalog.mjs'
import { legacyEsdCatalog, esdModel } from './signal-components.mjs'
import { catalogDocument, maxCatalogBytes, modelAssumptions, officialParts, parseModelCatalog } from './part-model-schema.mjs'
import { checkSubmission, communityRepo, communitySite, originLabel, readLibrary, recordSubmissionDraft,
  refreshModelCatalog, saveLocalModels, submissionDraft, submissionsForPanel } from './part-model-store.mjs'

const categoryNames=[...baseCategories,'PI 负载']
const powerCategory=baseCategories.length
const get = id => document.getElementById(id)
const tabs = [...document.querySelectorAll('button[data-tab]')]
const checked = new Set()
let tab = 'builtin'
let library = { local: [] }
let busy = false
let draft
let gaps=[]
async function findGaps() {
  const {components}=await readPcbSnapshot(eda)
  const {notes}=await discoverPower(eda,components,false)
  const rows=notes.map((note,i)=>{
    const [label,...why]=note.split(' · ')
    return {origin:'gap',model:{id:'load:'+i,mpn:label,maker:'PI 负载',package:'待核对',category:powerCategory,reason:why.join(' · ')}}
  })
  for(const part of components) {
    const name=part.manufacturerPart||part.partNumber||part.model||''
    if(!/ESD|TVS|PESD/i.test([name,part.model].join(' ')) || esdModel(part) || modelOptions(part,undefined,library).length) continue
    rows.push({origin:'gap',model:{id:'esd:'+part.ref,mpn:part.ref+' '+name,maker:'SI 保护器件',package:part.footprint||'待核对',category:0,
      reason:'本机未匹配到保护模型。请在 SI 接口仿真中核对封装、引脚和通道，再决定是否联网补模。'}})
  }
  return rows
}

function makeLink(href, label) {
  const a = document.createElement('a')
  a.href = href
  a.textContent = label
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  return a
}

function makeButton(label, action) {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = label
  button.addEventListener('click', action)
  return button
}

async function act(operation) {
  if (busy) return
  busy = true
  get('model-status').textContent = ''
  try { await operation() }
  catch (error) { get('model-status').textContent = String(error?.message || error) }
  finally { busy = false }
}

function matches(model, maker) {
  const needle = get('model-search').value.trim().toLowerCase()
  return [model.mpn, ...(model.aliases ?? []), model.package, ...(model.footprints ?? []), maker]
    .some(value => String(value ?? '').toLowerCase().includes(needle))
}

let category = -1
const active = new Map()
const builtins = [
  ...builtinPartModels.map(model => ({ model, origin: 'builtin' })),
  ...legacyEsdCatalog.map(model => ({ model, origin: 'legacy' })),
  ...profiles.map(model => ({ model, origin: 'profile' })),
]

function node(tag, text, className) {
  const element = document.createElement(tag)
  element.textContent = text
  if (className) element.className = className
  return element
}

function toggle(model) {
  if (checked.has(model.id)) checked.delete(model.id)
  else checked.add(model.id)
  closeDraft()
  updateSelection()
}

function renderDetails(entry) {
  const pane = get('model-detail')
  pane.replaceChildren()
  if (!entry) {
    const emptyLocal = tab === 'local' && !library.local.length
    pane.append(node('h2', tab==='missing' ? '未列出匹配的缺项' : emptyLocal ? '本机还没有模型' : '没有匹配的器件'),
      node('p', emptyLocal ? '可以导入 JSON，或在初筛报告中保存补充模型。' : '试试其他料号、厂家或封装。'))
    if (emptyLocal) pane.append(makeButton('导入模型', () => get('model-import').click()))
    return
  }
  const { model, origin } = entry
  if (origin === 'gap') {
    pane.append(node('h2',model.mpn),node('p',model.reason),node('p','依据当前板网表和已缓存资料，仅列 PI 负载及疑似 ESD 缺项，未联网。'))
    return
  }
  if (origin === 'pi') {
    pane.append(node('div','本机库 / PI 负载 · 手册估算','view-label'),node('h2',model.mpn),
      node('p',officialParts[model.maker].label+' · '+model.package+' · '+model.pins+' 脚'),
      node('p','供电 '+model.supply+' 脚 · 地 '+model.ground+' 脚 · '+model.low+'–'+model.high+' V'),
      node('p','订货表 p.'+model.orderPage+' · 引脚 p.'+model.pinPage))
    model.modes.forEach((m,i)=>{
      pane.append(node('p',m.mode+' · 典型 '+m.mA+' mA · 上限 '+m.maxMA+' mA · p.'+m.page),node('small',m.excerpt))
      if(i===(model.index||0)) pane.append(node('strong',' 当前估算工况'))
      else pane.append(makeButton('采用此工况',()=>act(async()=>{
        const {category,id,...record}=model
        await savePowerRecords(eda,[{...record,index:i}])
        await refreshLocal()
      })))
    })
    pane.append(makeLink(model.url,'打开原厂手册'),node('p','按厂家、订货号、封装和引脚校验复用。静态电流不包含外部负载。'))
    return
  }
  if (origin === 'profile') {
    pane.append(node('div', '正在查看  /  ' + categoryNames[model.category], 'view-label'),
      node('h2', model.mpn), node('p', model.maker, 'maker'), node('strong', model.status),
      node('p', model.scope), node('p', model.params, 'note-text'))
    if (model.aliases.length) pane.append(node('p', '匹配别名  ' + model.aliases.join('、')))
    if (model.source) pane.append(makeLink(model.source, '查看资料 ↗'))
    return
  }
  const legacy = origin === 'legacy'
  const maker = legacy ? model.maker : officialParts[model.maker].label
  const label = legacy ? model.validation : origin === 'preview' ? '离线预览' : originLabel[origin]
  pane.append(node('div', '正在查看  /  ' + label, 'view-label'), node('h2', model.mpn), node('p', maker, 'maker'))
  const specs = node('dl', '')
  const add = (name, value) => specs.append(node('dt', name), node('dd', value))
  if (model.kind === 'series-nominal') {
    add('封装', model.package)
    add('标称值', model.nominal + ' ' + model.unit)
    add('连接方式', '1、2 脚串联，无极性')
    pane.append(specs, node('p', modelAssumptions(model)), makeLink(model.source.url + '#page=' + model.source.page, '原厂资料 ↗'))
    appendDownload(pane, model, origin)
    return
  }
  const values = legacy ? esdModel({ model: model.mpn }) : model
  add('模型类型', values.paired ? 'ESD 阵列 · 差分配对' : 'ESD 保护 · 单腿负载')
  add('封装与引脚', [model.package, ...(model.footprints ?? [])].join(' / '))
  if (!legacy) add('焊盘映射', '信号 ' + model.pins.signal + '  ·  地 ' + model.pins.ground + (model.pins.reversible ? '（可互换）' : ''))
  if (model.aliases.length) add('匹配别名', model.aliases.join('、'))
  const table = node('table', '')
  const line = (tag, items) => {
    const tr = node('tr', '')
    tr.append(...items.map(item => node(tag, item)))
    table.append(tr)
  }
  line('th', ['寄生参数', '典型', '保守'])
  line('td', [values.paired ? '配对电容 (pF)' : '电容 (pF)', ...(legacy ? values.pf : model.capacitance)])
  if (values.legPf) line('td', ['单腿电容 (pF)', ...values.legPf])
  line('td', ['电感 (nH)', ...(legacy ? values.nh : model.inductance)])
  const link = legacy ? model.source : model.source.url + '#page=' + model.source.pages.capacitance
  pane.append(specs, table, node('p', legacy ? '沿用旧版初筛参数，封装电感为估算值。' : modelAssumptions(model), 'note-text'),
    makeLink(link, '查看资料 ↗'))
  appendDownload(pane, model, origin)
  pane.append(node('p', '通道实际使用的模型见「SI 信号完整性 → 接口仿真 → 器件模型」。', 'hint'))
}

function appendDownload(pane, model, origin) {
  if (origin === 'reviewed') {
    const saved = library.local.some(item => JSON.stringify(item.model) === JSON.stringify(model))
    const download = makeButton(saved ? '已保存到本机' : '下载到本机', () => act(async () => {
      await saveLocalModels(eda, [model], 'download')
      await refreshLocal()
      get('model-status').textContent = '已下载 ' + model.mpn
    }))
    download.disabled = saved
    pane.append(download)
  }
}

function showFileReader() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.ibs,.s2p,.s4p'
  const output = node('pre', '')
  input.onchange = async () => {
    const file = input.files[0]
    if (!file) return
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error('文件超过 8 MiB。')
      output.textContent = inspectModelFile(file.name, await file.text())
    } catch (error) { output.textContent = error.message }
  }
  get('model-rows').replaceChildren(node('p', 'IBIS · 缓冲器与电容参数', 'hint'), node('p', 'Touchstone · 双端口损耗', 'hint'))
  get('result-count').textContent = '本机文件检查'
  get('model-detail').replaceChildren(node('h2', 'IBIS 与 S 参数'), node('p',
    '读取 .ibs 的模型名称、类型与 C_comp，或计算 .s2p 频点的插损、回损。文件在本机读取。要将文件接入眼图，请在SI 信号完整性 → 接口仿真中绑定通道端点。'), input, output)
}

function render() {
  const online = library.online?.models ?? expandedPartModels
  const groups = { missing:gaps, builtin: builtins, local: library.local,
    online: online.map(model => ({ model, origin: library.online ? 'reviewed' : 'preview' })) }
  for (const button of tabs) {
    const key = button.dataset.tab
    button.setAttribute('aria-pressed', String(key === tab))
    button.querySelector('span').textContent = key==='missing' && tab!=='missing' ? '查本板' : key === 'online' && !library.online ? '未同步' : groups[key].length
  }
  get('online-state').textContent = library.online ? '已缓存 · ' + library.online.revision :
    '离线预览 · 随包目录 ' + expandedCatalogRevision + '，尚未连接在线库'
  get('local-actions').hidden = tab !== 'local'
  get('online-actions').hidden = tab !== 'online'
  const categories = get('categories')
  const modelCategory = model => model.category ?? (model.unit === 'nH' ? 2 : model.kind === 'series-nominal' ? 1 : 0)
  const available = tab === 'builtin' ? baseCategories.map((_, key) => key) :
    [...new Set(groups[tab].map(({ model }) => modelCategory(model)))].sort()
  if (category !== -1 && !available.includes(category)) category = -1
  categories.hidden = tab !== 'builtin' && available.length < 2
  categories.replaceChildren(...[-1, ...available].map(key => {
    const name = key < 0 ? '全部' : categoryNames[key]
    const button = makeButton(name, () => {
      category = key
      get('model-search').value = ''
      render()
    })
    button.setAttribute('aria-pressed', String(key === category))
    return button
  }))
  get('model-search').disabled = category === 5
  if (category === 5) return showFileReader()
  const entries = groups[tab].filter(({ model }) => category === -1 || modelCategory(model) === category)
  const visible = entries.filter(({ model }) => matches(model, officialParts[model.maker]?.label ?? model.maker))
  get('result-count').textContent = (categoryNames[category] ?? '全部条目') + ' · ' + visible.length + ' / ' + entries.length +
    (tab === 'local' ? '    PI 负载仅本机使用' : '')
  const list = get('model-rows')
  const rows = visible.map(({ model }) => {
    const row = node('div', '', 'part-row')
    if (tab === 'local' && model.category!==powerCategory) {
      const box = document.createElement('input')
      box.type = 'checkbox'
      box.value = model.id
      box.setAttribute('aria-label', '勾选 ' + model.mpn)
      box.addEventListener('change', () => toggle(model))
      row.append(box)
    }
    if(tab==='local' && model.category===powerCategory) row.append(node('span','PI'))
    const maker = officialParts[model.maker]?.label ?? model.maker
    const open = makeButton('', () => show(model.id ?? model.mpn))
    open.append(node('strong', model.mpn), node('small', maker + ' · ' + model.package.split(' · ')[0]))
    row.append(open)
    return row
  })
  function show(id) {
    const index = Math.max(0, visible.findIndex(entry => (entry.model.id ?? entry.model.mpn) === id))
    if (visible[index]) active.set(tab, visible[index].model.id ?? visible[index].model.mpn)
    rows.forEach((row, i) => row.querySelector('button').setAttribute('aria-pressed', String(index === i)))
    renderDetails(visible[index])
  }
  list.replaceChildren(...rows)
  show(active.get(tab))
  updateSelection()
}

function updateSelection() {
  const models = selected()
  get('selection').replaceChildren(node('strong', '已勾选 ' + models.length + ' 项'),
    ...models.map(model => makeButton(model.mpn + ' ×', () => toggle(model))))
  for (const box of get('model-rows').querySelectorAll('input')) box.checked = checked.has(box.value)
  for (const id of ['clear-selection', 'export-models', 'contribute-models']) get(id).disabled = !models.length
}

get('import-trigger').onclick = () => get('model-import').click()
get('clear-selection').onclick = () => {
  checked.clear()
  closeDraft()
  updateSelection()
}

async function refreshLocal() {
  library = await readLibrary(eda)
  if(tab==='missing') {
    gaps=[]
    render()
    get('model-status').textContent='正在核对当前 PCB…'
    gaps=await findGaps()
    get('model-status').textContent='仅核对 PI 负载和疑似 ESD 器件，未联网。未列出不代表模型齐全。'
  }
  const power=await readPowerLibrary(eda)
  library.local.push(...power.map(m=>({origin:'pi',model:{...m,id:'pi:'+m.maker+':'+m.mpn,category:powerCategory}})))
  render()
  const submissions = await submissionsForPanel(eda, library.online)
  get('submission-panel').hidden = !submissions.length
  get('submission-rows').replaceChildren(...submissions.map(item => {
    const li = document.createElement('li')
    const input = document.createElement('input')
    input.type = 'number'
    input.min = '1'
    input.placeholder = 'Issue 编号'
    input.setAttribute('aria-label', '该投稿的 GitHub Issue 编号')
    if (item.number) input.value = item.number
    const names = item.models.map(model => model.mpn).join('、')
    li.append(names + ' · ' + item.status, ' ')
    if (item.number) li.append(makeLink('https://github.com/' + communityRepo + '/issues/' + item.number, '#' + item.number), ' ')
    li.append(input, ' ', makeButton('核对 Issue', () => act(async () => {
      await checkSubmission(eda, item, input.value.trim())
      await refreshLocal()
      get('model-status').textContent = '已核对 GitHub Issue。'
    })))
    return li
  }))
}

const selected = () => library.local.filter(entry => checked.has(entry.model.id)).map(entry => entry.model)
async function saveModelFile(content, name) {
  const saved = await eda.sys_FileSystem.saveFile(new Blob([content], { type: 'application/json' }), name)
  if (saved === true) get('model-status').textContent = '已导出 ' + name + '。'
  else if (saved === false) get('model-status').textContent = '已取消导出。'
}

function closeDraft() {
  get('draft-panel').hidden = true
  get('draft-text').value = ''
  get('draft-consent').checked = false
  get('prepare-issue').disabled = true
  get('save-draft').disabled = true
  get('open-issue').hidden = true
  get('open-issue').removeAttribute('href')
  get('draft-instructions').textContent = ''
  draft = undefined
}

for (const button of tabs) button.addEventListener('click', () => {
  if(busy) return
  closeDraft()
  get('model-search').value = ''
  category = -1
  tab = button.dataset.tab
  render()
  void act(refreshLocal)
})
get('model-search').addEventListener('input', render)
get('browse-catalog').href = communitySite + '/'
get('refresh-catalog').addEventListener('click', () => act(async () => {
  get('model-status').textContent = '正在连接在线库…'
  let online
  try { online = await refreshModelCatalog(eda) }
  catch (error) {
    get('model-status').textContent = String(error.message).includes('404') ?
      '在线目录尚未上线（404）。' : '刷新失败。' + error.message
    return
  }
  get('browse-catalog').hidden = false
  await refreshLocal()
  get('model-status').textContent = '已缓存在线目录 ' + online.revision + '，共 ' + online.models.length + ' 项。'
}))
get('model-import').addEventListener('change', event => {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  void act(async () => {
    if (file.size > maxCatalogBytes) throw new Error('模型文件超出 512 KiB。')
    let raw
    try { raw = JSON.parse(await file.text()) } catch { throw new Error('模型文件不是有效 JSON。') }
    const { models } = parseModelCatalog(raw)
    if (!models.length) throw new Error('文件中没有模型。')
    await saveLocalModels(eda, models, 'import')
    await refreshLocal()
    get('model-status').textContent = '已导入 ' + models.length + ' 项，标记为未经社区审核。'
  })
})
get('export-models').addEventListener('click', () => act(() => saveModelFile(
  JSON.stringify(catalogDocument(selected()), null, 2), 'pcb-signal-models.json')))
get('contribute-models').addEventListener('click', () => act(async () => {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
  const prepared = submissionDraft(selected(), id)
  closeDraft()
  draft = prepared
  get('draft-text').value = draft.body
  get('draft-panel').hidden = false
  get('draft-text').focus()
}))
get('cancel-draft').addEventListener('click', closeDraft)
get('draft-consent').addEventListener('change', () => {
  const consent = get('draft-consent').checked
  get('prepare-issue').disabled = !consent
  get('save-draft').disabled = !consent
  if (!consent) get('open-issue').hidden = true
})
get('prepare-issue').addEventListener('click', () => act(async () => {
  const current = draft
  if (!current || !get('draft-consent').checked) return
  await recordSubmissionDraft(eda, current)
  if (draft !== current || !get('draft-consent').checked) return
  get('open-issue').href = current.url
  get('open-issue').hidden = false
  get('draft-instructions').textContent = current.prefilled ?
    '提交 Issue 后填写编号并核对，状态才会更新。' :
    '内容较长。把预览内容粘贴到 Issue 表单，或附上 JSON 并保留预览首行的投稿标记。'
  await refreshLocal()
}))
get('save-draft').addEventListener('click', () => act(async () => {
  if (draft && get('draft-consent').checked) await saveModelFile(draft.json, 'pcb-model-submission-' + draft.id.slice(0, 8) + '.json')
}))
void act(refreshLocal)
