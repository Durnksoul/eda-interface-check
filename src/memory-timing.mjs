// All times are in ns except the explicitly named PCB fields in ps.
const bins = {
  sram: [5, 10, 12, 16, 20, 25, 33], rom: [5, 10, 12, 16, 20, 25, 33],
  spiflash: [10, 20, 25, 40, 50, 66, 80, 104, 133], sdram: [50, 72, 90, 100, 120, 133, 143, 166, 200],
}
function specs({ protocol, model }) {
  const speed = Number(model.match(/(?:AT27C256R|IS4[25]S16400J|IS6[25]WV51216E(?:ALL|BLL))-(\d+)/i)?.[1])
  if (protocol === 'sram' && [45,55].includes(speed)) return { access: speed, pulse: speed === 45 ? 35 : 40, setup: 28, hold: 8 }
  if (protocol === 'rom' && [45,70].includes(speed)) return { access: speed, hold: 7 }
  if (protocol === 'spiflash') return { access: 6, hold: 1.5, setup: 1, inputHold: 2, maxMHz: 133 }
  if (protocol === 'sdram' && [5,6,7].includes(speed)) return { access: speed === 5 ? 4.8 : 5.4,
    hold: speed === 7 ? 2.7 : 2.5, setup: 1.5, inputHold: 0.8, period: speed, rcd: 15, rp: 15,
    ras: speed === 5 ? 40 : 42, rc: ({5:55,6:60,7:63})[speed] }
}

