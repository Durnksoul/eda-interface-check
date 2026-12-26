import { interfaceRoot } from './interface-root.mjs'
import { readMicroSdBus, simulateMicroSdBus } from './microsd-bus.mjs'
import { sdBusFormats, sdModesForBus, suggestedSdBus } from './microsd-profile.mjs'
import { channelModelsForRun } from './channel-model-app.mjs'
import { showPartModelReport } from './part-model-app.mjs'

const get = id => interfaceRoot().getElementById('sd-' + id)
const bus = get('bus'), mode = get('mode')
let selected, working = false
const num = (value, digits = 2) => Number.isFinite(value) ? value.toFixed(digits) : null

export function setMicroSdSelection(snapshot, candidate, onBusy) {
  const previous = selected?.port.ref === candidate?.sd?.ref && selected?.snapshot.board.uuid === snapshot?.board.uuid
  const port = snapshot?.microSd?.find(item => item.ref === candidate?.sd?.ref)
  selected = port ? { snapshot, candidate, port, onBusy } : undefined
  get('panel').hidden = !selected
  get('results').replaceChildren()
  get('status').textContent = ''
  if (!selected) return
  get('connector').textContent = '卡座 ' + port.ref + ' · 供电网络 ' + port.supply
  if (previous) return
  bus.replaceChildren(...Object.entries(sdBusFormats).map(([id, item]) => new Option(item.name, id)))
  bus.value = suggestedSdBus(port, snapshot.routed)
  updateModes()
}

function updateModes() {
  mode.replaceChildren(...sdModesForBus(bus.value).map(item => new Option(item.label, item.id)))
  get('results').replaceChildren()
  get('status').textContent = ''
}

function metrics(line) {
  const add = (value, suffix, digits) => Number.isFinite(value) ? num(value, digits) + suffix : ''
  return [add(line.lengthMm, ' mm'), add(line.impedanceOhms, ' Ω', 1), add(line.lossDb, ' dB 插损'),
    add(line.delayPs, ' ps 延迟', 0), add(line.clockHarmonicLossDb, ' dB 三次谐波衰减'),
    add(line.eye?.width, ' UI 眼宽'), add(line.reverseEye?.width, ' UI 反向眼宽')].filter(Boolean).join(' · ') || '—'
}

async function run(all) {
  if (!selected || working) return
  const { snapshot, port, candidate, onBusy } = selected
  working = true
  onBusy?.(true)
  get('fields').disabled = true
  const body = get('results')
  body.replaceChildren()
  try {
    get('status').textContent = '正在读取卡座与主机之间的走线…'
    const input = await readMicroSdBus(eda, snapshot, port, bus.value)
    const modes = all ? sdModesForBus(bus.value).map(item => item.id) : [mode.value]
    const models = channelModelsForRun()
    const results = []
    for (const id of modes) {
      await new Promise(resolve => setTimeout(resolve, 0))
      const result = simulateMicroSdBus(input, id, { net: candidate.nets[0], models })
      results.push(result)
      const row = body.insertRow()
      row.insertCell().textContent = result.mode.label
      row.insertCell().textContent = result.verdict
      const basis = row.insertCell()
      const summary = document.createElement('p')
      summary.textContent = result.timing.largestFromClockPs == null ? '未得到完整的相对 CLK 时延。' :
        '已计算路径相对 CLK 的最大传播时延差 ' + num(result.timing.largestFromClockPs, 0) + ' ps。'
      basis.append(summary)
      const list = document.createElement('ul')
      for (const line of result.lines) {
        const li = document.createElement('li')
        const facts = [...(line.limits ?? []), ...(line.problems ?? [])]
        li.textContent = [line.label, line.net, line.verdict, metrics(line), ...facts].filter(Boolean).join(' · ')
        list.append(li)
      }
      basis.append(list, document.createTextNode(result.conditions.join(' ')))
    }
    showPartModelReport(snapshot, results.flatMap(item => item.lines), () => run(all), onBusy)
    get('status').textContent = '已完成 ' + modes.length + ' 档 microSD 板内初筛。'
  } catch (error) { get('status').textContent = String(error?.message || error) }
  finally {
    working = false
    get('fields').disabled = false
    onBusy?.(false)
  }
}

bus.addEventListener('change', updateModes)
get('form').addEventListener('submit', event => { event.preventDefault(); void run(false) })
get('compare').addEventListener('click', () => run(true))

