import { arcTracks, copperPolygon, MIL } from './hdmi-layout.mjs'
import { isGroundNet, seriesValue } from './signal-components.mjs'

const copperResistivity = 1.72e-8
const permeability = 4e-7 * Math.PI
const permittivity = 8.854e-12
const units = { mm: 1, mil: MIL, um: 0.001, 'μm': 0.001, 'µm': 0.001, in: 25.4, inch: 25.4 }
const pointOf = center => [center?.x, center?.y]

export async function readUsbMeshCopper(api, names, cache) {
  return new Map(await Promise.all([...new Set(names)].map(async name => {
    if (!cache.has(name)) cache.set(name, api.pcb_Net.getAllPrimitivesByNet(name,
      ['Fill', 'Pad', 'ComponentPad', 'Via', 'Arc', 'Line']))
    const rows = await cache.get(name)
    if (!Array.isArray(rows)) throw new Error(`未读到 ${name} 的铜形。`)
    return [name, rows]
  })))
}

// A scanline retains the holes in poured copper. Standalone fill paths are separate islands.
export function fillPolygon(grid, raster, paths) {
  if (!paths.length) return
  const { x, y, pitch, wide, high } = grid
  const low = Math.max(0, Math.ceil((Math.min(...paths.map(p => p.bounds[1])) - y) / pitch))
  const end = Math.min(high - 1, Math.floor((Math.max(...paths.map(p => p.bounds[3])) - y) / pitch))
  for (let row = low; row <= end; row++) {
    const py = y + row * pitch, edges = []
    for (const { xy, bounds } of paths) {
      if (py < bounds[1] || py >= bounds[3]) continue
      for (let i = 0, j = xy.length - 1; i < xy.length; j = i++) {
        const [a, b] = xy[i], [c, d] = xy[j]
        if ((b > py) !== (d > py)) edges.push(a + (c - a) * (py - b) / (d - b))
      }
    }
    edges.sort((a, b) => a - b)
    for (let i = 0; i + 1 < edges.length; i += 2) {
      const start = Math.max(0, Math.ceil((edges[i] - x) / pitch))
      const finish = Math.min(wide, Math.ceil((edges[i + 1] - x) / pitch))
      if (finish > start) raster.fill(1, row * wide + start, row * wide + finish)
    }
  }
}

function paint(grid, raster, a, b, radius, hit) {
  if (![...a, ...b, radius].every(Number.isFinite) || radius <= 0) return
  const { x, y, pitch, wide, high } = grid
  const left = Math.max(0, Math.ceil((Math.min(a[0], b[0]) - radius - x) / pitch))
  const right = Math.min(wide - 1, Math.floor((Math.max(a[0], b[0]) + radius - x) / pitch))
  const top = Math.max(0, Math.ceil((Math.min(a[1], b[1]) - radius - y) / pitch))
  const bottom = Math.min(high - 1, Math.floor((Math.max(a[1], b[1]) + radius - y) / pitch))
  for (let j = top; j <= bottom; j++) {
    for (let i = left; i <= right; i++) {
      if (hit(x + i * pitch, y + j * pitch)) {
        if (raster.mark) raster.mark(j * wide + i)
        else raster[j * wide + i] = 1
      }
    }
  }
}

export function paintStroke(grid, raster, a, b, width) {
  const radius = width / 2, dx = b[0] - a[0], dy = b[1] - a[1]
  const lengthSquared = dx * dx + dy * dy
  paint(grid, raster, a, b, radius, (x, y) => {
    const t = lengthSquared ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / lengthSquared)) : 0
    return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) <= radius
  })
}

export function paintPad(grid, raster, pad) {
  const [shape, values, width] = pad.defaultPadShapeAspect ?? []
  const [a, b] = (Array.isArray(values) ? values : [values, width]).map(value => value / 2)
  const point = pointOf(pad.center)
  const angle = (pad.rotation ?? pad.rotate ?? 0) * Math.PI / 180
  const cosine = Math.cos(angle), sine = Math.sin(angle)
  paint(grid, raster, point, point, Math.hypot(a, b), (x, y) => {
    const u = Math.abs((x - point[0]) * cosine + (y - point[1]) * sine)
    const v = Math.abs((y - point[1]) * cosine - (x - point[0]) * sine)
    if (/rect/i.test(shape)) return u <= a && v <= b
    return Math.hypot(Math.max(0, u - Math.max(0, a - b)), Math.max(0, v - Math.max(0, b - a))) <= Math.min(a, b)
  })
}

