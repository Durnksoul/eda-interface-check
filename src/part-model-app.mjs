import { codexBridge, extractPartEvidence, getModelConfig, usesApiKey, canUseModel } from './ai-models.mjs'
import { currentBoard, readPcbSnapshot } from './pcb-board.mjs'
import { applicablePartReference, withPartModelOverride } from './part-model-library.mjs'
import { legacySavedModels } from './part-model-catalog.mjs'
import { readKemetCapacitor, seriesRequest, verifySeries, seriesInstructions, partEvidenceInstructions, partEvidenceRequest, verifyExtractedModel } from './part-model-evidence.mjs'
import { matchPartModel, modelAssumptions, officialParts } from './part-model-schema.mjs'
import { modelOptions, originLabel, readLibrary, refreshModelCatalog, saveLocalModels } from './part-model-store.mjs'

const element = id => document.getElementById('part-model-' + id)
let report

export function clearPartModelReport() {
  report = undefined
  element('form').replaceChildren()
  element('panel').hidden = true
}

function button(label, action) {
  const node = document.createElement('button')
  node.type = 'button'
  node.textContent = label
  node.addEventListener('click', action)
  return node
}

function sourceLink(url, label = '原厂资料') {
  const node = document.createElement('a')
  node.href = url
  node.target = '_blank'
  node.rel = 'noopener noreferrer'
  node.textContent = label
  return node
}

const partLabel = (part, ref, pin) => [ref, part?.manufacturer, part?.manufacturerPart, part?.partNumber,
  pin && '焊盘 ' + pin].filter(Boolean).join(' · ')

export function showPartModelReport(board, items, rerun, busy) {
  const missing = new Map(), applied = new Map()
  for (const item of items.filter(Boolean).flatMap(item => item.orientations ?? [item])) {
    for (const { ref, pin, reason } of item.unmodeledPads ?? []) {
      if (ref) missing.set([ref, pin, reason].join(':'), { ref, pin, reason })
    }
    for (const { ref, missing: detail } of item.dphy?.endpoints ?? []) {
      if (detail) missing.set(ref, { ref, detail })
    }
    for (const load of [...(item.loading ?? []), ...(item.series ?? [])]) {
      if (load.source && load.ref) applied.set(load.ref, load)
    }
  }
  if (!missing.size && !applied.size) return clearPartModelReport()
  const current = { board, rerun, busy, checking: false }
  report = current
  const parts = board.partsByRef ?? new Map(board.components.map(part => [part.ref, part]))
  const rows = []
  for (const { ref, pin, reason, detail } of missing.values()) {
    const part = parts.get(ref)
    const entry = document.createElement('li')
    const candidate = reason === 'series' ? seriesRequest(part) : partEvidenceRequest(part, pin)
    const legacy = reason === 'model' && applicablePartReference(part, pin).reference
    const note = detail ?? (reason === 'unlocated' ? '焊盘未定位到铜线。' : candidate.reason ?? '缺器件模型。')
    entry.append(partLabel(part, ref, pin) + '。' + note + ' ')
    if (['model', 'series'].includes(reason) && candidate.query) {
      entry.append(button('查找模型…', () => openLookup(current, part, pin, candidate.query, legacy)))
    }
    rows.push(entry)
  }
  for (const load of applied.values()) {
    const entry = document.createElement('li')
    const part = parts.get(load.ref)
    entry.append(partLabel(part, load.ref) + ' · ' + load.model + ' · ' + (load.origin || '模型') + '。 ' +
      (load.assumptions ?? ''), ' ', sourceLink(load.sourcePage ? load.source + '#page=' + load.sourcePage : load.source))
    if (part) entry.append(' ', button('选择兼容模型…', () => openLookup(current, part)))
    rows.push(entry)
  }
  element('note').hidden = !missing.size
  element('status').textContent = ''
  element('form').replaceChildren()
  element('rows').replaceChildren(...rows)
  element('panel').hidden = false
}

