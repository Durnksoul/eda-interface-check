const gptApi = [['gpt-5.4-mini', 'GPT-5.4 mini'], ['gpt-5.4', 'GPT-5.4']]
const presets = {
  codex: [['gpt-6-luna', 'GPT-6-Luna'], ['gpt-6.2-sol', 'GPT-6.2-Sol · 综合复核'],
    ['gpt-6.3-astra', 'GPT-6.3-Astra · 复杂分析'], ['gpt-6.1-terra', 'GPT-6.1 Terra'],
    ['gpt-6.2-astra'], ['gpt-6.1-sol'], ['gpt-6-astra'], ['gpt-6-sol'], ['gpt-5.6-luna']],
  dsh: [['deepseek-flash', 'DeepSeek Flash']],
  claudeCode: [['haiku', 'Haiku'], ['sonnet', 'Sonnet'], ['opus', 'Opus']],
  deepseek: [['deepseek-flash', 'DeepSeek Flash'], ['deepseek-v4-pro', 'DeepSeek V4 Pro']],
  openai: gptApi, responses: gptApi,
  claude: [['claude-haiku-4-5-20251001', 'Claude Haiku 4.5'], ['claude-sonnet-4-6', 'Claude Sonnet 4.6']],
}

// Presets are suggestions, not a claim that a specific subscription grants access.
export function modelOptions(provider, current, remote) {
  const agent = ['codex', 'dsh', 'claudeCode'].includes(provider)
  const catalog = presets[provider]
  const labels = new Map(catalog)
  const entries = new Map()
  if (agent) entries.set('auto', 'auto · 跟随 Agent 默认设置')
  const ids = remote ?? [...labels.keys()]
  const recommended = ids.includes(catalog[0][0]) ? catalog[0][0] : null
  if (recommended) entries.set(recommended, '推荐 · ' + labels.get(recommended) + '（快速省量）')
  for (const id of ids) if (!entries.has(id)) entries.set(id, labels.get(id) || id)
  if (current && !entries.has(current)) entries.set(current, current + (remote ? ' · 未在列表中' : ' · 已填写'))
  const selected = current || (agent ? 'auto' : '')
  return { entries, recommended, selected }
}
