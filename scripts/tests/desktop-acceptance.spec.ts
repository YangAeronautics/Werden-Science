import { describe, expect, it } from 'vitest'
import {
  commandLineMatchesIsolatedDesktop,
  evaluateDesktopAcceptance,
  listIsolatedDesktopPids,
  parseDesktopAcceptanceArgs,
  requestCleanExit,
} from '../desktop-acceptance.mjs'

describe('desktop acceptance helpers', () => {
  it('matches only the isolated Desktop command line', () => {
    expect(commandLineMatchesIsolatedDesktop(
      '"C:/Program Files/DeepSeek Harness/DeepSeek Harness.exe" --user-data-dir=C:/tmp/iso-a --remote-debugging-port=9350',
      'C:/tmp/iso-a',
    )).toBe(true)
    expect(commandLineMatchesIsolatedDesktop(
      '"C:/Users/standing/AppData/Local/Programs/DeepSeek Harness/DeepSeek Harness.exe"',
      'C:/tmp/iso-a',
    )).toBe(false)
  })

  it('does not treat a path prefix as the isolated Desktop directory', () => {
    expect(commandLineMatchesIsolatedDesktop(
      '"C:/Program Files/DeepSeek Harness/DeepSeek Harness.exe" --user-data-dir=C:/tmp/iso-a --remote-debugging-port=9350',
      'C:/tmp/iso',
    )).toBe(false)
    expect(commandLineMatchesIsolatedDesktop(
      '"C:/Program Files/DeepSeek Harness/DeepSeek Harness.exe" --user-data-dir="C:/tmp/iso a" --remote-debugging-port=9350',
      'C:/tmp/iso a',
    )).toBe(true)
  })

  it('parses clean-exit without requiring a CDP endpoint', () => {
    const options = parseDesktopAcceptanceArgs(['--clean-exit', '--user-data-dir', 'C:/tmp/iso-a'])
    expect(options.cleanExit).toBe(true)
    expect(options.userDataDir).toBe('C:/tmp/iso-a')
  })

  it('accepts the pnpm-forwarded -- separator', () => {
    const options = parseDesktopAcceptanceArgs(['--', '--clean-exit', '--user-data-dir', 'C:/tmp/iso-a'])
    expect(options.cleanExit).toBe(true)
    expect(options.userDataDir).toBe('C:/tmp/iso-a')
  })

  it('fails closed when Desktop process listing fails', () => {
    const spawn = () => ({ status: 1, stdout: '', stderr: 'powershell failed' })
    expect(() => listIsolatedDesktopPids('C:/tmp/iso-a', { spawn, platform: 'win32' })).toThrow(/listing failed/)
    expect(requestCleanExit('C:/tmp/iso-a', { spawn, platform: 'win32', timeoutMs: 1 })).toMatchObject({
      ok: false,
      exitCode: 51,
    })
  })

  it('does not treat a missing workbench entry as PASS', () => {
    expect(evaluateDesktopAcceptance({
      mode: 'first',
      entryVisible: false,
      homeOk: true,
      createdTopic: true,
      sawAbout: true,
      unverifiedOk: true,
      checkedUpdate: true,
      exited: true,
    })).toBe(false)
  })

  it('requires about, update check, and workbench exit on a first Desktop run', () => {
    expect(evaluateDesktopAcceptance({
      mode: 'first',
      entryVisible: true,
      homeOk: true,
      createdTopic: true,
      sawAbout: true,
      unverifiedOk: true,
      checkedUpdate: true,
      exited: true,
    })).toBe(true)
    expect(evaluateDesktopAcceptance({
      mode: 'about',
      sawAbout: true,
      unverifiedOk: true,
      checkedUpdate: true,
    })).toBe(true)
  })
})
