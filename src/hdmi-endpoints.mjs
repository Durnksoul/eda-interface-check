export const endpointSpecs = {
  TC358743: {
    part: /(?:^|[^a-z0-9])TC358743(?:XBG)?(?![a-z0-9])/i,
    pins: { CLK: 'C1/C2', D0: 'D1/D2', D1: 'E1/E2', D2: 'F1/F2' },
    name: 'TC358743XBG HDMI RX', maxHeight: 1080, maxWidth: 1920, maxTmdsMHz: 165, documentedHz: 60,
    source: 'https://toshiba-semicon-storage.com/info/TC358743XBG_datasheet_en_20260305.pdf?did=35655&prodName=TC358743XBG',
  },
  CM0: {
    part: /(?:^|[^a-z0-9])CM0(?:\s*Lite)?(?![a-z0-9])/i,
    pins: { CLK: '23/22', D0: '26/25', D1: '29/28', D2: '32/31' },
    name: 'Raspberry Pi CM0 HDMI TX', maxHeight: 1080, maxWidth: 1920, documentedHz: 30,
    source: 'https://pip-assets.raspberrypi.com/categories/1286-raspberry-pi-compute-module-zero/documents/RP-009251-DS-3-cm0-datasheet.pdf#page=6',
  },
}

export function hdmiEndpoint(components, pair) {
  const found = components.flatMap(part => {
    if (part.ref === pair.connector) return []
    const pins = [pair.p, pair.n].map(net => part.pins.filter(pin => pin.net === net))
    if (!pins.every(items => items.length === 1)) return []
    const signature = pins.map(([pin]) => String(pin.number).toUpperCase()).join('/')
    return Object.entries(endpointSpecs).filter(([, spec]) => spec.part.test(part.manufacturerPart || part.model || '') &&
      signature === spec.pins[pair.lane]).map(([id]) => ({ id, ref: part.ref }))
  })
  return found.length === 1 ? found[0] : undefined
}

export function hdmiEndpointCheck(endpoint, mode) {
  if (!endpoint) return undefined
  const spec = endpointSpecs[endpoint.id]
  if (!spec) return undefined
  const { ref } = endpoint
  const name = `${ref} ${spec.name}`
  const documented = `${name} 原厂公开支持至 1080p${spec.documentedHz}${spec.maxTmdsMHz ? '，TMDS 时钟上限 ' + spec.maxTmdsMHz + ' MHz' : ''}。`
  if (mode.link === 'frl') return { decision: 'fails', reason: documented + ' 该接口的公开规格为 TMDS，未提供 FRL。', source: spec.source }
  const overResolution = mode.width > spec.maxWidth || mode.height > spec.maxHeight
  const overTmds = spec.maxTmdsMHz && mode.tmdsCharacterMHz > spec.maxTmdsMHz
  const overRefresh = spec.maxTmdsMHz ? mode.refreshHz > spec.documentedHz :
    mode.refreshHz > spec.documentedHz && (mode.height >= 1080 || mode.pixelClockMHz > 74.25)
  if (overResolution || overTmds || overRefresh) return { decision: 'fails', reason: documented, source: spec.source }
  const standardColor = mode.depth === 8 && mode.color === 'rgb'
  const lowerFormat = mode.height < spec.maxHeight || mode.width < spec.maxWidth
  if (!standardColor || !spec.maxTmdsMHz && lowerFormat) return { decision: 'conditional',
    reason: documented + ' 本档需由端点固件和 EDID 确认。', source: spec.source }
  return { decision: 'works', reason: documented, source: spec.source }
}

export const hdmiEndpointVerdict = '预计不能用（超出端点公开规格）'
