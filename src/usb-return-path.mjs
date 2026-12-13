import { SPEED_OF_LIGHT } from './channel-discontinuities.mjs'
import { MIL, planeAt } from './hdmi-layout.mjs'
import { isGroundNet, seriesValue } from './signal-components.mjs'

const mm = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) * MIL
const ps = lengthMm => lengthMm * 1e9 / SPEED_OF_LIGHT

export function inspectUsbReturnPaths(rails, points, parts, pads, planeFor, stackup) {
  const padOn = (ref, net) => {
    const matches = pads.filter(pad => pad.ref === ref && (typeof net === 'function' ? net(pad.net) : pad.net === net))
    return matches.length === 1 ? matches[0] : null
  }
  const checks = []
  for (const { rail, layerId, groundLayerId, capacitors, protection, indirect } of rails) {
    const addPath = (ref, type, from, to, middle, model = {}) => {
      if (!from || !to || !points.length) return
      const candidates = points.map(point => ({
        point, toPadMm: mm(point, from.point),
        lengthMm: mm(point, from.point) + middle + mm(point, to.point),
      })).sort((a, b) => a.lengthMm - b.lengthMm)
      const closest = candidates[0]
      const planes = planeFor(layerId)
      const samples = Math.max(16, Math.ceil(closest.toPadMm / 0.25))
      let sameNet = 0
      for (let i = 0; i < samples; i++) {
        const t = (i + 0.5) / samples
        const point = closest.point.map((value, axis) => value + (from.point[axis] - value) * t)
        if (planeAt(planes, point) === rail) sameNet++
      }
      const minimumDelayPs = ps(closest.lengthMm)
      const layerIndices = [layerId, groundLayerId].map(id => stackup.layers.findIndex(row => row.layerId === id))
      const [first, last] = layerIndices.sort((a, b) => a - b)
      const dielectric = first >= 0 && last > first ? stackup.layers.slice(first + 1, last) : []
      const planeEr = dielectric[0]?.permittivity
      const sameDielectric = planeEr >= 1 && dielectric.every(row => row.kind === 'dielectric' && row.permittivity === planeEr)
      checks.push({ rail, ref, type, ...model, toPadMm: closest.toPadMm, minimumPathMm: closest.lengthMm,
        minimumDelayPs, projectedPlaneCoverage: sameNet / samples, referenceLayerId: layerId, padLayerId: from.layer,
        ...(sameDielectric ? { straightPlaneDelayPs: minimumDelayPs * Math.sqrt(planeEr), planeEr } : {}) })
    }
    for (const ref of protection) {
      const known = /^C152024$/i.test(parts.get(ref)?.partNumber ?? '')
      addPath(ref, 'diode', padOn(ref, rail), padOn(ref, isGroundNet), 0, known ? { capacitancePf: 10 } : {})
    }
    for (const ref of capacitors) {
      const c = seriesValue(parts.get(ref))
      addPath(ref, 'capacitor', padOn(ref, rail), padOn(ref, isGroundNet), 0, { capacitancePf: c.value * 1e12 })
    }
    for (const path of indirect) {
      const feed = padOn(path.ref, rail), output = padOn(path.ref, path.rail)
      if (!feed || !output) continue
      const known = /^C883112$/i.test(parts.get(path.ref)?.partNumber ?? '')
      const values = path.capacitors.map(ref => seriesValue(parts.get(ref))?.value ?? 0)
      const capacitanceUf = values.reduce((a, b) => a + b, 0) * 1e6
      // The geometric lower bound follows the shortest pad-to-pad alternative via one of the capacitors.
      const candidates = path.capacitors.flatMap(ref => {
        const power = padOn(ref, path.rail), ground = padOn(ref, isGroundNet)
        if (!power || !ground || !points.length) return []
        const middle = mm(output.point, power.point)
        const length = Math.min(...points.map(point => mm(point, feed.point) + middle + mm(point, ground.point)))
        return [{ ref, ground, middle, length }]
      }).sort((a, b) => a.length - b.length)
      const closest = candidates[0]
      if (!closest) continue
      addPath(path.ref, 'indirect', feed, closest.ground, closest.middle, {
        viaRail: path.rail, capacitor: closest.ref, capacitanceUf, capacitors: path.capacitors,
        ...(known ? { dcResistanceOhms: [0.04, 0.27] } : {}),
      })
    }
  }
  return checks
}

export async function readUsbReturnPads(api, refs, nets, parts, railCache) {
  return (await Promise.all([...new Set(nets)].map(async net => {
    if (!railCache.has(net)) {
      railCache.set(net, api.pcb_Net.getAllPrimitivesByNet(net, ['Pad', 'ComponentPad']))
    }
    const items = await railCache.get(net)
    if (!Array.isArray(items)) throw new Error('未读到 ' + net + ' 焊盘。')
    return items.flatMap(item => {
      const ref = refs[item.parentId]
      const point = [item.center?.x, item.center?.y]
      const pins = parts.get(ref)?.pins
      return point.every(Number.isFinite) && pins?.some(pin => String(pin.number) === String(item.num) && pin.net === net) ?
        [{ ref, net, point, layer: item.layerId }] : []
    })
  }))).flat()
}

export function evaluateUsbReturnPaths(paths, frequencyMHz, edgePs) {
  return paths.map(path => ({
    ...path, edgeFraction: path.minimumDelayPs / edgePs, frequencyMHz,
    ...(Number.isFinite(path.capacitancePf) ?
      { idealCapacitiveReactanceOhms: 1e6 / (2 * Math.PI * frequencyMHz * path.capacitancePf) } : {}),
  }))
}
