import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createAgentRuntime } from '../cli/agent-runtime.mjs'
import { getAgentStatus, getModelConfig, saveModelConfig } from '../src/ai-models.mjs'

const find = async agent => ({ binary: agent, path: agent, prefix: [] })
const output = (stdout, code = 0, stderr = '') => ({ code, stdout, stderr })
const job = agent => ({ agent, model: 'auto', prompt: 'test prompt' })

test('each official CLI uses its own text-only invocation and credential route', async () => {
  const invoked = []
  const runtime = createAgentRuntime({ find, run: async (cli, args, options) => {
    if (args[0] === '--version') return output('CLI 2.1.195')
    if (args[0] === 'login') return output('Logged in using ChatGPT')
    if (args[0] === 'auth') return output('{"loggedIn":true,"authMethod":"api_key"}')
    invoked.push(cli.binary)
    assert.equal(options.input, 'test prompt')
    if (cli.binary === 'codex') {
      assert.equal(args.at(-1), '-')
      assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only')
      return output('{"type":"item.completed","item":{"type":"agent_message","text":"test answer"}}')
    }
    if (cli.binary === 'claudeCode') {
      assert.equal(args[args.indexOf('--tools') + 1], '')
      assert.ok(args.includes('--no-session-persistence'))
      return output('{"type":"result","is_error":false,"result":"test answer"}')
    }
    assert.equal(args[args.indexOf('--profile') + 1], 'headless')
    assert.equal(args[args.indexOf('--approval-policy') + 1], 'never')
    const patch = JSON.parse(await readFile(args[args.indexOf('--patch') + 1], 'utf8'))
    assert.deepEqual(patch.find(item => item.id === 'agent-default-model').config,
      { provider: 'deepseek-account', model: 'deepseek-flash' })
    assert.equal(patch.find(item => item.id === 'credentials').disabled, false)
    assert.equal(patch.find(item => item.id === 'tool-web').disabled, true)
    return output('test answer')
  } })
  assert.equal((await runtime.status('codex')).billing, 'account')
  assert.equal((await runtime.status('claudeCode')).billing, 'api-key')
  assert.equal((await runtime.status('dsh')).auth, 'unknown')
  assert.deepEqual(invoked, [])
  for (const agent of ['codex', 'claudeCode', 'dsh']) assert.equal(await runtime.infer(job(agent)), 'test answer')
  assert.deepEqual(invoked, ['codex', 'claudeCode', 'dsh'])
})

test('missing and signed-out agents stop before inference or any other route', async () => {
  const calls = []
  const runtime = createAgentRuntime({
    find: async agent => agent === 'dsh' ? { state: 'desktop-only' } : find(agent),
    run: async (cli, args) => {
      calls.push([cli.binary, args[0]])
      if (args[0] === '--version') return output('0.179.0')
      return output('', 1, 'Not logged in')
    },
  })
  assert.equal((await runtime.status('dsh')).state, 'desktop-only')
  await assert.rejects(runtime.infer(job('dsh')), { status: 503 })
  await assert.rejects(runtime.infer(job('codex')), { status: 401 })
  assert.deepEqual(calls, [['codex', '--version'], ['codex', 'login']])
})

test('explicit EDA permission denial is distinct from a stopped helper', async () => {
  const api = { sys_ClientUrl: { request: async () => { throw Error('需要启用外部交互权限') } } }
  await assert.rejects(getAgentStatus(api), /外部交互权限未开启/)
})


test('deduplicate concurrent CLI checks, refresh explicitly and invalidate after failed inference', async () => {
  let probes = 0
  const runtime = createAgentRuntime({ find, run: async (_, args) => {
    if (args[0] === '--version') { probes++; return output('dsh 1.0') }
    throw new Error('offline')
  } })
  await Promise.all([runtime.status('dsh'), runtime.status('dsh')])
  await runtime.status('dsh')
  assert.equal(probes, 1)
  await runtime.status('dsh', undefined, true)
  assert.equal(probes, 2)
  await assert.rejects(runtime.infer(job('dsh')), /offline/)
  await runtime.status('dsh')
  assert.equal(probes, 3)
})

test('profile reads are deduplicated, fresh after save and cannot be poisoned by callers', async () => {
  let reads = 0, stored = { provider: 'codex', model: 'auto' }
  const api = { sys_Storage: {
    getExtensionUserConfig: async () => { reads++; return stored },
    setExtensionUserConfig: async (_, next) => { stored = next; return true },
  } }
  const [one] = await Promise.all([getModelConfig(api), getModelConfig(api)])
  one.provider = 'off'
  assert.equal((await getModelConfig(api)).provider, 'codex')
  assert.equal(reads, 1)
  await saveModelConfig(api, { provider: 'dsh' })
  assert.equal((await getModelConfig(api)).provider, 'dsh')
  stored = { provider: 'off' }
  assert.equal((await getModelConfig(api, true)).provider, 'off')
})

test('embedded installer is only saved by explicit export, no commands or API calls', async () => {
  const { exportBridgeInstaller } = await import('../src/bridge-installer.mjs')
  const file = new Blob(['fixture'])
  const api = { sys_FileSystem: {
    getExtensionFile: async path => { assert.equal(path, 'bridge/PCB-Agent-Setup.exe'); return file },
    saveFile: async (blob, name) => { assert.equal(blob, file); assert.match(name, /Setup.*exe$/); return true }
  } }
  assert.match(await exportBridgeInstaller(api), /重新检测/)
  api.sys_FileSystem.saveFile = async () => false
  assert.match(await exportBridgeInstaller(api), /取消/)
  api.sys_FileSystem.getExtensionFile = async () => undefined
  await assert.rejects(exportBridgeInstaller(api), /未读到/)
})
