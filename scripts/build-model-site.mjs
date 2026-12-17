import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { builtinPartModels, catalogRevision, reviewedPartModels, expandedCatalogRevision, expandedPartModels } from '../src/part-model-catalog.mjs'
import { legacyEsdCatalog } from '../src/signal-components.mjs'
import { catalogDocument, modelAssumptions, officialParts, parseModelCatalog } from '../src/part-model-schema.mjs'
import { categoryNames, profiles } from '../src/model-profiles.mjs'
import { communityRepo } from '../src/part-model-store.mjs'

const escape = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char])

export function renderModelSite() {
  const catalog = parseModelCatalog(catalogDocument(expandedPartModels, expandedCatalogRevision))
  const json = JSON.stringify(catalog, null, 2) + '\n'
  const legacyJson = JSON.stringify(parseModelCatalog(catalogDocument(reviewedPartModels, catalogRevision)), null, 2) + '\n'
  const isBuiltin = new Set(builtinPartModels.map(model => model.id))
  const rows = catalog.models.map(model => {
    const maker = officialParts[model.maker].label
    const title = [maker, model.mpn, ...model.aliases].join(' · ')
    const pkg = [model.package, ...model.footprints].join(' / ')
    const status = isBuiltin.has(model.id) ? '内置 · Built in' : '已审核 · Reviewed'
    const series = model.kind === 'series-nominal'
    const pins = series ? '无极性串联 / Nonpolar series' :
      'I/O ' + model.pins.signal + ' / GND ' + model.pins.ground + (model.pins.reversible ? ' · 可互换 / reversible' : '')
    const params = series ? model.nominal + ' ' + model.unit :
      model.capacitance.join(' / ') + ' pF · ' + model.inductance.join(' / ') + ' nH'
    const href = model.source.url + '#page=' + (series ? model.source.page : model.source.pages.capacitance)
    return '<tr><td><strong>' + escape(title) + '</strong><br>' + escape(status) + '</td><td>' + escape(pkg) + '<br>' +
      escape(pins) + '</td><td>' + escape(params) + '<br><small>' + escape(modelAssumptions(model)) + '</small></td><td><a href="' +
      escape(href) + '">原厂 PDF / Data sheet</a></td></tr>'
  }).join('\n')
  const legacy = legacyEsdCatalog.map(model => '<li><a href="' + escape(model.source) + '">' + escape(model.mpn) + '</a> · ' +
    escape(model.maker) + ' · ' + escape(model.parameters) + '</li>').join('\n')
  const references = profiles.map(item => {
    const name = item.source ? '<a href="' + escape(item.source) + '">' + escape(item.mpn) + '</a>' : escape(item.mpn)
    return '<tr><td>' + escape(categoryNames[item.category]) + '</td><td>' + name + '<br>' + escape(item.maker) +
      '</td><td>' + escape(item.status) + '</td><td>' + escape(item.scope) + '<br>' + escape(item.params) + '</td></tr>'
  }).join('')
  const html = [
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>PCB 信号仿真模型库 · PCB Signal Model Library</title>',
    '<style>body{margin:auto;max-width:1050px;padding:32px 20px;background:#f3f6fa;color:#18273a;font:16px/1.6 system-ui,sans-serif}h1{line-height:1.2}a{color:#1258be}.table{overflow:auto;border:1px solid #cbd8e7;border-radius:8px;background:#fff}table{width:100%;min-width:670px;border-collapse:collapse}td,th{padding:12px;text-align:left;vertical-align:top;border-bottom:1px solid #e1e8f0}th{background:#e6edf6}small{color:#46586d}.download{display:inline-block;padding:.45em .8em;background:#1258be;color:white;border-radius:5px;margin-right:8px}</style>',
    '<main><h1>PCB 信号仿真模型库<br><small>PCB Signal Model Library</small></h1>',
    '<p>' + catalog.models.length + ' 个经资料核对的可下载模型，含单路对地 ESD 与串联 R/C/L 标称值。<br>' +
      catalog.models.length + ' source-checked downloads for ESD shunts and nominal series R/C/L.</p>',
    '<p><a class="download" href="./catalog-v2.json" download>下载扩充目录 / Expanded JSON</a> <a href="./catalog-v2-' + escape(catalog.revision) +
      '.json">归档 / Revision ' + escape(catalog.revision) + '</a> · <a href="./catalog-v1.json">旧版目录 / Legacy JSON</a></p>',
    '<div class="table"><table><thead><tr><th>器件 / Part</th><th>封装与引脚 / Package and pins</th><th>典型与保守参数 / Typical and stress</th><th>来源 / Source</th></tr></thead><tbody>',
    rows, '</tbody></table></div>',
    '<h2>旧版内置模型 / Legacy built-in models</h2><p>旧版模型随扩展提供。<br>Legacy equivalents are built into the extension.</p><ul>',
    legacy, '</ul>',
    '<h2>扩展计算与判档依据 / Solver and screening references</h2>',
    '<p>内置计算依据与端点规格。此表中的条目随安装包提供。<br>Built-in screening references and endpoint specifications.</p>',
    '<div class="table"><table><thead><tr><th>分类 / Type</th><th>名称 / Name</th><th>用途 / Role</th><th>参数与限制 / Scope</th></tr></thead><tbody>',
    references, '</tbody></table></div>',
    '<p>在高速信号初筛中上传 IBIS 或 Touchstone 文件可绑定当前 PCB 端点。<br>Bind a local IBIS or Touchstone file to a PCB terminal in the screening panel.</p>',
    '<p>可从扩展预览模型数据并创建投稿草稿。公开投稿由维护者审核后收录。<br>Preview the model data in the extension. Maintainers review public submissions before inclusion.</p>',
    '<p><a href="https://github.com/' + communityRepo + '/issues/new?template=model-submission.yml">投稿表单 / Submission form</a> · <a href="https://github.com/' +
      communityRepo + '">项目源码 / Source</a></p></main></html>',
  ].join('\n')
  return { html, json, legacyJson, revision: catalog.revision }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = new URL('../docs/', import.meta.url)
  const { html, json, legacyJson, revision } = renderModelSite()
  await mkdir(output, { recursive: true })
  await Promise.all([
    writeFile(new URL('index.html', output), html),
    writeFile(new URL('catalog-v1.json', output), legacyJson),
    writeFile(new URL('catalog-v1-' + catalogRevision + '.json', output), legacyJson),
    writeFile(new URL('catalog-v2.json', output), json),
    writeFile(new URL('catalog-v2-' + revision + '.json', output), json),
    writeFile(new URL('.nojekyll', output), ''),
  ])
  console.log(fileURLToPath(new URL('index.html', output)))
}
