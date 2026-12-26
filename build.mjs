import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import JSZip from 'jszip'

const projectDirectory = new URL('.', import.meta.url)
const manifest = JSON.parse(await readFile(new URL('extension.json', projectDirectory), 'utf8'))
const validCategories = ['Schematic', 'Symbol', 'PCB', 'Footprint', 'Panel', 'Library', 'Project', 'Other']
const categories = [manifest.categories].flat()
if (!categories.length || categories.some(category => !validCategories.includes(category))) {
  throw new Error('extension.json 的 categories 必须使用嘉立创 EDA 官方分类。')
}
if (!Array.isArray(manifest.keywords) || manifest.keywords.some(keyword => typeof keyword !== 'string' || !keyword.trim())) {
  throw new Error('extension.json 必须包含字符串数组 keywords，否则嘉立创 EDA 扩展管理器可能打不开。')
}
if (typeof manifest.uuid !== 'string' || !/^[a-z0-9]{32}$/.test(manifest.uuid) ||
    manifest.uuid === '00000000000000000000000000000000' || manifest.uuid.startsWith('builtin')) {
  throw new Error('extension.json 的 uuid 必须是 32 位小写字母或数字，且不能使用保留值。')
}

async function bundleProject(entry, globalName, footer, platform = 'browser') {
  const result = await build({
    absWorkingDir: fileURLToPath(projectDirectory),
    stdin: { contents: await readFile(new URL(entry, projectDirectory), 'utf8'), sourcefile: entry },
    bundle: true,
    write: false,
    platform,
    format: platform === 'node' ? 'esm' : 'iife',
    target: platform === 'node' ? 'node20' : undefined,
    globalName,
    footer,
    define: { __EXTENSION_VERSION__: JSON.stringify(manifest.version) },
    plugins: [{
      name: 'project-source',
      setup(builder) {
        builder.onResolve({ filter: /^\.\.?\// }, args => {
          if (args.namespace === 'file' && args.importer && args.importer !== entry) return
          return { path: posix.join(posix.dirname(args.importer || entry), args.path), namespace: 'project-source' }
        })
        builder.onLoad({ filter: /.*/, namespace: 'project-source' }, async args => ({
          contents: await readFile(new URL(args.path, projectDirectory), 'utf8'),
          resolveDir: fileURLToPath(projectDirectory),
        }))
      },
    }],
  })
  return result.outputFiles[0].contents
}

