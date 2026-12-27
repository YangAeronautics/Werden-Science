import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseLabArgs } from '../agent-ecosystem-lab-core.mjs'
import { parseReleaseArgs } from '../release-preflight.mjs'

// pnpm 10 forwards the literal `--` of `pnpm run <script> -- args` to the script, after any
// arguments fixed in package.json (e.g. `release:pack` => `--pack -- --dsh x`).
const PREFLIGHT = resolve(import.meta.dirname, '../release-preflight.mjs')

describe('release-preflight parseReleaseArgs', () => {
  it('accepts --dsh x, --dsh=x and the pnpm-forwarded `-- --dsh x`', () => {
    expect(parseReleaseArgs(['--dsh', '0.3.0-rc.5']).dsh).toBe('0.3.0-rc.5')
    expect(parseReleaseArgs(['--dsh=0.3.0-rc.5']).dsh).toBe('0.3.0-rc.5')
    expect(parseReleaseArgs(['--', '--dsh', '0.3.0-rc.5'])).toMatchObject({ dsh: '0.3.0-rc.5', pack: false })
  })

  it('accepts the release:pack shape `--pack -- --dsh x`', () => {
    expect(parseReleaseArgs(['--pack', '--', '--dsh', '0.3.0-rc.5'])).toMatchObject({ dsh: '0.3.0-rc.5', pack: true })
  })

  it('still rejects unknown arguments, including after `--`', () => {
    expect(() => parseReleaseArgs(['--bogus'])).toThrow('unknown argument: --bogus')
    expect(() => parseReleaseArgs(['--', '--bogus'])).toThrow('unknown argument: --bogus')
    expect(() => parseReleaseArgs(['--', 'stray'])).toThrow('unknown argument: stray')
  })

  it('only skips one separator; a second `--` is an unknown argument', () => {
    expect(() => parseReleaseArgs(['--', '--', '--dsh', 'x'])).toThrow('unknown argument: --')
  })

  it('still requires a value for --dsh after `--`', () => {
    expect(() => parseReleaseArgs(['--', '--dsh'])).toThrow('--dsh requires a value')
  })

  it('CLI exits 1 with the unknown argument named, not `--`', () => {
    const result = spawnSync(process.execPath, [PREFLIGHT, '--', '--bogus'], { encoding: 'utf8' })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('unknown argument: --bogus')
    expect(result.stderr).not.toContain('unknown argument: --\n')
  })
})

describe('agent-ecosystem-lab parseLabArgs', () => {
  it('reads the command after a leading pnpm `--`', () => {
    const parsed = parseLabArgs(['--', 'api', 'GET', 'snapshot'])
    expect(parsed.command).toBe('api')
    expect(parsed.flags.positionals).toEqual(['GET', 'snapshot'])
  })

  it('does not keep `--` as a positional for fixed subcommands', () => {
    const parsed = parseLabArgs(['serve', '--', '--port', '18765', '--scripted-llm'])
    expect(parsed.command).toBe('serve')
    expect(parsed.flags.port).toBe(18765)
    expect(parsed.flags.scriptedLlm).toBe(true)
    expect(parsed.flags.positionals).toEqual([])
  })

  it('keeps previous behaviour without `--`', () => {
    expect(parseLabArgs(['api', 'POST', 'agents/list', '{}']).flags.positionals).toEqual(['POST', 'agents/list', '{}'])
    expect(parseLabArgs([]).command).toBe('help')
  })
})
