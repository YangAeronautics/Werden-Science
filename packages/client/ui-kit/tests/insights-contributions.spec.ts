// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createInsightsContributions } from '../src/client/insights-contributions.tsx'
import { WerdenUiRegistry } from '../src/client/werden-ui.ts'

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true })
afterEach(() => vi.restoreAllMocks())

const baseSettings = { enabled: true, captureEnabled: true, captureReasoning: true, retentionDays: 90, maxDiskMb: 512, toolPayloadBytes: 16384 }
const health = { lastIssue: null, issueCount: 0 }
const id = '4aeb76d2-df57-4c09-95ae-db5b37cde090'
const row = { traceId: id, sessionId: 's1', rootSessionId: 's1', parentSessionId: null, topicId: 'topic-1', presetId: 'werfen', runtime: 'dsh-native', depth: 0,
  pinned: false, startedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', totalTurns: 1, totalSteps: 3, frictionScore: 2,
  totalToolCalls: 1, toolErrorCount: 0, degradedCount: 0 }

async function mount(seat: 'capability.module' | 'settings.section') {
  const div = document.createElement('div'); document.body.appendChild(div)
  const root = createRoot(div)
  const contribution = createInsightsContributions().find(row => row.seat === seat)!
  await act(async () => root.render(contribution.render({ topics: [{id:'topic-1',title:'Curated topic'}], agents: [{id:'werfen',name:'Test researcher'}] })))
  return { div, async close() { await act(async () => root.unmount()); div.remove() } }
}

function button(parent: HTMLElement, name: string) {
  const found = [...parent.querySelectorAll('button')].find(b => b.textContent?.trim() === name || b.getAttribute('aria-label') === name)
  expect(found).toBeDefined()
  return found!
}

