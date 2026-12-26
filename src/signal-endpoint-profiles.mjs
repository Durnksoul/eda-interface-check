const fsSource = 'https://www.st.com/resource/en/datasheet/stm32f407ze.pdf#page=57'
const sramSource = 'https://www.issi.com/WW/pdf/62-65WV51216EALL-BLL.pdf#page=2'
const spiSource = 'https://www.winbond.com/hq/support/documentation/?__locale=en&category=%2F.categories%2Fresources%2Fdatasheet%2F&pno=W25Q128JVSIQ'
const usbSerialSource = 'https://www.wch-ic.com/downloads/CH340DS1_PDF.html'
const partText = part => part.manufacturerPart || part.model || ''
const stmF407 = /\bSTM32F407[A-Z0-9]*\b/i
const stmF407Z = /\bSTM32F407Z[A-Z0-9]*\b/i
const hostModel = /\b(?:STM32|GD32|CH32|AT32|N32G|ESP32|RP20|RP23|LPC|ATSAM|i\.MX|XC[367]|EP[234]|GW[125]|R7F|MIMXRT)/i
const signalRole = /(?:^|[_/-])(?:CLK\d*|SCK\d*|SCLK\d*|DQS\d*|SDIO|DQ\d+|MOSI|MISO|DATA\d+)(?:$|[_/-])/i
const extraBus = /(?:^|[_/-])(?:FSMC|FMC|EBI|EMC|SRAM|SPI\d*|QSPI\d*|OSPI\d*|XIP|FLASH|PSRAM|HYPERBUS|SDRAM|DDR[2-5]?)(?:$|[_/-])/i
export const hasUnclassifiedSignalClue = name => typeof name === 'string' && (extraBus.test(name) || signalRole.test(name))
export const isBasicProtocol = protocol => ['generic', 'sram', 'rom', 'sdram', 'spiflash'].includes(protocol)

export function usb2OperatingProfile(components, [p, n]) {
  const limits = components.flatMap(part => {
    const positive = part.pins.filter(pin => pin.net === p), negative = part.pins.filter(pin => pin.net === n)
    if (positive.length !== 1 || negative.length !== 1) return []
    const [plus] = positive, [minus] = negative
    const names = [plus.name, minus.name].map(name => String(name ?? '').toUpperCase())
    const numbers = [String(plus.number), String(minus.number)]
    const model = partText(part)
    if (stmF407.test(model) && ((stmF407Z.test(model) && numbers.join('/') === '104/103') ||
        /^(?:PA12|OTG_FS_DP)$/.test(names[0]) && /^(?:PA11|OTG_FS_DM)$/.test(names[1]))) {
      return [{ ref: part.ref, allowed: ['low', 'full'], reason: part.ref + ' STM32F407 的 PA12／PA11 接内置 OTG_FS，最高 12 Mb/s。', source: fsSource }]
    }
    if (/\bCH340K\b/i.test(model) && (numbers.join('/') === '1/2' || names.join('/') === 'UD+/UD-')) {
      return [{ ref: part.ref, allowed: ['full'], reason: part.ref + ' CH340K 是 12 Mb/s Full Speed 设备。', source: usbSerialSource }]
    }
    return []
  })
  if (!limits.length) return undefined
  return { usbModes: ['low', 'full', 'high'].filter(mode => limits.every(limit => limit.allowed.includes(mode))),
    defaultMode: 'full', endpoints: limits, reason: limits.map(limit => limit.reason).join(' ') }
}

