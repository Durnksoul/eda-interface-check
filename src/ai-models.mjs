import { startAgentBridge } from './codex-start.mjs'

const key = 'signal-simulation.local-ai'
export function sameApiTarget(previous, next) {
  return usesApiKey(previous?.provider) && previous.provider === next?.provider && previous.base === next.base
}

export const agentBridge = { base: 'http://127.0.0.1:33784/v1', header: 'X-PCB-Codex', autoModel: 'auto', timeoutMs: 180000 }
export const explanationInstructions = '你是 PCB 信号与电源完整性结果解读助手。解释给定的板内仿真数值，保持工程筛查结论并明确适用范围。用简短中文回答，避免推测未提供的数据。'
const providers = {
  openai: { base: 'https://api.openai.com/v1', models: '/models', chat: '/chat/completions', remote: true },
  responses: { base: 'https://api.openai.com/v1', models: '/models', chat: '/responses', remote: true },
  claude: { base: 'https://api.anthropic.com/v1', models: '/models', chat: '/messages', remote: true },
  deepseek: { base: 'https://api.deepseek.com', models: '/models', chat: '/chat/completions', remote: true },
  codex: { base: agentBridge.base, chat: '/agent/pcb' },
  claudeCode: { base: agentBridge.base, chat: '/agent/pcb' },
  dsh: { base: agentBridge.base, chat: '/agent/pcb' },
}

export const defaultBase = provider => providers[provider]?.base || ''
export const usesApiKey = provider => providers[provider]?.remote === true
export const agentLabels = { codex: 'OpenAI Codex', claudeCode: 'Claude Code', dsh: 'DeepSeek Harness' }
export const providerLabels = { ...agentLabels, openai: 'OpenAI Chat Completions', responses: 'OpenAI Responses',
  claude: 'Claude Messages', deepseek: 'DeepSeek API' }
export const usesAgent = provider => Object.hasOwn(agentLabels, provider)
export const agentModelPattern = /^[a-z\d][a-z\d._-]{0,80}$/i
const rulesOnly = Object.freeze({ provider: 'off', base: '', model: '' })
const isTextModel = (name, type) => typeof name === 'string' && name.trim() &&
  !/^(?:embed|embedding|rerank|reranker)$/i.test(type ?? '') &&
  !/(?:^|[/:._-])(?:embed|embedding|rerank|reranker)(?:$|[/:._-])/i.test(name)

export function canUseModel(config, apiKey) {
  return usesAgent(config?.provider) ||
    Boolean(usesApiKey(config?.provider) && isTextModel(config.model) && String(apiKey ?? '').trim())
}

function normalize(config) {
  if (!config || !Object.hasOwn(providers, config.provider)) return rulesOnly
  const { provider } = config
  if (usesAgent(provider)) {
    const model = String(config.model ?? '').trim() || agentBridge.autoModel
    if (!agentModelPattern.test(model)) throw new Error('请填写官方 CLI 支持的模型 ID。')
    return { provider, base: agentBridge.base, model }
  }
  let url
  try {
    url = new URL(String(config.base || providers[provider].base).trim())
  } catch {
    throw new Error('请填写有效的 API 地址。')
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('请填写不含凭据和查询参数的 HTTPS API 基础地址。')
  }
  let path = url.pathname.replace(/\/+$/, '')
  path = path.replace(/\/(?:chat\/completions|responses|messages|models)$/i, '') || (provider === 'deepseek' ? '' : '/v1')
  if (provider === 'claude' && !/\/v\d+$/i.test(path)) path += '/v1'
  return { provider, base: url.origin + path, model: String(config.model || '').trim() }
}

function readSavedConfig(config) {
  try {
    const normalized = normalize(config)
    return isTextModel(normalized.model) ? normalized : rulesOnly
  } catch {
    return rulesOnly
  }
}

const profileReads = new WeakMap()
if (typeof window !== 'undefined' && typeof eda !== 'undefined' && window.addEventListener) {
  window.addEventListener('focus', () => profileReads.delete(eda))
}

