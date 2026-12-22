// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { MINERU_OFFICIAL_API_KEY_URL, type BridgeFirstRunRecord } from '@werden-science/dsh-contracts'
import {
  deserializeProfileAnswers,
  deserializeProfileExtras,
  serializeProfileAnswers,
  serializeProfileExtras,
  useFirstRunFlow,
  type UseFirstRunFlowOptions,
} from '../src/client/use-first-run-flow.tsx'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const roots = new Set<ReturnType<typeof createRoot>>()

afterEach(() => {
  act(() => roots.forEach(root => root.unmount()))
  roots.clear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

async function settle(ms = 30) {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms))
  })
}

const INITIAL_RECORD: BridgeFirstRunRecord = {
  completed: false,
  deferred: false,
  lastStage: 'showcase',
  completedAt: null,
  deferredAt: null,
  profileConfirmed: false,
  profileStep: 'background',
  draftAnswers: {},
  draftExtras: {},
  confirmedAnswers: {},
  confirmedExtras: {},
  updatedAt: 1700000000000,
}

it('opens automatically on first run with zero topics, wires real probe/defer routes, and cleans up on unmount', async () => {
  const calls: Array<{ url: string; method: string; body?: string }> = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const method = (init?.method ?? 'GET').toUpperCase()
    calls.push({ url, method, ...(typeof init?.body === 'string' ? { body: init.body } : {}) })

    if (url.endsWith('/werden/api/first-run') && method === 'GET') {
      return new Response(JSON.stringify({ state: INITIAL_RECORD }), { status: 200 })
    }
    if (url.endsWith('/werden/api/first-run') && method === 'PUT') {
      const patch = init?.body ? (JSON.parse(String(init.body)) as Partial<BridgeFirstRunRecord>) : {}
      return new Response(JSON.stringify({ state: { ...INITIAL_RECORD, ...patch } }), { status: 200 })
    }
    if (url.endsWith('/werden/api/settings/python/probe') && method === 'POST') {
      return new Response(JSON.stringify({ ready: true, detail: 'Python 3.12 就绪' }), { status: 200 })
    }
    if (url.endsWith('/werden/api/institutions/probe') && method === 'POST') {
      return new Response(
        JSON.stringify({
          available: true,
          degraded: false,
          sessionAuthenticated: true,
          channels: [
            { id: 'institutional', category: 'institutional', status: 'ready', summary: 'CARSI 畅通' },
            { id: 'openalex', category: 'oa', status: 'ready', summary: 'OpenAlex 畅通' },
          ],
        }),
        { status: 200 },
      )
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  })

  let latest: ReturnType<typeof useFirstRunFlow> | null = null
  const trigger = vi.fn(async () => {})
  const options: UseFirstRunFlowOptions = {
    enabled: true,
    topicsCount: 0,
    snapshotFirstRun: INITIAL_RECORD,
    modelCatalog: null,
    loadingModels: false,
    modelCatalogError: null,
    onReloadModels: vi.fn(),
    onSaveDefaultModel: vi.fn(async () => ({})),
    runtimeBootstrap: { status: null, trigger },
    onRefreshWorkspace: vi.fn(),
    onTopicCreated: vi.fn(),
  }

  function Harness() {
    latest = useFirstRunFlow(options)
    return createElement('div', { 'data-open': String(latest.open), 'data-media': latest.mediaBaseUrl })
  }

  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.add(root)

  await act(async () => {
    root.render(createElement(Harness))
  })
  await settle()

  expect(latest).not.toBeNull()
  expect(latest!.open).toBe(true)
  expect(Array.isArray(latest!.setup.settings)).toBe(true)
  expect(latest!.mediaBaseUrl).toBe('/werden/api/onboarding-media')
  expect(latest!.mineruKeyUrl).toBe(MINERU_OFFICIAL_API_KEY_URL)

  const pyRes = await latest!.onProbeTool('pdf-ocr')
  expect(pyRes.ready).toBe(true)
  expect(pyRes.detail).toContain('Python 3.12')

  const instRes = await latest!.onProbeInstitution({ method: 'carsi', schoolId: '清华大学' })
  expect(instRes.ok).toBe(true)
  expect(instRes.fingerprint).toContain('清华大学')

  await act(async () => {
    await latest!.onDefer()
  })
  await settle()
  expect(latest!.open).toBe(false)
  expect(calls.some(c => c.url.endsWith('/werden/api/first-run') && c.method === 'PUT' && c.body?.includes('"deferred":true'))).toBe(true)

  act(() => root.unmount())
  roots.delete(root)
  expect(host.childElementCount).toBe(0)
})

