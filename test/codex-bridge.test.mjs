import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { createAgentBridge, readCodexAnswer } from '../cli/codex-bridge.mjs'
import { getAgentStatus, chooseBoardDepth, explainResult, getModelProfiles, testAgent } from '../src/ai-models.mjs'
import { expandCodexRecognition, prepareCodexRecognition } from '../cli/codex-recognition.mjs'

test('Agent bridge isolates provider routing and detects official CLI state without inference', async t => {
  const calls = []
  const server = createAgentBridge({
    status: async agent => ({ agent, cli: agent !== 'dsh', auth: 'unknown' }),
    infer: async job => {
      calls.push(job)
      if (job.task === 'test') return 'PCB_AGENT_OK'
      if (job.task === 'explain') return 'PCB result'
      if (job.task === 'board-depth') return '{"ids":[1]}'
      return '{"signals":[["usb2",1,2,"data"]]}'
    },
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const base = 'http://127.0.0.1:' + server.address().port
  const headers = { 'X-PCB-Codex': '1', 'Content-Type': 'application/json' }
  const post = (path, body) => fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) })
  assert.equal((await fetch(base + '/v1/agent/status')).status, 403)
  assert.equal((await fetch(base + '/v1/agent/status', { headers: { ...headers, Origin: 'https://unrelated.example' } })).status, 403)
  const preflight = await fetch(base + '/v1/agent/pcb', { method: 'OPTIONS', headers: { Origin: 'https://pro.lceda.cn' } })
  assert.equal(preflight.status, 204)
  const api = { sys_ClientUrl: { request: (url, method, body, options) =>
    fetch(base + new URL(url).pathname, { method, body, headers: options.headers }) } }
  assert.equal((await getAgentStatus(api)).length, 3)
  assert.equal(calls.length, 0)
  assert.equal((await post('/v1/login', {})).status, 404)
  assert.equal((await post('/v1/chatgpt/login', {})).status, 404)
  assert.equal((await post('/v1/agent/pcb', { agent: 'chatgpt' })).status, 400)
  const input = JSON.stringify({ nets: [], components: [], namingHints: [] })
  const job = { task: 'identify', model: 'auto', input }
  for (const agent of ['codex', 'claudeCode', 'dsh']) {
    assert.equal((await testAgent(api, { provider: agent })).text, 'PCB_AGENT_OK')
    assert.match((await (await post('/v1/agent/pcb', { ...job, agent })).json()).text, /usb2/)
    assert.equal((await (await post('/v1/agent/pcb', { ...job, agent })).json()).cached, true)
    assert.equal((await explainResult(api, { provider: agent }, {})).text, 'PCB result')
    assert.deepEqual((await chooseBoardDepth(api, { provider: agent },
      { limit: 1, families: [], rows: [[1, 0, 0, 1, 0, 0, 0, 0, 2]] })).ids, [1])
  }
  assert.deepEqual(calls.filter(item => item.task === 'identify').map(item => item.agent), ['codex', 'claudeCode', 'dsh'])
  assert.ok(calls.filter(item => item.task === 'test').every(item => item.prompt.endsWith('\n{}')))
})

test('a previous ChatGPT selection becomes local rules and keeps separately saved API profiles', async () => {
  const selected = { provider: 'chatgpt', model: 'deprecated' }
  const openai = { provider: 'openai', model: 'test', base: 'https://api.openai.com/v1' }
  const api = { sys_Storage: { getExtensionUserConfig: async () => ({ selected, profiles: { openai, chatgpt: selected } }) } }
  const saved = await getModelProfiles(api)
  assert.equal(saved.selected.provider, 'off')
  assert.deepEqual(saved.profiles, { openai })
})

test('Codex event parsing accepts agent messages and maps failures without exposing raw output', () => {
  const delta = JSON.stringify({ type: 'item.completed', item: { type: 'reasoning', text: 'not an answer' } })
  const final = JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '{"signals":[]}' } })
  assert.equal(readCodexAnswer({ code: 0, stdout: delta + '\n' + final, stderr: '' }), '{"signals":[]}')
  assert.throws(() => readCodexAnswer({ code: 2, stdout: '', stderr: 'raw error 401 sensitive detail' }), {
    status: 401, message: '所选 Agent 的登录或凭据不可用，请在其官方工具中检查。',
  })
})

test('compact Codex replies expand approved hints and preserve newly found pairs', () => {
  const raw = { nets: [[1, 'USB2_HOST1_DP', []], [2, 'USB2_HOST1_DM', []], [3, 'PHY_MCLK', []],
    [4, 'BOARD_P', []], [5, 'BOARD_N', []]], components: [['J1', 'USB-A USB-A']], namingHints: [['usb2', 1, 2], ['rgmii', 3]] }
  const { review, input } = prepareCodexRecognition(raw)
  assert.deepEqual(review[1], [2, 'rgmii', 3, null, 'reference'])
  assert.deepEqual(JSON.parse(input).components, [['J1', 'USB-A']])
  assert.deepEqual(JSON.parse(input).nets, raw.nets)
  const oldRows = [['usb2', 1, 2, 'data'], ['dphy', 4, 5, 'data']]
  const compact = '{"accept":[1,1],"extra":[["dphy",4,5,"data"]]}'
  assert.deepEqual(JSON.parse(expandCodexRecognition(compact, review)).signals, oldRows)
  assert.deepEqual(JSON.parse(expandCodexRecognition(JSON.stringify({ signals: oldRows }), review)).signals, oldRows)
  assert.throws(() => expandCodexRecognition('{"accept":[3],"extra":[]}', review), /无效的候选号/)
})

test('selected agent status and forced refresh are routed without inference', async t => {
  const calls = []
  const server = createAgentBridge({ status: async (agent, path, force) => {
    calls.push([agent, path, force]); return { agent }
  } }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const api = { sys_ClientUrl: { request: (url, method, body, opts) =>
    fetch(url.replace(':33784', ':' + server.address().port), { method, headers: opts.headers }) } }
  await getAgentStatus(api, 'codex')
  await getAgentStatus(api, 'dsh', true)
  assert.deepEqual(calls, [['codex', undefined, false], ['dsh', undefined, true]])
})