// Cache normalized, non-secret settings within one panel. Invalidate after save or focus change.
export async function getModelProfiles(api, refresh = false) {
  let entry = profileReads.get(api)
  if (!entry || refresh || Date.now() >= entry.until) {
    entry = { until: Date.now() + 3000, value: loadProfiles(api) }
    profileReads.set(api, entry)
    entry.value.catch(() => { if (profileReads.get(api) === entry) profileReads.delete(api) })
  }
  const { selected, profiles } = await entry.value
  return { selected: { ...selected }, profiles: Object.fromEntries(Object.entries(profiles).map(([id, item]) => [id, { ...item }])) }
}

async function loadProfiles(api) {
  const stored = await api.sys_Storage.getExtensionUserConfig(key)
  const selected = readSavedConfig(stored?.selected ?? stored)
  const profiles = {}
  for (const provider of Object.keys(providers)) {
    const saved = readSavedConfig(stored?.profiles?.[provider])
    if (saved.provider === provider) profiles[provider] = saved
  }
  if (Object.hasOwn(providers, selected.provider)) profiles[selected.provider] = selected
  return { selected, profiles }
}

export async function getModelConfig(api, refresh = false) {
  return (await getModelProfiles(api, refresh)).selected
}

export async function saveModelConfig(api, config) {
  const selected = normalize(config)
  const explicit = selected.provider !== 'off'
  if (explicit && !selected.model) throw new Error('请选择或填写模型 ID。')
  if (explicit && !isTextModel(selected.model)) throw new Error('请选择能生成文本的对话模型。')
  const { profiles } = await getModelProfiles(api, true)
  if (explicit) profiles[selected.provider] = selected
  const saved = await api.sys_Storage.setExtensionUserConfig(key, { selected, profiles })
  if (saved === false) throw new Error('嘉立创 EDA 未保存模型配置。')
  profileReads.delete(api)
  return selected
}

async function request(api, config, path, apiKey, payload) {
  const data = payload === undefined ? undefined : JSON.stringify(payload)
  const headers = data === undefined ? {} : { 'Content-Type': 'application/json' }
  if (usesAgent(config.provider)) headers[agentBridge.header] = '1'
  if (usesApiKey(config.provider)) {
    const credential = String(apiKey || '').trim()
    if (!credential || /[\r\n]/.test(credential)) throw new Error('请填写有效的 API Key。')
    if (config.provider === 'claude') {
      headers['x-api-key'] = credential
      headers['anthropic-version'] = '2023-06-01'
      if (new URL(config.base).hostname === 'api.anthropic.com') headers['anthropic-dangerous-direct-browser-access'] = 'true'
    } else {
      headers.Authorization = `Bearer ${credential}`
    }
  }
  let response
  try {
    response = await api.sys_ClientUrl.request(config.base + path,
      data === undefined ? 'GET' : 'POST', data, { headers })
  } catch (error) {
    if (/外部交互权限|external interaction permission/i.test(String(error?.message ?? error))) {
      throw new Error('外部交互权限未开启。请在扩展管理器允许 PCB信号仿真的外部交互。')
    }
    if (usesAgent(config.provider)) {
      throw Object.assign(new Error('无法连接本机 Agent 桥接。请在 AI 模型中保存并运行内置助手，确认外部交互权限已开启。'), { bridgeOffline: true })
    }
    throw new Error('连接 API 失败。请检查地址、扩展的外部交互权限及 API 的跨域设置。')
  }
  if (!response?.ok) {
    if (usesAgent(config.provider)) {
      if (response?.status === 404) throw Object.assign(new Error('请更新配套 Agent 桥接助手，再重新登录 Windows。'), { status: 404 })
      const body = await response?.json().catch(() => undefined)
      const fallback = '本机 Agent 桥接请求失败，请在 AI 设置中重新检测。'
      throw Object.assign(new Error(body?.error || fallback), { status: response?.status })
    }
    const notes = { 401: '请检查 API Key', 403: '请检查密钥或模型权限', 404: '请检查 API 基础地址或模型 ID', 429: '已达到限流或额度上限' }
    const hint = notes[response?.status]
    throw new Error(`API 请求失败${response?.status ? `（HTTP ${response.status}）` : ''}${hint ? `，${hint}` : ''}。`)
  }
  try {
    return await response.json()
  } catch {
    throw new Error('API 返回了无法读取的 JSON。')
  }
}

