import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { fetchPartEvidence } from '../cli/part-model-source.mjs'
import { createCodexBridge } from '../cli/codex-bridge.mjs'
import { renderModelSite } from '../scripts/build-model-site.mjs'
import { builtinPartModels, reviewedPartModels, expandedPartModels } from '../src/part-model-catalog.mjs'
import { partEvidenceInstructions, readKemetCapacitor, seriesRequest, verifySeries, verifyExtractedModel } from '../src/part-model-evidence.mjs'
import { extractPartEvidence } from '../src/ai-models.mjs'
import { catalogDocument, matchPartModel, parseModelCatalog } from '../src/part-model-schema.mjs'
import { readPartModels, withPartModelOverride } from '../src/part-model-library.mjs'
import { localizedLoads } from '../src/channel-discontinuities.mjs'
import { readCopperPath } from '../src/signal-route.mjs'
import { checkSubmission, modelCatalogUrl, modelOptions, readLibrary, recordSubmissionDraft, refreshModelCatalog, saveLocalModels,
  submissionDraft, submissionsForPanel } from '../src/part-model-store.mjs'

const mpn = 'TPD1E04U04DPYR'
const source = 'https://www.ti.com/lit/ds/symlink/tpd1e04u04.pdf'
const part = { ref: 'D23', manufacturer: 'Texas Instruments', manufacturerPart: mpn,
  footprint: 'X1SON-2_DPY', pinCount: 2, pins: [{ number: '1', net: 'DP' }, { number: '2', net: 'GND' }] }
const evidence = { url: source, rows: [
  { page: 3, line: 18, text: '1            IO           I/O      ESD Protected Channel' },
  { page: 3, line: 19, text: '2            GND          Ground   Connect to ground' },
  { page: 5, line: 12, text: 'PARAMETER                             TEST CONDITIONS              MIN     TYP     MAX     UNIT' },
  { page: 5, line: 19, text: 'CL       Line capacitance       VIO = 0 V, f = 1 MHz, IO to GND, TA = 25°C      0.5     0.65     pF' },
  { page: 16, line: 13, text: mpn + '      Active      Production      X1SON (DPY) | 2' },
  { page: 16, line: 14, text: mpn + 'G4      Active      Production      X1SON (DPY) | 2' },
] }
const answer = {
  package: 'DPY', order: [16, 13], signal: [3, 18], ground: [3, 19], cap: [5, 19],
  typical: 0.5, maximum: 0.65, conditions: [5, 19],
}
const rect = { parentId: 'diode', num: '1', layerId: 1, center: { x: 50, y: 0 } }
const board = { uuid: 'working-board', parentProjectUuid: 'project' }
const storage = () => {
  const values = new Map()
  return { sys_Storage: { getExtensionUserConfig: async key => values.get(key),
    setExtensionUserConfig: async (key, value) => (values.set(key, value), true) } }
}

test('manufacturer evidence checks exact ordering code, numeric values, PCB package and ground topology', () => {
  const model = verifyExtractedModel(part, '1', evidence, answer)
  assert.deepEqual(model.capacitance, [0.5, 0.65])
  assert.equal(model.stress, 'datasheet-max')
  assert.deepEqual(model.source.pages, { order: 16, pins: 3, capacitance: 5 })
  for (const change of [{ order: [16, 14] }, { ground: [3, 18] }, { typical: 0.51 }, { maximum: null }, { cap: [16, 13] }]) {
    assert.throws(() => verifyExtractedModel(part, '1', evidence, { ...answer, ...change }))
  }
  assert.throws(() => verifyExtractedModel({ ...part, footprint: 'SOD-523' }, '1', evidence, answer), /封装/)
  assert.throws(() => verifyExtractedModel({ ...part, pinCount: 3 }, '1', evidence, answer), /两焊盘/)
  assert.throws(() => verifyExtractedModel(part, '1', { ...evidence, url: 'https://www.ti.com.example.org/a.pdf' }, answer))
})

