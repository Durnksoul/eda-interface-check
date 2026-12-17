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
      const decoupling = path.capacitors.map(ref => ({ ref, capacitanceF: seriesValue(parts.get(ref))?.value }))
      const capacitanceUf = decoupling.reduce((sum, item) => sum + (item.capacitanceF ?? 0), 0) * 1e6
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
        viaRail: path.rail, capacitor: closest.ref, capacitanceUf, capacitors: path.capacitors, decoupling,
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

// Pad-level sensitivity scenarios. Values below are assumptions, in ohms and nH.
const padCases = [
  { name: 'low', diode: [0.05, 0.25], cap: [0.02, 0.5], feedL: 0.5 },
  { name: 'high', diode: [0.25, 0.75], cap: [0.10, 2], feedL: 3 },
]

function parallel(impedances) {
  const [g, b] = impedances.reduce(([sumG, sumB], [r, x]) => {
    const magnitudeSquared = r * r + x * x
    return [sumG + r / magnitudeSquared, sumB - x / magnitudeSquared]
  }, [0, 0])
  const magnitudeSquared = g * g + b * b
  return [g / magnitudeSquared, -b / magnitudeSquared]
}

function padImpedance(path, scenario, omega) {
  const rlc = (capacitanceF, [r, inductanceNh]) => [r, omega * inductanceNh * 1e-9 - 1 / (omega * capacitanceF)]
  if (path.capacitancePf > 0) {
    return rlc(path.capacitancePf * 1e-12, path.type === 'diode' ? scenario.diode : scenario.cap)
  }
  if (path.type !== 'indirect' || path.dcResistanceOhms?.length !== 2 || !path.dcResistanceOhms.every(Number.isFinite) ||
      !path.decoupling?.length || !path.decoupling.every(item => item.capacitanceF > 0)) return null
  const [r, x] = parallel(path.decoupling.map(item => rlc(item.capacitanceF, scenario.cap)))
  const resistance = path.dcResistanceOhms[scenario.name === 'low' ? 0 : 1]
  return [r + resistance, x + omega * scenario.feedL * 1e-9]
}

export function estimateUsbReturnPadNetwork(paths, frequencyMHz, edgePs) {
  const byRail = new Map()
  for (const path of paths) {
    if (!byRail.has(path.rail)) byRail.set(path.rail, [])
    byRail.get(path.rail).push(path)
  }
  return [...byRail].map(([rail, branches]) => ({
    rail,
    scenarios: padCases,
    samples: [...new Set([frequencyMHz, Math.round(350000 / edgePs)])].map(frequency => {
      const omega = 2 * Math.PI * frequency * 1e6
      const cases = padCases.map(scenario => {
        const modeled = new Map(branches.flatMap(branch => {
          const impedance = padImpedance(branch, scenario, omega)
          return impedance ? [[branch.ref, impedance]] : []
        }))
        return { scenario: scenario.name, branches: [...modeled].map(([ref, [r, x]]) => ({
          ref, magnitudeOhms: Math.hypot(r, x),
        })), parallelOhms: modeled.size ? Math.hypot(...parallel([...modeled.values()])) : null }
      })
      return { frequencyMHz: frequency, cases }
    }),
  }))
}
