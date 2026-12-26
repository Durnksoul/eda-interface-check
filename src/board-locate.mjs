import { currentBoard } from './pcb-board.mjs'
import { MIL } from './signal-route.mjs'

export const boardReportPanelId = 'whole-board-report'

export async function focusBoardFinding(api, where, board, panelId = boardReportPanelId) {
  if (where?.pointMm?.length !== 2 || !where.pointMm.every(Number.isFinite)) {
    throw new Error('该发现没有可定位的 PCB 位置。')
  }

  const expected = { uuid: board.id, parentProjectUuid: board.projectId }
  await currentBoard(api, expected)
  const editor = api.dmt_EditorControl
  if (!editor?.zoomToRegion && !editor?.zoomTo) throw new Error('当前嘉立创 EDA 版本不支持按位置缩放。')

  const tabId = await editor.openDocument?.(board.id)
  await currentBoard(api, expected)

  const ids = where.primitiveIds ?? []
  if (ids.length) {
    try { await api.pcb_SelectControl?.doSelectPrimitives(ids) }
    catch { /* The local position is still available if primitive selection is unavailable. */ }
  }

  const [x, y] = where.pointMm.map(value => value / MIL)
  const radius = 2 / MIL
  let zoomed
  try { zoomed = await editor.zoomToRegion?.(x - radius, x + radius, y - radius, y + radius, tabId) }
  catch { /* Try the coordinate zoom on clients lacking region zoom. */ }
  if (!zoomed) zoomed = await editor.zoomTo?.(x, y, 200, tabId)
  if (!zoomed) throw new Error('嘉立创 EDA 未能缩放到该问题位置。')

  try { return (await api.sys_IFrame?.hideIFrame(panelId)) === true }
  catch { return false }
}

