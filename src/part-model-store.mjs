import { builtinPartModels, legacySavedModels } from './part-model-catalog.mjs'
import { officialPdf, mpnPattern, catalogDocument, matchPartModel, maxCatalogBytes, parseModelCatalog, validatePartModel } from './part-model-schema.mjs'

export const communityRepo = 'Durnksoul/eda-interface-check'
const storageKey = 'signal-simulation.model-library.v2.'
const previousKey = 'signal-simulation.component-model.v1.'
export const communitySite = 'https://durnksoul.github.io/eda-interface-check'
export const modelCatalogUrl = communitySite + '/catalog-v2.json'
const legacyCatalogUrl = communitySite + '/catalog-v1.json'
const origins = ['datasheet', 'import', 'download']
const materialKey = raw => JSON.stringify(validatePartModel(raw))
const hasRecord = (online, record) => online?.models.some(model => materialKey(model) === materialKey(record))
const queues = new Map()

async function readSetting(api, key) {
  try { return await api.sys_Storage.getExtensionUserConfig(key) }
  catch { return undefined } // Storage is unavailable in the official CLI script sandbox.
}

async function writeSetting(api, key, value) {
  if ((await api.sys_Storage.setExtensionUserConfig(storageKey + key, value)) !== true) {
    throw new Error('无法写入扩展的本机模型库。')
  }
}

function change(api, key, update) {
  const run = async () => {
    const nextValue = await update(await readSetting(api, storageKey + key))
    await writeSetting(api, key, nextValue)
    return nextValue
  }
  const locks = globalThis.navigator?.locks
  if (locks) return locks.request(storageKey + key, run)
  const pending = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(run)
  queues.set(key, pending)
  const clear = () => { if (queues.get(key) === pending) queues.delete(key) }
  pending.then(clear, clear)
  return pending
}

function parseLocal(value) {
  return (Array.isArray(value) ? value : []).slice(0, 200).flatMap(item => {
    try { return [{ model: validatePartModel(item?.model), origin: origins.includes(item.origin) ? item.origin : 'import' }] }
    catch { return [] }
  })
}

export async function readLibrary(api) {
  const [rawLocal, expanded, legacyOnline, ...legacy] = await Promise.all([
    readSetting(api, storageKey + 'local'), readSetting(api, storageKey + 'online-v2'),
    readSetting(api, storageKey + 'online'),
    ...legacySavedModels.map(model => readSetting(api, previousKey + model.mpn)),
  ])
  const local = parseLocal(rawLocal)
  for (const [index, model] of legacySavedModels.entries()) {
    if (legacy[index]?.name === model.mpn && legacy[index]?.source === model.source.url &&
        !local.some(entry => entry.model.id === model.id)) local.push({ model, origin: 'datasheet' })
  }
  for (const rawOnline of [expanded, legacyOnline]) {
    try { return { local, online: parseModelCatalog(rawOnline) } }
    catch { /* check the previous format or continue without online data */ }
  }
  return { local, online: undefined }
}

export function modelOptions(part, pin, { local, online }) {
  return [
    ...builtinPartModels.map(model => ({ model, origin: 'builtin' })),
    ...local,
    ...(online?.models ?? []).map(model => ({ model, origin: 'reviewed' })),
  ].flatMap(entry => {
    const pins = matchPartModel(part, entry.model, pin)
    return pins ? [{ ...entry, pins }] : []
  }).filter((entry, index, matches) => matches.findIndex(other => materialKey(other.model) === materialKey(entry.model)) === index)
}

export const originLabel = {
  builtin: '内置模型', datasheet: '本机补充模型', import: '本机导入 · 未经社区审核',
  download: '本机下载 · 已审核', reviewed: '在线目录缓存 · 已审核',
}

export async function saveLocalModels(api, models, origin) {
  const entries = catalogDocument(models).models.map(model => ({ model, origin }))
  if (!origins.includes(origin) || new Set(entries.map(entry => entry.model.id)).size !== entries.length) {
    throw new Error('本机模型来源或条目无效。')
  }
  if (origin === 'download') {
    const { online } = await readLibrary(api)
    if (entries.some(entry => !hasRecord(online, entry.model))) throw new Error('在线目录已变化，请重新选择模型。')
  }
  return change(api, 'local', value => {
    const next = new Map(parseLocal(value).map(entry => [entry.model.id, entry]))
    for (const entry of entries) {
      const previous = next.get(entry.model.id)
      if (previous && materialKey(previous.model) === materialKey(entry.model) &&
          origins.indexOf(previous.origin) !== 1 && entry.origin === 'import') continue
      next.set(entry.model.id, entry)
    }
    if (next.size > 200) throw new Error('模型库已到 200 项上限。')
    return [...next.values()]
  })
}

async function getPublicJson(api, url, limit = maxCatalogBytes) {
  const response = await api.sys_ClientUrl.request(url, 'GET', undefined, { headers: { Accept: 'application/json' } })
  if (!response?.ok) {
    throw Object.assign(new Error('在线服务返回 HTTP ' + (response?.status ?? '未知状态') + '。'),
      { httpStatus: response?.status })
  }
  const declared = Number(response.headers?.get('content-length'))
  if (declared > limit) throw new Error('在线文件超出大小限制。')
  const body = await response.text()
  if (body.length > limit) throw new Error('在线文件超出大小限制。')
  try { return JSON.parse(body) } catch { throw new Error('在线服务未返回有效 JSON。') }
}