function dielectricLayers(stackup, groundLayerId) {
  const scale = units[String(stackup.unit).trim().toLowerCase()]
  const origin = stackup.layers.findIndex(layer => layer.layerId === groundLayerId && layer.kind === 'copper')
  if (!scale || origin < 0) throw new Error('缺可核对的接地层叠。')
  return stackup.layers.flatMap((layer, i) => {
    if (layer.kind !== 'copper' || i === origin) return []
    const start = Math.min(i, origin), end = Math.max(i, origin)
    const dielectric = stackup.layers.slice(start + 1, end).filter(row => row.kind === 'dielectric')
    if (!dielectric.length || dielectric.some(row => !(row.thickness > 0 && row.permittivity >= 1))) return []
    const height = dielectric.reduce((sum, row) => sum + row.thickness, 0) * scale * 1e-3
    const effective = dielectric.reduce((sum, row) => sum + row.thickness / row.permittivity, 0) * scale * 1e-3
    const thickness = layer.thickness * scale * 1e-3
    if (!(thickness > 0)) return []
    return [{ id: layer.layerId, index: i, height, thickness, r: copperResistivity / thickness,
      l: permeability * height, c: permittivity / effective }]
  })
}

function makeGrid(points, resolutionMm) {
  const pitch = resolutionMm / MIL, border = 10 / MIL
  const x = Math.min(...points.map(p => p[0])) - border
  const y = Math.min(...points.map(p => p[1])) - border
  const wide = Math.ceil((Math.max(...points.map(p => p[0])) + border - x) / pitch)
  const high = Math.ceil((Math.max(...points.map(p => p[1])) + border - y) / pitch)
  if (!(wide * high > 0) || wide * high > 500000) throw new Error('回流铜形超出本次网格范围。')
  return { x, y, wide, high, pitch, tile: Math.max(2, Math.round(2.6 / resolutionMm)), resolutionMm }
}

export function makeSections(grid, raster, ground, layer, nodes, links) {
  const { wide, high, tile, resolutionMm } = grid
  const labels = new Int32Array(raster.length).fill(-1)
  const local = grid.local
  const tileX = i => local ? local.x[i] : Math.floor(i % wide / tile)
  const tileY = i => local ? local.y[i] : Math.floor(Math.floor(i / wide) / tile)
  const neighbors = i => [i % wide > 0 ? i - 1 : -1, i % wide < wide - 1 ? i + 1 : -1, i - wide, i + wide]
  const area = (resolutionMm / 1000) ** 2
  for (let i = 0; i < raster.length; i++) {
    if (!raster[i] || labels[i] >= 0) continue
    const id = nodes.length, x = tileX(i), y = tileY(i)
    const queue = [i]
    let overlap = 0
    labels[i] = id
    for (let j = 0; j < queue.length; j++) {
      const from = queue[j]
      overlap += ground[from]
      for (const next of neighbors(from)) {
        if (!raster[next] || labels[next] >= 0 || tileX(next) !== x || tileY(next) !== y) continue
        labels[next] = id
        queue.push(next)
      }
    }
    nodes.push({ x, y, cap: area * overlap * layer.c, ...(local ? { size: local.size[i] } : {}) })
  }
  const faces = new Map()
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] < 0) continue
    const a = labels[i]
    for (const j of [i % wide < wide - 1 ? i + 1 : -1, i + wide]) {
      const b = labels[j]
      if (!(b >= 0) || a === b) continue
      const lo = Math.min(a, b), hi = Math.max(a, b), key = lo * nodes.length + hi
      const face = faces.get(key)
      if (face) face.count++
      else faces.set(key, { a: lo, b: hi, count: 1 })
    }
  }
  for (const { a, b, count } of faces.values()) {
    const squares = (local ? (nodes[a].size+nodes[b].size)/2 : tile) / count
    links.push({ a, b, r: squares * layer.r, l: squares * layer.l, skin: squares })
  }
  return labels
}

