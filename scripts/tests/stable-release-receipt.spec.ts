import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_STABLE_STEPS,
  parseReceiptArgs,
  resumeFromReceipts,
  writeReceipt,
} from '../stable-release-receipt.mjs'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('stable release receipts', () => {
  it('writes a PASS receipt and resumes from remaining steps', () => {
    const dir = mkdtempSync(join(tmpdir(), 'werden-receipts-'))
    tempDirs.push(dir)
    writeReceipt(dir, { step: 'gate', status: 'PASS', commit: 'abc', evidence: 'gate.log' })
    writeReceipt(dir, { step: 'web-matrix', status: 'FAIL', note: 'overlay stuck' })
    const result = resumeFromReceipts(dir, ['gate', 'web-matrix', 'desktop-matrix'])
    expect(result.reusable.map(item => item.step)).toEqual(['gate'])
    expect(result.remaining.map(item => item.step)).toEqual(['web-matrix', 'desktop-matrix'])
    expect(JSON.parse(readFileSync(join(dir, 'gate.json'), 'utf8')).status).toBe('PASS')
  })

  it('refuses secret-like receipt fields', () => {
    const dir = mkdtempSync(join(tmpdir(), 'werden-receipts-'))
    tempDirs.push(dir)
    expect(() => writeReceipt(dir, { step: 'qa', status: 'PASS', note: 'password=hidden' })).toThrow(/must not contain/)
  })

  it('keeps the default Stable step list complete', () => {
    expect(DEFAULT_STABLE_STEPS).toContain('installer-payload-preflight')
    expect(DEFAULT_STABLE_STEPS).toContain('post-publish-update-retest')
    expect(DEFAULT_STABLE_STEPS.indexOf('publish')).toBeLessThan(DEFAULT_STABLE_STEPS.indexOf('installer-build'))
    expect(DEFAULT_STABLE_STEPS.indexOf('installer-qa')).toBeLessThan(DEFAULT_STABLE_STEPS.indexOf('obs-upload'))
    expect(DEFAULT_STABLE_STEPS).toContain('handoff-prompt')
    expect(DEFAULT_STABLE_STEPS.indexOf('publish')).toBeLessThan(DEFAULT_STABLE_STEPS.indexOf('handoff-prompt'))
    expect(DEFAULT_STABLE_STEPS.indexOf('handoff-prompt')).toBeLessThan(DEFAULT_STABLE_STEPS.indexOf('retrospective'))
    expect(DEFAULT_STABLE_STEPS).toContain('website')
    expect(DEFAULT_STABLE_STEPS).toContain('forum')
    expect(DEFAULT_STABLE_STEPS).toContain('announcements')
  })

  it('accepts the pnpm-forwarded -- separator', () => {
    expect(parseReceiptArgs(['--', 'write', '--dir', 'receipts', '--step', 'gate', '--status', 'PASS'])).toMatchObject({
      _: ['write'],
      dir: 'receipts',
      step: 'gate',
      status: 'PASS',
    })
  })
})
