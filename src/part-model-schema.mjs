import { isGroundNet, isSupply } from './signal-components.mjs'

export const schemaVersion = 1
export const maxCatalogBytes = 512 * 1024
export const officialParts = {
  kemet: { label: 'KEMET', names: /^(?:KEMET(?: Electronics)?|YAGEO[ /-]+KEMET|基美|国巨基美)$/i,
    host: 'search.kemet.com', path: /^\/(?:component-documentation\/)?download\/specsheet\/[a-z0-9]{6,45}$/i },
  coilcraft: { label: 'Coilcraft', names: /^(?:Coilcraft(?: Inc\.?)?|线艺)$/i,
    host: 'www.coilcraft.com', path: /^\/getmedia\/[a-f0-9-]{36}\/[a-z0-9_-]+\.pdf$/i },
  vishay: { label: 'Vishay', names: /^(?:Vishay(?: Dale| Intertechnology| BCcomponents)?|威世)$/i,
    host: 'www.vishay.com', path: /^\/docs\/\d+\/[a-z0-9_-]+\.pdf$/i },
  murata: { label: 'Murata', names: /^(?:Murata(?: Manufacturing)?|村田)$/i,
    host: 'www.murata.com', path: /^\/(?:en-us\/)?media\/[a-z0-9_.\/-]+\.pdf$/i },
  ti: { label: 'Texas Instruments', names: /^(?:TI|Texas Instruments(?: Incorporated)?|德州仪器)$/i,
    host: 'www.ti.com', path: /^\/lit\/(?:ds\/symlink|gpn)\/[a-z0-9-]+\.pdf$/i },
  nexperia: { label: 'Nexperia', names: /^(?:Nexperia(?: B\.?V\.?)?|安世半导体|安世)$/i,
    host: 'assets.nexperia.com', path: /^\/documents\/data-sheet\/[a-z0-9-]+\.pdf$/i },
  st: { label: 'STMicroelectronics', names: /^(?:ST|STMicroelectronics|意法半导体)$/i,
    host: 'www.st.com', path: /^\/resource\/en\/datasheet\/[a-z0-9-]+\.pdf$/i },
  onsemi: { label: 'onsemi', names: /^(?:onsemi|on semiconductor|安森美)$/i,
    host: 'www.onsemi.com', path: /^\/pdf\/datasheet\/[a-z0-9-]+\.pdf$/i },
}
export const mpnPattern = /^[A-Z0-9][A-Z0-9.,/+_-]{2,58}$/i
const pinPattern = /^[1-9][0-9]?$/
const packagePattern = /^[A-Z0-9]+(?:[ -][A-Z0-9]+)*$/i
const modelUnits = { capacitance: 'pF', inductance: 'nH' }
const recordKey = (maker, mpn, footprint) => [maker, mpn.toUpperCase(), compact(footprint)].join(':')
const inRange = (n, min, max) => Number.isFinite(n) && n >= min && n <= max
export const compact = value => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const textField = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f]/.test(value)
const stringList = (value, max, predicate) => Array.isArray(value) && value.length <= max && value.every(predicate)
const orderCodes = (raw, regex) => raw.map(s => s.trim().toUpperCase()).filter(s => regex.test(s))
export const makerId = name => Object.keys(officialParts).find(key => officialParts[key].names.test(String(name ?? '').trim()))
export const fullPartNumber = part => String(part?.manufacturerPart || '').trim().toUpperCase()

export function officialPdf(maker, url) {
  const entry = Object.hasOwn(officialParts, maker) && officialParts[maker]
  if (!entry || typeof url !== 'string' || url.length > 400) return
  // The official editor CLI has no browser URL constructor.
  const match = /^https:\/\/([a-z0-9.-]+)(?::443)?(\/[a-z0-9_.\/-]+)$/i.exec(url.trim())
  if (!match) return
  const [, host, path] = match
  if (host.toLowerCase() === entry.host && !path.split('/').some(segment => segment === '.' || segment === '..') &&
      entry.path.test(path)) return 'https://' + entry.host + path
}

function numericPair(values, min, max) {
  return Array.isArray(values) && values.length === 2 &&
    values.every(value => inRange(value, min, max)) && values[0] <= values[1]
}