async function run(current, operation) {
  if (current.checking || report !== current) return
  current.checking = true
  current.busy(true)
  try {
    await currentBoard(eda, current.board.board)
    await operation()
  } catch (error) {
    if (report === current) element('status').textContent = '数据不足。' + String(error?.message || error)
  } finally {
    current.checking = false
    current.busy(false)
  }
}

async function bridge(path, payload) {
  let response
  try {
    response = await eda.sys_ClientUrl.request(codexBridge.base + path, 'POST', JSON.stringify(payload), {
      headers: { 'Content-Type': 'application/json', [codexBridge.header]: '1' },
    })
  } catch { throw new Error('资料桥接未连接。请启动 npm run codex:bridge 并允许外部交互。') }
  const result = await response?.json().catch(() => null)
  if (!response?.ok) throw new Error(result?.error || '原厂资料未能核对。')
  return result
}

async function applyModel(current, part, pin, model, options) {
  await currentBoard(eda, current.board.board)
  const now = await readPcbSnapshot(eda)
  const live = now.components.find(item => item.ref === part.ref)
  if (report !== current || now.board.uuid !== current.board.board.uuid ||
      now.board.parentProjectUuid !== current.board.board.parentProjectUuid ||
      !matchPartModel(live, model, pin)) throw new Error('当前板的器件或焊盘已变化，请重新初筛。')
  if (options.save) {
    await saveLocalModels(eda, [model], options.save)
    await current.rerun()
  } else await withPartModelOverride(now.board, part.ref, { model, origin: options.origin }, current.rerun)
}

function field(parent, label, type, initial = '') {
  const wrapper = document.createElement('label'), input = document.createElement('input')
  input.type = type
  input.value = initial
  input.autocomplete = 'off'
  input.spellcheck = false
  wrapper.append(label, input)
  parent.append(wrapper)
  return input
}

function preview(current, part, pin, model, evidence, answer) {
  const shell = element('form')
  const heading = document.createElement('p')
  const series = model.kind === 'series-nominal'
  heading.textContent = series ? partLabel(part, part.ref) + ' · ' + model.package + ' · 确认是无极性 1、2 脚串联器件' : [partLabel(part, part.ref, pin), model.package, 'C ' + model.capacitance.join(' / ') + ' pF',
    '信号焊盘 ' + model.pins.signal + '，地焊盘 ' + model.pins.ground].join(' · ')
  const note = document.createElement('p')
  note.className = 'field-note'
  note.append(modelAssumptions(model), ' ', sourceLink(model.source.url + '#page=' + (model.source.page ?? model.source.pages.capacitance)))
  const actions = document.createElement('div')
  actions.className = 'actions'
  actions.append(button('保存到本机并重算', () => run(current, () => applyModel(current, part, pin, model, { save: 'datasheet' }))),
    button('取消', () => { if (!current.checking) shell.replaceChildren() }))
  const details = document.createElement('details')
  if (evidence && answer) {
    const summary = document.createElement('summary')
    summary.textContent = '核对原厂资料'
    details.append(summary)
    const rows = series ? [answer.order, answer.packageRow, answer.valueRow].filter(Boolean) :
      [answer.order, answer.signal, answer.ground, answer.cap]
    for (const ref of rows) {
      const row = evidence.rows.find(item => item.page === ref[0] && item.line === ref[1])
      const item = document.createElement('p')
      item.textContent = 'PDF 第 ' + row.page + ' 页  ' + row.text
      details.append(item)
    }
  } else details.hidden = true
  shell.replaceChildren(heading, note, details, actions)
}

