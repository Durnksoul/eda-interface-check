import { startAgentBridge } from './codex-start.mjs'
import { boardReportPanelId } from './board-locate.mjs'

export function activate() { void startAgentBridge(eda) }

async function openPanel(page, id, title) {
  if (id !== 'simulation-model-library' && id !== 'power-analysis') void startAgentBridge(eda)
  try {
    if ((id === boardReportPanelId || id === 'power-analysis') && await eda.sys_IFrame.isIFrameAlreadyExist?.(id) &&
        await eda.sys_IFrame.showIFrame(id)) return
    const shown = await eda.sys_IFrame.openIFrame(page, 1100, 720, id, {
      title,
      maximizeButton: true,
      minimizeButton: true,
      minimizeStyle: 'collapsed',
      grayscaleMask: true,
    })
    if (shown === false && !(await eda.sys_IFrame.showIFrame(id))) throw new Error('无法打开扩展窗口。')
  } catch (error) {
    eda.sys_Dialog.showInformationMessage(String(error?.message || error), title, '关闭')
  }
}

export function openBoardReport() {
  return openPanel('/iframe/board-report.html', boardReportPanelId, 'SI 信号完整性')
}

export function openModelSettings() {
  return openPanel('/iframe/ai-models.html', 'ai-model-settings', 'AI 模型设置')
}

export function openPower() {
  return openPanel('/iframe/power.html', 'power-analysis', 'PI 电源完整性')
}

export function openModelLibrary() {
  return openPanel('/iframe/model-library.html', 'simulation-model-library', '仿真模型库')
}
