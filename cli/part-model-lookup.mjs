import { partReference } from '../src/part-model-library.mjs'

export async function lookupPartModel(name, request = fetch) {
  const model = partReference(name)
  if (!model) return null
  const options = { signal: AbortSignal.timeout(15000) }
  const [order, document] = await Promise.all([
    request(model.product, options),
    request(model.source, { ...options, method: 'HEAD' }),
  ])
  if (!order.ok || !document.ok ||
      [order, document].some(response => new URL(response.url).origin !== 'https://www.ti.com') ||
      !/^application\/pdf\b/i.test(document.headers.get('content-type') ?? '')) return null
  const page = await order.text()
  const exactOrder = new RegExp('<h1\\b[^>]*>\\s*' + model.name + '\\s*</h1>', 'i')
  if (!exactOrder.test(page) || !new RegExp('\\b' + model.package + '\\b').test(page)) return null
  return { name: model.name, package: model.package, source: model.source }
}
