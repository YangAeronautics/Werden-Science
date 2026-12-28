// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import type { ObjectDetail, ObjectDetailKind } from '@werden-science/dsh-contracts'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { availableAction, checkSnapshot, objectTab, projectedNode } from '../src/client/object-detail.ts'
import { ObjectDetailController } from '../src/client/object-detail-controller.tsx'
import { TavottoDetailPane } from '../src/client/tavotto-panel.tsx'
import { mountResearchSurface, type ResearchSurfaceData } from '../src/client/research-surface.tsx'
import type { ResearchDetailTab, ResearchExperimentEntry, ResearchGraphNode } from '../src/client/registry/blocks/agent-ui/research-workbench/research-types.ts'
import { buildDemoQuestionCanvasSnapshot } from './fixtures/question-canvas-fixture.ts'

const topicId = 'scope'
const objectId = 'obj-exp-v1'
const address = `werden:experiment/${objectId}`
const detailRoute = `objects/${objectId}/detail?topicId=scope&kind=experiment`
const node: ResearchGraphNode = { id: objectId, topicId, kind: 'experiment', title: '登记实验', state: 'done', x: 0, y: 0 }
const topic = { id: topicId, title: '当前课题', nodes: [], summary: '' }
const placement = (kind: ObjectDetailKind = 'experiment', version?: number) => objectTab(`werden:${kind}/${objectId}`, topicId, [node], version)!
function snapshot(kind: ObjectDetailKind = 'experiment', version = 0, revision = 4): ObjectDetail {
  const source = version ? 'version' : 'draft'
  const name = kind === 'survey' ? 'report.md' : 'notes.md'
  const text = version ? `历史稿 ${version}` : `真实稿 ${revision}`
  const file = { name, address: `werden:file/object-preview/${objectId}/${source}-${version || revision}/${name}`,
    size: 12, format: 'markdown' as const, text }
  return {
    objectId, topicId, address: `werden:${kind}/${objectId}`, kind, title: '登记实验', role: 'primary', sharedTopicCount: 2,
    source, version, draftRevision: revision, versions: [1, 2], currentVersion: 2,
    files: [file], primary: file, anchors: [], degraded: false, capabilities: { freeze: true, rollback: true },
  }
}

const stage = document.createElement('div')
const sidebar = document.createElement('div')
const scope = () => stage.querySelector<HTMLElement>('[data-slot="object-detail"]')
const button = (label: string, root: Element = stage) => [...root.querySelectorAll('button')].find(b =>
  b.textContent?.trim() === label || b.getAttribute('aria-label') === label)
const click = (target: HTMLElement | undefined | null) => act(async () => { expect(target).toBeTruthy(); target!.click() })
let context: Context
beforeEach(() => {
  context = new Context()
  stage.setAttribute('data-werden-ui', '')
  document.body.append(sidebar, stage)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('EventSource', class extends EventTarget { close() {} })
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: () => undefined })
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: () => undefined })
})
afterEach(async () => {
  await act(async () => { await context.fiber.dispose() })
  expect(sidebar.childElementCount + stage.childElementCount).toBe(0)
  expect(document.querySelector('[data-slot="select-content"]')).toBeNull()
  stage.remove()
  sidebar.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function versionAction(label: string) {
  if (!document.querySelector('[data-slot="popover-content"]')) await click(button('版本与操作'))
  await click(button(label, document.body))
}

function bridge(read: (route: string, init?: RequestInit) => Response | Promise<Response> | undefined) {
  const calls: { route: string; init?: RequestInit }[] = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const route = String(url).replace('/werden/api/', '')
    calls.push({ route, init })
    return read(route, init) ?? Response.json(route === 'sessions' ? [] : {})
  })
  return calls
}

async function mount(data: ResearchSurfaceData = {}) {
  await act(async () => {
    context.effect(() => {
      const surface = mountResearchSurface({ sidebar, stage, colorMode: 'dark', onExit() {}, refreshCanvas: async () => undefined,
        data: { topics: [topic], graphNodes: [node], questionCanvas: buildDemoQuestionCanvasSnapshot(topicId), ...data } })
      return () => surface.unmount()
    })
  })
}

function controller() {
  const root = createRoot(stage)
  context.effect(() => () => root.unmount())
  const onVersion = vi.fn(), onReady = vi.fn(), onOpenAnchor = vi.fn(async () => undefined)
  const render = (tab: ResearchDetailTab) => act(async () => {
    root.render(createElement(ObjectDetailController, { tab, topicId, onVersion, onReady, onOpenAnchor }))
  })
  return { render, onVersion, onReady, onOpenAnchor }
}

