import test from 'node:test'
import assert from 'node:assert/strict'
import { solveDC, copperDC, sweep } from '../src/pi.mjs'
import { run } from '../cli/eda-tools.mjs'
const geom={stackup:{unit:'mm',layers:[{kind:'copper',layerId:1,thickness:.035},
  {kind:'dielectric',thickness:1.5},{kind:'copper',layerId:2,thickness:.035}]},planes:[],refs:{a:'U1',b:'U2'}}
const input={voltage:3.3,current:2,temperature:20,plating:25,pitch:.1,percent:3,boardId:'p',
  rail:{net:'3V3',source:'U1.1',load:'U2.1'},ground:{net:'GND',source:'U1.2',load:'U2.2'},
  ac:{step:1,loop:5,esr:10,esl:1}}
const pad=(parentId,x,layerId=1,num=1)=>({pcbItemPrimitiveType:'ComponentPad',center:{x:x/.0254,y:0},num,parentId,layerId,defaultPadShapeAspect:['RECT',[5,5]]})
const track=(x,end,layerId=1)=>({pcbItemPrimitiveType:'Track',startX:x/.0254,startY:0,endX:end/.0254,endY:0,width:.5/.0254,layerId})
const rows=[pad('a',0),pad('b',20),track(0,20)]
test('PI parallel branches and isolated island',async()=>{
  const v=await solveDC(5,[{a:0,b:1,r:1},{a:1,b:2,r:1},{a:0,b:2,r:2},{a:3,b:4,r:1}],0,2)
  assert.ok(Math.abs(v[2]-1)<1e-10)
  assert.ok(Math.abs(v[1]-.5)<1e-10)
})
test('PI 20 mm strip matches sheet resistance within 5%, temperature increases resistance',async()=>{
  const p=await copperDC(geom,rows,input.rail,input)
  const q=await copperDC(geom,rows,input.rail,{...input,temperature:80})
  assert.ok(Math.abs(p.ohm/(1.72e-5*20/.035/.5)-1)<.05,p.ohm)
  assert.ok(Math.abs(q.ohm/p.ohm-1.2358)<1e-6)
})
test('PI via connects copper layers only when present',async()=>{
  const data=[pad('a',0),pad('b',20,2),track(0,10),track(10,20,2)]
  await assert.rejects(copperDC(geom,data,input.rail,input),/未连通/)
  data.push({pcbItemPrimitiveType:'Via',center:{x:10/.0254,y:0},radius:12,holeRadius:6,startLayer:1,endLayer:2})
  const p=await copperDC(geom,data,input.rail,input)
  assert.ok(p.spots.some(s=>s.layer.includes('过孔')))
})
test('PI poured plane opening increases resistance',async()=>{
  const paths=[[-3,-4,82,-4,82,4,-3,4]]
  const solve=()=>copperDC({...geom,planes:[{layer:1,net:'3V3',fills:[{fill:true,path:{complexPolygon:paths}}]}]},rows.slice(0,2),input.rail,input)
  const a=await solve()
  paths.push([10,-3,70,-3,70,3,10,3])
  const b=await solve()
  assert.ok(b.ohm>a.ohm*1.5)
})
test('PI PDN target and capacitor branch',()=>{
  const a=sweep(.01,.1,[],input.ac), b=sweep(.01,.1,[{farads:1e-6}],input.ac)
  assert.equal(a.target,.1)
  assert.equal(b.points.length,301)
  assert.ok(b.points.at(-1).z<a.points.at(-1).z)
})
test('PI CLI round trip, missing ground and board mismatch',async()=>{
  const parts=['a','b','c'], ground=[pad('a',0,1,2),pad('b',20,1,2),track(0,20)]
  const api={dmt_Pcb:{getCurrentPcbInfo:()=>({uuid:'p'})},pcb_Net:{getAllNetsName:()=>['3V3','GND'],
    getNetlist:()=>JSON.stringify({components:Object.fromEntries(parts.map((k,i)=>[k,{props:{Designator:['U1','U2','C1'][i],Value:'100nF'},
      pinInfoMap:[{number:1,net:'3V3'},{number:2,net:'GND'}]}]))}),
    getAllPrimitivesByNet:n=>n==='3V3'?rows:ground},
    pcb_PrimitiveComponent:{getAll:()=>parts.map(k=>({getState_PrimitiveId:()=>k,getState_Designator:()=>geom.refs[k]}))},
    pcb_Layer:{getStackup:()=>geom.stackup},pcb_PrimitivePoured:{getAll:()=>[]},pcb_PrimitivePour:{getAll:()=>[]},pcb_PrimitiveVia:{getAll:()=>[]}}
  const calc=opts=>run(api,{operation:'analyze-power',...input,...opts})
  assert.equal((await run(api,{operation:'power-nets'})).nets[0].net,'3V3')
  const r=await calc()
  assert.equal(r.pdn.caps.length,1)
  assert.ok(r.complete && r.drop<r.budget)
  assert.equal(r.drop,r.results[0].ohm*4)
  assert.match((await calc({current:10})).verdict,/超预算/)
  ground.pop()
  const partial=await calc()
  assert.ok(!partial.complete && !partial.pdn)
  assert.match(partial.verdict,/回流未核算/)
  await assert.rejects(calc({boardId:'other'}),/重新读取/)
})

