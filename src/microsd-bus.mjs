import { currentBoard } from './pcb-board.mjs'
import { readBoardGeometry } from './hdmi-layout.mjs'
import { readPartModels } from './part-model-library.mjs'
import { readSignalLayout } from './signal-layout.mjs'
import { signalAnalysisFailure, signalVerdicts, simulateSignal } from './signal-channel.mjs'
import { sdBusFormats, sdModeForSignal, sdModesForBus } from './microsd-profile.mjs'

export async function readMicroSdBus(api, inventory, port, bus) {
  if (!Object.hasOwn(sdBusFormats, bus)) throw new Error('请选择 SPI、1 位 SD 或 4 位 SD。')
  if (inventory.routingError) throw new Error(inventory.routingError)
  await currentBoard(api, inventory.board)
  const selected = Object.entries(sdBusFormats[bus].aliases)
  const [geometry, boardPartModels] = await Promise.all([
    readBoardGeometry(api), readPartModels(api, inventory.components, inventory.board),
  ])
  const sideCache = new Map()
  const routes = await Promise.all(selected.map(async ([wire, label]) => {
    const physical = port.signals[wire]
    if (!physical || !inventory.routed.has(physical.net)) {
      return { wire, label, net: physical?.net, unconnected: true, detail: label + ' 在卡座上没有可核对的已布走线。' }
    }
    const { net, pin } = physical
    const candidate = { protocol: 'microsd', id: net, nets: [net], role: wire === 'CLK' ? 'clock' : 'data',
      sd: { ref: port.ref, pin, wire } }
    try {
      const layout = await readSignalLayout(api, { ...inventory, candidates: [candidate] }, candidate, geometry,
        { boardPartModels, sideCache })
      return { wire, label, net, candidate, layout }
    } catch (error) { return { wire, label, net, candidate, detail: String(error?.message || error) } }
  }))
  await currentBoard(api, inventory.board)
  return { bus, port, routes, components: inventory.components }
}

export function simulateMicroSdBus(input, modeId, selection) {
  const { bus, port, routes, components } = input
  const mode = sdModesForBus(bus).find(item => item.id === modeId)
  if (!mode) throw new Error('请选择该总线方式有效的档位。')
  const lines = routes.map(({ wire, label, net, candidate, layout, detail, unconnected }) => {
    const timing = sdModeForSignal(mode, candidate?.role, wire)
    if (!candidate) return { wire, label, net, decision: 'fails', verdict: '预计不能用（缺少必要布线）',
      limits: [detail], unconnected }
    try {
      if (!layout) throw new Error(detail)
      const result = simulateSignal(layout, candidate, timing, false,
        selection?.net === net ? selection.models : undefined)
      const { decision, verdict, delayPs, lengthMm, impedanceOhms, lossDb, eye, clockHarmonicLossDb,
        unmodeledPads, limits, problems, conditions, endpoints, cases } = result
      return { wire, label, net, decision, verdict, delayPs, lengthMm, impedanceOhms, lossDb, eye, clockHarmonicLossDb,
        unmodeledPads, limits, problems, conditions, endpoints, reverseEye: cases?.stress?.reverseEye }
    } catch (error) {
      return { wire, label, net, ...signalAnalysisFailure(error, candidate, timing, components) }
    }
  })
  const clock = lines.find(line => line.wire === 'CLK')
  const relative = lines.filter(line => line.wire !== 'CLK' && Number.isFinite(line.delayPs))
    .map(({ wire, label, delayPs }) => ({ wire, label,
      fromClockPs: Number.isFinite(clock?.delayPs) ? delayPs - clock.delayPs : null }))
  const largest = Number.isFinite(clock?.delayPs) && relative.length ? Math.max(...relative.map(item => Math.abs(item.fromClockPs))) : null
  const sampledUiPs = 1e6 / mode.rateMHz
  const timingWarning = largest !== null && largest > 0.20 * sampledUiPs
  const hostRefs = [...new Set(lines.map(line => line.endpoints?.[0]?.[0]?.split(':')[0]).filter(Boolean))]
  const conditions = [
    mode.voltage === 1.8 ?
      '核对主机和卡的 1.8 V I/O 切换、上拉电源与电平转换器。1.8 V 指信号电压，卡座供电另核对。' :
      '核对主机和卡对所选时钟的支持，以及卡座供电和 3.3 V 信号电平。',
    bus === 'spi' ? 'SPI 在卡初始化后按选定时钟运行，核对 CLK、MOSI、MISO、CS 和软件配置。' :
      '核对卡和控制器的位宽、上拉、实际采样相位以及时序要求。',
    '铜线时延按所选路径估算，卡的输出延迟、主机采样窗口和固件调相需要端点参数。',
    ...(mode.id === 'sdr104' ? ['SDR104 还需确认主机调谐流程和卡的支持。'] : []),
    ...(hostRefs.length > 1 ? ['不同信号通向多个端点位号，需核对它们是否属于同一个主机和有效信号路径。'] : []),
    ...(timingWarning ? ['布线传播时延相对 CLK 的最大偏差超过 0.20 UI 工程提示值，需核对采样余量。'] : []),
  ]
  const decision = lines.some(line => line.unconnected) ? 'fails' :
    lines.some(line => line.decision === 'unknown') ? 'unknown' :
      lines.some(line => line.decision === 'fails') ? 'fails' : 'conditional'
  return { connector: port.ref, supply: port.supply, bus, mode, lines, decision, verdict: signalVerdicts[decision], conditions,
    timing: { relative, largestFromClockPs: largest, clockDelayPs: clock?.delayPs ?? null, sampledUiPs, warning: timingWarning } }
}

