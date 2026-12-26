import { selectPiCurrent } from './ai-models.mjs'

const st='https://www.st.com/resource/en/datasheet/stm32f407ze.pdf'
const flash='https://www.kstmicro.com/wp-content/uploads/2024/12/W25Q128JVSIQ.pdf#page=63'
// Units are mA. Modes are operating examples, not absolute package limits.
const records=[
  ['cpu','STM32F407ZGT6',st+'#page=87',[[87,'168 MHz 外设开启典型'],[102,'168 MHz 外设开启 25℃ 上限示例']]],
  ['adc','STM32F407ZGT6',st+'#page=136',[[1.9,'单 ADC 转换 VDDA + VREF 典型'],[2.3,'单 ADC 转换 VDDA + VREF 上限']]],
  ['esp','ESP32-D0WD-V3','https://documentation.espressif.com/ESP32_DataSheet_en.pdf#page=52',[[240,'802.11b 1 Mbps +19.5 dBm 发射典型']]],
  ['rom','W25Q128JVSIM',flash,[[8,'50 MHz 读取典型'],[15,'50 MHz 读取上限'],[25,'编程上限']]],
  ['sdio','W25Q128JVSIQ',flash,[[10,'80 MHz 读取典型'],[18,'80 MHz 读取上限'],[25,'编程上限']]],
  ['ram','IS62WV51216EBLL-45TLI','https://www.alldatasheet.net/html-pdf/2228447/ISSI/IS62WV51216EBLL-45TLI/917/7/IS62WV51216EBLL-45TLI.html',[[15,'最高频率动态电流上限，输出空载']]],
  ['imu','MPU-6050','https://invensense.tdk.com/wp-content/uploads/2015/02/MPU-6000-Datasheet.pdf#page=14',[[3.9,'陀螺仪及加速度计正常工作']]],
  ['uart','CH340K','https://digi-electronics.oss-us-west-1.aliyuncs.com/pdf/33213/CH340K-datasheet.pdf#page=8',[[7,'正常工作典型'],[20,'正常工作上限']]],
]
const mpn=p=>String(p.manufacturerPart||'').trim().toUpperCase()
export function loadOptions(components) {
  return records.filter(([,part])=>components.some(p=>mpn(p)===part)).map(([id,part,,modes])=>({id,part,modes}))
}

const recentProfiles=new Map()
export async function cachedLoadChoice(api,config,options,key) {
  const signature=JSON.stringify([config.provider,config.base,config.model,options])
  if(recentProfiles.has(signature)) return {choices:recentProfiles.get(signature),source:'复用本次已核验的 AI 工况'}
  let previous
  const storage='signal-simulation.model-library.v2.pi-choices'
  try {previous=await api.sys_Storage.getExtensionUserConfig(storage)} catch {}
  if(previous?.signature===signature && options.every(o=>o.modes.some(([v])=>v===previous.choices?.[o.id])))
    return {choices:previous.choices,source:'本机已保存的 AI 工况'}
  const variable=options.filter(o=>o.modes.length>1)
  const choices=await chooseLoads(api,config,variable,key)
  for(const o of options) if(o.modes.length===1) choices[o.id]=o.modes[0][0]
  recentProfiles.set(signature,choices)
  try {await api.sys_Storage.setExtensionUserConfig(storage,{signature,choices})} catch {}
  return {choices,source:variable.length?'AI 选择工况，单一选项直接复用':'唯一手册工况，未调用 AI 选值'}
}

export async function chooseLoads(api,config,options,key) {
  if(!options.length) return {}
  const response=await selectPiCurrent(api,config,options,key)
  const text=response.text.match(/\{[^{}]+\}/g)?.find(s=>s.includes('"'+options[0].id+'"'))
  if (!text) throw Error('模型未返回工况选择表。')
  const data=JSON.parse(text)
  if(!options.every(o=>o.modes.some(([ma])=>ma===data?.[o.id]))) throw Error('AI 选择值未通过手册校验。')
  return Object.fromEntries(options.map(o=>[o.id,data[o.id]]))
}

