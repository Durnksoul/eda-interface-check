import { microSdModes, sdModeForSignal } from './microsd-profile.mjs'

const differential = (id, label, rateMHz, targetOhms, options = {}) => ({
  id, label, rateMHz, frequencyMHz: rateMHz / 2, targetOhms, waveform: 'nrz', ...options,
})

const ethernet = (id, label, frequencyMHz) => ({
  id, label, frequencyMHz, targetOhms: 100, waveform: 'sweep',
})

const rgmii = (id, label, clockMHz) => ({
  id, label, clockMHz, rateMHz: 2 * clockMHz, frequencyMHz: clockMHz, targetOhms: 50, waveform: 'cmos',
})

const basic = { id: 'edge', label: '基础初筛 · 假设 1 ns 边沿', targetOhms: 50, frequencyMHz: 350,
  edgePs: [1000, 1000], waveform: 'sweep' }

export const signalProtocols = {
  rom: { label: '并行 EPROM', modes: [basic], defaultMode: 'edge' },
  sdram: { label: 'SDR SDRAM', modes: [basic], defaultMode: 'edge' },
  sram: { label: '并行 SRAM', modes: [basic], defaultMode: 'edge' },
  spiflash: { label: 'SPI Flash', modes: [basic], defaultMode: 'edge' },
  generic: { label: '待确认接口', modes: [basic], defaultMode: 'edge' },
  usb2: { label: 'USB 2.0', modes: [
    differential('low', 'Low Speed · 1.5 Mb/s', 1.5, 90, { edgePs: [75000, 100000] }),
    differential('full', 'Full Speed · 12 Mb/s', 12, 90, { edgePs: [4000, 10000] }),
    differential('high', 'High Speed · 480 Mb/s', 480, 90, { edgePs: [500, 800] }),
  ], defaultMode: 'high' },
  usb3: { label: 'USB 3.x SuperSpeed', modes: [
    differential('gen1', 'Gen 1×1 · 5 Gb/s', 5000, 90, { edgePs: [55, 75] }),
    differential('gen2', 'Gen 2×1 · 10 Gb/s', 10000, 90, { highRate: true }),
    differential('gen1x2', 'Gen 1×2 · 10 Gb/s（每通道 5）', 5000, 90, { lanes: 2, edgePs: [55, 75] }),
    differential('gen2x2', 'Gen 2×2 · 20 Gb/s（每通道 10）', 10000, 90, { lanes: 2, highRate: true }),
  ], defaultMode: 'gen1' },
  sata: { label: 'SATA', modes: [1.5, 3, 6].map((rate, i) =>
    differential('gen' + (i + 1), 'SATA ' + rate + ' Gb/s', rate * 1000, 100)), defaultMode: 'gen3' },
  dphy: { label: 'MIPI CSI/DSI D-PHY', modes: [0.5, 0.8, 1, 1.5, 2.5, 4.5, 6, 9].map(rate =>
    differential(String(rate), rate + ' Gb/s/通道', rate * 1000, 100,
      { edgePs: [125 / rate, 190 / rate], highRate: rate > 2.5 })), defaultMode: '1.5' },
  lvds: { label: '屏用 LVDS（7:1）', modes: [25, 40, 65, 85, 112, 148.5].map(clock =>
    differential(String(clock), clock + ' MHz/链路像素时钟 · ' + (7 * clock) + ' Mb/s/数据通道',
      7 * clock, 100, { clockMHz: clock })), defaultMode: '65' },
  dp: { label: 'DisplayPort / eDP', modes: [
    ...[['rbr', 'RBR', 1.62], ['hbr', 'HBR', 2.7], ['hbr2', 'HBR2', 5.4], ['hbr3', 'HBR3', 8.1],
      ['uhbr10', 'UHBR 10', 10], ['uhbr13.5', 'UHBR 13.5', 13.5], ['uhbr20', 'UHBR 20', 20]]
      .map(([id, label, rate]) => differential(id, label + ' · ' + rate + ' Gb/s/通道', rate * 1000, 100,
        { highRate: id.startsWith('uhbr') })),
  ], defaultMode: 'hbr2' },
  pcie: { label: 'PCIe', modes: [2.5, 5, 8, 16, 32].map((rate, i) =>
    differential('gen' + (i + 1), 'Gen ' + (i + 1) + ' · ' + rate + ' GT/s/通道', rate * 1000, 85,
      { highRate: i >= 3 })), defaultMode: 'gen2' },
  ethernet: { label: '以太网双绞线侧（MDI）', modes: [
    ethernet('10', '10BASE-T · 10 Mb/s', 10),
    ethernet('100', '100BASE-TX · 100 Mb/s', 31.25),
    ethernet('1000', '1000BASE-T · 1 Gb/s', 80),
  ], defaultMode: '1000' },
  microsd: { label: 'TF / microSD', modes: microSdModes, defaultMode: 'default' },
  rgmii: { label: '以太网 MAC ↔ PHY（RGMII）', modes: [
    rgmii('10', '10 Mb/s · 2.5 MHz', 2.5),
    rgmii('100', '100 Mb/s · 25 MHz', 25),
    rgmii('1000', '1 Gb/s · 125 MHz', 125),
  ], defaultMode: '1000' },
}

export function resolveSignalMode(protocol, id, role, operatingProfile) {
  if (!Object.hasOwn(signalProtocols, protocol)) throw new Error('请选择接口类型。')
  const definition = signalProtocols[protocol]
  const preferred = role === 'reference' ? '25' : operatingProfile?.defaultMode ?? (operatingProfile?.ratesMbps?.length ? '0.594' : definition.defaultMode)
  const mode = signalModes(protocol, role, operatingProfile).find(item => item.id === (id ?? preferred))
  if (!mode) throw new Error(operatingProfile?.usbModes ? '此档位超出当前接法的端点能力。' + operatingProfile.reason : '请选择一个有效的速率档位。')
  if (protocol === 'microsd') return sdModeForSignal(mode, role)
  if (role !== 'clock') return mode
  const frequencyMHz = { dphy: mode.rateMHz / 2, lvds: mode.clockMHz, pcie: 100, rgmii: mode.clockMHz }[protocol]
  return frequencyMHz ? { ...mode, frequencyMHz, waveform: 'clock' } : mode
}

export function signalModes(protocol, role, operatingProfile) {
  if (protocol === 'rgmii' && role === 'reference') return [25, 125].map(frequencyMHz => ({
    id: String(frequencyMHz), label: `${frequencyMHz} MHz · PHY 参考时钟`, frequencyMHz, targetOhms: 50, waveform: 'clock',
  }))
  const modes = signalProtocols[protocol]?.modes ?? []
  if (protocol === 'usb2' && operatingProfile?.usbModes) return modes.filter(mode => operatingProfile.usbModes.includes(mode.id))
  if (protocol !== 'dphy' || !operatingProfile?.ratesMbps?.length) return modes
  const driverModes = operatingProfile.ratesMbps.map(mbps => {
    const rate = mbps / 1000
    return differential(String(rate), `${rate} Gb/s/通道 · TC358743 驱动档`, mbps, 100,
      { edgePs: [125 / rate, 190 / rate] })
  })
  return [...modes, ...driverModes].sort((a, b) => a.rateMHz - b.rateMHz)
}
