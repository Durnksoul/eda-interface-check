import { currentBoard } from './pcb-board.mjs'
import { readBoardGeometry, readCachedSide } from './hdmi-layout.mjs'
import { readBoardRouting, scanBoardRouting } from './board-routing.mjs'
import { readCopperGraph, MIL } from './signal-route.mjs'
import { channelSection, copperLayerSpan, lineParameters } from './stackup-channel.mjs'
import { readSignalLayout } from './signal-layout.mjs'
import { resolveSignalMode } from './signal-modes.mjs'
import { simulateSignal } from './signal-channel.mjs'
import { readPartModels } from './part-model-library.mjs'

const psPerMm = 1 / 0.299792458
const defaultMode = candidate => resolveSignalMode(candidate.protocol, undefined, candidate.role, candidate.operatingProfile)
const shortError = error => String(error?.message || error)

export function basicConditions(candidate) {
  if (candidate.memory) return ['单线仅估算电气参数。选择「总线时序与分档」核对整组的读写余量。']
  if (candidate.protocol === 'sram') return ['缺主控 FSMC 读写配置及端点时序模型。需补地址建立时间、数据采样或写保持时间。']
  if (candidate.protocol === 'spiflash') return ['缺实际 SPI 时钟、采样沿及器件输出延迟。确认主控复用功能和 SPI 模式后才能判断档位。']
  return ['协议及实际边沿、端接和接收负载未确认。']
}

function pathEndpoints(nodes, memory) {
  const attach = nodes.flatMap(node => node.pads.filter(pad =>
    pad.ref && !pad.load && !pad.esd && !pad.open && !pad.flowThrough && !pad.missingShunt).map(pad => ({ node, pad })))
  if (memory) {
    return [memory.source, memory.sink].map(item => attach.find(({ pad }) => pad.ref === item.ref && pad.pin === item.pin))
  }
  const terminals = attach.filter(({ node }) => node.edges.length === 1)
  if (terminals.length === 2 && terminals[0].pad.ref !== terminals[1].pad.ref) return terminals
  return []
}

export function shortestCopperMetrics(graph, geometry, memory) {
  const { nodes } = graph
  const branches = nodes.filter(node => node.edges.length >= 3).length
  const [start, finish] = pathEndpoints(nodes, memory)
  if (!start || !finish || start.node === finish.node) return { branches, detail: '未核对到唯一的两端走线焊盘。' }
  const { stackup } = geometry
  const sections = new Map()
  const section = layer => {
    if (!sections.has(layer)) sections.set(layer, channelSection(stackup, layer))
    return sections.get(layer)
  }
  const best = new Map([[start.node, { cost: 0, lengthMm: 0, delayPs: 0 }]])
  const pending = new Set([start.node])
  while (pending.size) {
    const node = [...pending].reduce((a, b) => best.get(a).cost <= best.get(b).cost ? a : b)
    pending.delete(node)
    const metrics = best.get(node)
    if (node === finish.node) {
      const mainEdges = new Set()
      let at = node
      while (at !== start.node) {
        const next = best.get(at)
        mainEdges.add(next.edge)
        at = next.previous
      }
      // Count each piece of connected branch copper once, even where two branches rejoin.
      const visited = new Set([start.node]), queue = [start.node], allEdges = new Set()
      for (let i = 0; i < queue.length; i++) for (const edge of queue[i].edges) {
        allEdges.add(edge)
        const other = edge.a === queue[i] ? edge.b : edge.a
        if (!visited.has(other)) { visited.add(other); queue.push(other) }
      }
      const offPathMm = [...allEdges].filter(edge => !mainEdges.has(edge)).reduce((sum, edge) => sum + edge.length * MIL, 0)
      return { branches, offPathMm, lengthMm: metrics.lengthMm, delayPs: metrics.delayPs,
        endpoints: [start, finish].map(({ pad }) => pad.ref + ':' + pad.pin) }
    }
    for (const edge of node.edges) {
      const next = edge.a === node ? edge.b : edge.a
      const horizontal = edge.length * MIL
      const barrel = edge.via ? copperLayerSpan(stackup, node.layer, next.layer) : 0
      const medium = edge.via ? section(node.layer).er ?? section(next.layer).er :
        lineParameters(edge.width * MIL, section(edge.layer))?.effectiveEr
      const cost = metrics.cost + horizontal + (barrel ?? 0.3)
      if (best.has(next) && best.get(next).cost <= cost) continue
      const delayPs = metrics.delayPs !== null && barrel !== null && Number.isFinite(medium) ?
        metrics.delayPs + (horizontal + barrel) * Math.sqrt(medium) * psPerMm : null
      best.set(next, { cost, delayPs, lengthMm: metrics.lengthMm + horizontal, edge, previous: node })
      pending.add(next)
    }
  }
  return { branches, detail: '已核对焊盘，但铜线图无法连通两端。' }
}

