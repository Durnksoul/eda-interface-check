import { interfaceRoot } from './interface-root.mjs'
import { memoryTiming, timingText } from './memory-timing.mjs'
import { agentBridge, getModelConfig, providerLabels, usesAgent, usesApiKey } from './ai-models.mjs'
import { hdmiPairs } from './hdmi-layout.mjs'
import { channelModelsForRun, setChannelModelScope, setChannelModelBusy } from './channel-model-app.mjs'
import { setHdmiSelection, invalidateHdmiReport } from './hdmi-app.mjs'
import { setMicroSdSelection } from './microsd-app.mjs'
import { prepareChannel } from './channel-run.mjs'
import { resolveSignalMode, signalModes } from './signal-modes.mjs'
import { isBasicProtocol } from './signal-endpoint-profiles.mjs'
import { basicConditions, screenBasicSignals } from './basic-screening.mjs'
import { signalAnalysisFailure } from './signal-channel.mjs'
import { clearPartModelReport, showPartModelReport } from './part-model-app.mjs'
import { buildSignal, findSignalsNeedingAi, identifyLocalSignals, identifySignals, loadSignalInventory, possibleHdmiEndpoints, protocolLabels,
  memoryCandidate, signalKey, singleProtocol } from './signal-identification.mjs'

const get = id => interfaceRoot().getElementById(id)
const protocol = get('protocol'), mode = get('mode'), signal = get('signal')
const chart = get('chart'), kind = get('chart-kind')
const chartOrientation = get('chart-orientation')
const option = (value, label) => new Option(label, value)
let snapshot, result
let localCandidates = []
let aiCandidates = []
let manualCandidates = []
let remoteConfig, pendingKeyScope
let foregroundBusy = false
let identifying = false
const format = (value, unit, decimals = 2) => Number.isFinite(value) ? `${value.toFixed(decimals)} ${unit}` : '未确认'
const modeledVerdict = (side, value) => side.usesExternalModels ? value.replace('板内', '含外接模型的通道') : value
const orientationLabel = side => side + ' 组插向'
const orientationVerdict = side => orientationLabel(side.orientation) + ' ' + side.verdict
const findingsFor = side => [...side.limits, ...side.problems, ...(side.conditions ?? [])]
const dphyPcbVerdicts = { works: '板内达到初筛门限', fails: '板内未达到初筛门限', conditional: '板内余量偏小', unknown: '板内模型有缺项' }
const candidates = () => {
  const selected = [...new Map([...localCandidates, ...aiCandidates, ...manualCandidates]
    .map(item => [signalKey(item), item])).values()]
  const classified = new Set(selected.filter(item => item.protocol !== 'generic').flatMap(item => item.nets))
  return selected.filter(item => item.protocol !== 'generic' || item.source === 'manual' || !classified.has(item.nets[0]))
}
const activeCandidate = () => candidates().find(item => signalKey(item) === signal.value)

function busy(value) {
  foregroundBusy = value
  setChannelModelBusy(value)
  get('reload').disabled = value || identifying
  get('signal-fields').disabled = value || !candidates().length
  get('sd-fields').disabled = value
  get('manual-fields').disabled = value || !snapshot
  get('identify-key').disabled = get('identify-run').disabled = value || identifying
  get('identify-selection').disabled = value || identifying || !snapshot?.selected.length
}

function status(text, error = false) {
  get('status').textContent = text
  get('status').dataset.error = String(error)
}

function identificationStatus(text, error = false) {
  const output = get('identify-status')
  output.hidden = !text
  output.textContent = text
  output.dataset.error = String(error)
}

function clear() {
  result = null
  clearPartModelReport()
  get('report').hidden = true
  get('basic-report').hidden = true
  get('mode-comparison').hidden = true
}

function signalLabel(item) {
  const label = item.pair ? `${item.pair.connector} · ${item.pair.lane}` : item.endpoints.join(' / ')
  const tag = item.source === 'manual' ? '〔手动〕' : item.source === 'local' ? '〔本地〕' : ''
  return `${tag}${item.memory ? item.memory.wire + ' · ' : ''}${item.nets.join(' / ')}${label ? ' · ' + label : ''}`
}

function updateProtocol(keepSignal, keepMode, preserveReport = false) {
  const sameProtocol = candidates().filter(item => item.protocol === protocol.value)
  if (sameProtocol.some(item => item.memory)) {
    const groups = new Map()
    for (const item of sameProtocol) {
      const { id, category } = item.memory
      const key = id + ':' + category
      if (!groups.has(key)) {
        const bus = snapshot.memoryBuses.find(entry => entry.id === id)
        const group = document.createElement('optgroup')
        group.label = bus.label + ' · ' + bus.host + ' ↔ ' + bus.ref + ' · ' + category
        groups.set(key, group)
      }
      groups.get(key).append(option(signalKey(item), signalLabel(item)))
    }
    signal.replaceChildren(...groups.values())
  } else signal.replaceChildren(...sameProtocol.map(item => option(signalKey(item), signalLabel(item))))
  if (sameProtocol.some(item => signalKey(item) === keepSignal)) signal.value = keepSignal
  if (!sameProtocol.length) signal.replaceChildren(option('', '识别或手动添加信号后选择'))
  if (!preserveReport) updateSignal(keepMode)
}