async function buildExtension() {
  const zip = new JSZip()
  const installer = await buildInstaller()
  zip.file('bridge/PCB-Agent-Setup.exe', installer, { compression: 'STORE' })
  const packageFiles = [
    'extension.json', 'iframe/style.css', 'iframe/hdmi.html', 'iframe/signals.html', 'iframe/ai-models.html', 'iframe/model-library.html',
    'scripts/BridgeSetup.cs', 'scripts/node-v24.14.1-LICENSE.txt', 'src/bridge-installer.mjs', 'src/model-options.mjs', 'test/model-options.test.mjs',
    'README.md', 'CHANGELOG.md', 'AGENTS.md', 'GUIDE.md', 'PROJECT-STATUS.md', 'ARCHITECTURE.md', 'SIMULATION-VALIDATION.md', 'ROADMAP.md',
    'iframe/power.html', 'iframe/power.css', 'src/pi.mjs', 'src/pi-loads.mjs', 'src/pi-discovery.mjs', 'cli/pi-pdf.mjs', 'test/pi-discovery.test.mjs', 'src/pi-app.mjs', 'test/pi.test.mjs',
    'src/workbench.mjs', 'src/interface-root.mjs', 'iframe/workbench.css', 'iframe/board-report.css', 'iframe/ai-models.css', 'src/board-report-app.mjs', 'src/board-report.mjs',
    'src/board-prototype-advice.mjs', 'src/board-routing.mjs', 'src/board-locate.mjs', 'src/stackup-channel.mjs', 'test/board-report.test.mjs',
    'src/index.js', 'src/pcb-board.mjs', 'src/microstrip.mjs',
    'src/hdmi-layout.mjs', 'src/hdmi-channel.mjs', 'src/hdmi-app.mjs', 'src/hdmi-mode.mjs', 'src/hdmi-endpoints.mjs',
    'src/result-status.mjs', 'src/memory-timing.mjs', 'test/memory-timing.test.mjs', 'src/channel-run.mjs', 'src/signal-layout.mjs', 'src/signal-channel.mjs', 'src/signal-app.mjs', 'src/signal-modes.mjs', 'src/signal-nets.mjs',
    'src/microsd-profile.mjs', 'src/microsd-bus.mjs', 'src/microsd-app.mjs', 'test/hdmi-frl-microsd.test.mjs',
    'src/signal-route.mjs', 'src/signal-components.mjs', 'src/channel-discontinuities.mjs', 'src/usb2-network.mjs',
    'src/usb-return-path.mjs', 'src/usb-return-mesh.mjs', 'src/usb-return-solve.mjs',
    'src/signal-identification.mjs', 'src/signal-endpoint-profiles.mjs', 'src/basic-screening.mjs',
    'src/ai-models.mjs', 'src/ai-models-app.mjs', 'src/codex-start.mjs', 'src/part-model-app.mjs', 'src/part-model-library.mjs',
    'src/model-file.mjs', 'src/channel-models.mjs', 'src/channel-model-app.mjs', 'src/model-profiles.mjs', 'src/part-model-schema.mjs', 'src/part-model-catalog.mjs', 'src/part-model-store.mjs', 'src/part-model-evidence.mjs', 'src/part-model-panel.mjs',
    'cli/eda-tools.mjs', 'cli/codex-bridge.mjs', 'cli/codex-launcher.mjs', 'cli/codex-loopback.mjs', 'cli/agent-runtime.mjs', 'cli/codex-recognition.mjs', 'cli/part-model-lookup.mjs', 'cli/part-model-source.mjs',
    'test/signal-identification.test.mjs', 'test/channel-model.test.mjs', 'test/codex-bridge.test.mjs', 'test/agent-runtime.test.mjs', 'test/codex-launcher.test.mjs', 'test/signal-fallback.test.mjs',
    'test/part-model-library.test.mjs', 'test/usb-return-mesh.test.mjs',
    'test/model-coverage.test.mjs', 'test/channel-models.test.mjs', 'test/part-model-workflow.test.mjs', 'package.json', 'package-lock.json', 'build.mjs', 'scripts/build-model-site.mjs',
    'ACCEPTANCE.md', 'DEVELOPMENT.md', 'MODEL-VERIFICATION.md', 'MODEL-CATALOG.md', 'examples/verify-codex.mjs',
    'scripts/setup-codex-bridge.cmd', 'scripts/setup-codex-bridge.ps1',
  ]
  for (const path of packageFiles) {
    zip.file(path, await readFile(new URL(path, projectDirectory)))
  }
  const [page, hdmiFragment] = await Promise.all(['iframe/signals.html', 'iframe/hdmi.html'].map(path =>
    readFile(new URL(path, projectDirectory), 'utf8')))
  const marker = '<!-- HDMI_CONTROLS -->'
  if (!page.includes(marker)) throw new Error('高速信号面板缺少 HDMI 控件位置。')
  const interfacePage=page.replace(marker, () => hdmiFragment.trim())
  const fragment=interfacePage.match(/<body[^>]*>([\s\S]+)<\/body>/)?.[1]
  const skin=await readFile(new URL('iframe/style.css',projectDirectory),'utf8')
  const board=await readFile(new URL('iframe/board-report.html',projectDirectory),'utf8')
  if (!fragment || !board.includes('<!-- SIGNAL_CONTENT -->')) throw Error('SI 接口模板缺失')
  const subpanel='<style>'+skin.replaceAll(':root',':host')+'</style><div class="impedance hdmi">'+fragment+'</div>'
  zip.file('iframe/board-report.html',board.replace('<!-- SIGNAL_CONTENT -->',()=>subpanel))

  for (const [entry, output, globalName] of [
    ['src/index.js', 'dist/index.js', 'edaEsbuildExportName'],
    ['src/pi-app.mjs', 'iframe/power.js', undefined],
    ['src/board-report-app.mjs', 'iframe/board-report.js', undefined],
    ['src/ai-models-app.mjs', 'iframe/ai-models.js', undefined],
    ['src/part-model-panel.mjs', 'iframe/model-library.js', undefined],
  ]) {
    zip.file(output, await bundleProject(entry, globalName))
  }

  // The editor can embed panel HTML without a document URL under /iframe/.
  for (const panel of zip.file(/^iframe\/.*\.html$/)) {
    const html = await panel.async('string')
    for (const [, path] of html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)) {
      if (!path.startsWith('/iframe/') || !zip.file(path.slice(1))) {
        throw new Error(panel.name + ' 引用了无效的扩展资源路径 ' + path)
      }
    }
  }

  const outputDirectory = new URL('插件输出目录/', projectDirectory)
  await mkdir(outputDirectory, { recursive: true })
  const versionLabel = manifest.version.replace(/^(\d+\.\d+)\.0$/, '$1')
  const path = new URL(manifest.name + '_v' + versionLabel + '.eext', outputDirectory)
  await writeFile(path, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
  console.log(fileURLToPath(path))
}

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'