test('saved verified models load a real copper-path discontinuity offline', async () => {
  const api = storage()
  const side = { net: 'DP', vias: [], lines: [{ layer: 1, width: 7, a: [0, 0], b: [100, 0] }],
    pads: [{ ...rect, parentId: 'left', center: { x: 0, y: 0 } },
      { ...rect, parentId: 'right', center: { x: 100, y: 0 } }, rect] }
  const pipeline = async () => readCopperPath(side, { diode: part.ref, left: 'U1', right: 'J1' }, new Map([[part.ref, part]]), undefined,
    await readPartModels(api, [part], board))
  assert.equal((await pipeline()).unmodeledPads[0].reason, 'model')
  await saveLocalModels(api, [verifyExtractedModel(part, '1', evidence, answer)], 'datasheet')
  const route = await pipeline()
  assert.deepEqual(route.unmodeledPads, [])
  const mark = route.steps.flatMap(step => step.startMarks ?? []).find(item => item.ref === part.ref)
  const [typical] = localizedLoads({ marks: [{ ...mark, at: 1, leg: 0 }] }, false, false)
  const [conservative] = localizedLoads({ marks: [{ ...mark, at: 1, leg: 0 }] }, false, true)
  assert.equal(typical.capacitancePf, 0.5)
  assert.equal(conservative.capacitancePf, 0.65)
  assert.equal(typical.origin, '本机补充模型')
  assert.equal(typical.sourcePage, 5)
})

test('built-in, local and cached online priority is stable and a manual compatible override is scoped to one run', async () => {
  const builtin = builtinPartModels[0]
  const nativePart = { ...part, manufacturerPart: builtin.mpn }
  const local = { ...builtin, capacitance: [0.27, 0.32] }
  const api = storage()
  let requested = 0
  api.sys_ClientUrl = { async request(url, method) {
    requested++
    assert.equal(url, modelCatalogUrl)
    assert.equal(method, 'GET')
    return new Response(JSON.stringify(catalogDocument(reviewedPartModels, 'first')))
  } }
  await saveLocalModels(api, [local], 'import')
  await refreshModelCatalog(api)
  await saveLocalModels(api, [reviewedPartModels[2]], 'download')
  const library = await readLibrary(api)
  assert.deepEqual(modelOptions(nativePart, '1', library).map(entry => entry.origin), ['builtin', 'import'])
  assert.equal((await readPartModels(api, [nativePart], board)).get(part.ref).pf[0], 0.20)
  await withPartModelOverride(board, part.ref, modelOptions(nativePart, '1', library)[1], async () => {
    assert.equal((await readPartModels(api, [nativePart], board)).get(part.ref).pf[0], 0.27)
    assert.equal((await readPartModels(api, [nativePart], { ...board, uuid: 'other' })).get(part.ref).pf[0], 0.20)
  })
  assert.equal((await readPartModels(api, [nativePart], board)).get(part.ref).pf[0], 0.20)
  assert.equal((await readPartModels({}, [nativePart], board)).get(part.ref).pf[0], 0.20)
  assert.equal(requested, 1)
  assert.ok(matchPartModel({ ...nativePart, pins: [{ number: '2', net: 'DP' }, { number: '1', net: 'GND' }] }, builtin, '2'))
})

test('catalog imports strip unrelated metadata, reject invalid data, and concurrent local saves retain both records', async () => {
  const local = verifyExtractedModel(part, '1', evidence, answer)
  const api = storage()
  const received = parseModelCatalog({ schemaVersion: 1, revision: 'example', models: [{ ...local, board: 'secret' }] })
  assert.equal(Object.hasOwn(received.models[0], 'board'), false)
  assert.throws(() => parseModelCatalog({ ...received, schemaVersion: 2 }), /不受支持/)
  assert.throws(() => parseModelCatalog({ ...received, models: [{ ...local, capacitance: [0.65, -0.5] }] }), /单位/)
  assert.throws(() => parseModelCatalog({ ...received, models: [local, local] }), /重复/)
  await Promise.all([saveLocalModels(api, [local], 'datasheet'), saveLocalModels(api, [builtinPartModels[0]], 'import')])
  assert.equal((await readLibrary(api)).local.length, 2)
  await assert.rejects(() => saveLocalModels(api, [local], 'download'), /目录已变化/)
})

