import { currentBoard } from './pcb-board.mjs'
import { MIL, indexReferencePlanes, nearVia, readBoardGeometry, readSide, sampleSpan } from './hdmi-layout.mjs'
import { readSection } from './microstrip.mjs'
import { collectSpanMarks, readCopperPath } from './signal-route.mjs'
import { isGroundNet, isSupply, routeConditions, seriesValue } from './signal-components.mjs'
import { isPowerReference } from './channel-discontinuities.mjs'
import { inspectUsbReturnPaths, readUsbReturnPads } from './usb-return-path.mjs'

const positive = value => Number.isFinite(value) && value > 0
const endpointKey = terminal => terminal.ref + ':' + terminal.pin

function usbPowerReferences(spans, parts) {
  const lines = spans.flatMap(span => [...span.lines, ...span.marks.flatMap(mark => mark.branch?.lines ?? [])])
  const rails = [...new Set(lines.filter(line => isPowerReference(line.ref)).map(line => line.ref))]
  const twoPinParts = [...parts.values()].filter(part => part.pins.length === 2)
    .map(part => ({ ...part, nets: part.pins.map(pin => pin.net) }))
  const caps = rail => twoPinParts.filter(part => part.nets.includes(rail) && part.nets.some(isGroundNet) &&
    seriesValue(part)?.type === 'Cs').map(part => part.ref)
  return rails.map(rail => {
    const layerId = lines.find(line => line.ref === rail).section.referenceId
    const groundLayerId = lines.find(line => line.ground && line.section.referenceId !== layerId)?.section.referenceId
    return {
      rail, layerId, groundLayerId,
      capacitors: caps(rail),
      protection: twoPinParts.filter(part => part.nets.includes(rail) && part.nets.some(isGroundNet) &&
        /^D\d+$/i.test(part.ref)).map(part => part.ref),
      indirect: twoPinParts.filter(part => part.nets.includes(rail) && /^(?:FB|F|L)\d+$/i.test(part.ref))
        .map(part => {
          const other = part.nets.find(net => net !== rail && isPowerReference(net))
          return other && { ref: part.ref, rail: other, capacitors: caps(other) }
        }).filter(path => path?.capacitors.length),
    }
  })
}

function reversePath(steps) {
  return [...steps].reverse().map(step => step.a ? { ...step, a: step.b, b: step.a, startMarks: step.endMarks, endMarks: step.startMarks } : step)
}

async function traceConductor(initialNet, read, parts) {
  const segment = await read(initialNet)
  const visited = new Set([initialNet])
  const extra = new Set(segment.extra)
  async function follow(start) {
    const steps = []
    let terminal = start
    let net = initialNet
    while (true) {
      const part = parts.get(terminal.ref)
      if (!part || !/^[RC]\d+$/i.test(part.ref)) break
      const pins = part.pins
      const other = pins.find(pin => String(pin.number) !== terminal.pin)
      const model = seriesValue(part)
      if (pins.length !== 2 || !pins.some(pin => pin.net === net && String(pin.number) === terminal.pin) ||
          !other || !model || !Number.isFinite(model.value) || (model.type === 'Cs' && model.value <= 0) ||
          isSupply(other.net)) {
        throw new Error(`无法确认 ${part.ref} 后的走线或串联元件参数。`)
      }
      if (visited.has(other.net) || visited.size >= 7) throw new Error('串联走线路径有环路或超出可追踪范围。')
      visited.add(other.net)
      const next = await read(other.net)
      const index = next.terminals.findIndex(item => item.ref === part.ref && item.pin === String(other.number))
      if (index < 0 || next.terminals[index].layer !== terminal.layer) throw new Error(`无法接续 ${part.ref} 两侧的 PCB 焊盘。`)
      steps.push({ series: { ...model, ref: part.ref } }, ...(index === 0 ? next.steps : reversePath(next.steps)))
      for (const ref of next.extra) extra.add(ref)
      terminal = next.terminals[1 - index]
      net = other.net
    }
    return { steps, terminal }
  }
  const left = await follow(segment.terminals[0])
  const right = await follow(segment.terminals[1])
  return { steps: [...reversePath(left.steps), ...segment.steps, ...right.steps],
    from: left.terminal, to: right.terminal, extra: [...extra] }
}

