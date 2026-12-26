import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { acceptLocalBrowser, codexPorts } from './codex-loopback.mjs'

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

export function createLauncher({ startWorker, checkWorker, pauseBetween = pause }) {
  let starting
  async function start() {
    const state = await checkWorker()
    if (state === 'ready') return
    if (state === 'occupied') throw new Error('33784 已有其他服务或旧版桥接。升级后请重新登录 Windows。')
    const child = startWorker()
    let failed = false
    child.once('error', () => { failed = true })
    child.unref()
    for (let i = 0; i < 30 && !failed; i++) {
      if (await checkWorker() === 'ready') return
      await pauseBetween(150)
    }
    throw new Error('Agent 桥接启动未就绪。')
  }

  const server = createServer(async (request, response) => {
    function send(status, value) {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      response.end(JSON.stringify(value))
    }
    if (!acceptLocalBrowser(request, response, server.address().port)) return
    if (request.method !== 'POST' || request.url !== '/v1/start') return send(404, { error: '找不到启动服务接口。' })
    if (request.headers['transfer-encoding'] || Number(request.headers['content-length'] ?? 0) > 0) {
      return send(400, { error: '启动接口不接受请求数据。' })
    }
    try {
      starting ??= start().finally(() => { starting = undefined })
      await starting
      send(200, { ready: true })
    } catch (error) {
      send(503, { error: error.message })
    }
  })
  return server
}

async function checkWorker() {
  const headers = { 'X-PCB-Codex': '1' }
  const base = 'http://127.0.0.1:' + codexPorts.bridge + '/v1'
  let response
  try {
    response = await fetch(base + '/health', { headers, signal: AbortSignal.timeout(550) })
  } catch {
    return 'absent'
  }
  if (response.ok && (await response.json().catch(() => null))?.service === 'pcb-signal-agent') return 'ready'
  return 'occupied'
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const worker = fileURLToPath(new URL('./codex-bridge.mjs', import.meta.url))
  const server = createLauncher({ checkWorker, startWorker: () =>
    spawn(process.execPath, [worker], { windowsHide: true, stdio: 'ignore', detached: true }),
  })
  server.on('error', error => {
    console.error('Agent 启动助手无法监听本机端口（' + error.code + '）。')
    process.exitCode = 1
  })
  server.listen(codexPorts.launcher, '127.0.0.1')
}
