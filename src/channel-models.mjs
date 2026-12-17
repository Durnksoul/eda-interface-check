import { ibisReceiver, parseTouchstone, readIbis } from './model-file.mjs'

const add = (a, b) => [a[0] + b[0], a[1] + b[1]]
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]]
const mul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]
const scale = (a, k) => [a[0] * k, a[1] * k]
const mag2 = a => a[0] ** 2 + a[1] ** 2
const div = (a, b) => scale(mul(a, [b[0], -b[1]]), 1 / mag2(b))
const one = [1, 0]
const zero = [0, 0]

export function cascade(a, b) {
  const divisor = sub(one, mul(a.s22, b.s11))
  const forward = div(a.s21, divisor), reverse = div(b.s12, divisor)
  return {
    s11: add(a.s11, mul(mul(a.s12, b.s11), forward)),
    s21: mul(b.s21, forward),
    s12: mul(a.s12, reverse),
    s22: add(b.s22, mul(mul(b.s21, a.s22), reverse)),
  }
}

export const reverseTwoPort = ({ s11, s21, s12, s22 }) => ({ s11: s22, s22: s11, s21: s12, s12: s21 })

function junction(from, to) {
  const reflection = (to - from) / (to + from)
  const transmission = 2 * Math.sqrt(from * to) / (from + to)
  return { s11: [reflection, 0], s22: [-reflection, 0], s21: [transmission, 0], s12: [transmission, 0] }
}

function symmetric(ratio, shunt = false) {
  const denominator = add([2, 0], ratio)
  const reflection = div(scale(ratio, shunt ? -1 : 1), denominator)
  const transmission = div([2, 0], denominator)
  return { s11: reflection, s22: reflection, s21: transmission, s12: transmission }
}

function receiverNetwork(model, hz, ohms) {
  const w = 2 * Math.PI * hz
  return cascade(cascade(symmetric([0, w * model.c * ohms], true),
    symmetric([model.r / ohms, w * model.l / ohms])), symmetric([0, w * model.die * ohms], true))
}

function terminated(network, frequency, ohms, termination, receiver) {
  if (!termination) return network
  const { s11, s22, s12, s21 } = network
  const sourceOhms = termination.sourceOhms ?? ohms
  const loadConductance = termination.loadOhms ? 1 / termination.loadOhms : 0
  const source = [(sourceOhms - ohms) / (sourceOhms + ohms), 0]
  const load = scale([loadConductance, receiver ? 0 : 2 * Math.PI * frequency * (termination.loadF ?? 0)], ohms)
  const reflection = div(sub(one, load), add(one, load))
  const denominator = sub(mul(sub(one, mul(s11, source)), sub(one, mul(s22, reflection))),
    mul(mul(s12, s21), mul(source, reflection)))
  const voltage = div(mul(scale(s21, (1 - source[0]) * 0.5 * (1 + sourceOhms * loadConductance)), add(one, reflection)), denominator)
  return { ...network, voltage }
}

function projectModes(values, pairs) {
  const mode = (out, input, commonOut = false, commonIn = false) => {
    const [p, n] = pairs[out], [q, m] = pairs[input]
    const signOut = commonOut ? 1 : -1, signIn = commonIn ? 1 : -1
    return scale(add(add(values[p * 4 + q], scale(values[p * 4 + m], signIn)),
      scale(add(values[n * 4 + q], scale(values[n * 4 + m], signIn)), signOut)), 0.5)
  }
  const mixed = []
  for (const out of [0, 1]) for (const input of [0, 1]) {
    mixed.push(mag2(mode(out, input, true)), mag2(mode(out, input, false, true)))
  }
  return { s11: mode(0, 0), s21: mode(1, 0), s12: mode(0, 1), s22: mode(1, 1), mixing: Math.max(...mixed) }
}

