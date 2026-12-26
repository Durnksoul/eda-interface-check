import assert from 'node:assert/strict'
import test from 'node:test'
import { modelOptions } from '../src/model-options.mjs'

test('agent recommendations keep auto and saved IDs unchanged', () => {
  for (const [agent, recommended] of Object.entries({ codex: 'gpt-6-luna', dsh: 'deepseek-flash', claudeCode: 'haiku' })) {
    const options = modelOptions(agent)
    assert.equal(options.selected, 'auto')
    assert.equal(options.recommended, recommended)
    assert.equal([...options.entries.values()].filter(label => label.includes('推荐')).length, 1)
    const saved = modelOptions(agent, 'custom-model')
    assert.equal(saved.selected, 'custom-model')
    assert.ok(saved.entries.has(saved.selected))
  }
})

test('API recommendations respect provider list and never silently replace selection', () => {
  for (const provider of ['deepseek', 'openai', 'responses', 'claude']) {
    const defaults = modelOptions(provider)
    assert.equal(defaults.selected, '')
    assert.ok(defaults.recommended)
    const other = modelOptions(provider, 'previous', ['other'])
    assert.equal(other.recommended, null)
    assert.equal(other.selected, 'previous')
    assert.ok(other.entries.has('other'))
    const refreshed = modelOptions(provider, '', ['other', defaults.recommended])
    assert.equal(refreshed.recommended, defaults.recommended)
    assert.equal(refreshed.entries.size, 2)
  }
})
