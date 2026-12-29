#!/usr/bin/env node
/**
 * Parameterized Stable release receipts and resume-from-receipt.
 * Never stores secrets, tokens, login URLs, or QA passwords.
 *
 * Usage:
 *   node scripts/stable-release-receipt.mjs write --dir DIR --step ID --status PASS|FAIL|NOT_RUN|EXTERNAL_REQUIRED
 *     [--commit SHA] [--evidence PATH] [--note TEXT]
 *   node scripts/stable-release-receipt.mjs resume --dir DIR [--plan FILE]
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const RELEASE_STATUSES = ['PASS', 'FAIL', 'NOT_RUN', 'EXTERNAL_REQUIRED']

export const DEFAULT_STABLE_STEPS = [
  'env-preflight',
  'publish-access',
  'version-bump',
  'gate',
  'pack-d',
  'scripted-smoke',
  'web-matrix',
  'desktop-matrix',
  'install-paths',
  'old-version-update-check',
  'public-copy-polish',
  'merge',
  'publish',
  'post-publish-install-retest',
  'post-publish-update-retest',
  'installer-build',
  'installer-payload-preflight',
  'installer-qa',
  'obs-upload',
  'handoff-prompt',
  'website',
  'forum',
  'announcements',
  'retrospective',
]

const SECRETISH = /(password|passwd|secret|token|authorization|cookie|qa[-_]?pass)/i

export function assertSafeReceipt(record) {
  const blob = JSON.stringify(record)
  if (SECRETISH.test(blob)) {
    throw new Error('receipt must not contain password, token, or secret fields')
  }
  if (/[?&]token=/.test(blob)) {
    throw new Error('receipt must not contain authenticated login URLs')
  }
}

export function writeReceipt(dir, record) {
  if (!RELEASE_STATUSES.includes(record.status)) {
    throw new Error(`status must be one of ${RELEASE_STATUSES.join(', ')}`)
  }
  if (!record.step) throw new Error('step is required')
  const payload = {
    schemaVersion: 1,
    kind: 'werden-stable-release-receipt',
    recordedAt: record.recordedAt ?? new Date().toISOString(),
    step: record.step,
    status: record.status,
    commit: record.commit ?? null,
    evidence: record.evidence ?? null,
    note: record.note ?? null,
  }
  assertSafeReceipt(payload)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `${record.step}.json`)
  writeFileSync(path, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  return path
}

export function readReceipts(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter(name => name.endsWith('.json'))
    .map(name => JSON.parse(readFileSync(join(dir, name), 'utf8')))
    .filter(item => item?.kind === 'werden-stable-release-receipt')
}

export function resumeFromReceipts(dir, steps = DEFAULT_STABLE_STEPS) {
  const receipts = readReceipts(dir)
  const byStep = new Map(receipts.map(item => [item.step, item]))
  const remaining = []
  const reusable = []
  for (const step of steps) {
    const receipt = byStep.get(step)
    if (receipt?.status === 'PASS') reusable.push(receipt)
    else remaining.push({ step, status: receipt?.status ?? 'NOT_RUN', receipt: receipt ?? null })
  }
  return { reusable, remaining }
}

export function parseReceiptArgs(argv) {
  const options = { _: [] }
  let separatorSeen = false
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--' && !separatorSeen) {
      separatorSeen = true
      continue
    }
    if (!arg.startsWith('--')) {
      options._.push(arg)
      continue
    }
    const next = argv[index + 1]
    if (!next || next.startsWith('--')) throw new Error(`${arg} requires a value`)
    options[arg.slice(2)] = next
    index += 1
  }
  return options
}

function main() {
  const options = parseReceiptArgs(process.argv.slice(2))
  const command = options._[0]
  const dir = options.dir ? resolve(options.dir) : null
  if (!dir) throw new Error('--dir DIR is required')
  if (command === 'write') {
    const path = writeReceipt(dir, {
      step: options.step,
      status: options.status,
      commit: options.commit,
      evidence: options.evidence,
      note: options.note,
    })
    console.log(`[PASS] wrote receipt ${path}`)
    return
  }
  if (command === 'resume') {
    const steps = options.plan
      ? JSON.parse(readFileSync(resolve(options.plan), 'utf8')).steps
      : DEFAULT_STABLE_STEPS
    const result = resumeFromReceipts(dir, steps)
    console.log(JSON.stringify(result, null, 2))
    return
  }
  throw new Error('usage: write|resume --dir DIR')
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main()
  } catch (error) {
    console.error(`[FAIL] stable-release-receipt: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
