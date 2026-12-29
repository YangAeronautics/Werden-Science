#!/usr/bin/env node
/**
 * Skill entrypoint for Stable release gates, CLIs, checks, and tests.
 * Finds the repo root, then runs the catalogued repository command.
 *
 * Usage:
 *   node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs list [--kind KIND]
 *   node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs check-catalog
 *   node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run <id> [-- extra args]
 */

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CATALOG } from './catalog.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

export function findRepoRoot(start = HERE) {
  let dir = resolve(start)
  for (let i = 0; i < 10; i += 1) {
    if (existsSync(join(dir, 'scripts', 'dsh-gate.mjs')) && existsSync(join(dir, 'package.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  throw new Error('Werden-Science repo root not found (missing scripts/dsh-gate.mjs)')
}

export function listCatalog(kind) {
  return kind ? CATALOG.filter(entry => entry.kind === kind) : CATALOG
}

export function checkCatalog(root) {
  const missing = CATALOG.filter(entry => !existsSync(join(root, entry.path))).map(entry => entry.path)
  const ids = CATALOG.map(entry => entry.id)
  const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index)
  return { ok: missing.length === 0 && duplicateIds.length === 0, missing, duplicateIds, count: CATALOG.length }
}

export function resolveSpawn(cmd, args) {
  if (cmd === 'node') return { command: process.execPath, args }
  if (process.platform === 'win32' && (cmd === 'pnpm' || cmd === 'npm' || cmd === 'npx')) {
    return {
      command: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/s', '/c', cmd, ...args],
    }
  }
  return { command: cmd, args }
}

function printList(entries) {
  for (const entry of entries) {
    const runnable = Array.isArray(entry.run) ? 'run' : 'ref'
    console.log(`${entry.id}\t${entry.kind}\t${runnable}\t${entry.path}\t${entry.purpose}`)
  }
}

function runEntry(root, id, extraArgs) {
  const entry = CATALOG.find(item => item.id === id)
  if (!entry) throw new Error(`unknown catalog id: ${id}`)
  if (!Array.isArray(entry.run)) throw new Error(`${id} is a reference entry, not a runnable command`)
  const [cmd, ...baseArgs] = entry.run
  const args = extraArgs[0] === '--' ? extraArgs.slice(1) : extraArgs
  const spawn = resolveSpawn(cmd, [...baseArgs, ...args])
  const result = spawnSync(spawn.command, spawn.args, {
    cwd: root,
    stdio: 'inherit',
    env: process.env,
  })
  if (result.error) throw result.error
  return result.status ?? 1
}

function main(argv) {
  const root = findRepoRoot()
  const [command, ...rest] = argv
  if (command === 'list') {
    const kindIndex = rest.indexOf('--kind')
    const kind = kindIndex >= 0 ? rest[kindIndex + 1] : undefined
    printList(listCatalog(kind))
    return 0
  }
  if (command === 'check-catalog') {
    const result = checkCatalog(root)
    if (!result.ok) {
      if (result.missing.length > 0) {
        console.error(`[FAIL] catalog missing ${result.missing.length} path(s)`)
        for (const path of result.missing) console.error(`  - ${path}`)
      }
      if (result.duplicateIds.length > 0) {
        console.error(`[FAIL] catalog duplicate id(s): ${result.duplicateIds.join(', ')}`)
      }
      return 1
    }
    console.log(`[PASS] catalog ${result.count} entries, all paths exist`)
    return 0
  }
  if (command === 'run') {
    const id = rest[0]
    if (!id) throw new Error('run requires a catalog id')
    return runEntry(root, id, rest.slice(1))
  }
  throw new Error('Usage: run-stable-release.mjs list [--kind KIND] | check-catalog | run <id> [-- args]')
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
