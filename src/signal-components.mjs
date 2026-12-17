export const isSupply = net => /^(?:GND|VSS|AGND|DGND|PGND|VCC|VDD|AVDD|DVDD|[+]\d|\d+V\d)(?:$|[\d_+.-])/i.test(net ?? '')
export const isGroundNet = net => /^(?:GND|VSS|AGND|DGND|PGND)(?:$|_)/i.test(net ?? '')

export function seriesValue(part) {
  const value = String(part?.value ?? '').trim().replace(/\s/g, '')
  if (/^R\d+$/i.test(part?.ref)) {
    const m = /^(\d+(?:\.\d+)?)([kM]?)(?:Ω|ohm|R)?$/i.exec(value)
    if (m) return { type: 'R', value: Number(m[1]) * ({ k: 1e3, m: 1e6 }[m[2].toLowerCase()] ?? 1) }
  }
  if (/^L\d+$/i.test(part?.ref) && !/ferrite|bead|磁珠|共模/i.test(part.model ?? '')) {
    const match = /^(\d+(?:\.\d+)?)([pnuµμm])H$/i.exec(value)
    const scale = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3 }
    if (match && Number(match[1]) > 0) return { type: 'L', value: Number(match[1]) * scale[match[2].toLowerCase()] }
  }
  if (/^C\d+$/i.test(part?.ref)) {
    const m = /^(\d+(?:\.\d+)?)([pnuµμm])F$/i.exec(value)
    if (m && Number(m[1]) > 0) return { type: 'Cs', value: Number(m[1]) * ({ p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3 }[m[2].toLowerCase()]) }
  }
  return null
}

export function shuntPart(part, net, pin) {
  if (part?.pins.length !== 2 || !part.pins.some(item => item.net === net && String(item.number) === pin)) return null
  const rail = part.pins.find(item => String(item.number) !== pin)?.net
  const value = seriesValue(part)
  return isSupply(rail) && value && value.type !== 'L' ? { ...value, rail } : null
}

// Capacitances are in pF; the conservative values are sensitivity assumptions.
const esdModels = [
  { pattern: /C907837|\bRCLAMP0524P\b/i, name: 'RCLAMP0524P', paired: true, pf: [0.35, 0.75], legPf: [0.6, 0.8], nh: [0.25, 0.75] },
  // Semtech RClamp0524PA, electrical characteristics and flow-through pinout.
  // Data sheet: 0.30/0.40 pF I/O-to-I/O, 0.80 pF maximum I/O-to-ground.
  // The single-leg typical value and package inductance are solver assumptions.
  { pattern: /(?:^|[^a-z0-9])(?:C40960|RCLAMP0524PA(?:TCT)?)(?![a-z0-9])/i, name: 'RClamp0524PA',
    paired: true, pf: [0.30, 0.40], legPf: [0.60, 0.80], nh: [0.25, 0.75],
    activePins: ['1', '2', '4', '5'], flowThroughPins: ['6', '7', '9', '10'] },
  { pattern: /C316049|\b0402ESDA-05N\b/i, name: '0402ESDA-05N', pf: [1.5, 2.5], nh: [0.35, 0.85] },
  { pattern: /\bESD5344D\b/i, name: 'ESD5344D', pf: [0.4, 0.5], nh: [0.25, 0.75] },
]
export const esdModel = part => esdModels.find(item => item.pattern.test([part?.partNumber, part?.model].filter(Boolean).join(' ')))

const legacyEsdMetadata = [
  { maker: 'Semtech / TECH PUBLIC', aliases: ['C907837', 'RCLAMP0524P.TCT'], package: '10 焊盘 ESD 阵列',
    source: 'https://www.semtech.com/products/circuit-protection/low-capacitance/rclamp0524p' },
  { maker: 'Semtech', aliases: ['C40960', 'RClamp0524PATCT'], package: '10 焊盘 · I/O 1/2/4/5 · 直通 6/7/9/10',
    source: 'https://www.semtech.com/products/circuit-protection/low-capacitance/rclamp0524pa' },
  { maker: 'BORN', aliases: ['C316049'], package: '0402 · 双焊盘',
    source: 'https://datasheet.lcsc.com/datasheet/pdf/886bd0be891ed44e5b17b42153dc1cdb.pdf?productCode=C316049' },
  { maker: 'Will Semiconductor', aliases: [], package: '旧版按料号文本匹配',
    source: 'https://www.omnivision-group.com/files/product/files/ESD5344D%20-%20Rev%201.6.pdf#page=3' },
]