const rolePins = (names, numbers, category) => names.map((wire, i) => ({ wire, category, pin: String(numbers[i]) }))
const sramPins = [
  ...rolePins(Array.from({ length: 19 }, (_, i) => 'A' + i), [5,4,3,2,1,44,43,42,27,26,25,24,22,21,20,19,18,23,28], '地址线'),
  ...rolePins(Array.from({ length: 16 }, (_, i) => 'D' + i), [7,8,9,10,13,14,15,16,29,30,31,32,35,36,37,38], '数据线'),
  ...rolePins(['CE','OE','WE','LB','UB'], [6,41,17,39,40], '读写、片选与字节选择'),
]
const flashPins = [
  ...rolePins(['CLK', 'CS'], [6, 1], '时钟与片选'),
  ...rolePins(['IO0', 'IO1', 'IO2', 'IO3'], [5, 2, 3, 7], '数据线'),
]
const numbered = (prefix, pins, category) => rolePins(pins.map((_, n) => prefix + n), pins, category)
const profiles = [
  { protocol: 'rom', label: '并行 EPROM', matches: part => /\bAT27C256R-(45|70)PU\b/i.test(partText(part)),
    pins: [...numbered('A', [10,9,8,7,6,5,4,3,25,24,21,23,2,26,27], '地址线'),
      ...numbered('D', [11,12,13,15,16,17,18,19], '数据线'), ...rolePins(['CE','OE'], [20,22], '控制线')],
    required: ['CE','OE'], source: 'https://www.microchip.com/en-us/product/AT27C256R' },
  { protocol: 'sdram', label: 'SDR SDRAM', matches: part => /\bIS4[25]S16400J-[567]TL(?:I|A[12])?\b/i.test(partText(part)),
    pins: [...numbered('A', [23,24,25,26,29,30,31,32,33,34,22,35], '地址线'),
      ...numbered('D', [2,4,5,7,8,10,11,13,42,44,45,47,48,50,51,53], '数据线'),
      ...rolePins(['BA0','BA1','RAS','CAS','WE','CS','CKE','DQM0','DQM1'], [20,21,18,17,16,19,37,15,39], '控制线'),
      ...rolePins(['CLK'], [38], '时钟')],
    required: ['CLK','RAS','CAS','WE','CS'], source: 'https://www.issi.com/ww/pdf/42-45s16400j.pdf' },
  { protocol: 'sram', label: '并行 SRAM', matches: part => /\bIS6[25]WV51216E(?:ALL|BLL)-\d+T(?:L|I)/i.test(partText(part)) ||
      /\bIS6[25]WV51216E(?:ALL|BLL)\b/i.test(partText(part)) && /TSOP[I_-]*[-_ ]*44/i.test(part.model),
    pins: sramPins, required: ['CE', 'OE', 'WE'], source: sramSource },
  { protocol: 'spiflash', label: 'SPI Flash', matches: part => /\bW25Q128JV(?:SI[QM]|SS[QIM]|PI[QM]|EI[QM])(?:G|TR)?\b/i.test(partText(part)),
    pins: flashPins, required: ['CLK', 'CS', 'IO0', 'IO1'], source: spiSource },
]
const excludedNet = /^(?:GND|[ADP]GND|VSS|VDD|VCC|VBUS|VIN|VBAT|VSYS|POWER|POW\d+|PWR|(?:\d{1,2}V\d*))(?:$|[-_+.\d])/i

export function memorySignalBuses(components, routed) {
  const pinsByNet = new Map(), hosts = new Set()
  for (const part of components) {
    if (hostModel.test(partText(part))) hosts.add(part.ref)
    for (const pin of part.pins) {
      if (!routed.has(pin.net) || !pin.net || excludedNet.test(pin.net)) continue
      if (!pinsByNet.has(pin.net)) pinsByNet.set(pin.net, [])
      pinsByNet.get(pin.net).push({ ref: part.ref, pin: String(pin.number), name: pin.name })
    }
  }
  const buses = []
  for (const part of components) {
    const profile = profiles.find(item => item.matches(part))
    if (!profile) continue
    const footprint = String(part.footprint ?? '')
    if (profile.protocol === 'rom' && /PLCC|SOP|QFP|BGA/i.test(footprint)) continue
    if (['sram','sdram'].includes(profile.protocol) && /BGA|QFP|PLCC/i.test(footprint)) continue
    const byPin = new Map(part.pins.map(pin => [String(pin.number), pin.net]))
    const wires = profile.pins.map(pin => ({ ...pin, net: byPin.get(pin.pin) }))
    const peer = (line, ref) => {
      const matches = (pinsByNet.get(line.net) ?? []).filter(endpoint => endpoint.ref === ref)
      return matches.length === 1 ? matches[0] : undefined
    }
    const possible = [...hosts].flatMap(host => {
      const required = wires.filter(wire => profile.required.includes(wire.wire))
      if (!required.every(wire => peer(wire, host))) return []
      const lines = wires.flatMap(wire => {
        const end = peer(wire, host)
        return end ? [{ ...wire, source: end, sink: { ref: part.ref, pin: wire.pin } }] : []
      })
      
      const aliases = new Map()
      for (const line of lines) aliases.set(line.net, (aliases.get(line.net) ?? 0) + 1)
      if (required.some(wire => aliases.get(wire.net) !== 1)) return []
      const unique = lines.filter(line => aliases.get(line.net) === 1)
      if (profile.protocol !== 'spiflash' && (!unique.some(line => /^A\d/.test(line.wire)) || !unique.some(line => /^D\d/.test(line.wire)))) return []
      return [{ host, lines: unique }]
    }).sort((a, b) => b.lines.length - a.lines.length)
    const item = possible[0]
    if (!item || possible[1]?.lines.length === item.lines.length) continue
    const quad = profile.protocol === 'spiflash' && ['IO2','IO3'].every(wire => item.lines.some(line => line.wire === wire))
    const fsmc = profile.protocol === 'sram' && item.lines.some(line => /^FSMC[-_]/i.test(line.net) ||
      /^FSMC[-_]/i.test(line.source.name ?? ''))
    const label = fsmc ? 'FSMC SRAM' : profile.label
    buses.push({ id: profile.protocol + ':' + item.host + ':' + part.ref, protocol: profile.protocol, host: item.host, ref: part.ref,
      label, model: partText(part), source: profile.source, quad, lines: item.lines,
      missingRoles: wires.filter(wire => !item.lines.some(line => line.wire === wire.wire) &&
        (profile.protocol !== 'spiflash' || profile.required.includes(wire.wire))).map(wire => wire.wire) })
  }
  return buses
}
