import { branchAdmittance, prepare, twoPortAdmittance } from './hdmi-channel.mjs'
import { localizedLoads, referenceLine, returnGeometry, SPEED_OF_LIGHT, viaParts } from './channel-discontinuities.mjs'

const nextNode = (edge, node) => edge.a === node ? edge.b : edge.a
const identifiedPad = pad => pad.ref && !pad.open && !pad.esd && !pad.load && !pad.flowThrough && !pad.missingShunt
const samePad = (pad, expected) => pad.ref === expected.ref && pad.pin === expected.pin

function shortestPaths(start, links) {
  const distance = new Map(start.map(node => [node, 0]))
  const previous = new Map(), settled = new Set()
  while (settled.size < distance.size) {
    let current
    for (const node of distance.keys()) {
      if (!settled.has(node) && (current === undefined || distance.get(node) < distance.get(current))) current = node
    }
    settled.add(current)
    for (const link of links.get(current)) {
      const next = link.from === current ? link.to : link.from
      const length = distance.get(current) + link.length
      if (length >= (distance.get(next) ?? Infinity)) continue
      distance.set(next, length)
      previous.set(next, { from: current, link })
    }
  }
  return { distance, previous }
}

function modelLeg({ nodes, net, sink, extra, unmodeledPads = [] }, modelBranch) {
  const pads = nodes.flatMap(node => node.pads.map(pad => ({ node, pad })))
  const target = sink && pads.find(({ pad }) => samePad(pad, sink))
  if (sink && !target) throw new Error(`${net} 找不到活动触点 ${sink.ref}:${sink.pin}。`)
  const absent = sink?.openPins?.filter(contact => !pads.some(({ pad }) => pad.open && samePad(pad, contact))) ?? []
  if (absent.length) throw new Error(`${net} 找不到已接入铜线的闲置触点 ${absent.map(({ ref, pin }) => `${ref}:${pin}`).join('、')}。`)
  const ends = pads.filter(({ node, pad }) => identifiedPad(pad) && (node.edges.length === 1 || pad === target?.pad))
    .sort((a, b) => a.pad.ref.localeCompare(b.pad.ref))
  if (ends.length !== 2) {
    const found = ends.map(({ pad }) => `${pad.ref}:${pad.pin}`).join('、') || '无'
    throw new Error(`${net} 的活动端点无法确定（${found}）。共接的有源端需要确认启用状态和空闲端阻抗。`)
  }
  const series = ends.find(({ pad }) => /^(?:[RCL]|FB|CMC|FL)\d+$/i.test(pad.ref))
  if (series) throw new Error(`${net} 的分支网络延伸到串联器件 ${series.pad.ref}，需确认此器件另一侧的完整通道。`)
  if (target && ends[0].pad === target.pad) ends.reverse()
  const boundaries = nodes.filter(node => node.edges.length !== 2 || node.pads.length)
  const nodeIds = new Map(boundaries.map((node, i) => [node, i]))
  const traversed = new Set(), rawVias = new Set(), links = []
  for (const [from, index] of nodeIds) for (const first of from.edges) {
    if (traversed.has(first)) continue
    const steps = []
    let cursor = from, edge = first
    do {
      traversed.add(edge)
      const next = nextNode(edge, cursor)
      if (edge.via) {
        steps.push({ via: edge.via, fromLayer: cursor.layer, toLayer: next.layer })
        rawVias.add(edge.via)
      } else steps.push({ a: cursor.point, b: next.point, width: edge.width, length: edge.length, layer: cursor.layer })
      cursor = next
      edge = cursor.edges.find(item => item !== edge)
    } while (!nodeIds.has(cursor))
    links.push({ ...modelBranch(steps), from: index, to: nodeIds.get(cursor) })
  }
  const adjacency = new Map(boundaries.map((_, index) => [index, []]))
  for (const link of links) {
    adjacency.get(link.from).push(link)
    if (link.from !== link.to) adjacency.get(link.to).push(link)
  }
  const [start, finish] = ends.map(({ node }) => nodeIds.get(node))
  const { distance, previous } = shortestPaths([start], adjacency)
  if (distance.size !== boundaries.length || traversed.size !== nodes.reduce((sum, node) => sum + node.edges.length, 0) / 2) {
    throw new Error(`${net} 有未连通的走线或过孔。`)
  }
  if (!(distance.get(finish) > 0)) throw new Error(`${net} 的活动端点间缺少可建模的铜线长度。`)
  const main = [], mainNodes = [finish]
  for (let cursor = finish; cursor !== start;) {
    const { from, link } = previous.get(cursor)
    main.unshift({ link, forward: from === link.from })
    mainNodes.push(from)
    cursor = from
  }
  const mainLinks = new Set(main.map(({ link }) => link))
  const branches = links.filter(link => !mainLinks.has(link))
  const stubs = shortestPaths(mainNodes, adjacency)
  const loading = pads.flatMap(({ node, pad }) => {
    if (ends.some(item => item.pad === pad) || pad.flowThrough) return []
    if (!pad.open && !pad.esd && !pad.load) {
      extra.add(pad.ref || '未识别焊盘')
      if (!pad.missingShunt) unmodeledPads.push({ ref: pad.ref, pin: pad.pin, net, reason: 'model' })
      return []
    }
    const id = nodeIds.get(node)
    if (!pad.open) return [{ ...pad, node: id, at: distance.get(id), lengthMm: 0 }]
    let viaCount = 0
    for (let step = stubs.previous.get(id); step; step = stubs.previous.get(step.from)) {
      viaCount += step.link.lines.filter(line => line.via).length
    }
    return [{ ...pad, node: id, at: distance.get(id), lengthMm: stubs.distance.get(id), viaCount }]
  })
  return { net, starts: [start, finish], ends: ends.map(({ pad }) => pad), links, main, branches, loading, size: boundaries.length,
    length: distance.get(finish), rawVias, extra, loops: links.length - boundaries.length + 1,
    junctions: nodes.filter(node => node.edges.length > 2).length }
}

