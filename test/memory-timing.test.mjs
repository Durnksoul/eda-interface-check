import test from 'node:test'
import assert from 'node:assert/strict'
import { memorySignalBuses } from '../src/signal-endpoint-profiles.mjs'
import { memoryTiming, timingText } from '../src/memory-timing.mjs'
import { clearanceSweep, inspectStitch } from '../src/board-routing.mjs'

function fixture(model, count) {
  const pins = Array.from({length:count},(_,i)=>({number:String(i+1),net:'N'+(i+1)}))
  const [bus] = memorySignalBuses([{ref:'U1',model:'STM32H743',pins},{ref:'U2',model,pins}],new Set(pins.map(p=>p.net)))
  return bus
}
for (const [name,pins,protocol,fast,slow] of [
  ['AT27C256R-70PU',28,'rom',20,10],
  ['IS62WV51216EBLL-45TLI',44,'sram',25,16],
  ['W25Q128JVSIQ',8,'spiflash',104,50],
  ['IS42S16400J-7TLI',54,'sdram',166,90],
]) test('opaque nets and timing margins: '+name,()=>{
  const bus=fixture(name,pins)
  assert.equal(bus.protocol,protocol)
  assert.deepEqual(bus.missingRoles,[])
  const reports=bus.lines.map(l=>({net:l.net,delayPs:200,lengthMm:33}))
  const result=memoryTiming(bus,reports)
  assert.equal(result.modes.find(m=>m.mhz===fast).decision,'fails')
  assert.equal(result.modes.find(m=>m.mhz===slow).decision,'conditional')
  assert.ok(result.maxMHz>slow && result.maxMHz<fast)
  assert.ok(result.groups.every(g=>g.skewPs===0))
  assert.ok(timingText(result).join(' ').includes('最小余量'))
  assert.ok(memoryTiming(bus,reports.slice(1)).modes.every(m=>m.decision!=='conditional'))
  if(protocol==='sdram'){
    assert.equal(bus.lines.find(l=>l.wire==='D15').pin,'53')
    assert.equal(result.modes.find(m=>m.mhz===100).cycles.rcd,2)
    assert.equal(memoryTiming(bus,reports,{hold:5}).maxMHz,null)
  }
  if(protocol==='spiflash'){
    assert.ok(Math.abs(result.minimumNs-15.4)<1e-6)
    assert.ok(memoryTiming(bus,reports,{clock:36}).modes.some(m=>m.mhz===36))
  }
})
test('wrong package, unresolved timing grade and invalid assumptions',()=>{
  assert.equal(fixture('AT27C256R-70JU',32),undefined)
  assert.equal(fixture('IS42S16400J-7BLI',54),undefined)
  const bus=fixture('IS62WV51216EBLL-45TLI',44)
  assert.throws(()=>memoryTiming(bus,[],{setup:-1}))
  assert.equal(memoryTiming({...bus,model:'IS62WV51216EBLL'},[]).modes.length,0)
})
test('same ground required in both reference layers, short distance alone does not suffice',()=>{
  const plane=net=>[{net,paths:[{bounds:[-100,-100,100,100],xy:[[-100,-100],[100,-100],[100,100],[-100,100]]}]}]
  const layers=new Map([[15,plane('GND')],[17,plane('VDD')]])
  const check=()=>inspectStitch([0,0],[15,17],[[0.5,0]],layers)
  assert.equal(check().distance,null)
  layers.set(17,plane('GND'))
  assert.equal(check().distance,0.5)
})
test('minimum sufficient clearance beats blindly taking the maximum',()=>{
  const result=clearanceSweep(0.1,0.2,gap=>10*Math.exp(-5*gap),5)
  assert.ok(result.reached && result.after<result.before && result.spacingMm<result.history.at(-1).gap)
})

import { boardBaseline, compareBoards } from '../src/board-report.mjs'
test('comparison distinguishes changed, missing and unrelated board results',()=>{
  const report={board:{id:'xyz'},nets:[{net:'SCK',lengthMm:12.5},{net:'IO0'}],channels:[]}
  const before=boardBaseline(report)
  report.nets.pop()
  report.nets[0].lengthMm=9
  const after=boardBaseline(report)
  const diff=compareBoards(before,after)
  assert.match(diff.changes[0],/12.5 → 9/)
  assert.equal(diff.absent,1)
  assert.equal(compareBoards(before,{...after,board:{id:'zzz'}}),null)
})

test('contradictory physical footprint is excluded even with a matching ordering code',()=>{
  const pins=Array.from({length:28},(_,i)=>({number:String(i+1),net:'N'+i}))
  const components=[{ref:'U1',model:'STM32H743',pins},{ref:'U2',model:'AT27C256R-45PU',footprint:'PLCC32',pins}]
  assert.deepEqual(memorySignalBuses(components,new Set(pins.map(p=>p.net))),[])
})
