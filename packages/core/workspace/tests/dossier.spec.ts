import { Context } from '@deepseek-ai/cordis'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import * as workspace from '../src/index.ts'

it('requires explicit profile confirmation and retains 20 previous confirmations across restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-profile-'))
  let ctx = new Context()
  try {
    await ctx.plugin(workspace, {dataRoot: root}).await()
    const dossier = ctx.werdenWorkspace.dossier
    for (let i = 0; i < 22; i++) {
      const draft = dossier.saveDraft(`profile ${i}`, 2 * i)
      expect(draft.confirmed?.text ?? null).toBe(i ? `profile ${i - 1}` : null)
      expect(() => dossier.confirm(2 * i)).toThrow('重新读取')
      dossier.confirm(draft.revision)
    }
    await ctx.fiber.dispose()
    ctx = new Context()
    await ctx.plugin(workspace, {dataRoot: root}).await()
    const state = ctx.werdenWorkspace.dossier.read()
    expect(state.confirmed?.text).toBe('profile 21')
    expect(state.history.map(v => v.text)).toEqual(Array.from({length:20}, (_, i) => `profile ${20 - i}`))
    expect(state.draft).toBeNull()
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, {recursive:true, force:true})
  }
})
