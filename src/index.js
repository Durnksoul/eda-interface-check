export function activate() {}

async function openPanel(page, id, title) {
  try {
    const shown = await eda.sys_IFrame.openIFrame(page, 960, 620, id, {
      title,
      maximizeButton: true,
      grayscaleMask: true,
    })
    if (shown === false && !(await eda.sys_IFrame.showIFrame(id))) throw new Error('无法打开扩展窗口。')
  } catch (error) {
    eda.sys_Dialog.showInformationMessage(String(error?.message || error), title, '关闭')
  }
}

export function openBoardReport() {
  return openPanel('/iframe/board-report.html', 'whole-board-report', '整板仿真报告')
}

export function openSignals() {
  return openPanel('/iframe/screening.html', 'signal-screening', '高速信号初筛')
}

export function openModelSettings() {
  return openPanel('/iframe/ai-models.html', 'ai-model-settings', 'AI 模型与 API')
}

export function openModelLibrary() {
  return openPanel('/iframe/model-library.html', 'simulation-model-library', '仿真模型库')
}