function divideRoute({ steps }) {
  const blocks = [[]]
  const joints = []
  for (const step of steps) {
    if (step.via || step.series) {
      joints.push(step)
      blocks.push([])
    } else blocks.at(-1).push(step)
  }
  return { blocks, joints }
}

export async function readSignalLayout(api, snapshot, candidate, geometryPromise) {
  await currentBoard(api, snapshot.board)
  if (!snapshot.candidates.includes(candidate)) throw new Error('当前 PCB 没有匹配的信号。')
  const geometry = await (geometryPromise ?? readBoardGeometry(api))
  const parts = new Map(snapshot.components.map(part => [part.ref, part]))
  const sides = new Map()
  const returnPads = new Map(), returnPlanes = new Map()
  const planeFor = id => {
    if (!returnPlanes.has(id)) returnPlanes.set(id, indexReferencePlanes(geometry.planes, [{ referenceId: id }]))
    return returnPlanes.get(id)
  }
  async function readLayout(sinks) {
    const paths = new Map()
    const read = net => {
      if (!sides.has(net)) sides.set(net, readSide(api, net, true))
      if (!paths.has(net)) paths.set(net, sides.get(net).then(side => readCopperPath(side, geometry.refs, parts, sinks?.get(net))))
      return paths.get(net)
    }
    const conductors = await Promise.all(candidate.nets.map(net => traceConductor(net, read, parts)))
    const layout = modelSignalLayout(conductors, geometry, parts, candidate)
    if (layout.powerReferences?.length) {
      const returnPoints = new Set()
      for (const step of conductors.flatMap(item => item.steps)) {
        if (step.via) returnPoints.add(step.via.point)
        for (const mark of [...(step.startMarks ?? []), ...(step.endMarks ?? [])]) {
          for (const line of mark.lines) if (line.via) returnPoints.add(line.via.point)
        }
      }
      if (!returnPoints.size) return layout
      try {
        const railNames = layout.powerReferences.flatMap(({ rail, indirect }) => [rail, ...indirect.map(item => item.rail)])
        const evidenceRefs = new Set(layout.powerReferences.flatMap(item => [...item.capacitors, ...item.protection,
          ...item.indirect.flatMap(path => [path.ref, ...path.capacitors])]))
        const evidenceParts = new Map([...evidenceRefs].map(ref => [ref, parts.get(ref)]))
        const groundNames = [...evidenceParts.values()].flatMap(part => part.pins.map(pin => pin.net).filter(isGroundNet))
        if (groundNames.length) {
          const pads = await readUsbReturnPads(api, geometry.refs, [...railNames, ...groundNames], evidenceParts, returnPads)
          layout.usbReturnPaths = inspectUsbReturnPaths(layout.powerReferences, [...returnPoints], evidenceParts,
            pads, planeFor, geometry.stackup)
        }
      } catch (error) {
        layout.usbReturnPathDetail = String(error?.message || error)
      }
    }
    return layout
  }
  let result
  if (candidate.protocol === 'usb2' && candidate.typeC) {
    const orientations = await Promise.all(['A', 'B'].map(async orientation => {
      const inactive = orientation === 'A' ? 'B' : 'A'
      const sinks = new Map(candidate.nets.map((net, i) => [net, {
        ref: candidate.typeC, pin: orientation + (6 + i), openPin: inactive + (6 + i),
      }]))
      try {
        return { orientation, layout: await readLayout(sinks) }
      } catch (error) {
        return { orientation, detail: String(error?.message || error) }
      }
    }))
    result = { orientations }
  } else result = await readLayout()
  await currentBoard(api, snapshot.board)
  return result
}

