// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { EngineSettings, ModelRoutingSettings } from '../src/client/registry/blocks/agent-ui/research-workbench/model-settings.tsx'
import { useLibraryEngines } from '../src/client/use-library-engines.ts'

const engineCatalog = {
  default: { provider: 'deepseek-official', model: 'deepseek-chat' },
  routableProviders: ['deepseek-official'],
  groups: [{ id: 'deepseek-official', name: 'DeepSeek', models: [
    { id: 'deepseek-chat', name: 'DeepSeek Chat' },
    { id: 'deepseek-reasoner', name: 'DeepSeek-Reasoner' },
  ] }],
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const roots: ReturnType<typeof createRoot>[] = []
afterEach(() => {
  act(() => roots.splice(0).forEach(root => root.unmount()))
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('maps the same provider-scoped key from picker through the actual default-model PUT acknowledgement', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  const writes: Array<{ route: string; body: unknown }> = []
  let rejectNextSelection = true
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const route = String(input).split('/werden/api/')[1] ?? ''
    if (route === 'settings/engines' && init?.method === 'PUT') {
      const patch = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
      writes.push({ route, body: patch })
      return json({ mineruApiKey: { configured: false }, visionApiKey: { configured: false }, autoIngest: true, digupDownloadSource: 'huggingface', defaultModel: '', visionModel: '', ...patch, degraded: false })
    }
    if (route === 'settings/engines') return json({ mineruApiKey: { configured: false }, visionApiKey: { configured: false }, autoIngest: true, digupDownloadSource: 'huggingface', defaultModel: '', visionModel: '', degraded: false })
    if (route === 'ingest/status') return json({ paused: false, running: false, done: 0, total: 0, jobs: [], digup: { tier: 'R0', mode: 'keyword', degraded: true }, reason: 'executable missing' })
    if (route === 'models/default' && init?.method === 'PUT') {
      const selection = JSON.parse(String(init.body))
      writes.push({ route, body: selection })
      if (rejectNextSelection) {
        rejectNextSelection = false
        return json({ selected: engineCatalog.default })
      }
      return json({ selected: selection })
    }
    if (route === 'models/test' && init?.method === 'POST') {
      const selection = JSON.parse(String(init.body))
      writes.push({ route, body: selection })
      return json({ verified: false, degraded: true, reason: 'MODEL_EMPTY_RESPONSE' })
    }
    return json({}, 404)
  }))
  const hookRef: { current?: ReturnType<typeof useLibraryEngines> } = {}
  function Harness() {
    hookRef.current = useLibraryEngines({ enabled: true, modelCatalog: engineCatalog as never })
    const data = hookRef.current.modelSettings
    return createElement(ModelRoutingSettings, { data })
  }
  await act(async () => root.render(createElement(Harness)))
  await act(async () => { await Promise.resolve(); await Promise.resolve() })
  async function choosePro() {
    const defaultPicker = host.querySelector<HTMLButtonElement>('[data-slot="research-model-routing"] [role="combobox"]')
    await act(async () => defaultPicker?.click())
    const option = [...document.querySelectorAll<HTMLButtonElement>('[data-slot="model-picker"] button')]
      .find(button => button.textContent?.trim() === 'DeepSeek-Reasoner')
    expect(option).toBeDefined()
    await act(async () => option?.click())
  }
  expect(host.querySelector('[role="combobox"]')?.textContent).toContain('DeepSeek · DeepSeek Chat')
  await choosePro()
  expect(host.querySelector('[role="combobox"]')?.textContent).toContain('DeepSeek · DeepSeek Chat')
  expect(host.textContent).toContain('MODEL_SELECTION_UNCONFIRMED')
  expect(host.textContent).not.toContain('模型配置已保存')

  await choosePro()
  const selection = { provider: 'deepseek-official', model: 'deepseek-reasoner' }
  expect(writes.filter(write => write.route === 'models/default').map(write => write.body)).toEqual([selection, selection])
  expect(host.querySelector('[role="combobox"]')?.textContent).toContain('DeepSeek · DeepSeek-Reasoner')
  expect(host.textContent).toContain('模型配置已保存，尚未验证调用。')
  expect(writes.some(write => write.route === 'settings/engines')).toBe(false)

  const testButton = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '发送模型测试请求')
  expect(testButton).toBeDefined()
  await act(async () => testButton?.click())
  expect(writes.find(write => write.route === 'models/test')?.body).toEqual(selection)
  expect(host.textContent).toContain('MODEL_EMPTY_RESPONSE')
  expect(host.textContent).not.toContain('模型调用通过')
})