export function memoryTiming(bus, reports, settings = {}) {
  const { protocol } = bus
  const part = specs(bus)
  const { setup = 1, hold = 0.5, output = 2, guard = 0.3, clock } = settings
  if (![setup, hold, output, guard].every(v => Number.isFinite(v) && v >= 0 && v <= 1000) ||
      (clock != null && (!Number.isFinite(clock) || clock < 0.1 || clock > 1000))) throw Error('请核对主控时序参数和时钟范围。')
  const spi = protocol === 'spiflash', sd = protocol === 'sdram'
  const used = bus.lines.filter(l => !spi || !['IO2','IO3'].includes(l.wire))
  const byNet = new Map(reports.map(row => [row.net, row]))
  const paths = used.map(l => ({ wire:l.wire, net:l.net, row:byNet.get(l.net) }))
  const valid = paths.filter(p => Number.isFinite(p.row?.delayPs))
  const missing = paths.filter(p => !valid.includes(p)).map(p => p.wire)
  const missingRoles = [...new Set([...bus.missingRoles, ...missing])]
  const info = { id:bus.id, model:bus.model, host:bus.host, ref:bus.ref, source:bus.source, part, protocol,
    missingRoles, measured:valid.length, total:used.length, modes:[], groups:[], warnings:[],
    assumptions:'主控建立/保持 ' + setup + '/' + hold + ' ns，输出最迟 ' + output + ' ns，最早 0 ns，每侧余量 ' + guard + ' ns。' +
      (spi ? '标准单线 Fast Read，3.0–3.6 V，50% 占空比，下降沿发、上升沿采。片选提前和延后各一周期。03h 普通读另限 50 MHz。' :
        sd ? 'SDR，CL3。主控下降沿发、存储器上升沿采，读数据按输出沿后一周期采样。另核对刷新、相位和负载。' :
        '按连续读、片选和 OE 保持有效，周期末采样。频率为总线访问率。' +
        (protocol === 'rom' ? '5 V 器件，另核对电平兼容。' : '写时 OE 关闭，WE 起始预留 4 ns，结束预留 2 ns，地址和数据保持到周期末。另核对读写换向。')) }
  for (const [label, pattern] of [['地址',/^A\d/],['数据',/^(D\d|IO)/],['控制与时钟',/^(?!A\d|D\d|IO)/]]) {
    const rows = valid.filter(p => pattern.test(p.wire)).sort((a,b) => a.row.delayPs-b.row.delayPs)
    if (!rows.length) continue
    const lengths = rows.map(p => p.row.lengthMm)
    info.groups.push({ label, count:rows.length, first:rows[0].wire, last:rows.at(-1).wire,
      skewPs: rows.at(-1).row.delayPs-rows[0].row.delayPs,
      deltaMm:lengths.every(Number.isFinite) ? Math.max(...lengths)-Math.min(...lengths) : null })
  }
  if (valid.some(p => p.row.uncoveredMm > 0 || p.row.branches || p.row.layoutLimits?.length))
    info.warnings.push('部分线有分支、回流或模型待核对，按最短路径名义时延计算。')
  if (!part) info.warnings.push('缺已核对的速度等级。')
  if (missingRoles.length) info.warnings.push('未核对完整路径或固定电平接法：' + missingRoles.join('、'))
  if (!part || !valid.length) return info
  const data = valid.filter(p => spi ? p.wire === 'IO1' : /^D\d/.test(p.wire))
  const inputs = valid.filter(p => spi ? p.wire === 'IO0' : sd ? p.wire !== 'CLK' : /^A\d/.test(p.wire))
  const delay = name => valid.find(p => p.wire === name)?.row.delayPs / 1000
  if (!data.length || !inputs.length || ((spi || sd) && !Number.isFinite(delay('CLK'))) ||
      (protocol === 'sram' && !Number.isFinite(delay('WE')))) return info
  const fastest = paths => Math.min(...paths.map(p => p.row.delayPs))/1000
  const slowest = paths => Math.max(...paths.map(p => p.row.delayPs))/1000
  const clk = delay('CLK')
  const checks = []
  // Each setup/hold inequality is factor * period >= minimum.
  const add = (name, minimum, factor = 1) => checks.push({ name, minimum, factor })
  if (spi || sd) {
    add('器件周期', sd ? part.period : 1000/part.maxMHz)
    add('读建立', clk + part.access + slowest(data) + setup + guard, spi ? 0.5 : 1)
    add('读保持', hold + guard - clk - part.hold - fastest(data), spi ? 0.5 : 0)
    add('写入/命令建立', output + slowest(inputs) - clk + part.setup + guard, 0.5)
    add('写入/命令保持', clk + part.inputHold + guard - fastest(inputs), 0.5)
    if (spi && Number.isFinite(delay('CS'))) add('片选窗口', 3 + guard + output + Math.abs(delay('CS') - clk))
  } else {
    add('读建立', output + slowest(inputs) + part.access + slowest(data) + setup + guard)
    add('读保持', hold + guard - fastest(inputs) - part.hold - fastest(data), 0)
    add('读周期', part.access + output + slowest(inputs) - fastest(inputs))
    if (protocol === 'sram') {
      const we = delay('WE')
      add('写脉宽', part.pulse + 6 + output + guard)
      add('写建立', output + slowest(data) + part.setup + guard + 2 - we)
      add('写保持', we + guard - 2 - fastest(data), 0)
      add('地址建立至写结束', output + slowest(inputs) + part.pulse + guard + 2 - we)
      add('地址保持', we + guard - 2 - fastest(inputs), 0)
      add('写前地址建立', output + slowest(inputs) + guard - 4 - we, 0)
    }
  }
  const blocked = checks.some(c => !c.factor && c.minimum > 0)
  const minimum = Math.max(...checks.filter(c => c.factor).map(c => c.minimum/c.factor))
  info.minimumNs = minimum
  info.maxMHz = blocked ? null : 1000/minimum
  info.checks = checks
  const rates = [...new Set([...bins[protocol], ...(clock ? [clock] : [])])].sort((a,b)=>a-b)
  for (const mhz of rates) {
    const period = 1000/mhz
    const margins = checks.map(c => ({ name:c.name, ns:c.factor*period-c.minimum })).sort((a,b)=>a.ns-b.ns)
    const fails = margins[0].ns < -1e-9
    const cycles = sd ? Object.fromEntries(['rcd','rp','ras','rc'].map(key => [key, Math.ceil(part[key]/period)])) : undefined
    const decision = fails ? 'fails' : missingRoles.length ? 'unknown' : 'conditional'
    info.modes.push({ mhz, decision, margins, cycles, accessCycles: !sd && !spi && !blocked ? Math.ceil(minimum/period) : undefined,
      verdict: fails ? '按假设预计不能用' : missingRoles.length ? '已算路径满足，整组待确认' : '满足条件预计能用' })
  }
  return info
}

export function timingText(t) {
  const f = n => n.toFixed(2)
  return [t.model+' · '+t.host+' ↔ '+t.ref+' · 已算 '+t.measured+'/'+t.total+' 条路径',
    ...t.groups.map(g=>g.label+'组 '+g.first+' → '+g.last+' · 时延差 '+f(g.skewPs)+' ps'+(g.deltaMm == null ? '' : ' · 长度差 '+f(g.deltaMm)+' mm')),
    t.assumptions, ...t.warnings,
    !t.modes.length ? '缺关键路径或速度等级，无法给出时序档位。' :
      t.maxMHz == null ? '固定时序约束不满足，仅降频无法解决。' :
      '已算路径至少 '+f(t.minimumNs)+' ns / 周期，理论上限约 '+f(t.maxMHz)+' MHz。仅核对外部时序，不代替完整接口验证。',
    ...t.modes.map(m => m.mhz+' MHz · '+m.verdict+' · 最小余量 '+f(m.margins[0].ns)+' ns（'+m.margins[0].name+'）'+
      (m.cycles ? ' · tRCD/RP/RAS/RC 至少 '+Object.values(m.cycles).join('/')+' 周期' :
        m.accessCycles > 1 ? ' · 同频主控可试每次访问至少 '+m.accessCycles+' 周期' : ''))]
}
