import { discoverPower, applyDiscovered } from './pi-discovery.mjs'
import { estimateLoads, loadOptions } from './pi-loads.mjs'
import { readPcbSnapshot, currentBoard } from './pcb-board.mjs'
import { readBoardGeometry, MIL, arcTracks, copperPolygon, indexReferencePlanes } from './hdmi-layout.mjs'
import { stackScale, copperLayerSpan } from './stackup-channel.mjs'
import { isGroundNet, isSupply, seriesValue } from './signal-components.mjs'
import { readUsbMeshCopper, fillPolygon, paintPad, paintStroke, makeSections } from './usb-return-mesh.mjs'

export async function powerNets(api) {
  const { board, components, selected } = await readPcbSnapshot(api)
  const nets = new Map()
  for (const part of components) for (const pin of part.pins) {
    if (pin.number == null) continue
    if (!nets.has(pin.net)) nets.set(pin.net, new Set())
    nets.get(pin.net).add(part.ref + '.' + pin.number)
  }
  const options = [...nets].filter(([, pins]) => pins.size >= 2).map(([net, pins]) => ({
    net, pins: [...pins].sort(), ground: isGroundNet(net), selected: selected.includes(net),
    supply: isSupply(net) || /(?:VCC|VDD|3V3|VDDA|VREF|AVDD|DVDD)/i.test(net) || /^(VBUS|VBAT|VIN|VOUT|POW|[+]?\d+(\.\d+)?V)/i.test(net),
  }))
  const rank = o => o.selected * 4 + o.supply * 2 - o.ground
  return { board: { id: board.uuid, projectId: board.parentProjectUuid, name: board.name },
    loadOptions:loadOptions(components),nets: options.sort((a,b) => rank(b) - rank(a)) }
}

// Unit-current nodal solve. Pin source to zero and use the magnitude of the voltage difference.
export async function solveDC(n, links, source, load) {
  if (source === load) throw new Error('两端在同一网格，请选择不同端点或缩小网格。')
  const vector = () => new Float64Array(n)
  const diag = vector(), x = vector(), p = vector(), q = vector(), r = vector()
  for (const {a,b,r:ohm} of links) {
    diag[a] += 1 / ohm
    diag[b] += 1 / ohm
  }
  const seen = new Uint8Array(n), adj = Array.from({length:n}, () => [])
  for (const {a,b} of links) { adj[a].push(b); adj[b].push(a) }
  const queue = [source]
  seen[source] = 1
  for (const a of queue) for (const b of adj[a]) if (!seen[b]) { seen[b] = 1; queue.push(b) }
  if (!seen[load]) throw new Error('铜形未连通，请核对铺铜、网格和跨层焊盘。')
  r[load] = 1
  let rz = p[load] = 1 / diag[load]
  const active=links.filter(e=>seen[e.a])
  const aIndex=Int32Array.from(active,e=>e.a), bIndex=Int32Array.from(active,e=>e.b)
  const conductance=Float64Array.from(active,e=>1/e.r)
  for (let k = 0; k < 10000; k++) {
    if (k % 80 === 0) await new Promise(resolve => setTimeout(resolve, 0))
    q.fill(0)
    for (let j=0;j<conductance.length;j++) {
      const a=aIndex[j], b=bIndex[j]
      const i = (p[a] - p[b]) * conductance[j]
      q[a] += i
      q[b] -= i
    }
    q[source] = 0
    let pq = 0
    for (const a of queue) pq += p[a] * q[a]
    const alpha = rz / pq
    let next = 0, error = 0
    for (const a of queue) {
      x[a] += alpha * p[a]
      r[a] -= alpha * q[a]
      next += r[a] ** 2 / diag[a]
      error += r[a] ** 2
    }
    if (error < 1e-14) return x
    if (!Number.isFinite(next)) break
    for (const a of queue) p[a] = r[a] / diag[a] + next / rz * p[a]
    rz = next
  }
  throw new Error('直流网格未收敛，请调整网格后重算。')
}