async function requestAgent(api, config, path, payload) {
  const send = () => request(api, config, path, undefined, payload)
  try { return await send() }
  catch (error) {
    if (payload !== undefined || !error.bridgeOffline || !(await startAgentBridge(api))) throw error
    return send()
  }
}

export async function getAgentStatus(api, agent, refresh = false) {
  const route = '/agent/status'
  const config = normalize({ provider: 'codex' })
  const query = [agent && 'agent=' + encodeURIComponent(agent), refresh && 'refresh=1'].filter(Boolean).join('&')
  let state
  try { state = await requestAgent(api, config, route + (query ? '?' + query : '')) }
  catch (error) {
    if (!query || error.status !== 404) throw error
    state = await requestAgent(api, config, route) // Legacy helper only supports the all-agent probe.
  }
  if (!Array.isArray(state.agents)) throw new Error('桥接未返回 Agent 列表，请更新配套助手。')
  return state.agents
}

export function testAgent(api, config) {
  const selected = normalize(config)
  if (!usesAgent(selected.provider)) throw new Error('请选择本机 Agent。')
  return requestAgent(api, selected, '/agent/test', { agent: selected.provider, model: selected.model })
}

export function describeAgent(state) {
  const versions = state?.version ? ' · ' + state.version : ''
  const billing = { account: '账号登录，实际额度由官方服务决定', 'api-key': 'API Key 配置',
    external: '第三方服务配置', 'account-route': 'DeepSeek 账号通道，登录状态待测试', unknown: '计费渠道未知' }
  switch (state?.state) {
    case 'missing': return '未找到官方 CLI'
    case 'desktop-only': return '发现桌面程序痕迹，未找到可调用的官方 CLI'
    case 'invalid-path': return '指定的 CLI 路径无效'
    case 'unavailable': return '找到程序，CLI 版本检测失败' + (state.detail ? ' · ' + state.detail : '')
    case 'available':
      return 'CLI 可调用' + versions + ' · ' + (state.auth === 'signed-out' ? '未登录或未配置' :
        state.auth === 'ready' ? billing[state.billing] : state.billing === 'account-route' ? billing[state.billing] : '登录和计费状态未知')
    default: return '尚未检测'
  }
}

export async function listModels(api, config, apiKey) {
  const selected = normalize(config)
  if (!usesApiKey(selected.provider)) return []
  const url = providers[selected.provider].models
  const models = []
  const cursors = new Set()
  let query = ''
  for (let i = 0; i < 10; i++) {
    const result = await request(api, selected, url + query, apiKey)
    const names = result.data?.filter(row => isTextModel(row.id, row.type)).map(row => row.id)
    if (!Array.isArray(names)) throw new Error('模型服务返回了未知的模型列表格式，可以手填模型 ID。')
    models.push(...names.filter(name => typeof name === 'string' && name.trim()))
    if (selected.provider !== 'claude' || !result.has_more || typeof result.last_id !== 'string' || cursors.has(result.last_id)) break
    cursors.add(result.last_id)
    query = '?after_id=' + encodeURIComponent(result.last_id)
  }
  return [...new Set(models)].sort()
}

async function askModel(api, config, system, input, apiKey, maxTokens, task) {
  const selected = normalize(config)
  if (selected.provider === 'off' || !selected.model) throw new Error('请先在「AI 模型」中配置联网模型。')
  if (!isTextModel(selected.model)) throw new Error('请选择能生成文本的对话模型。')
  const messages = [{ role: 'system', content: system }, { role: 'user', content: input }]
  const common = { model: selected.model, stream: false }
  const path = providers[selected.provider].chat
  let content, cached
  if (usesAgent(selected.provider)) {
    const data = await requestAgent(api, selected, path, { agent: selected.provider, model: selected.model, task, input })
    content = data.text
    cached = data.cached === true
  } else if (selected.provider === 'claude') {
    const data = await request(api, selected, path, apiKey, { ...common, system, messages: messages.slice(1), max_tokens: maxTokens })
    content = data.content?.filter(block => block.type === 'text').map(block => block.text).join('\n')
  } else if (selected.provider === 'responses') {
    const data = await request(api, selected, path, apiKey, { ...common, instructions: system, input, store: false, max_output_tokens: maxTokens })
    content = data.output_text || data.output?.flatMap(item => item.content || [])
      .filter(block => block.type === 'output_text').map(block => block.text).join('\n')
  } else {
    const limit = new URL(selected.base).hostname === 'api.openai.com' ?
      { max_completion_tokens: maxTokens, store: false } : { max_tokens: maxTokens }
    const data = await request(api, selected, path, apiKey, { ...common, messages, ...limit,
      ...(selected.provider === 'deepseek' && new URL(selected.base).hostname === 'api.deepseek.com' ? { thinking: { type: 'disabled' } } : {}) })
    content = data.choices?.[0]?.message?.content
  }
  if (typeof content !== 'string' || !content.trim()) throw new Error('所选模型没有返回有效文本。')
  const model = usesAgent(selected.provider) ?
    agentLabels[selected.provider] + ' · ' + (selected.model === agentBridge.autoModel ? '默认模型' : selected.model) : selected.model
  return { model, text: content.trim(), ...(cached ? { cached: true } : {}) }
}