function validatePassive({ s11, s12, s21, s22 }) {
  const a = mag2(s11) + mag2(s21), d = mag2(s12) + mag2(s22)
  const conjugate = ([re, im]) => [re, -im]
  const off = add(mul(conjugate(s11), s12), mul(conjugate(s21), s22))
  const maxPower = (a + d + Math.hypot(a - d, 2 * Math.sqrt(mag2(off)))) / 2
  if (!Number.isFinite(maxPower) || maxPower > 1.04 ** 2) {
    throw new Error('S 参数呈现增益或明显非无源，当前通道模型仅接受无源网络。')
  }
}

const phase = ([re, im]) => Math.atan2(im, re)
const rotate = (value, phase) => mul(value, [Math.cos(phase), Math.sin(phase)])
const angle = value => Math.atan2(Math.sin(value), Math.cos(value))

function fixtureSamples(spec, differential, target, band) {
  const { ports, reference, rows } = spec.data ?? parseTouchstone(spec.name, spec.text)
  if (ports === 4 && !differential || ports === 2 && spec.differential !== differential) {
    throw new Error('S 参数端口模式与当前单端／差分通道不符。')
  }
  if (rows.length < 2 || rows[0].hz > band.low || rows.at(-1).hz < band.high) {
    throw new Error('S 参数频率范围不足。需要从 ' + formatHz(band.low) + ' 或更低覆盖至 ' + formatHz(band.high) + '。')
  }
  let pairs
  if (ports === 4) {
    const order = spec.portOrder ?? []
    if (!Array.isArray(order) || order.length !== 4 || new Set(order).size !== 4 ||
        !order.every(port => [1, 2, 3, 4].includes(port))) throw new Error('请填写四端口的 PCB 侧 P/N 和外侧 P/N 顺序。')
    pairs = [order.slice(0, 2), order.slice(2)].map(pair => pair.map(port => port - 1))
  } else if (![1, 2].includes(spec.pcbPort)) throw new Error('请选择 .s2p 的 PCB 侧端口。')
  const z0 = ports === 4 ? 2 * reference : reference
  const keys = ['s11', 's21', 's12', 's22']
  const points = rows.map(({ hz, values }) => {
    const result = ports === 4 ? projectModes(values, pairs) : Object.fromEntries(keys.map((key, i) => [key, values[i]]))
    validatePassive(result)
    return { hz, ...(ports === 2 && spec.pcbPort === 2 ? reverseTwoPort(result) : result) }
  })
  const first = points[0], next = points[1]
  const estimated = Math.max(0, -angle(phase(next.s21) - phase(first.s21)) / (2 * Math.PI * (next.hz - first.hz)))
  const delay = spec.delayNs === undefined ? estimated : Number(spec.delayNs) * 1e-9
  if (!Number.isFinite(delay) || delay < 0 || delay > 1e-3) throw new Error('传播时延应为 0 到 1 ms。')
  const through = new Set(['s21', 's12'])
  const input = junction(target, z0), output = junction(z0, target)
  const mixingPower = points.reduce((max, point) => Math.max(max, point.mixing ?? 0), 0)
  return {
    delay, conditions: [
      spec.name + ' 已级联到 ' + spec.ref + '，参考阻抗 ' + z0 + ' Ω，文件范围 ' + formatHz(first.hz) + ' 至 ' + formatHz(points.at(-1).hz) + '。',
      ...(first.hz ? ['低于 ' + formatHz(first.hz) + ' 的少量频点采用首个复数采样点的低频近似。'] : []),
      ...(mixingPower > 0.01 ? ['四端口模型的差模／共模转换峰值超过 −20 dB，眼图只估算差模路径。'] : []),
    ],
    at(hz) {
      let lo = 0, hi = points.length - 1
      while (hi - lo > 1) {
        const mid = (hi + lo) >> 1
        if (points[mid].hz <= hz) lo = mid
        else hi = mid
      }
      const a = points[lo], b = points[hi]
      const fraction = Math.max(0, Math.min(1, (hz - a.hz) / (b.hz - a.hz)))
      const point = Object.fromEntries(keys.map(key => {
        // Remove the dominant transport phase before interpolating transmission.
        const slope = through.has(key) ? 2 * Math.PI * delay : 0
        const left = rotate(a[key], slope * (a.hz - hz)), right = rotate(b[key], slope * (b.hz - hz))
        const sample = add(scale(left, 1 - fraction), scale(right, fraction))
        if (hz <= 0.001) sample[1] = 0
        return [key, sample]
      }))
      return cascade(cascade(input, point), output)
    },
  }
}

