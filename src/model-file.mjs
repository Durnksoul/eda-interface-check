const tokenNumber = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i
export const modelFileLimit = 4 * 1024 * 1024

function lines(text, comment) {
  if (typeof text !== 'string' || text.length > modelFileLimit) throw new Error('模型文件超过 4 MiB 或内容无效。')
  return text.replace(/^\uFEFF/, '').split(/\r?\n/).map(row => row.split(comment, 1)[0].trim()).filter(Boolean)
}

export function parseTouchstone(filename, text) {
  const ports = Number(/\.s([24])p$/i.exec(filename)?.[1])
  if (!ports) throw new Error('请选择 .s2p 或 .s4p 文件。')
  const rows = []
  let format, scale, reference
  let fields = []
  const width = 1 + 2 * ports ** 2
  for (const line of lines(text, '!')) {
    if (line.startsWith('#')) {
      const header = /^#\s*(HZ|KHZ|MHZ|GHZ)\s+S\s+(RI|MA|DB)\s+R\s+([\d.e+-]+)$/i.exec(line.toUpperCase())
      if (!header || format || !Number.isFinite(+header[3]) || +header[3] <= 0) {
        throw new Error('需要 Touchstone 1.x 的显式频率单位、RI/MA/DB S 参数和统一参考阻抗。')
      }
      scale = { HZ: 1, KHZ: 1e3, MHZ: 1e6, GHZ: 1e9 }[header[1]]
      format = header[2]
      reference = +header[3]
      continue
    }
    const tokens = line.split(/\s+/)
    if (!format || tokens.some(token => !tokenNumber.test(token) || !Number.isFinite(Number(token)))) {
      throw new Error('发现无效网络数据或当前版本不支持的 Touchstone 关键字。')
    }
    fields.push(...tokens.map(Number))
    if (fields.length < width) continue
    const hz = fields[0] * scale
    if (fields.length !== width || !Number.isFinite(hz) || hz < 0 || hz <= (rows.at(-1)?.hz ?? -1)) {
      throw new Error('频点需要递增，每个频点的数据须完整。')
    }
    const values = []
    for (let i = 1; i < fields.length; i += 2) {
      const [x, y] = [fields[i], fields[i + 1]]
      const magnitude = format === 'DB' ? 10 ** (x / 20) : x
      const phase = y * Math.PI / 180
      if (format !== 'RI' && (!(magnitude >= 0) || !Number.isFinite(magnitude))) throw new Error('S 参数幅度无效。')
      values.push(format === 'RI' ? [x, y] : [magnitude * Math.cos(phase), magnitude * Math.sin(phase)])
    }
    rows.push({ hz, values })
    fields = []
  }
  if (fields.length || !rows.length) throw new Error('文件缺少完整频点。')
  return { ports, rows, format, reference }
}

const ibisScale = { '': 1, T: 1e12, G: 1e9, M: 1e6, k: 1e3, K: 1e3, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 }
function ibisValue(token = '', unit) {
  if (!token || /^NA$/i.test(token)) return undefined
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)([TGMkKmunpf]?)([a-zA-ZΩ]*)$/i.exec(token)
  if (!match || (match[3] && match[3].toLowerCase() !== unit && !(unit === 'ohm' && match[3] === 'Ω'))) {
    throw new Error('IBIS 数值或单位无效（' + token + '）。')
  }
  const value = Number(match[1]) * ibisScale[match[2]]
  if (!Number.isFinite(value) || value < 0) throw new Error('IBIS 寄生参数无效。')
  return value
}

export function readIbis(text) {
  const models = new Map(), components = new Map(), selectors = new Map()
  let section = '', model, component, selector
  const comment = /^\uFEFF?\s*\[Comment Char\]\s+(\S)_char/im.exec(text)?.[1] ?? '|'
  for (const row of lines(text, comment)) {
    const tag = /^\[([^\]]+)\]\s*(.*)$/.exec(row)
    if (tag) {
      section = tag[1].toLowerCase()
      const name = tag[2].trim()
      if (section === 'component' || section === 'model' || section === 'model selector') {
        const records = { component: components, model: models, 'model selector': selectors }[section]
        if (!name || records.has(name.toUpperCase())) throw new Error('IBIS 包含空名称或重复定义。')
        const entry = { name }
        records.set(name.toUpperCase(), entry)
        if (section === 'component') component = Object.assign(entry, { pins: new Map(), pkg: {} })
        if (section === 'model') model = entry
        if (section === 'model selector') selector = Object.assign(entry, { choices: [] })
      }
      if (component && section === 'package model') component.packageModel = true
      continue
    }
    const [field, ...values] = row.split(/\s+/)
    if (section === 'model' && model) {
      if (field.toLowerCase() === 'model_type') model.type = values[0]
      if (field.toLowerCase() === 'c_comp') model.cap = values
    } else if (section === 'package' && component) {
      const key = { r_pkg: 'r', l_pkg: 'l', c_pkg: 'c' }[field.toLowerCase()]
      if (key) component.pkg[key] = values
    } else if (section === 'pin' && component && values.length >= 2) {
      const pin = field.toUpperCase()
      if (component.pins.has(pin)) throw new Error('IBIS 包含重复的引脚 ' + field + '。')
      component.pins.set(pin, { model: values[1].toUpperCase(), parasitics: values.slice(2, 5) })
    } else if (section === 'model selector' && selector) selector.choices.push(field.toUpperCase())
  }
  if (!models.size) throw new Error('未找到 IBIS 的 [Model] 段。')
  return { models, components, selectors }
}