function showCandidates(preferred, previousCandidate) {
  const available = candidates()
  const selected = available.find(item => signalKey(item) === preferred) ??
    available.find(item => snapshot?.selected.length && snapshot.selected.every(net => item.nets.includes(net))) ?? available[0]
  const previous = protocol.value
  const present = new Set(available.map(item => item.protocol))
  protocol.replaceChildren(...Object.entries(protocolLabels).filter(([id]) => present.has(id)).map(([id, label]) => option(id, label)))
  if (!selected) protocol.replaceChildren(option('', '当前没有已识别的接口'))
  protocol.value = selected?.protocol ?? ''
  updateProtocol(selected ? signalKey(selected) : undefined, previous === protocol.value ? mode.value : undefined,
    Boolean(selected && selected === previousCandidate))
}

function updateSignal(keepMode = mode.value) {
  const item = activeCandidate()
  const refs = item ? snapshot.components.filter(part => part.pins.some(pin => item.nets.includes(pin.net))).map(part => part.ref) : []
  setChannelModelScope(item ? JSON.stringify([snapshot.board.uuid, signalKey(item)]) : undefined, refs, () => {
    clear()
    invalidateHdmiReport()
    get('sd-results').replaceChildren()
  })
  const basic = isBasicProtocol(item?.protocol)
  get('basic-controls').hidden = !basic
  get('timing-settings').hidden = get('basic-group').hidden = !item?.memory
  get('generic-controls').hidden = !item || item.protocol === 'hdmi' || basic
  get('hdmi-panel').hidden = !item?.pair
  if (item?.pair) {
    const component = snapshot.partsByRef.get(item.pair.connector)
    const portPairs = hdmiPairs([component]).filter(pair => snapshot.routed.has(pair.p) && snapshot.routed.has(pair.n) &&
      pair.lane !== item.pair.lane)
    setHdmiSelection({ ...snapshot, pairs: [item.pair, ...portPairs] }, item.pair, busy)
  } else setHdmiSelection()
  setMicroSdSelection(snapshot, item, busy)
  const presets = signalModes(item?.protocol, item?.role, item?.operatingProfile)
  mode.replaceChildren(...presets.map(item => option(item.id, item.label)))
  if (presets.length) mode.value = presets.some(item => item.id === keepMode) ?
    keepMode : resolveSignalMode(item.protocol, undefined, item.role, item.operatingProfile).id
  updateMode()
}

function updateMode() {
  clear()
  const selected = activeCandidate()
  if (!selected || selected.protocol === 'hdmi') {
    get('mode-note').textContent = selected?.reserved ? '当前信号的布线或端点不完整。' : ''
    return
  }
  const resolved = resolveSignalMode(protocol.value, mode.value, selected.role, selected.operatingProfile)
  const timing = `评估频点 ${Number(resolved.frequencyMHz.toFixed(3))} MHz。`
  const note = selected?.reserved ? ' 当前网络可能仅有引脚预留。' : ''
  const lanes = resolved.lanes ? ` 此档位需要 ${resolved.lanes} 条数据通道，本次检查一条。` : ''
  get('mode-note').textContent = isBasicProtocol(selected.protocol) ? basicConditions(selected).join(' ') :
    [timing + note + lanes, selected.operatingProfile?.usbModes && selected.operatingProfile.reason].filter(Boolean).join(' ')
}

