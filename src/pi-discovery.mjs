import {officialParts,officialPdf,mpnPattern,compact} from './part-model-schema.mjs'
import {readPowerLibrary, savePowerRecords, validPowerRecord} from './part-model-store.mjs'
import {agentBridge} from './ai-models.mjs'
import {startAgentBridge} from './codex-start.mjs'
import {isGroundNet,isSupply} from './signal-components.mjs'
import {loadOptions} from './pi-loads.mjs'

const id=m=>m.maker+':'+m.mpn
const pending=new Map()
const negative=new Map()
function identify(p) {
  const mpn=String(p.manufacturerPart||'').trim().toUpperCase()
  if(!mpnPattern.test(mpn)) return
  const name=String(p.manufacturer||'').trim().split(/[（(]/)[0].trim()
  const maker=Object.keys(officialParts).find(key=>officialParts[key].names.test(name))
  if(!maker) return
  return {maker,mpn,url:officialPdf(maker,p.datasheet),purpose:'pi-load'}
}
function compatible(p,m) {
  const foot=compact(p.footprint)
  const family=compact(m.package)
  const suffix=foot.slice(family.length)
  return foot.startsWith(family) && (!/^\d/.test(suffix)||parseInt(suffix,10)===m.pins) &&
    Number(p.pinCount)===m.pins && [m.ground,m.supply].every(k=>p.pins.filter(t=>String(t.number)===k).length===1)
}
const pin=(p,n)=>p.pins.find(t=>String(t.number)===n)?.net
export function railVoltage(net) {
  const s=String(net).toUpperCase().replace(/^(VCC|VDD|AVDD|DVDD)[_-]?/,'').replace(/^\+/,'')
  const match=s.match(/^(\d{1,2})V(\d{1,2})$/)
  if(match) return Number(match[1]+'.'+match[2])
  if(/^\d{1,2}(\.\d+)?V$/.test(s)) return Number(s.slice(0,-1))
}
async function fetchRecord(api,query) {
  const key=id(query)
  if(pending.has(key)) return pending.get(key)
  const run=async()=>{
    let r
    const send=()=>api.sys_ClientUrl.request(agentBridge.base+'/part-source','POST',JSON.stringify(query),
        {headers:{'Content-Type':'application/json',[agentBridge.header]:'1'}})
    try { r=await send() }
    catch {
      if (!await startAgentBridge(api)) throw Error('请启用外部交互并启动新版助手。')
      r=await send()
    }
    const m=await r?.json().catch(()=>null)
    if(!r?.ok) {
      const reason=m?.error||'原厂资料暂不可用。'
      if([404,422].includes(r?.status)) negative.set(key,{reason,until:Date.now()+600000})
      throw Error(reason)
    }
    if(!validPowerRecord(m) || id(m)!==key) throw Error('助手未返回电流模型，请更新内置助手。')
    return m
  }
  const work=run().finally(()=>pending.delete(key))
  pending.set(key,work)
  return work
}

export async function discoverPower(api,parts,online,progress=()=>{}) {
  const local=await readPowerLibrary(api)
  const saved=new Map(local.map(m=>[id(m),m]))
  const builtin=new Set(loadOptions(parts).map(o=>o.part))
  const jobs=new Map(), notes=[],matches=[],fresh=[]
  const stats={downloads:0,reused:0,saved:0}
  const memo=new Set()
  for (const p of parts) {
    if(!/^(?:U|IC|MOD|LED|BZ|BUZZER)\d+$/i.test(p.ref) || builtin.has(String(p.manufacturerPart).toUpperCase())) continue
    if(!p.pins.some(t=>isGroundNet(t.net)) || !p.pins.some(t=>isSupply(t.net)&&!isGroundNet(t.net)||railVoltage(t.net))) continue
    const q=identify(p)
    if(!q) {notes.push(p.ref+' '+(p.manufacturerPart||'')+' · 缺完整料号或暂不支持该原厂。');continue}
    const k=id(q)
    if(!jobs.has(k)) jobs.set(k,{q,parts:[]})
    jobs.get(k).parts.push(p)
  }
  for(const [k,j] of jobs) {
    const label=j.parts.map(p=>p.ref).join('/')+' '+j.q.mpn
    let m=saved.get(k)
    if(m) stats.reused++
    else {
      if(!online) { notes.push(label+' · 本机无记录，可联网查册。');continue }
      const miss=negative.get(k)
      if(miss?.until>Date.now()) {notes.push(label+' · '+miss.reason);continue}
      if(stats.downloads>=16) {notes.push(label+' · 本轮已达 16 种新料号，下一轮继续。');continue}
      progress('原厂查册 '+j.q.mpn)
      stats.downloads++
      try { m=await fetchRecord(api,j.q) }
      catch(e){notes.push(label+' · '+e.message);continue}
    }
    for(const p of j.parts) {
      if(!compatible(p,m)) {notes.push(p.ref+' '+m.mpn+' · 封装或引脚数量不匹配。');continue}
      const net=pin(p,m.supply),gnd=pin(p,m.ground)
      if(!net||isGroundNet(net)||!isGroundNet(gnd)) {notes.push(p.ref+' · 供电引脚接法未核对。');continue}
      const voltage=railVoltage(net)
      if(voltage!=null && !(voltage>=m.low && voltage<=m.high)) {notes.push(p.ref+' · 供电超出手册电压范围。');continue}
      if(!saved.has(k)&&!memo.has(k)) {fresh.push(m);memo.add(k)}
      matches.push({ref:p.ref,net,gnd,voltage,model:m,origin:saved.has(k)?'本机复用':'原厂查册'})
    }
  }
  if(fresh.length) {
    try {await savePowerRecords(api,fresh);stats.saved=fresh.length}
    catch(e) {notes.push('仅本次可用，'+e.message)}
  }
  return {matches,notes,stats}
}

export function applyDiscovered(estimates,discovery,parts,manual) {
  estimates.discovery=discovery.stats
  estimates.notes.push(...discovery.notes)
  const totals=new Map()
  for(const {model:m,origin,net,ref,gnd,voltage} of discovery.matches) {
    const mode=m.modes[m.index||0]
    estimates.sources.push({ref,net,gnd,voltage,terminal:ref+'.'+m.supply,returnPin:ref+'.'+m.ground,part:m.mpn,url:m.url,mA:mode.mA,mode:mode.mode+' · p.'+mode.page,selected:origin})
    const key=net+'\n'+gnd
    if(!totals.has(key)) totals.set(key,{net,gnd,voltage,refs:[],mA:0})
    const group=totals.get(key)
    group.mA+=mode.mA
    group.refs.push(ref)
    if(!voltage || manual.some(s=>s.rail.net===net) || estimates.scenarios.some(s=>s.rail.net===net&&!s.discovered)) continue
    const inputs=parts.filter(p=>/^(?:J|P|CN|DC|USB|H)\d+$/i.test(p.ref)&&[net,gnd].every(n=>p.pins.filter(t=>t.net===n).length===1))
    if(inputs.length!==1 || estimates.scenarios.length+manual.length>=32) continue
    const source=n=>inputs[0].ref+'.'+inputs[0].pins.find(t=>t.net===n).number
    estimates.scenarios.push({discovered:true,voltage,percent:3,temperature:20,plating:25,pitch:.05,current:mode.mA/1000,
      rail:{net,source:source(net),load:ref+'.'+m.supply},ground:{net:gnd,source:source(gnd),load:ref+'.'+m.ground},
      estimate:'假设唯一连接器供电，按手册单器件典型值估算，不含外载及其他支路'})
  }
  estimates.groups=[...totals.values()]
  for(const group of estimates.groups) {
    if(!group.voltage) estimates.notes.push(group.net+' · 网名不能确认电压，仅列手册电流。')
    else if(!estimates.scenarios.some(s=>s.discovered&&s.rail.net===group.net))
      estimates.notes.push(group.net+' · 保留已有场景或供电端不唯一，仅列新增器件电流。')
  }
}
