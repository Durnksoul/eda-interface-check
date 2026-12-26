import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {workbench} from '../src/workbench.mjs'

const source = path => readFileSync(new URL('../'+path,import.meta.url),'utf8')
test('four direct menu entries connect to exported handlers and matching versions',()=>{
  const manifest=JSON.parse(source('extension.json'))
  const items=manifest.headerMenus.pcb[0].menuItems
  assert.deepEqual(items.map(i=>i.title),['SI 信号完整性','PI 电源完整性','AI 模型设置','仿真模型库'])
  for(const i of items) {
    assert.ok(!i.menuItems)
    assert.ok(source('src/index.js').includes('export function '+i.registerFn+'('))
  }
  assert.equal(manifest.version,JSON.parse(source('package.json')).version)
  assert.ok(source('scripts/BridgeSetup.cs').includes('AssemblyVersion("'+manifest.version+'.0")'))
})

for (const [file,views] of [['board-report','board interface risk report'],['power','board dc pdn risk report']]) {
  test(file+' starts on board and switches the expected shared panels',()=>{
    const page=source('iframe/'+file+'.html')
    const buttons=Array.from(page.matchAll(/data-tab="([^"]+)"/g),([,tab])=>({dataset:{tab},setAttribute(k,v){this[k]=v}}))
    const panels=Array.from(page.matchAll(/data-view="([^"]+)"/g),([,view])=>({dataset:{view}}))
    assert.equal(buttons.map(b=>b.dataset.tab).join(' '),views)
    const nav={dataset:{},querySelectorAll:()=>buttons}
    const back={dataset:{goto:'board'}}
    globalThis.document={querySelector:()=>nav,querySelectorAll:s=>s==='[data-view]'?panels:[back]}
    globalThis.window={scrollTo(){}}
    try {
      const visited=[]
      workbench(v=>visited.push(v))
      assert.deepEqual(visited,['board'])
      for(const b of buttons){
        b.onclick()
        assert.deepEqual(buttons.filter(t=>t['aria-pressed']==='true'),[b])
        assert.ok(panels.some(p=>!p.hidden))
        for(const p of panels) assert.equal(p.hidden,!p.dataset.view.split(' ').includes(b.dataset.tab))
      }
      back.onclick()
      assert.equal(visited.at(-1),'board')
    } finally {delete globalThis.document;delete globalThis.window}
  })
}