// A topology adapter for the EA3036C three-output design. Match electrical connections, not designators.
export function estimateLoads(parts,manual,choices={}) {
  const sources=[],scenarios=[],notes=[]
  const single=list=>list.length===1?list[0]:null
  const byPart=part=>single(parts.filter(p=>mpn(p)===part))
  const net=(p,k)=>p?.pins.find(t=>String(t.number)===String(k))?.net
  const terminal=(p,k)=>p && net(p,k)?{net:net(p,k),pin:p.ref+'.'+k}:null
  const found={},ma={}
  for(const [id,part,url,modes] of records) {
    const p=byPart(part)
    if(!p) continue
    const [mA,mode]=modes.find(([v])=>v===choices[id]) || modes[0]
    sources.push({id,ref:p.ref,part,url,mA,mode,selected:modes.length===1?'手册唯一工况':choices[id]===mA?'AI':'手册默认'})
    found[id]=p
    ma[id]=mA
  }
  const pm=byPart('EA3036CQBR'), {cpu,esp,sdio,imu,rom,ram,uart}=found
  const result={sources,scenarios,notes}
  if(!pm || !cpu || !esp) {notes.push('缺唯一的 EA3036CQBR、STM32F407ZGT6 或 ESP32-D0WD-V3 组合，保留器件估算，不自动接线。');return result}
  function other(p,n) {
    const k=p?.pins.find(t=>t.net!==n)
    return k && terminal(p,k.number)
  }
  function bridge(a,b,pattern) {
    return single(parts.filter(p=>pattern.test(p.ref)&&p.pins.length===2&&p.pins.some(t=>t.net===a)&&p.pins.some(t=>t.net===b)))
  }
  function output(pin) {
    const n=net(pm,pin)
    return n && other(single(parts.filter(p=>/^L\d+$/i.test(p.ref)&&p.pins.some(t=>t.net===n))),n)
  }
  const src=output(11), main=src?.net, g=net(pm,12)
  if (!main || !/^([+]?3V3|[+]?3\.3V)$/i.test(main) || !g) {notes.push('无法确认降压通道和 3.3 V 输出。');return result}
  const vcc=net(cpu,17), radio=net(esp,3), analog=net(cpu,33)
  const link=n=>bridge(main,n,/^R\d+$/i)
  const zero=n=>/^0(?:Ω|R|ohm)?$/i.test(String(link(n)?.value||'').trim())
  const existing=n=>manual.filter(i=>i.rail.net===n)
  const sum=n=>existing(n).reduce((s,i)=>s+i.current*1000,0)
  const add=(a,b,ga,gb,voltage,mA,reason)=>{
    if(!a||!b||a.net!==b.net||!ga||!gb||ga.net!==g||gb.net!==g||ga.pin===gb.pin||!(mA>0)||existing(a.net).length) return
    scenarios.push({rail:{net:a.net,source:a.pin,load:b.pin},ground:{net:g,source:ga.pin,load:gb.pin},
      voltage,current:mA/1000,temperature:20,plating:25,percent:3,pitch:.05,estimate:reason})
  }
  const t=terminal,pg=t(pm,12)
  const flashNet=net(esp,26),flashMa=sum(flashNet)||(flashNet && flashNet===net(sdio,8)?ma.sdio:0)
  if(flashMa) add(t(esp,26),t(sdio,8),t(esp,49),t(sdio,4),3.3,flashMa,'外置 Flash，假设 VDD_SDIO 为 3.3 V；未核验启动配置')
  const radioMa=sum(radio)||(ma.esp+flashMa)
  if(zero(radio)) add(other(link(radio),main),t(esp,3),pg,t(esp,49),3.3,radioMa,'WiFi 发射及外置 Flash，集中到代表性电源脚，不含外接排线')
  const cpuMa=sum(vcc)||(ma.cpu+(net(rom,8)===vcc?ma.rom:0)+(net(ram,11)===vcc?ma.ram:0))
  if(zero(vcc)) add(other(link(vcc),main),t(cpu,17),pg,t(cpu,16),3.3,cpuMa,'MCU 和同网存储器集中到代表性供电脚，未计插卡及 IO 外载')
  const adcMa=sum(analog)||ma.adc
  if (net(cpu,32)===analog && /^10(?:Ω|R|ohm)?$/i.test(link(analog)?.value)) {
    add(other(link(analog),main),t(cpu,33),pg,t(cpu,31),3.3,adcMa,'仅 ADC 和 VREF。未计其他模拟及数字负载，已计 10 Ω 串联压降 '+Number((adcMa*10).toFixed(2))+' mV')
    const entry=scenarios.find(s=>s.rail.net===analog)
    if(entry) entry.seriesOhm=10
  }
  const total=sum(main)||(radioMa+cpuMa+adcMa+(net(imu,13)===main?ma.imu:0))
  if(!zero(radio)||!zero(vcc)||!link(analog)) {notes.push('分支串联关系未核实，不向上游累计。');return result}
  add(src,other(link(radio),radio),pg,t(esp,49),3.3,total,'已识别分支合计，集中到无线支路入口作压力筛查。未计蜂鸣器、排针和外接负载')
  const vin=net(pm,10)
  const fuse=byPart('SL0805200'), sw=byPart('MSK12C02')
  const n5=net(sw,3)
  const outside=[output(6),output(20)].map(p=>existing(p?.net))
  const aux=outside.flat().reduce((s,i)=>s+i.voltage*i.current,0)
  if(outside.some(x=>!x.length)) notes.push('外接降压输出缺电流，5 V 只统计已知负载。')
  if(!vin || vin!==net(fuse,2) || !/^\+?5V/i.test(vin)) return result
  const inputMa=sum(vin)||((3.3*total/1000+aux)/(.9*5)*1000+(net(uart,7)===vin?ma.uart:0))
  const detail='按已知下游功率和假设 90% 效率折算，加串口芯片；未计 RGB 灯、外载及转换器静态电流'
  const usb=parts.filter(p=>/^USB\d+$/i.test(p.ref)&&net(p,'A4')===n5&&net(p,'A1')===g).sort((a,b)=>a.ref.localeCompare(b.ref))[0]
  if(usb && n5 && net(fuse,1) && net(fuse,1)===net(sw,2)) {
    add(t(fuse,2),t(pm,10),t(usb,'A1'),pg,5,inputMa,detail+'；与上游共用 USB 地回流，勿重复相加')
    add(t(usb,'A4'),t(sw,3),t(usb,'A1'),pg,5,inputMa,'假设 '+usb.ref+' 单口供电。'+detail+'；未计开关和保险丝压降')
  }
  notes.push('均为单路径等效估算，支路和上游不能重复求和。电源芯片引脚见 https://w2.electrodragon.com/Chip-dat/ever-analog-dat/EA3036C-datasheet.pdf#page=2')
  return result
}

export function validLoadJob(data) {
  return Array.isArray(data.options) && data.options.length>0 && data.options.length<=records.length &&
    data.options.every(o=>records.some(([id,part,,modes])=>JSON.stringify(o)===JSON.stringify({id,part,modes})))
}