async function refresh() {
  const previousBoard = snapshot?.board
  const previousManuallyAdded = manualCandidates
  snapshot = undefined
  localCandidates = []
  aiCandidates = []
  manualCandidates = []
  remoteConfig = undefined
  pendingKeyScope = undefined
  get('identify-remote').hidden = get('manual-panel').hidden = true
  get('identify-key').value = ''
  identificationStatus('')
  showRejections([])
  busy(true)
  showCandidates()
  status('正在读取 PCB 网络…')
  try {
    snapshot = await loadSignalInventory(eda)
    get('board').textContent = snapshot.board.name || '当前 PCB'
    if (previousBoard && previousBoard.uuid === snapshot.board.uuid &&
        previousBoard.parentProjectUuid === snapshot.board.parentProjectUuid) {
      for (const item of previousManuallyAdded) {
        try {
          manualCandidates.push(buildSignal(snapshot, { protocol: item.protocol, p: item.nets[0], n: item.nets[1],
            role: item.role, connector: item.pair?.connector }, 'manual'))
        } catch {
          // A net or connector was removed from the board since it was added.
        }
      }
    } else {
      get('manual-form').reset()
      get('manual-panel').open = false
    }
    get('manual-panel').hidden = false
    get('manual-net-options').replaceChildren(...snapshot.names.map(net => option(net, net)))
    get('manual-status').textContent = ''
    updateManualFields()
    if (snapshot.routingError) {
      showCandidates()
      throw new Error(snapshot.routingError)
    }
    localCandidates = identifyLocalSignals(snapshot).candidates
    showCandidates()
    const pending = localCandidates.filter(item => item.protocol === 'generic').length
    const confirmed = localCandidates.length - pending
    status(localCandidates.length ? ['本地确认 ' + confirmed + ' 条信号',
      snapshot.memoryBuses.length ? snapshot.memoryBuses.length + ' 组存储总线' : '',
      pending ? pending + ' 条待确认，可做基础初筛' : ''].filter(Boolean).join(' · ') : '本地规则未找到可核对的候选。')
    const config = await getModelConfig(eda)
    if (config.provider === 'off') {
      identificationStatus('使用板内规则识别。')
      return
    }
    const agent = usesAgent(config.provider)
    const requiresKey = usesApiKey(config.provider)
    remoteConfig = config
    get('identify-key-field').hidden = !requiresKey
    get('identify-selection').hidden = false
    get('identify-run').textContent = agent ? '用 ' + providerLabels[config.provider] + ' 复核整板' : '用所选 AI 复核整板'
    get('identify-destination').textContent = agent ?
      '本地无法确认的候选会自动交给 ' + providerLabels[config.provider] + '。只测一组时，可先在 PCB 上选线再打开面板。' :
      `填入 API Key 后，将识别范围内的网名、位号、型号和引脚关系发送给 ${new URL(config.base).host} 的 ${config.model}。`
    get('identify-remote').hidden = false
    const scope = findSignalsNeedingAi(snapshot, localCandidates)
    if (scope.length && !requiresKey) void runIdentification(config, '', { scope })
    else if (scope.length) {
      pendingKeyScope = scope
      get('identify-run').textContent = '用所选 AI 补认'
      identificationStatus(`有 ${scope.length} 个待识别网络。当前服务需要填写本次请求的 API Key。`)
    }
  } catch (error) {
    if (!snapshot) get('board').textContent = ''
    status(String(error?.message || error), true)
  } finally {
    busy(false)
  }
}

async function runIdentification(config, credential, { selectedOnly = false, scope } = {}) {
  const current = snapshot
  if (!current || identifying) return
  if (usesApiKey(config.provider) && !credential.trim()) {
    identificationStatus('未填写 API Key，继续使用板内规则识别。')
    return
  }
  let deadline
  showRejections([])
  identifying = true
  busy(foregroundBusy)
  identificationStatus(scope ? `AI 正在补充识别 ${scope.length} 个待确认网络…` :
    selectedOnly ? 'AI 正在识别选中的网络…' : 'AI 正在复核整板的高速信号…')
  try {
    const detected = await Promise.race([
      identifySignals(eda, current, config, credential, { selectedOnly, scope }),
      new Promise((_, reject) => {
        deadline = setTimeout(() => reject(new Error('等待模型识别超时。可重试或手动添加。')),
          usesAgent(config.provider) ? agentBridge.timeoutMs + 20000 : 90000)
      }),
    ])
    if (snapshot !== current) return
    if (detected.localOnly) {
      identificationStatus('使用板内规则识别。')
      return
    }
    const previous = activeCandidate()
    const localKeys = new Set(localCandidates.map(signalKey))
    const additions = scope ? detected.candidates.filter(item => !localKeys.has(signalKey(item))) : detected.candidates
    aiCandidates = scope || selectedOnly ? [...new Map([...aiCandidates, ...additions].map(item => [signalKey(item), item])).values()] : additions
    showCandidates(signal.value, previous)
    busy(foregroundBusy)
    showRejections(detected.rejected ?? [])
    const note = detected.skipped ? `另有 ${detected.skipped} 条建议未通过核对，可展开查看原因。` : ''
    const source = detected.cached ? '复用本机上次的 Agent 识别结果，未发起新请求。' : ''
    const pending = additions.filter(item => item.protocol === 'generic').length
    const confirmed = additions.length - pending
    identificationStatus(additions.length ? source + detected.model + ' 核对通过 ' + confirmed + ' 条。' +
      (pending ? pending + ' 条保留为待确认，可做基础初筛。' : '') + note :
      'AI 没有给出可用的新增候选。' + note)
  } catch (error) {
    identificationStatus(String(error?.message || error) + '。当前保留本地规则识别结果。', true)
  } finally {
    clearTimeout(deadline)
    identifying = false
    busy(foregroundBusy)
  }
}

