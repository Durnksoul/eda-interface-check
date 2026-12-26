import { getModelConfig, usesApiKey, providerLabels, sameApiTarget, canUseModel, explainResult } from './ai-models.mjs'
import { cachedLoadChoice } from './pi-loads.mjs'
import { powerNets, analyzePower, assessPower, powerBrief } from './pi.mjs'
import { focusBoardFinding } from './board-locate.mjs'

const $ = id => document.getElementById(id)
const value = id => $(id).value
const numbers = ids => Object.fromEntries(ids.split(' ').map(id=>[id,$(id).valueAsNumber]))
const f = x => Number(x.toPrecision(4))
const status = msg => $('status').textContent = msg
import { workbench } from './workbench.mjs'
let inventory, report, lastReview
const switchView=workbench(view=>{
  const ac=view==='pdn'
  if (ac || view==='dc') {
    $('ac').checked=ac
    $('params').hidden=!ac
    for(const field of $('params').querySelectorAll('input')) field.disabled=!ac
    $('step').required=ac
    $('pi-title').textContent=ac?'PDN 阻抗 · 必须选择地回流':'直流压降'
    $('solve').textContent=ac?'计算回路与阻抗曲线':'计算直流压降'
    $('results').hidden=!!report && Boolean(report.input.ac)!==ac
  }
  if(view==='risk'||view==='report') renderReview(view)
})
function clear() {
  report = null
  $('results').hidden=false
  $('results').replaceChildren()
  $('save').disabled = true
  status('')
}
function options(id, values, hint) {
  $(id).replaceChildren(...[new Option(hint,''),...values.map(v=>new Option(v,v))])
}
function pins(id, a, b) {
  const list = inventory.nets.find(n=>n.net===value(id))?.pins || []
  for (const key of [a,b]) {
    options(key,list,'选择焊盘')
    $(key).disabled = !list.length
    $(key).required = !!list.length
  }
}
function matchGround() {
  for (const [id,key] of [['gs','source'],['gl','load']]) {
    const ref = value(key).split('.')[0]
    const matches = [...$(id).options].filter(o=>o.value.startsWith(ref+'.'))
    $(id).value = matches.length===1 ? matches[0].value : ''
  }
}
function supply() {
  pins('rail','source','load')
  $('voltage').value = ''
  $('current').value = ''
  matchGround()
}
$('rail').onchange = supply
$('ground').onchange = () => { pins('ground','gs','gl'); matchGround() }
$('source').onchange = $('load').onchange = matchGround
function lockViews(locked) {
  for(const button of document.querySelectorAll('.work-tabs button,[data-goto]')) button.disabled=locked
  $('board-export').disabled=locked || !assessment
  if(!locked) {
    const view=document.querySelector('.work-tabs').dataset.current
    if(view==='risk'||view==='report') renderReview(view)
  }
}
$('form').oninput = clear
async function read() {
  lockViews(true)
  $('group').disabled=true
  $('token').value=''
  cases.clear()
  renderCases()
  clear()
  $('controls').disabled = $('reload').disabled = true
  status('正在读取电源网络…')
  try {
    inventory = await powerNets(eda)
    const {board,nets} = inventory
    $('board').textContent = board.name+' · '+nets.length+' 个可选网络 · 本机只读'
    options('rail',nets.filter(n=>!n.ground).map(n=>n.net),'选择电源网络')
    options('ground',nets.slice().sort((a,b)=>b.ground-a.ground).map(n=>n.net),'仅计算供电侧')
    $('rail').value = nets.find(n=>!n.ground && (n.supply || n.selected))?.net || ''
    pins('ground','gs','gl')
    supply()
    $('group').disabled=false
    try { await model() } catch { $('provider').textContent='无法读取 AI 配置，可本地计算' }
    $('controls').disabled = false
    status('请核对网络与工作条件。默认预算和铜参数可以修改。')
  } catch(e) { status(e.message) }
  finally { $('reload').disabled = false; lockViews(false) }
}
function add(parent,tag,text='',cls='') {
  const el=document.createElement(tag)
  el.textContent=text
  el.className=cls
  parent.append(el)
  return el
}
function plot(parent,{points,target}) {
  const canvas=add(parent,'canvas')
  canvas.width=900
  canvas.height=220
  const c=canvas.getContext('2d')
  const z=[target,...points.map(p=>p.z)]
  const lo=Math.floor(Math.log10(Math.min(...z))), hi=Math.ceil(Math.log10(Math.max(...z)))+1e-6
  const y=v=>180-155*(Math.log10(v)-lo)/(hi-lo)
  c.font='13px sans-serif'
  c.fillStyle='#344763'
  c.strokeStyle='#dae4f1'
  for(let k=lo;k<=hi;k++){
    c.fillText('1e'+k+' Ω',8,y(10**k)+4)
    c.beginPath(); c.moveTo(75,y(10**k)); c.lineTo(855,y(10**k)); c.stroke()
  }
  ;['1 kHz','10 kHz','100 kHz','1 MHz','10 MHz','100 MHz'].forEach((label,i)=>c.fillText(label,58+156*i,205))
  c.lineWidth=2
  c.strokeStyle='#c15e12'
  c.beginPath(); c.moveTo(75,y(target)); c.lineTo(855,y(target)); c.stroke()
  c.strokeStyle='#1562b8'
  c.beginPath()
  points.forEach(({z},i)=>c.lineTo(75+780*i/(points.length-1),y(z)))
  c.stroke()
}
function show(r) {
  const card = title => {
    const a=add($('results'),'article')
    add(a,'h2',title)
    return a
  }
  const a=card(r.verdict)
  const metrics=add(a,'div','','grid four')
  for (const [key,n] of [[r.complete?'回路压降':'仅供电压降',f(r.drop*1000)+' mV'],['允许压降',f(r.budget*1000)+' mV'],
    [r.complete?'负载端电压':'忽略回流时',r.loadVoltage<0?'无法维持电流':f(r.loadVoltage)+' V'],['铜损',f(r.loss*1000)+' mW']]) {
    add(add(metrics,'div',key,'metric'),'strong',n)
  }
  add(a,'p',r.assumptions)
  add(a,'p','网格可能合并细小缝隙，端点焊盘按等电位接触，分区小于求解单元时按单元估算。接近预算时请减小网格间距复算。')
  if (r.acError) add(a,'p',r.acError,'warn')
  if (r.pdn) {
    const {worst,target,caps,missing}=r.pdn
    const b=card('PDN 集中参数估算 · '+(worst.z>target?'存在超目标频点':'采样点均在目标内'))
    add(b,'p','蓝线为阻抗，橙线为目标 '+f(target*1000)+' mΩ。最大值 '+f(worst.z*1000)+' mΩ，位于 '+f(worst.hz/1000)+' kHz。')
    plot(b,r.pdn)
    add(b,'p','电源串联回路 R、L，与同网 '+caps.length+' 颗标称电容并联。未计稳压器动态、直流偏压和具体布局。')
    add(b,'p',caps.map(c=>c.ref+' '+f(c.farads*1e6)+' μF').join(' · ') || '未识别到直连电容，仅计算串联 RL。')
    if (missing.length) add(b,'p','容值未解析，已跳过 '+missing.join('、'),'warn')
  }
  for (const p of r.results) {
    const b=card(p.net+' · '+p.source+' ↔ '+p.load+' · '+f(p.dropMv)+' mV')
    add(b,'p',f(p.ohm*1000)+' mΩ · '+f(p.lossMw)+' mW · 各层铜厚 / 求解单元 '+p.copper.map(c=>c.layer+' 层 '+f(c.thicknessMm*1000)+' μm / '+f(c.tileMm)+' mm').join('，'))
    for (const w of p.warnings) add(b,'p',w,'warn')
    if (p.platedPads.length) add(b,'p','已计入 '+p.platedPads.length+' 个多层镀铜焊盘，含 '+p.platedPads.filter(x=>x.shape==='SLOT').length+' 个槽孔。')
    for (const s of p.sections) sectionLine(b,s)
    add(b,'p','下表为铜面分区等效密度和过孔孔壁平均密度。分区按 0.5 mm 划分，位置取分区内损耗较大的单元。')
    const t=add(b,'table'), head=add(t,'tr')
    for (const title of ['电流集中位置','过孔电流 A','密度 A/mm²','坐标 mm','']) add(head,'th',title)
    for (const s of p.spots) {
      const row=add(t,'tr')
      for (const item of [s.layer,s.amps==null?"—":f(s.amps),f(s.density),s.pointMm.map(v=>v.toFixed(2)).join(', ')]) add(row,'td',item)
      add(add(row,'td'),'button','定位放大').onclick=async()=>{
        try { await focusBoardFinding(eda,s,inventory.board,'power-analysis') }
        catch(e){status(e.message)}
      }
    }
  }
  a.scrollIntoView({block:'start'})
}
$('form').onsubmit=async event=>{
  event.preventDefault()
  lockViews(true)
  clear()
  $('group').disabled=$('controls').disabled=$('reload').disabled=true
  status('正在求解铜层与过孔网络…')
  try {
    if ($('ac').checked && !value('ground')) throw Error('请先选择回流网络及两个地脚。')
    report=await analyzePower(eda,{boardId:inventory.board.id,projectId:inventory.board.projectId,
      ...numbers('voltage current temperature percent plating pitch'),
      rail:{net:value('rail'),source:value('source'),load:value('load')},
      ground:value('ground')?{net:value('ground'),source:value('gs'),load:value('gl')}:null,
      ac:$('ac').checked?numbers('step loop esr esl'):null})
    show(report)
    const path=report.input.rail
    cases.set(JSON.stringify([path.net,path.source,path.load]),report.input)
    renderCases()
    status('分析完成')
    $('save').disabled=false
  } catch(e){status(e.message)}
  finally { $('group').disabled=$('controls').disabled=$('reload').disabled=false; lockViews(false) }
}
$('save').onclick=async()=>{
  try {
    const saved=await eda.sys_FileSystem.saveFile(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}),'PI-report.json')
    status(saved?'报告已导出':'已取消导出')
  } catch(e){status(e.message)}
}