test('PI finite pads keep density bounded after mesh refinement and conserve cut current',async()=>{
  const bar=[pad('a',0),pad('b',20),track(0,20)]
  for(const p of bar.slice(0,2)) p.defaultPadShapeAspect=['RECT',40,40]
  const runs=[]
  for(const pitch of [.1,.05]) {
    const p=await copperDC(geom,bar,input.rail,{...input,current:.5,pitch})
    const s=p.sections[0]
    assert.ok(Math.abs(s.amps-.5)<1e-6)
    assert.ok(Math.abs(s.density-.5/(.5*.035))<.001)
    assert.ok(Math.abs(s.dropMv/(.5*1.72e-5*s.lengthMm/.5/.035*1000)-1)<.02)
    runs.push(p.spots[0].density)
  }
  assert.ok(Math.abs(runs[0]/runs[1]-1)<.15)
})
test('PI variable tiles conserve resistance of a broad rectangular sheet',async()=>{
  const width=5
  const bar=[pad('a',0),pad('b',20),{...track(0,20),width:width/.0254}]
  for(const p of bar.slice(0,2)) p.defaultPadShapeAspect=['RECT',5,6/.0254]
  const p=await copperDC(geom,bar,input.rail,{...input,pitch:.05})
  assert.ok(p.copper[0].tileMm>.05)
  assert.ok(Math.abs(p.ohm/(1.72e-5*20/.035/width)-1)<.04)
})

import { powerBrief, sharedReturns } from '../src/pi.mjs'
import { explainResult } from '../src/ai-models.mjs'

test('PI plated through pad connects layers, slot perimeter and unused layers are respected',async()=>{
  const hole={...pad('c',10,12),plated:true,holeAspect:['SLOT',10,20],defaultPadShapeAspect:['OVAL',20,30]}
  const board={...geom,refs:{...geom.refs,c:'J1'}}
  const data=[pad('a',0),pad('b',20,2),track(0,10),track(10,20,2),hole]
  const solve=()=>copperDC(board,data,input.rail,input)
  const slot=await solve()
  assert.equal(slot.platedPads.length,1)
  assert.ok(Math.abs(slot.platedPads[0].areaMm2-(10*Math.PI+20)*.0254*.025)<1e-9)
  hole.holeAspect=['ROUND',10,10]
  const round=await solve()
  assert.ok(round.ohm>slot.ohm)
  assert.ok((await copperDC(board,data,{...input.rail,source:'J1.1'},input)).ohm>0)
  hole.unusedInnerLayers=[2]
  await assert.rejects(solve(),/未连通/)
  hole.unusedInnerLayers=[]
  hole.plated=false
  await assert.rejects(solve(),/未连通/)
})