export const legacyEsdCatalog = esdModels.map((model, index) => ({
  ...legacyEsdMetadata[index], mpn: model.name, validation: '内置 · 旧版敏感度近似',
  parameters: (model.legPf ? '配对 ' + model.pf.join(' / ') + ' pF，单腿 ' + model.legPf.join(' / ') :
    'C ' + model.pf.join(' / ')) + ' pF，L ' + model.nh.join(' / ') + ' nH',
}))

const toshibaCsiPins = new Set(['A7/A8', 'B7/B8', 'C7/C8', 'D7/D8', 'E7/E8'])
const toshibaCsiSource = 'https://toshiba.semicon-storage.com/info/TC358743XBG_datasheet_en_20260511.pdf?did=35655&prodName=TC358743XBG'
const gm8775cSource = 'https://community.nxp.com/pwmxy87654/attachments/pwmxy87654/imx-processors/174443/1/GM8775C%20%E8%A7%84%E6%A0%BC%E4%B9%A6%20%28%20MIPI%20%E8%BD%AC%E5%8D%95%E5%8F%8C%E9%80%9A%E9%81%93LVDS%29.pdf#page=4'
const cm0Source = 'https://pip-assets.raspberrypi.com/categories/1286-raspberry-pi-compute-module-zero/documents/RP-009251-DS-3-cm0-datasheet.pdf'
const tcDriverSource = 'https://github.com/raspberrypi/linux/blob/rpi-6.18.y/drivers/media/i2c/tc358743.c#L1955-L1992'
const tcToCm0 = [['C8', 'C7', '52', '53'], ['E8', 'E7', '58', '59'], ['D8', 'D7', '55', '56'],
  ['B8', 'B7', '49', '50'], ['A8', 'A7', '46', '47']]
const matchesToshiba = part => /(?:^|[^a-z0-9])TC358743(?:XBG)?(?![a-z0-9])/i.test(part?.manufacturerPart || part?.model || '')
const matchesCm0 = part => /(?:^|[^a-z0-9])CM0(?:\s*Lite)?(?![a-z0-9])/i.test(part?.manufacturerPart || part?.model || '')

export function dphyOperatingProfile(candidate, components, routed) {
  if (candidate.protocol !== 'dphy') return undefined
  const pinNet = (part, pin) => part.pins.find(item => String(item.number).toUpperCase() === pin)?.net
  const involved = components.filter(part => candidate.endpoints.includes(part.ref))
  const tx = involved.find(matchesToshiba), rx = involved.find(matchesCm0)
  if (!tx || !rx) return undefined
  const sourceClock = pinNet(tx, 'H5')
  const hasClock = sourceClock && components.some(part => part !== tx &&
    /(?:^|\s)27\s*MHz(?:\s|$)/i.test(part.value ?? part.model ?? '') && part.pins.some(pin => pin.net === sourceClock))
  if (!hasClock) return undefined
  const pairs = tcToCm0.map(([tp, tn, rp, rn]) =>
    [[pinNet(tx, tp), pinNet(tx, tn)], [pinNet(rx, rp), pinNet(rx, rn)]])
  if (!pairs.every(([a, b]) => a.every((net, i) => net && net === b[i] && routed.has(net))) ||
      !pairs.some(([a]) => a.every((net, i) => candidate.nets[i] === net))) return undefined
  return { receiver: rx.ref, transmitter: tx.ref, ratesMbps: [594, 972], source: tcDriverSource }
}

function dphyEndpoints(refs, parts, terminalPins) {
  return refs.map((ref, index) => {
    const part = parts.get(ref)
    const model = part?.model ?? ''
    const pins = terminalPins?.[index] ?? []
    if (matchesToshiba(part) &&
        toshibaCsiPins.has(pins.map(pin => pin.toUpperCase()).sort().join('/'))) {
      return { ref, model: 'TC358743XBG', role: 'CSI-2 TX', maxLaneMbps: 1000, source: toshibaCsiSource }
    }
    if (/\bGM8775C\b/i.test(model)) {
      return { ref, model: 'GM8775C', role: 'DSI RX', maxLaneMbps: 1000, source: gm8775cSource }
    }
    if (matchesCm0(part)) {
      return { ref, model: 'Raspberry Pi CM0', targetOhms: 100, maxPairLengthMismatchMm: 0.15,
        missing: '缺单通道最高速率。', source: cm0Source }
    }
    if (part?.partNumber === 'C5213756' || /\bHC-FPC-05-09-22RLTAG\b/i.test(model)) {
      return { ref, model: 'HC-FPC-05-09-22RLTAG', role: 'FPC', missing: '缺排线和外接屏的型号与速率。' }
    }
    return { ref, model: model.trim().split(/\s+/)[0] || undefined, missing: '缺端点速率和端接参数。' }
  })
}

