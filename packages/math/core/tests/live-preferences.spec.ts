import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'
import * as mathPlugin from '../src/index.ts'

it('reads leanCommand and lakeProjectDir dynamically from workspace preferences without restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-math-live-prefs-'))
  const ctx = new Context()
  ctx.provide('workspaceRegistry', {} as never)
  ctx.provide('sessionController', {
    state: async () => ({ running: false }),
    events: async () => ({ records: [], hasMore: false }),
  } as never)
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    const fiber = ctx.plugin(mathPlugin, {
      leanCommand: '',
      lakeProjectDir: '',
      verifyTimeoutMs: 5_000,
      maxBoardBytes: 44 * 1024,
    })
    await fiber.await()

    // Before configuring preferences: Tier 3 is unconfigured.
    expect(ctx.werdenMath.verifierOptions.leanCommand).toBe('')
    expect(ctx.werdenMath.verifierOptions.lakeProjectDir).toBe('')

    // Save preferences live (simulating Settings UI PUT /werden/api/preferences).
    const missingLakeDir = join(root, 'nonexistent-lake-proj')
    ctx.werdenWorkspace.preferences.putPreferences({
      leanCommand: '/opt/elan/bin/lake',
      lakeProjectDir: missingLakeDir,
    })

    // Live getters reflect the updated settings immediately.
    expect(ctx.werdenMath.verifierOptions.leanCommand).toBe('/opt/elan/bin/lake')
    expect(ctx.werdenMath.verifierOptions.lakeProjectDir).toBe(missingLakeDir)

    // Real verifier execution consumes the live preference and reports the missing lakeProjectDir.
    const result = await ctx.werdenMath.verifier.verify(
      { candidate: 'theorem demo : 1 + 1 = 2 := by rfl', signal: new AbortController().signal },
      new AbortController().signal,
    )
    expect(result.audit.degraded).toBe(true)
    expect(result.diagnostics.join('\n')).toContain('lakeProjectDir')

    await fiber.dispose()
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