function showRejections(rejected) {
  const details = get('identification-details')
  details.hidden = !rejected.length
  details.open = false
  get('identification-details-title').textContent = '查看 ' + rejected.length + ' 条候选的核对原因'
  const names = { format: '格式无效', evidence: '接线证据不足', unsupported: '缺专用协议档位' }
  get('identification-rejected').replaceChildren(...rejected.map(item => {
    const row = document.createElement('li')
    row.textContent = [names[item.category], item.protocol, item.nets.join(' / ') || (item.ids.length ? '网络编号 ' + item.ids.join(' / ') : ''), item.reason].filter(Boolean).join(' · ')
    return row
  }))
}

async function analyzeBasic(group) {
  if (foregroundBusy || !snapshot) return
  const selected = activeCandidate()
  if (!isBasicProtocol(selected?.protocol)) return
  const bus = snapshot.memoryBuses.find(item => item.id === selected.memory?.id)
  const lines = group && bus ? bus.lines.map(line => memoryCandidate(bus, line)) : [selected]
  busy(true)
  clear()
  try {
    const answer = await screenBasicSignals(eda, snapshot, lines, {
      details: !group, models: group ? undefined : channelModelsForRun(),
      onProgress: (count, total) => status('已计算 ' + count + '／' + total + ' 条网络…'),
    })
    const timingPanel = get('timing-report')
    timingPanel.replaceChildren()
    if (group && bus) {
      const options = {}
      for (const key of ['setup','hold','output','guard','clock']) {
        const input = get('mem-' + key)
        if (key !== 'clock' || input.value !== '') options[key] = input.valueAsNumber
      }
      const result = memoryTiming(bus, answer, options)
      const summary = timingText(result)
      for (const [i, text] of summary.entries()) {
        const mode = result.modes[i - (summary.length - result.modes.length)]
        const row = document.createElement(mode ? 'details' : 'p')
        if (mode) {
          const title = document.createElement('summary')
          title.textContent = text
          row.append(title, mode.margins.map(m => m.name + ' ' + m.ns.toFixed(3) + ' ns').join(' · '))
        } else row.textContent = text
        timingPanel.append(row)
      }
    }
    const heading = bus ? bus.label + ' · ' + bus.host + ' ↔ ' + bus.ref : '待确认接口'
    get('basic-title').textContent = heading + (group ? ' · 总线时序与分档' : ' · 基础初筛')
    const delays = answer.map(item => item.delayPs).filter(Number.isFinite)
    const spread = delays.length > 1 ? '已核对的 ' + delays.length + ' 条路径最大传播时延差 ' +
      format(Math.max(...delays) - Math.min(...delays), 'ps', 0) + '。' : ''
    const missing = group && bus?.missingRoles.length ? '未核对到主控的引脚 ' + bus.missingRoles.join('、') + '。' : ''
    const quad = group && selected.protocol === 'spiflash' ?
      (bus.quad ? 'IO2／IO3 已连接，需核对实际是否使用 Quad 模式。' : '已核对标准 SPI 所需走线。') : ''
    get('basic-condition').textContent = [spread, missing, quad,
      '阻抗和回流统计覆盖该网已读取的铜线。时延为已核对两端间最短铜线路径估算。', ...(group ? [] : basicConditions(selected))].filter(Boolean).join(' ')
    get('basic-results').replaceChildren(...answer.map(item => {
      const row = document.createElement('tr')
      row.insertCell().textContent = [item.category, item.wire, item.net, item.endpoints?.join(' ↔ ')].filter(Boolean).join(' · ')
      const cross = Number.isFinite(item.impedanceMin) ?
        '阻抗 ' + format(item.impedanceMin, 'Ω', 1) + ' ～ ' + format(item.impedanceMax, 'Ω', 1) : '阻抗未确认'
      row.insertCell().textContent = [cross, Number.isFinite(item.uncoveredMm) ? '参考铜未覆盖 ' + format(item.uncoveredMm, 'mm') : '',
        Number.isFinite(item.branches) ? item.branches + ' 个分支点' : '',
        item.offPathMm > 0 ? '路径外铜线 ' + format(item.offPathMm, 'mm') : '',
        Number.isFinite(item.copperLengthMm) ? '铜线合计 ' + format(item.copperLengthMm, 'mm') : ''].filter(Boolean).join(' · ')
      const response = item.frequencyResponse
      const timing = row.insertCell()
      timing.textContent = [group ? '' : item.verdict, '传播时延 ' + format(item.delayPs, 'ps', 0), Number.isFinite(item.lengthMm) ? '路径 ' + format(item.lengthMm, 'mm') : '',
        response ? format(response.frequencyMHz, 'MHz', 0) + ' 插损 ' + format(response.insertionLossDb, 'dB') : ''].filter(Boolean).join(' · ')
      const limits = item.layoutLimits
      if (limits.length) {
        const details = document.createElement('details'), label = document.createElement('summary')
        label.textContent = '查看缺项'
        const list = document.createElement('ul')
        for (const text of limits) {
          const entry = document.createElement('li')
          entry.textContent = text
          list.append(entry)
        }
        details.append(label, list)
        timing.append(details)
      }
      return row
    }))
    get('basic-report').hidden = false
    status('已完成 ' + answer.length + (group ? ' 条网络的总线时序核对。' : ' 条网络的基础初筛。'))
    if (!group) showPartModelReport(snapshot, answer, () => analyzeBasic(false), busy)
  } catch (error) { status(String(error?.message || error), true) }
  finally { busy(false) }
}