function modelSignalLayout(conductors, geometry, parts, candidate) {
  const { stackup, planes, grounds } = geometry
  const [first, second] = conductors
  if (candidate.protocol === 'rgmii' && candidate.role !== 'reference') {
    const phy = terminal => /RTL82|KSZ|DP83|LAN8|88E|YT85|PHY/i.test(parts.get(terminal.ref)?.model ?? '')
    if (phy(first.from) !== phy(first.to) && phy(first.from) === /(?:^|[_-])TX/i.test(candidate.id)) {
      first.steps = reversePath(first.steps)
      ;[first.from, first.to] = [first.to, first.from]
    }
  }
  if (second && first.from.ref === second.to.ref && first.to.ref === second.from.ref) {
    second.steps = reversePath(second.steps)
    ;[second.from, second.to] = [second.to, second.from]
  }
  if (second && (first.from.ref !== second.from.ref || first.to.ref !== second.to.ref ||
      first.from.ref === first.to.ref)) throw new Error('P/N 未连接到同一对独立端点器件。')
  const endpoints = [conductors.map(item => endpointKey(item.from)), conductors.map(item => endpointKey(item.to))]
  const routes = conductors.map(divideRoute)
  const layers = routes[0].blocks.map(block => block[0]?.layer)
  if (routes.some(route => route.blocks.length !== layers.length ||
      route.blocks.some((block, i) => !block.length || block.some(line => line.layer !== layers[i])) ||
      route.joints.some((joint, i) => Boolean(joint.via) !== Boolean(routes[0].joints[i].via) ||
        joint.series?.type !== routes[0].joints[i].series?.type))) {
    throw new Error('信号走线的换层或串联器件拓扑无法对齐。')
  }
  const byLayer = new Map()
  function sectionFor(layer) {
    if (!byLayer.has(layer)) {
      const section = readSection(stackup, layer)
      if (!(positive(section.height) && positive(section.thickness) && section.er >= 1)) {
        throw new Error('实际叠层缺少可用的介质厚度、铜厚或介电常数。')
      }
      byLayer.set(layer, section)
    }
    return byLayer.get(layer)
  }
  const sections = layers.map(sectionFor)
  const references = new Map()
  const referenceFor = section => {
    if (!references.has(section.referenceId)) references.set(section.referenceId, indexReferencePlanes(planes, [section]))
    return references.get(section.referenceId)
  }
  function viaModel(vias, from, to) {
    const byReference = [...new Set([from, to].map(section => section.referenceId))]
      .map(id => nearVia(vias, references.get(id), grounds))
    const clearances = byReference.map(model => model.antipad).filter(value => value !== null)
    return { ...byReference[0], antipad: clearances.length ? Math.min(...clearances) : null,
      incompleteClearance: clearances.length !== byReference.length }
  }
  function modelBranch(steps) {
    const { blocks, joints } = divideRoute({ steps })
    const lines = []
    let length = 0
    for (const [i, block] of blocks.entries()) {
      if (block.length) {
        const section = sectionFor(block[0].layer)
        const span = sampleSpan([block], section, referenceFor(section))
        length += span.length
        lines.push(...span.lines)
      }
      const joint = joints[i]
      if (joint?.via) {
        const from = sectionFor(joint.fromLayer), to = sectionFor(joint.toLayer)
        referenceFor(from)
        referenceFor(to)
        lines.push({ via: viaModel([joint.via], from, to), section: from })
      }
    }
    return { lines, length }
  }
  const spans = sections.map((section, i) => {
    const reference = referenceFor(section)
    const blocks = routes.map(route => route.blocks[i])
    const span = { ...sampleSpan(blocks, section, reference), layer: layers[i], section }
    return { ...span, marks: collectSpanMarks(blocks, span, reference, sampleSpan, modelBranch) }
  })
  const joints = routes[0].joints.map((joint, i) => {
    if (joint.via) {
      const vias = routes.map(route => route.joints[i].via)
      return { via: viaModel(vias, sections[i], sections[i + 1]) }
    }
    const series = routes.map(route => route.joints[i].series)
    const mismatched = series.length === 2 && series[0].value !== series[1].value
    return { series, mismatched }
  })
  const scale = { mm: 1, mil: MIL, um: 0.001, 'μm': 0.001, 'µm': 0.001, in: 25.4, inch: 25.4 }[String(stackup.unit).toLowerCase().trim()]
  const height = stackup.totalThickness * scale
  const hasVia = joints.some(joint => joint.via) ||
    spans.some(span => span.marks.some(mark => mark.branch?.lines.some(line => line.via)))
  if (hasVia && !(positive(height) && height < 10)) throw new Error('PCB 总板厚无法确认。')
  const loading = [...new Set(conductors.flatMap(item => item.extra))]
  const sharedSataWithoutEndpoint = candidate.protocol === 'sata' && candidate.shared &&
    ![first.from, first.to].some(item => /\bSATA\b/i.test(parts.get(item.ref)?.model ?? ''))
  return { spans, joints, height, endpoints, loading, sharedSataWithoutEndpoint,
    ...(candidate.protocol === 'usb2' ? { powerReferences: usbPowerReferences(spans, parts) } : {}),
    ...routeConditions(candidate, [first.from.ref, first.to.ref], parts) }
}
