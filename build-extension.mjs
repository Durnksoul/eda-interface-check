import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import JSZip from 'jszip'

const root = new URL('./', import.meta.url)
const read = name => readFile(new URL(name, root), 'utf8')
const manifest = JSON.parse(await read('extension.json'))
const pkg = JSON.parse(await read('package.json'))
if (manifest.name !== pkg.name || manifest.version !== pkg.version || manifest.categories !== 'PCB' ||
    !/^[a-f0-9]{32}$/.test(manifest.uuid) || !Array.isArray(manifest.keywords) || !manifest.keywords.length ||
    manifest.keywords.some(keyword => typeof keyword !== 'string' || !keyword.trim())) {
  throw new Error('扩展清单的名称、版本、分类、UUID 或 keywords 无效。')
}

async function bundle(entry, globalName) {
  const output = await build({
    absWorkingDir: fileURLToPath(root),
    stdin: { contents: await read(entry), sourcefile: entry },
    bundle: true, write: false, platform: 'browser', format: 'iife', globalName,
    plugins: [{
      name: 'extension-source',
      setup(builder) {
        builder.onResolve({ filter: /^\.\.?\// }, args => ({
          path: posix.join(posix.dirname(args.importer || entry), args.path),
          namespace: 'extension-source',
        }))
        builder.onLoad({ filter: /.*/, namespace: 'extension-source' }, async args => ({
          contents: await read(args.path),
          loader: args.path.endsWith('.json') ? 'json' : 'js',
        }))
      },
    }],
  })
  return output.outputFiles[0].contents
}

const zip = new JSZip()
zip.file('extension.json', await read('extension.json'))
zip.file('README.md', await read('README.md'))
zip.file('CHANGELOG.md', await read('CHANGELOG.md'))
zip.file('iframe/panel.html', await read('extension/panel.html'))
zip.file('iframe/panel.css', await read('extension/panel.css'))
zip.file('dist/index.js', await bundle('extension/index.mjs', 'edaEsbuildExportName'))
zip.file('iframe/panel.js', await bundle('extension/panel.mjs'))

const directory = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('../插件输出目录/', root))
await mkdir(directory, { recursive: true })
const output = join(directory, manifest.name + '_v' + manifest.version + '.eext')
await writeFile(output, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
console.log(output)
