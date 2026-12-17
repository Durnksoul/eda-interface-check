import { validatePartModel } from './part-model-schema.mjs'

const common = { kind: 'esd-shunt-rlc', aliases: [], units: { capacitance: 'pF', inductance: 'nH' },
  pins: { signal: '1', ground: '2', reversible: true }, inductance: [0.25, 0.75], stress: 'datasheet-max' }
const ti01 = { ...common, maker: 'ti', conditions: '1 MHz，0 V，25 °C',
  source: { url: 'https://www.ti.com/lit/ds/symlink/tpd1e01b04.pdf',
    pages: { order: 16, pins: 3, capacitance: 5 } } }
const ti05 = { ...common, maker: 'ti', conditions: '1 MHz，2.5 V，手册典型 0.42 pF',
  pins: { ...common.pins, reversible: false }, capacitance: [0.42, 0.55], stress: 'estimated',
  source: { url: 'https://www.ti.com/lit/ds/symlink/tpd1e05u06.pdf',
    pages: { order: 21, pins: 3, capacitance: 7 } } }

export const builtinPartModels = [
  { ...ti01, mpn: 'TPD1E01B04DPYR', package: 'DPY', footprints: ['X1SON-2'], capacitance: [0.20, 0.23] },
  { ...common, maker: 'nexperia', mpn: 'PESD5V0X1BCAL', package: 'SOD882',
    footprints: ['DFN1006-2'], capacitance: [0.85, 0.95], conditions: '1 MHz，0 V，25 °C',
    source: { url: 'https://assets.nexperia.com/documents/data-sheet/PESD5V0X1BCAL.pdf',
      pages: { order: 2, pins: 2, capacitance: 4 } } },
].map(validatePartModel)

export const reviewedPartModels = [
  ...builtinPartModels,
  { ...ti01, mpn: 'TPD1E01B04DPLR', package: 'DPL', footprints: ['X2SON-2'], capacitance: [0.18, 0.20] },
  { ...ti05, mpn: 'TPD1E05U06DPYR', package: 'DPY', footprints: ['X1SON-2'] },
  { ...ti05, mpn: 'TPD1E05U06DYAR', package: 'DYA', footprints: ['SOD-523', 'SOT-5X3'] },
].map(validatePartModel)

export const legacySavedModels = reviewedPartModels.filter(model => model.mpn.startsWith('TPD1E05U06'))
export const catalogRevision = '2026-12-15.1'
export const expandedCatalogRevision = '2026-12-18.1'

const ti04 = { ...common, maker: 'ti', conditions: '原厂电容条件 1 MHz，0 V，25 °C',
  pins: { ...common.pins, reversible: false }, capacitance: [0.5, 0.65],
  source: { url: 'https://www.ti.com/lit/ds/symlink/tpd1e04u04.pdf', pages: { order: 16, pins: 3, capacitance: 5 } } }

const ti10 = { ...common, maker: 'ti', conditions: '原厂典型值 12 pF（1 MHz，2.5 V）。15.6 pF 为估算，原厂给出的适用速率最高为 400 Mb/s',
  capacitance: [12, 15.6], stress: 'estimated',
  source: { url: 'https://www.ti.com/lit/ds/symlink/tpd1e10b06.pdf', pages: { order: 15, pins: 3, capacitance: 5 } } }

const passive = (maker, mpn, unit, nominal, url, page = 1) =>
  ({ kind: 'series-nominal', maker, mpn, package: '0402', unit, nominal, source: { url, page } })
const kemet = (mpn, nominal) => passive('kemet', mpn, 'pF', nominal, 'https://search.kemet.com/download/specsheet/' + mpn)
const coilcraft = (mpn, nominal) => passive('coilcraft', mpn, 'nH', nominal,
  'https://www.coilcraft.com/getmedia/54459dcc-b821-4a9d-b91e-0416ea86a9b2/0402hp.pdf', 2)

export const expandedPartModels = [
  ...reviewedPartModels,
  { ...ti04, mpn: 'TPD1E04U04DPYR', package: 'DPY', footprints: ['X1SON-2'] },
  { ...ti04, mpn: 'TPD1E04U04DPLR', package: 'DPL', footprints: ['X2SON-2'] },
  { ...ti10, mpn: 'TPD1E10B06DPYR', package: 'DPY', footprints: ['X1SON-2'] },
  { ...ti10, mpn: 'TPD1E10B06DYAR', package: 'DYA', footprints: ['SOD-523', 'SOT-5X3'] },
  { ...common, maker: 'nexperia', mpn: 'PESD3V3U1UL,315', aliases: ['PESD3V3U1UL'],
    package: 'SOD882', footprints: ['DFN1006-2'], pins: { ...common.pins, reversible: false },
    capacitance: [2.6, 3.1], conditions: '原厂电容条件 1 MHz，0 V，25 °C，阴极接信号，阳极接地',
    source: { url: 'https://assets.nexperia.com/documents/data-sheet/PESD3V3U1UL.pdf',
      pages: { order: 2, pins: 2, capacitance: 4 } } },
  passive('vishay', 'RCS0402100RFKED', 'Ω', 100, 'https://www.vishay.com/docs/20065/rcse3.pdf', 2),
  kemet('C0402C104K4RACTU', 100000),
  kemet('C0402C100J5GACTU', 10),
  coilcraft('0402HP-10NXJRW', 10),
  coilcraft('0402HP-4N7XJRW', 4.7),
].map(validatePartModel)
