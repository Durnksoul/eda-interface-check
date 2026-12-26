import { currentBoard } from './pcb-board.mjs'
import { MIL, checkViaReturn, indexReferencePlanes, nearVia, planeAt, readBoardGeometry, readCachedSide, sampleSpan } from './hdmi-layout.mjs'
import { channelSection, sectionReferences, stackScale } from './stackup-channel.mjs'
import { collectSpanMarks, CopperNetworkError, readCopperGraph, readCopperPath } from './signal-route.mjs'
import { isGroundNet, isSupply, routeConditions, seriesValue } from './signal-components.mjs'
import { isPowerReference } from './channel-discontinuities.mjs'
import { inspectUsbReturnPaths, readUsbReturnPads } from './usb-return-path.mjs'
import { modelUsbNetwork } from './usb2-network.mjs'
import { readPartModels } from './part-model-library.mjs'
import { meshTerminals, meshUsbReturn, readUsbMeshCopper } from './usb-return-mesh.mjs'

const positive = value => Number.isFinite(value) && value > 0
const endpointKey = terminal => terminal.ref + ':' + terminal.pin

function layoutPowerReferences(spans, parts) {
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

async function traceConductor(initialNet, read, parts, partModels) {
  const segment = await read(initialNet)
  const visited = new Set([initialNet])
  const extra = new Set(segment.extra)
  const unmodeledPads = [...segment.unmodeledPads]
  async function follow(start) {
    const steps = []
    let terminal = start
    let net = initialNet
    while (true) {
      const part = parts.get(terminal.ref)
      if (!part) break
      if (/^(?:FB|CMC|FL)\d+$/i.test(part.ref) || /^L\d+$/i.test(part.ref) && /ferrite|bead|磁珠|共模/i.test(part.model ?? '')) {
        throw new Error(part.ref + ' 缺宽带阻抗或耦合模型，无法核对完整通道。')
      }
      if (!/^[RCL]\d+$/i.test(part.ref)) break
      const pins = part.pins
      const other = pins.find(pin => String(pin.number) !== terminal.pin)
      const stored = partModels.get(part.ref)
      const model = seriesValue(part) ?? (stored?.series ? stored : null)
      if (!model && pins.length === 2 && other && !isSupply(other.net)) {
        const error = new Error(part.ref + ' 缺可核对的串联器件标称值。')
        error.missingSeries = part.ref
        throw error
      }
      if ((part.pinCount ?? pins.length) !== 2 || pins.length !== 2 || !pins.some(pin => pin.net === net && String(pin.number) === terminal.pin) ||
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
      unmodeledPads.push(...next.unmodeledPads)
      terminal = next.terminals[1 - index]
      net = other.net
    }
    return { steps, terminal }
  }
  const left = await follow(segment.terminals[0])
  const right = await follow(segment.terminals[1])
  return { steps: [...reversePath(left.steps), ...segment.steps, ...right.steps],
    from: left.terminal, to: right.terminal, extra: [...extra], unmodeledPads }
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

export async function readSignalLayout(api, snapshot, candidate, geometryPromise, { usbHigh = false, boardPartModels, sideCache } = {}) {
  await currentBoard(api, snapshot.board)
  if (!snapshot.candidates.includes(candidate)) throw new Error('当前 PCB 没有匹配的信号。')
  const [geometry, partModels] = await Promise.all([geometryPromise ?? readBoardGeometry(api), boardPartModels ?? readPartModels(api, snapshot.components, snapshot.board)])
  const parts = new Map(snapshot.components.map(part => [part.ref, part]))
  const sides = sideCache ?? new Map()
  const detailedReturn = candidate.protocol !== 'usb2' || usbHigh
  const returnPads = new Map(), returnPlanes = new Map(), returnCopper = new Map(), returnMeshes = new Map()
  const planeFor = id => {
    if (!returnPlanes.has(id)) returnPlanes.set(id, indexReferencePlanes(geometry.planes, [{ referenceId: id }]))
    return returnPlanes.get(id)
  }
  async function readLayout(sinks, multiplePorts = false) {
    const paths = new Map()
    const sideFor = net => {
      return readCachedSide(api, net, geometry.stackup, sides)
    }
    const read = net => {
      if (!paths.has(net)) paths.set(net, sideFor(net).then(side => readCopperPath(side, geometry.refs, parts, sinks?.get(net), partModels)))
      return paths.get(net)
    }
    let layout, conductors
    if (!multiplePorts) {
      try {
        conductors = await Promise.all(candidate.nets.map(net => traceConductor(net, read, parts, partModels)))
        layout = modelSignalLayout(conductors, geometry, parts, candidate, detailedReturn)
      } catch (error) {
        if (candidate.protocol !== 'usb2' || !(error instanceof CopperNetworkError)) throw error
      }
    }
    if (!layout) {
      const { modelBranch, height } = layoutGeometry(geometry, usbHigh)
      const legs = await Promise.all(candidate.nets.map(async net => {
        const copper = readCopperGraph(await sideFor(net), geometry.refs, parts, sinks?.get(net), partModels)
        return { ...copper, net, sink: sinks?.get(net) }
      }))
      layout = modelUsbNetwork(legs, modelBranch, height)
      layout.powerReferences = layoutPowerReferences(layout.referenceSpans, parts)
    }
    const refs = new Set(layout.endpoints.flat().map(key => key.slice(0, key.lastIndexOf(':'))))
    layout.modelParts = [...refs].map(ref => parts.get(ref)).filter(Boolean)
    if (layout.powerReferences?.length) {
      const returnPoints = new Set(layout.network?.returnPoints)
      for (const step of conductors?.flatMap(item => item.steps) ?? []) {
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
          if (detailedReturn) {
            const viaModels = layout.network ?
              layout.network.legs.flatMap(leg => leg.links.flatMap(link => link.lines.filter(line => line.via).map(line => line.via))) :
              [...layout.joints.filter(joint => joint.via).map(joint => joint.via),
                ...layout.spans.flatMap(span => span.marks.flatMap(mark => (mark.branch?.lines ?? [])
                  .filter(line => line.via).map(line => line.via)))]
            const meshes = []
            const failures = []
            for (const reference of layout.powerReferences) {
              try {
                const { rail, layerId, groundLayerId } = reference
                const ports = [...new Map(viaModels.flatMap(via => (via.returnPorts ?? []).filter(port => port.nets.includes(rail)).map(port => {
                  if (via.returnDistance === null || via.returnDistance > 3) throw new Error('缺换层点附近的地过孔。')
                  return [port.key, { key: port.key, point: port.point, layer: layerId, net: rail }]
                }))).values()]
                if (!ports.length) throw new Error(`${rail} 缺可定位的换层回流端口。`)
                const key = JSON.stringify([rail, layerId, groundLayerId, ...ports.map(port => port.key).sort()])
                if (!returnMeshes.has(key)) returnMeshes.set(key, (async () => {
                  const copper = await readUsbMeshCopper(api, [rail, ...reference.indirect.map(path => path.rail)], returnCopper)
                  return { rail, ...meshUsbReturn({ copper, ports, stackup: geometry.stackup, groundLayerId, planeFor,
                    terminals: meshTerminals(reference, evidenceParts, pads, partModels) }) }
                })())
                meshes.push(await returnMeshes.get(key))
              } catch (error) { failures.push(String(error?.message || error)) }
            }
            layout.usbReturnMeshes = meshes
            if (failures.length) layout.usbReturnMeshDetail = [...new Set(failures)].join(' ')
          }
        }
      } catch (error) {
        layout.usbReturnPathDetail = String(error?.message || error)
      }
    }
    return layout
  }
  let result
  const ports = candidate.typeCPorts ?? (candidate.typeC ? [candidate.typeC] : [])
  if (candidate.protocol === 'usb2' && ports.length) {
    const contacts = ports.flatMap(ref => ['A', 'B'].map(side => ({ ref, side })))
    const orientations = await Promise.all(contacts.map(async active => {
      const { ref, side } = active
      const orientation = ports.length === 1 ? side : `${ref} ${side}`
      const inactive = contacts.filter(item => item !== active)
      const sinks = new Map(candidate.nets.map((net, i) => [net, {
        ref, pin: side + (6 + i), openPin: ports.length === 1 ? inactive[0].side + (6 + i) : undefined,
        openPins: inactive.map(item => ({ ref: item.ref, pin: item.side + (6 + i) })),
      }]))
      try {
        return { orientation, layout: await readLayout(sinks, ports.length > 1) }
      } catch (error) {
        return { orientation, detail: String(error?.message || error), missingSeries: error?.missingSeries }
      }
    }))
    result = { orientations }
  } else {
    const sink = candidate.memory?.sink ?? (candidate.sd && { ref: candidate.sd.ref, pin: candidate.sd.pin })
    result = await readLayout(sink ? new Map([[candidate.nets[0], sink]]) : undefined)
  }
  await currentBoard(api, snapshot.board)
  return result
}

function modelSignalLayout(conductors, geometry, parts, candidate, detailedReturn) {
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
  const { sectionFor, referenceFor, viaModel, modelBranch, backingFor, height } = layoutGeometry(geometry, detailedReturn)
  const sections = layers.map(sectionFor)
  const spans = sections.map((section, i) => {
    const reference = referenceFor(section)
    const blocks = routes.map(route => route.blocks[i])
    const span = { ...sampleSpan(blocks, section, reference, backingFor(layers[i], section)), layer: layers[i], section }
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
  const hasVia = joints.some(joint => joint.via) ||
    spans.some(span => span.marks.some(mark => mark.branch?.lines.some(line => line.via)))
  if (hasVia && !(positive(height) && height < 10)) throw new Error('PCB 总板厚无法确认。')
  const loading = [...new Set(conductors.flatMap(item => item.extra))]
  const sharedSataWithoutEndpoint = candidate.protocol === 'sata' && candidate.shared &&
    ![first.from, first.to].some(item => /\bSATA\b/i.test(parts.get(item.ref)?.model ?? ''))
  return { spans, joints, height, endpoints, loading, sharedSataWithoutEndpoint,
    unmodeledPads: conductors.flatMap(item => item.unmodeledPads),
    powerReferences: layoutPowerReferences(spans, parts),
    ...routeConditions(candidate, [first.from.ref, first.to.ref], parts,
      [conductors.map(item => item.from.pin), conductors.map(item => item.to.pin)]) }
}

function layoutGeometry({ stackup, planes, grounds }, usbHigh) {
  const byLayer = new Map()
  function sectionFor(layer) {
    if (!byLayer.has(layer)) {
      const section = channelSection(stackup, layer)
      if (!(positive(section.height) && positive(section.thickness) && section.er >= 1)) {
        throw new Error('实际叠层缺少介质或铜厚参数，无法计算走线截面。')
      }
      if (section.supported === false) throw new Error('内层两侧的参考高度或介电常数差异超出带状线近似范围。')
      byLayer.set(layer, section)
    }
    return byLayer.get(layer)
  }
  const references = new Map()
  const referenceFor = section => {
    const key = sectionReferences(section).join('/')
    if (!references.has(key)) references.set(key, indexReferencePlanes(planes, [section]))
    return references.get(key)
  }
  function viaModel(vias, from, to) {
    const referenceLayers = [...new Set([...sectionReferences(from), ...sectionReferences(to)])]
    const byReference = referenceLayers.map(id => nearVia(vias, referenceFor({ referenceId: id }), grounds))
    const path = checkViaReturn(vias, referenceLayers, referenceLayers.flatMap(id => referenceFor({ referenceId: id })), grounds)
    const clearances = byReference.map(model => model.antipad).filter(value => value !== null)
    const returnPorts = usbHigh && from.referenceId !== to.referenceId ? vias.map(({ point }) => ({
      key: point.map(value => value.toFixed(2)).join('/'), point,
      nets: [...new Set([...referenceFor(from), ...referenceFor(to)].filter(plane => isPowerReference(plane.net))
        .flatMap(plane => [[0, 0], [20, 0], [-20, 0], [0, 20], [0, -20], [32, 0], [-32, 0], [0, 32], [0, -32]]
          .map(([x, y]) => planeAt([plane], [point[0] + x, point[1] + y])).filter(Boolean)))],
    })) : undefined
    return { ...byReference[0], referenceLayers, ...path, antipad: clearances.length ? Math.min(...clearances) : null, ...(returnPorts ? { returnPorts } : {}),
      incompleteClearance: clearances.length !== byReference.length }
  }
  function modelBranch(steps) {
    const { blocks, joints } = divideRoute({ steps })
    const lines = []
    let length = 0
    for (const [i, block] of blocks.entries()) {
      if (block.length) {
        const section = sectionFor(block[0].layer)
        const span = sampleSpan([block], section, referenceFor(section), backingFor(block[0].layer, section))
        length += span.length
        lines.push(...span.lines.map(line => ({ ...line, layer: block[0].layer })))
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
  const scale = stackScale(stackup)
  function backingFor(layer, section) {
    if (!usbHigh || section.kind === 'stripline') return undefined
    const base = { isPower: isPowerReference }
    const ordered = layer === 2 ? [...stackup.layers].reverse() : stackup.layers
    const index = ordered.findIndex(item => item.layerId === layer)
    const nextCopper = ordered.slice(index + 1).filter(item => item.kind === 'copper')[1]
    if (!nextCopper || [1, 2].includes(nextCopper.layerId)) return base
    const layers = ordered.slice(index + 1, ordered.indexOf(nextCopper)).filter(item => item.kind === 'dielectric')
    if (!layers.length || layers.some(item => !(item.thickness > 0 && item.permittivity >= 1))) return base
    const thickness = layers.reduce((sum, item) => sum + item.thickness, 0)
    const er = thickness / layers.reduce((sum, item) => sum + item.thickness / item.permittivity, 0)
    return { ...base, section: { ...section, height: thickness * scale, er, reference: nextCopper.layerName, referenceId: nextCopper.layerId },
      planes: referenceFor({ referenceId: nextCopper.layerId }) }
  }
  return { sectionFor, referenceFor, viaModel, modelBranch, backingFor, height: stackup.totalThickness * scale }
}