export function modelUsbNetwork(copper, modelBranch, height) {
  const legs = copper.map(item => modelLeg(item, modelBranch))
  const [p, n] = legs
  if (p.ends.some((pad, i) => pad.ref !== n.ends[i].ref) || p.ends[0].ref === p.ends[1].ref) {
    throw new Error('P/N 通道的活动触点无法对应到同一组端点。')
  }
  const vias = [...new Set(legs.flatMap(leg => [...leg.rawVias]))]
  if (vias.length && !(height > 0 && height < 10)) throw new Error('PCB 总板厚无法确认。')
  const referenceSpans = legs.flatMap(leg => leg.links.map(link => ({ marks: [], lines: link.lines.filter(line => !line.via) })))
  const topology = legs.map(({ net, loops, junctions, loading }) => ({ net, loops, junctions,
    inactiveContacts: loading.filter(pad => pad.open).map(({ ref, pin, lengthMm }) => ({ ref, pin, lengthMm })) }))
  return { network: { legs, returnPoints: vias.map(via => via.point) }, topology, referenceSpans, height,
    endpoints: p.ends.map((pad, i) => [pad, n.ends[i]].map(({ ref, pin }) => `${ref}:${pin}`)),
    loading: [...new Set(legs.flatMap(leg => [...leg.extra]))], unmodeledPads: copper.flatMap(leg => leg.unmodeledPads ?? []) }
}

const average = (a, b) => (a + b) / 2
const magnitude2 = ([re, im]) => re * re + im * im
const add = ([ar, ai], [br, bi]) => [ar + br, ai + bi]
const multiply = ([ar, ai], [br, bi]) => [ar * br - ai * bi, ar * bi + ai * br]
const scale = ([re, im], value) => [re * value, im * value]
const divide = (a, b) => scale(multiply(a, [b[0], -b[1]]), 1 / magnitude2(b))

function solve(matrix, rhs) {
  for (let col = 0; col < rhs.length; col++) {
    let pivot = col
    for (let row = col + 1; row < rhs.length; row++) {
      if (magnitude2(matrix[row][col]) > magnitude2(matrix[pivot][col])) pivot = row
    }
    if (!(magnitude2(matrix[pivot][col]) > 0)) throw new Error('铜线网络导纳矩阵不可解。')
    ;[matrix[col], matrix[pivot]] = [matrix[pivot], matrix[col]]
    ;[rhs[col], rhs[pivot]] = [rhs[pivot], rhs[col]]
    for (let row = col + 1; row < rhs.length; row++) {
      if (!magnitude2(matrix[row][col])) continue
      const factor = scale(divide(matrix[row][col], matrix[col][col]), -1)
      for (let i = col + 1; i < rhs.length; i++) matrix[row][i] = add(matrix[row][i], multiply(factor, matrix[col][i]))
      rhs[row] = add(rhs[row], multiply(factor, rhs[col]))
    }
  }
  for (let row = rhs.length - 1; row >= 0; row--) {
    for (let col = row + 1; col < rhs.length; col++) rhs[row] = add(rhs[row], scale(multiply(matrix[row][col], rhs[col]), -1))
    rhs[row] = divide(rhs[row], matrix[row][row])
  }
  return rhs
}