test('PI shared ground sums two simultaneous loads, anonymizes model input, supports Agent and API',async()=>{
  const ground={net:'GND',source:'J7.1',load:'FPC2.28',ohm:.004,dropMv:2,
    sections:[{pointMm:[1,2],amps:.5,widthMm:.2032,limit10A:.753,density:70,dropMv:.3}],warnings:[],spots:[]}
  const reports=['abc-rail','xyz-rail'].map(net=>({complete:true,budget:.036,drop:.012,
    input:{...input,current:.5,rail:{net}},results:[{...ground,net,dropMv:10},ground]}))
  const shared=sharedReturns(reports)
  assert.equal(shared[0].sections[0].amps,1)
  assert.equal(shared[0].rails[0].dropMv,14)
  const brief=powerBrief({rails:reports.map(r=>r.input.rail),reports,shared,errors:[]})
  assert.doesNotMatch(JSON.stringify(brief),/abc-rail|FPC2|pointMm|J7/)
  const api={sys_ClientUrl:{request:async(url,method,body)=>{
    const job=JSON.parse(body)
    if (job.agent) {
      assert.equal(job.task,'explain')
      assert.equal(JSON.parse(job.input).shared[0].amps,1)
      return {ok:true,json:async()=>({text:'合并返回电流超参考值'})}
    }
    assert.equal(JSON.parse(job.messages.at(-1).content).rails.length,2)
    return {ok:true,json:async()=>({choices:[{message:{content:'合并返回电流超参考值'}}]})}
  }}}
  for (const provider of ['codex','openai']) {
    const result=await explainResult(api,{provider,base:'https://example.org/v1',model:'auto'},brief,'fixture')
    assert.match(result.text,/合并/)
  }
  reports[0].results[1]={...ground,load:'FPC2.2'}
  assert.equal(sharedReturns(reports).length,0)
})

import { loadOptions, chooseLoads, validLoadJob, estimateLoads } from '../src/pi-loads.mjs'

test('PI rejects unsupported current and altered part data',async()=>{
  const options=loadOptions([{manufacturerPart:'ESP32-D0WD-V3'}])
  assert.ok(validLoadJob({options}))
  assert.ok(!validLoadJob({options:[{...options[0],modes:[[999,'injected']]}]}))
  const request=async()=>({ok:true,json:async()=>({text:'{"esp":999}'})})
  await assert.rejects(chooseLoads({sys_ClientUrl:{request}},{provider:'codex',model:'auto'},options),/校验/)
  assert.equal(estimateLoads([],[]).scenarios.length,0)
})

test('PI derives branches without designator or rail name assumptions and respects manual cases',()=>{
  const part=(ref,manufacturerPart,pins,value)=>({ref,manufacturerPart,value,
    pins:Object.entries(pins).map(([number,net])=>({number,net}))})
  const parts=[
    part('U6','EA3036CQBR',{11:'lx',12:'GND',10:'5V-OUT',6:'x',20:'y'}),
    part('L7','',{2:'lx',1:'3V3'}),part('L2','',{1:'x',2:'a'}),part('L4','',{1:'y',2:'b'}),
    part('U2','STM32F407ZGT6',{17:'logic',16:'GND',31:'GND',32:'ana',33:'ana'}),
    part('U8','ESP32-D0WD-V3',{3:'wifi',49:'GND',26:'sd'}),
    part('U4','W25Q128JVSIQ',{8:'sd',4:'GND'}),
    ...['logic','ana','wifi'].map((net,i)=>part('R'+(12+i),'',{1:'3V3',2:net},i===1?'10Ω':'0Ω')),
    part('F3','SL0805200',{1:'f',2:'5V-OUT'}),part('SW2','MSK12C02',{2:'f',3:'usb'}),
    part('USB3','',{A4:'usb',A1:'GND'})
  ]
  const result=estimateLoads(parts,[{rail:{net:'logic'},current:.1},{rail:{net:'a'},voltage:2.8,current:.5}],{sdio:18})
  const amps=n=>result.scenarios.find(x=>x.rail.net===n)?.current
  assert.equal(amps('wifi'),.258)
  assert.equal(amps('logic'),undefined)
  assert.equal(amps('3V3'),.3599)
  assert.ok(Math.abs(amps('usb')-(1.4+3.3*.3599)/4.5)<1e-9)
  assert.equal(result.scenarios.find(x=>x.rail.net==='ana').seriesOhm,10)
})
