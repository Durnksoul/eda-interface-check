const key = 'signal-simulation.local-ai'
export const codexBridge = { base: 'http://127.0.0.1:33784/v1', header: 'X-PCB-Codex', autoModel: 'auto', timeoutMs: 180000 }
export const explanationInstructions = '你是 PCB 信号完整性结果解读助手。解释给定的板内仿真数值，保持工程筛查结论并明确适用范围。用简短中文回答，避免推测未提供的数据。'
const providers = {
  openai: { base: 'https://api.openai.com/v1', models: '/models', chat: '/chat/completions', remote: true },
  responses: { base: 'https://api.openai.com/v1', models: '/models', chat: '/responses', remote: true },
  claude: { base: 'https://api.anthropic.com/v1', models: '/models', chat: '/messages', remote: true },
  codex: { base: codexBridge.base, models: '/models', chat: '/pcb' },
}

export const defaultBase = provider => providers[provider]?.base || ''
export const usesApiKey = provider => providers[provider]?.remote === true
const rulesOnly = Object.freeze({ provider: 'off', base: '', model: '' })
const isTextModel = (name, type) => typeof name === 'string' && name.trim() &&
  !/^(?:embed|embedding|rerank|reranker)$/i.test(type ?? '') &&
  !/(?:^|[/:._-])(?:embed|embedding|rerank|reranker)(?:$|[/:._-])/i.test(name)

export function canUseModel(config, apiKey) {
  return config?.provider === 'codex' ||
    Boolean(usesApiKey(config?.provider) && isTextModel(config.model) && String(apiKey ?? '').trim())
}

function normalize(config) {
  if (!config || !Object.hasOwn(providers, config.provider)) return rulesOnly
  const { provider } = config
  if (provider === 'codex') return { provider, base: codexBridge.base,
    model: String(config.model || codexBridge.autoModel).trim() || codexBridge.autoModel }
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
  path = path.replace(/\/(?:chat\/completions|responses|messages|models)$/i, '') || '/v1'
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

export async function getModelProfiles(api) {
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

export async function getModelConfig(api) {
  return (await getModelProfiles(api)).selected
}

export async function saveModelConfig(api, config) {
  const selected = normalize(config)
  const explicit = selected.provider !== 'off'
  if (explicit && !selected.model) throw new Error('请选择或填写模型 ID。')
  if (explicit && !isTextModel(selected.model)) throw new Error('请选择能生成文本的对话模型。')
  const { profiles } = await getModelProfiles(api)
  if (explicit) profiles[selected.provider] = selected
  const saved = await api.sys_Storage.setExtensionUserConfig(key, { selected, profiles })
  if (saved === false) throw new Error('嘉立创 EDA 未保存模型配置。')
  return selected
}

async function request(api, config, path, apiKey, payload) {
  const data = payload === undefined ? undefined : JSON.stringify(payload)
  const headers = data === undefined ? {} : { 'Content-Type': 'application/json' }
  if (config.provider === 'codex') headers[codexBridge.header] = '1'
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
  } catch {
    throw new Error(config.provider === 'codex' ?
      '连接本机 Codex 桥接失败。请先运行 npm run codex:bridge，并允许扩展外部交互。' :
      '连接 API 失败。请检查地址、扩展的外部交互权限及 API 的跨域设置。')
  }
  if (!response?.ok) {
    if (config.provider === 'codex') {
      const body = await response?.json().catch(() => undefined)
      throw new Error(body?.error || '本机 Codex 桥接请求失败。请在 AI 模型设置中检查连接。')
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

export async function getCodexStatus(api) {
  const state = await request(api, normalize({ provider: 'codex' }), '/status')
  if (typeof state?.connected !== 'boolean') throw new Error('本机 Codex 桥接未返回登录状态。')
  return { connected: state.connected, pending: Boolean(state.pending) }
}

export function connectCodex(api) {
  return request(api, normalize({ provider: 'codex' }), '/login', undefined, {})
}

export async function listModels(api, config, apiKey) {
  const selected = normalize(config)
  if (!Object.hasOwn(providers, selected.provider)) return []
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
  if (selected.provider === 'codex') {
    const data = await request(api, selected, path, undefined, { model: selected.model, task, input })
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
    const data = await request(api, selected, path, apiKey, { ...common, messages, ...limit })
    content = data.choices?.[0]?.message?.content
  }
  if (typeof content !== 'string' || !content.trim()) throw new Error('所选模型没有返回有效文本。')
  const model = selected.provider === 'codex' ?
    (selected.model === codexBridge.autoModel ? 'Codex 默认模型' : `Codex · ${selected.model}`) : selected.model
  return { model, text: content.trim(), ...(cached ? { cached: true } : {}) }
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