async function openLookup(current, part, pin, query, legacy) {
  return run(current, async () => {
    const options = modelOptions(part, pin, await readLibrary(eda))
    const shell = element('form')
    const wrap = document.createElement('div')
    wrap.className = 'model-actions'
    const name = document.createElement('p')
    name.textContent = partLabel(part, part.ref, pin)
    wrap.append(name)
    if (options.length) {
      const picker = document.createElement('select')
      picker.setAttribute('aria-label', '用于当前通道的兼容模型')
      picker.replaceChildren(...options.map((entry, index) => {
        const option = document.createElement('option')
        option.value = index
        option.textContent = originLabel[entry.origin] + ' · ' + entry.model.mpn + ' · ' + (entry.model.unit ? entry.model.nominal + ' ' + entry.model.unit : entry.model.capacitance.join(' / ') + ' pF')
        return option
      }))
      wrap.append(picker, button('用选中模型重算', () => run(current, () => {
        const chosen = options[Number(picker.value)]
        return applyModel(current, part, pin, chosen.model, { origin: chosen.origin })
      })))
    }
    if (query) {
      wrap.append(button('联网核对在线库', () => run(current, async () => {
        element('status').textContent = '正在读取参赛仓库的模型目录…'
        const online = await refreshModelCatalog(eda)
        const match = online.models.find(model => matchPartModel(part, model, pin))
        if (!match) throw new Error('在线目录没有匹配项，可以继续用 AI 核对原厂资料。')
        await applyModel(current, part, pin, match, { save: 'download' })
      })))
      if (legacy) wrap.append(button('联网核对已知 TI 模型', () => run(current, async () => {
        element('status').textContent = '正在核对 TI 料号和资料…'
        const found = await bridge('/part-model', { partNumber: legacy.name })
        const model = legacySavedModels.find(entry => entry.mpn === legacy.name)
        if (!model || found?.name !== legacy.name || found?.package !== legacy.package || found?.source !== legacy.source) {
          throw new Error('TI 原厂料号或封装未通过核对。')
        }
        preview(current, part, pin, model)
        element('status').textContent = '请核对后确认保存。'
      })))
      const config = await getModelConfig(eda)
      const direct = query.maker === 'kemet' && query.unit === 'pF'
      if (config.provider !== 'off' || direct) {
        const fields = document.createElement('div')
        fields.className = 'field-grid'
        const url = field(fields, ['coilcraft','vishay','murata'].includes(query.maker) ? '原厂 PDF 链接（必填）' : '原厂 PDF 链接（可选）', 'url')
        const key = !direct && usesApiKey(config.provider) ?
          field(fields, '本次 API Key', 'password', document.getElementById('identify-key')?.value ?? '') : null
        const destination = document.createElement('p')
        destination.className = 'field-note'
        destination.textContent = direct ? '可按完整料号直接读取并核对 KEMET 的规格书。' : '资料从 ' + officialParts[query.maker].label + ' 获取，由 ' +
          (config.provider === 'codex' ? 'Codex' : new URL(config.base).host) + ' 的 ' + config.model + ' 提取。'
        wrap.append(fields, destination, button(direct ? '同意联网，核对原厂规格书' : '同意联网，使用 AI 补模', () => run(current, async () => {
          const credential = key?.value.trim()
          if (!direct && !canUseModel(config, credential)) throw new Error('请填入本次 API Key 或在 AI 模型中设置可用模型。')
          element('status').textContent = '正在读取原厂 PDF 并核对参数表…'
          const evidence = await bridge('/part-source', { maker: query.maker, mpn: query.mpn, url: url.value.trim() })
          if (report !== current) return
          let answer = readKemetCapacitor(query, evidence)
          if (!answer) {
            if (direct) throw new Error('原厂资料缺可核对的完整料号、EIA 封装或标称电容。')
            answer = await extractPartEvidence(eda, config, query.unit ? seriesInstructions : partEvidenceInstructions,
              { ...query, rows: evidence.rows }, credential)
          }
          const model = query.unit ? verifySeries(part, evidence, answer) : verifyExtractedModel(part, pin, evidence, answer)
          if (report !== current) return
          preview(current, part, pin, model, evidence, answer)
          element('status').textContent = '请核对后确认保存。'
        })))
      } else {
        const note = document.createElement('p')
        note.textContent = '使用 AI 补模前，请在「AI 模型」中配置联网模型。'
        wrap.append(note)
      }
    }
    wrap.append(button('关闭', () => { if (!current.checking) shell.replaceChildren() }))
    shell.replaceChildren(wrap)
  })
}
