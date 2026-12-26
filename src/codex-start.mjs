const pending = new WeakMap()

export function startAgentBridge(api) {
  if (api.sys_Environment?.isClient?.() === false || !api.sys_ClientUrl?.request) return Promise.resolve(false)
  if (pending.has(api)) return pending.get(api)
  const starting = (async () => {
    try {
      const response = await api.sys_ClientUrl.request('http://127.0.0.1:33785/v1/start', 'POST', undefined,
        { headers: { 'X-PCB-Codex': '1' } })
      return Boolean(response?.ok && (await response.json())?.ready === true)
    } catch {
      return false
    }
  })().finally(() => { pending.delete(api) })
  pending.set(api, starting)
  return starting
}
