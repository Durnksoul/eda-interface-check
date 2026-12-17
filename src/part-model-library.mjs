import { isGroundNet } from './signal-components.mjs'
import { builtinPartModels } from './part-model-catalog.mjs'
import { matchPartModel, toSolverModel } from './part-model-schema.mjs'
import { modelOptions, originLabel, readLibrary } from './part-model-store.mjs'

const storagePrefix = 'signal-simulation.component-model.v1.'
const tiDataSheet = 'https://www.ti.com/lit/ds/symlink/tpd1e05u06.pdf'
const tiManufacturer = /^(?:TI|Texas Instruments(?: Incorporated)?|德州仪器)$/i
const orderCodes = {
  TPD1E05U06DPYR: { package: 'DPY', footprint: /(?:^|[^a-z0-9])(?:DPY|X1SON[-_]?2)(?![a-z0-9])/i },
  TPD1E05U06DYAR: { package: 'DYA', footprint: /(?:^|[^a-z0-9])(?:DYA|SOD[-_]?523|SOT[-_]?5X3)(?![a-z0-9])/i },
}

export function partReference(partNumber) {
  const name = String(partNumber ?? '').trim().toUpperCase()
  if (!Object.hasOwn(orderCodes, name)) return null
  return { name, ...orderCodes[name], source: tiDataSheet,
    product: 'https://www.ti.com/product/TPD1E05U06/part-details/' + name }
}

export function applicablePartReference(part, pin) {
  const reference = partReference(part?.manufacturerPart)
  if (!reference) return { reason: '当前库没有可校验的等效模型。' }
  if (part.manufacturer && !tiManufacturer.test(part.manufacturer.trim())) return { reason: '厂商与原厂料号不符。' }
  if (!reference.footprint.test(part.footprint ?? '')) return { reason: '封装未能与原厂资料匹配。' }
  const signal = part.pins.find(item => String(item.number) === '1')
  const ground = part.pins.find(item => String(item.number) === '2')
  if (part.pins.length !== 2 || !signal?.net || isGroundNet(signal.net) ||
      !isGroundNet(ground?.net) || pin && pin !== '1') return { reason: '引脚未能与原厂资料匹配。' }
  return { reference }
}

function equivalent(reference) {
  return { name: reference.name, pf: [0.42, 0.55], nh: [0.25, 0.75], activePins: ['1'],
    source: reference.source,
    assumptions: '原厂 1 MHz、2.5 V 典型 0.42 pF。0.55 pF 与 0.25/0.75 nH 为初筛假设。' }
}

let manualOverride

const sameBoard = (a, b) => a?.uuid && a.uuid === b?.uuid && a.parentProjectUuid === b.parentProjectUuid

export async function withPartModelOverride(board, ref, option, rerun) {
  manualOverride = { board, ref, option }
  try { return await rerun() }
  finally { manualOverride = undefined }
}

export async function readPartModels(api, components, board) {
  const library = api.sys_Storage ? await readLibrary(api) : { local: [] }
  const mayMatch = new Set([
    ...builtinPartModels, ...library.local.map(entry => entry.model), ...(library.online?.models ?? []),
  ].flatMap(model => [model.mpn, ...model.aliases]))
  return new Map(components.flatMap(part => {
    const manual = sameBoard(manualOverride?.board, board) && manualOverride.ref === part.ref ? manualOverride.option : null
    const matchedPin = manual && matchPartModel(part, manual.model)
    if (matchedPin) return [[part.ref, toSolverModel(manual.model, matchedPin, '手动选择 · ' + originLabel[manual.origin])]]
    if (!mayMatch.has(String(part.manufacturerPart ?? '').trim().toUpperCase())) return []
    const option = modelOptions(part, undefined, library)[0]
    return option ? [[part.ref, toSolverModel(option.model, option.pins, originLabel[option.origin])]] : []
  }))
}

export async function completePartModel(api, part, pin, lookup) {
  const { reference, reason } = applicablePartReference(part, pin)
  if (!reference) throw new Error(reason)
  const found = await lookup(reference.name)
  if (found?.name !== reference.name || found?.package !== reference.package || found?.source !== reference.source) {
    throw new Error('原厂料号、封装或资料格式未通过核对。')
  }
  const result = equivalent(reference)
  const saved = await api.sys_Storage.setExtensionUserConfig(storagePrefix + result.name, result)
  if (saved !== true) throw new Error('无法保存到扩展的本机模型库。')
  return result
}