export function validatePartModel(raw) {
  const maker = raw?.maker
  const sourceUrl = officialPdf(maker, raw?.source?.url)
  if (raw?.kind === 'series-nominal') {
    const unit = raw.unit
    const page = raw.source?.page
    if (!sourceUrl || !textField(raw.mpn, 60) || !mpnPattern.test(raw.mpn) ||
        !textField(raw.package, 32) || !packagePattern.test(raw.package) || compact(raw.package).length < 3 ||
        !['Ω', 'pF', 'nH'].includes(unit) || !inRange(raw.nominal, unit === 'Ω' ? 0 : 1e-6, 1e10) ||
        !Number.isInteger(page) || !inRange(page, 1, 60)) throw new Error('串联器件料号、封装、单位或来源无效。')
    return { id: 'series:' + recordKey(maker, raw.mpn, raw.package), kind: raw.kind, maker,
      mpn: raw.mpn.toUpperCase(), package: raw.package.toUpperCase(), aliases: [], footprints: [],
      unit, nominal: raw.nominal, source: { url: sourceUrl, page } }
  }
  if (raw?.kind !== 'esd-shunt-rlc' || !sourceUrl || !textField(raw.mpn, 60) || !mpnPattern.test(raw.mpn) ||
      !textField(raw.package, 32) || !packagePattern.test(raw.package) ||
      !stringList(raw.aliases, 8, s => textField(s, 60) && mpnPattern.test(s)) ||
      !stringList(raw.footprints, 8, s => textField(s, 32) && packagePattern.test(s))) {
    throw new Error('模型料号、封装、格式或原厂来源无效。')
  }
  const { signal, ground, reversible } = raw.pins ?? {}
  if (typeof signal !== 'string' || !pinPattern.test(signal) || typeof ground !== 'string' ||
      !pinPattern.test(ground) || signal === ground || typeof reversible !== 'boolean') {
    throw new Error('只支持单路、两焊盘对地 ESD 的明确引脚映射。')
  }
  if (raw.units?.capacitance !== modelUnits.capacitance || raw.units?.inductance !== modelUnits.inductance ||
      !numericPair(raw.capacitance, 0.01, 100) || !numericPair(raw.inductance, 0, 10) ||
      !['datasheet-max', 'estimated'].includes(raw.stress)) {
    throw new Error('模型数值或单位无效。')
  }
  const { pins: pinsPage, order, capacitance } = raw.source.pages ?? {}
  if (![pinsPage, order, capacitance].every(n => Number.isInteger(n) && inRange(n, 1, 60)) ||
      !textField(raw.conditions, 200)) throw new Error('缺少资料页码或电容条件。')
  const mpn = raw.mpn.toUpperCase()
  return {
    id: recordKey(maker, mpn, raw.package), maker, mpn, package: raw.package.toUpperCase(),
    aliases: [...new Set(orderCodes(raw.aliases, mpnPattern))].filter(x => x !== mpn),
    footprints: [...new Set(orderCodes(raw.footprints, packagePattern))],
    kind: 'esd-shunt-rlc', pins: { signal, ground, reversible }, units: { ...modelUnits },
    capacitance: [...raw.capacitance], inductance: [...raw.inductance], stress: raw.stress, conditions: raw.conditions.trim(),
    source: { url: sourceUrl, pages: { order, pins: pinsPage, capacitance } },
  }
}

export function catalogDocument(models, revision = 'local') {
  return { schemaVersion, revision, models: models.map(validatePartModel) }
}

export function parseModelCatalog(raw) {
  if (raw?.schemaVersion !== schemaVersion || !textField(raw.revision, 48) ||
      !/^[a-z0-9._-]+$/i.test(raw.revision) || !Array.isArray(raw.models) || raw.models.length > 200) {
    throw new Error('模型目录版本或格式不受支持。')
  }
  const parsed = catalogDocument(raw.models, raw.revision)
  if (new Set(parsed.models.map(model => model.id)).size !== parsed.models.length) throw new Error('模型目录包含重复条目。')
  return parsed
}