test('public draft excludes PCB data, and only a matching real issue followed by catalog inclusion advances status', async () => {
  const api = storage()
  const model = verifyExtractedModel(part, '1', evidence, answer)
  const draft = submissionDraft([{ ...model, boardId: 'private-test-board', ref: 'D23-PRIVATE' }], 'a'.repeat(32))
  assert.equal(draft.prefilled, true)
  assert.doesNotMatch(draft.body, /private-test-board|D23-PRIVATE/)
  assert.match(draft.url, /^https:\/\/github\.com\/Durnksoul\/eda-interface-check\/issues\/new/)
  await recordSubmissionDraft(api, draft)
  assert.match((await submissionsForPanel(api))[0].status, /草稿/)
  let body = 'unrelated issue'
  api.sys_ClientUrl = { request: async (_url, method) => {
    assert.equal(method, 'GET')
    return new Response(JSON.stringify({ number: 42, state: 'open', body }))
  } }
  await assert.rejects(() => checkSubmission(api, draft, '42'), /不匹配/)
  body = draft.body
  await checkSubmission(api, draft, '42')
  assert.equal((await submissionsForPanel(api))[0].status, '待审核')
  assert.equal((await submissionsForPanel(api, catalogDocument([model])))[0].status, '已收录')
  assert.equal((await submissionsForPanel(api, catalogDocument([{ ...model, capacitance: [0.5, 0.7] }])))[0].status, '待审核')
})

