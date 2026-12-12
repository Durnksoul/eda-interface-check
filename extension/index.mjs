export function activate() {}

export async function openChecker() {
  const id = '62d414dbb8a746708c2d16c54787ff61-panel'
  const title = '嘉立创接口接线验收'
  try {
    const opened = await eda.sys_IFrame.openIFrame('/iframe/panel.html', 900, 620, id, {
      title, maximizeButton: true, grayscaleMask: true,
    })
    if (opened === false && !(await eda.sys_IFrame.showIFrame(id))) {
      throw new Error('无法打开接线验收窗口。')
    }
  } catch (error) {
    eda.sys_Dialog.showInformationMessage(String(error?.message || error), title, '关闭')
  }
}
