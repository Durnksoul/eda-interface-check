import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { createCodexBridge } from '../cli/codex-bridge.mjs'
import { lookupPartModel } from '../cli/part-model-lookup.mjs'
import { applicablePartReference, completePartModel, partReference, readPartModels } from '../src/part-model-library.mjs'
import { readCopperPath } from '../src/signal-route.mjs'
import { localizedLoads } from '../src/channel-discontinuities.mjs'
import { parseNetlist } from '../src/pcb-board.mjs'

const name = 'TPD1E05U06DPYR'
const { source, product } = partReference(name)
const evidence = { name, package: 'DPY', source }
const [part] = parseNetlist(JSON.stringify({ components: { D3: {
  props: { 'Manufacturer Part': name, Manufacturer: 'Texas Instruments', FootprintName: 'X1SON-2_DPY' },
  pinInfoMap: { A: { number: '1', net: 'P' }, B: { number: '2', net: 'GND' } },
} } }), ['P', 'GND'])

test('official model lookup requires the exact order code, package and an original PDF', async () => {
  const urls = []
  const request = (html, type = 'application/pdf') => async (url, { method } = {}) => {
    urls.push(url)
    if (url === product) return { ok: true, url, text: async () => html }
    assert.equal(method, 'HEAD')
    return { ok: true, url, headers: new Headers({ 'content-type': type }) }
  }
  assert.deepEqual(await lookupPartModel(name, request('<h1>' + name + '</h1><p>DPY</p>')), evidence)
  assert.deepEqual(urls, [product, source])
  assert.equal(await lookupPartModel(name, request('<h1>' + name + 'X</h1><p>DPY</p>')), null)
  assert.equal(await lookupPartModel(name, request('<h1>' + name + '</h1><p>DYA</p>')), null)
  assert.equal(await lookupPartModel(name, request('<h1>' + name + '</h1><p>DPY</p>', 'text/html')), null)
  assert.equal(await lookupPartModel('UNKNOWN', async () => assert.fail('Unknown catalog entry triggered a request')), null)
})

test('part lookup bridge needs neither a configured model nor a Codex login', async t => {
  const seen = []
  const server = createCodexBridge({}, async value => { seen.push(value); return evidence })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const url = 'http://127.0.0.1:' + server.address().port + '/v1/part-model'
  const post = (partNumber, extra) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...extra },
    body: JSON.stringify({ partNumber }) })
  assert.equal((await post(name)).status, 403)
  assert.equal((await post('http://local', { 'X-PCB-Codex': '1' })).status, 400)
  assert.deepEqual(await (await post(name, { 'X-PCB-Codex': '1' })).json(), evidence)
  assert.deepEqual(seen, [name])
})

test('missing diode remains a reported gap until validated and saved, then affects the same copper route offline', async () => {
  const settings = new Map()
  const api = { sys_Storage: {
    getExtensionUserConfig: async key => settings.get(key),
    setExtensionUserConfig: async (key, value) => { settings.set(key, value); return true },
  } }
  const pad = (parentId, x, y) => ({ parentId, num: '1', layerId: 1, center: { x, y } })
  const track = (a, b) => ({ layer: 1, width: 7, a, b })
  const side = { net: 'P', vias: [], lines: [track([0, 0], [100, 0]), track([70, 0], [70, 12])],
    pads: [pad('a', 0, 0), pad('b', 100, 0), pad('diode', 70, 12)] }
  const refs = { a: 'U1', b: 'J1', diode: 'D3' }
  const paths = models => readCopperPath(side, refs, new Map([['D3', part]]), undefined, models)
  assert.deepEqual(paths(await readPartModels(api, [part])).unmodeledPads, [{ ref: 'D3', pin: '1', net: 'P', reason: 'model' }])
  assert.match(applicablePartReference({ ...part, footprint: 'SOD-523' }, '1').reason, /封装/)
  assert.match(applicablePartReference(part, '2').reason, /引脚/)
  await assert.rejects(() => completePartModel(api, part, '1', async () => ({ ...evidence, package: 'DYA' })), /未通过核对/)
  assert.equal(settings.size, 0)
  await completePartModel(api, part, '1', async value => { assert.equal(value, name); return evidence })
  const route = paths(await readPartModels(api, [part]))
  assert.deepEqual(route.unmodeledPads, [])
  const mark = route.steps.flatMap(step => step.startMarks ?? []).find(item => item.ref === 'D3')
  const [load] = localizedLoads({ marks: [{ ...mark, at: 1.78, leg: 0 }] }, false, false)
  assert.equal(load.capacitancePf, 0.42)
  assert.equal(load.source, source)
  assert.match(load.assumptions, /0\.55 pF/)
  assert.ok((await readPartModels(api, [{ ...part, ref: 'D8' }])).has('D8'))
  assert.equal((await readPartModels(api, [{ ...part, footprint: 'SOD-523' }])).size, 0)
})