async function startChat() {
  const trigger = stage.querySelector<HTMLButtonElement>('[data-slot="research-session-history"]')
  expect(trigger, 'research-session-history').not.toBeNull()
  await act(async () => {
    trigger!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
  })
  let entry: Element | null = null
  for (let attempt = 0; attempt < 20 && entry === null; attempt += 1) {
    entry =
      document.querySelector('[data-slot="research-agent-new-session"]') ??
      document.querySelector('[data-slot="research-supervisor-session"]')
    if (entry === null) {
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 25))
      })
    }
  }
  if (entry === null) {
    await act(async () => {
      trigger!.click()
    })
    for (let attempt = 0; attempt < 20 && entry === null; attempt += 1) {
      entry =
        document.querySelector('[data-slot="research-agent-new-session"]') ??
        document.querySelector('[data-slot="research-supervisor-session"]')
      if (entry === null) {
        await act(async () => {
          await new Promise(resolve => setTimeout(resolve, 25))
        })
      }
    }
  }
  await click(entry)
}
function chat(route: string, init: RequestInit | undefined, artifacts: { address: string; path: string; version?: number }[]) {
  const binding = { sessionId: 's', topicId, presetId: 'werden-supervisor', title: '总控' }
  if (route === 'sessions') return Response.json(init?.method === 'POST' ? binding : [binding])
  if (route === 'sessions/s') return Response.json({ binding, running: false,
    messages: [{ id: 'answer', role: 'assistant', parts: artifacts.map(item => ({ type: 'artifact', ...item })) }] })
  if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
}
const card = (name: string) => [...stage.querySelectorAll('button')].find(b => b.textContent?.includes(name))
async function selectPreset(name: string) {
  await act(async () => {
    const trigger = stage.querySelector<HTMLButtonElement>('[data-slot="research-agent-select-trigger"]')
    if (trigger && trigger.getAttribute('data-state') !== 'open') trigger.click()
  })
  await click(card(name))
}