it('only shows successful online model and sample PDF buttons after matching receipts and never sends a credential field', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  const writes: unknown[] = []
  const model = { verified: true, degraded: false, reason: null, selection: engineCatalog.default }
  const pdf = { verified: true, degraded: false, reason: null, extractor: 'mineru-precise', blockCount: 4 }
  const replies: unknown[] = [{ ...model, reason: 'partial reply' }, { ...model, selection: { ...engineCatalog.default, model: 'other' } }, model,
    { ...pdf, verified: false, degraded: true, reason: 'MINERU_AUTH' }, { ...pdf, extractor: 'pdfjs-basic' }, pdf]
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const route = String(input).split('/werden/api/')[1]
    if (route === 'settings/engines') return json({ mineruApiKey: { configured: true, source: 'env', writable: true }, visionApiKey: { configured: false }, autoIngest: true, digupDownloadSource: 'huggingface', defaultModel: '', visionModel: '', degraded: false })
    if (route === 'ingest/status') return json({ paused: false, running: false, done: 0, total: 0, jobs: [], digup: { tier: 'R0', mode: 'keyword', degraded: true } })
    writes.push([route, init?.method, JSON.parse(String(init?.body))])
    return json(replies.shift())
  }))
  function Harness({ tab }: { tab: 'models' | 'engines' }) {
    const { modelSettings: data } = useLibraryEngines({ enabled: true, modelCatalog: engineCatalog as never })
    return tab === 'models' ? createElement(ModelRoutingSettings, { data }) : createElement(EngineSettings, { data })
  }
  async function click(label: string) {
    const button = [...host.querySelectorAll('button')].find(el => el.textContent?.trim() === label)
    expect(button).toBeDefined()
    await act(async () => button!.click())
  }
  await act(async () => root.render(createElement(Harness, { tab: 'models' })))
  for (const ok of [false, false, true]) {
    await click('发送模型测试请求')
    expect(host.textContent?.includes('模型调用通过')).toBe(ok)
    expect(host.textContent).not.toContain('partial reply')
  }
  await act(async () => root.render(createElement(Harness, { tab: 'engines' })))
  await click('解析测试 PDF')
  expect(host.textContent).toContain('MinerU 认证失败')
  expect(host.textContent).toContain('启动环境')
  await click('解析测试 PDF')
  expect(host.textContent).not.toContain('MinerU 云端解析通过')
  await click('解析测试 PDF')
  expect(host.textContent).toContain('MinerU 云端解析通过：返回 4 个版面块')
  expect(writes).toEqual([...Array(3).fill(['models/test', 'POST', engineCatalog.default]), ...Array(3).fill(['settings/mineru/test', 'POST', {}])])
})

it('selects a model by provider-scoped key and exposes host acknowledgement/error', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  const onPreferences = vi.fn()
  const models = [
    { id: 'deepseek-flash', selectionKey: JSON.stringify(['deepseek-account', 'deepseek-flash']), provider: 'deepseek-account', providerName: 'DeepSeek 账号', name: 'DeepSeek-Chat', label: 'DeepSeek 账号 · DeepSeek-Chat' },
    { id: 'deepseek-flash', selectionKey: JSON.stringify(['deepseek-official', 'deepseek-flash']), provider: 'deepseek-official', providerName: 'DeepSeek', name: 'DeepSeek-Chat', label: 'DeepSeek · DeepSeek-Chat' },
  ]
  await act(async () => root.render(createElement(ModelRoutingSettings, {
    data: { models, prefs: { defaultModel: JSON.stringify(['deepseek-official', 'deepseek-flash']) }, onPreferences },
  })))
  const pickers = [...host.querySelectorAll<HTMLButtonElement>('[role="combobox"]')]
  expect(pickers.length).toBeGreaterThan(0)
  expect(pickers[0]?.textContent).toContain('DeepSeek · DeepSeek-Chat')
  await act(async () => pickers[0]?.click())
  const options = [...document.querySelectorAll<HTMLButtonElement>('[data-slot="model-picker"] button')]
  expect(options.length).toBeGreaterThan(1)
  await act(async () => options.find(option => option.textContent?.includes('DeepSeek-Chat') && !option.textContent.includes('宿主默认'))?.click())
  expect(onPreferences).toHaveBeenCalledWith({ defaultModel: expect.any(String) })
  expect(JSON.parse(onPreferences.mock.calls[0]![0].defaultModel!)).toEqual(['deepseek-account', 'deepseek-flash'])
})

it('keeps unwired task routes unavailable even when preferences contain old values', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  const onPreferencesChange = vi.fn()
  await act(async () => root.render(createElement(ModelRoutingSettings, {
    data: { models: [{ id: 'demo-model', provider: 'demo', providerName: 'Demo', name: 'Demo model', label: 'Demo model' }], onPreferences: vi.fn() },
    preferences: {
      auditBeforeReportWrite: true, defaultPageCitations: true, notifyApprovals: true, notifyLongTasks: true,
      notifySound: false, reducedMotion: false, readingScale: 'normal', canvasCreatePolicy: 'propose', citationStyle: 'apa',
      reasoningModel: 'old-reasoning-model', fastModel: 'old-fast-model',
    },
    onPreferencesChange,
  })))
  const options = [...host.querySelectorAll<HTMLButtonElement>('button[role="combobox"]')].slice(0, 3)
  expect(options).toHaveLength(3)
  expect(options.map(option => option.disabled)).toEqual([false, true, true])
  expect(host.textContent).toContain('深度推演与审计模型（暂未启用）')
  expect(host.textContent).toContain('快速后台整理模型（暂未启用）')
  expect(host.textContent).not.toMatch(/old-(reasoning|fast)-model/)
  await act(async () => options.slice(1).forEach(option => option.click()))
  expect(onPreferencesChange).not.toHaveBeenCalled()
  expect(document.querySelector('[data-slot="model-picker"]')).toBeNull()
})

it('does not claim an engine action succeeded when the host reports degradation', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => root.render(createElement(ModelRoutingSettings, {
    data: { models: [], feedback: 'DigUp 未能完成重建索引：DIGUP_UNAVAILABLE（未找到可执行文件）' },
  })))
  expect(host.textContent).toContain('DigUp 未能完成重建索引：DIGUP_UNAVAILABLE（未找到可执行文件）')
  expect(host.textContent).not.toContain('引擎操作已完成。')
})
