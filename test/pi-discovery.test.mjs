import test from 'node:test'
import assert from 'node:assert/strict'
import {extractLoad} from '../cli/pi-pdf.mjs'
import {fetchPartEvidence} from '../cli/part-model-source.mjs'
import {applyDiscovered,discoverPower} from '../src/pi-discovery.mjs'
import {cachedLoadChoice,loadOptions} from '../src/pi-loads.mjs'
import {readPowerLibrary} from '../src/part-model-store.mjs'

const pdf='ABC123AIDRVR Active Production WSON (DRV) | 6\fNAME WSON DSBGA\nGND 2 B2 Ground\nV+ 5 B1 Supply voltage\fMIN TYP MAX\nOperating supply range 1.8 5.5 V\nIQ Quiescent current 16 22 μA\nQuiescent current, power-down mode 0.1 1 μA'
const mpn='ABC123AIDRVR'
const query={purpose:'pi-load',maker:'ti',mpn}
const chip={ref:'U31',manufacturer:'TI',manufacturerPart:mpn,pinCount:6,footprint:'WSON-6_L2',pins:[{number:5,net:'3V3'},{number:2,net:'GND'}]}
const parts=[chip,{...chip,ref:'U32'},{ref:'J1',pins:[{number:1,net:'3V3'},{number:2,net:'GND'}]}]
const fixture=()=> {
  const memory=new Map()
  const api={sys_Storage:{getExtensionUserConfig:k=>memory.get(k),setExtensionUserConfig:(k,v)=>{memory.set(k,JSON.parse(JSON.stringify(v)));return true}},
    calls:0,sys_ClientUrl:{request:async()=>{
      api.calls++
      return {ok:true,json:async()=>({...query,url:'https://www.ti.com/lit/ds/symlink/abc123.pdf',...extractLoad(pdf,mpn)})}
    }}}
  return api
}
test('PI PDF requires exact order code, table header, pin map, voltage and units',()=>{
  const m=extractLoad(pdf,mpn)
  assert.deepEqual([m.supply,m.ground,m.low,m.high,m.modes[0].mA,m.modes[0].maxMA],['5','2',1.8,5.5,.016,.022])
  for(const bad of ['MIN TYP MAX','V+ 5','μA','Operating supply range',mpn]) assert.throws(()=>extractLoad(pdf.replace(bad,'?'),mpn))
  assert.throws(()=>extractLoad(pdf,mpn.slice(0,-1)))
})
test('PI PDF discovery only uses manufacturer URLs and honors redirect restrictions',async()=>{
  const out=await fetchPartEvidence(query,async url=>{
    assert.equal(url,'https://www.ti.com/lit/ds/symlink/abc123.pdf')
    return new Response('%PDF-example',{headers:{'content-type':'application/pdf'}})
  },async()=>pdf)
  assert.equal(out.modes[0].mA,.016)
  await assert.rejects(fetchPartEvidence({...query,url:'https://example.org/doc.pdf'}),/官方/)
  await assert.rejects(fetchPartEvidence(query,async()=>new Response(null,{status:302,headers:{location:'http://localhost/file'}})),/跳转/)
})
test('PI fetches once per MPN, restores without network, preserves manual scenarios',async()=>{
  const api=fixture()
  const cold=await discoverPower(api,parts,true)
  assert.deepEqual(cold.stats,{downloads:1,reused:0,saved:1})
  assert.equal(api.calls,1)
  const warm=await discoverPower({sys_Storage:api.sys_Storage},parts,false)
  assert.equal(warm.matches.length,2)
  const run={sources:[],notes:[],scenarios:[]}
  applyDiscovered(run,warm,parts,[])
  assert.equal(run.groups[0].mA,.032)
  assert.equal(run.scenarios.length,2)
  const manual={sources:[],notes:[],scenarios:[]}
  applyDiscovered(manual,warm,parts,[{rail:{net:'3V3'}}])
  assert.equal(manual.scenarios.length,0)
  assert.equal((await readPowerLibrary(api)).length,1)
})
test('PI filters mismatched footprints, unsupported voltages and reversed power pins',async()=>{
  const api=fixture()
  for(const p of [{...chip,footprint:'SOT23'},{...chip,pins:[{number:5,net:'12V'},{number:2,net:'GND'}]},
    {...chip,pins:[{number:5,net:'GND'},{number:2,net:'3V3'}]}]) {
    assert.equal((await discoverPower(api,[p],true)).matches.length,0)
  }
  assert.equal((await readPowerLibrary(api)).length,0)
})
test('PI skips model requests for fixed inputs and caches validated AI choices',async()=>{
  const api=fixture(),config={provider:'codex',model:'auto'}
  await cachedLoadChoice(api,config,loadOptions([{manufacturerPart:'ESP32-D0WD-V3'}]))
  assert.equal(api.calls,0)
  api.sys_ClientUrl.request=async()=>{api.calls++;return {ok:true,json:async()=>({text:'{"cpu":87,"adc":1.9}'})}}
  const opts=loadOptions([{manufacturerPart:'STM32F407ZGT6'}])
  for(let i=0;i<2;i++)assert.equal((await cachedLoadChoice(api,config,opts)).choices.cpu,87)
  assert.equal(api.calls,1)
})
