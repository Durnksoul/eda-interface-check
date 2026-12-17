// Passive power-plane network. Each mesh cell is shunted to the verified ground
// plane; intercell copper, vias and component branches use complex impedances.
export const scenarios = {
  typical: { df: 0.020, cap: [0.02, 0.5], diode: [0.05, 0.25], feed: [0.04, 0.5] },
  stress: { df: 0.012, cap: [0.10, 2], diode: [0.25, 0.75], feed: [0.27, 3] },
}

function impedanceAt(mesh, frequency, settings) {
  const w = 2 * Math.PI * frequency
  const n = mesh.caps.length
  const branches = [...mesh.elements, ...mesh.terms.map(term => {
    const [r, nh] = settings[term.type]
    return { ...term, r, l: nh * 1e-9 }
  })]
  const band = 1 + branches.reduce((span, { a, b }) => b < 0 ? span : Math.max(span, Math.abs(a - b)), 0)
  const re = new Float64Array(n * band), im = new Float64Array(n * band)
  const at = (a, b) => Math.min(a, b) * band + Math.abs(a - b)
  const rhs = [...new Set(mesh.ports.map(port => port.node))].map(node => {
    const re = new Float64Array(n), im = new Float64Array(n)
    re[node] = 1
    return { node, re, im }
  })
  for (let i = 0; i < n; i++) {
    re[i * band] = w * mesh.caps[i] * settings.df + 1e-10
    im[i * band] = w * mesh.caps[i]
  }
  const skin = Math.sqrt(Math.PI * frequency * (4e-7 * Math.PI) * 1.72e-8)
  for (const { a, b, r, l, c, skin: squares } of branches) {
    const resistance = Math.hypot(r, (squares ?? 0) * skin)
    const reactance = w * l - (c ? 1 / (w * c) : 0)
    const d = resistance * resistance + reactance * reactance
    const g = resistance / d, h = -reactance / d
    re[a * band] += g
    im[a * band] += h
    if (b < 0) continue
    re[b * band] += g
    im[b * band] += h
    re[at(a, b)] -= g
    im[at(a, b)] -= h
  }
  for (let i = 0; i < n; i++) {
    const start = i * band
    const rr = re[start], ii = im[start], d = rr * rr + ii * ii
    const end = Math.min(n, i + band)
    if (!(d > 1e-36) || !Number.isFinite(d)) throw new Error('回流网格求解未收敛。')
    for (let j = i + 1; j < end; j++) {
      const r = re[start + j - i], q = im[start + j - i]
      if (!r && !q) continue
      const ar = (r * rr + q * ii) / d, ai = (q * rr - r * ii) / d
      let slot = j * band
      for (let k = j; k < end; k++, slot++) {
        const br = re[start + k - i], bi = im[start + k - i]
        re[slot] -= ar * br - ai * bi
        im[slot] -= ar * bi + ai * br
      }
      for (const vector of rhs) {
        vector.re[j] -= ar * vector.re[i] - ai * vector.im[i]
        vector.im[j] -= ar * vector.im[i] + ai * vector.re[i]
      }
    }
  }
  for (const vector of rhs) for (let i = n - 1; i >= 0; i--) {
    const start = i * band
    const rr = re[start], ii = im[start], d = rr * rr + ii * ii
    let vr = vector.re[i], vi = vector.im[i]
    for (let j = i + 1; j < Math.min(n, i + band); j++) {
      const ar = re[start + j - i], ai = im[start + j - i]
      vr -= ar * vector.re[j] - ai * vector.im[j]
      vi -= ar * vector.im[j] + ai * vector.re[j]
    }
    vector.re[i] = (vr * rr + vi * ii) / d
    vector.im[i] = (vi * rr - vr * ii) / d
  }
  return new Map(rhs.map(({ node, re, im }) => [node, [Math.max(0, re[node]), im[node]]]))
}

const sweeps = new WeakMap()
const frequencies = [...new Set([1e3, 0.5e6, 2e6, 5e6, 10e6, 240e6, 700e6,
  ...Array.from({ length: 56 }, (_, i) => (20 + i * 20) * 1e6),
  ...Array.from({ length: 29 }, (_, i) => (1200 + i * 100) * 1e6)])].sort((a, b) => a - b)

export function solveUsbReturnMesh(mesh, stress) {
  let stored = sweeps.get(mesh)
  if (!stored) { stored = new Map(); sweeps.set(mesh, stored) }
  if (stored.has(stress)) return stored.get(stress)
  const settings = stress ? scenarios.stress : scenarios.typical
  const samples = frequencies.map(f => impedanceAt(mesh, f, settings))
  const ports = new Map(mesh.ports.map(({ key, node }) => [key, samples.map(sample => sample.get(node))]))
  const response = (key, frequency) => {
    const values = ports.get(key)
    if (!values) return null
    if (frequency <= frequencies[0]) return values[0]
    let low = 0, high = frequencies.length - 1
    if (frequency >= frequencies[high]) return values[high]
    while (high - low > 1) {
      const middle = (low + high) >> 1
      if (frequencies[middle] <= frequency) low = middle
      else high = middle
    }
    const mix = (frequency - frequencies[low]) / (frequencies[high] - frequencies[low])
    return values[low].map((value, i) => value + (values[high][i] - value) * mix)
  }
  const summary = mesh.ports.map(({ key }) => ({ key, nyquistOhms: Math.hypot(...response(key, 240e6)),
    edgeOhms: Math.hypot(...response(key, 700e6)) }))
  if (summary.some(item => !Number.isFinite(item.nyquistOhms) || !Number.isFinite(item.edgeOhms))) {
    throw new Error('回流网格得到无效阻抗。')
  }
  const result = { response, summary }
  stored.set(stress, result)
  return result
}