export function footprintMatches(footprint, allowed) {
  const tokens = String(footprint ?? '').toUpperCase().match(/[A-Z0-9]+/g) ?? []
  return allowed.some(alias => {
    const wanted = compact(alias)
    return tokens.some((_, start) => {
      let span = ''
      for (let index = start; index < tokens.length && span.length < wanted.length; index++) span += tokens[index]
      return span === wanted
    })
  })
}

export function seriesFootprintMatches(part, packageCode) {
  if (footprintMatches(part.footprint, [packageCode])) return true
  const prefix = part.ref?.[0]?.toUpperCase()
  if (!['R', 'C', 'L'].includes(prefix) || !/^\d{4}$/.test(packageCode)) return false
  const codes = { '0402': '1005', '0603': '1608', '0805': '2012', '1206': '3216' }
  const names = [prefix + packageCode]
  if (codes[packageCode]) names.push(prefix + codes[packageCode])
  return footprintMatches(part.footprint, names)
}

export function modelIdentityMatches(part, model) {
  const mpn = fullPartNumber(part)
  return (mpn === model.mpn || model.aliases.includes(mpn)) &&
    (!part.manufacturer || makerId(part.manufacturer) === model.maker) &&
    (model.kind === 'series-nominal' ? seriesFootprintMatches(part, model.package) :
      footprintMatches(part.footprint, [model.package, ...model.footprints]))
}

export function groundShuntPins(part, requiredPin) {
  if (!Array.isArray(part?.pins) || part.pins.length !== 2 || (part.pinCount ?? 2) !== 2) return
  const [ground, signal] = [part.pins.find(p => isGroundNet(p.net)), part.pins.find(p => p.net && !isGroundNet(p.net))]
  if (!signal || !ground || !pinPattern.test(String(signal.number)) || !pinPattern.test(String(ground.number)) ||
      String(signal.number) === String(ground.number) || requiredPin && String(requiredPin) !== String(signal.number)) return
  return { signal: String(signal.number), ground: String(ground.number) }
}

export function matchPartModel(part, model, requiredPin) {
  if (!modelIdentityMatches(part, model)) return
  if (model.kind === 'series-nominal') {
    const unit = { R: 'Ω', C: 'pF', L: 'nH' }[part.ref?.[0]?.toUpperCase()]
    if (!part.manufacturer || unit !== model.unit || !/^[RCL]\d+$/i.test(part.ref) ||
        part.pins?.length !== 2 || (part.pinCount ?? 2) !== 2 ||
        part.pins.map(pin => String(pin.number)).sort().join() !== '1,2' ||
        part.pins.some(pin => !pin.net || isSupply(pin.net)) || part.pins[0].net === part.pins[1].net) return
    return { series: true }
  }
  const actual = groundShuntPins(part, requiredPin)
  if (actual && ((actual.signal === model.pins.signal && actual.ground === model.pins.ground) ||
      (model.pins.reversible && actual.signal === model.pins.ground && actual.ground === model.pins.signal))) return actual
}

export function modelAssumptions(model) {
  if (model.kind === 'series-nominal') return 'PDF 第 ' + model.source.page + ' 页，标称值 ' +
    model.nominal + ' ' + model.unit + '。仅适用于两端无极性串联器件，寄生参数按通用假设。'
  const { capacitance, order, pins } = model.source.pages
  const stress = model.capacitance[1] + ' pF ' + (model.stress === 'estimated' ? '为保守估算。' : '为手册上限。')
  return 'PDF 第 ' + order + ' / ' + pins + ' / ' + capacitance + ' 页（订货、引脚、电容）。' +
    model.conditions + '。' + stress + '封装 ESL ' + model.inductance.join(' / ') + ' nH 为估算。'
}

export function toSolverModel(model, pins, origin) {
  if (model.kind === 'series-nominal') {
    const [type, scale] = { 'Ω': ['R', 1], pF: ['Cs', 1e-12], nH: ['L', 1e-9] }[model.unit]
    return { series: true, type, value: model.nominal * scale, model: model.mpn, origin,
      assumptions: modelAssumptions(model), source: model.source.url, sourcePage: model.source.page }
  }
  return { name: model.mpn, pf: model.capacitance, nh: model.inductance, activePins: [pins.signal],
    source: model.source.url, sourcePage: model.source.pages.capacitance, assumptions: modelAssumptions(model), origin }
}
