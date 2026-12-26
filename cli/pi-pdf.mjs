// Original PDF stays on the user's machine. Return only the matched table evidence.
const clean = s => s.trim().replace(/\s+/g,' ')
const detail = message => Object.assign(new Error(message),{status:422})
const pinToken=/^(?:[A-Z]?\d{1,3})$/
export function extractLoad(text,mpn) {
  const pages=text.split('\f').slice(0,60).map(page=>page.split(/\r?\n/).map(clean))
  const order=[]
  for (const [i,page] of pages.entries()) for(const line of page) {
    const fields=line.split(' ')
    if(fields[0].toUpperCase()!==mpn.toUpperCase()) continue
    const match=line.match(/\b(?:Active|Production|ACTIVE)\s+(?:Production\s+)?([A-Z][A-Z0-9-]+)\s+\([A-Z0-9]+\)\s*\|\s*(\d{1,3})\b/i)
      || line.match(/^\S+ (?:ACTIVE )?([A-Z][A-Z0-9-]+) [A-Z0-9]+ (\d{1,3})\b/)
    if(match) order.push({package:match[1].toUpperCase(),pins:+match[2],orderPage:i+1})
  }
  if(!order.length || order.some(o=>o.package!==order[0].package||o.pins!==order[0].pins))
    throw detail('手册未唯一确认完整订货号及封装。')
  const pack=order[0]
  const ports=[],modes=[],ranges=[]
  for(const [i,page] of pages.entries()) {
    for(const [j,line] of page.entries()) {
      const fields=line.split(' '), head=fields.shift().toUpperCase()
      const before=page.slice(Math.max(0,j-90),j)
      if (/^(?:VCC|VDD|VS|V\+|GND|VSS)$/.test(head) && /ground|supply|power/i.test(line)) {
        const columns=[]
        while (fields.length && pinToken.test(fields[0])) columns.push(fields.shift())
        const header=before.slice().reverse().find(s=>/^NAME /i.test(s))
        const index=columns.length===1 ? 0 : header?.toUpperCase().split(' ').slice(1).indexOf(pack.package)
        if(columns[index]) ports.push({ground:/^(GND|VSS)$/.test(head),pin:columns[index],page:i+1})
      }
      if (/operating supply range|supply voltage/i.test(line) && !/absolute maximum|stress|ratings/i.test(before.join(' ').split(/recommended operating conditions/i).at(-1))) {
        const m=line.match(/(?:range|voltage|°C)\s+(\d+(?:\.\d+)?)\s+(?:(\d+(?:\.\d+)?)\s+)?(\d+(?:\.\d+)?)(?:\s+\1\s+\3)?\s+V$/i)
        if(m && +m[1]>0 && +m[3]>+m[1]) ranges.push([+m[1],+m[3]])
      }
      const row=line.match(/^(?:(?:I(?:Q|CC|DD|S|DDQ))\s+)?((?:operating |active |normal )?(?:supply current|current consumption|quiescent current|operating current))\s+((?:\d+(?:\.\d+)?\s+){1,6})(mA|[uµμ]A|nA)$/i)
      if(!row || !before.some(s=>/\bTYP(?:ICAL)?\b.*\bMAX/i.test(s))) continue
      const nums=row[2].trim().split(' ').map(Number)
      if(nums.length===4 && nums[0]===nums[2] && nums[1]===nums[3]) nums.length=2
      if(nums.length!==2 || nums[0]<=0 || nums[1]<nums[0]) continue
      const factor=row[3].toLowerCase()==='ma'?1:row[3].toLowerCase()==='na'?1e-6:.001
      const context=before.at(-1)||''
      if(/shutdown|standby|sleep|power.down|per (?:channel|amplifier)/i.test(context)) continue
      const condition=/duty cycle|averaging mode|fclk|sample rate/i.test(context)?context.slice(0,110):''
      modes.push({mA:nums[0]*factor,maxMA:nums[1]*factor,page:i+1,mode:row[1]+' '+condition,excerpt:line.slice(0,150)})
    }
  }
  const pins=g=>[...new Set(ports.filter(p=>p.ground===g).map(p=>p.pin))]
  const supply=pins(false),ground=pins(true)
  if(supply.length!==1||ground.length!==1||supply[0]===ground[0]) throw detail('无法唯一核对该封装的电源脚和地脚。')
  if(!modes.length) throw detail('未找到有明确单位、典型值和上限的工作电流行。')
  const low=Math.max(...ranges.map(r=>r[0])),high=Math.min(...ranges.map(r=>r[1]))
  if(!ranges.length||low>=high) throw detail('工作电压范围不明确。')
  return {...pack,supply:supply[0],ground:ground[0],pinPage:ports[0].page,low,high,modes:modes.slice(0,6)}
}
