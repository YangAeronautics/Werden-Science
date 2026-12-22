import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'
import * as digupPlugin from '../src/index.ts'

it('resolves digupCommand dynamically from workspace preferences', async () => {
  const root = mkdtempSync(join(tmpdir(), 'digup-live-prefs-'))
  const ctx = new Context()
  const resolved: string[] = []
  ctx.provide('subprocess' as never, {
    resolveExecutable: async (command: string) => {
      resolved.push(command)
      throw new Error(`stub:${command}`)
    },
  } as never)
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const fiber = ctx.plugin(digupPlugin, { enabled: true, executable: 'digup' })
    await fiber.await()

    const retriever = ctx.get('werdenRetriever' as never) as { speed(signal: AbortSignal): Promise<{ degraded: boolean }> }
    const expectedDefault = digupPlugin.resolveDefaultDigupExecutable('digup')
    await retriever.speed(new AbortController().signal)
    expect(resolved).toEqual([expectedDefault])

    ctx.werdenWorkspace.preferences.putPreferences({ digupCommand: '/opt/digup/bin/digup' })
    await retriever.speed(new AbortController().signal)
    expect(resolved).toEqual([expectedDefault, '/opt/digup/bin/digup'])

    await fiber.dispose()
    expect(ctx.get('werdenRetriever')).toBeUndefined()
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

it('auto-detects standard Windows and macOS DigUp install paths while honouring explicit overrides and PATH', () => {
  const winAppData = 'C:\\Home\\Alice\\AppData\\Local\\DigUp\\helper\\digup.exe'
  const winHomeFallback = 'C:\\Home\\Bob\\AppData\\Local\\DigUp\\helper\\digup.exe'
  const macApp = '/Applications/DigUp.app/Contents/MacOS/digup'
  const macHelper = '/Users/alice/Library/Application Support/DigUp/helper/digup'

  // 1. Windows LOCALAPPDATA standard path auto-detection when not on PATH
  expect(digupPlugin.resolveDefaultDigupExecutable('digup', {
    platform: 'win32',
    env: { LOCALAPPDATA: 'C:\\Home\\Alice\\AppData\\Local', PATH: 'C:\\Windows\\System32' },
    home: 'C:\\Home\\Bob',
    exists: p => p === winAppData,
  })).toBe(winAppData)

  // 2. Windows homedir AppData\Local fallback when LOCALAPPDATA is unset
  expect(digupPlugin.resolveDefaultDigupExecutable(undefined, {
    platform: 'win32',
    env: { PATH: '' },
    home: 'C:\\Home\\Bob',
    exists: p => p === winHomeFallback,
  })).toBe(winHomeFallback)

  // 3. Explicit user preference always wins over standard install path and config.executable
  expect(digupPlugin.resolveDefaultDigupExecutable('/custom/config/digup', {
    preference: '  X:\\Tools\\digup-custom.exe  ',
    platform: 'win32',
    env: { LOCALAPPDATA: 'C:\\Home\\Alice\\AppData\\Local', PATH: 'C:\\Tools' },
    home: 'C:\\Home\\Alice',
    exists: () => true,
  })).toBe('X:\\Tools\\digup-custom.exe')

  // 4. Non-default config.executable wins over auto-detection when preference is absent
  expect(digupPlugin.resolveDefaultDigupExecutable('X:\\Pinned\\digup.exe', {
    platform: 'win32',
    env: { LOCALAPPDATA: 'C:\\Home\\Alice\\AppData\\Local', PATH: '' },
    home: 'C:\\Home\\Alice',
    exists: () => true,
  })).toBe('X:\\Pinned\\digup.exe')

  // 5. Bare digup on PATH takes precedence over standard install paths
  expect(digupPlugin.resolveDefaultDigupExecutable('digup', {
    platform: 'win32',
    env: { LOCALAPPDATA: 'C:\\Home\\Alice\\AppData\\Local', PATH: 'C:\\Bin', PATHEXT: '.EXE;.CMD' },
    home: 'C:\\Home\\Alice',
    exists: p => p === 'C:\\Bin\\digup.EXE' || p === winAppData,
  })).toBe('digup')

  // 6. macOS standard app bundle and helper paths
  expect(digupPlugin.resolveDefaultDigupExecutable('digup', {
    platform: 'darwin',
    env: { PATH: '/usr/bin' },
    home: '/Users/alice',
    exists: p => p === macApp,
  })).toBe(macApp)
  expect(digupPlugin.resolveDefaultDigupExecutable('digup', {
    platform: 'darwin',
    env: { PATH: '/usr/bin' },
    home: '/Users/alice',
    exists: p => p === macHelper,
  })).toBe(macHelper)

  // 7. Degraded fallback to bare 'digup' when absent from both PATH and standard install paths
  expect(digupPlugin.resolveDefaultDigupExecutable('digup', {
    platform: 'win32',
    env: { LOCALAPPDATA: 'C:\\Home\\Alice\\AppData\\Local', PATH: 'C:\\Windows\\System32' },
    home: 'C:\\Home\\Alice',
    exists: () => false,
  })).toBe('digup')
})

function installProbeProvider(ctx: Context, mode: 'text' | 'zero' | 'wait') {
  const invocations: { argv: readonly string[]; input: string }[] = []
  let terminated = false
  let spawned!: () => void
  const started = new Promise<void>(resolve => { spawned = resolve })
  ctx.provide('subprocess' as never, {
    resolveExecutable: async (command: string) => command,
    spawn(spec: { argv: readonly string[]; stdio: { stdin: { data: string } }; signal: AbortSignal }) {
      const input = spec.stdio.stdin.data
      invocations.push({ argv: spec.argv, input })
      spawned()
      const textOnly = spec.argv.includes('--text-only')
      const handshake = { ready: true, info: { model: 'model', revision: 'rev', dtype: 'f32', runtime: 'test', dim: 768, text_only: textOnly } }
      const vectors = Buffer.alloc(768 * 4)
      if (mode === 'text') vectors.writeFloatLE(1, 0)
      const reply = { id: 1, ok: true, count: 1, dim: 768, errors: [null], vectors: vectors.toString('base64') }
      const output = [handshake, ...(mode === 'text' && !textOnly ? [] : [reply])].map(item => JSON.stringify(item)).join('\n')
      return {
        done: mode === 'wait'
          ? new Promise(resolve => spec.signal.addEventListener('abort', () => resolve({ exitCode: null }), { once: true }))
          : Promise.resolve({ exitCode: 0 }),
        collected: { stdout: { readFrom: () => ({ text: output, lossy: false }) } },
        terminate: () => { terminated = true },
        waitForExit: async () => true,
      }
    },
  } as never)
  return { invocations, started, terminated: () => terminated }
}

it.each(['text', 'zero'] as const)('validates a nonzero embedding instead of accepting a %s handshake', async mode => {
  const root = mkdtempSync(join(tmpdir(), 'digup-candidate-'))
  const ctx = new Context()
  const { invocations } = installProbeProvider(ctx, mode)
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(digupPlugin).await()
    const result = await ctx.werdenRetriever.probeExecutable('candidate.exe', new AbortController().signal)
    expect(invocations.map(x => x.argv)).toEqual([['candidate.exe', 'worker'], ['candidate.exe', 'worker', '--text-only']])
    expect(JSON.parse(invocations[0]!.input)).toMatchObject({ op: 'text', inputs: ['task: search result | query: Werden Science retrieval verification sample'] })
    expect(result).toMatchObject(mode === 'text' ? { tier: 'R1', embeddingDimensions: 768, degraded: false } : { tier: 'R0', degraded: true })
    expect(ctx.werdenWorkspace.preferences.getPreferences().digupCommand).toBeUndefined()
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

it('aborts an active candidate worker and removes the service on unload', async () => {
  const root = mkdtempSync(join(tmpdir(), 'digup-candidate-abort-'))
  const ctx = new Context()
  const provider = installProbeProvider(ctx, 'wait')
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const fiber = ctx.plugin(digupPlugin)
    await fiber.await()
    const probe = ctx.werdenRetriever.probeExecutable('candidate.exe', new AbortController().signal)
    const rejected = expect(probe).rejects.toMatchObject({ name: 'AbortError' })
    await provider.started
    await fiber.dispose()
    await rejected
    expect(provider.terminated()).toBe(true)
    expect(ctx.get('werdenRetriever')).toBeUndefined()
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
