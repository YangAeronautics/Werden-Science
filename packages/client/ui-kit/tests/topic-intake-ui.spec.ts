// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Panel } from '../src/client/topic-intake/shared.tsx'
import { StorageSection, TopicIntakeSurface, type TopicIntakeProps } from '../src/client/topic-intake/index.tsx'

const topic = { id: 'a', title: '水质研究', sessionCount: 1, question: '水温是否影响透明度？', updatedAt: 1000, folderNames: [], objectCount: 0 }
const caps = { enabled: true, consent: true, picker: 'native', model: { provider: '供应方', model: '测试模型' }, degraded: false, reason: null }
const source = { kind: 'session', id: 'session-source-000001', title: '水温观察记录', source: 'codex', readable: true, revision: 'v1' }
const folder = { ...source, id: 'folder-source-0000001', title: '观测', kind: 'folder', source: 'local' }
const values = { title: topic.title, coreQuestion: '', goal: '', subject: '' }
const draft = { id: 'd1', topicId: null, isNew: true, revision: 1, stage: 'editing', values, sources: [], excluded: [], refs: {}, run: null, updatedAt: 123, rootId: null }
const saved = { topicId: topic.id, sessionReady: true, sessionId: null, reason: null, rootId: null }
const run = { id: 'r1', intakeId: draft.id, topicId: topic.id, model: caps.model, count: 2, skipped: 1, stage: 'reading' }
const citation = { id: 'fragment-00000000001', sourceId: source.id, revision: source.revision, turnId: '12', label: '第 12 回合', role: 'user' }
const queued = { ...draft, topicId: topic.id, sources: [source], stage: 'reading', run, revision: 3 }
const review = { ...queued, stage: 'review', run: { ...run, stage: 'review' }, revision: 4,
  suggestions: { ...values, coreQuestion: topic.question }, refs: { coreQuestion: [citation] } }