async function buildInstaller() {
  const name = 'PCB-Agent-Setup-v' + manifest.version + '.exe'
  const dir = fileURLToPath(new URL('dist/', projectDirectory))
  await mkdir(dir, { recursive: true })
  const runtime = await readFile(process.env.PCB_NODE_X64 || process.execPath)
  const expected = '58e74bf02fc5bbacc41dcb8bef089961cd5bddd37830b87784e4fc624d145d1f'
  if (createHash('sha256').update(runtime).digest('hex') !== expected)
    throw new Error('Set PCB_NODE_X64 to the official Node.js 24.14.1 win-x64/node.exe.')
  const resources = []
  for (const path of ['codex-launcher.mjs', 'codex-bridge.mjs']) {
    await writeFile(join(dir, path), await bundleProject('cli/' + path, undefined, undefined, 'node'))
    resources.push('/resource:' + path + ',' + path)
  }
  await writeFile(join(dir, 'node.exe.gz'), gzipSync(runtime))
  const source = await readFile(join(dir, '../scripts/BridgeSetup.cs'), 'utf8')
  if (!source.includes('AssemblyVersion("' + manifest.version + '.0")')) throw new Error('安装器版本和扩展版本不一致')
  const compiler = join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
  execFileSync(compiler, ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/out:' + name,
    '/resource:node.exe.gz,node.exe', ...resources,
    '/resource:' + join(dir, '../scripts/node-v24.14.1-LICENSE.txt') + ',LICENSE.txt', join(dir, '../scripts/BridgeSetup.cs')],
    { cwd: dir, windowsHide: true, stdio: 'inherit' })
  return readFile(join(dir, name))
}

if (!process.argv.includes('--cli-only')) {
  await buildExtension()

}

const cliBundle = await bundleProject('cli/eda-tools.mjs', 'pcbSignalCli', {
  js: 'return await pcbSignalCli.run(eda, __CLI__.args || { operation: "pairs" });',
})

const cliDirectory = new URL('dist/', projectDirectory)
await mkdir(cliDirectory, { recursive: true })
const cliPath = new URL('pcb-signal-cli.js', cliDirectory)
await writeFile(cliPath, cliBundle)
console.log(fileURLToPath(cliPath))