test('PDF retrieval stays on the official manufacturer URL and extracts bounded evidence rows', async () => {
  const calls = []
  const result = await fetchPartEvidence({ maker: 'ti', mpn }, async (url, options) => {
    calls.push(url)
    assert.equal(options.redirect, 'manual')
    return new Response('%PDF-1.7', { headers: { 'content-type': 'application/pdf' } })
  }, async bytes => {
    assert.equal(bytes.toString(), '%PDF-1.7')
    return '\n' + mpn + '  X1SON (DPY)\nLine capacitance  0.5  0.65  pF\f'
  })
  assert.deepEqual(calls, [source])
  assert.ok(result.rows.find(row => row.text.includes(mpn)))
  await assert.rejects(() => fetchPartEvidence({ maker: 'ti', mpn }, async () =>
    new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/x.pdf' } })), /跳转/)
  await assert.rejects(() => fetchPartEvidence({ maker: 'ti', mpn, url: 'https://www.ti.com/untrusted.pdf' }), /官方 PDF/)
})

test('bridge serves public source without a Codex login and forwards only grounded text extraction', async t => {
  const runtime = { status: async () => ({ connected: true }),
    infer: async job => (assert.equal(job.task, 'part-model'), JSON.stringify(answer)) }
  const server = createCodexBridge(runtime, undefined, async payload => {
    assert.deepEqual(payload, { maker: 'ti', mpn })
    return evidence
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const base = 'http://127.0.0.1:' + server.address().port + '/v1'
  const post = (route, body, consent = true) => fetch(base + route, { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(consent ? { 'X-PCB-Codex': '1' } : {}) }, body: JSON.stringify(body) })
  const query = { maker: 'ti', mpn }
  assert.equal((await post('/part-source', query, false)).status, 403)
  assert.deepEqual(await (await post('/part-source', query)).json(), evidence)
  const input = { ...query, rows: evidence.rows, pads: { signal: '1', ground: '2' } }
  assert.equal((await post('/pcb', { model: 'auto', task: 'part-model', input: JSON.stringify({ ...input, netlist: [] }) })).status, 400)
  const result = await post('/pcb', { model: 'auto', task: 'part-model', input: JSON.stringify(input) })
  assert.equal(result.status, 200)
  assert.deepEqual(JSON.parse((await result.json()).text), answer)
})

test('model extraction uses the selected OpenAI or Claude protocol with a minimal ground-truth request', async () => {
  const input = { maker: 'ti', mpn, rows: evidence.rows, pads: { signal: '1', ground: '2' } }
  const text = JSON.stringify(answer)
  for (const [provider, path, response] of [
    ['openai', '/chat/completions', { choices: [{ message: { content: text } }] }],
    ['responses', '/responses', { output_text: text }],
    ['claude', '/messages', { content: [{ type: 'text', text }] }],
  ]) {
    const api = { sys_ClientUrl: { async request(url, method, body) {
      assert.ok(url.endsWith(path))
      assert.equal(method, 'POST')
      assert.match(body, new RegExp(mpn))
      assert.doesNotMatch(body, /working-board|D23/)
      return new Response(JSON.stringify(response))
    } } }
    assert.deepEqual(await extractPartEvidence(api, { provider, model: 'test-model' }, partEvidenceInstructions, input, 'test-secret'), answer)
  }
})

test('static Pages catalog and extension use the same versioned reviewed records', () => {
  const site = renderModelSite()
  assert.match(site.html, /catalog-v1\.json/)
  assert.match(site.html, /issues\/new\?template=model-submission.yml/)
  assert.deepEqual(parseModelCatalog(JSON.parse(site.json)).models, expandedPartModels)
  assert.deepEqual(parseModelCatalog(JSON.parse(site.legacyJson)).models, reviewedPartModels)
  assert.ok(site.html.includes(reviewedPartModels[2].mpn))
})

test('expanded catalog downloads passive models and retains the legacy cache if a refresh fails', async () => {
  const api = storage()
  const legacy = catalogDocument(reviewedPartModels, 'legacy')
  const expanded = catalogDocument(expandedPartModels, 'expanded')
  let published = false
  let invalid = false
  api.sys_ClientUrl = { request: async url => {
    if (url !== modelCatalogUrl) return new Response(JSON.stringify(legacy))
    if (invalid) return new Response('broken')
    return published ? new Response(JSON.stringify(expanded)) : new Response('', { status: 404 })
  } }
  assert.equal((await refreshModelCatalog(api)).models.length, 5)
  published = true
  const received = await refreshModelCatalog(api)
  assert.equal(received.models.length, 15)
  const capacitor = received.models.find(item => item.mpn === 'C0402C104K4RACTU')
  await saveLocalModels(api, [capacitor], 'download')
  invalid = true
  await assert.rejects(() => refreshModelCatalog(api), /JSON/)
  const boardPart = { ref: 'C7', manufacturer: 'KEMET', manufacturerPart: capacitor.mpn,
    footprint: 'C0402', pins: [{ number: '1', net: 'TX1' }, { number: '2', net: 'TX2' }] }
  assert.equal((await readLibrary(api)).online.revision, 'expanded')
  assert.equal((await readPartModels(api, [boardPart])).get('C7').value, 1e-7)
  assert.equal((await readPartModels(api, [{ ...boardPart, footprint: 'C0603' }])).size, 0)
})

test('KEMET part-specific PDF supports separate identity, package and value evidence', () => {
  const capacitor = { ref: 'C7', manufacturer: 'KEMET Electronics', manufacturerPart: 'C0402C104K4RACTU',
    footprint: 'C1005', pins: [{ number: '1', net: 'TX1' }, { number: '2', net: 'TX2' }] }
  const doc = { url: 'https://search.kemet.com/download/specsheet/C0402C104K4RACTU', rows: [
    { page: 1, line: 1, text: capacitor.manufacturerPart },
    { page: 1, line: 3, text: 'SMD Comm X7R, Ceramic, 0.1 uF, 10%, 16 VDC, X7R, SMD, MLCC,' },
    { page: 1, line: 24, text: 'Case Code (EIA / mm)    0402 / 1005' },
  ] }
  const answer = readKemetCapacitor(seriesRequest(capacitor).query, doc)
  assert.equal(verifySeries(capacitor, doc, answer).nominal, 100000)
  assert.throws(() => verifySeries(capacitor, doc, { ...answer, value: '1 uF' }), /封装/)
  assert.throws(() => verifySeries({ ...capacitor, footprint: 'C0805' }, doc, answer), /封装/)
  assert.equal(readKemetCapacitor(seriesRequest(capacitor).query, { ...doc, url: doc.url + '2' }), null)
})

test('passive PDF split tables require exact identity on both cited rows', () => {
  const resistor = { ref: 'R12', manufacturer: 'Vishay Intertechnology', manufacturerPart: 'EXAMPLE-47R',
    footprint: 'R0402', pins: [{ number: '1', net: 'TX1' }, { number: '2', net: 'TX2' }] }
  const document = { url: 'https://www.vishay.com/docs/12345/example.pdf', rows: [
    { page: 1, line: 2, text: 'EXAMPLE-47R   0402' },
    { page: 2, line: 5, text: 'EXAMPLE-47R   Nominal Resistance   47 Ω' },
    { page: 2, line: 6, text: 'EXAMPLE-4R7   Nominal Resistance   4.7 Ω' },
    { page: 2, line: 7, text: 'EXAMPLE-47R   Nominal Resistance   DCR   0.01 Ω' },
  ] }
  const answer = { order: [1, 2], package: '0402', valueRow: [2, 5], value: '47 Ω' }
  assert.equal(verifySeries(resistor, document, answer).nominal, 47)
  assert.equal(verifySeries(resistor, document, answer).source.page, 2)
  assert.throws(() => verifySeries(resistor, document, { ...answer, valueRow: [2, 6], value: '4.7 Ω' }))
  assert.throws(() => verifySeries(resistor, document, { ...answer, valueRow: [2, 7], value: '0.01 Ω' }))
})