export async function refreshModelCatalog(api) {
  try {
    const online = parseModelCatalog(await getPublicJson(api, modelCatalogUrl))
    await writeSetting(api, 'online-v2', online)
    return online
  } catch (error) {
    if (error.httpStatus !== 404 || await readSetting(api, storageKey + 'online-v2')) throw error
    const online = parseModelCatalog(await getPublicJson(api, legacyCatalogUrl))
    await writeSetting(api, 'online', online)
    return online
  }
}

const submissionMarker = id => '<!-- pcb-signal-model-submission:' + id + ' -->'
const submissionId = /^[a-f0-9]{32}$/
export function submissionDraft(models, id) {
  const catalog = catalogDocument(models)
  if (!submissionId.test(id) || !catalog.models.length || catalog.models.length > 20) throw new Error('每次请选择 1–20 项模型。')
  const title = '仿真模型投稿 / Simulation model submission'
  const json = JSON.stringify(catalog, null, 2)
  const body = [
    submissionMarker(id), '', '提交者确认结构化参数可公开分享，来源为公开原厂资料。', 
    'I confirm that the structured parameters may be shared and the sources are public manufacturer references.',
    '', '模型目录 / Model catalog', '', '```json', json, '```',
  ].join('\n')
  const url = new URL('https://github.com/' + communityRepo + '/issues/new')
  url.searchParams.set('title', title)
  url.searchParams.set('body', body)
  // Multi-model submissions can exceed GitHub or browser URL limits. Keep the marker in the issue
  // and let the user paste the already-previewed draft or attach the JSON on GitHub.
  const prefilled = url.href.length <= 7000
  if (!prefilled) {
    url.searchParams.set('template', 'model-submission.yml')
    url.searchParams.delete('body')
  }
  return { id, title, body, json, url: url.href, prefilled, models: catalog.models }
}

async function readSubmissions(api) {
  const raw = await readSetting(api, storageKey + 'submissions')
  return Array.isArray(raw) ? raw.filter(item => submissionId.test(item?.id)) : []
}

export async function recordSubmissionDraft(api, draft) {
  const item = { id: draft.id, models: draft.models }
  return change(api, 'submissions', value =>
    [item, ...(Array.isArray(value) ? value : []).filter(old => old.id !== item.id)].slice(0, 30))
}

export async function checkSubmission(api, draft, number) {
  if (!/^[1-9][0-9]{0,8}$/.test(String(number))) throw new Error('请输入该参赛仓库的真实 Issue 编号。')
  const issue = await getPublicJson(api, 'https://api.github.com/repos/' + communityRepo + '/issues/' + number)
  if (issue.pull_request || issue.number !== Number(number) || typeof issue.body !== 'string' ||
      !issue.body.includes(submissionMarker(draft.id)) ||
      !['open', 'closed'].includes(issue.state)) throw new Error('这个 Issue 与本次投稿不匹配。')
  return change(api, 'submissions', value =>
    (Array.isArray(value) ? value : []).map(item => item.id === draft.id ? { ...item, number: issue.number, state: issue.state } : item))
}

export async function submissionsForPanel(api, online) {
  const items = await readSubmissions(api)
  return items.map(item => {
    const total = Array.isArray(item.models) ? item.models.length : 0
    let accepted = 0
    try { accepted = item.models.filter(model => hasRecord(online, model)).length } catch { /* unusable local draft */ }
    const status = !item.number ? '草稿 · 尚未核对 Issue' :
      total > 0 && accepted === total ? '已收录' : item.state === 'closed' ? 'Issue 已关闭 · 目录中收录 ' + accepted + '/' + total :
      accepted ? '部分收录 ' + accepted + '/' + total + ' · 其余待审核' : '待审核'
    return { ...item, status }
  })
}

export function validPowerRecord(m) {
  return !!m && mpnPattern.test(m.mpn||'') && !!officialPdf(m.maker,m.url) &&
    /^[A-Z0-9-]{2,24}$/.test(m.package||'') && Number.isInteger(m.pins) && m.pins>=2 && m.pins<=999 &&
    m.supply!==m.ground && [m.supply,m.ground].every(k=>/^[A-Z]?\d{1,3}$/.test(k) && (!/^\d/.test(k)||(+k>=1 && +k<=m.pins))) &&
    Number.isFinite(m.low) && m.low>0 && Number.isFinite(m.high) && m.high>=m.low &&
    [m.orderPage,m.pinPage].every(p=>Number.isInteger(p)&&p>0&&p<=60) &&
    Array.isArray(m.modes) && m.modes.length>0 && m.modes.length<=6 && m.modes.every(t=>
      Number.isFinite(t.mA)&&t.mA>0&&Number.isFinite(t.maxMA)&&t.maxMA>=t.mA&&t.maxMA<=100000&&
      Number.isInteger(t.page)&&t.page>0&&t.page<=60&&typeof t.mode==='string'&&t.mode.length<=200&&
      typeof t.excerpt==='string'&&t.excerpt.length<=150) && Number.isInteger(m.index??0) && !!m.modes[m.index??0]
}
export async function readPowerLibrary(api) {
  const rows=await readSetting(api,storageKey+'power-v1')
  return Array.isArray(rows)?rows.filter(validPowerRecord):[]
}
export function savePowerRecords(api,models) {
  if(!models.every(validPowerRecord)) throw Error('负载记录校验失败。')
  return change(api,'power-v1',raw=>{
    const key=m=>m.maker+':'+m.mpn
    const map=new Map((Array.isArray(raw)?raw:[]).filter(validPowerRecord).map(m=>[key(m),m]))
    for(const m of models) map.set(key(m),m)
    const next=[...map.values()]
    if(JSON.stringify(next).length>400000) throw Error('本机负载库已满。')
    return next
  })
}
