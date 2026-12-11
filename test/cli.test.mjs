import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const cases = [
  { file: 'pass.json', status: 0, passed: 6, codes: [] },
  { file: 'swapped.json', status: 1, passed: 4, codes: ['SWAPPED'] },
  { file: 'open-and-short.json', status: 1, passed: 3, codes: ['OPEN', 'SHORT'] },
]

for (const example of cases) {
  test(example.file, () => {
    const result = spawnSync(process.execPath, ['bin/cli.mjs', 'check', '--contract', 'examples/camera-contract.json',
      '--netlist', 'examples/' + example.file, '--json'], { cwd, encoding: 'utf8' })
    assert.equal(result.status, example.status, result.stderr)
    const report = JSON.parse(result.stdout)
    assert.equal(report.passed, example.status === 0)
    assert.equal(report.summary.checked, 6)
    assert.equal(report.summary.passed, example.passed)
    assert.deepEqual(report.issues.map(issue => issue.code).sort(), example.codes)
    if (example.file === 'open-and-short.json') {
      assert.deepEqual(report.issues.find(issue => issue.code === 'SHORT').links, ['CAM_EN', 'RESET_N'])
      assert.equal(report.issues.find(issue => issue.code === 'OPEN').pin.pin, '11')
    }
  })
}

test('invalid input exits with 2', () => {
  const result = spawnSync(process.execPath, ['bin/cli.mjs', 'check', '--contract', 'examples/camera-contract.json'],
    { cwd, encoding: 'utf8' })
  assert.equal(result.status, 2)
  assert.match(result.stderr, /exactly one/)
})