const formatHz = hz => hz === 0 ? 'DC' : Number((hz / (hz < 1e6 ? 1e3 : hz < 1e9 ? 1e6 : 1e9)).toPrecision(4)) +
  (hz < 1e6 ? ' kHz' : hz < 1e9 ? ' MHz' : ' GHz')

export function compileChannelModels(options, layout, differential, target, band) {
  if (!options?.fixture && !options?.receiver) return null
  const ends = layout.endpoints ?? []
  function locate(ref) {
    const matches = ends.map(end => end.map(key => {
      const sep = key.lastIndexOf(':')
      return { ref: key.slice(0, sep), pin: key.slice(sep + 1) }
    })).flatMap((end, i) => end.length === (differential ? 2 : 1) && end.every(pin => pin.ref.toUpperCase() === String(ref ?? '').trim().toUpperCase()) ? [{ i, end }] : [])
    if (matches.length !== 1) throw new Error('模型端点 ' + ref + ' 未与当前通道唯一对应。')
    return matches[0]
  }
  const conditions = []
  let fixture, receiver, externalEnd, receiverEnd
  if (options.fixture) {
    externalEnd = locate(options.fixture.ref).i
    fixture = fixtureSamples(options.fixture, differential, target, band)
    conditions.push(...fixture.conditions)
    if (options.fixture.portOrder && (options.fixture.data?.ports === 4 || /\.s4p$/i.test(options.fixture.name))) {
      conditions.push('四端口按 PCB 侧 P/N、外侧 P/N 顺序 ' + options.fixture.portOrder.join('/') + ' 提取差模，视共模端接匹配。')
    }
  }
  if (options.receiver) {
    const spec = options.receiver
    const { i, end } = locate(spec.ref)
    receiverEnd = i
    if (externalEnd === receiverEnd) throw new Error('外接 S 参数与 IBIS 接收器需要绑定到不同的 PCB 端点。')
    const component = layout.modelParts?.find(part => part.ref === end[0].ref)
    const mpn = component?.manufacturerPart
    if (!mpn) throw new Error('PCB 端点 ' + spec.ref + ' 缺完整原厂料号。')
    receiver = ibisReceiver(spec.data ?? readIbis(spec.text), mpn, end.map(pin => pin.pin), spec.modelName)
    conditions.push(spec.name + ' 已加载 ' + spec.ref + ' ' + receiver.component + ' 接收端 ' +
      receiver.pins.map(pin => pin.number + '/' + pin.name).join('、') + ' 的 C_comp 与封装 R/L/C。发送波形和终端门限仍采用初筛假设。')
  }
  return {
    conditions, delay: fixture?.delay ?? 0, reverseForward: receiverEnd === 0,
    wrap(board, stress, hz, termination, reverse) {
      let network = board
      if (fixture) {
        const external = fixture.at(hz)
        network = externalEnd === 0 ? cascade(reverseTwoPort(external), network) : cascade(network, external)
      }
      if (receiver) {
        const load = receiverNetwork(stress ? receiver.stress : receiver.typical, hz, target)
        network = receiverEnd === 0 ? cascade(reverseTwoPort(load), network) : cascade(network, load)
      }
      if (reverse) network = reverseTwoPort(network)
      return terminated(network, hz, target, termination, receiver)
    },
  }
}
