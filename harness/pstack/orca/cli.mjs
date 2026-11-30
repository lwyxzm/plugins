#!/usr/bin/env node
// Runs the pstack-harness Orca plugin commands directly without Orca.
import { doctor, install, status, summarize, uninstall } from './installer.mjs'

const USAGE = 'Usage: node cli.mjs <install|uninstall|status|doctor> [--dry-run] [--json] [--home <dir>]'
const commands = new Map([
  ['install', install],
  ['uninstall', uninstall],
  ['status', status],
  ['doctor', doctor],
])

function fail(message) {
  console.error(`${message}\n${USAGE}`)
  process.exit(1)
}

const [command, ...rest] = process.argv.slice(2)
const run = commands.get(command)
if (!run) fail(`Unknown command: ${command ?? '(none)'}`)

const options = {}
let json = false
for (let i = 0; i < rest.length; i += 1) {
  const flag = rest[i]
  if (flag === '--dry-run') options.dryRun = true
  else if (flag === '--json') json = true
  else if (flag === '--home') {
    const value = rest[(i += 1)]
    if (!value || value.startsWith('--')) fail('--home needs a folder')
    options.home = value
  } else {
    fail(`Unknown option: ${flag}`)
  }
}

const result = run(options)
if (command === 'doctor') {
  if (json) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    console.log(`pstack harness home: ${result.home} (${result.version?.split('\n')[0] ?? 'not installed'})`)
    for (const a of result.agents) {
      if (a.status === 'not-installed') {
        console.log(`${a.agent}: not installed`)
      } else {
        console.log(`${a.agent}: ${a.count} installed, ${a.broken} broken, ${a.stale} stale, ${a.missing ?? 0} missing`)
      }
    }
    for (const issue of result.issues.slice(0, 10)) console.log(`  - ${issue}`)
    if (result.issues.length > 10) console.log(`  ... +${result.issues.length - 10} more`)
  }
  if (!result.ok) process.exitCode = 1
} else {
  console.log(json ? JSON.stringify(result, null, 2) : summarize(result))
}
