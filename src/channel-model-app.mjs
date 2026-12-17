import { modelFileLimit, parseTouchstone, readIbis } from './model-file.mjs'

const get = id => document.getElementById('external-' + id)
let scope, changed
let fixture, receiver
let readVersion = 0
const pending = new Set()
const errors = new Map()

function status() {
  get('status').textContent = [
    ...errors.values(), ...(pending.size ? ['正在读取模型文件…'] : []),
    ...(fixture ? [fixture.name + ' · ' + fixture.data.rows.length + ' 个频点'] : []),
    ...(receiver ? [receiver.name + ' · ' + receiver.data.models.size + ' 个模型'] : []),
  ].join('。')
  get('s2p-fields').hidden = fixture?.data.ports !== 2
  get('s4p-fields').hidden = fixture?.data.ports !== 4
}

export function setChannelModelScope(key, refs, onChange) {
  changed = onChange
  get('panel').hidden = !key
  get('refs').replaceChildren(...[...new Set(refs)].filter(Boolean).sort().map(ref => new Option(ref)))
  if (scope === key) return
  scope = key
  readVersion++
  fixture = receiver = undefined
  pending.clear()
  errors.clear()
  get('form').reset()
  get('ibis').disabled = get('touchstone').disabled = false
  status()
}

export const setChannelModelBusy = value => { get('fields').disabled = value }

async function readFile(kind) {
  const version = readVersion
  const input = get(kind)
  const file = input.files[0]
  const assign = value => {
    if (kind === 'touchstone') fixture = value
    else receiver = value
  }
  assign(undefined)
  errors.delete(kind)
  if (!file) {
    status()
    changed?.()
    return
  }
  pending.add(kind)
  input.disabled = true
  status()
  changed?.()
  try {
    if (file.size > modelFileLimit) throw new Error('模型文件超过 4 MiB。')
    const content = await file.text()
    if (version !== readVersion) return
    const data = kind === 'touchstone' ? parseTouchstone(file.name, content) : readIbis(content)
    assign({ name: file.name, data })
  } catch (error) {
    if (version === readVersion) errors.set(kind, String(error?.message || error))
  } finally {
    if (version === readVersion) {
      pending.delete(kind)
      input.disabled = false
      status()
    }
  }
}

export function channelModelsForRun() {
  if (pending.size) throw new Error('模型文件仍在读取，请稍后重算。')
  if (errors.size) throw new Error([...errors.values()].join('。'))
  if (!fixture && !receiver) return undefined
  return {
    ...(fixture ? { fixture: { ...fixture, ref: get('fixture-ref').value.trim().toUpperCase(),
      differential: get('s2p-mode').value === 'diff' ? true : get('s2p-mode').value === 'single' ? false : undefined,
      pcbPort: Number(get('pcb-port').value),
      portOrder: get('port-order').value.trim().split(/[\s,，]+/).map(Number),
      delayNs: get('delay').value === '' ? undefined : get('delay').valueAsNumber,
    } } : {}),
    ...(receiver ? { receiver: { ...receiver, ref: get('receiver-ref').value.trim().toUpperCase(),
      modelName: get('model-name').value.trim() } } : {}),
  }
}

get('touchstone').addEventListener('change', () => void readFile('touchstone'))
get('ibis').addEventListener('change', () => void readFile('ibis'))
get('form').addEventListener('submit', event => event.preventDefault())
get('form').addEventListener('change', event => {
  if (event.target.type !== 'file') changed?.()
})
get('clear').addEventListener('click', () => {
  const key = scope
  const refs = [...get('refs').options].map(item => item.value)
  scope = undefined
  setChannelModelScope(key, refs, changed)
  changed?.()
})
