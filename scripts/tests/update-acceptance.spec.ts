import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  evaluateUpdateAcceptance,
  isUpdatableSpec,
  journalOutcome,
  parseUpdateAcceptanceArgs,
  readInstalledState,
} from '../update-acceptance.mjs'

const tempDirs: string[] = []
const BASE = ['--playwright', 'pw', '--dsh-home', 'home', '--profile', 'web', '--topic', 't', '--version', '0.3.1', '--out-dir', 'out']

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, 'utf8')
}

describe('update acceptance', () => {
  it('needs exactly one host target', () => {
    expect(() => parseUpdateAcceptanceArgs(BASE, {})).toThrow(/exactly one/)
    expect(() => parseUpdateAcceptanceArgs([...BASE, '--url', 'http://x'], {})).toThrow(/--browser/)
    expect(parseUpdateAcceptanceArgs(['--', ...BASE, '--endpoint', 'http://127.0.0.1:9333'], {})).toMatchObject({ mode: 'update', timeoutMs: 600000 })
  })

  it('reads the installed version, source and journal', () => {
    const home = mkdtempSync(join(tmpdir(), 'werden-update-accept-'))
    tempDirs.push(home)
    writeFile(join(home, 'profiles/web/package.json'), JSON.stringify({ dependencies: { '@werden-science/dsh-science': '0.3.1' } }))
    writeFile(join(home, 'profiles/web/node_modules/@werden-science/dsh-science/package.json'), JSON.stringify({ version: '0.3.1' }))
    writeFile(join(home, 'werden-updater/journal.json'), '{')
    expect(readInstalledState(home, 'web')).toEqual({ spec: '0.3.1', version: '0.3.1', journal: null })
  })

  it('accepts only sources that stay updatable', () => {
    expect(isUpdatableSpec('https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v0.3.1.tar.gz', '0.3.1')).toBe(true)
    expect(isUpdatableSpec('github:YangAeronautics/Werden-Science#v0.3.1', '0.3.1')).toBe(true)
    expect(isUpdatableSpec('file:C:/x/bundle.tgz', '0.3.1')).toBe(false)
    expect(isUpdatableSpec('github:YangAeronautics/Werden-Science#v0.3.0', '0.3.1')).toBe(false)
  })

  it('waits for a new terminal journal entry', () => {
    expect(journalOutcome({ id: '1', toVersion: '0.3.1', phase: 'installing' }, '0.3.1', undefined)).toBeNull()
    expect(journalOutcome({ id: '1', toVersion: '0.3.1', phase: 'completed' }, '0.3.1', '1')).toBeNull()
    expect(journalOutcome({ id: '2', toVersion: '0.3.1', phase: 'completed' }, '0.3.1', '1')).toBe('completed')
    expect(journalOutcome({ id: '2', toVersion: '0.3.1', phase: 'failed' }, '0.3.1', undefined)).toBe('failed')
  })

  it('passes only a completed update that leaves an updatable source', () => {
    const ok = { mode: 'update', version: '0.3.1', installedVersion: '0.3.1', spec: '0.3.1', sawNotice: true, clickedUpdate: true, outcome: 'completed' }
    expect(evaluateUpdateAcceptance(ok)).toBe(true)
    expect(evaluateUpdateAcceptance({ ...ok, outcome: 'timeout' })).toBe(false)
    expect(evaluateUpdateAcceptance({ ...ok, spec: 'file:x.tgz' })).toBe(false)
    expect(evaluateUpdateAcceptance({ ...ok, mode: 'verify', aboutShowsVersion: true })).toBe(true)
    expect(evaluateUpdateAcceptance({ ...ok, mode: 'verify', aboutShowsVersion: false })).toBe(false)
  })
})
