import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { PreferencesStore } from '../src/preferences.ts'

it('persists and validates external CLI and DigUp runtime preference fields', () => {
  const root = mkdtempSync(join(tmpdir(), 'prefs-env-fields-'))
  try {
    const store = new PreferencesStore(join(root, 'preferences.json'), join(root, 'profile.json'))
    const saved = store.putPreferences({
      leanCommand: '/opt/elan/bin/lake',
      lakeProjectDir: '/opt/lake-proj',
      tavottoCommand: '/opt/tavotto/bin/tavotto',
      claudeExecutable: '/opt/bin/claude',
      codexExecutable: '/opt/bin/codex',
      digupCommand: '/opt/bin/digup',
    })
    expect(saved).toMatchObject({
      leanCommand: '/opt/elan/bin/lake',
      lakeProjectDir: '/opt/lake-proj',
      tavottoCommand: '/opt/tavotto/bin/tavotto',
      claudeExecutable: '/opt/bin/claude',
      codexExecutable: '/opt/bin/codex',
      digupCommand: '/opt/bin/digup',
    })
    expect(store.getPreferences()).toMatchObject({
      claudeExecutable: '/opt/bin/claude',
      codexExecutable: '/opt/bin/codex',
      digupCommand: '/opt/bin/digup',
    })
    expect(() => store.putPreferences({ claudeExecutable: 123 })).toThrow()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