function manualValues() {
  return { protocol: get('manual-protocol').value, role: get('manual-role').value,
    p: get('manual-p').value.trim(), n: get('manual-n').value.trim(), connector: get('manual-hdmi').value }
}

function updateManualFields() {
  const { protocol: selected, p, n, connector } = manualValues()
  const single = singleProtocol(selected)
  const hdmi = selected === 'hdmi'
  get('manual-p-label').querySelector('span').textContent = single ? 'PCB 网络' : '正端 P 网络'
  get('manual-n-label').hidden = get('manual-n').disabled = single
  get('manual-hdmi-label').hidden = get('manual-hdmi').disabled = !hdmi
  get('manual-role-label').hidden = !['dphy', 'lvds', 'pcie', 'rgmii', 'microsd'].includes(selected)
  get('manual-reference').hidden = get('manual-reference').disabled = selected !== 'rgmii'
  if (selected !== 'rgmii' && get('manual-role').value === 'reference') get('manual-role').value = 'data'
  const ports = hdmi && snapshot ? possibleHdmiEndpoints(snapshot, p, n) : []
  get('manual-hdmi').replaceChildren(...(ports.length ? ports.map(pair => option(pair.connector, `${pair.connector} · ${pair.lane}`)) :
    [option('', '先选择 P、N 网络')]))
  if (ports.some(pair => pair.connector === connector)) get('manual-hdmi').value = connector
}

async function analyze(event) {
  event?.preventDefault()
  if (!snapshot) return
  const candidate = activeCandidate()
  if (!candidate || candidate.protocol === 'hdmi' || isBasicProtocol(candidate.protocol)) return
  const timing = resolveSignalMode(candidate.protocol, mode.value, candidate.role, candidate.operatingProfile)
  busy(true)
  clear()
  status('正在还原走线并计算通道…')
  try {
    const solve = await prepareChannel(eda, snapshot, candidate, [timing])
    result = solve(timing, true, channelModelsForRun())
  } catch (error) {
    result = signalAnalysisFailure(error, candidate, timing, snapshot.components)
  } finally {
    busy(false)
    status('')
  }
  render(candidate, timing)
  showPartModelReport(snapshot, [result], analyze, busy)
}

async function compareModes() {
  const candidate = activeCandidate()
  if (!snapshot || !candidate || candidate.protocol === 'hdmi') return
  const modes = signalModes(candidate.protocol, candidate.role, candidate.operatingProfile).map(item =>
    resolveSignalMode(candidate.protocol, item.id, candidate.role, candidate.operatingProfile))
  busy(true)
  clear()
  status('正在读取走线、回流和器件…')
  const table = get('mode-comparison-rows')
  table.replaceChildren()
  get('mode-comparison-signal').textContent = signalLabel(candidate)
  try {
    let firstAnswer
    const solve = await prepareChannel(eda, snapshot, candidate, modes)
    get('mode-comparison').hidden = false
    for (const timing of modes) {
      status('正在计算 ' + timing.label + '…')
      await new Promise(resolve => setTimeout(resolve, 0))
      const row = table.insertRow()
      row.insertCell().textContent = timing.label
      try {
        const answer = solve(timing, false, channelModelsForRun())
        if (answer.detail && !Number.isFinite(answer.lengthMm)) {
          firstAnswer ??= answer
          row.insertCell().textContent = answer.verdict
          row.insertCell().textContent = answer.dphy?.reason || answer.detail
          continue
        }
        firstAnswer ??= answer
        row.insertCell().textContent = answer.verdict
        const cell = row.insertCell()
        for (const side of answer.orientations ?? [answer]) {
          const block = document.createElement('div')
          block.className = 'mode-evidence'
          const summary = document.createElement('div')
          const measured = Number.isFinite(side.lossDb)
          const resultText = side.orientation ? orientationVerdict(side) : ''
          const mesh = side.usbReturn?.boardMesh
          const eyeWidth = mesh ? Math.min(...mesh.checks.map(item => item.width)) :
            side.eye ? Math.min(side.eye.width, side.cases.stress.reverseEye?.width ?? side.eye.width) : null
          const loss = mesh ? Math.max(...mesh.checks.map(item => item.lossDb)) : side.lossDb
          summary.textContent = [resultText, measured ? '保守插损 ' + format(loss, 'dB') : '',
            eyeWidth === null ? '' : '最小眼宽 ' + format(eyeWidth, 'UI'),
            side.dphy ? modeledVerdict(side, dphyPcbVerdicts[side.dphy.pcbDecision]) : '',
            side.dphy && measured ? 'P/N 时延差 ' + format(side.skewPs, 'ps') : ''].filter(Boolean).join(' · ')
          if (summary.textContent) block.append(summary)
          if (side.dphy?.reason) {
            const why = document.createElement('div')
            why.textContent = side.dphy.reason
            block.append(why)
          }
          const reasons = findingsFor(side)
          if (reasons.length) {
            const details = document.createElement('details')
            const title = document.createElement('summary')
            title.textContent = '查看依据与条件'
            const list = document.createElement('ul')
            list.replaceChildren(...reasons.map(reason => {
              const item = document.createElement('li')
              item.textContent = reason
              return item
            }))
            details.append(title, list)
            block.append(details)
          }
          cell.append(block)
        }
      } catch (error) {
        const failure = signalAnalysisFailure(error, candidate, timing, snapshot.components)
        firstAnswer ??= failure
        row.insertCell().textContent = failure.verdict
        row.insertCell().textContent = failure.dphy?.reason || failure.detail
      }
    }
    status('已完成各档位的板内初筛。')
    showPartModelReport(snapshot, [firstAnswer], compareModes, busy)
  } finally { busy(false) }
}

