// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'

const roots: ReturnType<typeof createRoot>[] = []
function renderHook<T>(fn: () => T) {
  const root = createRoot(document.createElement('div'))
  roots.push(root)
  const result = {} as { current: T }
  function Harness() { result.current = fn(); return null }
  act(() => root.render(createElement(Harness)))
  return { result, unmount: () => { roots.splice(roots.indexOf(root), 1); act(() => root.unmount()) } }
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useLibraryEngines } from '../src/client/use-library-engines.ts'

const catalog = { default: { provider: 'deepseek-official', model: 'deepseek-chat' }, routableProviders: ['deepseek-official'], groups: [{ id: 'deepseek-official', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek' }] }] }
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })

afterEach(() => { act(() => roots.splice(0).forEach(root => root.unmount())); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('useLibraryEngines', () => {
  it('loads safe settings and queue, maps sentence/metric data, controls queue and aborts on unmount', async () => {
    const requests: Array<{ route: string; method: string }> = []
    const signals: AbortSignal[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const route = String(input).split('/werden/api/')[1] ?? ''
      requests.push({ route, method: init?.method ?? 'GET' })
      if (init?.signal) signals.push(init.signal)
      if (route === 'settings/engines') return json({ mineruApiKey: { configured: true }, autoIngest: true, allowCloudUpload: false, mineruChannel: 'auto', digupDownloadSource: 'huggingface', defaultModel: '', degraded: false })
      if (route === 'ingest/status') return json({ paused: false, running: true, done: 1, total: 2, jobs: [{ sourceId: 'src-1', title: 'Paper', stage: 'parsing', parseDone: false, deriveDone: false, embedDone: false }], digup: { tier: 'R1', mode: 'semantic', degraded: false }, reason: null })
      if (route === 'ingest/control') return json({ paused: true, running: false, done: 1, total: 2, jobs: [], digup: { tier: 'R1', mode: 'semantic', degraded: false }, reason: null })
      if (route === 'models/default') return json({ selected: catalog.default })
      return json({})
    }))
    const onSentence = vi.fn()
    const { result, unmount } = renderHook(() => useLibraryEngines({ enabled: true, modelCatalog: catalog as never, textMaterials: [{ entryId: 's1', originalText: 'A sentence', paperId: 'p1', paperTitle: 'Paper', sectionTag: 'results', intentTag: 'claim' } as never], experiments: [{ entryId: 'e1', methodName: 'Method', taskDomain: 'Task', paperId: 'p1', paperTitle: 'Paper', metrics: [{ metricName: 'Acc', value: 0.9 }] } as never], onOpenSentence: onSentence }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(result.current.libraryData.sentences).toHaveLength(1)
    expect(result.current.libraryData.sentences?.[0]?.text).toBe('A sentence')
    expect(result.current.libraryData.experiments?.[0]?.value).toContain('Acc 0.9')
    expect(result.current.libraryData.ingest?.done).toBe(1)
    // Parser channel/cloud-upload/local-CLI settings are gone from the contract: the mapping must
    // not echo them back to the synced settings panel.
    const prefs = result.current.modelSettings.prefs ?? {}
    expect(prefs).not.toHaveProperty('allowCloudUpload')
    expect(prefs).not.toHaveProperty('mineruChannel')
    expect(prefs).not.toHaveProperty('localMineruCommand')
    expect(prefs.autoIngest).toBe(true)
    await act(async () => result.current.libraryData.onControl?.({ action: 'pause' }))
    expect(requests.some(item => item.route === 'ingest/control' && item.method === 'POST')).toBe(true)
    unmount()
    expect(signals.length).toBeGreaterThan(0)
    expect(signals.every(signal => signal.aborted)).toBe(true)
  })

  it('does not leak secret errors and reports degraded settings', async () => {
    const secret = 'secret-must-not-render'
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('settings/engines') ? json({ mineruApiKey: { configured: false }, degraded: true, reason: secret }) : json({}, 503)))
    const { result } = renderHook(() => useLibraryEngines({ enabled: true, modelCatalog: { ...catalog, default: null } as never }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(result.current.modelSettings.feedback).toContain('服务暂不可用')
    expect(result.current.modelSettings.feedback).not.toContain(secret)
    expect(result.current.modelSettings.credentials).toBeUndefined()
    expect(result.current.modelSettings.prefs).toBeUndefined()
    const requests = vi.mocked(fetch).mock.calls.length
    act(() => result.current.modelSettings.onCredential?.('mineruApiKey', '   '))
    expect(vi.mocked(fetch).mock.calls.length).toBe(requests)
  })
  it('projects the extended engine preferences, honest index counters and reasoning efforts', async () => {
    const writes: Array<{ route: string; method: string; body: unknown }> = []
    const reasoningCatalog = {
      default: { provider: 'deepseek-official', model: 'deepseek-chat', reasoningEffort: 'medium' },
      routableProviders: ['deepseek-official'],
      groups: [{
        id: 'deepseek-official', name: 'DeepSeek',
        models: [{
          id: 'deepseek-chat', name: 'DeepSeek Chat',
          reasoning: { efforts: [{ id: 'low', name: '快速' }, { id: 'high', name: '深度' }], defaultEffort: 'low' },
        }],
      }],
    }
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const route = String(input).split('/werden/api/')[1] ?? ''
      if (init?.method && init.method !== 'GET') writes.push({ route, method: init.method, body: init.body ? JSON.parse(String(init.body)) : undefined })
      if (route === 'settings/engines') return json({
        mineruApiKey: { configured: false }, autoIngest: true, allowCloudUpload: false,
        mineruChannel: 'auto', digupDownloadSource: 'hf-mirror', defaultModel: '',
        localMineruCommand: '/opt/mineru', pythonCommand: '/usr/bin/python3',
        scholarMailto: 'researcher@example.edu', maxSearchResults: 50, indexedFigures: 12, indexedTexts: 340, degraded: false,
      })
      if (route === 'ingest/status') return json({ paused: false, running: false, done: 0, total: 0, jobs: [], digup: { tier: 'R1', mode: 'semantic', degraded: false }, reason: null })
      if (route === 'models/default') return json({ selected: JSON.parse(String(init?.body)) })
      return json({})
    }))
    const { result } = renderHook(() => useLibraryEngines({ enabled: true, modelCatalog: reasoningCatalog as never }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(result.current.modelSettings.prefs).toMatchObject({
      pythonCommand: '/usr/bin/python3', scholarMailto: 'researcher@example.edu', maxSearchResults: 50,
    })
    // Only the documented engine preferences and the MinerU credential are projected.
    expect(Object.keys(result.current.modelSettings.prefs ?? {}).sort()).toEqual([
      'autoIngest', 'defaultModel', 'digupDownloadSource', 'maxSearchResults', 'pythonCommand', 'scholarMailto',
    ])
    expect(result.current.modelSettings.credentials).toEqual({ mineruApiKey: { configured: false } })
    expect(result.current.modelSettings.onOpenDshSettings).toBeUndefined()
    expect(result.current.modelSettings.indexedFigures).toBe(12)
    expect(result.current.modelSettings.indexedTexts).toBe(340)
    expect(result.current.modelSettings.runtime).toBe('DigUp R1')
    expect(result.current.modelSettings.reasoningEfforts?.map(effort => effort.id)).toEqual(['low', 'high'])
    expect(result.current.modelSettings.models?.[0]).toMatchObject({ provider: 'deepseek-official', providerName: 'DeepSeek', name: 'DeepSeek Chat' })
    await act(async () => result.current.modelSettings.onReasoningEffort?.('high'))
    const effortWrite = writes.find(write => write.route === 'models/default' && write.method === 'PUT')
    expect(effortWrite?.body).toMatchObject({ provider: 'deepseek-official', model: 'deepseek-chat', reasoningEffort: 'high' })
    expect(result.current.modelSettings.reasoningEffort).toBe('high')
  })

  it('refreshes queue and retrieval state after a verified worker and reports queueing separately from indexing', async () => {
    const snapshot = (tier: 'R0' | 'R1', done: number) => ({ paused: false, running: false, done, total: 2, jobs: [], digup: { tier, mode: tier === 'R1' ? 'semantic' : 'keyword', degraded: tier === 'R0' }, reason: null })
    let queueReads = 0
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const route = String(input).split('/werden/api/')[1]
      if (route === 'settings/engines') return json({ mineruApiKey: { configured: false }, autoIngest: true, digupDownloadSource: 'huggingface', defaultModel: '', degraded: false })
      if (route === 'ingest/status') return json(++queueReads === 1 ? snapshot('R0', 0) : snapshot('R1', 1))
      if (route === 'models/digup/reindex') return json({ degraded: false, queued: 2 })
      if (route === 'models/digup/speed') return json({ degraded: false, seconds: { text: 0, picture: 1 } })
      if (route === 'models/digup/verify') return json({ verified: false, degraded: true, reason: '无法确认权重摘要' })
      if (route === 'settings/mineru/test') return json({ verified: true, degraded: true, extractor: 'mineru-precise', blockCount: 3, reason: '不完整结果' })
      return json({}, 404)
    }))
    const { result } = renderHook(() => useLibraryEngines({ enabled: true, modelCatalog: catalog }))
    await act(async () => { await Promise.resolve() })
    expect(result.current.retrieval).toMatchObject({ mode: 'keyword', degraded: true })
    await act(async () => result.current.refreshQueue())
    expect(result.current.retrieval).toMatchObject({ mode: 'semantic', degraded: false })
    expect(result.current.libraryData.ingest?.done).toBe(1)
    await act(async () => result.current.modelSettings.onCommand?.('reindex'))
    expect(result.current.modelSettings.feedback).toBe('已将 2 项加入索引队列；尚未完成索引。')
    await act(async () => result.current.modelSettings.onCommand?.('speed'))
    expect(result.current.modelSettings.feedback).toBe('宿主未确认引擎操作完成。')
    expect(result.current.modelSettings.hardware).toBeUndefined()
    await act(async () => result.current.modelSettings.onPackage?.('text', 'verify'))
    expect(result.current.modelSettings.feedback).toBe('无法确认权重摘要')
    await act(async () => result.current.modelSettings.onTestMineru?.())
    expect(result.current.modelSettings.feedback).toContain('MinerU 未通过云端解析验证')
  })

  it('points the local model source at offline import rather than silently starting a network download', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/settings/engines')
      ? json({ mineruApiKey: { configured: false }, autoIngest: true, digupDownloadSource: 'local', defaultModel: '', degraded: false })
      : json({ paused: false, running: false, done: 0, total: 0, jobs: [], digup: { tier: 'R0', mode: 'keyword', degraded: true }, reason: null }))
    vi.stubGlobal('fetch', fetcher)
    const { result } = renderHook(() => useLibraryEngines({ enabled: true, modelCatalog: null }))
    await act(async () => { await Promise.resolve() })
    await act(async () => result.current.modelSettings.onPackage?.('text', 'download'))
    expect(result.current.modelSettings.feedback).toContain('从本地目录导入 DigUp 权重')
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/models/digup/download'))).toBe(false)
  })

  describe('MinerU settings', () => {
    const privateText = 'PRIVATE_SHOULD_NEVER_RENDER'
    const ok = { verified: true, degraded: false, reason: null, extractor: 'mineru-precise', blockCount: 3 }
    const snapshot = (mineruApiKey: unknown, degraded = false) => json({
      mineruApiKey, autoIngest: true, digupDownloadSource: 'huggingface',
      defaultModel: '', degraded,
    })
    async function mount(initial: unknown) {
      const write = vi.fn<() => Promise<Response>>()
      const test = vi.fn<() => Promise<Response>>()
      const changes = vi.fn()
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('settings/engines')) return init?.method === 'PUT' ? write() : snapshot(initial)
        if (String(input).endsWith('settings/mineru/test')) {
          expect(init?.method).toBe('POST')
          expect(init?.body).toBe('{}')
          return test()
        }
        return json({ jobs: [], reason: null })
      }))
      const { result, unmount } = renderHook(() => useLibraryEngines({ enabled: true, modelCatalog: catalog, onSettingsSaved: changes }))
      await act(async () => { await Promise.resolve() })
      const model = () => result.current.modelSettings
      const change = async (value: string | null) => { await act(async () => model().onCredential?.('mineruApiKey', value)) }
      const probe = async () => { await act(async () => model().onTestMineru?.()) }
      return { model, write, test, change, probe, changes, unmount }
    }

    it.each([['env', '启动环境'], ['project-env', '项目环境'], ['user-env', '用户环境']])(
      'shows the effective %s fallback after clearing only the stored credential', async (source, label) => {
        const { model, write, test, change, probe } = await mount({ configured: false, writable: true })
        write.mockResolvedValueOnce(snapshot({ configured: true, writable: true, source: 'file', maskedHint: privateText }))
        await change(privateText)
        expect(model().credentials?.mineruApiKey).toEqual({ configured: true, writable: true, maskedHint: '••••••••', source: 'file' })
        expect(model().feedback).toContain('尚未验证')
        test.mockResolvedValueOnce(json({ ...ok, reason: 'MINERU_AUTH' }))
        await probe()
        expect(model().feedback).toContain('宿主凭据优先')
        write.mockResolvedValueOnce(snapshot({ configured: true, source, writable: true, maskedHint: privateText }))
        await change(null)
        expect(model().credentials?.mineruApiKey).toEqual({ configured: true, source, writable: true, maskedHint: '••••••••' })
        expect(model().feedback).toContain(`回退到${label}`)
        test.mockResolvedValueOnce(json({ verified: false, degraded: true, reason: 'MINERU_AUTH', detail: privateText }))
        await probe()
        expect(model().feedback).toContain('认证失败')
        expect(model().feedback).toContain(label)
        expect(model().feedback).toContain('API Token')
        expect(JSON.stringify(model())).not.toContain(privateText)
      })

    it('honors read-only credentials and never forwards arbitrary source or mask fields', async () => {
      const { model, write, change } = await mount({ configured: true, source: privateText, writable: false, maskedHint: privateText })
      expect(model().credentials?.mineruApiKey).toEqual({ configured: true, writable: false, maskedHint: '••••••••' })
      await change(privateText)
      await change(null)
      expect(model().feedback).toContain('只读')
      expect(write).not.toHaveBeenCalled()
      expect(JSON.stringify(model())).not.toContain(privateText)
    })

    it('supports older bridges and never confirms an ambiguous write or removal', async () => {
      const { model, write, change } = await mount({ configured: true })
      expect(model().credentials?.mineruApiKey).toEqual({ configured: true, maskedHint: '••••••••' })
      write.mockResolvedValueOnce(snapshot({ configured: false }))
      await change(null)
      expect(model().feedback).toContain('当前未配置')
      for (const response of [
        snapshot({ configured: true }), snapshot({ configured: true, source: 'file' }),
        snapshot({ configured: false }, true), json({ code: 'CREDENTIAL_WRITE_UNCONFIRMED', message: privateText }, 409),
      ]) {
        write.mockResolvedValueOnce(response)
        await change(null)
        expect(model().feedback).toContain('无法确认')
        expect(model().feedback).not.toContain(privateText)
      }
      for (const response of [
        snapshot({ configured: false }), snapshot({ configured: true, source: 'env' }),
        json({ code: privateText, message: privateText }, 503),
      ]) {
        write.mockResolvedValueOnce(response)
        await change(privateText)
        expect(model().feedback).toContain('无法确认')
        expect(JSON.stringify(model())).not.toContain(privateText)
      }
      write.mockResolvedValueOnce(json({ code: 'MINERU_CREDENTIAL_INVALID', message: privateText }, 400))
      await change(privateText)
      expect(model().feedback).toContain('密钥格式无效')
      expect(JSON.stringify(model())).not.toContain(privateText)
    })

    it('accepts only an unambiguous successful cloud receipt, without rendering provider text or arbitrary codes', async () => {
      const { model, test, probe, changes } = await mount({ configured: true, source: 'file' })
      for (const invalid of [
        { verified: false }, { degraded: true }, { reason: privateText }, { reason: undefined }, { extractor: 'pdfjs-basic' },
        { blockCount: 0 }, { blockCount: -1 }, { blockCount: 1.5 }, { blockCount: '3' }, { blockCount: Number.MAX_SAFE_INTEGER + 1 },
      ]) {
        test.mockResolvedValueOnce(json({ ...ok, ...invalid, detail: privateText }))
        await probe()
        expect(model().feedback).toContain('未通过云端解析验证')
        expect(JSON.stringify(model())).not.toContain(privateText)
      }
      test.mockResolvedValueOnce(json({ code: privateText, message: privateText }, 503))
      await probe()
      expect(model().feedback).not.toContain(privateText)
      test.mockResolvedValueOnce(json(ok))
      await probe()
      expect(model().feedback).toBe('MinerU 云端解析通过：返回 3 个版面块。')
      expect(changes).toHaveBeenCalled()
    })
  })

  it('normalizes a malformed optional preference payload instead of failing the whole panel', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('settings/engines')
      ? json({
        mineruApiKey: { configured: false }, autoIngest: true, allowCloudUpload: false,
        mineruChannel: 'auto', digupDownloadSource: 'huggingface', defaultModel: '',
        localMineruCommand: null, scholarMailto: {}, maxSearchResults: 500, degraded: false,
      })
      : json({}, 503)))
    const { result } = renderHook(() => useLibraryEngines({ enabled: true, modelCatalog: catalog as never }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(result.current.modelSettings.prefs).toMatchObject({
      pythonCommand: '', scholarMailto: '', maxSearchResults: 20,
    })
    expect(Object.keys(result.current.modelSettings.prefs ?? {}).sort()).toEqual([
      'autoIngest', 'defaultModel', 'digupDownloadSource', 'maxSearchResults', 'pythonCommand', 'scholarMailto',
    ])
  })

  it('projects an unpinned default model as following the host, not as a resolved name', async () => {
    const writes: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const route = String(input).split('/werden/api/')[1] ?? ''
      if (init?.method === 'PUT' && route === 'models/default') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>
        writes.push(body)
        return json(body.selection === null ? { selected: null, following: true } : { selected: body })
      }
      if (route === 'settings/engines') return json({
        mineruApiKey: { configured: false }, autoIngest: true, allowCloudUpload: false,
        mineruChannel: 'auto', digupDownloadSource: 'huggingface', defaultModel: '', degraded: false,
      })
      if (route === 'ingest/status') return json({ paused: false, running: false, done: 0, total: 0, jobs: [], digup: { tier: 'R1', mode: 'semantic', degraded: false }, reason: null })
      return json({})
    }))
    const onOpenDshSettings = vi.fn()
    const { result } = renderHook(() => useLibraryEngines({
      enabled: true,
      modelCatalog: { ...catalog, defaultPinned: false } as never,
      onOpenDshSettings,
    }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    // 未固定：偏好投影为空串，界面据此显示「跟随」，同时仍能给只读提示。
    expect(result.current.modelSettings.followsHostDefault).toBe(true)
    expect(result.current.modelSettings.prefs?.defaultModel).toBe('')
    expect(result.current.modelSettings.followHint).toBe('当前：DeepSeek · DeepSeek')
    // DSH settings entry is passed through as configured by the host; the hook never opens anything itself.
    expect(result.current.modelSettings.onOpenDshSettings).toBe(onOpenDshSettings)
    result.current.modelSettings.onOpenDshSettings?.()
    expect(onOpenDshSettings).toHaveBeenCalledTimes(1)

    await act(async () => {
      result.current.modelSettings.onPreferences?.({ defaultModel: '' })
      await Promise.resolve(); await Promise.resolve()
    })
    // 清除走显式 null，而不是把解析出来的宿主模型又写回去。
    expect(writes).toEqual([{ selection: null }])
    expect(result.current.modelSettings.followsHostDefault).toBe(true)
    expect(result.current.modelSettings.feedback).toContain('已改为跟随 DSH 宿主默认')

    // 固定时投影出具体模型键，跟随提示不再作为选中值。
    await act(async () => {
      result.current.modelSettings.onPreferences?.({ defaultModel: JSON.stringify(['deepseek-official', 'deepseek-chat']) })
      await Promise.resolve(); await Promise.resolve()
    })
    expect(result.current.modelSettings.followsHostDefault).toBe(false)
    expect(result.current.modelSettings.prefs?.defaultModel).toBe(JSON.stringify(['deepseek-official', 'deepseek-chat']))
  })
})