const center = row => [row.center.x, row.center.y]
const kind = row => row.pcbItemPrimitiveType
// Subdivide whole tiles around the two ports. Coarse/fine faces use the mean centre distance.
function portMesh(grid,ends) {
  const {tile,wide,high,pitch}=grid
  if (tile===1) return null
  const x=new Int32Array(wide*high),y=new Int32Array(wide*high),size=new Uint16Array(wide*high)
  const ports=ends.map(p=>[(p.center.x-grid.x)/pitch,(p.center.y-grid.y)/pitch])
  for(let j=0;j<high;j+=tile) for(let i=0;i<wide;i+=tile) {
    const fine=ports.some(([a,b])=>Math.hypot(a-i-tile/2,b-j-tile/2)*grid.resolutionMm<3.5)
    for(let v=j;v<Math.min(high,j+tile);v++) for(let u=i;u<Math.min(wide,i+tile);u++) {
      const k=v*wide+u
      x[k]=fine?u:i
      y[k]=fine?v:j
      size[k]=fine?1:tile
    }
  }
  return {x,y,size}
}

export async function copperDC(geometry, rows, path, input) {
  const { stackup, refs } = geometry
  const { net, source, load } = path
  const { current, temperature, plating, pitch } = input
  const rho = 1.72e-5 * (1 + .00393 * (temperature - 20))
  const layers = stackup.layers.filter(l => l.kind === 'copper').map(l => l.layerId)
  const planes = indexReferencePlanes(geometry.planes.filter(p => p.net === net), [{referenceIds: layers}])
  const pads = rows.filter(r => ['Pad','ComponentPad'].includes(kind(r)))
  // Multi-layer pads use holeAspect in mil; the raw holeRadius field uses different units.
  const barrels=new Map()
  for (const p of pads.filter(p=>p.layerId===12 && p.plated===true)) {
    const [shape,a,b=a]=p.holeAspect || []
    const d=Math.min(a,b), length=Math.max(a,b)
    if (!['ROUND','SLOT'].includes(shape) || !(d>0) || p.holeOffset?.x || p.holeOffset?.y ||
        p.specialPadShapeAspect?.length || (shape==='ROUND' && a!==b)) continue
    const ids=layers.filter(id=>!p.unusedInnerLayers?.includes(id))
    if (ids.length<2) continue
    barrels.set(p,{row:p,ids,ports:[],perimeter:Math.PI*d+2*(length-d),
      hole:{...p,defaultPadShapeAspect:['OVAL',a,b]},shape})
  }
  const ends = [source, load].map(id => {
    const found = pads.filter(p => refs[p.parentId] + '.' + p.num === id)
    if (found.length!==1) throw new Error(id+' 焊盘缺失或有多个同编号焊盘，请选唯一端点。')
    if (!layers.includes(found[0].layerId) && !barrels.has(found[0])) throw new Error(id+' 缺可用的镀孔形状或层信息。')
    return found[0]
  })
  const strokes = [], vias = [...barrels.values()], warnings = new Set()
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity
  function include([x,y], d = 0) {
    left = Math.min(left,x-d); right = Math.max(right,x+d)
    bottom = Math.min(bottom,y-d); top = Math.max(top,y+d)
  }
  for (const row of rows) {
    const layer = row.layerId
    if (kind(row) === 'Track') strokes.push({a:[row.startX,row.startY],b:[row.endX,row.endY],width:row.width,layer})
    if (kind(row) === 'ArcTrack') strokes.push(...arcTracks(row).map(s => ({...s,layer})))
    if (kind(row) === 'Polygon' && row.type === 'Fill Region') {
      for (const p of row.pathString ?? []) planes.push({layer,paths:[copperPolygon(p,1)]})
    }
    if (kind(row) === 'Via') {
      const a = layers.indexOf(row.startLayer), b = layers.indexOf(row.endLayer)
      if (a < 0 || b < 0 || !(row.radius > row.holeRadius && row.holeRadius > 0)) {
        warnings.add('部分过孔缺尺寸或层信息，未计入。')
        continue
      }
      include(center(row),row.radius)
      vias.push({row,ids:layers.slice(Math.min(a,b),Math.max(a,b)+1).filter(id => !row.unusedInnerLayers?.includes(id)), ports:[]})
    }
  }
  for (const p of pads) {
    if (!layers.includes(p.layerId) && !barrels.has(p) && p.plated!==false) warnings.add('部分异形、偏孔或缺镀层信息的焊盘未计跨层导通。')
    include(center(p),2 / MIL)
  }
  for (const s of strokes) { include(s.a,s.width); include(s.b,s.width) }
  for (const plane of planes) for (const {bounds} of plane.paths) { include(bounds.slice(0,2)); include(bounds.slice(2)) }
  const step = pitch / MIL
  const grid = { x:left-step, y:bottom-step, pitch:step, resolutionMm:pitch,
    wide:Math.ceil((right-left)/step)+3, high:Math.ceil((top-bottom)/step)+3 }
  const size = grid.wide * grid.high
  if (!(size > 0 && size <= 6000000)) throw new Error('网格过大，请增大网格间距。')
  if (strokes.some(s => s.width < 3 * step)) warnings.add('存在不足三个网格宽的走线，建议减小间距复算。')
  const nodes = [], links = [], terminals = [], copper = []
  function root(i) {
    while (nodes[i].parent != null && nodes[i].parent !== i) i=nodes[i].parent
    return i
  }
  const blank = new Uint8Array(size)
  for (const id of layers) {
    await new Promise(resolve => setTimeout(resolve,0))
    const raster = new Uint8Array(size)
    for (const p of planes) if (p.layer === id) fillPolygon(grid,raster,p.paths)
    for (const s of strokes) if (s.layer === id) paintStroke(grid,raster,s.a,s.b,s.width)
    for (const p of pads) if (p.layerId === id || barrels.get(p)?.ids.includes(id)) paintPad(grid,raster,p)
    for (const {row,ids} of vias) if (!barrels.has(row) && ids.includes(id)) paintStroke(grid,raster,center(row),center(row),2*row.radius)
    const cells = raster.reduce((sum,v) => sum+v,0)
    if (!cells) continue
    const layer = stackup.layers.find(l => l.kind === 'copper' && l.layerId === id)
    const thick = layer.thickness * stackScale(stackup)
    if (!(thick > 0)) throw new Error('缺少铜层厚度或层叠单位。')
    grid.tile = Math.ceil(Math.sqrt(cells / 18000))
    grid.local=portMesh(grid,ends)
    copper.push({layer:id, thicknessMm:thick, tileMm:grid.tile*pitch})
    const start = nodes.length
    const labels = makeSections(grid,raster,blank,{r:rho/thick,c:0,l:0},nodes,links)
    if (nodes.length > 250000) throw new Error('网格节点过多，请增大间距。')
    for (let i=start;i<nodes.length;i++) {
      const n = nodes[i]
      n.id=id
      n.layer=layer.layerName || "层 "+id
      n.pointMm = [grid.x*MIL+(n.x+((n.size||1)-1)/2)*pitch,grid.y*MIL+(n.y+((n.size||1)-1)/2)*pitch]
    }

    // Merge copper cells under each ideal electrode, keeping the physical faces for reporting.
    const contact = draw => {
      const touched = new Set()
      draw({mark(i){ if(labels[i]>=0) touched.add(labels[i]) }})
      const ids = [...touched].map(root)
      if (!ids.length) return -1
      for (const i of ids) nodes[i].parent = ids[0]
      return ids[0]
    }
    ends.forEach((p,i) => {
      if (p.layerId === id || barrels.get(p)?.ids[0]===id) terminals[i] = contact(mask=>paintPad(grid,mask,p))
    })
    for (const via of vias) if (via.ids.includes(id)) {
      const point = center(via.row)
      const node = contact(mask=>via.hole ? paintPad(grid,mask,via.hole) : paintStroke(grid,mask,point,point,2*via.row.holeRadius))
      if (node >= 0) via.ports.push({node,id})
      else warnings.add('网格未覆盖部分过孔。')
    }
    for (let i=0;i<labels.length;i++) if (labels[i]>=0) {
      const n = nodes[labels[i]]
      n.volume = (n.volume || 0) + pitch*pitch*thick
    }
  }
  for (const {row,ports,perimeter,shape} of vias) for (let i=1;i<ports.length;i++) {
    const a=ports[i-1], b=ports[i], span=copperLayerSpan(stackup,a.id,b.id)
    if (!span) throw new Error('过孔跨层厚度缺失。')
    const area = (perimeter ?? 2*Math.PI*row.holeRadius)*MIL*plating*.001
    links.push({a:a.node,b:b.node,r:rho*span/area,area,layer:(shape ? '通孔焊盘 '+refs[row.parentId]+'.'+row.num+' ' : '过孔 ')+a.id+' → '+b.id,pointMm:center(row).map(x=>x*MIL)})
  }
  if (!(terminals[0]>=0 && terminals[1]>=0)) throw new Error('网格未覆盖端点，请检查焊盘或减小间距。')
  for (let i=0;i<terminals.length;i++) terminals[i]=root(terminals[i])
  for (const e of links) {
    e.from=e.a
    e.to=e.b
    e.a=root(e.a)
    e.b=root(e.b)
  }
  const v = await solveDC(nodes.length,links.filter(e=>e.a!==e.b),...terminals)
  const ohm = v[terminals[1]]
  // Cross-check current through the middle of an axis-aligned straight segment.
  const sections=[]
  for (const {a,b,layer,width} of strokes) {
    if (sections.length>=12) break
    const axis=a[0]===b[0]?1:a[1]===b[1]?0:-1
    if (axis<0) continue
    const span=Math.abs(a[axis]-b[axis])
    const pad=ends.find(p=>p.layerId===layer && [a,b].some(t=>Math.hypot(t[0]-p.center.x,t[1]-p.center.y)<.01))
    const near=pad && span>=width*3 && span*MIL>=pitch*6
    if (!near && (span<Math.max(width*5,5/MIL) || planes.some(p=>p.layer===layer))) continue
    const t=near ? (Math.abs(a[axis]-pad.center[['x','y'][axis]])<.01 ? .75 : .25) : .5
    const mid=a.map((x,i)=>(x*(1-t)+b[i]*t)*MIL)
    const thick=copper.find(c=>c.layer===layer)?.thicknessMm
    if (!thick) continue
    let amps=0
    for (const e of links) {
      if (e.pointMm || nodes[e.from].id!==layer) continue
      const x=nodes[e.from].pointMm,y=nodes[e.to].pointMm
      const side=Number(x[axis]<mid[axis])-Number(y[axis]<mid[axis])
      if (side && Math.abs((x[1-axis]+y[1-axis])/2-mid[1-axis])<=width*MIL/2+1e-9)
        amps+=side*current*(v[e.a]-v[e.b])/e.r
    }
    const lengthMm=span*MIL*(near ? .25 : .5)
    const sample = sign => {
      const target=mid[axis]+sign*lengthMm/2
      let best=Infinity, value
      for (let i=0;i<nodes.length;i++) {
        const n=nodes[i], pt=n.pointMm
        if(n.id!==layer) continue
        const d=(pt[axis]-target)**2+(pt[1-axis]-mid[1-axis])**2
        if(d<best) {best=d;value={at:pt[axis],v:v[root(i)]}}
      }
      return best<=pitch*pitch ? value : null
    }
    const left=sample(-1), right=sample(1)
    if (!left || !right || right.at<=left.at) continue
    const areaMil=width*thick/MIL
    const limit10A=(layer===1 || layer===2 ? .048 : .024)*10**.44*areaMil**.725
    sections.push({pointMm:mid,layer,limit10A,widthMm:width*MIL,amps:Math.abs(amps),density:Math.abs(amps)/(width*MIL*thick),
      lengthMm:right.at-left.at,dropMv:Math.abs(left.v-right.v)*current*1000})
  }
  const ranked = []
  // Integrate Joule loss over fixed half-millimetre copper windows. Do not rank point singularities.
  const bins = new Map()
  for (const n of nodes) {
    const key = n.layer+':'+n.pointMm.map(x=>Math.floor(x/.5)).join(',')
    if (!bins.has(key)) bins.set(key,{layer:n.layer,volume:0,lossMw:0,pointMm:n.pointMm})
    n.bin=bins.get(key)
    n.bin.volume+=n.volume
  }
  for (const e of links) {
    const amps=current*Math.abs(v[e.a]-v[e.b])/e.r
    const lossMw=amps**2*e.r*1000
    if (e.pointMm) {
      ranked.push({layer:e.layer,pointMm:e.pointMm,amps,density:amps/e.area,lossMw})
      continue
    }
    for (const i of [e.from,e.to]) {
      const bin=nodes[i].bin
      bin.lossMw+=lossMw/2
      if (lossMw>(bin.max || 0)) { bin.pointMm=nodes[i].pointMm; bin.max=lossMw }
    }
  }
  for (const {volume,lossMw,layer,pointMm} of bins.values()) {
    if (lossMw>1e-10) ranked.push({layer,pointMm,lossMw,density:Math.sqrt(lossMw/1000/rho/volume)})
  }
  ranked.sort((a,b)=>b.density-a.density)
  const viaPeak = ranked.find(s=>s.layer.startsWith("过孔 ") && s.amps>1e-9)
  const spots = []
  for (const s of ranked) {
    if (s.density > 1e-9 && !spots.some(t=>t.layer===s.layer && Math.hypot(...t.pointMm.map((x,i)=>x-s.pointMm[i]))<2)) spots.push(s)
    if (spots.length===5) break
  }
  if (viaPeak && !spots.includes(viaPeak)) spots.push(viaPeak)
  const platedPads=[...barrels.values()].filter(b=>b.ports.length>=2).map(b=>({
    pin:refs[b.row.parentId]+'.'+b.row.num,shape:b.shape,layers:b.ports.map(p=>p.id),areaMm2:b.perimeter*MIL*plating*.001
  }))
  return {net,source,load,platedPads,ohm,dropMv:1000*current*ohm,lossMw:1000*current**2*ohm,copper,sections,spots,warnings:[...warnings]}
}

