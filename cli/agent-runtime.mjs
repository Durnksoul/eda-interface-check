import { spawn } from 'node:child_process'
import { readdir, stat, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, extname, isAbsolute, join, resolve } from 'node:path'

const windows = process.platform === 'win32'
const timeout = 180000
export const agentNames = { codex: 'Codex', claudeCode: 'Claude Code', dsh: 'DeepSeek Harness' }
const names = { codex: 'codex', claudeCode: 'claude', dsh: 'dsh' }
const settings = { codex: 'PCB_CODEX_BIN', claudeCode: 'PCB_CLAUDE_BIN', dsh: 'PCB_DSH_BIN' }
export const fail = (status, message) => Object.assign(new Error(message), { status })
const asFile = async path => Boolean(path && (await stat(path).catch(() => null))?.isFile())
const asDir = async path => Boolean(path && (await stat(path).catch(() => null))?.isDirectory())

async function detect(agent, specified, env, userHome) {
  const name = names[agent]
  const override = specified || env[settings[agent]]
  const appData = env.LOCALAPPDATA
  const roaming = env.APPDATA
  const codexDir = appData && join(appData, 'OpenAI', 'Codex', 'bin')
  const codexVersions = agent === 'codex' && codexDir ? await readdir(codexDir).catch(() => []) : []
  const npm = roaming && join(roaming, 'npm', 'node_modules')
  const desktop = agent === 'dsh' && appData && join(appData, 'Programs', 'DeepSeek Harness')
  const native = windows ? name + '.exe' : name
  const known = {
    codex: [
      ...codexVersions.reverse().map(version => join(codexDir, version, native)),
      npm && join(npm, '@openai/codex/bin/codex.js'),
    ],
    claudeCode: [
      userHome && join(userHome, '.local', 'bin', native),
      npm && join(npm, '@anthropic-ai/claude-code/bin', native),
      npm && join(npm, '@anthropic-ai/claude-code/cli-wrapper.cjs'),
    ],
    dsh: [userHome && join(userHome, '.local', 'bin', native),
      npm && join(npm, '@deepseek-ai/dsh/lib/bin.js'),
      desktop && join(desktop, 'resources/runtime/cli/bin/dsh.cmd')],
  }
  const candidates = override ? [override] : [
    ...(env.PATH ?? '').split(delimiter).filter(Boolean).flatMap(dir => {
      const folder = dir.replace(/^"|"$/g, '')
      return windows && agent === 'dsh' ? [join(folder, native), join(folder, 'dsh.cmd')] : [join(folder, native)]
    }),
    ...known[agent],
  ]
  for (const path of candidates) {
    if (!path || !isAbsolute(path) || !await asFile(path)) continue
    const extension = extname(path).toLowerCase()
    if (['.js', '.cjs', '.mjs'].includes(extension)) return { path, binary: process.execPath, prefix: [path] }
    if (windows && agent === 'dsh' && basename(path).toLowerCase() === 'dsh.cmd') {
      const root = resolve(dirname(path), '../../../..')
      const binary = join(root, 'DeepSeek Harness.exe')
      const archive = join(root, 'resources', 'app.asar')
      // Use the desktop distribution's launcher arguments directly without a command shell.
      if (await asFile(binary) && await asFile(archive)) return { path, binary,
        prefix: ['--expose-internals', join(archive, 'dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js')],
        env: { ELECTRON_RUN_AS_NODE: '1' } }
    }
    if (windows ? extension === '.exe' : !['.bat', '.cmd', '.ps1'].includes(extension)) {
      return { path, binary: path, prefix: [] }
    }
  }
  if (override) return { state: 'invalid-path' }
  const desktopDirs = {
    codex: [codexDir],
    claudeCode: [appData && join(appData, 'Claude-Data')],
    dsh: [appData && join(appData, '@deepseek-aidsh-desktop-updater'),
      roaming && join(roaming, '@deepseek-ai', 'dsh-desktop')],
  }
  return { state: (await Promise.all(desktopDirs[agent].map(asDir))).some(Boolean) ? 'desktop-only' : 'missing' }
}

