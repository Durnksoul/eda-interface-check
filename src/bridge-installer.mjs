export async function exportBridgeInstaller(api) {
  if (api.sys_Environment?.isClient?.() === false) throw new Error('请在 Windows 版嘉立创 EDA 专业版中导出助手。')
  const file = await api.sys_FileSystem.getExtensionFile('bridge/PCB-Agent-Setup.exe')
  if (!file?.size) throw new Error('未读到内置助手，请检查扩展安装包和外部交互权限。')
  const version = typeof __EXTENSION_VERSION__ === 'string' ? __EXTENSION_VERSION__ : 'dev'
  const name = 'PCB-Agent-Setup-v' + version + '.exe'
  const saved = await api.sys_FileSystem.saveFile(file, name)
  return saved === false ? '已取消保存。' : '请运行刚保存的 ' + name + '，确认安装后点击「重新检测」。'
}