function range(x,min,max,name) {
  if (!Number.isFinite(x) || x < min || x > max) throw new Error(name+' 应在 '+min+' 至 '+max+' 之间。')
}

export function sweep(ohm, budget, caps, ac) {
  range(ac.step,.000001,10000,'阶跃电流 A')
  range(ac.loop,.001,100000,'回路电感 nH')
  range(ac.esr,.001,100000,'单颗 ESR mΩ')
  range(ac.esl,.001,10000,'单颗 ESL nH')
  const target = budget/ac.step, points = []
  for (let i=0;i<=300;i++) {
    const hz = 10**(3+i/60), w = 2*Math.PI*hz
    let re=0, im=0
    function branch(r,x) {
      re += r/(r*r+x*x)
      im -= x/(r*r+x*x)
    }
    branch(ohm,w*ac.loop*1e-9)
    for (const cap of caps) branch(ac.esr*.001,w*ac.esl*1e-9-1/(w*cap.farads))
    points.push({hz,z:1/Math.hypot(re,im)})
  }
  return {target,points,caps,worst:points.reduce((a,b)=>a.z>b.z?a:b)}
}

export async function analyzePower(api, input, batch) {
  const { board, components } = await readPcbSnapshot(api)
  if (input.boardId !== board.uuid || (input.projectId != null && input.projectId !== board.parentProjectUuid)) throw new Error('请重新读取当前 PCB。')
  const {voltage,current,temperature,plating,pitch,percent,rail,ground,ac} = input
  range(voltage,.000001,10000,'供电电压 V')
  range(current,.000001,10000,'电流 A')
  range(temperature,-50,200,'铜温 ℃')
  range(plating,1,200,'孔铜厚度 μm')
  range(pitch,.01,.5,'网格 mm')
  range(percent,.01,100,'压降预算 %')
  if (ground && rail.net === ground.net) throw new Error('供电与回流不能选同一网络。')
  const paths = ground ? [rail,ground] : [rail]
  const geometry = batch?.geometry ?? await readBoardGeometry(api)
  const rows = await readUsbMeshCopper(api,paths.map(p=>p.net),batch?.cache ?? new Map())
  await currentBoard(api,board)
  const results = []
  for (const path of paths) {
    try {
      const key=JSON.stringify([path.net,path.source,path.load,current,temperature,plating,pitch])
      const answer=batch?.solved.get(key) ?? await copperDC(geometry,rows.get(path.net),path,input)
      batch?.solved.set(key,answer)
      results.push({...answer,warnings:[...answer.warnings]})
    }
    catch (error) {
      if (!results.length) throw new Error(path.net+' · '+error.message)
      results[0].warnings.push('回流未算出 · '+error.message)
    }
  }
  const seriesOhm=input.estimate && input.seriesOhm===10 ? 10 : 0
  const ohm = results.reduce((s,p)=>s+p.ohm,seriesOhm), budget = voltage*percent/100
  const complete = results.length === 2, drop = ohm*current
  const warnings = results.flatMap(r=>r.warnings)
  const verdict = drop>budget ? '预计压降超预算' : !complete ? '供电侧在预算内，回流未核算' :
    warnings.length ? '估算在预算内，需复核网格或缺失铜形' : '预计回路压降在预算内'
  const report = {input,results,complete,verdict,drop,budget,ohm,seriesDropMv:seriesOhm*current*1000,loss:(ohm-seriesOhm)*current**2,loadVoltage:voltage-drop,
    assumptions:'多层端点从首个有效铜层注流，单负载、单对端点、理想电源，铜电阻率 20℃ 取 1.72e-5 Ω·mm，温度系数 0.00393/℃。未计连接器、跨网串联器件及其他负载。铜面按 0.5 mm 分区统计焦耳损耗等效密度，过孔按孔壁平均密度，非温升。'}
  if (ac && complete) {
    const caps = [], missing = []
    for (const part of components) {
      if (!/^C\d+$/i.test(part.ref) || part.pins.length!==2 || ![rail,ground].every(p=>part.pins.some(pin=>pin.net===p.net))) continue
      const c = seriesValue(part)
      if (c?.type==='Cs') caps.push({ref:part.ref,farads:c.value})
      else missing.push(part.ref)
    }
    try { report.pdn = {...sweep(ohm,budget,caps,ac),missing} }
    catch (error) { report.acError = error.message }
  } else if (ac) report.acError = '扫频需要已算出的地回流。'
  await currentBoard(api,board)
  return report
}