describe('scoped Object right panel', () => {
  it.each([true, false])('moves only secondary file notices below a rendered preview (preview=%s)', async available => {
    const data = snapshot()
    const file = { name: 'data.csv', format: 'csv', size: 12, text: 'metric,value\ndrift,2',
      address: `werden:file/object-preview/${objectId}/draft-4/data.csv` }
    const issues = [
      { scope: 'file', code: 'PREVIEW_UNSUPPORTED', message: '附件格式不支持' },
      { scope: 'document', code: 'INVALID_OBJECT_DOCUMENT', message: '实验文档损坏' },
    ]
    bridge(route => route === detailRoute ? Response.json({ ...data, degraded: true, issues,
      reason: issues.map(issue => issue.message).join('；'), primary: available ? file : undefined, files: available ? [file] : [] }) : undefined)
    await controller().render(placement())
    expect(scope()?.textContent?.match(/附件格式不支持/g)).toHaveLength(1)
    const alerts = [...stage.querySelectorAll('[role="alert"]')].map(el => el.textContent).join(' ')
    expect(alerts).toContain('实验文档损坏')
    if (available) {
      expect(alerts).not.toContain('附件格式不支持')
      expect(scope()?.textContent).toMatch(/实验文档损坏.*drift.*附件格式不支持/s)
    } else {
      expect(alerts).toContain('附件格式不支持')
      expect(stage.querySelector('[data-slot="deferred-preview-note"]')).toBeNull()
    }
  })

  it('routes the eight kinds to a host tab, never treating proof, assets, an experiment entry or a question payload as that object', () => {
    for (const kind of ['survey', 'idea', 'experiment', 'dataset', 'figure', 'manuscript', 'patent', 'deck'] as const) {
      const tab = placement(kind, 2)
      expect(tab).toMatchObject({ kind: 'object-detail', address: `werden:${kind}/${objectId}`, version: 2, previewTopicId: topicId })
      expect(checkSnapshot(snapshot(kind, 2), tab, topicId).kind).toBe(kind)
      expect(placement(kind).id).toBe(tab.id)
    }
    for (const kind of ['proof', 'anchor', 'material', 'qc-object', 'experiment-entry', 'paper']) {
      expect(objectTab(`werden:${kind}/${objectId}`, topicId, [node])).toBeUndefined()
    }
    expect(() => objectTab('werden:idea/../draft', topicId, [])).toThrow()
    expect(() => objectTab(address, topicId, [], -1)).toThrow()
    const obj = buildDemoQuestionCanvasSnapshot(topicId).objects.find(o => o.id === objectId)!
    expect(projectedNode(obj, topicId, [node])).toBe(node)
    expect(projectedNode(obj, topicId, [{ ...node, topicId: 'other' }])).toBeUndefined()
    expect(projectedNode({ ...obj, address: 'werden:qc-object/abc' }, topicId, [node])).toBeUndefined()
    expect(projectedNode({ ...obj, state: 'archived' }, topicId, [node])).toBeUndefined()
    expect(projectedNode(obj, topicId, [{ ...node, kind: 'dataset' }])).toBeUndefined()
    expect(() => checkSnapshot(snapshot('survey'), placement('survey'), topicId)).toThrow()
    expect(() => checkSnapshot(snapshot(), placement('experiment', 1), topicId)).toThrow()
    expect(() => checkSnapshot({ ...snapshot(), topicId: 'other' }, placement(), topicId)).toThrow()
    for (const kind of ['survey', 'figure'] as const) expect(availableAction(snapshot(kind, 1), 1)).toBeUndefined()
    expect(availableAction({ ...snapshot(), role: 'shared' })).toBeUndefined()
    expect(availableAction({ ...snapshot(), source: 'assets' })).toBeUndefined()
  })

  it('opens chat v1 then canvas default into the same tab, and inserts an unsent composer reference', async () => {
    const calls = bridge((route, init) => {
      if (route === detailRoute) return Response.json(snapshot())
      if (route === `${detailRoute}&version=1`) return Response.json(snapshot('experiment', 1))
      return chat(route, init, [{ address, path: '查看实验快照', version: 1 }])
    })
    await mount()
    await startChat()
    await click(card('查看实验快照'))
    expect(scope()?.textContent).toContain('历史稿 1')
    expect(button('围绕此对象提问')).toBeUndefined()
    await click(button('占满舞台'))
    expect(scope()?.dataset.version).toBe('1')
    await click(button('恢复一半宽度'))
    await click(button('画布'))
    const exp = [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="qc-object-node"][data-object-kind="experiment"]')]
      .find(item => item.textContent?.includes('Ma=6'))
    await click(exp)
    expect(scope()?.textContent).toContain('真实稿 4')
    expect(scope()?.textContent).not.toContain('历史稿')
    expect(stage.querySelectorAll('[data-slot="research-detail-tab"]')).toHaveLength(1)
    expect(scope()?.querySelector('[data-slot="research-record-header"] [aria-label="围绕此对象提问"]')?.textContent).toBe('提问')
    expect(stage.querySelectorAll('[aria-label="围绕此对象提问"]')).toHaveLength(1)
    expect(scope()?.querySelector('[data-slot="breadcrumb-page"] [title]')?.getAttribute('title')).toBe('登记实验')
    expect(stage.querySelector('[data-slot="experiment-library-panel"]')).toBeNull()
    expect(calls.some(c => c.route.startsWith('experiments/') || c.route.startsWith('resource?'))).toBe(false)
    await click(button('围绕此对象提问'))
    expect(stage.textContent).toContain(node.title)
    expect(calls.some(c => c.route.endsWith('/prompt'))).toBe(false)
  })

  it('rereads the same placement when the selected session changes and never carries its previous open record', async () => {
    let session = 0
    const sessions: string[] = []
    bridge((route, init) => {
      if (route === 'sessions' && init?.method === 'POST') session++
      const binding = { sessionId: `s${session}`, topicId, presetId: 'werden-experiment', title: '实验分身' }
      if (route === 'sessions') return Response.json(init?.method === 'POST' ? binding : [])
      if (route.startsWith('sessions/')) return Response.json({ binding, running: false,
        messages: [{ id: 'answer', role: 'assistant', parts: [{ type: 'artifact', path: '实验稿', address }] }] })
      if (route === detailRoute) { sessions.push(binding.sessionId); return Response.json(snapshot('experiment', 0, session)) }
      return Response.json({})
    })
    await mount({
      agents: [
        { id: 'werden-supervisor', name: '小准 · 课题总控', role: '总控', kind: 'auto', description: '总控' },
        { id: 'werden-experiment', name: '实验分身', role: '实验', kind: 'specialist', description: '实验' },
      ],
    })
    await selectPreset('实验分身')
    await startChat()
    await click(card('实验稿'))
    expect(scope()?.textContent).toContain('真实稿 1')
    await startChat()
    expect(scope()?.textContent).toContain('真实稿 2')
    expect(scope()?.textContent).not.toContain('真实稿 1')
    expect(sessions).toEqual(['s1', 's2'])
  })

  it('keeps research decisions explicit in the live composer and rereads only the matching object after an applied receipt', async () => {
    const binding = { sessionId: 'review', topicId, presetId: 'werden-supervisor', title: '总控' }
    const decision = { id: 'decision-1', objectId, topicId, sessionId: binding.sessionId, channel: 'werden-decision', type: 'approval',
      title: '测试科研决定', detail: '测试差异与实际影响', summary: '测试待决建议', expectedRevision: 4,
      digest: 'd'.repeat(64), expiresAt: Date.now() + 60_000 }
    let applied = false
    const calls = bridge((route, init) => {
      if (route === 'sessions') return Response.json(init?.method === 'POST' ? binding : [])
      if (route === 'sessions/review') return Response.json({ binding, permission: 'danger-full-access', running: false,
        capabilities: { objectDecisions: true }, messages: [{ id: 'answer', role: 'assistant', parts: [{ type: 'artifact', address, path: '查看待决对象' }] }] })
      if (route === 'sessions/review/object-decisions') return Response.json({ sessionId: 'review', topicId,
        pending: applied ? [] : [decision], receipts: [] })
      if (route === 'sessions/review/object-decisions/decision-1') {
        applied = true
        return Response.json({ id: decision.id, sessionId: 'review', objectId, topicId, status: 'applied', draftRevision: 5, reason: '附加事项需另行核对' })
      }
      if (route === detailRoute) return Response.json(snapshot('experiment', 0, applied ? 5 : 4))
      return Response.json({})
    })
    await mount()
    await startChat()
    await click(card('查看待决对象'))
    expect(scope()?.textContent).toContain('真实稿 4')
    expect(scope()?.querySelector('[data-slot="approval-panel"]')).toBeNull()
    const approval = stage.querySelector<HTMLElement>('[data-slot="approval-panel"]')!
    expect(approval.textContent).toContain('测试差异与实际影响')
    expect(approval.textContent).not.toContain('本会话始终允许')
    expect(applied).toBe(false)
    const approve = button('确认本次变更', approval)!
    expect(approve).toBeDefined()
    await act(async () => { approve.click(); approve.click() })
    const sent = calls.filter(c => c.route.endsWith('/object-decisions/decision-1'))
    expect(sent).toHaveLength(1)
    expect(JSON.parse(String(sent[0]?.init?.body))).toEqual({ decision: 'accept', expectedRevision: 4, digest: decision.digest })
    expect(scope()?.textContent).toContain('真实稿 5')
    expect(stage.textContent).toContain('附加事项需另行核对')
    expect(stage.querySelector('[data-slot="approval-panel"]')).toBeNull()
  })

  it('keeps an in-flight decision scoped to its exact object and discards a receipt after switching sessions', async () => {
    let session = 0
    const otherId = 'obj-exp-mesh'
    const otherAddress = `werden:experiment/${otherId}`
    const request = Promise.withResolvers<Response>()
    const calls = bridge((route, init) => {
      if (route === 'sessions' && init?.method === 'POST') session++
      const binding = { sessionId: `s${session}`, topicId, presetId: 'werden-experiment', title: '实验分身' }
      if (route === 'sessions') return Response.json(init?.method === 'POST' ? binding : [])
      if (route === 'sessions/s1/object-decisions/d') return request.promise
      if (route.endsWith('/object-decisions')) return Response.json({ sessionId: binding.sessionId, topicId,
        pending: session === 1 ? [{ id: 'd', topicId, objectId, sessionId: 's1', channel: 'werden-decision', type: 'approval',
          title: '实验一建议', detail: '不可带入实验二', summary: '测试', expectedRevision: 4,
          digest: 'd'.repeat(64), expiresAt: Date.now() + 60_000 }] : [], receipts: [],
      })
      if (route.startsWith('sessions/')) return Response.json({ binding, running: false, permission: 'workspace-write',
        capabilities: { objectDecisions: true }, messages: [{ id: 'answer', role: 'assistant', parts: [
          { type: 'artifact', path: '查看实验一', address }, { type: 'artifact', path: '查看实验二', address: otherAddress },
        ] }] })
      if (route.startsWith('objects/')) {
        const id = route.split('/')[1]!
        const na = { status: 'na', note: '' }
        return Response.json({ ...snapshot(), objectId: id, address: `werden:experiment/${id}`, files: [],
          report: { layoutHash: 'a'.repeat(64), editable: true, groups: [{ id: 'g', heading: `编排 ${id}`, changed: false,
            refs: [{ kind: 'figure', objectId: 'f', itemId: 'f', title: '历史图', sha256: 'd'.repeat(64), revision: 1, changed: false, available: true }] }], candidates: [] },
          document: { schemaVersion: 1, protocol: { kind: 'exploratory', objective: '测量', variables: { independent: [], dependent: [], controlled: [] },
            baselines: [], successAndKillCriteria: { primaryMetric: '偏差', expectedDirection: 'lower', killThreshold: '未下降' },
            lock: { locked: false, postLockAmendments: [] } }, runs: [], resultTables: [], repoRefs: [],
            evidenceChain: { evalIntegrityAudit: { overallStatus: 'pending', auditorAgentId: 'review', checks: { dataLeakage: na,
              metricSemantics: na, alignmentAndEdgeCases: na, formulaVsCode: na, conversionPenaltyChecks: [] } },
              finalVerdict: { status: 'pending', summary: '' }, claims: [] } },
        })
      }
      return Response.json({})
    })
    await mount({
      graphNodes: [node, { ...node, id: otherId, title: '登记实验二' }],
      agents: [
        { id: 'werden-supervisor', name: '小准 · 课题总控', role: '总控', kind: 'auto', description: '总控' },
        { id: 'werden-experiment', name: '实验分身', role: '实验', kind: 'specialist', description: '实验' },
      ],
    })
    await selectPreset('实验分身')
    await startChat()
    await click(card('查看实验一'))
    expect(scope()?.textContent).toContain('等待在对话中确认')
    expect(button('调整编排')).toBeUndefined()
    await click(card('查看实验二'))
    expect(scope()?.textContent).not.toContain('等待在对话中确认')
    expect(button('调整编排')).toBeDefined()
    const approval = stage.querySelector('[data-slot="approval-panel"]')!
    await click(button('确认本次变更', approval))
    expect(approval.getAttribute('aria-busy')).toBe('true')
    await startChat()
    expect(calls.find(c => c.route === 'sessions/s1/object-decisions/d')?.init?.signal?.aborted).toBe(true)
    await act(async () => request.resolve(Response.json({ id: 'd', sessionId: 's1', topicId, objectId, status: 'applied', draftRevision: 12 })))
    expect(scope()?.dataset.objectId).toBe(otherId)
    expect(stage.textContent).not.toContain('科研决定已应用')
    expect(stage.textContent).not.toContain('不可带入实验二')
    expect(calls.filter(c => c.route === detailRoute)).toHaveLength(1)
    await click(card('查看实验一'))
    expect(button('调整编排')).toBeDefined()
  })

  it('only submits the precise manuscript range on an explicit question to the original session', async () => {
    const id = 'e8a38187-80c0-47c1-924c-39ebe350faf9'
    const binding = { sessionId: 'writer', topicId, presetId: 'werden-supervisor', title: '总控' }
    const text = 'The experiment covers two ranges.'
    const file = { name: 'main.tex', format: 'tex', size: text.length, text, sha256: 'c'.repeat(64),
      fileId: 'a'.repeat(64), address: `werden:file/object-preview/${id}/version-1/main.tex` }
    const address = `werden:manuscript/${id}`
    const snapshotKey = 'b'.repeat(64)
    const calls = bridge((route, init) => {
      if (route === 'sessions') return Response.json(init?.method === 'POST' ? binding : [])
      if (route === 'sessions/writer') return Response.json({ binding, running: false, capabilities: { manuscriptSelection: true },
        messages: [{ id: 'answer', role: 'assistant', parts: [{ type: 'artifact', address, path: '查看论文源稿', version: 1 }] }] })
      if (route === `objects/${id}/detail?topicId=scope&kind=manuscript&version=1`) return Response.json({
        ...snapshot('manuscript', 1), objectId: id, address, files: [file], snapshotKey, fileIndex: [{ ...file, state: 'inline' }],
      })
      return Response.json({})
    })
    await mount({ graphNodes: [{ ...node, id, kind: 'manuscript' }] })
    await startChat()
    await click(card('查看论文源稿'))
    expect(button('带选段提问')).toBeUndefined()
    const code = scope()!.querySelector<HTMLElement>('[data-slot="code-block-code"]')!
    const selection = document.getSelection()!
    const range = document.createRange()
    range.setStart(code.firstChild!, 4)
    range.setEnd(code.firstChild!, 14)
    selection.removeAllRanges()
    selection.addRange(range)
    await act(async () => { code.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })) })
    await click(button('带选段提问'))
    const callsToPrompt = () => calls.filter(c => c.route.endsWith('/prompt'))
    expect(callsToPrompt()).toHaveLength(0)
    expect(stage.textContent).toContain('稿件选段 · v1')
    const input = stage.querySelector('textarea')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, '请解释这段。')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click(button('发送消息'))
    expect(callsToPrompt()).toHaveLength(1)
    expect(JSON.parse(String(callsToPrompt()[0]?.init?.body))).toEqual({ text: '请解释这段。', manuscriptSelection: {
      objectId: id, topicId, version: 1, source: 'version', draftRevision: 4, snapshotKey, fileId: file.fileId,
      sha256: file.sha256, start: 4, end: 14, quote: 'experiment',
    } })
  })

  it('uses the entry id for library references and never resolves a ghost as a writable placement', async () => {
    const ghost = { ...node, ghost: { topicId: 'origin', topicTitle: '外部课题' } }
    const calls = bridge((route, init) => {
      if (route === 'experiments/row.1') return Response.json({
        entryId: 'row.1', methodName: '测试公共指标', dataset: 'SyntheticDataset', taskDomain: '测试', setting: '对照条件',
        metrics: [{ metricName: 'FixtureScore', value: 37, direction: 'neutral' }], tags: [], conclusionZh: '仅用于路由测试',
        paperId: '', paperTitle: '', parseId: '', sentenceId: '', sentenceQuote: 'FixtureScore 37.', page: null,
        documentChecksum: '', provenanceStatus: 'unanchored', sourceCitation: '测试条目 · 非出版物',
        unanchoredReason: '仅用于隔离验收，无论文来源', publishedYm: '2026-01', updatedAt: 1,
      } satisfies ResearchExperimentEntry)
      return chat(route, init, [{ address: 'werden:experiment-entry/row.1', path: '指标来源' }, { address, path: '外部实验对象' }])
    })
    await mount({ graphNodes: [{ ...node, topicId: 'origin' }, ghost] })
    await startChat()
    await click(card('指标来源'))
    expect(stage.querySelector('[data-slot="experiment-library-panel"]')).not.toBeNull()
    await click(card('外部实验对象'))
    expect(stage.querySelector('[data-slot="research-object-preview"]')?.textContent).toContain('只读引用')
    expect(button('转到来源课题')).toBeDefined()
    expect(button('引入并共享到本课题')).toBeDefined()
    expect(button('冻结当前稿')).toBeUndefined()
    expect(button('围绕此对象提问')).toBeUndefined()
    expect(calls.some(c => c.route.startsWith('objects/') || c.route.startsWith('resource?'))).toBe(false)
  })

  it('does not authorize a stale read on reopening, switching version, permission failure or disposal', async () => {
    const pending: { resolve: (value: Response) => void; signal: AbortSignal }[] = []
    bridge((_route, init) => new Promise<Response>(resolve => pending.push({ resolve, signal: init!.signal! })))
    const { render, onReady } = controller()
    await render(placement())
    await act(async () => pending[0]!.resolve(Response.json(snapshot())))
    expect(scope()?.textContent).toContain('真实稿 4')
    await render(placement())
    expect(scope()).toBeNull()
    expect(onReady).toHaveBeenLastCalledWith(null)
    await render(placement('experiment', 1))
    expect(pending[1]!.signal.aborted).toBe(true)
    await act(async () => pending[2]!.resolve(Response.json(snapshot('experiment', 1))))
    await act(async () => pending[1]!.resolve(Response.json(snapshot())))
    expect(scope()?.textContent).toContain('历史稿 1')
    expect(scope()?.textContent).not.toContain('真实稿')
    await render(placement('experiment', 2))
    await act(async () => pending[3]!.resolve(Response.json({ code: 'DENIED' }, { status: 403 })))
    expect(scope()).toBeNull()
    expect(stage.textContent).toContain('v2 不可读')
    expect(stage.textContent).toContain('无权访问')
    await click(button('重试'))
    await act(async () => { await context.fiber.dispose() })
    expect(pending[4]!.signal.aborted).toBe(true)
    await act(async () => pending[4]!.resolve(Response.json(snapshot('experiment', 2))))
    expect(stage.childElementCount).toBe(0)
  })

  it('confirms a scoped freeze once, rereads after conflict and never auto-retries a mutation', async () => {
    let revision = 4
    const calls = bridge((route, init) => {
      expect(route).toBe(detailRoute)
      if (init?.method === 'POST') {
        revision++
        return Response.json({ code: 'VERSION_CONFLICT' }, { status: 409 })
      }
      return Response.json(snapshot('experiment', 0, revision))
    })
    const { render } = controller()
    await render(placement())
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
    await versionAction('冻结当前稿')
    expect(calls).toHaveLength(1)
    expect(confirm.mock.calls[0]?.[0]).toContain('全部 2 个课题')
    expect(confirm.mock.calls[0]?.[0]).toContain('不包含附件')
    await versionAction('冻结当前稿')
    expect(calls.map(c => c.init?.method)).toEqual(['GET', 'POST', 'GET'])
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({ action: 'freeze', expectedRevision: 4 })
    expect(scope()?.textContent).toContain('未覆盖')
    expect(scope()?.textContent).toContain('真实稿 5')
  })

  it('never offers a write on explicit read-only or empty snapshots or on an aborted re-entry', async () => {
    let content = { ...snapshot(), files: [] as ObjectDetail['files'] }
    const calls = bridge(() => Response.json(content))
    const { render } = controller()
    await render(placement())
    await click(button('版本与操作'))
    expect(button('冻结当前稿', document.body)).toBeUndefined()
    content = { ...snapshot(), capabilities: { freeze: false, rollback: false } }
    await render(placement())
    await click(button('版本与操作'))
    expect(button('冻结当前稿', document.body)).toBeUndefined()
    content = snapshot()
    await render(placement())
    vi.stubGlobal('confirm', undefined)
    await versionAction('冻结当前稿')
    expect(calls.filter(c => c.init?.method === 'POST')).toHaveLength(0)
  })

  it('restores only from the selected immutable version using the current concurrency token', async () => {
    const calls = bridge((_route, init) => init?.method === 'POST'
      ? Response.json({ objectId, draftRevision: 5, currentVersion: 3 })
      : Response.json(snapshot('experiment', 1)))
    const { render, onVersion } = controller()
    await render(placement('experiment', 1))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await versionAction('恢复为新版本')
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('未冻结的修改会丢失'))
    expect(calls[1]?.route).toBe(detailRoute)
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({ action: 'rollback', expectedRevision: 4, version: 1 })
    expect(onVersion).toHaveBeenCalledOnce()
  })
})

