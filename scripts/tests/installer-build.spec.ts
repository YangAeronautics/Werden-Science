import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseInstallerBuildArgs, planInstallerBuild } from '../installer-build.mjs'

const ARGS = [
  '--installer-root', 'installer-src',
  '--repo-root', 'repo',
  '--release-dir', 'dist/release/0.3.1',
  '--plugin-bundle', 'werden-science-bundle-0.3.1.tgz',
  '--payload-dir', 'payload',
  '--out-dir', 'out',
  '--dsh-installer', 'dsh.exe',
  '--dsh-license', 'dsh-license.txt',
  '--nsis-license', 'nsis.txt',
  '--makensis', 'makensis.exe',
  '--version', '0.3.1',
]

describe('installer build wrapper', () => {
  it('requires every path argument and never embeds machine-local defaults', () => {
    expect(() => parseInstallerBuildArgs(['--version', '0.3.1'])).toThrow(/missing required arguments/)
    const plan = planInstallerBuild(parseInstallerBuildArgs(ARGS))
    expect(plan.payload.args.PluginBundle).toMatch(/werden-science-bundle-0\.3\.1\.tgz$/)
    expect(plan.nsis.outfile).toMatch(/WerdenScience-Setup-0\.3\.1\.exe$/)
    expect(JSON.stringify(plan)).not.toMatch(/C:\\\\Users\\\\Docker/)
    expect(JSON.stringify(plan)).not.toMatch(/C:\\\\wi/)
  })

  it('passes exactly the mandatory New-InstallerPayload parameters', () => {
    const script = readFileSync(resolve(import.meta.dirname, '../../installer/windows/build/New-InstallerPayload.ps1'), 'utf8')
    const mandatory = [...script.matchAll(/\[Parameter\(Mandatory = \$true\)\]\[string\]\$(\w+)/g)].map(match => match[1])
    const plan = planInstallerBuild(parseInstallerBuildArgs(ARGS))
    expect(Object.keys(plan.payload.args).filter(key => key !== 'RepoRoot').sort()).toEqual(mandatory.sort())
  })

  it('accepts the pnpm-forwarded -- separator', () => {
    expect(parseInstallerBuildArgs(['--', ...ARGS]).version).toBe('0.3.1')
  })
})