export function sharedReturns(reports) {
  const groups=new Map()
  for (const r of reports.filter(r=>r.complete)) {
    const g=r.results[1], i=r.input
    const key=JSON.stringify([g.net,g.source,g.load,i.temperature,i.pitch,i.plating])
    if (!groups.has(key)) groups.set(key,[])
    groups.get(key).push(r)
  }
  return [...groups.values()].filter(group=>group.length>1).map(group=>{
    const g=group[0].results[1], amps=group.reduce((sum,r)=>sum+r.input.current,0)
    const dropMv=1000*g.ohm*amps
    const sections=g.sections.map(s=>({...s,amps:s.amps*amps/group[0].input.current,
      density:s.density*amps/group[0].input.current,dropMv:s.dropMv*amps/group[0].input.current}))
    return {ground:g.net,source:g.source,load:g.load,amps,dropMv,sections,
      rails:group.map(r=>({net:r.input.rail.net,dropMv:r.results[0].dropMv+dropMv,budgetMv:1000*r.budget}))}
  })
}

export async function assessPower(api,{boardId,projectId,scenarios=[],autoLoads=false,lookupLoads=false,choices={}},progress=()=>{}) {
  const inventory=await powerNets(api)
  if (inventory.board.id!==boardId || (projectId && inventory.board.projectId!==projectId)) throw new Error('请重新读取当前 PCB。')
  if (!Array.isArray(scenarios) || scenarios.length>32) throw new Error('每次最多计算 32 个供电场景。')
  const snapshot=autoLoads ? await readPcbSnapshot(api) : null
  if(snapshot && (snapshot.board.uuid!==boardId || snapshot.board.parentProjectUuid!==inventory.board.projectId)) throw Error('请重新读取当前 PCB。')
  const estimates=autoLoads ? estimateLoads(snapshot.components,scenarios,choices) : null
  if(estimates) {
    const discovery=await discoverPower(api,snapshot.components,lookupLoads===true,progress)
    applyDiscovered(estimates,discovery,snapshot.components,scenarios)
    await currentBoard(api,snapshot.board)
  }
  if(estimates) scenarios=[...scenarios,...estimates.scenarios]
  const candidates=inventory.nets.filter(n=>!n.ground && (n.supply || estimates?.groups.some(g=>g.net===n.net) || scenarios.some(i=>i.rail.net===n.net)))
  const geometry=await readBoardGeometry(api), cache=new Map(), solved=new Map()
  const rails=[],reports=[],errors=[]
  for(const n of candidates) {
    const item={net:n.net,pins:n.pins.length,capacitors:n.pins.filter(p=>/^C\d+\./i.test(p)).length,
      planes:geometry.planes.filter(p=>p.net===n.net && p.fills.some(f=>f.fill)).length}
    try {
      const rows=(await readUsbMeshCopper(api,[n.net],cache)).get(n.net)
      const tracks=rows.filter(r=>['Track','ArcTrack'].includes(kind(r)) && r.width>0)
      item.tracks=tracks.length
      item.minMil=tracks.length?Math.min(...tracks.map(t=>t.width)):null
      item.vias=rows.filter(r=>kind(r)==='Via').length
    } catch {item.missing='铜形读取失败'}
    rails.push(item)
  }
  for (const i of scenarios) {
    progress(i.rail.net)
    try {
      const r=await analyzePower(api,{...i,boardId,projectId:inventory.board.projectId},{geometry,cache,solved})
      reports.push(r)
    } catch(e) {errors.push({net:i.rail.net,error:e.message})}
  }
  await currentBoard(api,{uuid:boardId,parentProjectUuid:inventory.board.projectId})
  return {rails,reports,estimates,errors,shared:sharedReturns(reports.filter(r=>!r.input.estimate))}
}

