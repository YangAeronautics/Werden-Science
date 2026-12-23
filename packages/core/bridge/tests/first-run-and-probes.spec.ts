import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DossierStore } from '@werden-science/dsh-workspace'
import { FirstRunStore, PreferencesStore } from '@werden-science/dsh-workspace'
import { handleFirstRunRoute } from '../src/first-run-routes.ts'
import { probeMathLean, probePythonOcr, probeVisionEndpoint } from '../src/tool-probes.ts'
import { RuntimeBootstrapController } from '../src/runtime-bootstrap.ts'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function fakeWorkspace() {
  const dir = mkdtempSync(join(tmpdir(), 'werden-bridge-fr-'))
  dirs.push(dir)
  const dossierDir = join(dir, 'dossier')
  mkdirSync(dossierDir, { recursive: true })
  return {
    dir,
    firstRun: new FirstRunStore(join(dir, 'first-run.json')),
    dossier: new DossierStore(dossierDir),
    preferences: new PreferencesStore(join(dir, 'preferences.json'), join(dir, 'profile.json')),
    pathFor: () => dir,
  }
}

describe('first-run routes, tool probes, and runtime bootstrap queue', () => {
  it('persists profile confirmation into ws.dossier and basic profile', async () => {
    const ws = fakeWorkspace()
    const ctx = { get: () => undefined } as never
    const ac = new AbortController()

    const res = (await handleFirstRunRoute(
      ctx,
      ws as never,
      undefined,
      'first-run/profile/confirm',
      'POST',
      async () => ({
        answers: { background: '研二', fields: '空气动力学, 机器学习', goals: '完成毕业论文实验' },
        extras: { summary: '聚焦高精度流场代理模型' },
      }),
      ac.signal,
    )) as { dossierRevision: number | null; summary: { profileConfirmed: boolean } }

    expect(res.summary.profileConfirmed).toBe(true)
    expect(res.dossierRevision).toBeGreaterThan(0)
    expect(ws.dossier.read().confirmed?.text).toContain('聚焦高精度流场代理模型')
    expect(ws.preferences.getProfile().role).toBe('研二')
    expect(ws.preferences.getProfile().interests).toEqual(['空气动力学', '机器学习'])
  })

  it('handles vision, python, and lean probes gracefully when unconfigured or invalid', async () => {
    const ws = fakeWorkspace()
    const ctx = { get: () => undefined } as never
    const ac = new AbortController()

    const visionEmpty = await probeVisionEndpoint(ctx, ws as never, {}, ac.signal)
    expect(visionEmpty.ready).toBe(false)
    expect(visionEmpty.degraded).toBe(true)

    const visionBadUrl = await probeVisionEndpoint(ctx, ws as never, { endpoint: 'ftp://invalid' }, ac.signal)
    expect(visionBadUrl.ready).toBe(false)
    expect(visionBadUrl.code).toBe('VISION_INVALID_URL')

    const leanMissing = await probeMathLean(ws as never, { leanCommand: join(ws.dir, 'nonexistent-lean-bin') }, ac.signal)
    expect(leanMissing.ready).toBe(false)
    expect(leanMissing.code).toBe('LEAN_EXEC_FAILED')

    const pyMissing = await probePythonOcr(ctx, ws as never, { pythonCommand: join(ws.dir, 'nonexistent-py') }, ac.signal)
    expect(pyMissing.ready).toBe(false)
    expect(pyMissing.code).toBe('PYTHON_EXEC_FAILED')
  })

  it('recognizes DSH host native multimodal model (deepseek-flash) in probeVisionEndpoint without external VLM key', async () => {
    const ws = fakeWorkspace()
    const ctx = { get: () => undefined } as never
    const ac = new AbortController()
    const host = {
      modelCatalog: async () => ({
        default: { provider: 'deepseek-official', model: 'deepseek-reasoner', reasoningEffort: 'high' },
        routableProviders: ['deepseek-official'],
        groups: [
          {
            id: 'deepseek-official',
            name: 'DeepSeek',
            models: [
              { id: 'deepseek-reasoner', name: 'DeepSeek-Chat', inputModalities: ['text'] },
              { id: 'deepseek-flash', name: 'DeepSeek-Chat', inputModalities: ['text', 'image'] },
            ],
          },
        ],
        failures: [],
      }),
    }

    const res = await probeVisionEndpoint(ctx, ws as never, {}, ac.signal, host)
    expect(res.ready).toBe(true)
    expect(res.degraded).toBe(false)
    expect(res.code).toBe('HOST_NATIVE_VISION')
    expect(res.detail).toContain('DeepSeek-Chat')

    // Unauthenticated werden-cloud must NOT be reported as ready native vision
    const unauthCtx = {
      get: (name: string) =>
        name === 'werdenAccount'
          ? { providerId: 'werden-cloud', getSnapshotSummary: async () => ({ status: 'signed_out' }) }
          : undefined,
    } as never
    const cloudOnlyHost = {
      modelCatalog: async () => ({
        default: { provider: 'werden-cloud', model: 'gemini-4-neon' },
        routableProviders: ['werden-cloud'],
        groups: [
          {
            id: 'werden-cloud',
            name: 'Werden 云',
            models: [{ id: 'gemini-4-neon', name: 'Gemini 4 Neon', inputModalities: ['text', 'image'] }],
          },
        ],
        failures: [],
      }),
    }
    const unauthRes = await probeVisionEndpoint(unauthCtx, ws as never, {}, ac.signal, cloudOnlyHost)
    expect(unauthRes.ready).toBe(false)
  })

  it('uses ctx.modelController.catalog for native vision when sessionController no longer exposes modelCatalog', async () => {
    const ws = fakeWorkspace()
    const ac = new AbortController()
    const ctx = {
      get: (name: string) =>
        name === 'modelController'
          ? {
              catalog: async () => ({
                default: { provider: 'deepseek-official', model: 'deepseek-reasoner' },
                routableProviders: ['deepseek-official'],
                groups: [
                  {
                    id: 'deepseek-official',
                    name: 'DeepSeek',
                    models: [
                      { id: 'deepseek-flash', name: 'DeepSeek-Chat', inputModalities: ['text', 'image'] },
                    ],
                  },
                ],
                failures: [],
              }),
            }
          : undefined,
    } as never
    const res = await probeVisionEndpoint(ctx, ws as never, {}, ac.signal, {})
    expect(res).toMatchObject({ ready: true, degraded: false, code: 'HOST_NATIVE_VISION' })
    expect(res.detail).toContain('DeepSeek-Chat')
  })

  it('returns UI-compatible bullets/summary/additions for profile/assist and auto-lowers reasoning effort', async () => {
    const ws = fakeWorkspace()
    const seenSelections: Array<Record<string, unknown>> = []
    const ctx = {
      get: (name: string) =>
        name === 'llm'
          ? {
              prepareCall: async (sel: Record<string, unknown>) => {
                seenSelections.push(sel)
                const isJson = seenSelections.length >= 3
                return {
                  config: sel,
                  stream: async function* () {
                    yield {
                      type: 'text-delta',
                      text: isJson
                        ? '{"fields":["长上下文推理","KV Cache 压缩"]}'
                        : '- 聚焦长上下文推理\n- 熟悉 PyTorch 复现',
                    }
                    yield { type: 'finish', reason: { kind: 'stop' } }
                  },
                }
              },
            }
          : undefined,
    } as never
    const host = {
      modelCatalog: async () => ({
        default: { provider: 'deepseek-official', model: 'deepseek-reasoner', reasoningEffort: 'high' },
        routableProviders: ['deepseek-official'],
        groups: [
          {
            id: 'deepseek-official',
            name: 'DeepSeek',
            models: [
              {
                id: 'deepseek-reasoner',
                name: 'DeepSeek-Chat',
                reasoning: { efforts: [{ id: 'off', name: '关闭' }, { id: 'high', name: '高' }], defaultEffort: 'high' },
              },
            ],
          },
        ],
        failures: [],
      }),
    }
    const ac = new AbortController()

    const polished = (await handleFirstRunRoute(
      ctx,
      ws as never,
      host,
      'first-run/profile/assist',
      'POST',
      async () => ({ input: { kind: 'polish', section: 'background', text: '我做长上下文推理和 PyTorch 复现' } }),
      ac.signal,
    )) as { kind: string; bullets: string[]; text: string }
    expect(polished.kind).toBe('polish')
    expect(polished.bullets).toEqual(['聚焦长上下文推理', '熟悉 PyTorch 复现'])
    expect(seenSelections[0]?.reasoningEffort).toBe('off')

    const summarized = (await handleFirstRunRoute(
      ctx,
      ws as never,
      host,
      'first-run/profile/assist',
      'POST',
      async () => ({ input: { kind: 'summary', answers: { background: { selected: ['博士生'], lines: [] } } } }),
      ac.signal,
    )) as { kind: string; summary: string; text: string }
    expect(summarized.kind).toBe('summary')
    expect(summarized.summary).toBeTruthy()

    const organized = (await handleFirstRunRoute(
      ctx,
      ws as never,
      host,
      'first-run/profile/assist',
      'POST',
      async () => ({
        input: {
          kind: 'organize',
          answers: { background: { selected: ['博士生'], lines: [] } },
          followups: [{ question: '研究方向', answer: '长上下文推理与 KV Cache 压缩' }],
        },
      }),
      ac.signal,
    )) as { kind: string; additions: Record<string, string[]>; answers: Record<string, string> }
    expect(organized.kind).toBe('organize')
    expect(organized.additions.fields).toEqual(['长上下文推理', 'KV Cache 压缩'])
  })

  it('queues explicit only-item bootstrap requests instead of dropping them while startup scan is running', async () => {
    const ws = fakeWorkspace()
    const seen: Array<{ item: string; autoDownload: boolean }> = []
    let releaseFirst!: () => void
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve })

    const controller = new RuntimeBootstrapController(
      { get: () => undefined } as never,
      ws as never,
      {
        python: async (_d, _c, autoDownload) => {
          seen.push({ item: 'python', autoDownload })
          await firstGate
          return { path: '/usr/bin/python3', downloaded: false, detail: 'ok' }
        },
        digup: async () => ({ path: null, downloaded: false, detail: 'missing' }),
        npmCli: async () => ({ path: null, downloaded: false, detail: 'missing' }),
        lean: async (_d, _c, autoDownload) => {
          seen.push({ item: 'lean', autoDownload })
          return autoDownload
            ? { path: '/elan/bin/lean', downloaded: true, detail: 'lean ok' }
            : { path: null, downloaded: false, detail: 'missing' }
        },
      },
    )

    controller.trigger({ autoDownload: false })
    controller.trigger({ autoDownload: true, only: ['lean'] })
    releaseFirst()
    await controller.waitForIdle()
    // Wait a tick for the queued follow-up run to finish too
    await controller.waitForIdle()

    expect(seen.some(entry => entry.item === 'lean' && entry.autoDownload === true)).toBe(true)
    await controller.dispose()
  })

  it('accepts Agent-UI multi-select profile drafts and validates assist error boundaries', async () => {
    const ws = fakeWorkspace()
    const ctx = { get: () => undefined } as never
    const ac = new AbortController()

    const draftRes = (await handleFirstRunRoute(
      ctx,
      ws as never,
      undefined,
      'first-run/profile/draft',
      'PUT',
      async () => ({
        answers: { background: { selected: ['博士研究生'], lines: ['固态电解质筛选'] } },
        nextStep: 'fields',
        extras: { followups: [{ question: '常用语言？', answer: 'Python + PyTorch' }] },
      }),
      ac.signal,
    )) as { state: { draftAnswers: Record<string, string>; draftExtras: { followups?: Record<string, string> } } }

    expect(draftRes.state.draftAnswers.background).toBe('博士研究生\n固态电解质筛选')
    expect(draftRes.state.draftExtras.followups).toEqual({ '常用语言？': 'Python + PyTorch' })

    await expect(
      handleFirstRunRoute(
        ctx,
        ws as never,
        undefined,
        'first-run/profile/assist',
        'POST',
        async () => ({ input: { kind: 'polish', section: '研究背景', text: '   ' } }),
        ac.signal,
      ),
    ).rejects.toThrow(/请先填写内容再润色/)
  })
})