describe('Tavotto and source anchors inside an object detail', () => {
  const figureAddress = `werden:figure/${objectId}`
  const figureRoute = `figure-studio/object/${objectId}`
  const previewUrl = `/werden/api/${figureRoute}/preview/plot.png`
  const inspect = {
    available: true, degraded: false, objectId, topicId, address: figureAddress, status: 'active', kind: 'figure',
    versions: [1, 2], currentVersion: 2, draftRevision: 4, draftFiles: ['plot.png'], assets: [], scripts: [],
    primaryPreviewUrl: previewUrl, previews: [{ location: 'draft', filename: 'plot.png', format: 'png', previewUrl }],
    preflight: { pass: false, journal: 'science', lines: { pass: true, min_pt: 1, max_pt: 2 } },
  }
  const figureDoc = {
    schemaVersion: 1,
    renderMode: 'quantitative_py',
    dataBindingMode: 'live_bound',
    declaredSizeMm: { width: 90, height: 60 },
    brief: { singleClaim: '主结果图', rhetoricalRole: 'prior-vs-ours', lane: 'fast_direct', linkedClaimIds: [], referenceMaterialIds: [] },
    dataBindings: [],
    styling: { journalPresetId: 'nature.single', paletteId: 'okabe_ito', templateIds: [], dualEncodingVerified: true },
    qualityAudit: {},
    captionDraft: { firstSentenceFinding: '主图结论', detailsAndStats: '均值±标准差' },
  } as const
  const live = { ...snapshot('figure'), document: figureDoc, files: [], capabilities: { freeze: false, rollback: false, studioFreeze: true } }
  function studio(route: string) {
    if (route === 'figure-studio/catalog') return Response.json({ available: true, templates: [], journals: [], ecosystem: [] })
    if (route === 'figure-studio/status') return Response.json({ available: true, installed: false, state: 'degraded', reason: '引擎未安装', degraded: true })
    if (route === figureRoute) return Response.json(inspect)
    return Response.json(live)
  }

  it('scopes the actual preview URL and version write, reports missing checks honestly, then clears a failed preview', async () => {
    const calls = bridge(route => route === `${figureRoute}/freeze`
      ? Response.json({ code: 'VERSION_CONFLICT' }, { status: 409 }) : studio(route))
    // Primary draft figure defaults to Batch2FigurePanel (not TavottoDetailPane) and never renders 冻结当前稿
    const { render } = controller()
    await render(placement('figure'))
    expect(button('冻结当前稿')).toBeUndefined()
    expect(scope()?.querySelector('[data-slot="batch2-figure-preview"]')).not.toBeNull()
    expect(scope()?.querySelector('[data-slot="tavotto-detail-pane"]')).toBeNull()

    // Inline TavottoDetailPane scopes preview URL, preflight checks, freeze revision conflict, and clears failed preview
    const tavottoHost = document.createElement('div')
    stage.append(tavottoHost)
    const root = createRoot(tavottoHost)
    context.effect(() => () => {
      root.unmount()
      tavottoHost.remove()
    })
    const onUnavailable = vi.fn()
    const onSnapshotChange = vi.fn()
    await act(async () => {
      root.render(createElement(TavottoDetailPane, {
        real: true, topicId, objectId, snapshot: live as ObjectDetail<'figure'>, onUnavailable, onSnapshotChange,
      }))
    })
    expect(tavottoHost.textContent).toContain('引擎未安装')
    expect(tavottoHost.textContent).toContain('线宽下限')
    expect(tavottoHost.textContent).not.toContain('色盲安全')
    expect(tavottoHost.textContent).not.toContain('字号与字体')
    expect(tavottoHost.querySelector('img')?.getAttribute('src')).toBe(`${previewUrl}?rev=4&topicId=scope`)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await click(button('冻结为 v3', tavottoHost))
    const posts = calls.filter(c => c.init?.method === 'POST')
    expect(posts.map(c => c.route)).toEqual([`${figureRoute}/freeze`])
    expect(JSON.parse(String(posts[0]?.init?.body))).toEqual({ topicId, expectedRevision: 4 })
    expect(onSnapshotChange).toHaveBeenCalledWith(expect.stringContaining('未覆盖'))
    await act(async () => { tavottoHost.querySelector('img')!.dispatchEvent(new Event('error')) })
    expect(onUnavailable).toHaveBeenCalledWith(expect.stringContaining('图表预览不可用'))
  })

  it('keeps the camera and selected node, opens a scoped studio only on request, and restores side or full mode', async () => {
    const figure = buildDemoQuestionCanvasSnapshot(topicId).objects.find(item => item.kind === 'figure')!
    const figId = figure.id
    const calls = bridge(route => {
      if (route === `objects/${figId}/detail?topicId=scope&kind=figure`) return Response.json({
        ...live, objectId: figId, address: figure.address, title: figure.title,
      })
      if (route === `figure-studio/object/${figId}`) return Response.json({
        ...inspect, objectId: figId, address: figure.address, draftDir: 'current', primaryPreviewUrl: null, previews: [],
        scripts: [{ filename: 'plot.py', sizeBytes: 8, content: 'x = 1' }],
      })
      if (route === 'figure-studio/status') return Response.json({
        available: true, installed: true, state: 'running', objectId: figId, figuresDir: 'other', embedUrl: 'about:blank',
      })
      if (route === 'figure-studio/catalog') return studio(route)
      return Response.json(route === 'sessions' ? [] : {})
    })
    await mount({ graphNodes: [{ ...node, id: figId, kind: 'figure', title: figure.title }] })
    await click(button('画布'))
    const viewport = stage.querySelector<HTMLElement>('[data-slot="qc-viewport"]')!
    await act(async () => { viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, clientX: 90, clientY: 70 })) })
    const before = [viewport.dataset.scale, viewport.dataset.panX, viewport.dataset.panY]
    const source = stage.querySelector<HTMLButtonElement>(`[data-object-id="${figId}"][data-slot="qc-object-node"]`)!
    await click(source)
    const mode = () => stage.querySelector<HTMLElement>('[data-slot="research-detail"]')?.dataset.mode
    expect(mode()).toBe('side')
    expect(source.getAttribute('aria-current')).toBe('true')
    expect(scope()?.querySelector('iframe')).toBeNull()
    expect(scope()?.querySelector('[data-slot="batch2-figure-preview"]')).not.toBeNull()
    await click(button('Tavotto 精修'))
    expect(mode()).toBe('full')
    expect(scope()?.querySelector('[data-slot="tavotto-detail-pane"]')).not.toBeNull()
    // The returned id alone cannot authorize an iframe for a different directory.
    expect(scope()?.querySelector('iframe')).toBeNull()
    await click(button('返回图面预检'))
    expect(mode()).toBe('side')
    await click(button('占满舞台'))
    await click(button('Tavotto 精修'))
    await click(button('返回图面预检'))
    expect(mode()).toBe('full')
    expect([viewport.dataset.scale, viewport.dataset.panX, viewport.dataset.panY]).toEqual(before)
    expect(source.getAttribute('aria-current')).toBe('true')
    expect(calls.filter(row => row.route === `objects/${figId}/detail?topicId=scope&kind=figure`)).toHaveLength(1)
    expect(calls.filter(row => row.init?.method === 'POST')).toHaveLength(0)
  })

  it('shows truthful empty/skeleton state on a blank figure, with no invented checks or revision actions', async () => {
    const calls = bridge(route => {
      if (route === figureRoute) return Response.json({ ...inspect, draftFiles: [], previews: [], primaryPreviewUrl: null,
        preflight: null, draftRevision: 0, currentVersion: 0, versions: [] })
      if (route === 'figure-studio/catalog') return Response.json({ available: true, templates: [{ id: 'a' }, { id: 'b' }] })
      if (route === 'figure-studio/status') return studio(route)
      return Response.json({ ...live, document: undefined, draftRevision: 0, currentVersion: 0, versions: [], source: 'empty',
        capabilities: { freeze: false, rollback: false, studioFreeze: false } })
    })
    const { render } = controller()
    await render(placement('figure'))
    expect(scope()?.textContent).toContain('此版本暂无成图')
    expect(scope()?.querySelectorAll('button')).toHaveLength(0)
    expect(scope()?.querySelector('[role="tablist"],img,iframe')).toBeNull()
    expect(scope()?.textContent).not.toMatch(/预检|冻结|修订|脚本/)
    expect(calls.some(c => c.init?.method === 'POST')).toBe(false)
  })

  it('cancels a figure restore and sends its actual revision only after a second explicit confirmation', async () => {
    const calls = bridge(route => route === `${figureRoute}/rollback`
      ? Response.json({ ...inspect, draftRevision: 5, currentVersion: 3 }) : studio(route))
    const root = createRoot(stage)
    context.effect(() => () => root.unmount())
    const onSnapshotChange = vi.fn()
    await act(async () => {
      root.render(createElement(TavottoDetailPane, {
        real: true, topicId, objectId, snapshot: live as ObjectDetail<'figure'>, onSnapshotChange,
      }))
    })
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
    await click(button('回滚'))
    expect(calls.filter(c => c.init?.method === 'POST')).toHaveLength(0)
    await click(button('回滚'))
    const posts = calls.filter(c => c.init?.method === 'POST')
    expect(posts.map(c => c.route)).toEqual([`${figureRoute}/rollback`])
    expect(JSON.parse(String(posts[0]?.init?.body))).toEqual({ topicId, expectedRevision: 4, version: 1 })
    expect(onSnapshotChange).toHaveBeenCalledWith(expect.stringContaining('已生成新版本 v3'))
  })

  it('never mounts a studio against shared or historical data, even if the server erroneously offers a write', async () => {
    const calls = bridge(route => Response.json(route.includes('version=1') ? snapshot('figure', 1) : { ...live, role: 'shared' }))
    const { render } = controller()
    await render(placement('figure'))
    expect(scope()?.textContent).toContain('共享只读')
    expect(button('Tavotto 精修')).toBeUndefined()
    await render(placement('figure', 1))
    expect(scope()?.dataset.version).toBe('1')
    expect(scope()?.querySelector('[data-slot="tavotto-detail-pane"]')).toBeNull()
    await click(button('版本与操作'))
    expect(button('恢复为新版本', document.body)).toBeUndefined()
    expect(calls.filter(c => !c.route.startsWith('figure-studio/catalog'))).toHaveLength(2)
    expect(calls.some(c => c.route.startsWith('figure-studio/') && c.route !== 'figure-studio/catalog')).toBe(false)
  })

  it('does not pretend a disabled plugin or a different figure revision has usable controls', async () => {
    let enabled = false
    bridge(route => route === figureRoute ? Response.json(enabled ? { ...inspect, draftRevision: 7 } : { available: false, reason: '未启用绘图插件' }) : studio(route))
    const { render } = controller()
    await render(placement('figure'))
    expect(scope()?.querySelector('[data-slot="batch2-figure-preview"]')).not.toBeNull()
    expect(scope()?.querySelector('[data-slot="tavotto-detail-pane"]')).toBeNull()
    await click(button('Tavotto 精修'))
    expect(scope()?.textContent).toContain('未启用绘图插件')
    expect(scope()?.querySelector('[data-slot="tavotto-detail-pane"]')).toBeNull()
    enabled = true
    await click(button('重试图表读取'))
    expect(scope()?.textContent).toContain('修订已变化')
    expect(scope()?.querySelector('img')).toBeNull()
    expect(button('冻结为 v3')).toBeUndefined()
  })

  it('rechecks the paper and immutable parse before opening an anchor in the reading tab', async () => {
    const id = 'f223ae39-0164-4bfd-b2f0-e672d996e218'
    const locator = { id, paperId: 'paper-a', paperTitle: '原论文', parseId: 'parse-frozen', address: `werden:anchor/${id}`, precision: 'page', page: 7, quote: '原文摘录' }
    let mismatch = true
    const detail = snapshot('survey', 1)
    const calls = bridge((route, init) => {
      if (route === `objects/${objectId}/detail?topicId=scope&kind=survey&version=1`) return Response.json({ ...detail,
        anchors: [locator], files: [{ ...detail.files[0], text: `段落 [[cite:${id}]]` }] })
      if (route.startsWith('resource?')) return Response.json({ address: locator.address, kind: 'anchor', resource: {
        anchorId: id, text: '原文摘录', paperId: locator.paperId, page: 7, precision: 'page', parseId: mismatch ? 'parse-live' : locator.parseId,
      } })
      if (route === 'papers/paper-a/reader') return Response.json({ message: '全文暂缺' }, { status: 404 })
      return chat(route, init, [{ address: detail.address, path: '已发布调研', version: 1 }])
    })
    await mount({ graphNodes: [{ ...node, kind: 'survey' }] })
    await startChat()
    await click(card('已发布调研'))
    await click(scope()?.querySelector('[data-slot="citation"][data-state-verification]'))
    expect(scope()?.textContent).toContain('原文摘录')
    expect(calls.filter(c => c.route.startsWith('resource?'))).toHaveLength(0)
    await click(button('打开论文原文'))
    expect(scope()?.textContent).toContain('解析版本不匹配')
    expect(calls.filter(c => c.route === 'papers/paper-a/reader')).toHaveLength(0)
    mismatch = false
    await click(button('打开论文原文'))
    expect(stage.querySelector('blockquote')?.textContent).toContain('parse-frozen')
    expect(stage.querySelector('blockquote')?.textContent).toContain('原文摘录')
    expect(stage.textContent).toContain('全文暂缺')
    await click(button('返回调研'))
    expect(scope()?.dataset.version).toBe('1')
    expect(button('打开论文原文')).toBeDefined()
    expect(scope()?.textContent).toContain('原文摘录')
    expect(stage.querySelectorAll('[data-slot="research-detail-tab"][data-kind="object-detail"]')).toHaveLength(1)
  })

  it('clears saving state if an in-flight freeze action is aborted by a session change while mounted', async () => {
    const deferred = Promise.withResolvers<Response>()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    bridge((route, init) => {
      if (init?.method === 'POST') return deferred.promise
      return Response.json(snapshot('experiment', 0, 4))
    })
    const { render } = controller()
    await render(placement('experiment'), 'session-a')
    await click(button('版本与操作'))
    await click(button('冻结当前稿', document.body))
    // Re-render with a new sessionId while the write is still in flight -> aborts pendingAction without unmounting.
    await render(placement('experiment'), 'session-b')
    await act(async () => { deferred.reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })) })
    await click(button('版本与操作'))
    const freezeBtn = button('冻结当前稿', document.body)
    expect(freezeBtn).toBeDefined()
    expect(freezeBtn?.hasAttribute('disabled')).toBe(false)
  })
})
