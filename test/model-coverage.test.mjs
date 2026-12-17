import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectModelFile } from '../src/model-file.mjs'
import { seriesValue } from '../src/signal-components.mjs'
import { verifySeries, validateEvidenceJob, seriesRequest } from '../src/part-model-evidence.mjs'
import { readSignalLayout } from '../src/signal-layout.mjs'
import { simulateSignal } from '../src/signal-channel.mjs'
import { resolveSignalMode } from '../src/signal-modes.mjs'
import { saveLocalModels } from '../src/part-model-store.mjs'

test('IBIS and Touchstone inspection keeps units and rejects malformed sweeps', () => {
  assert.match(inspectModelFile('a.ibs', '[Model] RX\nModel_type Input\nC_comp 2p 1p 3p'), /RX · Input · C_comp 典型值 2p/)
  for (const [format, values] of [['RI','0 0.1 0.5 0'],['DB','-20 0 -6.0206 0'],['MA','0.1 0 0.5 90']]) {
    const data = '# GHz S ' + format + ' R 50\n1 ' + values + ' 0 0 0 0'
    assert.match(inspectModelFile('a.s2p', data), /6.02 dB @ 1000 MHz\n最小输入回损 20.00 dB/)
    assert.throws(() => inspectModelFile('a.s2p', data + '\n0.5 0 0 0 0 0 0 0 0'))
  }
  assert.throws(() => inspectModelFile('a.s2p', '# GHz S DB R 50\n1 0 0 0 0'))
})

const part = { ref: 'L1', manufacturer: 'Vishay', manufacturerPart: 'TEST-100', footprint: 'L0402_0402',
  pins: [{ number: '1', net: 'P' }, { number: '2', net: 'P2' }] }
const evidence = { url: 'https://www.vishay.com/docs/12345/test.pdf',
  rows: [{ page: 2, line: 8, text: 'TEST-100  0402  100 nH' }] }
const answer = { order: [2, 8], package: '0402', value: '100 nH' }
test('passive values require exact evidence and correct polarity-independent topology', () => {
  assert.ok(validateEvidenceJob({ ...seriesRequest(part).query, rows: evidence.rows }))
  assert.equal(verifySeries(part, evidence, answer).nominal, 100)
  assert.throws(() => verifySeries(part, evidence, { ...answer, value: '10 nH' }))
  assert.throws(() => verifySeries({ ...part, ref: 'C1' }, evidence, answer))
  assert.throws(() => verifySeries({ ...part, manufacturerPart: 'TEST-10' }, evidence, answer))
  assert.equal(seriesValue({ ref: 'L9', value: '100Ω@100MHz' }), null)
  assert.equal(seriesValue({ ref: 'L9', value: '1.5 µH' }).value, 1.5e-6)
  for (const [ref, value, nominal] of [['R2','10 kΩ',10000],['C1','100 nF',100000]]) {
    const rows = [{ page: 2, line: 8, text: 'TEST-100  0402  ' + value }]
    assert.equal(verifySeries({ ...part, ref }, { ...evidence, rows }, { ...answer, value }).nominal, nominal)
  }
})

test('series model restores both sides of a channel and changes its calculated loss', async () => {
  const board = { uuid: 'fixture' }
  const candidate = { nets: ['P','N'], protocol: 'usb2', role: 'data' }
  const components = [part, { ...part, ref: 'L2', pins: [{ number:'1', net:'N' }, { number:'2', net:'N2' }] }]
  const settings = new Map()
  const api = {
    sys_Storage: { getExtensionUserConfig: async key => settings.get(key),
      setExtensionUserConfig: async (key, value) => { settings.set(key, value); return true } },
    dmt_Pcb: { getCurrentPcbInfo: async () => board },
    pcb_PrimitiveVia: { getAll: async () => [] },
    pcb_PrimitiveLine: { getAll: async net => [{
      getState_PrimitiveId: () => net, getState_Layer: () => 1, getState_LineWidth: () => 7,
      getState_StartX: () => net.endsWith('2') ? 120 : 0, getState_EndX: () => net.endsWith('2') ? 220 : 100,
      getState_StartY: () => net.startsWith('P') ? 0 : 16, getState_EndY: () => net.startsWith('P') ? 0 : 16,
    }] },
    pcb_Net: { getAllPrimitivesByNet: async net => {
      const pad = (parentId, num, x) => ({ parentId, num, layerId: 1, pcbItemPrimitiveType: 'Pad',
        center: { x, y: net.startsWith('P') ? 0 : 16 } })
      const ref = net.startsWith('P') ? 'L1' : 'L2'
      return net.endsWith('2') ? [pad(ref,'2',120),pad('J1',net,220)] : [pad('U1',net,0),pad(ref,'1',100)]
    } },
  }
  const geometry = { stackup: { unit:'mm', totalThickness:1.6, layers:[{kind:'copper',layerId:1,thickness:0.035},
    {kind:'dielectric',thickness:0.21,permittivity:4.4},{kind:'copper',layerId:15}] }, grounds:[],
    refs: { L1:'L1', L2:'L2', J1:'J1', U1:'U1' }, planes:[{ layer:15,net:'GND',fills:[{fill:true,
      path:{complexPolygon:[[-10,-10,40,-10,40,40,-10,40]]}}]}] }
  const read = () => readSignalLayout(api, {board,components,candidates:[candidate]},candidate,geometry)
  await assert.rejects(read, /标称值/)
  await saveLocalModels(api,[verifySeries(part,evidence,answer)],'datasheet')
  const layout = await read()
  assert.equal(layout.spans.length,2)
  const solve = route => simulateSignal(route,candidate,resolveSignalMode('usb2','high','data'),false)
  const loaded = solve(layout)
  assert.equal(loaded.series[0].model,part.manufacturerPart)
  const baseline = solve({ ...layout,joints:[{series:[{type:'L',value:0},{type:'L',value:0}]}] })
  assert.ok(loaded.lossDb > baseline.lossDb)
})