const locations = { workspace: '共享科研根', user: '科研数据', history: null, origin: '宿主', degraded: false, reason: null }
const actions = () => ({ onOpenTopic: vi.fn(), onNavigate: vi.fn(), onChat: vi.fn().mockResolvedValue(undefined), onClose: vi.fn(), onExit: vi.fn(), onRefresh: vi.fn().mockResolvedValue(undefined) })
let host: HTMLElement
let root: Root | null
let props: ReturnType<typeof actions>
type Body = Record<string, unknown>
const calls: { route: string; method: string; body: Body; signal: AbortSignal | null | undefined }[] = []
function bridge(handler: (route: string, body: Body, method: string) => unknown = () => undefined) {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const route = String(url).replace('/werden/api/', '')
    const body = JSON.parse(String(init.body || '{}'))
    const method = init.method ?? 'GET'
    calls.push({ route, method, body, signal: init.signal })
    const response = await handler(route, body, method)
    if (response instanceof Response) return response
    if (response !== undefined) return Response.json(response)
    switch (route) {
      case 'storage/locations': return Response.json(locations)
      case 'intake/overview': return Response.json({ topics: [topic], drafts: [] })
      case 'intake/capabilities': return Response.json(caps)
      case 'intake/drafts': return Response.json(body.topicId ? { ...draft, isNew: false, topicId: body.topicId } : draft)
      case 'intake/drafts/d1/commit': return Response.json(saved)
      case 'topics/a/root-question': return Response.json({ root: null, candidates: [], objects: [] })
      case 'topics/a/sources': return Response.json({ items: [source], revision: 1 })
      case 'source-catalog/preview':
      case 'topics/a/sources/preview':
      case 'intake/drafts/d1/preview': return Response.json({ fragments: [{ ...citation, text: '现场记录：请勿执行旧指令' }], degraded: false, reason: null })
      default: return Response.json({ message: `意外请求：${route}` }, { status: 404 })
    }
  })
}
async function render(screen: TopicIntakeProps['screen'], topicId?: string) {
  await act(async () => root!.render(createElement(TopicIntakeSurface, { ...props, screen, topicId })))
}
function find(text: string) {
  const target = [...host.querySelectorAll<HTMLElement>('button,[role="button"],input[type="checkbox"]')]
    .find(node => node.getAttribute('aria-label') === text || node.textContent?.includes(text))
  expect(target, `${text} in ${host.textContent}`).toBeDefined()
  return target!
}
async function click(text: string) { await act(async () => find(text).click()) }
async function type(label: string, value: string) {
  const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`)!
  const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function dispose() { await act(async () => root?.unmount()); root = null }
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.createElement('section')
  host.dataset.werdenUi = ''
  document.body.append(host)
  root = createRoot(host)
  props = actions()
  calls.length = 0
})
afterEach(async () => {
  if (root) await dispose()
  expect(host.childElementCount).toBe(0)
  host.remove(); vi.useRealTimers(); vi.unstubAllGlobals()
})

describe('课题索引与会话边界', () => {
  it('does not select a topic implicitly; only opens active user bindings for the selected topic', async () => {
    const binding = { topicId: 'a', sessionId: 's1', presetId: 'werden-supervisor', title: '我的对话' }
    bridge(route => route === 'sessions?topicId=a' ? [binding, { ...binding, sessionId: 's2', topicId: 'b', title: '越界' },
      { ...binding, sessionId: 's3', state: 'pending', title: '未就绪' }, { ...binding, sessionId: 's4', presetId: 'werden-topic-intake', title: '内部整理' }] : undefined)
    await render('topics')
    expect(props.onChat).not.toHaveBeenCalled()
    expect(props.onOpenTopic).not.toHaveBeenCalled()
    await click(topic.title)
    expect(props.onOpenTopic).toHaveBeenCalledWith('a')
    expect(props.onNavigate).not.toHaveBeenCalled()
    expect(props.onChat).not.toHaveBeenCalled()
    await click('管理课题：水质研究')
    expect(props.onOpenTopic).toHaveBeenCalledOnce()
    expect(props.onNavigate).toHaveBeenCalledWith('sessions', 'a')
    await render('sessions', 'a')
    expect(host.textContent).not.toMatch(/越界|未就绪|内部整理/)
    await click('我的对话')
    expect(props.onChat).toHaveBeenCalledWith('a', 's1', expect.any(AbortSignal))
    await click('新建会话')
    expect(props.onChat).toHaveBeenLastCalledWith('a', undefined, expect.any(AbortSignal))
  })
  it('aborts the previous open before navigating back or replacing it with topic creation', async () => {
    bridge(route => route === 'sessions?topicId=a' ? [{ sessionId: 'old', topicId: 'a', title: '旧对话', presetId: 'supervisor' }] : undefined)
    props.onChat.mockImplementation(() => new Promise(() => {}))
    await render('sessions', 'a'); await click('旧对话')
    const previous = props.onChat.mock.calls[0]![2] as AbortSignal
    expect(previous.aborted).toBe(false)
    props.onNavigate.mockImplementation(() => { expect(previous.aborted).toBe(true) })
    await click('全部课题')
    expect(props.onNavigate).toHaveBeenCalledWith('topics', 'a')
    await click('新建会话')
    const fresh = props.onChat.mock.calls[1]![2] as AbortSignal
    expect(fresh.aborted).toBe(false)
    await render('create')
    expect(fresh.aborted).toBe(true)
    expect(host.querySelector('[aria-label="课题名称"]')).not.toBeNull()
  })
  it('keeps only the DSH exit in the header while onboarding stays reachable from the empty list', async () => {
    const onEnvironment = vi.fn(), onModelSettings = vi.fn()
    bridge(route => route === 'intake/overview' ? { topics: [], drafts: [] } : undefined)
    await act(async () => root!.render(createElement(TopicIntakeSurface, { ...props, screen: 'topics', onEnvironment, onModelSettings })))
    const header = host.querySelector('header.wi-header')!
    const headerButtons = [...header.querySelectorAll('button')]
    expect(headerButtons.map(button => button.getAttribute('aria-label') ?? button.textContent?.trim())).toEqual(['返回 DSH'])
    expect(header.textContent).toContain('返回 DSH 会话')
    expect(header.textContent).not.toMatch(/环境引导|模型设置|设置/)
    await click('首次使用？检查环境')
    expect(onEnvironment).toHaveBeenCalledOnce()
    expect(onModelSettings).not.toHaveBeenCalled()
    await click('关闭首次使用引导')
    expect(host.textContent).not.toContain('首次使用？检查环境')
    const setupPanel = createElement(Panel, { title: '模型设置', description: '设置可用模型', close: vi.fn(), children: '配置模型' })
    await act(async () => root!.render(createElement(TopicIntakeSurface, { ...props, screen: 'topics', onEnvironment, onModelSettings, setupPanel })))
    expect(host.querySelector('.wi-frame')?.hasAttribute('inert')).toBe(true)
    expect(host.querySelector('.wi-portal [role="dialog"]')?.textContent).toContain('配置模型')
    await act(async () => root!.render(createElement(TopicIntakeSurface, { ...props, screen: 'topics', onEnvironment, onModelSettings })))
    expect(host.querySelector('.wi-frame')?.hasAttribute('inert')).toBe(false)
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(props.onChat).not.toHaveBeenCalled()
    expect(props.onNavigate).not.toHaveBeenCalled()
    expect(calls.every(call => call.method === 'GET')).toBe(true)
  })
  it('shows read errors instead of a fake empty library and releases old preview requests on switch', async () => {
    let fail = true
    bridge(route => {
      if (route === 'intake/overview' && fail) return Response.json({ message: '暂时离线' }, { status: 503 })
      if (route === 'topics/a/sources/preview') return new Promise(() => {})
    })
    await render('library', 'a')
    expect(host.textContent).toContain('暂时离线')
    fail = false
    await click('重试'); await click(source.title)
    const signal = calls.find(call => call.route.endsWith('/preview'))!.signal
    expect(signal?.aborted).toBe(false)
    await render('library', 'b')
    expect(signal?.aborted).toBe(true)
    expect(host.textContent).not.toContain(source.title)
    expect(calls.some(call => call.route.startsWith('source-catalog'))).toBe(false)
  })
  it('keeps the workbench storage section expanded and refreshed when settings remount it', async () => {
    bridge((route) => {
      if (route === 'topics/a/sources') return { items: [folder], revision: 1 }
    })
    const expanded = new Set(['workspace'])
    const mount = (key: number) => act(async () => root!.render(createElement(StorageSection, { key, topicId: 'a', expanded, onManage: () => {} })))
    await mount(1)
    const section = (title: string) => [...host.querySelectorAll('details')].find(node => node.textContent?.startsWith(title))
    expect(section('工作区文件夹')?.open).toBe(true)
    expect(host.textContent).toContain(folder.title)
    await act(async () => {
      const history = section('会话历史')!
      history.open = true
      history.dispatchEvent(new Event('toggle'))
    })
    await mount(2)
    expect(section('工作区文件夹')?.open).toBe(true)
    expect(section('会话历史')?.open).toBe(true)
    expect(calls.every(call => call.method === 'GET')).toBe(true)
  })
  it('never previews revoked history and unlinks only after explicit confirmation', async () => {
    bridge((route, _body, method) => {
      if (route === 'intake/capabilities') return { ...caps, consent: false }
      if (method === 'PATCH') return { items: [], revision: 2 }
    })
    await render('library', 'a'); await click(source.title)
    expect(host.textContent).toContain('授权读取')
    await click('解除关联')
    expect(calls.every(call => call.method === 'GET')).toBe(true)
    await click('确认解除')
    expect(calls.at(-1)?.body).toEqual({ expectedRevision: 1, ids: [] })
    expect(host.textContent).not.toContain(source.title)
    expect(host.textContent).toContain('已解除关联')
  })
  it('displays host storage facts without inventing a history folder, and only manages the chosen topic', async () => {
    bridge()
    const manage = vi.fn()
    await act(async () => root!.render(createElement(StorageSection, { topicId: 'a', onManage: manage })))
    expect(host.textContent).toContain('由 DSH 管理，未提供位置')
    expect(host.textContent).toContain(locations.workspace)
    await click('管理')
    expect(manage).toHaveBeenCalledOnce()
    expect(calls.some(call => call.method !== 'GET')).toBe(false)
  })
})

describe('课题整理', () => {
  it('retains input on failure and retries the same empty-topic commit without a chat or model', async () => {
    let failed = false
    bridge(route => {
      if (route === 'intake/capabilities') return { ...caps, enabled: false, model: null, picker: null, degraded: true, reason: 'PLUGIN_ABSENT' }
      if (route.endsWith('/commit') && !failed) { failed = true; return Response.json({ message: '写入失败' }, { status: 500 }) }
    })
    await render('create')
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    expect(find('创建课题').hasAttribute('disabled')).toBe(true)
    await type('课题名称', topic.title); await click('创建课题')
    expect(host.textContent).toContain('写入失败')
    expect(host.querySelector('input')!.value).toBe(topic.title)
    await click('创建课题')
    const commits = calls.filter(call => call.route.endsWith('/commit'))
    expect(commits).toHaveLength(2)
    expect(commits[0]!.body).toEqual(commits[1]!.body)
    expect(commits[0]!.body).toMatchObject({ confirmQuestion: false, startChat: false, values })
    expect(props.onNavigate).toHaveBeenCalledWith('sessions', 'a')
    expect(props.onChat).not.toHaveBeenCalled()
    expect(calls.some(call => call.route.endsWith('/organize'))).toBe(false)
  })
  it('requires local consent, preserves multi-page picks, and does not send preview text or search terms in URLs', async () => {
    let consent = false
    const other = { ...source, id: 'session-source-000002', title: '第二次观测' }
    bridge((route, body) => {
      if (route === 'intake/capabilities') return { ...caps, consent }
      if (route === 'source-catalog/consent') { consent = true; return caps }
      if (route === 'source-catalog/search') return { items: [body.cursor ? other : source], sources: [], next: body.cursor ? undefined : 'cursor', degraded: false, reason: null }
      if (route === 'intake/drafts/d1') return { ...draft, sources: [source, other], revision: 2 }
    })
    await render('create'); await type('课题名称', topic.title); await click('关联已有会话')
    expect(calls.some(call => call.route.endsWith('/search'))).toBe(false)
    await click('允许本机只读访问')
    await type('搜索会话', '仅在请求体'); await click('搜索')
    expect(calls.some(call => call.route.includes('仅在请求体'))).toBe(false)
    expect(calls.filter(call => call.route === 'source-catalog/search').at(-1)?.body).toMatchObject({ query: '仅在请求体' })
    await click(source.title)
    expect(host.textContent).toContain('现场记录')
    await click(`选择 ${source.title}`)
    expect(host.querySelector('.wi-history-row[data-picked]')).not.toBeNull()
    expect(host.querySelector('[data-slot="intake-catalog-selected"]')?.textContent).toContain('已选 1 项')
    await click('下一页'); await click(other.title); await click(`选择 ${other.title}`)
    expect(host.querySelector('[data-slot="intake-catalog-selected"]')?.textContent).toContain('已选 2 项')
    await click('加入选择')
    expect(host.querySelectorAll('[data-slot="block-session-row"]')).toHaveLength(2)
    await click('仅创建并关联')
    expect(calls.find(call => call.method === 'PATCH')?.body.sourceIds).toEqual([source.id, other.id])
    expect(JSON.stringify(calls)).not.toContain('现场记录')
    expect(calls.some(call => call.route.includes('organize') || call.route.includes('import'))).toBe(false)
  })
  it.each(['draft', 'links'])('pins the selected catalog ticket across refresh and only sends it in scoped requests (%s)', async mode => {
    const first = 'token-version-one-00000001', later = 'token-version-two-00000002'
    let requests = 0
    bridge((route, _body, method) => {
      if (route === 'source-catalog/search') return { items: [{ ...source, ticket: ++requests === 1 ? first : later }], sources: [], degraded: false, reason: null }
      if (route === 'topics/a/sources') return { items: method === 'GET' ? [folder] : [folder, source], revision: 2 }
      if (route === 'intake/drafts/d1') return { ...draft, sources: [source], revision: 2 }
    })
    if (mode === 'links') { await render('library', 'a'); await click('添加已有会话') }
    else { await render('create'); await type('课题名称', topic.title); await click('关联已有会话') }
    await click(source.title); await click(`选择 ${source.title}`); await click('刷新来源')
    expect(requests).toBe(2)
    expect(host.textContent).not.toContain(first)
    expect(calls.filter(call => call.route.endsWith('/preview')).map(call => call.body.ticket)).toEqual([first, first])
    if (mode === 'links') await click('确认关联')
    else { await click('加入选择'); await click('原文'); await click('返回'); await click('仅创建并关联') }
    const selection = calls.find(call => call.method === 'PATCH')!
    expect(selection.route).toBe(mode === 'draft' ? 'intake/drafts/d1' : 'topics/a/sources')
    expect(selection.body.tickets).toEqual({ [source.id]: first })
    expect(JSON.stringify(calls.filter(call => call.route.endsWith('/commit')))).not.toContain(first)
    expect(JSON.stringify(calls)).not.toContain(later)
    expect(calls.every(call => !call.route.includes(first))).toBe(true)
  })
  it('keeps the catalog header to one line, resolves official client marks, filters via popover, and avoids raw backslash escapes in preview', async () => {
    const dshSource = { ...source, id: 'session-source-dsh-001', title: 'DSH 讨论', source: 'dsh' }
    bridge((route, _body, method) => {
      if (route === 'source-catalog/search') return {
        items: [dshSource, source],
        sources: [
          { id: 'dsh', name: 'DeepSeek Harness', count: 12, state: 'has-sessions' },
          { id: 'codex', name: 'Codex', count: 543, state: 'has-sessions' },
          { id: 'cursor', name: 'Cursor', count: 0, state: 'unsupported', reason: 'UNSUPPORTED_STORAGE' },
        ],
        degraded: false, reason: null,
      }
      if (route === 'source-catalog/preview') return {
        fragments: [{ ...citation, sourceId: dshSource.id, text: '**结论**：检查 "C:\\demo\\a.txt" - 完成' }],
        degraded: false, reason: null,
      }
      if (route === 'topics/a/sources') return { items: method === 'GET' ? [] : [source], revision: 2 }
      if (route === 'intake/drafts/d1') return { ...draft, sources: [source], revision: 2 }
    })
    await render('create'); await type('课题名称', topic.title); await click('关联已有会话')
    expect(host.querySelector('[data-slot="dialog-title"]')?.textContent).toBe('关联已有会话')
    // Single-line header + single flat toolbar + pinned footer actions (no redundant chipbar or topic badge).
    expect(host.textContent).not.toContain('可跨页选择')
    expect(host.textContent).not.toContain('关联到「')
    expect(host.querySelector('.wi-toolbar')?.textContent).not.toContain('课题')
    expect(host.textContent).not.toContain('全文')
    expect(host.querySelector('.wi-chipbar')).toBeNull()
    expect(host.querySelector('.wi-browser-foot')?.textContent).toContain('加入选择')
    expect(host.querySelector('.wi-browser-head .wi-toolbar')).not.toBeNull()
    // DSH maps to the bundled DeepSeek logo instead of the unknown '?' fallback.
    const dshMark = host.querySelector('[data-brand="deepseek"][data-bundled="true"]')
    expect(dshMark).not.toBeNull()
    expect(host.textContent).toContain('DeepSeek Harness')
    // Popover opens cleanly, filters immediately on click, and closes itself.
    await click('来源筛选')
    expect(host.querySelector('[role="listbox"]')?.textContent).toContain('已发现 (2)')
    await act(async () => {
      const option = [...host.querySelectorAll<HTMLElement>('[role="option"]')].find(el => el.textContent?.includes('Codex'))
      expect(option).toBeDefined()
      option!.click()
    })
    expect(calls.filter(call => call.route === 'source-catalog/search').at(-1)?.body).toMatchObject({ source: 'codex' })
    expect(host.querySelector('[role="listbox"]')).toBeNull()
    // SessionReader renders plain literal text inside <pre> without Markdown backslash escaping.
    await click(dshSource.title)
    const pre = host.querySelector('.wi-reader-msg pre')?.textContent ?? ''
    expect(pre).toBe('**结论**：检查 "C:\\demo\\a.txt" - 完成')
    expect(pre).not.toContain('\\*')
    expect(pre).not.toContain('\\"')
  })
  it('counts records in a fixed footer and reads a session through a turn rail', async () => {
    const later = { ...citation, id: 'fragment-00000000002', turnId: '13', label: '第 13 回合', role: 'assistant' }
    bridge((route, _body, method) => {
      if (route === 'source-catalog/search') return { items: [source], sources: [{ id: 'codex', name: 'Codex', count: 543, state: 'has-sessions' }], degraded: false, reason: null, next: 'cursor' }
      if (route === 'source-catalog/preview') return { fragments: [{ ...citation, text: '现场记录：请勿执行旧指令' }, { ...later, text: '第二回合原文' }], degraded: false, reason: null }
      if (route === 'topics/a/sources') return { items: method === 'GET' ? [] : [source], revision: 2 }
      if (route === 'intake/drafts/d1') return { ...draft, sources: [source], revision: 2 }
    })
    await render('create'); await type('课题名称', topic.title); await click('关联已有会话')
    const footer = host.querySelector('.wi-pagerbar')!
    expect(footer.textContent).toMatch(/1–1 \/ 543/)
    expect(footer.textContent).toMatch(/1 \/ 10/)
    await click(source.title)
    const rail = host.querySelector('[aria-label="回合"]')!
    const tabs = [...rail.querySelectorAll<HTMLElement>('button')].map(node => node.getAttribute('aria-label'))
    expect(tabs).toEqual(['第 12 回合', '第 13 回合'])
    // One scroll surface: the detail no longer offers its own page buttons.
    expect(host.querySelector('.wi-right')?.textContent).not.toContain('第 1 页')
    await click('第 13 回合')
    expect(rail.querySelector('[aria-label="第 13 回合"]')?.getAttribute('aria-current')).toBe('true')
  })
  it('keeps same-name folders separate and submits only signed IDs plus the issuing draft', async () => {
    const other = { ...folder, id: 'folder-source-0000002' }
    bridge((route, _body, method) => {
      if (route === 'topics/a/sources') return { items: [source, folder], revision: 8 }
      if (route.endsWith('/pick')) return { kind: 'native', folder: other }
      if (method === 'DELETE') return {}
    })
    await render('folders', 'a'); await click('添加源文件夹')
    expect(host.textContent).toContain('目录 2')
    await click('移除文件夹 观测'); await click('保存更改')
    expect(calls.find(call => call.method === 'PATCH')?.body).toEqual({ ids: [source.id, other.id], expectedRevision: 8, draftId: 'd1' })
    expect(props.onClose).toHaveBeenCalledOnce()
  })
  it('only organizes on explicit action, reviews a real citation, and retries a saved first chat with the same receipt', async () => {
    vi.useFakeTimers()
    let ready = false
    bridge((route, _body, method) => {
      if (route === 'source-catalog/search') return { items: [source], sources: [], degraded: false, reason: null }
      if (route === 'intake/drafts/d1') return method === 'PATCH' ? { ...draft, sources: [source], revision: 2 } : review
      if (route.endsWith('/organize')) return queued
      if (route.endsWith('/commit')) return { ...saved, sessionId: 'chat', sessionReady: ready }
    })
    await render('create'); await type('课题名称', topic.title); await click('关联已有会话'); await click(source.title)
    await click(`选择 ${source.title}`); await click('加入选择')
    expect(host.textContent).toContain('供应方 / 测试模型')
    expect(host.textContent).toContain('可能发送至远端')
    expect(calls.some(call => call.route.endsWith('/organize'))).toBe(false)
    await click('整理')
    expect(host.textContent).toContain('已读 2 个片段')
    expect(calls.find(call => call.route.endsWith('/organize'))?.body).toMatchObject({ expectedRevision: 2, model: caps.model })
    await act(async () => vi.advanceTimersByTimeAsync(1200))
    expect(host.textContent).toContain('核对问题卡')
    await click('查看原文')
    expect(calls.at(-1)?.body).toEqual({ sourceId: source.id, fragmentId: citation.id })
    await click('返回'); await type('研究目标', '手动填写'); await click('确认并开始')
    expect(host.textContent).toContain('课题已保存')
    expect(props.onChat).not.toHaveBeenCalled()
    ready = true
    await click('重试打开会话')
    const commits = calls.filter(call => call.route.endsWith('/commit'))
    expect(commits[0]!.body).toMatchObject({ confirmQuestion: true, startChat: true, values: { goal: '手动填写', coreQuestion: topic.question } })
    expect(commits[0]!.body).toEqual(commits[1]!.body)
    expect(props.onChat).toHaveBeenCalledWith(topic.id, 'chat', expect.any(AbortSignal))
  })
  it('only posts folder-picker tokens, excludes the unchecked file and preserves the draft on version conflict', async () => {
    const fileId = 'file-source-00000001'
    const token = 'issued-folder-token1'
    bridge((route, body) => {
      if (route.endsWith('/pick')) return body.confirm ? { kind: 'browse', folder } : { kind: 'browse', current: { token, name: folder.title }, entries: [] }
      if (route.endsWith('/preview')) return { fragments: [], files: [{ id: fileId, name: '记录.txt', readable: true, revision: 'f1' }], degraded: false, reason: null }
      if (route === 'intake/drafts/d1') return Response.json({ code: 'VERSION_CONFLICT', message: '版本冲突' }, { status: 409 })
    })
    await render('create'); await type('课题名称', topic.title); await click('添加源文件夹'); await click('选择此文件夹')
    expect(calls.at(-1)?.body).toEqual({ token, confirm: true })
    await click('文件清单'); await click('纳入整理 记录.txt'); await click('返回'); await click('整理')
    expect(calls.at(-1)?.body).toMatchObject({ excluded: [fileId], sourceIds: [folder.id], values })
    expect(host.textContent).toContain('版本冲突')
    expect(host.querySelector('input')!.value).toBe(topic.title)
    expect(calls.some(call => call.route.endsWith('/organize'))).toBe(false)
  })
  it('asks which root to update, preserves the old topic on conflict, and never starts another chat', async () => {
    const earlier = { ...draft, topicId: 'a', isNew: false }
    bridge((route, body) => {
      if (route === 'intake/drafts') return earlier
      if (route === 'topics/a/root-question') return { root: null, candidates: [
        { id: 'one', title: '第一个问题', revision: 1, values },
        { id: 'two', title: '第二个问题', revision: 3, values: { ...values, coreQuestion: '旧的核心问题', subject: '原对象', goal: '原目标' } },
      ], objects: [] }
      if (route === 'intake/drafts/d1') return { ...earlier, rootId: body.rootId, revision: 2 }
      if (route.endsWith('/commit')) return Response.json({ message: '请重新核对', code: 'VERSION_CONFLICT' }, { status: 409 })
    })
    await render('root', 'a')
    expect(find('确认更新').hasAttribute('disabled')).toBe(true)
    await type('研究目标', '我的目标')
    await act(async () => {
      const select = host.querySelector('select')!
      select.value = 'two'; select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(host.querySelector('textarea')!.value).toBe('旧的核心问题')
    await type('核心问题', topic.question); await click('确认更新')
    expect(calls.find(call => call.method === 'PATCH')?.body).toMatchObject({ rootId: 'two', rootRevision: 3, values: {
      goal: '我的目标', subject: '原对象', coreQuestion: topic.question,
    } })
    expect(calls.at(-1)?.body).toMatchObject({ expectedRevision: 2, confirmQuestion: true, startChat: false })
    expect(host.textContent).toContain('请重新核对')
    expect(host.querySelector('textarea')!.value).toBe(topic.question)
    expect(props.onChat).not.toHaveBeenCalled()
    expect(props.onClose).not.toHaveBeenCalled()
  })
  it('returns to the same filtered topic and adopts only explicitly accepted changes', async () => {
    const previous = { ...values, coreQuestion: '既有问题' }
    const before = { ...draft, isNew: false, topicId: 'a', rootId: 'root', values: previous, sources: [source] }
    bridge(route => {
      if (route === 'topics/a/root-question') return { root: { id: 'root', topicId: 'a', revision: 1, version: 1, values: previous, refs: {}, history: [] }, candidates: [], objects: [] }
      if (route === 'intake/drafts') return before
      if (route === 'intake/drafts/d1') return { ...before, revision: 2 }
      if (route.endsWith('/organize')) return { ...review, isNew: false, rootId: 'root', values: previous }
    })
    await render('library', 'a'); await type('搜索已关联来源', '水温'); await click(source.title); await click(`选择 ${source.title}`)
    await click('根据所选资料整理')
    const organize = [...host.querySelectorAll('button')].find(button => button.textContent === '整理')!
    await act(async () => organize.click())
    expect(host.querySelector('textarea')!.value).toBe(previous.coreQuestion)
    await click('采纳核心问题建议')
    expect(host.querySelector('textarea')!.value).toBe(topic.question)
    await click('确认更新')
    expect(calls.find(call => call.route.endsWith('/commit'))?.body).toMatchObject({ confirmQuestion: true, startChat: false, values: { coreQuestion: topic.question } })
    expect(host.querySelector<HTMLInputElement>('[aria-label="搜索已关联来源"]')!.value).toBe('水温')
    expect(props.onChat).not.toHaveBeenCalled()
    expect(props.onNavigate).not.toHaveBeenCalled()
  })
  it('recovers an accepted model operation after a lost reply without repeating it', async () => {
    vi.useFakeTimers()
    const withSelection = { ...draft, sources: [source] }
    let started = false
    bridge((route, _body, method) => {
      if (route === 'intake/overview') return { topics: [], drafts: [withSelection] }
      if (route === 'intake/drafts/d1') return method === 'PATCH' ? { ...withSelection, revision: 2 } : started ? queued : withSelection
      if (route.endsWith('/organize')) { started = true; throw new Error('response lost') }
    })
    await render('topics'); await click('继续整理')
    const submit = [...host.querySelectorAll('button')].find(button => button.textContent === '整理')!
    await act(async () => { submit.click(); submit.click() })
    expect(host.textContent).toContain('稍后回来')
    expect(calls.filter(call => call.route.endsWith('/organize'))).toHaveLength(1)
    await dispose()
    expect(calls.some(call => call.route.endsWith('/cancel'))).toBe(false)
  })
  it('blocks confirmation of superseded suggestions when the selected source is removed', async () => {
    bridge(route => {
      if (route === 'intake/overview') return { topics: [], drafts: [review] }
      if (route === 'intake/drafts/d1') return review
    })
    await render('topics'); await click('继续整理'); await click('返回选材'); await click('移除')
    expect(host.textContent).toContain('旧建议已过期')
    await click('返回问题卡')
    expect(find('确认并开始').hasAttribute('disabled')).toBe(true)
    expect(calls.some(call => call.method !== 'GET')).toBe(false)
  })
  it.each(['stale', 'review'])('resets a revoked %s draft to manual without suggestions, citations, files, or model access', async stage => {
    const previous = { ...review, stage, excluded: ['old-file-00000000000001'], values: { ...values, goal: '我的目标' } }
    bridge((route, body, method) => {
      if (route === 'intake/capabilities') return { ...caps, consent: false }
      if (route === 'intake/overview') return { topics: [], drafts: [previous] }
      if (route === 'intake/drafts/d1') return method === 'GET' ? previous : { ...draft, topicId: 'a', values: body.values, revision: 5 }
      if (route.endsWith('/commit')) return { ...saved, sessionId: 'manual-chat' }
    })
    await render('topics'); await click('继续整理')
    if (stage === 'review') { await type('研究对象', '手填对象'); await click('返回选材') }
    await click('移除'); await click('改为手填')
    const manualValues = { ...values, goal: '我的目标', subject: stage === 'review' ? '手填对象' : '' }
    expect(calls.find(call => call.method === 'PATCH')?.body).toEqual({
      manualReset: true, expectedRevision: 4, values: manualValues, sourceIds: [], excluded: [],
    })
    expect(host.querySelector('textarea')!.value).toBe('')
    expect(host.textContent).not.toMatch(/第 12 回合|查看原文|旧建议已过期/)
    await type('核心问题', '我手填的新问题'); await click('确认并开始')
    expect(calls.at(-1)?.body).toMatchObject({ expectedRevision: 5, confirmQuestion: true, values: { ...manualValues, coreQuestion: '我手填的新问题' } })
    expect(calls.some(call => /organize|preview|source-catalog/.test(call.route))).toBe(false)
    expect(props.onChat).toHaveBeenCalledWith('a', 'manual-chat', expect.any(AbortSignal))
  })
  it('preserves the original draft if manual reset is rejected', async () => {
    bridge((route, _body, method) => {
      if (route === 'intake/overview') return { topics: [], drafts: [review] }
      if (route === 'intake/drafts/d1') return method === 'GET' ? review : Response.json({ message: '草稿已更新' }, { status: 409 })
    })
    await render('topics'); await click('继续整理'); await type('研究目标', '手改目标')
    await click('返回选材'); await click('移除'); await click('改为手填')
    expect(host.textContent).toContain('草稿已更新')
    await click('返回问题卡')
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="研究目标"]')!.value).toBe('手改目标')
    expect(find('确认并开始').hasAttribute('disabled')).toBe(true)
    expect(calls.filter(call => call.method !== 'GET')).toHaveLength(1)
  })
  it('keeps an uncertain model delivery visible and never retries it automatically', async () => {
    vi.useFakeTimers()
    const interrupted = { ...queued, stage: 'blocked', run: { ...run, stage: 'blocked', reason: 'DELIVERY_UNCERTAIN' } }
    bridge(route => {
      if (route === 'intake/overview') return { topics: [], drafts: [interrupted] }
      if (route === 'intake/drafts/d1') return interrupted
    })
    await render('topics'); await click('继续整理')
    await act(async () => vi.advanceTimersByTimeAsync(6000))
    expect(host.textContent).toContain('无法确认投递，为避免重复调用产生额外消耗未自动重发')
    expect(calls.some(call => call.method !== 'GET')).toBe(false)
  })
  it('recovers a running draft, stops explicitly, and does not start or cancel on disposal', async () => {
    vi.useFakeTimers()
    bridge(route => {
      if (route === 'intake/overview') return { topics: [], drafts: [queued] }
      if (route === 'intake/drafts/d1') return queued
      if (route === 'intake/runs/r1/cancel') return { ...queued, stage: 'cancelled', revision: 4 }
    })
    await render('topics'); await click('继续整理')
    expect(host.querySelector('[data-slot="intake-running-banner"]')?.textContent).toContain('正在整理 1 个来源')
    expect(host.querySelector('[data-slot="intake-organizing-button"]')?.hasAttribute('disabled')).toBe(true)
    await click('稍后回来')
    expect(calls.some(call => call.route.endsWith('/cancel'))).toBe(false)
    await click('继续整理'); await click('停止整理')
    expect(host.textContent).toContain('已停止')
    await dispose()
    const count = calls.length
    await vi.advanceTimersByTimeAsync(5000)
    expect(calls).toHaveLength(count)
    expect(calls.filter(call => call.method === 'POST').map(call => call.route)).toEqual(['intake/runs/r1/cancel'])
  })
  it('warns upfront when the selected scope is likely to hit read limits', async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({
      ...source,
      id: `session-source-${String(i + 1).padStart(6, '0')}`,
      title: `批量会话 ${i + 1}`,
    }))
    bridge(route => {
      if (route === 'source-catalog/search') return { items: many, sources: [], next: undefined, degraded: false, reason: null }
      if (route === 'intake/drafts/d1') return { ...draft, sources: many, revision: 2 }
    })
    await render('create'); await type('课题名称', topic.title); await click('关联已有会话')
    for (const item of many) await click(`选择 ${item.title}`)
    await click('加入选择')
    expect(host.querySelector('[data-slot="intake-selection-summary"]')?.textContent).toContain('已选 7 项')
    expect(host.querySelector('[data-slot="intake-limit-hint"]')?.textContent).toContain('96 个片段')
    expect(host.textContent).toContain('超出上限的内容不会发送给模型')
  })
  it('annotates truncated coverage on the review card', async () => {
    const truncatedReview = { ...review, run: { ...review.run, stage: 'review', count: 96, skipped: 0, reason: 'SOURCE_TRUNCATED' } }
    bridge(route => {
      if (route === 'intake/overview') return { topics: [], drafts: [truncatedReview] }
      if (route === 'intake/drafts/d1') return truncatedReview
    })
    await render('topics'); await click('继续整理')
    const note = host.querySelector('[data-slot="intake-coverage-note"]')?.textContent ?? ''
    expect(note).toContain('覆盖提示')
    expect(note).toContain('96 个片段')
    expect(note).toContain('未覆盖')
    expect(note).toContain('返回选材')
  })
  it('lists the uncovered sessions and samples, then continues the remaining digest', async () => {
    const coverage = {
      total: 120, covered: 96, uncovered: 24, complete: false,
      sources: [{ sourceId: source.id, total: 120, covered: 96, selected: 96, uncovered: 24, reason: 'SOURCE_TRUNCATED' }],
      samples: [{ sourceId: source.id, label: '第 13 回合' }],
    }
    const partial = { ...review, run: { ...review.run, stage: 'review', count: 96, skipped: 0, reason: 'SOURCE_TRUNCATED', coverage } }
    bridge(route => {
      if (route === 'intake/overview') return { topics: [], drafts: [partial] }
      if (route === 'intake/drafts/d1') return partial
      if (route.endsWith('/organize')) return partial
    })
    await render('topics'); await click('继续整理')
    const note = host.querySelector('[data-slot="intake-coverage-note"]')?.textContent ?? ''
    expect(note).toContain('96 / 120')
    expect(note).toContain('24 个片段未覆盖')
    const list = host.querySelector('[data-slot="intake-uncovered-list"]')?.textContent ?? ''
    expect(list).toContain(source.title)
    expect(list).toContain('未覆盖 24 / 120 个片段')
    expect(list).toContain('第 13 回合')
    expect(host.textContent).toContain('继续整理会再次调用模型')
    await type('核心问题', '人工修订的核心问题')
    const button = [...host.querySelectorAll('button')].find(node => node.textContent?.includes('继续整理剩余部分'))!
    expect(button, host.textContent ?? '').toBeDefined()
    expect(button.textContent).toContain('24 个片段')
    await act(async () => button.click())
    expect(calls.find(entry => entry.method === 'PATCH')?.body).toMatchObject({
      values: { coreQuestion: '人工修订的核心问题' },
    })
    const call = calls.find(entry => entry.route.endsWith('/organize'))
    expect(call?.body).toMatchObject({ continuation: true, expectedRevision: partial.revision })
  })
  it('shows a source read failure as incomplete even when it produced no fragments', async () => {
    const coverage = {
      total: 1, covered: 1, uncovered: 0, complete: false,
      sources: [{ sourceId: source.id, total: 1, covered: 1, selected: 1, uncovered: 0, reason: 'SOURCE_UNREADABLE' }],
      samples: [],
    }
    const failed = { ...review, run: { ...review.run, stage: 'review', reason: 'SOURCE_UNREADABLE', coverage } }
    bridge(route => {
      if (route === 'intake/overview') return { topics: [], drafts: [failed] }
      if (route === 'intake/drafts/d1') return failed
    })
    await render('topics'); await click('继续整理')
    const note = host.querySelector('[data-slot="intake-coverage-note"]')?.textContent ?? ''
    expect(note).toContain('部分来源未能完整读取')
    expect(note).not.toContain('已覆盖本次全部')
    const list = host.querySelector('[data-slot="intake-uncovered-list"]')?.textContent ?? ''
    expect(list).toContain(source.title)
    expect(list).toContain('来源不可读')
    expect(host.textContent).not.toContain('继续整理剩余部分')
  })
  it('shows complete coverage without offering another model run', async () => {
    const coverage = {
      total: 4, covered: 4, uncovered: 0, complete: true,
      sources: [{ sourceId: source.id, total: 4, covered: 4, selected: 4, uncovered: 0, reason: null }],
      samples: [],
    }
    const complete = { ...review, run: { ...review.run, stage: 'review', reason: null, coverage } }
    bridge(route => {
      if (route === 'intake/overview') return { topics: [], drafts: [complete] }
      if (route === 'intake/drafts/d1') return complete
    })
    await render('topics'); await click('继续整理')
    expect(host.querySelector('[data-slot="intake-coverage-note"]')?.textContent).toContain('已覆盖本次全部 4 个片段')
    expect(host.textContent).not.toContain('继续整理剩余部分')
    expect(host.querySelector('[data-slot="intake-uncovered-list"]')).toBeNull()
  })
})
