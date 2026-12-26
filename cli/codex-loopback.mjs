export const codexPorts = { bridge: 33784, launcher: 33785 }
const editorOrigins = new Set(['https://pro.lceda.cn', 'https://pro.easyeda.com'])

export function acceptLocalBrowser(request, response, port) {
  const { origin, host } = request.headers
  const authority = '127.0.0.1:' + port
  const known = origin === 'http://' + authority || editorOrigins.has(origin)
  const preflight = Boolean(origin) && request.method === 'OPTIONS'
  if (host !== authority || (origin && !known) || (!preflight && request.headers['x-pcb-codex'] !== '1')) {
    response.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    response.end(JSON.stringify({ error: '此端口仅接受本机 PCB 信号仿真扩展的请求。' }))
    return false
  }
  if (origin) {
    response.setHeader('Access-Control-Allow-Origin', origin)
    response.setHeader('Vary', 'Origin')
  }
  if (preflight) {
    response.writeHead(204, {
      'Access-Control-Allow-Methods': 'GET, POST',
      'Access-Control-Allow-Headers': 'Content-Type, X-PCB-Codex',
      'Access-Control-Allow-Private-Network': 'true',
    })
    response.end()
    return false
  }
  return true
}