export function ibisReceiver(file, componentPart, pins, modelName) {
  const component = file.components.get(String(componentPart).trim().toUpperCase())
  if (!component || component.packageModel) throw new Error('IBIS 缺少与 PCB 完整料号一致的 [Component]，或使用了独立封装模型。')
  const result = pins.map(number => {
    const pin = component.pins.get(String(number).toUpperCase())
    const choices = file.selectors.get(pin?.model)?.choices ?? [pin?.model]
    const selected = modelName?.trim().toUpperCase() || (choices.length === 1 ? choices[0] : undefined)
    const model = choices.includes(selected) && file.models.get(selected)
    if (!model || !/^(?:input|i\/o)$/i.test(model.type ?? '')) {
      throw new Error('IBIS 焊盘 ' + number + ' 缺兼容的 Input／I/O 模型，或需明确选择 [Model Selector] 中的名称。')
    }
    const unpack = (idx, key, unit, corner) => ibisValue(pin.parasitics[idx], unit) ??
      ibisValue(component.pkg[key]?.[corner], unit) ?? ibisValue(component.pkg[key]?.[0], unit)
    const entries = [0, 1, 2].map(corner => ({
      r: unpack(0, 'r', 'ohm', corner), l: unpack(1, 'l', 'h', corner), c: unpack(2, 'c', 'f', corner),
      die: ibisValue(model.cap?.[corner], 'f') ?? ibisValue(model.cap?.[0], 'f'),
    }))
    if (entries.some(entry => !Object.values(entry).every(Number.isFinite))) {
      throw new Error('IBIS 焊盘 ' + number + ' 缺 C_comp 或封装 R/L/C 参数。')
    }
    return { number, name: model.name, entries }
  })
  if (result.length === 2 && result[0].entries.some((entry, index) =>
    Object.keys(entry).some(key => entry[key] !== result[1].entries[index][key]))) {
    throw new Error('P/N 两个 IBIS 接收端的寄生参数不同，当前差分模型无法还原不对称负载。')
  }
  const [typical, minimum, maximum] = result[0].entries
  const factor = result.length === 2 ? 2 : 1
  const transform = ({ r, l, c, die }) => ({ r: r * factor, l: l * factor, c: c / factor, die: die / factor })
  return { pins: result.map(({ number, name }) => ({ number, name })), typical: transform(typical),
    stress: transform(Object.fromEntries(Object.keys(typical).map(key =>
      [key, Math.max(typical[key], minimum[key], maximum[key])]))), component: component.name }
}

export function inspectModelFile(filename, text) {
  if (/\.ibs$/i.test(filename)) return [...readIbis(text).models.values()].map(model =>
    [model.name, model.type ?? '类型未知', 'C_comp 典型值 ' + (model.cap?.[0] ?? '未给出')].join(' · ')).join('\n')
  const { rows, ports, reference, format } = parseTouchstone(filename, text)
  const header = [rows.length + ' 个频点 · ' + reference + ' Ω · ' + format,
    rows[0].hz / 1e6 + ' 至 ' + rows.at(-1).hz / 1e6 + ' MHz']
  if (ports === 4) return [...header, '四端口数据。请在通道仿真中指定 P/N 端口顺序。'].join('\n')
  const db = value => -20 * Math.log10(Math.hypot(...value))
  const worst = rows.reduce((a, b) => db(a.values[1]) >= db(b.values[1]) ? a : b)
  const minReturn = rows.reduce((a, b) => db(a.values[0]) <= db(b.values[0]) ? a : b)
  const label = value => Number.isFinite(value) ? value.toFixed(2) : '∞'
  return [...header, '最大插损 ' + label(db(worst.values[1])) + ' dB @ ' + worst.hz / 1e6 + ' MHz',
    '最小输入回损 ' + label(db(minReturn.values[0])) + ' dB @ ' + minReturn.hz / 1e6 + ' MHz'].join('\n')
}