function legResponse(leg, frequency, sourceOhms, loadOhms, reverse) {
  const [source, sink] = reverse ? [...leg.starts].reverse() : leg.starts
  const matrix = Array.from({ length: leg.size }, () => Array.from({ length: leg.size }, () => [0, 0]))
  const addAt = (row, col, value) => { matrix[row][col] = add(matrix[row][col], value) }
  for (const { from, to, parts } of leg.links) {
    const [y11, y12, y22] = twoPortAdmittance(parts, frequency)
    addAt(from, from, y11)
    addAt(from, to, y12)
    addAt(to, from, y12)
    addAt(to, to, y22)
  }
  for (const { node, part } of leg.loads) addAt(node, node, branchAdmittance(part, frequency, 2 * Math.PI * frequency))
  addAt(source, source, [1 / sourceOhms, 0])
  addAt(sink, sink, [1 / loadOhms, 0])
  const rhs = Array.from({ length: leg.size }, (_, node) => [node === source ? 1 / sourceOhms : 0, 0])
  const voltage = solve(matrix, rhs)
  return { input: voltage[source], output: voltage[sink] }
}

export function usbNetworkResponse(legs, frequency, target, termination, reverse = false) {
  const source = (termination?.sourceOhms ?? target) / 2, load = (termination?.loadOhms ?? target) / 2
  const f = Math.max(0.001, frequency)
  const [p, n] = legs.map(leg => legResponse(leg, f, source, load, reverse))
  const received = scale(add(p.output, n.output), (1 + source / load) / 2)
  return { s11: add(add(p.input, n.input), [-1, 0]), s21: received }
}

export function prepareUsbNetwork(layout, scenario) {
  const legs = layout.network.legs.map(leg => {
    const linkModels = new Map(leg.links.map(link => [link, link.lines.map(line => {
      if (line.via) return { line, parts: viaParts(line.via, layout.height, line.section.er, scenario) }
      const adjusted = referenceLine(line, scenario)
      const cross = returnGeometry(adjusted, scenario.stress, scenario.adjacentPower, scenario.modeledRails)
      return { line, parts: [{ type: 'line', length: line.length, z0: cross.ohms * cross.multiplier,
        td: Math.sqrt(cross.effectiveEr) * 1e-3 / SPEED_OF_LIGHT, er: adjusted.section.er, effectiveEr: cross.effectiveEr,
        width: line.width * 1e-3, thickness: adjusted.section.thickness * 1e-3 }] }
    })]))
    const loads = leg.loading.map(mark => ({ node: mark.node, ...localizedLoads({ marks: [mark] }, false, scenario.stress,
      { height: layout.height, scenario })[0],
      lengthMm: mark.lengthMm, ...(mark.open ? { viaCount: mark.viaCount } : {}) }))
    const pad = (node, pf) => ({ node, part: { c: 0, r: 0, pad: pf * 1e-12, lines: [], factor: 1 } })
    const main = leg.main.flatMap(({ link, forward }) => {
      const physical = linkModels.get(link).filter(({ line }) => !line.via).map(({ line, parts }) => ({ line, part: parts[0] }))
      return forward ? physical : physical.reverse()
    })
    return { ...leg, links: leg.links.map(link => ({ from: link.from, to: link.to,
      parts: prepare(linkModels.get(link).flatMap(item => item.parts), scenario, 1) })),
      loads: [...loads, pad(leg.starts[0], scenario.stress ? 0.60 : 0.24), pad(leg.starts[1], scenario.stress ? 1.0 : 0.34)],
      displayLoads: loads.map(({ part, node, ...load }) => load), main,
      delay: main.reduce((total, { part }) => total + part.length * part.td, 0) }
  })
  const [p, n] = legs
  const lengthMm = average(p.length, n.length)
  let startMm = 0
  const sections = p.main.map(({ line, part }) => {
    const length = line.length * lengthMm / p.length
    const section = { startMm, lengthMm: length, ohms: line.ground ? 2 * part.z0 : null,
      layer: line.layer, reference: line.section.reference, net: line.ref, lateralMm: line.lateral }
    startMm += length
    return section
  })
  return { legs, sections, lengthMm, delay: average(p.delay, n.delay), skew: p.delay - n.delay,
    loading: legs.flatMap(leg => leg.displayLoads) }
}

export function usbNetworkCoverage({ legs }) {
  const totals = { openingMm: 0, unresolvedMm: 0, branchOpeningMm: 0, branchUnresolvedMm: 0 }
  for (const leg of legs) {
    for (const { link } of leg.main) for (const line of link.lines) {
      if (line.via || line.ground) continue
      totals.openingMm += line.length / legs.length
      if (line.lateral == null) totals.unresolvedMm += line.length / legs.length
    }
    for (const link of leg.branches) for (const line of link.lines) {
      if (line.via || line.ground) continue
      totals.branchOpeningMm += line.length / legs.length
      if (line.lateral == null) totals.branchUnresolvedMm += line.length / legs.length
    }
  }
  return totals
}
