import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { checkWiring, readContract } from '../src/check.mjs'

const usage = `JLCEDA Interface Check

  node bin/cli.mjs check --contract <file> --netlist <file> [--json]
  node bin/cli.mjs check --contract <file> --session <id> [--eda <executable>] [--json]
  node bin/cli.mjs snapshot --session <id> [--eda <executable>]

Exit codes: 0 passed or exported, 1 wiring issues, 2 invalid input or CLI failure.`

function args(argv) {
  const [command, ...tokens] = argv
  if (!command || command === '--help' || command === '-h') return { command: 'help' }
  if (!['check', 'snapshot'].includes(command)) throw new Error('Expected check or snapshot. Use --help for usage.')
  const flags = {}
  for (let i = 0; i < tokens.length; i++) {
    const key = tokens[i]
    if (!['--contract', '--netlist', '--session', '--eda', '--json'].includes(key) || key in flags) {
      throw new Error('Unknown or repeated argument ' + key + '.')
    }
    if (key === '--json') flags[key] = true
    else {
      const value = tokens[++i]
      if (!value?.trim() || value.startsWith('--')) throw new Error(key + ' needs a value.')
      flags[key] = value
    }
  }
  if (command === 'check' && (!flags['--contract'] || Boolean(flags['--netlist']) === Boolean(flags['--session']))) {
    throw new Error('check needs a contract and exactly one of --netlist or --session.')
  }
  if (command === 'snapshot' && (!flags['--session'] || flags['--contract'] || flags['--netlist'] || flags['--json'])) {
    throw new Error('snapshot needs --session and accepts an optional --eda executable.')
  }
  if (flags['--eda'] && !flags['--session']) throw new Error('--eda is only used with --session.')
  return { command, flags }
}

function jsonFile(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new Error(path + ': ' + error.message)
  }
}

function liveNetlist(session, eda = 'lceda-pro') {
  const script = fileURLToPath(new URL('../eda/read-pcb.js', import.meta.url))
  let stdout
  try {
    stdout = execFileSync(eda, ['invoke', '--session', session, '--code-file', script, '--timeout', '30000'],
      { encoding: 'utf8', windowsHide: true, timeout: 35000, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    const output = error.stdout?.trim()
    if (output) {
      const envelope = JSON.parse(output.replace(/^\uFEFF/, ''))
      if (!envelope.ok && envelope.error?.message) throw new Error(envelope.error.message)
    }
    throw new Error('Could not export PCB netlist with JLCEDA CLI: ' + (error.stderr?.trim() || error.message))
  }
  const envelope = JSON.parse(stdout.trim().replace(/^\uFEFF/, ''))
  if (!envelope.ok || !envelope.value?.board || !envelope.value?.netlist) {
    throw new Error(envelope.error?.message || 'JLCEDA did not return a valid PCB netlist.')
  }
  return envelope.value
}

const showPin = pin => pin.ref + ':' + pin.pin + ' [' + (pin.net || pin.status) + ']'

function printReport(report) {
  console.log((report.passed ? 'PASS' : 'FAIL') + '  ' + report.interface +
    '  (' + report.summary.passed + '/' + report.summary.checked + ' links passed)')
  for (const item of report.links) {
    console.log('  ' + (item.passed ? 'OK  ' : 'FAIL') + '  ' + item.id + '  ' +
      showPin(item.from) + ' -> ' + showPin(item.to))
  }
  for (const issue of report.issues) {
    const location = issue.pin ? '  ' + showPin(issue.pin) :
      issue.net ? '  [' + issue.net + ']' : issue.nets ? '  [' + issue.nets.join(', ') + ']' : ''
    console.log('  ' + issue.code + '  ' + issue.links.join(', ') + location)
  }
}

try {
  const { command, flags } = args(process.argv.slice(2))
  if (command === 'help') console.log(usage)
  else if (command === 'snapshot') console.log(JSON.stringify(liveNetlist(flags['--session'], flags['--eda']), null, 2))
  else {
    const contract = jsonFile(flags['--contract'])
    readContract(contract)
    const netlist = flags['--netlist'] ? jsonFile(flags['--netlist']) : liveNetlist(flags['--session'], flags['--eda'])
    const report = checkWiring(contract, netlist)
    if (flags['--json']) console.log(JSON.stringify(report, null, 2))
    else printReport(report)
    process.exitCode = report.passed ? 0 : 1
  }
} catch (error) {
  console.error('ERROR  ' + error.message)
  process.exitCode = 2
}