function render(candidate, timing) {
  const measured = Number.isFinite(result.lengthMm)
  get('report').hidden = false
  get('verdict').textContent = result.verdict
  const mesh = result.usbReturn?.boardMesh
  const reason = result.detail ?? result.dphy?.reason ?? (mesh?.complete ? '已按 PCB 铜形、过孔及去耦计算回流并计入眼图。' :
    timing.id === 'high' && candidate.protocol === 'usb2' && result.decision === 'unknown' ? result.limits[0] ?? '' : '')
  get('signal-primary-reason').textContent = reason
  get('signal-primary-reason').hidden = !reason
  const ends = measured ? ` · ${result.endpoints.map(items => items.join(' / ')).join(' ↔ ')}` : ''
  const displayed = measured && result.displayOrientation ? ' · 下表采用 ' + orientationLabel(result.displayOrientation) : ''
  get('route').textContent = timing.label + ' · ' + candidate.nets.join(' / ') + ends + displayed
  const metrics = measured ? [
    ['走线长度', result.nLengthMm === null ? format(result.lengthMm, 'mm') :
      'P ' + format(result.pLengthMm, 'mm') + ' / N ' + format(result.nLengthMm, 'mm')],
    ...(result.topology ? [['支路拓扑', result.topology.map(leg =>
      `${leg.net} · ${leg.junctions} 个分支点 · ${leg.loops} 个闭合环路 · ${leg.inactiveContacts.length} 个开路触点`).join(' / ')]] : []),
    ['过孔换层次数（每线）', String(result.viaCount)],
    ...(result.series.length ? [['串联器件', result.series.map(item => item.ref).join('、')]] : []),
    ['最长均匀段阻抗', format(result.impedanceOhms, 'Ω') + ` / 目标 ${result.targetOhms} Ω`],
    ['参考地覆盖率', format(100 * result.groundCoverage, '%', 1)],
    ['回流开口（主线 / 支线）', format(result.returnPath.openingMm, 'mm') + ' / ' + format(result.returnPath.branchOpeningMm, 'mm')],
    ...(result.vias.length ? [['最近回流过孔距离', result.vias.map(item => format(item.returnDistance, 'mm')).join(' / ')]] : []),
    ...(result.loading.length ? [['ESD / 支线', result.loading.map(item =>
      `${[item.ref, item.pin, item.model].filter(Boolean).join(' ')}${item.lengthMm ? ' ' + format(item.lengthMm, 'mm', 3) : ''}` +
      `${item.viaCount ? ' · ' + item.viaCount + ' 个换层过孔' : ''}` +
      `${item.capacitancePf ? ' · ' + format(item.capacitancePf, 'pF') : ''}（距输入 ${format(item.at, 'mm')}）`).join('；')]] : []),
    ['传播时延', format(result.delayPs, 'ps')],
    ...(result.dphy ? [['板内走线初筛', dphyPcbVerdicts[result.dphy.pcbDecision]],
      ['P/N 长差', format(result.dphy.pairLengthMismatchMm, 'mm', 3)]] : []),
    ...(result.dphy?.endpoints ?? []).filter(item => Number.isFinite(item.maxLaneMbps)).map(item =>
      ['端点速率上限', `${item.ref} ${item.model} · ${item.maxLaneMbps / 1000} Gb/s/通道`]),
    ...(result.usbReturn && !mesh ? [['估算往返时延 / 最快边沿', format(result.usbReturn.roundTripPs, 'ps', 0) +
      ' / ' + format(result.usbReturn.edgePs, 'ps', 0)]] : []),
    ...(result.skewPs === null ? [] : [['P/N 时延差', format(result.skewPs, 'ps')]]),
    ['评估频点插入损耗 / 反射', format(result.lossDb, 'dB') + ' / ' + format(result.reflectionDb, 'dB')],
    ...(result.clockHarmonicLossDb === null ? [] : [['时钟三次谐波衰减', format(result.clockHarmonicLossDb, 'dB')]]),
    ...(result.eye ? [['保守模型眼高 / 眼宽', format(100 * result.eye.height, '%', 1) + ' / ' + format(result.eye.width, 'UI')],
      [result.typicalReference ? '假设电源覆铜为交流参考的眼高 / 眼宽' : '典型模型眼高 / 眼宽',
        format(100 * result.cases.typical.eye.height, '%', 1) + ' / ' + format(result.cases.typical.eye.width, 'UI')]] : []),
    ...(result.cases.stress.reverseEye ? [['反向眼宽（USB 2.0）', format(result.cases.stress.reverseEye.width, 'UI')]] : []),
    ...(result.cases.stress.referenceEqualizedEye ? [['参考均衡保守眼宽', format(result.cases.stress.referenceEqualizedEye.width, 'UI')]] : []),
  ] : []
  get('metrics-table').hidden = !measured
  get('metrics').replaceChildren(...metrics.map(([label, value]) => {
    const row = document.createElement('tr')
    row.insertCell().textContent = label
    row.insertCell().textContent = value
    return row
  }))
  const findings = result.orientations ? result.orientations.flatMap(side => {
    const branches = side.loading?.filter(item => item.pin) ?? []
    const open = branches.map(item => `${item.pin} 开路 ${format(item.lengthMm, 'mm')}（${item.viaCount} 个换层过孔）`)
    return [orientationVerdict(side) + '。' + (open.length ? open.join('、') + '。' : ''), ...findingsFor(side)]
  }) : findingsFor(result)
  get('findings').replaceChildren(...findings.map(text => {
    const item = document.createElement('li')
    item.textContent = text
    return item
  }))
  const notes = [
    result.usesExternalModels ? '结论覆盖选中 PCB 路径、已载入的通道模型和当前档位。' :
      '结论只针对选中 PCB 路径和档位。收发器、线缆和协议工作状态需另行验证。',
    ...(result.topology ? ['分支网络的长度、传播时延与沿程阻抗采用最短铜线路径。频响和眼图计算包含所有支路。'] : []),
    ...(candidate.protocol === 'rgmii' ? [result.usesExternalModels ? 'RGMII 固件设置需按列出的条件确认。' : 'RGMII 使用假定驱动与接收负载。固件设置需按列出的条件确认。'] : []),
    ...(candidate.protocol === 'ethernet' ? [result.usesExternalModels ? 'MDI 按报告列出的模型范围评估。' : 'MDI 只评估当前 PCB 铜线段。磁性器件、网线和复杂线码未纳入。'] : []),
    ...(candidate.protocol === 'dphy' ? ['D-PHY 只估算 HS 差分传输。LP 状态和数据相对时钟的时序需另行验证。'] : []),
  ]
  get('scope').textContent = notes.join(' ')
  get('plots').hidden = !measured
  if (measured) {
    const alternates = result.alternatePlots ?? (result.alternatePlot ? [result.alternatePlot] : [])
    get('chart-orientation-field').hidden = !alternates.length
    chartOrientation.replaceChildren(...[result.displayOrientation, ...alternates.map(item => item.orientation)].filter(Boolean)
      .sort().map(side => option(side, orientationLabel(side))))
    chartOrientation.value = result.displayOrientation ?? ''
    kind.replaceChildren(...[
      ...(result.eye ? [['eye', '归一化眼图']] : []),
      ['z', '沿程阻抗'], ['s21', '插入损耗'], ['s11', '反射'],
    ].map(([id, label]) => option(id, label)))
    draw()
  }
  get('verdict').focus()
}