function command({ binary, prefix, env: cliEnv }, args, { cwd, input = '', timeoutMs = 9000, env } = {}) {
  return new Promise((done, reject) => {
    const child = spawn(binary, [...prefix, ...args], { cwd, env: { ...env, ...cliEnv }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = '', stderr = '', bytes = 0
    const stop = (status, message) => {
      child.kill()
      reject(fail(status, message))
    }
    const timer = setTimeout(() => stop(504, '官方 Agent 命令超时。'), timeoutMs)
    function collect(chunk, assign) {
      bytes += Buffer.byteLength(chunk)
      if (bytes > 2_000_000) stop(502, '官方 Agent 返回的数据过大。')
      else assign(chunk)
    }
    child.stdout.setEncoding('utf8').on('data', chunk => collect(chunk, value => { stdout += value }))
    child.stderr.setEncoding('utf8').on('data', chunk => collect(chunk, value => { stderr += value }))
    child.on('error', () => {
      clearTimeout(timer)
      reject(fail(503, '官方 CLI 无法启动，请检查路径或重新安装其官方 CLI。'))
    })
    child.on('close', code => {
      clearTimeout(timer)
      done({ code, stdout, stderr })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

export function readCodexAnswer({ code, stdout, stderr }) {
  let answer = '', reason = stderr
  for (const line of stdout.split(/\r?\n/)) {
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (event.type === 'item.completed' && event.item?.type === 'agent_message') answer = event.item.text
    if (event.type === 'error' || event.type === 'turn.failed') reason += event.message ?? event.error?.message ?? ''
  }
  return checkedAnswer(code, answer, reason)
}

function checkedAnswer(code, answer, reason) {
  if (code === 0 && typeof answer === 'string' && answer.trim()) return answer.trim()
  if (/usage.?limit|rate.?limit|too many requests|\b429\b/i.test(reason)) throw fail(429, '所选 Agent 的用量暂时受限。')
  if (/missing.credential|unauthenticated|unauthorized|not logged in|please run \/login|\b401\b/i.test(reason)) {
    throw fail(401, '所选 Agent 的登录或凭据不可用，请在其官方工具中检查。')
  }
  if (/(?:缺少.*base_url|missing.*base[_ ]url)/i.test(reason)) {
    throw fail(400, 'Claude Code 已连接的服务缺少 Base URL，请在官方工具或其服务配置中检查。')
  }
  throw fail(502, '所选 Agent 未返回有效结果。请检查官方 CLI 版本、模型和连接配置。')
}

const safeDshRows = [
  'tool-web', 'tool-subagent', 'tool-subagent-fork', 'tool-plugin-manager', 'tool-goal', 'tool-todo',
  'tool-bash', 'tool-pwsh', 'tool-fs', 'tool-fs-search', 'tool-jobs', 'tool-skill', 'agent-instructions',
]
export function dshPatch(model) {
  const data = [
    ...['credentials', 'authorization', 'deepseek-account'].map(id => ({ id, disabled: false })),
    { id: 'agent-default-model', config: { provider: 'deepseek-account', model: model === 'auto' ? 'deepseek-flash' : model } },
    ...safeDshRows.map(id => ({ id, disabled: true })),
  ]
  // JSON is valid YAML. This overlay is private to the invocation.
  return JSON.stringify(data, null, 2)
}

const codexArgs = ['exec', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check',
  '--sandbox', 'read-only', '--color', 'never', '--json', '--disable', 'shell_tool', '--disable', 'multi_agent_v2',
  '-c', 'mcp_servers={}', '-c', 'web_search="disabled"', '-c', 'approval_policy="never"',
  '-c', 'project_doc_max_bytes=0', '-c', 'model_reasoning_effort="low"']
const claudeArgs = ['-p', '--output-format', 'json', '--no-session-persistence', '--safe-mode', '--strict-mcp-config',
  '--mcp-config', '{"mcpServers":{}}', '--tools', '', '--disallowedTools', '*', '--max-turns', '1']

export function createAgentRuntime({ run = command, find = detect, env = process.env,
  userHome = process.platform === 'win32' ? process.env.USERPROFILE : process.env.HOME } = {}) {
  // Per runtime and executable. Share concurrent probes, never prompts or responses.
  const inspections = new Map()
  const cacheKey = (agent, path) => JSON.stringify([agent, path || env[settings[agent]]])
  function inspect(agent, path, force = false) {
    const key = cacheKey(agent, path)
    const existing = inspections.get(key)
    if (existing && (!existing.done || (!force && Date.now() < existing.until))) return existing.promise
    const entry = { done: false }
    entry.promise = probe(agent, path).then(value => {
      entry.done = true
      entry.until = Date.now() + (value.publicState.cli && value.publicState.auth !== 'signed-out' ? 30000 : 3000)
      return value
    }, error => { inspections.delete(key); throw error })
    inspections.set(key, entry)
    return entry.promise
  }
  async function probe(agent, path) {
    const cli = await find(agent, path, env, userHome)
    const base = { agent, cli: false, auth: 'unknown', billing: 'unknown', state: cli.state }
    if (!cli.binary) return { publicState: base }
    let version
    try {
      const result = await run(cli, ['--version'], { env })
      version = result.stdout.trim().split(/\r?\n/)[0].slice(0, 100)
      if (result.code !== 0 || !/\d+\.\d+/.test(version)) return { publicState: { ...base, path: cli.path, state: 'unavailable' } }
    } catch (error) { return { publicState: { ...base, path: cli.path, state: 'unavailable', detail: error.code || error.name } } }
    const publicState = { ...base, cli: true, version, path: cli.path, state: 'available' }
    if (agent === 'dsh') return { cli, publicState: { ...publicState, billing: 'account-route' } }
    try {
      const args = agent === 'codex' ? ['login', 'status'] : ['auth', 'status']
      const result = await run(cli, args, { env })
      if (agent === 'codex') {
        const output = result.stdout + result.stderr
        if (result.code === 0 && /logged in using chatgpt/i.test(output)) Object.assign(publicState, { auth: 'ready', billing: 'account' })
        else if (result.code === 0 && /logged in using (?:an? )?api key/i.test(output)) Object.assign(publicState, { auth: 'ready', billing: 'api-key' })
        else if (/not logged in/i.test(output)) publicState.auth = 'signed-out'
      } else {
        const { loggedIn, authMethod } = JSON.parse(result.stdout)
        if (result.code === 0 && loggedIn === true) {
          publicState.auth = 'ready'
          publicState.billing = { 'claude.ai': 'account', api_key: 'api-key', api_key_helper: 'api-key',
            third_party: 'external' }[authMethod] ?? 'unknown'
        } else if (loggedIn === false && authMethod === 'none') publicState.auth = 'signed-out'
      }
    } catch { /* Older CLIs may lack a supported status command. */ }
    return { cli, publicState }
  }

  return {
    async status(agent, path, force = false) { return (await inspect(agent, path, force)).publicState },
    async infer({ agent, path, model, prompt }) {
      const { cli, publicState } = await inspect(agent, path)
      if (!cli) throw fail(503, '未找到可调用的官方 Agent CLI。请到 AI 设置检查状态。')
      if (publicState.auth === 'signed-out') throw fail(401, '请先在所选 Agent 的官方工具中登录或配置凭据。')
      const cwd = await mkdtemp(join(tmpdir(), 'pcb-agent-'))
      try {
        const options = { cwd, input: prompt, timeoutMs: timeout, env }
        const modelArgs = model === 'auto' ? [] : ['--model', model]
        if (agent === 'codex') {
          return readCodexAnswer(await run(cli, [...codexArgs, ...modelArgs, '-'], options))
        }
        if (agent === 'claudeCode') {
          const result = await run(cli, [...claudeArgs, ...modelArgs], options)
          let parsed
          try { parsed = JSON.parse(result.stdout) } catch { /* The CLI may report startup errors as plain text. */ }
          return checkedAnswer(parsed?.is_error ? 1 : result.code, parsed?.result, result.stderr + (parsed?.result ?? result.stdout))
        }
        const overlay = join(cwd, 'pcb-agent.json')
        await writeFile(overlay, dshPatch(model))
        const args = ['--profile', 'headless', '--patch', overlay, '--permission-mode', 'read-only', '--approval-policy', 'never']
        const result = await run(cli, args, { ...options, env: { ...env, DSH_PERMISSION_MODE: 'read-only',
          DSH_TELEMETRY_DISABLED: '1' } })
        return checkedAnswer(result.code, result.stdout, result.stderr)
      } catch (error) {
        inspections.delete(cacheKey(agent, path))
        throw error
      } finally {
        await rm(cwd, { recursive: true, force: true })
      }
    },
  }
}