// Keep board identifiers, geometry, coordinates, pin names and credentials local.
export function powerBrief(result) {
  const ids=new Map(result.rails.map((n,i)=>[n.net,'P'+(i+1)]))
  const sections=p=>p.sections.map(s=>[s.widthMm,s.amps,s.limit10A]).sort((a,b)=>b[1]/b[2]-a[1]/a[2]).slice(0,3)
  return {assumptions:'自动估算为代表性单路径，含上下游重复覆盖，禁止求和。5V按90%效率，未计外接负载和串联元件。仅手工负载合并共地。',task:'整板 PI 评估。按编号给出压降、共地风险、未算项和优先建议。线段数组为宽mm、电流A、IPC-2221温升10℃参考电流A。最窄线不一定承担全部电流。未算的网络不可判定通过，不能推断实测温升。',
    rails:result.rails.map(({net,...r})=>({id:ids.get(net),...r})),
    cases:result.reports.map(r=>({scope:result.estimates?.scenarios.find(s=>s.rail.net===r.input.rail.net)?.estimate.replace(/USB\d+/g,'USB'),seriesDropMv:r.seriesDropMv,id:ids.get(r.input.rail.net),V:r.input.voltage,A:r.input.current,estimated:Boolean(r.input.estimate),
      dropMv:r.drop*1000,budgetMv:r.budget*1000,verdict:r.verdict,returnIncluded:r.complete,
      paths:r.results.map(p=>({dropMv:p.dropMv,sections:sections(p),peakDensity:p.spots[0]?.density,
        warnings:p.warnings.map(w=>w.startsWith("回流未算出")?"回流未算出":w)})),pdn:r.pdn && {target:r.pdn.target,worst:r.pdn.worst}})),
    extraLoads:result.estimates?.groups?.map(g=>({id:ids.get(g.net),devices:g.refs.length,mA:g.mA,voltage:g.voltage})),
    shared:result.shared.map(g=>({amps:g.amps,dropMv:g.dropMv,sections:sections(g),
      rails:g.rails.map(({net,...r})=>({id:ids.get(net),...r}))})),failed:result.errors.map(e=>ids.get(e.net))}
}
