import { describe, expect, it } from 'vitest'
import { parseInstallerBuildArgs, planInstallerBuild } from '../installer-build.mjs'

const ARGS = [
  '--installer-root', 'installer-src',
  '--repo-root', 'repo',
  '--release-dir', 'dist/release/0.3.0',
  '--pnpm-store', 'store',
  '--pnpm-cache', 'cache',
  '--payload-dir', 'payload',
  '--out-dir', 'out',
  '--dsh-installer', 'dsh.exe',
  '--dsh-license', 'dsh-license.txt',
  '--third-party-licenses', 'third.txt',
  '--nsis-license', 'nsis.txt',
  '--makensis', 'makensis.exe',
  '--version', '0.3.0',
]

describe('installer build wrapper', () => {
  it('requires every path argument and never embeds machine-local defaults', () => {
    expect(() => parseInstallerBuildArgs(['--version', '0.3.0'])).toThrow(/missing required arguments/)
    const options = parseInstallerBuildArgs(ARGS)
    const plan = planInstallerBuild(options)
    expect(plan.seed[1]).toContain('Seed-OfflinePnpmMetadata.mjs')
    expect(plan.nsis.outfile).toMatch(/WerdenScienceSetup-0\.3\.0\.exe$/)
    expect(JSON.stringify(plan)).not.toMatch(/C:\\\\Users\\\\Docker/)
    expect(JSON.stringify(plan)).not.toMatch(/C:\\\\wi/)
  })

  it('accepts the pnpm-forwarded -- separator', () => {
    expect(parseInstallerBuildArgs(['--', ...ARGS]).version).toBe('0.3.0')
  })
})