export function nearestLabel(grid, labels, point, radius) {
  const { x, y, wide, high, pitch } = grid
  const c = Math.round((point[0] - x) / pitch), r = Math.round((point[1] - y) / pitch)
  const cells = Math.ceil(radius / pitch)
  let matched = -1, best = radius + 1e-8
  for (let j = Math.max(0, r - cells); j <= Math.min(high - 1, r + cells); j++) {
    for (let i = Math.max(0, c - cells); i <= Math.min(wide - 1, c + cells); i++) {
      const id = labels[j * wide + i]
      if (id < 0) continue
      const d = Math.hypot(x + i * pitch - point[0], y + j * pitch - point[1])
      if (d >= best) continue
      best = d
      matched = id
    }
  }
  return matched
}

function connectedNetwork(nodes, links, ports, terms) {
  const adjacent = nodes.map(() => [])
  for (const { a, b } of links) { adjacent[a].push(b); adjacent[b].push(a) }
  const connected = new Set(ports.map(port => port.node)), queue = [...connected]
  for (let i = 0; i < queue.length; i++) {
    for (const b of adjacent[queue[i]]) {
      if (connected.has(b)) continue
      connected.add(b)
      queue.push(b)
    }
  }
  if (!terms.length || terms.some(term => !connected.has(term.a) || term.b >= 0 && !connected.has(term.b))) {
    throw new Error('网格未连通到全部回流器件焊盘。')
  }
  // Keep neighboring cells close in the matrix to limit the elimination bandwidth.
  const order = queue.sort((a, b) => nodes[a].x - nodes[b].x || nodes[a].y - nodes[b].y || a - b)
  const ids = new Map(order.map((id, i) => [id, i]))
  const remap = item => ({ ...item, a: ids.get(item.a), b: item.b < 0 ? -1 : ids.get(item.b) })
  const elements = links.filter(link => connected.has(link.a)).map(remap)
  const caps = order.map(id => nodes[id].cap)
  if (!caps.some(cap => cap > 0)) throw new Error('回流铜形与地参考层没有可定位的重叠。')
  if (order.length > 700) throw new Error('回流网格超出当前求解范围。')
  return { caps, elements, ports: ports.map(port => ({ key: port.key, node: ids.get(port.node) })), terms: terms.map(remap) }
}

