import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { CredentialRef } from '@deepseek-ai/dsh-credentials'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'
import * as bridge from '../src/index.ts'

async function withBridgeServer(
  run: (ctx: Context, req: (route: string, init?: RequestInit) => Promise<Response>, root: string, resolvedCommands: string[]) => Promise<void>,
) {
  const root = mkdtempSync(join(tmpdir(), 'env-settings-wiring-'))
  const ctx = new Context()
  const resolvedCommands: string[] = []
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
  await listenFetchSafeServer(server)
  const req = (route: string, init: RequestInit = {}) =>
    fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/${route}`, {
      ...init,
      headers: {
        cookie: 'owner',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    })
  ctx.provide('workspaceRegistry', {} as never)
  ctx.provide('subprocess' as never, {
    resolveExecutable: async (command: string) => {
      resolvedCommands.push(command)
      throw new Error(`probed:${command}`)
    },
  } as never)
  ctx.provide('webServer', {
    register: (r: { handler: typeof handler }) => {
      handler = r.handler
      return () => {
        handler = undefined
      }
    },
  } as never)
  ctx.provide('connection', {
    fetch: { register: () => () => {} },
    admit: () => ({ peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }),
  } as never)
  ctx.provide('sessionController', {
    state: async () => ({ running: false }),
    events: async () => ({ records: [], hasMore: false }),
    modelCatalog: async () => ({
      default: { provider: 'deepseek-official', model: 'deepseek-chat' },
      routableProviders: ['deepseek-official'],
      groups: [{ id: 'deepseek-official', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] }],
      failures: [],
    }),
  } as never)
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    const fiber = ctx.plugin(bridge)
    await fiber.await()
    await run(ctx, req, root, resolvedCommands)
    await fiber.dispose()
    expect(handler).toBeUndefined()
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
}

it('propagates live environment settings to diagnostics and external CLI runtime probe without leaking secrets', async () => {
  await withBridgeServer(async (ctx, req, root, resolvedCommands) => {
    const secrets = new Map<string, string>()
    ctx.provide('credentials' as never, {
      set: async (ref: CredentialRef, value: string) => {
        secrets.set(ref, value)
      },
      unset: async (ref: CredentialRef) => {
        secrets.delete(ref)
      },
      describe: async (ref: CredentialRef) => ({ configured: secrets.has(ref), source: secrets.has(ref) ? 'file' : undefined, writable: true }),
      resolve: async (ref: CredentialRef) => {
        const value = secrets.get(ref)
        return value === undefined ? undefined : { source: 'file', value }
      },
    } as never)

    const fakeLean = join(root, 'lean-bin')
    const fakeLake = join(root, 'lake-bin')
    const fakeMineru = join(root, 'mineru-bin')
    const fakeClaude = join(root, 'claude.exe')
    const fakeCodex = join(root, 'codex.exe')
    const fakeDigup = join(root, 'digup-bin')
    for (const file of [fakeLean, fakeLake, fakeMineru, fakeClaude, fakeCodex, fakeDigup]) {
      writeFileSync(file, 'stub', 'utf8')
    }
    const lakeDir = join(root, 'lake-proj')
    writeFileSync(join(root, 'marker'), 'ok', 'utf8')

    ctx.provide('werdenMath' as never, { verifierOptions: { leanCommand: '', lakeProjectDir: '' } } as never)
    ctx.provide('werdenRetriever' as never, {
      status: async () => ({ tier: 'R0', mode: 'keyword', degraded: true, reason: 'weights missing' }),
    } as never)
    ctx.provide('werdenFigureStudio' as never, {
      status: async () => ({ state: 'stopped', installed: false, version: null, degraded: false, reason: '未启动', installSpec: 'tavotto[worker]==0.21.3' }),
    } as never)

    // Store a secret via settings/engines and verify no plaintext leaks.
    const keyRes = await req('settings/engines', { method: 'PUT', body: JSON.stringify({ mineruApiKey: 'sk-super-secret-value' }) })
    expect(keyRes.status).toBe(200)
    const keyJson = await keyRes.text()
    expect(keyJson).not.toContain('sk-super-secret-value')
    expect(JSON.parse(keyJson)).toMatchObject({ mineruApiKey: { source: 'file', configured: true, writable: true } })
    expect(secrets.get('MINERU_API_KEY')).toBe('sk-super-secret-value')
    expect(JSON.parse(keyJson).visionApiKey.configured).toBe(false)

    // Configure environment settings via PUT /werden/api/preferences.
    const putRes = await req('preferences', {
      method: 'PUT',
      body: JSON.stringify({
        localMineruCommand: fakeMineru,
        pythonCommand: '/opt/custom/python3',
        visionEndpoint: 'https://vision.internal.test/v1',
        scholarMailto: 'researcher@lab.edu',
        maxSearchResults: 35,
        leanCommand: fakeLake,
        lakeProjectDir: lakeDir,
        tavottoCommand: '/opt/tavotto/bin/tavotto',
        claudeExecutable: fakeClaude,
        codexExecutable: fakeCodex,
        digupCommand: fakeDigup,
      }),
    })
    expect(putRes.status).toBe(200)

    // GET /werden/api/settings/engines returns all non-secret environment fields cleanly.
    const enginesBody = await (await req('settings/engines')).json() as Record<string, unknown>
    expect(enginesBody).toMatchObject({
      localMineruCommand: fakeMineru,
      pythonCommand: '/opt/custom/python3',
      visionEndpoint: 'https://vision.internal.test/v1',
      scholarMailto: 'researcher@lab.edu',
      maxSearchResults: 35,
      leanCommand: fakeLake,
      lakeProjectDir: lakeDir,
      tavottoCommand: '/opt/tavotto/bin/tavotto',
      claudeExecutable: fakeClaude,
      codexExecutable: fakeCodex,
      digupCommand: fakeDigup,
    })
    expect(JSON.stringify(enginesBody)).not.toContain('sk-super-secret-value')

    // A nonexistent Lake directory is invalid; plain-text CLI stubs are not verification evidence.
    const diagnostics = async () => {
      const response = await req('diagnostics')
      expect(response.status).toBe(200)
      return await response.json() as { degraded: boolean; reason: string; checks: Array<{ id: string; status: string; summary: string; details?: string[] }> }
    }
    const diag1 = await diagnostics()
    expect(JSON.stringify(diag1)).not.toContain('sk-super-secret-value')
    expect(diag1.checks.find(c => c.id === 'math')).toMatchObject({ status: 'failed', summary: 'Lake 目录不存在' })
    expect(diag1.checks.find(c => c.id === 'external-cli')).toMatchObject({
      status: 'missing', summary: 'Claude Code、Codex CLI 已配置，尚未验证',
      details: expect.arrayContaining([expect.stringContaining(`${fakeClaude}（文件存在，尚未验证）`), expect.stringContaining(`${fakeCodex}（文件存在，尚未验证）`)]),
    })
    expect(diag1.degraded).toBe(true)
    expect(diag1.reason).toContain('外部 CLI 运行时')
    const mineru = diag1.checks.find(c => c.id === 'mineru')
    expect(mineru).toMatchObject({ status: 'missing', summary: '密钥已配置，云端解析未验证' })
    expect(mineru?.details?.join('\n')).toContain('已退役的本地解析设置不生效')
    expect(mineru?.details?.join('\n')).not.toContain(fakeMineru)
    expect(diag1.checks.find(c => c.id === 'vision')?.details?.join('\n')).toContain('https://vision.internal.test/v1')
    expect(diag1.checks.find(c => c.id === 'digup')?.details?.join('\n')).toContain(fakeDigup)
    expect(diag1.checks.find(c => c.id === 'tavotto')?.details?.join('\n')).toContain('/opt/tavotto/bin/tavotto')

    const putPrefs = async (patch: Record<string, string>) => {
      const response = await req('preferences', { method: 'PUT', body: JSON.stringify(patch) })
      expect(response.status).toBe(200)
    }
    mkdirSync(lakeDir)
    const diag2 = await diagnostics()
    expect(diag2.checks.find(c => c.id === 'math')).toMatchObject({
      status: 'missing', summary: 'Tier 3 已配置，尚未验证',
      details: expect.arrayContaining([expect.stringContaining('目录存在，尚未验证工程'), expect.stringContaining('lake env lean')]),
    })
    expect(diag2.reason).toContain('Lean 4 形式化内核')

    await putPrefs({ leanCommand: fakeLean, lakeProjectDir: '' })
    expect((await diagnostics()).checks.find(c => c.id === 'math')).toMatchObject({
      status: 'missing', summary: 'Tier 3 已配置，尚未验证',
      details: expect.arrayContaining([expect.stringContaining('直接运行 Lean'), expect.stringContaining('独立 Lean 不需要')]),
    })

    await putPrefs({ leanCommand: '', lakeProjectDir: lakeDir })
    expect((await diagnostics()).checks.find(c => c.id === 'math')).toMatchObject({
      status: 'missing', summary: 'Tier 3 已配置，尚未验证',
      details: expect.arrayContaining([expect.stringContaining('lake（命令名'), expect.stringContaining('lake env lean')]),
    })

    await putPrefs({ leanCommand: join(root, 'missing-lean'), lakeProjectDir: '', claudeExecutable: join(root, 'missing-claude.exe'), codexExecutable: lakeDir })
    const badPaths = await diagnostics()
    expect(badPaths.checks.find(c => c.id === 'math')).toMatchObject({ status: 'failed', summary: 'Lean 路径不存在' })
    expect(badPaths.checks.find(c => c.id === 'external-cli')).toMatchObject({ status: 'failed', summary: 'Claude Code 路径不存在；Codex CLI 路径不是普通文件' })

    await putPrefs({ leanCommand: fakeLake, lakeProjectDir: fakeLean, claudeExecutable: fakeClaude, codexExecutable: fakeCodex })
    expect((await diagnostics()).checks.find(c => c.id === 'math')).toMatchObject({ status: 'failed', summary: 'Lake 路径不是目录' })
    expect(resolvedCommands).toEqual([]) // GET never asks the host to resolve or probe these programs.

    // The explicitly invoked runtime probes still read live configuration.
    await expect(ctx.werdenAgents.delegation.readiness('claude-code')).resolves.toMatchObject({ available: false, degraded: true })
    await expect(ctx.werdenAgents.delegation.readiness('codex')).resolves.toMatchObject({ available: false, degraded: true })
    expect(resolvedCommands).toEqual([fakeClaude, fakeCodex])
  })
})
