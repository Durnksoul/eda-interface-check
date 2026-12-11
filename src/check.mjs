const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)

function requiredText(value, location) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(location + ' must be a non-empty string.')
  return value.trim()
}

function pinNumber(value, location) {
  return requiredText(Number.isSafeInteger(value) ? String(value) : value, location)
}

function endpoint(value, location) {
  return { ref: requiredText(value?.ref, location + '.ref'), pin: pinNumber(value?.pin, location + '.pin') }
}

const endpointKey = pin => JSON.stringify([pin.ref.toUpperCase(), pin.pin.toUpperCase()])

export function readContract(input) {
  const name = requiredText(input?.interface, 'interface')
  if (!Array.isArray(input.links) || !input.links.length) throw new Error('links must be a non-empty array.')
  const names = new Set()
  const pins = new Map()
  const links = input.links.map((item, index) => {
    const loc = 'links[' + index + ']'
    const id = requiredText(item?.id, loc + '.id')
    if (names.has(id)) throw new Error('Duplicate link id ' + id + '.')
    names.add(id)
    const from = endpoint(item.from, loc + '.from')
    const to = endpoint(item.to, loc + '.to')
    const group = item.group === undefined ? id : requiredText(item.group, loc + '.group')
    const swapWith = item.swapWith === undefined ? null : requiredText(item.swapWith, loc + '.swapWith')
    if (endpointKey(from) === endpointKey(to)) throw new Error(id + ' repeats the same physical pin.')
    for (const pin of [from, to]) {
      const location = endpointKey(pin)
      if (pins.has(location) && pins.get(location) !== group) {
        throw new Error(pin.ref + ':' + pin.pin + ' is assigned to multiple independent groups.')
      }
      pins.set(location, group)
    }
    return { id, from, to, group, swapWith }
  })
  const byId = new Map(links.map(link => [link.id, link]))
  for (const link of links) {
    if (!link.swapWith) continue
    const other = byId.get(link.swapWith)
    if (!other || other.swapWith !== link.id || other.group === link.group || other.id === link.id) {
      throw new Error(link.id + ' needs a reciprocal swapWith on a distinct link group.')
    }
  }
  return { name, links }
}

function indexComponents(input) {
  const raw = input?.netlist ?? input
  const components = raw?.components ?? raw?.component
  if (!isObject(components) || !Object.keys(components).length) throw new Error('Expected a non-empty JLCEDA PCB netlist.')
  const index = new Map()
  for (const [id, part] of Object.entries(components)) {
    if (!isObject(part)) throw new Error('Malformed netlist component ' + id + '.')
    const ref = requiredText(part.props?.Designator ?? id, 'Component reference').toUpperCase()
    if (index.has(ref)) throw new Error('Duplicate component reference in PCB netlist: ' + ref + '.')
    if (part.pinInfoMap !== undefined && !isObject(part.pinInfoMap)) throw new Error('Invalid pin map for ' + ref + '.')
    const pins = new Map()
    for (const pin of Object.values(part.pinInfoMap ?? {})) {
      const number = pinNumber(pin?.number, ref + ' pin number').toUpperCase()
      if (pin.net !== undefined && pin.net !== null && typeof pin.net !== 'string') {
        throw new Error('Invalid net name at ' + ref + ':' + number + '.')
      }
      const net = pin.net?.trim() || null
      if (pins.has(number) && net !== pins.get(number)) {
        throw new Error('Conflicting nets for repeated pin ' + ref + ':' + number + '.')
      }
      pins.set(number, net)
    }
    index.set(ref, pins)
  }
  return index
}

function resolvePin(index, pin) {
  const pins = index.get(pin.ref.toUpperCase())
  const number = pin.pin.toUpperCase()
  if (!pins) return { ...pin, net: null, status: 'MISSING_COMPONENT' }
  if (!pins.has(number)) return { ...pin, net: null, status: 'MISSING_PIN' }
  const net = pins.get(number)
  return { ...pin, net, status: net ? 'CONNECTED' : 'OPEN' }
}

export function checkWiring(contract, data) {
  const { name, links } = readContract(contract)
  const index = indexComponents(data)
  const results = links.map(link => ({ ...link, from: resolvePin(index, link.from), to: resolvePin(index, link.to) }))
  const byId = new Map(results.map(link => [link.id, link]))
  const issues = []
  const report = (code, items, details = {}) => issues.push({ code, links: items.map(item => item.id), ...details })

  // Same-side collisions distinguish a physical short from an exact P/N swap.
  const shorts = new Map()
  for (const side of ['from', 'to']) {
    const byNet = new Map()
    for (const item of results) {
      const net = item[side].net
      if (!net) continue
      if (!byNet.has(net)) byNet.set(net, [])
      byNet.get(net).push(item)
    }
    for (const [net, items] of byNet) {
      if (new Set(items.map(item => item.group)).size <= 1) continue
      if (!shorts.has(net)) shorts.set(net, new Set())
      for (const item of items) shorts.get(net).add(item)
    }
  }
  for (const [net, items] of shorts) report('SHORT', [...items], { net })

  const swapped = new Set()
  for (const item of results) {
    if (swapped.has(item.id) || !item.swapWith) continue
    const other = byId.get(item.swapWith)
    if (item.from.net && other.from.net && item.from.net !== other.from.net &&
        item.from.net === other.to.net && other.from.net === item.to.net) {
      swapped.add(item.id)
      swapped.add(other.id)
      report('SWAPPED', [item, other], { nets: [item.from.net, other.from.net] })
    }
  }
  const connectedGroups = new Map()
  for (const item of results) {
    for (const side of ['from', 'to']) {
      const pin = item[side]
      if (pin.status !== 'CONNECTED') report(pin.status, [item], { side, pin })
    }
    if (!item.from.net || !item.to.net) continue
    if (item.from.net !== item.to.net) {
      if (!swapped.has(item.id)) report('NET_MISMATCH', [item], { fromNet: item.from.net, toNet: item.to.net })
      continue
    }
    if (!connectedGroups.has(item.group)) connectedGroups.set(item.group, [])
    connectedGroups.get(item.group).push(item)
  }
  for (const [group, items] of connectedGroups) {
    const nets = [...new Set(items.map(item => item.from.net))]
    if (nets.length > 1) report('GROUP_SPLIT', items, { group, nets })
  }

  const affected = new Set(issues.flatMap(issue => issue.links))
  const checked = results.map(link => ({ id: link.id, group: link.group, from: link.from, to: link.to,
    passed: !affected.has(link.id) }))
  return { interface: name, board: data.board ?? null, passed: issues.length === 0,
    summary: { checked: checked.length, passed: checked.length - affected.size, issues: issues.length },
    links: checked, issues }
}
