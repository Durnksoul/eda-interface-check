import { modelOptions } from './model-options.mjs'
import { agentLabels, defaultBase, describeAgent, getAgentStatus, getModelProfiles, listModels, providerLabels,
  saveModelConfig, testAgent, testApiModel, usesAgent } from './ai-models.mjs'

import { exportBridgeInstaller } from './bridge-installer.mjs'

const get = id => document.getElementById(id)
const apiChoices = ['deepseek', 'openai', 'responses', 'claude']
const marks = { dsh: 'DS', codex: 'GPT', claudeCode: 'CC', deepseek: 'DS', openai: 'GPT', responses: 'GPT', claude: 'CC' }
let config, profiles = {}, agents = new Map()
let selected = 'codex', agentMode = true, bridgeMessage = '', busy = false, statusPending = false
const status = text => { get('status').textContent = text }
const custom = '__custom__'
const modelId = () => get('models').value === custom ? get('model').value.trim() : get('models').value
const values = () => ({ provider: selected, model: modelId(), base: get('base').value.trim() })

let options
function updatePicker() {
  const manual = get('models').value === custom
  get('custom-field').hidden = !manual
  get('model').required = manual
  const id = options.recommended
  const label = id && options.entries.get(id)
  get('model-tip').textContent = label ?
    label + '。日常网络识别和整板排序优先，复杂补模可改选更强模型。实际用量取决于账号和输入。' :
    '未匹配到推荐模型，请按服务商的速度和用量说明选择。'
}
function populateModels(current, remote) {
  options = modelOptions(selected, current, remote)
  const choices = [...options.entries].map(([id, label]) => new Option(label, id))
  if (!agentMode) choices.unshift(new Option('请选择模型，或读取 API 列表', ''))
  get('models').replaceChildren(...choices, new Option('自定义模型 ID…', custom))
  get('models').value = options.selected
  updatePicker()
}
get('models').addEventListener('change', () => {
  updatePicker()
  if (get('models').value === custom) get('model').focus()
  status('选择后点击「保存并使用」生效。')
})

function show() {
  get('agent-mode').setAttribute('aria-pressed', agentMode)
  get('api-mode').setAttribute('aria-pressed', !agentMode)
  get('current-profile').textContent = config?.provider && config.provider !== 'off' ?
    '当前使用 ' + providerLabels[config.provider] + ' · ' + (config.model === 'auto' ? '默认模型' : config.model) :
    '当前使用本地规则'
  const choices = agentMode ? ['dsh', 'codex', 'claudeCode'] : apiChoices
  get('catalog').replaceChildren(...choices.map(provider => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'provider-card'
    button.dataset.active = String(provider === selected)
    button.setAttribute('aria-pressed', String(provider === selected))
    const mark = document.createElement('span'), title = document.createElement('strong'), note = document.createElement('span')
    mark.className = 'provider-mark'
    mark.textContent = marks[provider]
    title.textContent = providerLabels[provider]
    note.className = 'card-note'
    note.textContent = [agentMode ? describeAgent(agents.get(provider)) : new URL(defaultBase(provider)).host,
      config?.provider === provider ? '当前使用' : ''].filter(Boolean).join(' · ')
    button.append(mark, title, note)
    button.disabled = busy || statusPending
    button.addEventListener('click', () => {
      select(provider)
      if (agentMode) void refreshAgents()
    })
    return button
  }))
  const info = agents.get(selected)
  get('bridge-state').textContent = agentMode ? bridgeMessage : ''
  get('detail-title').textContent = providerLabels[selected]
  get('connection-status').textContent = agentMode ? describeAgent(info) : 'API Key 仅用于当次请求。'
  get('cli-path').hidden = !agentMode || !info?.path
  get('cli-path').textContent = info?.path ?? ''
  for (const id of ['base-field', 'api-key-field', 'list']) get(id).hidden = agentMode
  get('install-guide').hidden = !agentMode
  get('install-bridge').disabled = busy
  get('refresh').hidden = !agentMode
  get('test').disabled = busy || (agentMode && (!info?.cli || info.auth === 'signed-out'))
  get('refresh').disabled = busy || statusPending
  for (const id of ['agent-mode', 'api-mode', 'save', 'local-only', 'base', 'models', 'model', 'api-key', 'list']) get(id).disabled = busy
}

get('base').addEventListener('input', () => {
  get('api-key').value = ''
  populateModels(modelId(), get('base').value.trim() === defaultBase(selected) ? undefined : [])
})

function select(provider, clearStatus = true) {
  selected = provider
  agentMode = usesAgent(provider)
  get('base').value = profiles[provider]?.base ?? defaultBase(provider)
  get('model').value = ''
  get('api-key').value = ''
  const external = !agentMode && get('base').value !== defaultBase(provider)
  populateModels(profiles[provider]?.model, external ? [] : undefined)
  if (clearStatus) status('')
  show()
}

async function refreshAgents(force = false) {
  if (statusPending) return
  statusPending = true
  bridgeMessage = force ? '正在重新检测三种官方 CLI…' : '正在检测当前 Agent…'
  show()
  try {
    const states = await getAgentStatus(eda, force ? undefined : selected, force)
    for (const info of states) agents.set(info.agent, info)
    bridgeMessage = '本机桥接已连接。登录和凭据由各 Agent 的官方工具管理。'
  } catch (error) {
    agents.clear()
    bridgeMessage = error.message
  } finally {
    statusPending = false
    show()
  }
}

async function action(work) {
  busy = true
  status('')
  show()
  try { await work() }
  catch (error) { status(error.message) }
  finally { busy = false; show() }
}

get('install-bridge').addEventListener('click', () => action(async () => {
  status(await exportBridgeInstaller(eda))
}))
get('agent-mode').addEventListener('click', () => {
  if (agentMode) return
  select(usesAgent(config?.provider) ? config.provider : 'codex')
  void refreshAgents()
})
get('api-mode').addEventListener('click', () => {
  if (!agentMode) return
  select(apiChoices.includes(config?.provider) ? config.provider : 'deepseek')
})
get('refresh').addEventListener('click', () => refreshAgents(true))
get('local-only').addEventListener('click', () => action(async () => {
  config = await saveModelConfig(eda, { provider: 'off' })
  status('后续操作将使用本地规则。')
}))
get('model-form').addEventListener('submit', event => {
  event.preventDefault()
  void action(async () => {
    if (!modelId()) throw new Error('请先选择或填写模型。')
    config = await saveModelConfig(eda, values())
    profiles[config.provider] = config
    if (get('models').value === custom) get('model').value = config.model
    status('模型配置已保存。')
  })
})
get('list').addEventListener('click', () => action(async () => {
  const names = await listModels(eda, values(), get('api-key').value)
  populateModels(modelId(), names)
  status(names.length ? '已读取 ' + names.length + ' 个模型。' : '未返回文本模型，可以手填模型 ID。')
  get('models').focus()
}))
get('test').addEventListener('click', () => action(async () => {
  if (!modelId()) throw new Error('请先选择或填写模型。')
  status('正在发送一条短测试消息…')
  if (agentMode) await testAgent(eda, values())
  else await testApiModel(eda, values(), get('api-key').value)
  status('测试通过，模型已返回预期文本。')
}))

async function init() {
  try {
    const saved = await getModelProfiles(eda)
    config = saved.selected
    profiles = saved.profiles
    select(config.provider === 'off' ? 'codex' : config.provider)
    if (agentMode) void refreshAgents()
  } catch (error) {
    select('codex')
    status(error.message)
  }
}

void init()
