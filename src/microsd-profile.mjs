const sdSocket = /(?:^|[^a-z0-9])(?:micro[ ._-]*sd|transflash|tf(?:[-_][a-z0-9-]+|\s*(?:card|socket|slot|卡)))(?=$|[^a-z0-9])|TF卡/i
const power = /VDD|VCC|(?:^|[_+-])3V3|3\.3V|(?:^|_)PWR(?:$|_)/i
const ground = /(?:^|[_-])(?:AGND|DGND|GND|VSS)(?:$|[_-])/i
const cardSignals = { CLK: '5', CMD: '3', DAT0: '7', DAT1: '8', DAT2: '1', DAT3: '2' }

export const sdBusFormats = {
  spi: { name: 'SPI', aliases: { CLK: 'SCK', CMD: 'MOSI', DAT0: 'MISO', DAT3: 'CS' }, maxLines: 1 },
  sd1: { name: 'SD 1 位', aliases: { CLK: 'CLK', CMD: 'CMD', DAT0: 'DAT0' }, maxLines: 1 },
  sd4: { name: 'SD 4 位', aliases: Object.fromEntries(Object.keys(cardSignals).map(name => [name, name])), maxLines: 4 },
}

export function microSdPorts(parts) {
  return parts.flatMap(part => {
    if (!sdSocket.test(part.model ?? '')) return []
    const pins = new Map(part.pins.map(pin => [String(pin.number), pin]))
    if (!pins.get('4') || !pins.get('6') ||
        ![pins.get('4').net, pins.get('4').name].some(value => power.test(value ?? '')) ||
        ![pins.get('6').net, pins.get('6').name].some(value => ground.test(value ?? ''))) return []
    const signals = Object.fromEntries(Object.entries(cardSignals).flatMap(([name, pin]) => {
      const net = pins.get(pin)?.net
      return net && !ground.test(net) && net !== pins.get('4').net ? [[name, { pin, net }]] : []
    }))
    if (!signals.CLK && !signals.CMD && !signals.DAT0) return []
    return [{ ref: part.ref, supply: pins.get('4').net, ground: pins.get('6').net, signals }]
  })
}

export function suggestedSdBus(port, routed) {
  const { CMD, DAT0, DAT3 } = port.signals
  if (/MOSI/i.test(CMD?.net ?? '') && /MISO/i.test(DAT0?.net ?? '') && /(?:^|[_-])(?:N?CS|SS)(?:$|[_-])/i.test(DAT3?.net ?? '')) {
    return 'spi'
  }
  return Object.keys(sdBusFormats.sd4.aliases).every(name => routed.has(port.signals[name]?.net)) ? 'sd4' : 'sd1'
}

const sdMode = (id, label, clockMHz, volts, ddr = false, spi = false) => ({
  id, label: label + ' · ' + clockMHz + ' MHz · ' + volts + ' V I/O',
  clockMHz, voltage: volts, frequencyMHz: clockMHz * (ddr ? 1 : 0.5), rateMHz: clockMHz * (ddr ? 2 : 1),
  targetOhms: 50, waveform: 'cmos', ddr, spi,
  edgePs: volts === 1.8 ? [450, 850] : [700, 1400],
})

const native = [
  sdMode('default', 'SD Default Speed', 25, 3.3), sdMode('high', 'SD High Speed', 50, 3.3),
  sdMode('sdr12', 'UHS-I SDR12', 25, 1.8), sdMode('sdr25', 'UHS-I SDR25', 50, 1.8),
  sdMode('sdr50', 'UHS-I SDR50', 100, 1.8), sdMode('ddr50', 'UHS-I DDR50', 50, 1.8, true),
  sdMode('sdr104', 'UHS-I SDR104', 208, 1.8),
]
const spiModes = [
  sdMode('spi-init', 'SPI 初始化', 0.4, 3.3, false, true),
  sdMode('spi-12.5', 'SPI 运行', 12.5, 3.3, false, true),
  sdMode('spi-25', 'SPI 运行', 25, 3.3, false, true),
]
export const microSdModes = [...native, ...spiModes]
const nativeOneBit = native.filter(mode => mode.voltage === 3.3)
export const sdModesForBus = bus => ({ spi: spiModes, sd1: nativeOneBit, sd4: native })[bus] ?? []

export function sdModeForSignal(mode, role, wire) {
  if (role === 'clock') return { ...mode, waveform: 'clock', frequencyMHz: mode.clockMHz }
  return { ...mode, bidirectional: !mode.spi, reverse: mode.spi && wire === 'DAT0' }
}

