import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createCodexBridge, codexRuntime } from '../cli/codex-bridge.mjs'
import { identificationInput, loadSignalInventory, readIdentifiedSignals } from '../src/signal-identification.mjs'

const model = process.argv[2] ?? 'gpt-5.6-terra'
if (!/^[a-z\d][a-z\d._-]{0,80}$/i.test(model) || model === 'auto') throw new Error('Provide an explicit Codex model ID.')
const binary = process.env.PCB_CODEX_BIN || (process.platform === 'win32' ? 'codex.exe' : 'codex')
const pair = ['BOARD_20', 'BOARD_21']
const board = { uuid: 'contest-codex-fixture', parentProjectUuid: 'example' }
const components = {
  U1: { props: { Designator: 'U1', DeviceName: 'MIPI CSI-2 camera receiver' }, pinInfoMap: {
    p: { number: '3', name: 'CSI_D0_P', net: pair[0] },
    n: { number: '4', name: 'CSI_D0_N', net: pair[1] },
  } },
  J1: { props: { Designator: 'J1', DeviceName: 'MIPI CSI-2 camera connector' }, pinInfoMap: {
    p: { number: '1', name: 'CSI_D0_P', net: pair[0] },
    n: { number: '2', name: 'CSI_D0_N', net: pair[1] },
  } },
}
const inventory = await loadSignalInventory({
  dmt_Pcb: { getCurrentPcbInfo: async () => board },
  pcb_Net: { getAllNetsName: async () => pair, getNetlist: async () => JSON.stringify({ components }) },
  pcb_SelectControl: { getAllSelectedPrimitives: async () => [] },
  pcb_PrimitiveLine: { getAll: async () => pair.map(net => ({ getState_Net: () => net })) },
  pcb_PrimitiveArc: { getAll: async () => [] },
})
const { names, hints, input } = identificationInput(inventory)
assert.equal(hints.length, 0)
const runtime = codexRuntime(binary)
const server = createCodexBridge(runtime)
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const { port } = server.address()
  const response = await fetch(`http://127.0.0.1:${port}/v1/pcb`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PCB-Codex': '1' },
    body: JSON.stringify({ task: 'identify', input, model }),
  })
  const reply = await response.json()
  if (!response.ok) throw new Error(reply.error ?? 'Codex bridge failed.')
  const { candidates, skipped } = readIdentifiedSignals(inventory, names, hints, reply.text)
  const recognized = candidates.map(({ protocol, nets, role }) => ({ protocol, nets, role }))
  assert.deepEqual(recognized, [{ protocol: 'dphy', nets: pair, role: 'data' }])
  assert.equal(skipped, 0)
  const cli = execFileSync(binary, ['--version'], { encoding: 'utf8' }).trim()
  console.log(JSON.stringify({ provider: 'OpenAI', model: reply.model, cli, recognized, skipped }, null, 2))
} finally {
  await new Promise(resolve => server.close(resolve))
}