const cases=new Map()
let assessment, config
function renderCases() {
  assessment=null
  $('overall').replaceChildren()
  $('archive').disabled=true
  $('cases').replaceChildren()
  for (const [k,i] of cases) {
    const row=add($('cases'),'p',i.rail.net+' · '+i.rail.source+' → '+i.rail.load+' · '+i.current+' A · '+(i.ground?i.ground.source+' ↔ '+i.ground.load:'不含回流')+'  ')
    add(row,'button','移除').onclick=()=>{cases.delete(k);renderCases()}
  }
  $('count').textContent=cases.size+' 个负载场景'
}
async function model() {
  const next=await getModelConfig(eda,true)
  if(!config || !sameApiTarget(config,next)) $('token').value=''
  config=next
  $('token').hidden=!usesApiKey(next.provider)
  $('provider').textContent=(providerLabels[next.provider] || '仅本地')+' · '+(next.model||'默认')
}
function drawOverview(result) {
  const el=$('overall')
  el.replaceChildren()
  add(el,'h2','整板电源初筛 · '+result.rails.length+' 个候选 · '+result.reports.length+' 个已算场景')
  if(result.estimates){
    add(el,'p',result.selection)
    for(const s of result.estimates.sources.filter(s=>s.terminal)) {
      add(el,'button','填入 '+s.ref+' · '+f(s.mA)+' mA').onclick=()=>{
        clear()
        switchView('dc')
        $('rail').value=s.net
        supply()
        $('load').value=s.terminal
        $('ground').value=s.gnd
        pins('ground','gs','gl')
        $('gl').value=s.returnPin
        $('voltage').value=s.voltage??''
        $('current').value=s.mA/1000
        status('已填入 '+s.ref+' 的单颗手册电流，请确认供电端、回流和电压。')
        $('controls').scrollIntoView({block:'start'})
      }
    }
    const info=result.estimates.discovery
    add(el,'p','本机复用 '+info.reused+' 种 · 联网查询 '+info.downloads+' 种 · 新存 '+info.saved+' 种')
    for (const g of result.estimates.groups) add(el,'p',g.net+' · '+g.refs.join('、')+' · 查册负载小计 '+f(g.mA)+' mA · 不等于整路总电流')
    const d=add(el,'details')
    add(d,'summary','手册工况、料号及来源 · '+result.estimates.sources.length+' 项')
    for(const s of result.estimates.sources) add(d,'p',s.ref+' '+s.part+' · '+s.selected+' '+s.mA+' mA · '+s.mode+' · '+s.url)
    for(const note of result.estimates.notes) add(el,'p',note,'warn')
    for(const i of result.estimates.scenarios) add(el,'p',i.rail.net+' · 估算 '+f(i.current*1000)+' mA · '+i.rail.source+' → '+i.rail.load+' · '+i.estimate)
    add(el,'p','自动路径各自单独测算，未合并回流。以下共地组合仅针对手动负载。')
  }
  for (const g of result.shared) {
    add(el,'h3','同时工作 · '+g.source+' ↔ '+g.load+' · '+f(g.amps)+' A · 地压降 '+f(g.dropMv)+' mV')
    add(el,'p',g.rails.map(r=>r.net+' 回路 '+f(r.dropMv)+' mV / 预算 '+f(r.budgetMv)+' mV').join('，'))
    for (const s of g.sections) sectionLine(el,s)
    if (!g.sections.length) add(el,'p','未提取可核对的回流截面，无法判断共用线载流。')
  }
  const t=add(el,'table'),head=add(t,'tr')
  for (const h of ['电源候选','最窄线 mil','过孔 / 铺铜数','计算结果']) add(head,'th',h)
  result.rails.forEach((n,i)=>{
    const row=add(t,'tr')
    const calculated=result.reports.filter(r=>r.input.rail.net===n.net)
    const details=calculated.map(r=>(r.input.estimate?'估算 ':'指定 ')+f(r.input.current)+' A · '+f(r.drop*1000)+' mV · '+r.verdict)
    for(const h of ['P'+(i+1)+' · '+n.net,n.minMil==null?'—':f(n.minMil),(n.vias??'—')+' / '+n.planes,
      details.join('；')||n.missing||'未算 · 需指定端点和电流']) add(row,'td',h)
  })
  for (const e of result.errors) add(el,'p',e.net+' · '+e.error,'warn')
  add(el,'p','仅合并端点、铜温、孔铜和网格相同的地回流，按各路同时工作计算。不同地脚之间的分流和跨网器件未联合求解。')
  el.scrollIntoView({block:'start'})
}
function sectionLine(parent,s) {
  const over=s.amps>s.limit10A
  const line=add(parent,'p','层 '+s.layer+' · '+f(s.widthMm/.0254)+' mil · '+f(s.amps)+' A · '+f(s.density)+' A/mm² · 中段 '+f(s.lengthMm)+' mm 压降 '+f(s.dropMv)+' mV · '+(over?'超过':'未超')+' 10℃ 温升参考电流 '+f(s.limit10A)+' A',over?'warn':'')
  add(line,'button','定位截面').onclick=async()=>{
    try { await focusBoardFinding(eda,s,inventory.board,'power-analysis') }
    catch(e){add(parent,'p',e.message,'warn')}
  }
}
async function overview(online,lookupLoads=online) {
  lockViews(true)
  $('controls').disabled=$('reload').disabled=$('group').disabled=true
  $('overall').replaceChildren()
  assessment=null
  $('archive').disabled=true
  try {
    add($('overall'),'p','读取全板电源候选…')
    const autoLoads=$('autoLoads').checked
    let choices={}, selection='使用手册默认工况。'
    const before=config
    if (online) {
      await model()
      if (!before || before.provider!==config.provider || before.base!==config.base || before.model!==config.model)
        throw Error('模型配置已变化，请核对后重新评估。')
      if(autoLoads && inventory.loadOptions.length && canUseModel(config,value('token'))) {
        $('overall').textContent='AI 正在从手册工况中选择负载…'
        try {
          const profile=await cachedLoadChoice(eda,config,inventory.loadOptions,value('token'))
          choices=profile.choices
          selection=profile.source+'。'
        } catch { selection='AI 未能选择工况，已按手册默认值计算。请核对助手版本。' }
      }
    }
    const result=await assessPower(eda,{boardId:inventory.board.id,projectId:inventory.board.projectId,scenarios:[...cases.values()],autoLoads,lookupLoads,choices},
      net=>$('overall').textContent='正在复算 '+net)
    result.selection=selection
    assessment={...result,board:inventory.board}
    drawOverview(result)
    $('archive').disabled=!online
    if (online) {
      if(!canUseModel(config,value('token'))) throw Error('本地结果已保留。请配置 Agent 或填写本次 API Key。')
      const p=add($('overall'),'p','正在等待 AI 评估…')
      try {
        const brief=powerBrief(result)
        const signature=JSON.stringify([config.provider,config.base,config.model,brief])
        const cached=lastReview?.signature===signature
        const answer=cached ? lastReview.answer : await explainResult(eda,config,brief,value('token'))
        lastReview={signature,answer}
        assessment.ai=answer
        p.style.whiteSpace='pre-wrap'
        p.textContent=(cached?'复用上次 AI 建议 · ':'AI 建议 · ')+answer.model+'\n'+answer.text
      } catch(e) { p.textContent='本地结果已保留。'; throw e }
    }
  } catch(e){add($('overall'),'p',e.message,'warn')}
  finally { $('archive').disabled=!assessment; $('token').value=''; $('controls').disabled=$('reload').disabled=$('group').disabled=false; lockViews(false) }
}
$('autoLoads').onchange=()=>{ $('lookup').disabled=!$('autoLoads').checked }
$('lookup').onclick=()=>overview(false,true)
$('scan').onclick=()=>overview(false)
$('ai').onclick=()=>overview(true)
$('archive').onclick=async()=>{
  try {await eda.sys_FileSystem.saveFile(new Blob([JSON.stringify(assessment,null,2)],{type:'application/json'}),'PI-board.json')}
  catch(e){add($('overall'),'p',e.message,'warn')}
}