describe('workbench insights contribution', () => {
  it('withdraws UI from the registry on release and rejects duplicate seat keys', async () => {
    const svc = new WerdenUiRegistry()
    const listener = vi.fn(); const stop = svc.subscribe(listener)
    const [panel, settings] = createInsightsContributions()
    const off = svc.register(panel!)
    expect(() => svc.register(panel!)).toThrow('WERDEN_UI_CONTRIBUTION_INVALID')
    const offSettings = svc.register(settings!)
    expect(svc.snapshot()).toHaveLength(2)
    off(); offSettings(); stop()
    expect(svc.snapshot()).toEqual([])
    expect(listener).toHaveBeenCalledTimes(4)
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 503 }))
    await expect(panel?.available?.(new AbortController().signal)).resolves.toBe(false)
  })

  it('writes persisted settings and requires a second click to clear', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => String(url).endsWith('/clear')
      ? Response.json({ deleted: 3 })
      : Response.json({ settings: { ...baseSettings, ...(init?.method === 'PUT' ? JSON.parse(String(init.body)) : {}) }, health }))
    const view = await mount('settings.section')
    try {
      const checkbox = view.div.querySelector<HTMLInputElement>('input[name="captureEnabled"]')!
      expect(checkbox.checked).toBe(true)
      await act(async () => checkbox.click())
      await act(async () => button(view.div, '保存设置').click())
      expect(fetch.mock.calls.some(([url, init]) => String(url).endsWith('insights/settings') && init?.method === 'PUT' && JSON.parse(String(init.body)).captureEnabled === false)).toBe(true)
      await act(async () => button(view.div, '清空本地轨迹').click())
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/clear'))).toBe(false)
      await act(async () => button(view.div, '确认清空').click())
      expect(view.div.textContent).toContain('已清空 3 条本地轨迹')
    } finally { await view.close() }
  })

  it('shows review states and restores saved work before allowing confirmed adoption', async () => {
    const suggestion = { suggestionId: id, title: 'Improve source audit', targetKind: 'skill', targetKey: 'audit', actionKind: 'update',
      evidenceTier: 'reusable_pattern', summary: '<img src=x onerror=alert(1)>', rationale: 'Keep explicit sources',
      evidence: [{ traceId: id, stepNo: 2 }], confidence: 0.8 }
    let status = 'pending'
    let enabled = false
    let work: unknown = null
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const path = String(url)
      if (path.endsWith('/analysis-settings')) {
        expect(init?.method).toBe('PUT')
        expect(JSON.parse(String(init?.body))).toEqual({ enabled: true })
        enabled = true
        return Response.json({ enabled })
      }
      if (path.endsWith('/suggestions')) return Response.json({ enabled, items: enabled ? [{ ...suggestion, status }] : [] })
      if (path.endsWith('/review')) {
        expect(JSON.parse(String(init?.body))).toEqual({ scope: 'macro' })
        return Response.json({ state: 'budget' })
      }
      if (path.endsWith(`/suggestions/${id}`)) return Response.json({ work })
      if (path.endsWith('/prepare')) {
        expect(JSON.parse(String(init?.body))).toEqual({ confirm: true })
        status = 'in_review'
        work = { state: status, draft: { content: 'Owner draft only' }, backtest: { state: 'passed' } }
        return Response.json(work)
      }
      if (path.endsWith('/adopt')) {
        expect(JSON.parse(String(init?.body))).toEqual({ confirm: true })
        status = 'adopted'
        work = { state: status }
        return Response.json(work)
      }
      if (path.endsWith('/rollback')) {
        expect(JSON.parse(String(init?.body))).toEqual({ confirm: true })
        work = { state: 'rolled_back' }
        return Response.json(work)
      }
      if (path.endsWith('/dismiss')) { status = 'dismissed'; work = null; return Response.json({ dismissed: true }) }
      if (path.includes(`/traces/${id}?afterStep=1`)) return Response.json({ trace: { ...row, steps: [{ stepNo: 2, kind: 'tool_result', payload: 'Referenced evidence' }] }, tree: [row], nextStep: null })
      return Response.json({ items: [], nextOffset: null })
    })
    const view = await mount('capability.module')
    try {
      expect(view.div.textContent).not.toContain('评审近期轨迹')
      const toggle = view.div.querySelector<HTMLInputElement>('input[type="checkbox"]')!
      await act(async () => toggle.click())
      expect(toggle.checked).toBe(true)
      await act(async () => button(view.div, '评审近期轨迹').click())
      expect(view.div.textContent).toContain('今日评审预算已用完')
      await act(async () => button(view.div, '查看建议').click())
      const dialog = () => view.div.querySelector<HTMLElement>('[role="dialog"]')!
      expect(dialog().querySelector('img')).toBeNull()
      expect(dialog().textContent).toContain(suggestion.summary)
      await act(async () => button(dialog(), '查看轨迹步骤 #2').click())
      expect(view.div.textContent).toContain('Referenced evidence')
      await act(async () => button(view.div, '查看建议').click())
      await act(async () => button(dialog(), '准备草案与对照测试').click())
      await act(async () => button(dialog(), '关闭').click())
      await act(async () => button(view.div, '查看建议').click())
      expect(dialog().textContent).toContain('Owner draft only')
      expect(dialog().textContent).toContain('passed')
      await act(async () => button(dialog(), '采纳建议').click())
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/adopt'))).toBe(false)
      await act(async () => button(dialog(), '确认采纳').click())
      expect(dialog().textContent).toContain('已采纳到本地工作区')
      await act(async () => button(dialog(), '回滚采纳').click())
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/rollback'))).toBe(false)
      await act(async () => button(dialog(), '确认回滚').click())
      expect(dialog().textContent).toContain('已回滚本地变更')
      expect(dialog().textContent).not.toContain('回滚采纳')
    } finally { await view.close() }
  })

  it('queries local trace details and never loads the body from an export format other than anonymous', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const path = String(url)
      if (path.endsWith('/suggestions')) return Response.json({ enabled: false, items: [] })
      if (path.includes('/stats?')) return Response.json({ traces: 1, turns: 1, calls: 1, totalTokens: null, tools: [], health })
      if (path.includes(`/traces/${id}?`)) return Response.json({ trace: { ...row, steps: [{ stepNo: 1, kind: 'user', payload: 'Local research only' }] }, tree: [row], nextStep: null })
      if (path.endsWith('/export')) {
        expect(JSON.parse(String(init?.body))).toMatchObject({ mode: 'anonymous', format: 'jsonl' })
        return Response.json({ content: '{}\n', format: 'jsonl', truncated: false })
      }
      return Response.json({ items: [row], nextOffset: null })
    })
    const createObjectURL = vi.fn(() => 'blob:anonymous'); const revokeObjectURL = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const view = await mount('capability.module')
    try {
      expect(view.div.textContent).toContain('洞察分析默认关闭')
      expect(view.div.textContent).toContain('提交给已配置的模型')
      expect(view.div.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false)
      expect(view.div.textContent).not.toContain('评审近期轨迹')
      expect(view.div.textContent).toContain('Curated topic')
      const open = [...view.div.querySelectorAll('button')].find(b => b.textContent?.includes('Test researcher'))
      expect(open).toBeDefined()
      await act(async () => open?.click())
      expect(view.div.textContent).toContain('Local research only')
      await act(async () => button(view.div, '导出匿名诊断包').click())
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/export'))).toBe(true)
      expect(click).toHaveBeenCalledOnce()
      expect(view.div.textContent).toContain('未上传任何数据')
    } finally { await view.close() }
  })
})