export async function screenBasicSignals(api, inventory, selected, { details = selected.length === 1, models, onProgress, context, plot = true } = {}) {
  if (!selected.length) return []
  await currentBoard(api, inventory.board)
  let { geometry, boardPartModels, sideCache = new Map(), rows } = context ?? {}
  let geometryError
  if (!context) {
    const [routing, stack, library] = await Promise.all([
      readBoardRouting(api),
      readBoardGeometry(api).then(value => ({ value }), error => ({ error: shortError(error) })),
      readPartModels(api, inventory.components, inventory.board),
    ])
    geometry = stack.value
    geometryError = stack.error
    boardPartModels = library
    const picked = new Set(selected.flatMap(candidate => candidate.nets))
    const subset = { ...routing, byNet: new Map([...routing.byNet].filter(([net]) => picked.has(net))) }
    rows = (await scanBoardRouting(subset, geometry, inventory, selected, defaultMode)).nets
  }
  const byNet = new Map(rows.map(item => [item.net, item]))
  const parts = inventory.partsByRef
  const results = []
  for (let i = 0; i < selected.length; i += 4) {
    await currentBoard(api, inventory.board)
    const batch = await Promise.all(selected.slice(i, i + 4).map(async candidate => {
      const [net] = candidate.nets
      const measures = byNet.get(net)
      const mode = defaultMode(candidate)
      const missing = [...(measures?.missing ?? ['未读到已布线铜形。'])]
      const result = { net, mode, wire: candidate.memory?.wire, category: candidate.memory?.category,
        decision: 'unknown', status: 'INSUFFICIENT', reasonCodes: [], verdict: '缺少可计算的版图参数',
        ...(measures && { impedanceMin: measures.impedanceMin, impedanceMax: measures.impedanceMax,
          copperLengthMm: measures.lengthMm, branches: measures.branchNodes, vias: measures.vias,
          uncoveredMm: measures.uncoveredMm, issues: measures.issues }),
        limits: missing }
      if (!geometry || !measures?.lengthMm) {
        if (geometryError) missing.push('叠层或参考铜读取失败。' + geometryError)
        return finishBasic(result, candidate)
      }
      try {
        const side = await readCachedSide(api, net, geometry.stackup, sideCache)
        const graph = readCopperGraph(side, geometry.refs, parts, undefined, boardPartModels)
        const path = shortestCopperMetrics(graph, geometry, candidate.memory)
        Object.assign(result, path)
        if (path.detail) missing.push(path.detail)
        if (path.delayPs === null) missing.push('端点路径的线段或过孔缺足够介质参数，时延未计算。')
        if (Number.isFinite(path.delayPs) && measures.uncoveredMm > 0) missing.push('时延按名义叠层估算，回流开口可能改变实际传播。')
        if (graph.unmodeledPads.length) missing.push('有焊盘位置或负载模型需要核对。')
      } catch (error) { missing.push(shortError(error)) }
      if (details) {
        try {
          const layout = await readSignalLayout(api, { ...inventory, candidates: [candidate] }, candidate, Promise.resolve(geometry),
            { boardPartModels, sideCache })
          const solved = simulateSignal(layout, candidate, mode, plot, models)
          const endpoints = layout.endpoints?.flat()
          const expected = candidate.memory && [candidate.memory.source, candidate.memory.sink].map(item => item.ref + ':' + item.pin)
          if (expected && !expected.every(item => endpoints?.includes(item))) throw new Error('频响模型未匹配到所选端点。')
          result.frequencyResponse = { frequencyMHz: mode.frequencyMHz, insertionLossDb: solved.lossDb,
            reflectionDb: solved.reflectionDb, sweep: solved.sweep }
          result.unmodeledPads = solved.unmodeledPads
          if (!Number.isFinite(result.delayPs)) {
            result.delayPs = solved.delayPs
            result.lengthMm = solved.lengthMm
            result.endpoints = endpoints
          }
          missing.push(...solved.limits)
        } catch (error) { missing.push('未计算频响。' + shortError(error)) }
      }
      return finishBasic(result, candidate)
    }))
    results.push(...batch)
    onProgress?.(results.length, selected.length)
  }
  await currentBoard(api, inventory.board)
  return results
}

function finishBasic(result, candidate) {
  result.layoutLimits = [...new Set(result.limits)]
  result.limits = [...basicConditions(candidate), ...result.layoutLimits]
  const timing = !!candidate.memory || ['sram', 'spiflash'].includes(candidate.protocol)
  result.reasonCodes.push(timing ? 'MISSING_TIMING' : 'MISSING_OPERATING_POINT')
  if (result.unmodeledPads?.length) result.reasonCodes.push('MISSING_MODEL')
  if (result.uncoveredMm > 0) result.reasonCodes.push('RETURN_UNCONFIRMED')
  const computed = []
  if (Number.isFinite(result.impedanceMin)) computed.push('阻抗')
  if (Number.isFinite(result.delayPs)) computed.push('时延')
  if (Number.isFinite(result.frequencyResponse?.insertionLossDb)) computed.push('频响')
  if (computed.length) {
    result.status = 'PARTIAL'
    result.verdict = '已估算' + computed.join('、') + (timing ? '，待补工作时序' : '，待确认边沿与端接')
  } else result.reasonCodes.push('MISSING_GEOMETRY')
  return result
}
