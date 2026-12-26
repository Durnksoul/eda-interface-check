import { topBoardFinding } from './board-report.mjs'

const titles = {
  ready: '已核对的默认档位可进入打样验证',
  review: '建议先复核再打样',
  blocked: '建议先处理阻断项再打样',
}

export function boardPrototypeAdvice(report) {
  const buses = new Map()
  for (const bus of report.memoryBuses ?? []) {
    for (const net of bus.nets) {
      buses.set(net, buses.has(net) ? null : bus)
    }
  }

  const items = new Map()
  const covered = new Map()
  let hasPassingMode = false
  function add(group, item) {
    const old = items.get(group.key)
    if (old && (old.blocked || !item.blocked)) return
    items.set(group.key, { name: group.name, ...item })
  }
  function groupFor(nets) {
    const bus = buses.get(nets[0])
    if (bus && nets.every(net => buses.get(net) === bus)) {
      return { key: 'bus:' + bus.id, name: [bus.host, bus.ref].filter(Boolean).join(' / ') || bus.id }
    }
    return { key: 'nets:' + JSON.stringify([...nets].sort()), name: nets.join(' / ') }
  }

  for (const channel of report.channels) {
    const { nets, modes } = channel
    const group = groupFor(nets)
    for (const net of nets) covered.set(net, group)
    const mode = channel.assumedDefault && modes.length === 1 ? modes[0] :
      channel.defaultModeId == null ? undefined : modes.find(result => result.modeId === channel.defaultModeId)
    if (!mode) {
      const reason = channel.protocol === 'generic' ? '已估算板内频响，实际端接与工作条件待确认。' : '本次未算出默认工作档位。'
      add(group, { net: nets[0], reason })
      continue
    }
    if (mode.decision === 'works' && !mode.missingParts?.length) {
      hasPassingMode = true
      continue
    }
    const missing = mode.missingParts?.find(part => part.ref)
    const partReason = missing && '待补模型 ' + [missing.ref, missing.partNumber].filter(Boolean).join(' · ')
    const reason = mode.decision === 'fails' ? mode.problems?.[0] ?? mode.limits?.[0] :
      partReason || mode.limits?.[0] || mode.conditions?.[0] || mode.problems?.[0]
    add(group, { net: nets[0], blocked: mode.decision === 'fails', mode: mode.mode,
      reason: reason || mode.verdict || '工作条件待确认。' })
  }

  for (const row of report.nets) {
    const group = covered.get(row.net)
    const finding = row.risk >= 65 ? topBoardFinding(row) : null
    if (finding && finding.kind !== 'clear') {
      add(group ?? groupFor([row.net]), { net: row.net, where: finding.where,
        reason: [finding.label, finding.detail].filter(Boolean).join(' · ') })
    } else if (!group && row.protocol && row.endpoints.length >= 2) {
      add(groupFor([row.net]), { net: row.net, reason: '已识别接口，本次未深入计算默认档位。' })
    }
  }

  const unseen = report.nets.filter(row => !covered.has(row.net) && (!row.protocol || row.endpoints.length < 2) && (row.risk < 65 || topBoardFinding(row).kind === 'clear'))
  if (unseen.length) add({ key: 'board:unchecked', name: '仅首筛网络' }, {
    net: unseen[0].net, reason: unseen.length + ' 条网络未核对工作档位，不能据此判断整板通过。' })
  if (report.issues.length) {
    add({ key: 'board:issues', name: '版图资料' }, { reason: report.issues[0] })
  }
  if (!items.size && !hasPassingMode) {
    add({ key: 'board:coverage', name: '计算覆盖' }, { reason: report.nets.length ?
      '没有足够的默认档位结果可给出打样建议。' : '未读到可评估的信号走线。' })
  }

  const findings = [...items.values()]
  const blockers = findings.filter(item => item.blocked)
  const pending = findings.filter(item => !item.blocked)
  const state = blockers.length ? 'blocked' : pending.length ? 'review' : 'ready'
  return { state, title: titles[state], blockers, pending }
}
