import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  detectAdministrator,
  listDesktopProcesses,
  parseQaPreflightArgs,
  runQaPreflight,
  sha256File,
} from '../qa-preflight.mjs'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('QA preflight', () => {
  it('passes a matching exe on a standard account with Desktop fully exited', () => {
    const dir = mkdtempSync(join(tmpdir(), 'werden-qa-preflight-'))
    tempDirs.push(dir)
    const exe = join(dir, 'setup.exe')
    writeFileSync(exe, 'exe')
    expect(runQaPreflight({
      exe,
      expectedSha256: sha256File(exe),
      account: 'werden-qa-01',
      currentAccount: 'werden-qa-01',
      desktopPids: [],
      isAdmin: false,
    })).toEqual([])
  })

  it('fails when Desktop is still running or the account is the developer account', () => {
    const dir = mkdtempSync(join(tmpdir(), 'werden-qa-preflight-'))
    tempDirs.push(dir)
    const exe = join(dir, 'setup.exe')
    writeFileSync(exe, 'exe')
    const errors = runQaPreflight({
      exe,
      expectedSha256: sha256File(exe),
      account: 'Docker',
      currentAccount: 'Docker',
      desktopPids: ['1234'],
      isAdmin: false,
    })
    expect(errors.some(error => /Desktop is still running/.test(error))).toBe(true)
    expect(errors.some(error => /standard account/.test(error))).toBe(true)
  })

  it('fails when the current account is an administrator', () => {
    const dir = mkdtempSync(join(tmpdir(), 'werden-qa-preflight-'))
    tempDirs.push(dir)
    const exe = join(dir, 'setup.exe')
    writeFileSync(exe, 'exe')
    const errors = runQaPreflight({
      exe,
      expectedSha256: sha256File(exe),
      account: 'werden-qa-01',
      currentAccount: 'werden-qa-01',
      desktopPids: [],
      isAdmin: true,
    })
    expect(errors.some(error => /not an administrator/.test(error))).toBe(true)
  })

  it('fails closed when Desktop listing or the administrator check fails', () => {
    const spawn = () => ({ status: 1, stdout: '', stderr: 'query failed' })
    expect(() => listDesktopProcesses({ spawn, platform: 'win32' })).toThrow(/listing failed/)
    expect(() => detectAdministrator({ spawn, platform: 'win32' })).toThrow(/administrator check failed/)
    expect(() => listDesktopProcesses({ spawn, platform: 'linux' })).toThrow(/requires Windows/)
    expect(() => detectAdministrator({ spawn, platform: 'linux' })).toThrow(/requires Windows/)
  })

  it('treats an empty Windows PowerShell process listing as Desktop fully exited', () => {
    const spawn = () => ({ status: 1, stdout: '', stderr: '' })
    expect(listDesktopProcesses({ spawn, platform: 'win32' })).toEqual([])
  })

  it('treats Administrators group membership as admin even when the token is unelevated', () => {
    const spawn = () => ({ status: 0, stdout: 'true\n', stderr: '' })
    expect(detectAdministrator({ spawn, platform: 'win32' })).toBe(true)
  })

  it('accepts the documented --local-app-data option and the pnpm -- separator', () => {
    expect(parseQaPreflightArgs([
      '--',
      '--exe', 'setup.exe',
      '--expected-sha256', 'abc',
      '--account', 'werden-qa-01',
      '--local-app-data', 'C:/Users/qa/AppData/Local',
    ])).toMatchObject({
      exe: 'setup.exe',
      expectedSha256: 'abc',
      account: 'werden-qa-01',
      localAppData: 'C:/Users/qa/AppData/Local',
    })
  })
})
