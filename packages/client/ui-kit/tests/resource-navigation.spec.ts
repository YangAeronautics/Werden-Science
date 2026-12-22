// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { mountResearchSurface, type MountedResearchSurface } from '../src/client/research-surface.tsx'
import { workspaceReader } from '../src/client/workspace-reader.ts'

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value() {} })
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value() {} })
})
let surface: MountedResearchSurface | undefined
afterEach(async () => {
  await act(async () => { surface?.unmount(); surface = undefined })
  document.body.replaceChildren(); vi.unstubAllGlobals()
})

it('opens live thread file links, delivered files and citation badges inside the real detail panel', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('EventSource', class extends EventTarget { close() {} })
  const binding = { sessionId: 's', presetId: 'werden-supervisor', title: '主管' }
  const calls: URL[] = []
  const messages = [{ id: 'assistant-1', role: 'assistant', parts: [{type:'text', text:'[定位文件](werden:file/src/a%20b.txt#L2) [[cite:anchor-1]] [查看草稿](werden:text-draft/my-draft) [文字素材](werden:text-entry/t1) [实验条目](werden:experiment-entry/e1) [科研绘图](werden:tavotto/workspace)'}],
    citations: [{ id:'anchor-1', index:1, paperTitle:'论文原文', state:'located', address:'werden:anchor/anchor-1' }],
    deliverables: [{ id:'file-2', kind:'file', title:'提交的文件', path:'result.txt', address:'werden:file/result.txt' }] }]
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'https://host.local'); calls.push(url)
    const path = url.pathname.replace('/werden/api/', '')
    if (path === 'sessions') return Response.json(init?.method === 'POST' ? binding : [binding])
    if (path === 'sessions/s') return Response.json({binding,running:false,messages})
    if (path === 'workspace/entries') return Response.json(url.search ? { path:url.searchParams.get('path'),name:'a b.txt',kind:'file',version:'v1' } : {entries:[],truncated:false})
    if (path === 'workspace/file') return Response.json({ offset:1,text:'first\n真实第二行',eof:true,version:'v1' })
    if (path === 'resource') return Response.json({ address:'werden:anchor/anchor-1',kind:'anchor',resource:{paperId:'p1',anchorId:'anchor-1',parseId:'v1',text:'已登记的原文',page:3,precision:'page'} })
    if (path === 'papers/p1/reader') return Response.json({ paper:{id:'p1',title:'已登记论文',authors:'Author',year:2026,venue:'Journal',stage:'ready',topicIds:[]},stage:'ready',parseId:'v1',documentChecksum:'v',blocks:[],sentences:[],textMaterials:[] })
    if (path === 'writing/drafts/my-draft') return Response.json({draftId:'my-draft',title:'指定草稿',content:'精确定位草稿',updatedAt:1})
    if (path === 'text-materials/t1') return Response.json({entryId:'t1',paperId:'p1',paperTitle:'唯一条目论文',parseId:'v1',sentenceId:'s1',documentChecksum:'digest',originalText:'唯一引用句',zhTranslation:'译文',sectionTag:'Results',intentTag:'实验涨点归因',topicTags:[],page:3,rects:null,provenanceStatus:'live',createdAt:1,updatedAt:1})
    if (path === 'experiments/e1') return Response.json({entryId:'e1',paperId:'p1',paperTitle:'唯一实验论文',methodName:'精确实验',dataset:'数据集A',taskDomain:'测试',publishedYm:'2026-01',setting:'实验条件',sentenceQuote:'实验原句',metrics:[],tags:[],conclusionZh:'结论',provenanceStatus:'live'})
    if (path.startsWith('figure-studio/')) return Response.json({code:'UNAVAILABLE',message:'绘图环境未就绪'}, {status:503})
    if (path === 'models') return Response.json({groups:[],default:null})
    return Response.json({})
  })
  const stage = document.createElement('div'), sidebar = document.createElement('div')
  document.body.append(stage, sidebar)
  await act(async () => { surface = mountResearchSurface({stage,sidebar,colorMode:'light',onExit() {},data:{agents:[{id:'werden-supervisor',role:'总控',kind:'auto',description:'总控',name:'主管'}]}}) })
  const click = async (el: HTMLElement | undefined | null) => { expect(el).toBeTruthy(); await act(async () => { el!.click() }) }
  const history = stage.querySelector<HTMLButtonElement>('[data-slot="research-session-history"]')!
  await act(async () => {
    history.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    history.click()
  })
  await click(
    document.querySelector('[data-slot="research-agent-new-session"]') ??
      document.querySelector('[data-slot="research-supervisor-session"]'),
  )
  await click([...stage.querySelectorAll<HTMLElement>('a,button')].find(el => el.textContent === '定位文件'))
  const detail = () => stage.querySelector<HTMLElement>('[aria-label="详情栏"]')!
  expect(detail().querySelector('[data-slot="document-preview"]')).not.toBeNull()
  expect(detail().querySelector('[data-line="2"]')?.textContent).toContain('真实第二行')
  expect(calls.some(u => u.searchParams.get('path') === 'src/a b.txt')).toBe(true)
  const deliverableCard = stage.querySelector<HTMLElement>('[data-slot="turn-deliverable-card"]')
  expect(deliverableCard?.textContent).toContain('提交的文件')
  await click(deliverableCard)
  expect(detail().textContent).toContain('result.txt')
  expect(stage.querySelector('[data-slot="citation-badge"]')).toBeNull()
  await click(stage.querySelector('[data-slot="citation"][data-state-verification]'))
  expect(detail().textContent).toContain('已登记的原文'); expect(detail().textContent).toContain('已登记论文')
  expect(calls.some(u => u.pathname.endsWith('/papers/p1/reader'))).toBe(true)
  const openLink = async (title: string) => click([...stage.querySelectorAll<HTMLElement>('a,button')].find(el => el.textContent === title))
  await openLink('查看草稿'); expect(detail().querySelector<HTMLTextAreaElement>('[data-slot="writing-draft-input"]')?.value).toBe('精确定位草稿')
  await openLink('文字素材'); expect(detail().textContent).toContain('唯一引用句')
  await openLink('实验条目'); expect(detail().querySelector('[data-slot="experiment-library-panel"]')).not.toBeNull()
  expect(detail().textContent).toContain('精确实验')
  await click(detail().querySelector('[data-experiment-view="recipes"]')); expect(detail().textContent).toContain('精确实验')
  await openLink('科研绘图'); expect(detail().querySelector('[data-slot="tavotto-detail-pane"]')).not.toBeNull()
  await act(async () => { surface!.unmount(); surface = undefined }); expect(stage.childElementCount).toBe(0); expect(sidebar.childElementCount).toBe(0)
}, 15_000) // Includes mounting and eight real panel transitions under jsdom, not a unit-time budget.

it('reads bytes with the exact scoped path, version and signal, exposing failures', async () => {
  const mock = vi.fn().mockResolvedValueOnce(new Response(new Uint8Array([1,2]), {headers:{'X-Workspace-Version':'v1'}}))
    .mockResolvedValueOnce(Response.json({code:'DENIED',message:'禁止读取'}, {status:403}))
  vi.stubGlobal('fetch', mock)
  const signal = new AbortController().signal
  expect(await workspaceReader.readBytes('werden:file/a%20b.pdf',signal)).toEqual({data:new Uint8Array([1,2]),version:'v1'})
  expect(mock).toHaveBeenCalledWith('/werden/api/workspace/bytes?path=a+b.pdf', { credentials:'same-origin', signal })
  await expect(workspaceReader.readBytes('werden:file/a%20b.pdf',signal)).rejects.toThrow('禁止读取')
})