export function dphyRatingsFromNetlist(candidate, components) {
  if (candidate.protocol !== 'dphy' || candidate.nets.length !== 2) return []
  const ends = components.flatMap(part => {
    const pins = candidate.nets.map(net => part.pins.filter(pin => pin.net === net))
    return pins.every(matches => matches.length === 1) ? [{ part, pins: pins.map(([pin]) => String(pin.number)) }] : []
  })
  return dphyEndpoints(ends.map(({ part }) => part.ref), new Map(ends.map(({ part }) => [part.ref, part])),
    ends.map(({ pins }) => pins)).filter(item => Number.isFinite(item.maxLaneMbps))
}

export function routeConditions(candidate, endpoints, parts, terminalPins) {
  const conditions = []
  const endpointParts = endpoints.map(ref => parts.get(ref))
  const models = endpointParts.map(part => part?.model ?? '').join(' ')
  if (candidate.protocol === 'rgmii' && candidate.role !== 'reference') {
    const direction = /(?:^|[_-])TX/i.test(candidate.id) ? 'TX' : /(?:^|[_-])RX/i.test(candidate.id) ? 'RX' : ''
    const phy = endpointParts.find(part => /RTL8211F/i.test(part?.model ?? ''))
    let strap
    if (phy && direction) {
      const number = direction === 'TX' ? '24' : '25'
      const bias = strapBias(parts, phy.pins.find(pin => String(pin.number) === number)?.net)
      if (bias) strap = `${phy.ref} ${direction}DLY 的硬件绑带${isGroundNet(bias.rail) ? '下拉（默认关闭）' : '上拉（默认开启）'}，经 ${bias.refs.join('、')}。`
    }
    conditions.push(`${strap ?? 'PHY/MAC 的实际延时未确认。'}${direction || '该方向'}需核对固件和 PHY 寄存器，在时钟与数据间提供约 1.5–2 ns 相位差，并核对整组 setup/hold。两端同时加延时也需检查。`)
  }
  if (candidate.protocol === 'dphy') {
    conditions.push('端点须支持该档位，整组时钟与数据须满足 HS 时序。')
  }
  if (candidate.protocol === 'lvds') conditions.push('屏和发送端须支持这一像素时钟、7:1 映射及链路数。')
  if (candidate.protocol === 'ethernet') conditions.push('当前结果仅覆盖这个端点间的 PCB 铜段。整口需核对另侧铜段、磁性器件和网线的规格。')
  if (candidate.protocol === 'rgmii' && candidate.role === 'reference') conditions.push('核对 PHY 时钟输出、接收端频率及端接设置。')
  return { conditions, magnetics: /G2406S/i.test(models),
    ...(candidate.protocol === 'dphy' ? { dphyEndpoints: dphyEndpoints(endpoints, parts, terminalPins) } : {}) }
}

function strapBias(parts, initialNet) {
  const visited = new Set([initialNet])
  const pending = initialNet ? [{ net: initialNet, refs: [] }] : []
  const biases = []
  while (pending.length) {
    const { net, refs } = pending.shift()
    for (const part of parts.values()) {
      if (part.pins.length !== 2 || !part.pins.some(pin => pin.net === net)) continue
      const other = part.pins.find(pin => pin.net !== net)?.net
      const model = seriesValue(part)
      if (!other || model?.type !== 'R') continue
      if (isSupply(other) && model.value >= 1000 && model.value <= 100000) biases.push({ rail: other, refs: [...refs, part.ref] })
      if (model.value <= 100 && !isSupply(other) && refs.length < 2 && !visited.has(other)) {
        visited.add(other)
        pending.push({ net: other, refs: [...refs, part.ref] })
      }
    }
  }
  return biases.length === 1 ? biases[0] : null
}