export const loadInstructions='按手册选择正常活跃负载电流：MCU 全速运行、Flash 读取、WiFi 发射、单 ADC 转换。每个 id 从 modes 中选一个 mA 数值，优先典型值，没有时选给定上限。只输出 JSON 对象，键为 id，值为数字。不得合计。'
export function selectPiCurrent(api,config,options,key) {
  return askModel(api,config,loadInstructions,JSON.stringify({options}),key,500,'pi-current')
}

export async function explainResult(api, config, report, apiKey) {
  const { model, text } = await askModel(api, config, explanationInstructions, JSON.stringify(report), apiKey, 1500, 'explain')
  return { model, text: text.slice(0, 3000) }
}

export const boardDepthInstructions = '为 PCB 仿真分配计算深度。输入是匿名编号和量化风险。挑出最该深入计算的通道编号，优先检查无参考地、与快边沿相比线路长、相邻耦合强的网络。只输出 JSON {"ids":[整数编号]}，按优先级排列。最多主请求指定的 limit 个编号。不要给出是否能用的判断。'

export function validateBoardDepthInput(input) {
  return Number.isInteger(input?.limit) && input.limit >= 1 && input.limit <= 32 &&
    Array.isArray(input.families) && input.families.length <= 16 && input.families.every(name => /^[a-z0-9]+$/.test(name)) &&
    Array.isArray(input.rows) && input.rows.length <= 64 && input.rows.every(row =>
      Array.isArray(row) && row.length === 9 && row.every(value => Number.isInteger(value) && value >= 0))
}

export async function chooseBoardDepth(api, config, input, apiKey) {
  if (!validateBoardDepthInput(input)) throw new Error('整板计算请求格式有误。')
  const prompt = '每行依次是 [编号,协议代码(0=未识别，其余为 families 中从 1 起的索引),风险(0–100),长度(毫米),最快边沿(ps),参考面缺口(毫米),过孔数,走线分叉数,端点数]。\n'
  const { model, text } = await askModel(api, config, boardDepthInstructions,
    JSON.stringify({ ...input, schema: prompt }), apiKey, 800, 'board-depth')
  const { ids } = JSON.parse(text.replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, ''))
  if (!Array.isArray(ids) || !ids.length || ids.length > input.limit || !ids.every(id => Number.isInteger(id) &&
    input.rows.some(row => row[0] === id)) || new Set(ids).size !== ids.length) {
    throw new Error('AI 没有返回有效的计算深度。')
  }
  return { ids, model }
}

export function identifyWithModel(api, config, system, input, apiKey) {
  return askModel(api, config, system, input, apiKey, 6000, 'identify')
}

export async function extractPartEvidence(api, config, instructions, input, apiKey) {
  const { text } = await askModel(api, config, instructions, JSON.stringify(input), apiKey, 2000, 'part-model')
  try { return JSON.parse(text.replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, '')) }
  catch { throw new Error('所选 AI 没有返回可校验的器件证据。') }
}

export async function testApiModel(api, config, apiKey) {
  if (!usesApiKey(config.provider)) throw new Error('请选择 API 服务。')
  const { text } = await askModel(api, config, 'Reply exactly PCB_AGENT_OK.', 'PCB_AGENT_OK', apiKey, 128)
  if (text !== 'PCB_AGENT_OK') throw new Error('模型已响应，但测试文本未通过校验。')
}