function draw() {
  if (!result?.sweep || get('plots').hidden) return
  const alternates = result.alternatePlots ?? (result.alternatePlot ? [result.alternatePlot] : [])
  const plot = alternates.find(item => item.orientation === chartOrientation.value) ?? result
  const hints = {
    eye: `横轴为 2 UI。纵轴为归一化摆幅，假设驱动上升沿 ${format(plot.risePs, 'ps', 0)}。`,
    z: `横轴为走线距离 0–${format(plot.lengthMm, 'mm')}。空白处缺少确认的参考地。`,
    s21: `横轴为 ${format(plot.sweepStartMHz, 'MHz')} 到 ${format(plot.sweepEndMHz, 'MHz')}（对数）。纵轴为 dB。`,
    s11: `横轴为 ${format(plot.sweepStartMHz, 'MHz')} 到 ${format(plot.sweepEndMHz, 'MHz')}（对数）。纵轴为 dB。`,
  }
  const key = kind.value
  const title = kind.selectedOptions[0].textContent
  get('chart-title').textContent = title
  get('chart-note').textContent = hints[key]
  chart.setAttribute('aria-label', title + '。' + hints[key])
  const w = chart.clientWidth, h = chart.clientHeight, dpi = window.devicePixelRatio || 1
  if (w < 100 || h < 50) return
  chart.width = w * dpi
  chart.height = h * dpi
  const ctx = chart.getContext('2d')
  ctx.scale(dpi, dpi)
  const left = 44, right = w - 12, top = 14, bottom = h - 15
  const css = getComputedStyle(interfaceRoot().host || document.documentElement)
  const limit = key === 'z' ? Math.max(plot.targetOhms * 1.5, ...plot.sections.map(item => item.ohms ?? 0)) : 0
  const [min, max] = key === 'eye' ? [-1.4, 1.4] : key === 'z' ? [0, Math.ceil(limit / 50) * 50] :
    key === 's21' ? [-30, 0] : [-60, 0]
  const x = fraction => left + fraction * (right - left)
  const y = value => bottom - (Math.min(max, Math.max(min, value)) - min) / (max - min) * (bottom - top)
  ctx.font = '12px Segoe UI'
  ctx.textBaseline = 'middle'
  for (let i = 0; i <= 4; i++) {
    const value = min + i * (max - min) / 4
    ctx.strokeStyle = css.getPropertyValue('--line')
    ctx.fillStyle = css.getPropertyValue('--muted')
    ctx.fillText(String(Number(value.toFixed(2))), 4, y(value))
    polyline([[0, value], [1, value]])
  }
  function polyline(points) {
    ctx.beginPath()
    ctx.moveTo(x(points[0][0]), y(points[0][1]))
    for (const [fraction, value] of points.slice(1)) ctx.lineTo(x(fraction), y(value))
    ctx.stroke()
  }
  ctx.strokeStyle = css.getPropertyValue('--accent')
  if (key === 'eye') {
    ctx.globalAlpha = 0.18
    for (const trace of plot.eye.traces) polyline(trace.map((value, i) => [i / (trace.length - 1), value]))
    ctx.globalAlpha = 1
  } else if (key === 'z') {
    for (const item of plot.sections) if (item.ohms !== null) polyline([
      [item.startMm / plot.lengthMm, item.ohms],
      [(item.startMm + item.lengthMm) / plot.lengthMm, item.ohms],
    ])
  } else polyline(plot.sweep.map((sample, i) => [i / (plot.sweep.length - 1), sample[key]]))
}

