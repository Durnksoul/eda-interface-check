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

async function bundleProject(entry, globalName, footer) {
  const result = await build({
    absWorkingDir: fileURLToPath(projectDirectory),
    stdin: { contents: await readFile(new URL(entry, projectDirectory), 'utf8'), sourcefile: entry },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    globalName,
    footer,
    define: { __EXTENSION_VERSION__: JSON.stringify(manifest.version) },
    plugins: [{
      name: 'project-source',
      setup(builder) {
        builder.onResolve({ filter: /^\.\.?\// }, args => ({
          path: posix.join(posix.dirname(args.importer || entry), args.path),
          namespace: 'project-source',
        }))
        builder.onLoad({ filter: /.*/, namespace: 'project-source' }, async args => ({
          contents: await readFile(new URL(args.path, projectDirectory), 'utf8'),
        }))
      },
    }],
  })
  return result.outputFiles[0].contents
}

async function buildExtension() {
  const zip = new JSZip()
  const packageFiles = [
    'extension.json', 'iframe/style.css', 'iframe/hdmi.html', 'iframe/signals.html', 'iframe/ai-models.html', 'iframe/model-library.html',
    'README.md', 'CHANGELOG.md', 'AGENTS.md',
    'iframe/board-report.html', 'iframe/board-report.css', 'src/board-report-app.mjs', 'src/board-report.mjs',
    'src/board-routing.mjs', 'src/stackup-channel.mjs', 'test/board-report.test.mjs',
    'src/index.js', 'src/pcb-board.mjs', 'src/microstrip.mjs',
    'src/hdmi-layout.mjs', 'src/hdmi-channel.mjs', 'src/hdmi-app.mjs', 'src/hdmi-mode.mjs', 'src/hdmi-endpoints.mjs',
    'src/signal-layout.mjs', 'src/signal-channel.mjs', 'src/signal-app.mjs', 'src/signal-modes.mjs', 'src/signal-nets.mjs',
    'src/signal-route.mjs', 'src/signal-components.mjs', 'src/channel-discontinuities.mjs', 'src/usb2-network.mjs',
    'src/usb-return-path.mjs', 'src/usb-return-mesh.mjs', 'src/usb-return-solve.mjs',
    'src/signal-identification.mjs',
    'src/ai-models.mjs', 'src/ai-models-app.mjs', 'src/part-model-app.mjs', 'src/part-model-library.mjs',
    'src/model-file.mjs', 'src/channel-models.mjs', 'src/channel-model-app.mjs', 'src/model-profiles.mjs', 'src/part-model-schema.mjs', 'src/part-model-catalog.mjs', 'src/part-model-store.mjs', 'src/part-model-evidence.mjs', 'src/part-model-panel.mjs',
    'cli/eda-tools.mjs', 'cli/codex-bridge.mjs', 'cli/codex-recognition.mjs', 'cli/part-model-lookup.mjs', 'cli/part-model-source.mjs',
    'test/signal-identification.test.mjs', 'test/channel-model.test.mjs', 'test/codex-bridge.test.mjs',
    'test/part-model-library.test.mjs', 'test/usb-return-mesh.test.mjs',
    'test/model-coverage.test.mjs', 'test/channel-models.test.mjs', 'test/part-model-workflow.test.mjs', 'package.json', 'package-lock.json', 'build.mjs', 'scripts/build-model-site.mjs',
    'ACCEPTANCE.md', 'DEVELOPMENT.md', 'MODEL-VERIFICATION.md', 'MODEL-CATALOG.md', 'examples/verify-codex.mjs',
  ]
  for (const path of packageFiles) {
    zip.file(path, await readFile(new URL(path, projectDirectory)))
  }
  const [page, hdmiFragment] = await Promise.all(['iframe/signals.html', 'iframe/hdmi.html'].map(path =>
    readFile(new URL(path, projectDirectory), 'utf8')))
  const marker = '<!-- HDMI_CONTROLS -->'
  if (!page.includes(marker)) throw new Error('高速信号面板缺少 HDMI 控件位置。')
  zip.file('iframe/screening.html', page.replace(marker, () => hdmiFragment.trim()))

  for (const [entry, output, globalName] of [
    ['src/index.js', 'dist/index.js', 'edaEsbuildExportName'],
    ['src/board-report-app.mjs', 'iframe/board-report.js', undefined],
    ['src/signal-app.mjs', 'iframe/signals.js', undefined],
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

if (!process.argv.includes('--cli-only')) await buildExtension()

const cliBundle = await bundleProject('cli/eda-tools.mjs', 'pcbSignalCli', {
  js: 'return await pcbSignalCli.run(eda, __CLI__.args || { operation: "pairs" });',
})

const cliDirectory = new URL('dist/', projectDirectory)
await mkdir(cliDirectory, { recursive: true })
const cliPath = new URL('pcb-signal-cli.js', cliDirectory)
await writeFile(cliPath, cliBundle)
console.log(fileURLToPath(cliPath))
