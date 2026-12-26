import { execFile } from 'node:child_process'
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { mpnPattern, officialPdf, officialParts } from '../src/part-model-schema.mjs'

import { extractLoad } from './pi-pdf.mjs'
const command = promisify(execFile)
const pdfLimit = 6 * 1024 * 1024
const detail = (status, message) => Object.assign(new Error(message), { status })
const targets = {
  kemet: slug => 'https://search.kemet.com/download/specsheet/' + slug.toUpperCase(),
  ti: slug => 'https://www.ti.com/lit/ds/symlink/' + slug + '.pdf',
  nexperia: slug => 'https://assets.nexperia.com/documents/data-sheet/' + slug.toUpperCase() + '.pdf',
  st: slug => 'https://www.st.com/resource/en/datasheet/' + slug + '.pdf',
  onsemi: slug => 'https://www.onsemi.com/pdf/datasheet/' + slug + '-d.pdf',
}

async function downloadPdf(maker, url, request) {
  let target = url
  const signal = AbortSignal.timeout(12000)
  for (let hop = 0; hop < 3; hop++) {
    const response = await request(target, { signal, redirect: 'manual', headers: { Accept: 'application/pdf' } })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      await response.body?.cancel()
      target = location && officialPdf(maker, new URL(location, target).href)
      if (!target) throw detail(422, '原厂链接跳转到了不支持的位置。')
      continue
    }
    if (!response.ok || !/^application\/pdf\b/i.test(response.headers.get('content-type') ?? '') ||
        !response.body) {
      await response.body?.cancel()
      return
    }
    if (Number(response.headers.get('content-length')) > pdfLimit) {
      await response.body.cancel()
      throw detail(413, '原厂 PDF 超出 6 MB 初筛限制。')
    }
    const chunks = []
    let length = 0
    for await (const chunk of response.body) {
      length += chunk.byteLength
      if (length > pdfLimit) throw detail(413, '原厂 PDF 超出 6 MB 初筛限制。')
      chunks.push(chunk)
    }
    const bytes = Buffer.concat(chunks, length)
    if (bytes.subarray(0, 5).toString('ascii') !== '%PDF-') return
    return { url: target, bytes }
  }
  throw detail(422, '原厂 PDF 跳转次数超出限制。')
}

async function extractPdfText(bytes) {
  const cwd = await mkdtemp(join(tmpdir(), 'pcb-model-'))
  const path = join(cwd, 'datasheet.pdf')
  try {
    await writeFile(path, bytes)
    const bin = process.env.PCB_PDFTOTEXT_BIN || 'pdftotext'
    const { stdout } = await command(bin, ['-layout', '-enc', 'UTF-8', '-f', '1', '-l', '60', path, '-'],
      { cwd, windowsHide: true, timeout: 12000, maxBuffer: 2_000_000 })
    return stdout
  } catch (error) {
    if (error.code === 'ENOENT') throw detail(503, '缺少 PDF 文本提取工具。请安装 Poppler 并将 pdftotext 加入 PATH。')
    throw detail(422, '原厂 PDF 无法提取表格文字。')
  } finally {
    await unlink(path).catch(() => {})
    await rmdir(cwd).catch(() => {})
  }
}

function evidenceRows(text, partNumber) {
  const mpn = partNumber.toUpperCase()
  const family = mpn.replace(/,[0-9]+$/, '')
  const results = []
  text.split('\f').slice(0, 60).forEach((page, i) => {
    const lines = page.split(/\r?\n/).map(line => line.trim()).filter(line => line && line.length <= 350)
    const focused = new Set()
    for (const [line, value] of lines.entries()) {
      const pinTable = /\b(?:pinning information|pin functions|pin description|pin configuration)\b/i.test(value)
      if (value.toUpperCase().includes(family) ||
          pinTable || /\b(?:pF|case code|capacitance|nominal resistance|nominal inductance|MIN\s+TYP\s+MAX)\b/i.test(value)) {
        const end = Math.min(lines.length - 1, line + (pinTable ? 8 : 2))
        for (let neighbor = Math.max(0, line - 2); neighbor <= end; neighbor++) focused.add(neighbor)
      }
    }
    for (const line of focused) {
      const value = lines[line]
      const priority = value.toUpperCase().includes(mpn) || /^(?:case code|capacitance|nominal (?:resistance|inductance))/i.test(value) ? 0 :
        /\bpF\b/i.test(value) ? 1 :
        /\b(?:GND|IO|I\/O|ground|anode|cathode|TYP|capacitance|bidirectional|ESD)\b/i.test(value) ? 1 : 2
      results.push({ page: i + 1, line: line + 1, text: value, priority })
    }
  })
  return results.sort((a, b) => a.priority - b.priority).slice(0, 100)
    .sort((a, b) => a.page - b.page || a.line - b.line).map(({ priority, ...row }) => row)
}

export async function fetchPartEvidence(input, request = fetch, extract = extractPdfText) {
  const { maker, mpn, url } = input ?? {}
  if (!Object.hasOwn(officialParts, maker) || typeof mpn !== 'string' || !mpnPattern.test(mpn)) {
    throw detail(400, '缺受支持的原厂和完整料号。')
  }
  if (url && !officialPdf(maker, url)) throw detail(400, '请输入该厂商受支持的官方 PDF 链接。')
  const slug = (maker === 'ti' ? mpn.replace(/\.b$/i, '') : mpn).toLowerCase().replace(/,[0-9]+$/, '')
  const load=input.purpose==='pi-load'
  const guessed = [slug]
  if (load && maker==='ti') {
    const family=slug.match(/^([a-z]+[0-9]{2,6})(?:[a-z][a-z0-9]*)?$/)?.[1]
    if (family && family!==slug) guessed.unshift(family)
  }
  if (!(load && guessed.length>1) && maker === 'ti' && /^[a-z0-9]{8,}[a-z]{4}$/.test(slug)) guessed.unshift(slug.slice(0, -4))
  if (!url && !Object.hasOwn(targets, maker)) throw detail(400, '此厂商需要填写原厂 PDF 地址。')
  const urls = url ? [officialPdf(maker, url)] : guessed.map(targets[maker]).filter(candidate => officialPdf(maker, candidate))
  let mismatch
  for (const candidate of new Set(urls)) {
    let pdf
    try { pdf = await downloadPdf(maker, candidate, request) }
    catch (error) {
      if (error.status) throw error
      throw detail(502, '原厂 PDF 请求失败。')
    }
    if (!pdf) continue
    if (load) {
      const text=await extract(pdf.bytes)
      try {
        return {maker,mpn:mpn.toUpperCase(),url:pdf.url,...extractLoad(text,mpn)}
      } catch (error) {
        mismatch=error
        if(text.toUpperCase().includes(mpn.toUpperCase())) throw error
        continue
      }
    }
    const rows = evidenceRows(await extract(pdf.bytes), mpn)
    if (!rows.length) throw detail(422, '原厂 PDF 缺可读取的料号或参数表。')
    return { url: pdf.url, rows }
  }
  if (mismatch) throw mismatch
  throw detail(404, '未找到原厂 PDF，请粘贴官方数据手册链接。')
}