function meshAtResolution({ stackup, groundLayerId, planeFor, copper, ports, terminals }, resolutionMm) {
  const grid = makeGrid([...ports.map(port => port.point), ...terminals.flatMap(term => [term.first.point, ...(term.second ? [term.second.point] : [])])],
    resolutionMm)
  const blank = () => new Uint8Array(grid.wide * grid.high)
  const ground = blank()
  for (const plane of planeFor(groundLayerId).filter(plane => isGroundNet(plane.net))) fillPolygon(grid, ground, plane.paths)
  if (!ground.includes(1)) throw new Error('回流窗口内未找到地参考铜。')
  const layers = dielectricLayers(stackup, groundLayerId)
  const groundIndex = stackup.layers.findIndex(layer => layer.layerId === groundLayerId)
  const nodes = [], links = [], labels = new Map()
  const labelFor = (net, layer) => labels.get(net + ':' + layer)
  for (const [net, rows] of copper) {
    for (const layer of layers) {
      const raster = blank()
      for (const plane of planeFor(layer.id).filter(plane => plane.net === net)) fillPolygon(grid, raster, plane.paths)
      for (const row of rows.filter(row => row.layerId === layer.id)) {
        if (row.pcbItemPrimitiveType === 'Polygon' && row.type === 'Fill Region') {
          for (const path of row.pathString ?? []) fillPolygon(grid, raster, [copperPolygon(path, 1)])
        }
        if (row.pcbItemPrimitiveType === 'Track') paintStroke(grid, raster, [row.startX, row.startY], [row.endX, row.endY], row.width)
        if (row.pcbItemPrimitiveType === 'ArcTrack') {
          for (const { a, b, width } of arcTracks(row)) paintStroke(grid, raster, a, b, width)
        }
        if (['Pad', 'ComponentPad'].includes(row.pcbItemPrimitiveType)) paintPad(grid, raster, row)
      }
      labels.set(net + ':' + layer.id, makeSections(grid, raster, ground, layer, nodes, links))
    }
    for (const via of rows.filter(row => row.pcbItemPrimitiveType === 'Via')) {
      const start = stackup.layers.findIndex(layer => layer.layerId === via.startLayer)
      const end = stackup.layers.findIndex(layer => layer.layerId === via.endLayer)
      if (start < 0 || end < 0 || !(via.holeRadius > 0)) continue
      const point = pointOf(via.center)
      const reaches = layers.filter(layer => layer.index >= Math.min(start, end) && layer.index <= Math.max(start, end) &&
          !via.unusedInnerLayers?.includes(layer.id))
        .map(layer => ({ layer, node: nearestLabel(grid, labelFor(net, layer.id), point, via.radius + grid.pitch / 2) }))
        .filter(item => item.node >= 0)
      for (let i = 1; i < reaches.length; i++) {
        const { layer: first, node: a } = reaches[i - 1], { layer: second, node: b } = reaches[i]
        const separation = (first.index - groundIndex) * (second.index - groundIndex) < 0 ?
          first.height + second.height : Math.abs(first.height - second.height)
        const diameter = 2 * via.holeRadius * MIL / 1000
        const l = permeability / (2 * Math.PI) * separation * (Math.log1p(4 * separation / diameter) + 1)
        links.push({ a, b, r: copperResistivity * separation / (Math.PI * diameter * 25e-6), l })
      }
    }
  }
  const locate = ({ net, layer, point }, radius) => {
    const labels = labelFor(net, layer)
    return labels ? nearestLabel(grid, labels, point, radius) : -1
  }
  const mappedPorts = ports.map(port => ({ ...port, node: locate(port, 1.2 / MIL) }))
  if (mappedPorts.some(port => port.node < 0)) throw new Error('换层点附近未找到对应的电源参考铜。')
  const terms = terminals.map(term => ({ ...term, a: locate(term.first, 0.30 / MIL), b: term.second ? locate(term.second, 0.30 / MIL) : -1 }))
  if (terms.some(term => term.a < 0 || term.second && term.b < 0)) throw new Error('回流器件焊盘未匹配到铜形。')
  const connected = connectedNetwork(nodes, [...links, ...terms.filter(term => term.b >= 0).map(term => ({
    a: term.a, b: term.b, r: 0, l: 0, component: true,
  }))], mappedPorts, terms)
  connected.elements = connected.elements.filter(item => !item.component)
  return { ...connected, resolutionMm }
}

export function meshUsbReturn(input) {
  try { return meshAtResolution(input, 0.22) }
  catch { return meshAtResolution(input, 0.12) }
}

export function meshTerminals(reference, parts, pads, partModels) {
  const { rail, capacitors, protection, indirect } = reference
  const pad = (ref, net) => {
    const matches = pads.filter(item => item.ref === ref && (typeof net === 'function' ? net(item.net) : item.net === net))
    if (matches.length !== 1) throw new Error(`缺 ${ref} 的回流焊盘位置。`)
    return matches[0]
  }
  const capacitance = (ref, net) => {
    const value = seriesValue(parts.get(ref))
    if (!(value?.type === 'Cs' && value.value > 0)) throw new Error(`缺 ${ref} 的去耦电容值。`)
    pad(ref, isGroundNet)
    return { ref, first: pad(ref, net), c: value.value, type: 'cap' }
  }
  const terms = capacitors.map(ref => capacitance(ref, rail))
  for (const ref of protection) {
    const diodePf = /^C152024$/i.test(parts.get(ref)?.partNumber ?? '') ? 10 : partModels?.get(ref)?.pf?.[0]
    if (!(diodePf > 0)) throw new Error(`缺 ${ref} 的结电容。`)
    pad(ref, isGroundNet)
    terms.push({ ref, first: pad(ref, rail), c: diodePf * 1e-12, type: 'diode' })
  }
  for (const path of indirect) {
    if (!/^C883112$/i.test(parts.get(path.ref)?.partNumber ?? '')) throw new Error(`缺 ${path.ref} 的高频馈电模型。`)
    terms.push({ ref: path.ref, first: pad(path.ref, rail), second: pad(path.ref, path.rail), type: 'feed' })
    terms.push(...path.capacitors.map(ref => capacitance(ref, path.rail)))
  }
  if (!terms.length) throw new Error('缺能核对的电源到地回流器件。')
  return [...new Map(terms.map(term => [term.ref, term])).values()]
}
