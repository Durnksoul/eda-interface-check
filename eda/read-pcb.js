// Executed inside the official JLCEDA CLI. This script uses read APIs only.
const board = await eda.dmt_Pcb.getCurrentPcbInfo()
if (!board?.uuid) throw new Error('Switch to the PCB editor before running the check.')
const raw = await eda.pcb_Net.getNetlist('JLCEDA')
const active = await eda.dmt_Pcb.getCurrentPcbInfo()
if (active?.uuid !== board.uuid || active?.parentProjectUuid !== board.parentProjectUuid) {
  throw new Error('The active PCB changed during export. Retry on the intended board.')
}
const netlist = JSON.parse(String(raw).replace(/^\uFEFF/, ''))
if (!(netlist.components || netlist.component)) throw new Error('No components were found in the PCB netlist.')
return { board: { name: board.name, uuid: board.uuid }, netlist }