get('reload').addEventListener('click', refresh)
get('signal-form').addEventListener('submit', analyze)
get('compare-modes').addEventListener('click', compareModes)
get('basic-one').addEventListener('click', () => analyzeBasic(false))
get('basic-group').addEventListener('click', () => analyzeBasic(true))
chartOrientation.addEventListener('change', draw)
protocol.addEventListener('change', () => updateProtocol())
mode.addEventListener('change', updateMode)
signal.addEventListener('change', () => updateSignal())
get('identify-remote').addEventListener('submit', event => {
  event.preventDefault()
  if (!remoteConfig) return
  const credential = get('identify-key').value
  get('identify-key').value = ''
  const selectedOnly = event.submitter?.id === 'identify-selection'
  void runIdentification(remoteConfig, credential, { selectedOnly, scope: selectedOnly ? undefined : pendingKeyScope })
})
get('manual-protocol').replaceChildren(...Object.entries(protocolLabels).map(([id, label]) => option(id, label)))
get('manual-protocol').value = 'usb2'
get('manual-protocol').addEventListener('change', updateManualFields)
get('manual-p').addEventListener('input', updateManualFields)
get('manual-n').addEventListener('input', updateManualFields)
get('manual-form').addEventListener('submit', event => {
  event.preventDefault()
  if (!snapshot) return
  try {
    const candidate = buildSignal(snapshot, manualValues(), 'manual')
    const key = signalKey(candidate)
    if (!candidates().some(item => signalKey(item) === key)) manualCandidates.push(candidate)
    showCandidates(key)
    get('manual-panel').open = false
    get('manual-status').textContent = ''
    busy(false)
  } catch (error) {
    get('manual-status').textContent = String(error?.message || error)
  }
})
kind.addEventListener('change', draw)
window.addEventListener('resize', draw)
void refresh()
