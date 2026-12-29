import { describe, expect, it } from 'vitest'
import { archiveSpec, parseInstallInstructionsArgs, renderInstallInstructions } from '../install-instructions.mjs'
import { isUpdatableSpec } from '../update-acceptance.mjs'

describe('install instructions', () => {
  it('uses the updatable GitHub archive on every path', () => {
    const rendered = renderInstallInstructions('0.3.1', '>=0.3.0-rc.1')
    expect(isUpdatableSpec(rendered.spec, '0.3.1')).toBe(true)
    for (const text of [rendered.webCli, rendered.desktopCli, rendered.webPrompt, rendered.desktopPrompt]) {
      expect(text).toContain(rendered.spec)
    }
    expect(rendered.webCli).toContain('--profile web')
    expect(rendered.desktopCli).toContain('--profile desktop')
  })

  it('keeps the safety rules in both prompts', () => {
    const { webPrompt, desktopPrompt } = renderInstallInstructions('0.3.1', '>=0.3.0-rc.1')
    for (const prompt of [webPrompt, desktopPrompt]) {
      expect(prompt).toContain('>=0.3.0-rc.1')
      expect(prompt).toContain('set_version_exemption')
      expect(prompt).toContain('allow-version')
      expect(prompt).toContain('科研工作台')
      expect(prompt).toContain('回滚')
    }
    expect(desktopPrompt).toContain('install_bundle')
  })

  it('rejects prerelease versions and missing arguments', () => {
    expect(() => archiveSpec('0.3.1-next.20261229')).toThrow(/not a Stable version/)
    expect(() => parseInstallInstructionsArgs(['--version', '0.3.1'])).toThrow(/required/)
  })
})