it('rolls back invalid MinerU token, persists local-text mode, validates SSH policy, rolls back cancelled ScanSci toggle, and hydrates draft answers', async () => {
  const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = []
  let mineruConfigured = false
  let interactiveAllowed = false

  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const method = (init?.method ?? 'GET').toUpperCase()
    const body = typeof init?.body === 'string' && init.body ? (JSON.parse(init.body) as Record<string, unknown>) : undefined
    calls.push({ url, method, ...(body ? { body } : {}) })

    if (url.endsWith('/werden/api/first-run') && method === 'GET') {
      return new Response(
        JSON.stringify({
          state: {
            ...INITIAL_RECORD,
            draftAnswers: { background: '博士生\n系统方向' },
            draftExtras: { summary: '系统研究者', followups: { '常用框架？': 'PyTorch' } },
          },
        }),
        { status: 200 },
      )
    }
    if (url.endsWith('/werden/api/settings/engines') && method === 'GET') {
      return new Response(JSON.stringify({ mineruApiKey: { configured: mineruConfigured } }), { status: 200 })
    }
    if (url.endsWith('/werden/api/settings/engines') && method === 'PUT') {
      if (body && 'mineruApiKey' in body) mineruConfigured = Boolean(body.mineruApiKey)
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    if (url.endsWith('/werden/api/settings/mineru/test') && method === 'POST') {
      return new Response(JSON.stringify({ verified: false, reason: 'MINERU_AUTH' }), { status: 200 })
    }
    if (url.endsWith('/werden/api/compute-targets') && method === 'POST') {
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    if (url.endsWith('/werden/api/compute-targets/default-ssh/preflight') && method === 'POST') {
      return new Response(JSON.stringify({ reachable: false, error: 'Host unreachable' }), { status: 200 })
    }
    if (url.endsWith('/werden/api/preferences') && method === 'GET') {
      return new Response(JSON.stringify({ institutionAllowInteractive: interactiveAllowed }), { status: 200 })
    }
    if (url.endsWith('/werden/api/preferences') && method === 'PUT') {
      if (typeof body?.institutionAllowInteractive === 'boolean') interactiveAllowed = body.institutionAllowInteractive
      return new Response(JSON.stringify({ institutionAllowInteractive: interactiveAllowed }), { status: 200 })
    }
    if (url.endsWith('/werden/api/institutions/login') && method === 'POST') {
      return new Response(
        JSON.stringify({ available: true, session: { authenticated: false, loginState: 'cancelled', lastErrorSummary: '用户取消了登录' } }),
        { status: 200 },
      )
    }
    if (url.endsWith('/werden/api/source-catalog/search') && method === 'POST') {
      return new Response(JSON.stringify({ items: [{ id: 'sess-1', title: '历史会话 A' }] }), { status: 200 })
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  })

  let latest: ReturnType<typeof useFirstRunFlow> | null = null
  const trigger = vi.fn(async () => {})
  const options: UseFirstRunFlowOptions = {
    enabled: true,
    topicsCount: 0,
    snapshotFirstRun: INITIAL_RECORD,
    modelCatalog: null,
    loadingModels: false,
    modelCatalogError: null,
    onReloadModels: vi.fn(),
    onSaveDefaultModel: vi.fn(async () => ({})),
    runtimeBootstrap: { status: null, trigger },
    onRefreshWorkspace: vi.fn(),
    onTopicCreated: vi.fn(),
  }

  function Harness() {
    latest = useFirstRunFlow(options)
    return createElement('div')
  }

  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.add(root)
  await act(async () => root.render(createElement(Harness)))
  await settle()

  // Hydrated profile answers & followups match UI schema
  expect(latest!.setup.answers?.background).toEqual({ selected: [], lines: ['博士生', '系统方向'] })
  expect(latest!.setup.extras?.followups).toEqual([{ question: '常用框架？', answer: 'PyTorch' }])

  // MinerU bad token rolls back instead of leaving dirty credential
  await expect(latest!.onSaveStrategy('parse', 'mineru-cloud', 'bad-token')).rejects.toThrow(/无效或已过期/)
  expect(mineruConfigured).toBe(false)

  // local-text persists mineruChannel: 'text-only'
  await latest!.onSaveStrategy('parse', 'local-text')
  expect(calls.some(c => c.url.endsWith('/werden/api/settings/engines') && c.body?.mineruChannel === 'text-only')).toBe(true)

  // SSH rejects bad alias cleanly without throwing and sends policy + absolute path on valid alias
  const badAlias = await latest!.onProbeTool('compute-ssh', { path: 'user@bad-host' })
  expect(badAlias.ready).toBe(false)
  expect(badAlias.detail).toContain('不支持 user@host')
  const validAlias = await latest!.onProbeTool('compute-ssh', { path: 'lab-gpu' })
  expect(validAlias.ready).toBe(false)
  const sshCall = calls.find(c => c.url.endsWith('/werden/api/compute-targets'))
  expect(sshCall?.body?.remoteBaseDir).toBe('/tmp/werden-runs')
  expect(sshCall?.body?.policy).toEqual({ maxGpus: 1, maxWalltimeMinutes: 120, allowedWorkDirs: ['/tmp/werden-runs'] })

  // Cancelled ScanSci login rolls back institutionAllowInteractive
  const loginRes = await latest!.onStartInstitutionLogin({ method: 'webvpn', schoolId: '清华大学' })
  expect(loginRes.ok).toBe(false)
  expect(interactiveAllowed).toBe(false)

  // onPickSession sends clean { query: '' } without disallowed kind field
  const picked = await latest!.onPickSession()
  expect(picked?.id).toBe('sess-1')
  const searchCall = calls.find(c => c.url.endsWith('/werden/api/source-catalog/search'))
  expect(searchCall?.body).toEqual({ query: '' })

  act(() => root.unmount())
  roots.delete(root)
})

it('round-trips multi-select ResearchProfileAnswers and followups between Agent-UI and BridgeFirstRunRecord', () => {
  const uiAnswers = {
    background: { selected: ['博士研究生'], lines: ['聚焦钙钛矿与固态电池'] },
  }
  const wireAnswers = serializeProfileAnswers(uiAnswers)
  expect(wireAnswers).toEqual({ background: '博士研究生\n聚焦钙钛矿与固态电池' })
  const restored = deserializeProfileAnswers(wireAnswers)
  expect(restored.background).toEqual({
    selected: ['博士研究生'],
    lines: ['聚焦钙钛矿与固态电池'],
  })

  const wireExtras = serializeProfileExtras({
    summary: '材料计算与主动学习',
    followups: [{ question: '算力条件？', answer: '单卡 4090' }],
  })
  expect(wireExtras).toEqual({
    summary: '材料计算与主动学习',
    followups: { '算力条件？': '单卡 4090' },
  })
  expect(deserializeProfileExtras(wireExtras)).toEqual({
    summary: '材料计算与主动学习',
    followups: [{ question: '算力条件？', answer: '单卡 4090' }],
  })
})

it('keeps selected sources, surfaces intake failures and retries a committed topic without duplicating it', async () => {
  const calls: { path: string; body: Record<string, unknown> }[] = []
  let failPatch = true
  let ready = false
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const path = String(url).replace('/werden/api/', '')
    calls.push({ path, body: JSON.parse(String(init?.body ?? '{}')) })
    if (path === 'first-run') return Response.json({ state: INITIAL_RECORD })
    if (path === 'intake/drafts') return Response.json({ id: 'd1', revision: 1 })
    if (path.endsWith('/folders/pick')) return Response.json({ kind: 'native', folder: { id:'f1', title:'论文', kind:'folder', readable:true } })
    if (path === 'intake/drafts/d1') return failPatch
      ? Response.json({ code:'PLUGIN_ABSENT', message:'来源插件未启用' }, {status:503})
      : Response.json({ id:'d1', revision:2, sources:[{ id:'f1' }, { id:'s1' }] })
    if (path.endsWith('/commit')) return Response.json({ topicId:'topic', sessionId:'session', sessionReady:ready, reason:ready ? null : 'SESSION_OPEN_FAILED' })
    throw new Error(`意外请求 ${path}`)
  })
  const created = vi.fn()
  let flow!: ReturnType<typeof useFirstRunFlow>
  function Harness() {
    flow = useFirstRunFlow({enabled:true, topicsCount:0, snapshotFirstRun:INITIAL_RECORD, modelCatalog:null,
      loadingModels:false, modelCatalogError:null, onReloadModels:vi.fn(), onSaveDefaultModel:vi.fn(),
      runtimeBootstrap:{status:null,trigger:vi.fn()},onRefreshWorkspace:vi.fn(),onTopicCreated:created})
    return null
  }
  const root = createRoot(document.createElement('div'))
  roots.add(root)
  await act(async () => root.render(createElement(Harness)))
  let folder: Awaited<ReturnType<typeof flow.onPickFolder>> = null
  await act(async () => { folder = await flow.onPickFolder() })
  expect(folder).toEqual({id:'f1',label:'论文'})
  const draft = { title:'测试', coreQuestion:'问题', subject:'样本', goal:'复核', folders:['论文'], sessions:['历史'],
    folderRefs:[folder!], sessionRefs:[{id:'s1',label:'历史',ticket:'pinned'}] }
  const submit = async () => act(async () => { await flow.onCreateTopic(draft); await flow.setup.onFinish() })
  await submit()
  expect(flow.topicError).toContain('来源插件未启用')
  expect(flow.open).toBe(true)
  expect(created).not.toHaveBeenCalled()
  expect(calls.some(c => c.path === 'topics' || c.path.endsWith('/commit'))).toBe(false)
  expect(calls.find(c => c.path === 'intake/drafts/d1')?.body).toMatchObject({sourceIds:['f1','s1'], tickets:{s1:'pinned'}, expectedRevision:1})
  failPatch = false
  await submit()
  expect(flow.topicError).toContain('课题已保存')
  expect(created).not.toHaveBeenCalled()
  ready = true
  await submit()
  expect(flow.topicError).toBe('')
  expect(created).toHaveBeenCalledExactlyOnceWith('topic','session')
  const commits = calls.filter(c => c.path.endsWith('/commit'))
  expect(commits).toHaveLength(2)
  expect(commits[0]?.body).toMatchObject({requestId:expect.any(String),expectedRevision:2})
  expect(commits[1]?.body).toEqual(commits[0]?.body)
  expect(calls.filter(c => c.path === 'intake/drafts')).toHaveLength(1)
  expect(calls.some(c => c.path === 'topics')).toBe(false)
})
