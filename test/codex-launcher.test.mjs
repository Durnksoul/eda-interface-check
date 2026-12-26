import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import test from 'node:test'
import { createLauncher } from '../cli/codex-launcher.mjs'
import { getAgentStatus } from '../src/ai-models.mjs'

test('launcher starts one fixed worker on demand and reuses it', async t => {
  let alive = false, starts = 0
  const server = createLauncher({
    checkWorker: async () => alive ? 'ready' : 'absent',
    startWorker: () => {
      starts++
      return Object.assign(new EventEmitter(), { unref() {} })
    },
    pauseBetween: async () => {
      await new Promise(resolve => setTimeout(resolve, 6))
      alive = true
    },
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const url = 'http://127.0.0.1:' + server.address().port + '/v1/start'
  const post = (options = {}) => fetch(url, { method: 'POST', headers: { 'X-PCB-Codex': '1' }, ...options })
  assert.equal(starts, 0)
  assert.equal((await post({ headers: { 'X-PCB-Codex': '1', Origin: 'https://unrelated.example' } })).status, 403)
  assert.equal((await post({ body: JSON.stringify({ executable: 'untrusted' }) })).status, 400)
  assert.equal(starts, 0)
  const results = await Promise.all([post(), post(), post()])
  assert.deepEqual(await Promise.all(results.map(result => result.json())), Array.from({ length: 3 }, () => ({ ready: true })))
  assert.equal(starts, 1)
  assert.deepEqual(await (await post()).json(), { ready: true })
  assert.equal(starts, 1)
})

test('a disconnected status wakes the launcher and retries the bridge', async () => {
  let awake = false
  const calls = []
  const api = { sys_ClientUrl: { request: async (url, method, payload) => {
    const { port, pathname } = new URL(url)
    calls.push([port, pathname, method, payload])
    if (port === '33785') {
      awake = true
      return { ok: true, json: async () => ({ ready: true }) }
    }
    if (!awake) throw new Error('Connection refused')
    return { ok: true, json: async () => ({ agents: [{ agent: 'codex', auth: 'ready' }] }) }
  } } }
  assert.deepEqual(await getAgentStatus(api), [{ agent: 'codex', auth: 'ready' }])
  assert.deepEqual(calls, [
    ['33784', '/v1/agent/status', 'GET', undefined],
    ['33785', '/v1/start', 'POST', undefined],
    ['33784', '/v1/agent/status', 'GET', undefined],
  ])
})
