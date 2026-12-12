import { checkWiring, readContract } from '../src/check.mjs'
import sampleContract from '../examples/camera-contract.json'
import sampleNetlist from '../examples/open-and-short.json'

const get = id => document.getElementById(id)
const contract = get('contract')
const status = get('status')
const report = get('report')
const inputs = ['contract-file', 'contract', 'template', 'check', 'demo'].map(get)
const problemNames = {
  SHORT: '短接', SWAPPED: '反接', OPEN: '漏接或空网', MISSING_COMPONENT: '找不到器件',
  MISSING_PIN: '找不到引脚', NET_MISMATCH: '两端网络不同', GROUP_SPLIT: '应共网的连接被分开',
}

function setStatus(message, error = false) {
  status.textContent = message
  status.dataset.error = String(error)
}

function showReport(result, source) {
  const { passed, summary, links, issues } = result
  const verdict = get('verdict')
  verdict.textContent = `${passed ? '通过' : '未通过'} · ${summary.passed}/${summary.checked} 条连接通过`
  verdict.dataset.result = passed ? 'pass' : 'fail'
  get('report-source').textContent = source + ' · ' + result.interface
  const issueList = get('issues')
  issueList.hidden = !issues.length
  issueList.replaceChildren(...issues.map(issue => {
    const { code, links, pin, net, nets, fromNet, toNet, group } = issue
    const item = document.createElement('li')
    const details = [pin && `${pin.ref}:${pin.pin}`, net, ...(nets ?? []), fromNet, toNet, group].filter(Boolean)
    item.textContent = [problemNames[code] ?? code, links.join(' / '), ...details].join(' · ')
    return item
  }))
  get('report-rows').replaceChildren(...links.map(link => {
    const row = document.createElement('tr')
    const pinText = pin => `${pin.ref}:${pin.pin} · ${pin.net ?? problemNames[pin.status] ?? pin.status}`
    for (const text of [link.id, pinText(link.from), pinText(link.to)]) row.insertCell().textContent = text
    const result = row.insertCell()
    result.textContent = link.passed ? '通过' : '未通过'
    result.dataset.result = link.passed ? 'pass' : 'fail'
    return row
  }))
  report.hidden = false
}

get('contract-file').addEventListener('change', async event => {
  const [file] = event.target.files
  if (!file) return
  event.target.value = ''
  report.hidden = true
  contract.value = ''
  inputs.forEach(input => { input.disabled = true })
  try {
    contract.value = await file.text()
    setStatus('已读取 ' + file.name)
  } catch (error) {
    setStatus('读取接线表失败。' + String(error?.message || error), true)
  } finally {
    inputs.forEach(input => { input.disabled = false })
  }
})

get('template').addEventListener('click', () => {
  report.hidden = true
  contract.value = JSON.stringify(sampleContract, null, 2)
  get('contract-editor').open = true
  setStatus('已填入示例。检查实板前，请把位号和引脚改成当前 PCB 对应的值。')
})

get('demo').addEventListener('click', () => {
  setStatus('')
  showReport(checkWiring(sampleContract, sampleNetlist), '离线示例')
})

get('checker').addEventListener('submit', async event => {
  event.preventDefault()
  if (get('check').disabled) return
  report.hidden = true
  inputs.forEach(input => { input.disabled = true })
  try {
    if (!contract.value.trim()) throw new Error('请先选择或填写接线表 JSON。')
    const expected = JSON.parse(contract.value.replace(/^\uFEFF/, ''))
    readContract(expected)
    if (typeof eda === 'undefined') throw new Error('请从嘉立创 EDA 专业版打开此面板。')
    setStatus('正在读取当前 PCB 网表…')
    const board = await eda.dmt_Pcb.getCurrentPcbInfo()
    if (!board?.uuid) throw new Error('请先打开目标 PCB 编辑页。')
    const raw = await eda.pcb_Net.getNetlist('JLCEDA')
    const active = await eda.dmt_Pcb.getCurrentPcbInfo()
    if (active?.uuid !== board.uuid || active.parentProjectUuid !== board.parentProjectUuid) {
      throw new Error('读取期间切换了 PCB，请在目标板上重试。')
    }
    const netlist = JSON.parse(String(raw).replace(/^\uFEFF/, ''))
    const result = checkWiring(expected, { board: { name: board.name, uuid: board.uuid }, netlist })
    setStatus('')
    showReport(result, board.name || '当前 PCB')
  } catch (error) {
    setStatus(String(error?.message || error), true)
  } finally {
    inputs.forEach(input => { input.disabled = false })
  }
})
