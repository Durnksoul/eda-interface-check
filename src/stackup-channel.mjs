import { microstripParameters, readSection, layerName } from './microstrip.mjs'

const scales = { mm: 1, mil: 0.0254, um: 0.001, 'μm': 0.001, 'µm': 0.001, in: 25.4, inch: 25.4 }
export const stackScale = stackup => scales[String(stackup?.unit).trim().toLowerCase()]
export const sectionReferences = section => section.referenceIds ?? [section.referenceId].filter(Number.isInteger)

export function channelSection(stackup, layer) {
  if (layer === 1 || layer === 2) return readSection(stackup, layer)
  const rows = stackup?.layers, scale = stackScale(stackup)
  if (!Array.isArray(rows) || !scale) return {}
  const index = rows.findIndex(row => row.kind === 'copper' && row.layerId === layer)
  if (index < 0) return {}
  function nearby(direction) {
    let height = 0, inverse = 0
    for (let i = index + direction; i >= 0 && i < rows.length; i += direction) {
      const row = rows[i]
      if (row.kind === 'copper') return height > 0 ? { referenceId: row.layerId,
        name: row.layerName || layerName(row.layerId), height: height * scale, er: height / inverse } : null
      if (row.kind !== 'dielectric' || !(row.thickness > 0 && row.permittivity >= 1)) return null
      height += row.thickness
      inverse += row.thickness / row.permittivity
    }
    return null
  }
  const a = nearby(-1), b = nearby(1)
  if (!a || !b) return {}
  const thickness = rows[index].thickness * scale
  const height = Math.min(a.height, b.height)
  return { kind: 'stripline', referenceId: a.referenceId, referenceIds: [a.referenceId, b.referenceId],
    reference: a.name + ' / ' + b.name, thickness, height, boardGap: a.height + b.height + thickness,
    er: (a.height + b.height) / (a.height / a.er + b.height / b.er),
    supported: Math.max(a.height, b.height) <= 1.2 * height && Math.max(a.er, b.er) <= 1.1 * Math.min(a.er, b.er),
  }
}

export function lineParameters(width, section) {
  if (!(width > 0 && section.height > 0 && section.thickness > 0 && section.er >= 1)) return null
  if (section.kind !== 'stripline') return microstripParameters(width, section)
  const { boardGap: b, thickness: t, er } = section
  // Centered stripline, TI AN-905. Limit the approximation to comparable adjacent planes.
  // https://www.ti.com/lit/an/snla035/snla035.pdf
  if (!section.supported || !(b - t > 2 * width && b > 4 * t)) return null
  return { ohms: 60 / Math.sqrt(er) * Math.log(4 * b / (0.67 * Math.PI * (0.8 * width + t))), effectiveEr: er }
}

export function differentialFactor(section, gap) {
  return section.kind === 'stripline' ? 2 * (1 - 0.374 * Math.exp(-2.9 * gap / section.boardGap)) :
    2 * (1 - 0.48 * Math.exp(-0.96 * gap / section.height))
}

export function copperLayerSpan(stackup, start, end) {
  const scale = stackScale(stackup)
  const rows = stackup?.layers
  if (!scale || !Array.isArray(rows)) return null
  const indices = [start, end].map(id => rows.findIndex(row => row.kind === 'copper' && row.layerId === id))
  if (indices.includes(-1) || indices[0] === indices[1]) return null
  const [a, b] = indices.sort((x, y) => x - y)
  const between = rows.slice(a, b + 1)
  if (between.some(row => !(row.thickness > 0))) return null
  return scale * between.reduce((total, row, i) => total + row.thickness * (i === 0 || i === between.length - 1 ? 0.5 : 1), 0)
}