function renderReview(view) {
  const risk=view==='risk'
  const el=$(risk?'pi-risks':'pi-summary')
  el.replaceChildren()
  const runs=assessment?.reports ?? (report?[report]:[])
  if(!risk){
    $('results').hidden=!report
    $('board-export').disabled=!assessment
    $('board-export').onclick=()=>$('archive').onclick()
  }
  if(!runs.length && !assessment){
    const a=add(el,'article')
    add(a,'p','请先运行整板分析或计算单路压降。')
    add(a,'button','去整板分析').onclick=()=>switchView('board')
    return
  }
  if (assessment) {
    const a=add(el,'article')
    add(a,'h2',assessment.rails.length+' 个候选 · '+runs.length+' 个已算场景')
    for(const g of assessment.shared) {
      add(a,'p','共同回流 '+g.source+' ↔ '+g.load+' · '+f(g.amps)+' A')
      for(const s of g.sections) sectionLine(a,s)
    }
    for(const n of assessment.rails) if(!runs.some(r=>r.input.rail.net===n.net)) add(a,'p',n.net+' · 未计算，需核对端点与负载')
    for(const e of assessment.errors) add(a,'p',e.net+' · '+e.error,'warn')
    if(!risk && assessment.ai) add(a,'pre',assessment.ai.text,'work-preview')
  }
  for(const r of runs) {
    const a=add(el,'article')
    add(a,'h2',r.input.rail.net+' · '+f(r.input.current)+' A · '+f(r.drop*1000)+' mV')
    add(a,'p',r.verdict)
    if(r.input.estimate) add(a,'p',r.input.estimate)
    for(const path of r.results){
      for (const w of path.warnings) add(a,'p',w,'warn')
      if(!risk) continue
      for(const s of path.sections.filter(s=>s.amps/s.limit10A>=.8)) sectionLine(a,s)
      for(const s of path.spots.slice(0,3)){
        const line=add(a,'p',path.net+' · '+s.layer+' · '+f(s.density)+' A/mm² · 电流集中位置 ')
        add(line,'button','定位放大').onclick=async()=>{
          try { await focusBoardFinding(eda,s,inventory.board,'power-analysis') }
          catch(e){ status(e.message) }
        }
      }
    }
  }
}
$('reload').onclick=read
read()
