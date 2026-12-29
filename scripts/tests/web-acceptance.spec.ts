import { describe, expect, it } from 'vitest'
import { evaluateWebAcceptance, parseWebAcceptanceArgs } from '../web-acceptance.mjs'

describe('web acceptance helpers', () => {
  it('requires parameterized browser paths and never falls back to a machine-local default', () => {
    expect(() => parseWebAcceptanceArgs(['--url', 'http://127.0.0.1:1', '--out-png', 'a.png', '--out-json', 'a.json'], {})).toThrow(/WERDEN_ACCEPT_BROWSER/)
    const options = parseWebAcceptanceArgs(
      ['--url', 'http://127.0.0.1:1/?token=redacted', '--out-png', 'a.png', '--out-json', 'a.json', '--mode', 'about'],
      { WERDEN_ACCEPT_BROWSER: 'browser.exe', WERDEN_ACCEPT_PLAYWRIGHT: 'playwright-core' },
    )
    expect(options.mode).toBe('about')
    expect(options.browser).toBe('browser.exe')
  })

  it('accepts the pnpm-forwarded -- separator', () => {
    const options = parseWebAcceptanceArgs(
      ['--', '--url', 'http://127.0.0.1:1', '--out-png', 'a.png', '--out-json', 'a.json'],
      { WERDEN_ACCEPT_BROWSER: 'browser.exe', WERDEN_ACCEPT_PLAYWRIGHT: 'playwright-core' },
    )
    expect(options.url).toBe('http://127.0.0.1:1')
  })

  it('lets about-mode recheck only About/Update pages', () => {
    expect(evaluateWebAcceptance({
      mode: 'about',
      sawAbout: true,
      unverifiedOk: true,
      checkedUpdate: true,
    })).toBe(true)
    expect(evaluateWebAcceptance({
      mode: 'first',
      entryVisible: true,
      homeOk: true,
      createdTopic: true,
      sawAbout: true,
      unverifiedOk: true,
      checkedUpdate: true,
      exited: false,
      reloadHasEntry: true,
    })).toBe(false)
  })
})
