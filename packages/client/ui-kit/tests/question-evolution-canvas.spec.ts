// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildDemoQuestionCanvasSnapshot } from './fixtures/question-canvas-fixture.ts'
import { computeFitTransform, computeQuestionCanvasLayout, type RectBox } from '../src/client/question-canvas-layout.ts'
import { QuestionEvolutionCanvas } from '../src/client/question-evolution-canvas.tsx'
import { mountResearchSurface, type MountedResearchSurface } from '../src/client/research-surface.tsx'

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: () => undefined })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

const roots: Array<{ root: Root; el: HTMLElement }> = []
const surfaces: Array<{ surface: MountedResearchSurface; sidebar: HTMLElement; stage: HTMLElement }> = []

afterEach(async () => {
  while (roots.length > 0) {
    const item = roots.pop()!
    await act(async () => item.root.unmount())
    item.el.remove()
  }
  while (surfaces.length > 0) {
    const item = surfaces.pop()!
    await act(async () => item.surface.unmount())
    item.sidebar.remove()
    item.stage.remove()
  }
  vi.restoreAllMocks()
})

function overlaps(a: RectBox, b: RectBox): boolean {
  return !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y)
}

describe('QuestionEvolutionCanvas layout & OKLCH purity', () => {
  it('lays out both modes with ZERO bounding-box overlaps and keeps chains ordered', () => {
    const snap = buildDemoQuestionCanvasSnapshot()

    for (const mode of ['rows', 'graph'] as const) {
      const layout = computeQuestionCanvasLayout(snap, mode)
      const boxes: RectBox[] = [...layout.questions, ...layout.objects, ...layout.overflowChips]

      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          expect(overlaps(boxes[i]!, boxes[j]!)).toBe(false)
        }
      }
      expect(layout.questionEdges).toHaveLength(snap.questionEdges.length)
      expect(layout.orphanObjects.map(o => o.id)).toEqual(['obj-orphan'])

      if (mode === 'graph') {
        expect(layout.objects.length).toBeGreaterThan(0)
        expect(layout.chainEdges.length).toBeGreaterThan(0)
        for (const po of layout.objects) {
          expect(snap.questions.some(q => q.id === po.questionId)).toBe(true)
        }
        continue
      }
      // rows: every Object sits beside a real question; the most downstream upstream Object is nearest
      expect(layout.objects.length).toBeGreaterThan(0)
      expect(layout.chainEdges.length).toBeGreaterThan(0)
      for (const po of layout.objects) {
        expect(snap.questions.some(q => q.id === po.questionId)).toBe(true)
      }
      const q1 = layout.questions.find(q => q.question.id === 'q1-main')!
      const left = layout.objects.filter(o => o.questionId === 'q1-main' && o.side === 'left').sort((a, b) => b.x - a.x)
      const right = layout.objects.filter(o => o.questionId === 'q1-main' && o.side === 'right').sort((a, b) => a.x - b.x)
      expect(left[0]!.object.kind).toBe('idea')
      expect(left[0]!.x + left[0]!.w).toBeLessThan(q1.x)
      expect(right[0]!.object.kind).toBe('experiment')
      expect(right[0]!.x).toBeGreaterThan(q1.x + q1.w)
      // The tail that does not fit is a `+k` chip, not a squeezed node
      const chip = layout.overflowChips.find(c => c.questionId === 'q1-main')
      expect(chip?.count).toBe(1)
    }
  })

  it('orders a chain by Object relations before kind order', () => {
    const snap = buildDemoQuestionCanvasSnapshot()
    // Q2a chains a figure and a patent. Kind order would put the figure first; a relation
    // that makes the figure derive from the patent must put the patent first.
    const byKind = computeQuestionCanvasLayout(snap, 'rows')
      .objects.filter(o => o.questionId === 'q2a-thermal' && o.side === 'right')
      .sort((a, b) => a.x - b.x)
    expect(byKind.map(o => o.object.id)).toEqual(['obj-fig-pareto', 'obj-patent'])
    const byRelation = computeQuestionCanvasLayout(snap, 'rows', [{ fromObjectId: 'obj-patent', toObjectId: 'obj-fig-pareto' }])
      .objects.filter(o => o.questionId === 'q2a-thermal' && o.side === 'right')
      .sort((a, b) => a.x - b.x)
    expect(byRelation.map(o => o.object.id)).toEqual(['obj-patent', 'obj-fig-pareto'])
  })

  it('arches same-row cross-question object relations below the tiles in graph mode', () => {
    const snap = buildDemoQuestionCanvasSnapshot()
    // Q_pre and Q1 sit at the same graph level; their mounted objects share the same row Y.
    const layout = computeQuestionCanvasLayout(snap, 'graph', [
      { fromObjectId: 'obj-data-mesh', toObjectId: 'obj-exp-v1', relation: 'derives' },
    ])
    const from = layout.objects.find(o => o.questionId === 'q-pre-mesh' && o.object.id === 'obj-data-mesh')
    const to = layout.objects.find(o => o.questionId === 'q1-main' && o.object.id === 'obj-exp-v1')
    expect(from).toBeDefined()
    expect(to).toBeDefined()
    expect(from!.questionId).not.toBe(to!.questionId)
    expect(from!.y).toBe(to!.y)
    const edge = layout.objectRelationEdges.find(e => e.fromObjectId === 'obj-data-mesh' && e.toObjectId === 'obj-exp-v1')
    expect(edge).toBeDefined()
    // Arc, not an elbow that collapses to a horizontal line when ay === by.
    expect(edge!.d).toMatch(/^M[\d.-]+ [\d.-]+ Q[\d.-]+ [\d.-]+ [\d.-]+ [\d.-]+$/)
    expect(edge!.d).not.toMatch(/L/)
    expect(edge!.labelY).toBeGreaterThan(from!.y + from!.h)
  })

  it('keeps zero raw #hex or rgb()/rgba() values across all new Question Canvas UI sources', () => {
    const clientDir = join(import.meta.dirname, '..', 'src', 'client')
    const files = [
      'question-canvas-types.ts',
      'question-canvas-glyphs.tsx',
      'question-canvas-layout.ts',
      'question-canvas-detail-panes.tsx',
      'question-evolution-canvas.tsx',
      'werden-tokens.css',
    ]
    for (const file of files) {
      const text = readFileSync(join(clientDir, file), 'utf8')
      expect(text, `${file} contains raw hex color`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
      expect(text, `${file} contains raw rgb()/rgba()`).not.toMatch(/\brgba?\s*\(/i)
    }
  })
})

describe('QuestionEvolutionCanvas interactive DOM & ResearchSurface integration', () => {
  it.each([0.31, 0.45])('keeps hovered and focused node titles in unscaled viewport coordinates at scale %s', async scale => {
    const snapshot = buildDemoQuestionCanvasSnapshot()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push({ root, el: host })
    await act(async () => root.render(createElement(QuestionEvolutionCanvas, {
      snapshot, initialViewport: { scale, x: 30, y: 90, mode: 'graph' },
    })))
    const viewport = host.querySelector<HTMLElement>('[data-slot="qc-viewport"]')!
    Object.defineProperties(viewport, { clientWidth: { value: 1100 }, clientHeight: { value: 700 } })
    const label = () => viewport.querySelector<HTMLElement>(':scope > [data-slot="qc-node-label"]')
    expect(label()).toBeNull()
    const question = viewport.querySelector<HTMLElement>('[data-slot="qc-question-node"]')!
    const object = viewport.querySelector<HTMLButtonElement>('[data-slot="qc-object-node"]')!
    for (const [button, title] of [
      [question.querySelector<HTMLButtonElement>(':scope > button')!, snapshot.questions.find(q => q.id === question.dataset.questionId)!.title],
      [object, snapshot.objects.find(o => o.objectId === object.dataset.objectId)!.title],
    ] as const) {
      await act(async () => { button.focus() })
      expect(label()?.textContent).toBe(scale < 0.45 ? title : undefined)
      if (scale < 0.45) {
        expect(label()?.style.fontSize).toBe('12px')
        expect(parseFloat(label()!.style.top)).toBeLessThan(90 + parseFloat(button.parentElement!.style.top) * scale)
      }
      await act(async () => { button.blur() })
      expect(label()).toBeNull()
      await act(async () => { button.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
      expect(label()?.textContent).toBe(scale < 0.45 ? title : undefined)
      await act(async () => { button.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
      expect(label()).toBeNull()
    }
    expect(Number(viewport.dataset.scale)).toBe(scale)
  })

  it('keeps object and milestone actions separate across rows and graph, without false version success', async () => {
    const snapshot = buildDemoQuestionCanvasSnapshot()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push({ root, el: host })
    const onOpenMilestone = vi.fn()
    const onOpenObject = vi.fn()
    const props = {
      snapshot: { ...snapshot, objects: snapshot.objects.map(obj =>
        obj.id === 'obj-idea-1' ? { ...obj, currentVersion: 0 } : obj,
      ) },
      onOpenObject,
    }
    const progress = { label: '2/7 · 整理候选方案', running: true, sessionId: 'session-idea' }
    const idea = () => host.querySelector<HTMLButtonElement>('[data-object-kind="idea"]')!
    const line = () => host.querySelector<HTMLElement>('[data-slot="qc-milestone"]')!
    await act(async () => root.render(createElement(QuestionEvolutionCanvas, props)))
    expect(idea().dataset.validity).toBe('unversioned')
    expect(idea().querySelector('[data-state="ok"]')).toBeNull()
    expect(idea().getAttribute('aria-label')).toContain('暂无版本')
    expect(line()).toBeNull()
    await act(async () => root.render(createElement(QuestionEvolutionCanvas, {
      ...props, milestoneProgress: { 'obj-idea-1': { ...progress, running: false } },
    })))
    expect(line().tagName).toBe('SPAN')
    expect(line().textContent).not.toContain('运行中')
    await act(async () => root.render(createElement(QuestionEvolutionCanvas, {
      ...props, milestoneProgress: { 'obj-idea-1': progress }, onOpenMilestone,
    })))
    expect(idea().querySelector('[data-state="running"]')).not.toBeNull()
    expect(line().textContent).toContain('第 2/7 步 · 整理候选方案')
    await act(async () => line().click())
    expect(onOpenMilestone).toHaveBeenCalledWith(progress.sessionId)
    expect(onOpenObject).not.toHaveBeenCalled()
    await act(async () => idea().click())
    expect(onOpenObject).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[data-slot="qc-mode-rows"]')).toBeNull()
    expect(host.querySelector('[data-slot="qc-mode-graph"]')).toBeNull()
  })

  it('renders all 6 relation edge types, toggles rows/graph layouts, opens 3-column track, and handles Ghost Proposals', async () => {
    const snap = buildDemoQuestionCanvasSnapshot()
    const onOpenObject = vi.fn()
    const onAcceptProposal = vi.fn()
    const onRejectProposal = vi.fn()
    const onSetFocusTier = vi.fn()

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push({ root, el: host })

    await act(async () => {
      root.render(
        createElement(
          'div',
          { 'data-werden-ui': '' },
          createElement(QuestionEvolutionCanvas, {
            snapshot: snap,
            topicTitle: '乘波体前缘气动热',
            onOpenObject,
            onAcceptProposal,
            onRejectProposal,
            onSetFocusTier,
          }),
        ),
      )
    })

    // All 6 distinct relation edge types rendered with interactive pills & legend
    for (const rel of ['generalizes', 'decomposes', 'blocks', 'trades_off', 'competes', 'sparks']) {
      expect(host.querySelector(`[data-slot="qc-question-edge"][data-relation="${rel}"]`)).not.toBeNull()
      expect(host.querySelector(`[data-slot="qc-edge-pill"][data-relation="${rel}"]`)).not.toBeNull()
      expect(host.querySelector(`[data-slot="qc-legend-${rel}"]`)).not.toBeNull()
    }

    // Animated Beam graph layout projects mounted Objects alongside questions without removed mode toggles
    expect(host.querySelector('[data-slot="qc-mode-rows"]')).toBeNull()
    expect(host.querySelector('[data-slot="qc-mode-graph"]')).toBeNull()
    expect(host.textContent).not.toContain('多课题总览')
    expect(host.textContent).not.toContain('条目链表')
    expect(host.querySelectorAll('[data-slot="qc-beam-pulse"]').length).toBeGreaterThan(0)
    expect(host.querySelectorAll('[data-slot="qc-object-node"]').length).toBeGreaterThan(0)
    expect(host.querySelectorAll('[data-slot="qc-question-node"]').length).toBe(snap.questions.length)

    const firstObj = host.querySelector<HTMLButtonElement>('[data-slot="qc-object-node"]')!
    await act(async () => firstObj.click())
    expect(onOpenObject).toHaveBeenCalledTimes(1)
    expect(onOpenObject.mock.calls[0]![0]).toMatchObject({ objectId: expect.any(String), state: 'active' })

    // Promote spark capsule to active main line
    const promoteBtn = host.querySelector<HTMLButtonElement>('[data-slot="qc-promote-q-spark-transient"]')!
    await act(async () => promoteBtn.click())
    expect(onSetFocusTier).toHaveBeenCalledWith('q-spark-transient', 'active')

    // Ghost Proposal accept as spark vs reject
    const acceptSparkBtn = host.querySelector<HTMLButtonElement>('[data-slot="qc-accept-spark"]')!
    await act(async () => acceptSparkBtn.click())
    expect(onAcceptProposal).toHaveBeenCalledWith('prop-gas-effect', { focusTier: 'spark' })

    const rejectBtn = host.querySelector<HTMLButtonElement>('[data-slot="qc-reject-proposal"]')!
    await act(async () => rejectBtn.click())
    expect(onRejectProposal).toHaveBeenCalledWith('prop-gas-effect')

    // Open 3-column Vertical Evolution Track for Q1 (v1 + v2)
    const trackBtn = host.querySelector<HTMLButtonElement>('[data-slot="qc-deepdive-btn-q1-main"]')!
    await act(async () => trackBtn.click())
    const track = host.querySelector('[data-slot="qc-evolution-track"]')
    expect(track).not.toBeNull()
    expect(track?.querySelectorAll('[data-slot="qc-version-card"]').length).toBe(2)

    const closeTrackBtn = host.querySelector<HTMLButtonElement>('[data-slot="qc-close-track"]')!
    await act(async () => closeTrackBtn.click())
    expect(host.querySelector('[data-slot="qc-evolution-track"]')).toBeNull()
  })

  it('opens the real Object detail from a canvas node inside mountResearchSurface', async () => {
    const sidebar = document.createElement('div')
    const stage = document.createElement('div')
    document.body.append(sidebar, stage)

    let surface!: MountedResearchSurface
    await act(async () => {
      surface = mountResearchSurface({
        sidebar,
        stage,
        colorMode: 'light',
        onExit: () => undefined,
        data: {
          topics: [{ id: 'topic-waverider', title: '课题', summary: '', nodes: [] }],
          graphNodes: [
            { id: 'obj-proof', topicId: 'topic-waverider', kind: 'proof', title: '定理与无量纲推导', state: 'done', x: 0, y: 0 },
          ],
          questionCanvas: buildDemoQuestionCanvasSnapshot('topic-waverider'),
        },
      })
    })
    surfaces.push({ surface, sidebar, stage })

    const canvasTab = Array.from(stage.querySelectorAll('button')).find(b => b.textContent?.trim() === '画布')
    expect(canvasTab).toBeDefined()
    await act(async () => canvasTab!.click())
    expect(stage.querySelector('[data-slot="question-evolution-canvas"]')).not.toBeNull()

    const proofObj = stage.querySelector<HTMLButtonElement>('[data-slot="qc-object-node"][data-object-kind="proof"]')
    expect(proofObj).not.toBeNull()
    await act(async () => proofObj!.click())

    // The canvas no longer owns an object pane; the node opens the Object's own detail tab.
    expect(stage.querySelector('[data-slot="qc-object-detail-pane"]')).toBeNull()
    expect(stage.textContent).toContain('定理与无量纲推导')
  })

  it('confirms a new Object with the Agent-UI proposal card', async () => {
    const onAcceptProposal = vi.fn()
    const onRejectProposal = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push({ root, el: host })

    await act(async () => {
      root.render(
        createElement(
          'div',
          { 'data-werden-ui': '' },
          createElement(QuestionEvolutionCanvas, {
            snapshot: {
              topicId: 't-object',
              rules: [],
              questions: [],
              questionEdges: [],
              objects: [],
              objectLinks: [],
              proposals: [
                {
                  id: 'p-obj',
                  topicId: 't-object',
                  level: 'L4',
                  kind: 'create_object',
                  status: 'pending',
                  summary: '新建 Object「钝化界面缺陷假设」',
                  rationale: '主线需要一条可验证的机理假设',
                  payload: { kind: 'idea', title: '钝化界面缺陷假设' },
                  createdAt: 1,
                },
              ],
            },
            onAcceptProposal,
            onRejectProposal,
          }),
        ),
      )
    })

    const card = host.querySelector('[data-slot="canvas-proposal-card"][data-kind="create-object"]')
    expect(card).not.toBeNull()
    expect(card?.textContent).toContain('钝化界面缺陷假设')
    expect(card?.textContent).toContain('科研构想')
    expect(card?.textContent).toContain('主线需要一条可验证的机理假设')

    const buttons = Array.from(card!.querySelectorAll('button'))
    await act(async () => buttons.find(b => b.textContent?.includes('采纳并创建'))!.click())
    expect(onAcceptProposal).toHaveBeenCalledWith('p-obj')
    await act(async () => buttons.find(b => b.textContent?.includes('忽略'))!.click())
    expect(onRejectProposal).toHaveBeenCalledWith('p-obj')
  })

  it('renders pending Ghost Proposals even on a brand-new topic with zero accepted questions yet', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push({ root, el: host })

    await act(async () => {
      root.render(
        createElement(
          'div',
          { 'data-werden-ui': '' },
          createElement(QuestionEvolutionCanvas, {
            snapshot: {
              topicId: 't-new',
              rules: [],
              questions: [],
              questionEdges: [],
              objects: [],
              objectLinks: [],
              proposals: [
                {
                  id: 'p-first',
                  topicId: 't-new',
                  level: 'L4',
                  kind: 'create_question',
                  status: 'pending',
                  summary: '首批科学问题 Q1 提议',
                  rationale: '由小准根据对话首次提炼',
                  payload: { code: 'Q1', title: '核心瓶颈是什么？', focusTier: 'active' },
                  createdAt: 1,
                },
              ],
            },
          }),
        ),
      )
    })

    expect(host.querySelector('[data-slot="qc-ghost-proposal"]')).not.toBeNull()
    expect(host.textContent).toContain('首批科学问题 Q1 提议')
  })

  it('shows only what the bridge projected and no longer offers a second canvas layer', async () => {
    const sidebar = document.createElement('div')
    const stage = document.createElement('div')
    document.body.append(sidebar, stage)

    let surface!: MountedResearchSurface
    await act(async () => {
      surface = mountResearchSurface({
        sidebar,
        stage,
        colorMode: 'light',
        onExit: () => undefined,
        data: {
          topics: [{ id: 't1', title: '超燃冲压前缘', summary: '气动热与升阻比', nodes: [] }],
          edges: [],
          graphNodes: [
            { id: 'obj-idea-1', topicId: 't1', kind: 'idea', title: '局部非对称钝化思路', state: 'done', x: 120, y: 120, placementRevision: 1 },
          ],
          questionCanvas: {
            topicId: 't1',
            rules: [],
            questions: [],
            questionEdges: [],
            objects: [],
            objectLinks: [],
            proposals: [],
          },
        },
      })
    })
    surfaces.push({ surface, sidebar, stage })

    const canvasTab = Array.from(stage.querySelectorAll('button')).find(b => b.textContent?.trim() === '画布')
    expect(canvasTab).toBeDefined()
    await act(async () => canvasTab!.click())

    // The canvas shows only what the bridge projected: an Object the canvas does not carry stays out.
    expect(stage.querySelector('[data-slot="question-evolution-canvas"]')).not.toBeNull()
    expect(stage.textContent).not.toContain('局部非对称钝化思路')
    expect(stage.querySelector('[data-slot="qc-switch-object-canvas"]')).toBeNull()
    expect(stage.querySelector('[data-slot="qc-back-question-dag"]')).toBeNull()
  })

  it('supports direct mouse-wheel zoom without Ctrl, left-button drag pan, tier-aware proposal buttons, and accept-all', async () => {
    const onAcceptProposal = vi.fn()
    const onAcceptAllProposals = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push({ root, el: host })

    await act(async () => {
      root.render(
        createElement(
          'div',
          { 'data-werden-ui': '' },
          createElement(QuestionEvolutionCanvas, {
            snapshot: {
              topicId: 't-ux',
              rules: [],
              questions: [],
              questionEdges: [],
              objects: [],
              objectLinks: [],
              proposals: [
                {
                  id: 'p-horizon',
                  topicId: 't-ux',
                  level: 'L4',
                  kind: 'create_question',
                  status: 'pending',
                  summary: '北极星 Q0',
                  rationale: '顶层视野',
                  payload: { code: 'Q0', title: '大问题', focusTier: 'horizon' },
                  createdAt: 1,
                },
                {
                  id: 'p-edge',
                  topicId: 't-ux',
                  level: 'L4',
                  kind: 'link_questions',
                  status: 'pending',
                  summary: '连线 Q0 -> Q1',
                  rationale: '拆解关系',
                  payload: { fromQuestionId: 'Q0', toQuestionId: 'Q1', relation: 'decomposes', label: '拆解' },
                  createdAt: 2,
                },
              ],
            },
            onAcceptProposal,
            onAcceptAllProposals,
          }),
        ),
      )
    })

    const viewport = host.querySelector<HTMLDivElement>('[data-slot="qc-viewport"]')!
    const initialScale = Number(viewport.getAttribute('data-scale'))

    // Direct mouse wheel UP (no ctrlKey!) zooms IN
    await act(async () => {
      viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: 200, clientY: 200, bubbles: true, cancelable: true }))
    })
    const zoomedInScale = Number(viewport.getAttribute('data-scale'))
    expect(zoomedInScale).toBeGreaterThan(initialScale)

    // Synthetic events do not create an active pointer in jsdom. Observe the
    // viewport's capture request without calling the native active-pointer API.
    const capture = vi.fn()
    Object.defineProperty(viewport, 'setPointerCapture', { value: capture, configurable: true })
    // Left-button drag pans the canvas; right-button does NOT
    const panX0 = Number(viewport.getAttribute('data-pan-x'))
    const panY0 = Number(viewport.getAttribute('data-pan-y'))
    await act(async () => {
      viewport.dispatchEvent(new MouseEvent('pointerdown', { button: 2, clientX: 100, clientY: 100, bubbles: true }))
      viewport.dispatchEvent(new MouseEvent('pointermove', { clientX: 180, clientY: 160, bubbles: true }))
      viewport.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    })
    expect(Number(viewport.getAttribute('data-pan-x'))).toBe(panX0)
    expect(Number(viewport.getAttribute('data-pan-y'))).toBe(panY0)
    expect(capture).not.toHaveBeenCalled()
    await act(async () => {
      viewport.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, button: 0, clientX: 100, clientY: 100, bubbles: true }))
      viewport.dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, clientX: 170, clientY: 145, bubbles: true }))
      viewport.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, bubbles: true }))
    })
    expect(capture).toHaveBeenCalledExactlyOnceWith(7)
    expect(Number(viewport.getAttribute('data-pan-x'))).toBe(panX0 + 70)
    expect(Number(viewport.getAttribute('data-pan-y'))).toBe(panY0 + 45)

    // Horizon proposal preserves focusTier='horizon' and displays '采纳为北极星'
    const acceptBtns = host.querySelectorAll<HTMLButtonElement>('[data-slot="qc-accept-active"]')
    expect(acceptBtns[0]?.textContent).toBe('采纳为北极星')
    expect(acceptBtns[1]?.textContent).toBe('采纳关系边')
    await act(async () => acceptBtns[0]!.click())
    expect(onAcceptProposal).toHaveBeenCalledWith('p-horizon', { focusTier: 'horizon' })

    // Multi-proposal strip exposes '一键采纳全部'
    const acceptAllBtn = host.querySelector<HTMLButtonElement>('[data-slot="qc-accept-all"]')!
    expect(acceptAllBtn).not.toBeNull()
    await act(async () => acceptAllBtn.click())
    expect(onAcceptAllProposals).toHaveBeenCalledTimes(1)
  })

  it('projects mounted objects in graph mode, keeps blockers beside targets without crossing cards, separates edge pills, and lets orphan tray pick any target question', async () => {
    const q = (id: string, code: string, focusTier: 'horizon' | 'active' | 'spark'): QuestionCanvasSnapshot['questions'][number] => ({
      id, topicId: 't-video', code, title: `${code} 标题`, focusTier, currentVersion: 1,
      versions: [{ version: 1, what: '核心问题', why: '理由', how: '方法', progress: '推进中', createdAt: 1 }],
      createdAt: 1, updatedAt: 1,
    })
    const snapshot: QuestionCanvasSnapshot = {
      topicId: 't-video',
      rules: [],
      questions: [
        q('q0', 'Q0', 'horizon'),
        q('q1', 'Q1', 'active'),
        q('q2a', 'Q2a', 'active'),
        q('q2b', 'Q2b', 'active'),
        q('qpre', 'Q_pre', 'active'),
        q('qspark', 'Q_spark', 'spark'),
      ],
      questionEdges: [
        { id: 'e1', topicId: 't-video', fromQuestionId: 'q0', toQuestionId: 'q1', relation: 'decomposes', label: '分解1', createdAt: 1 },
        { id: 'e2', topicId: 't-video', fromQuestionId: 'q1', toQuestionId: 'q2a', relation: 'decomposes', label: '分解2a', createdAt: 2 },
        { id: 'e3', topicId: 't-video', fromQuestionId: 'q1', toQuestionId: 'q2b', relation: 'decomposes', label: '分解2b', createdAt: 3 },
        { id: 'e4', topicId: 't-video', fromQuestionId: 'qpre', toQuestionId: 'q2b', relation: 'blocks', label: '前置阻塞', createdAt: 4 },
        { id: 'e5', topicId: 't-video', fromQuestionId: 'q2a', toQuestionId: 'qspark', relation: 'sparks', label: '衍生灵感', createdAt: 5 },
      ],
      objects: [
        {
          id: 'obj-survey', objectId: 'obj-survey', topicId: 't-video', kind: 'survey',
          title: '首轮调研报告', state: 'active', status: 'completed', body: {},
          currentVersion: 4, draftRevision: 13, metricLine: '', sharedTopicCount: 2,
          placement:{topicId:'t-video',objectId:'obj-survey',role:'shared',x:1,y:2,revision:3},
          address: 'werden:survey/obj-survey', updatedAt: 10,
        },
        {
          id: 'obj-exp', objectId: 'obj-exp', topicId: 't-video', kind: 'experiment',
          title: '效度测量实验', state: 'active', status: 'completed', body: {},
          currentVersion: 0, draftRevision: 0, metricLine: '', sharedTopicCount: 1,
          address: 'werden:experiment/obj-exp', updatedAt: 11,
        },
      ],
      objectLinks: [
        { id: 'l1', topicId: 't-video', objectId: 'obj-survey', questionId: 'q0', questionVersion: 1, relation: 'informs', createdAt: 10 },
      ],
      proposals: [],
    }

    for (const mode of ['rows', 'graph'] as const) {
      const layout = computeQuestionCanvasLayout(snapshot, mode)
      const boxes: RectBox[] = [...layout.questions, ...layout.objects, ...layout.overflowChips]
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          expect(overlaps(boxes[i]!, boxes[j]!)).toBe(false)
        }
      }
      // Every mounted object appears in both rows and graph modes
      expect(layout.objects.map(o => o.object.id)).toEqual(['obj-survey'])
      expect(layout.orphanObjects.map(o => o.id)).toEqual(['obj-exp'])
      // No two edge pills overlap
      for (let i = 0; i < layout.questionEdges.length; i += 1) {
        for (let j = i + 1; j < layout.questionEdges.length; j += 1) {
          const a = layout.questionEdges[i]!, b = layout.questionEdges[j]!
          expect(Math.abs(a.labelX - b.labelX) < 32 && Math.abs(a.labelY - b.labelY) < 26).toBe(false)
        }
      }
      if (mode === 'graph') {
        const byId = new Map(layout.questions.map(pq => [pq.question.id, pq]))
        const row = ['q2a', 'qspark', 'qpre', 'q2b'].map(id => byId.get(id)!)
        expect(row[0]!.x).toBeLessThan(row[1]!.x)
        expect(row[1]!.x).toBeLessThan(row[2]!.x)
        expect(row[2]!.x).toBeLessThan(row[3]!.x)
      }
    }

    const onLinkOrphanObject = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push({ root, el: host })
    await act(async () => {
      root.render(
        createElement(
          'div',
          { 'data-werden-ui': '' },
          createElement(QuestionEvolutionCanvas, {
            snapshot: {
              ...snapshot,
              objectLinks: [
                ...snapshot.objectLinks,
                { id: 'l2', topicId: 't-video', objectId: 'obj-exp', questionId: 'q1', questionVersion: 1, relation: 'validates', createdAt: 12 },
              ],
            },
            objectEdges: [{ fromObjectId: 'obj-survey', toObjectId: 'obj-exp', relation: 'derives' }],
            initialMode: 'graph',
            onLinkOrphanObject,
          }),
        ),
      )
    })

    // Cross-object derivation edge (survey -> experiment) renders visibly in graph mode
    expect(host.querySelector('[data-slot="qc-object-edge"][data-relation="derives"]')).not.toBeNull()

    // Re-render with obj-exp as orphan to verify orphan target picker
    await act(async () => {
      root.render(
        createElement(
          'div',
          { 'data-werden-ui': '' },
          createElement(QuestionEvolutionCanvas, { snapshot, initialMode: 'graph', onLinkOrphanObject }),
        ),
      )
    })

    // Mounted survey is rendered directly in minimalist Animated Beam graph mode (category + title)
    expect(host.querySelector('[data-slot="qc-object-node"][data-object-kind="survey"]')).not.toBeNull()
    expect(host.textContent).toContain('调研')
    expect(host.textContent).toContain('首轮调研报告')

    expect(host.querySelector('[data-slot="qc-object-node"][data-object-kind="survey"]')?.textContent).toContain('共享只读')
    // Orphan tray lets user choose Q2a instead of hardcoded Q1
    const select = host.querySelector<HTMLSelectElement>('[data-slot="qc-orphan-target"]')!
    expect(select).not.toBeNull()
    await act(async () => {
      select.value = 'q2a'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const mountBtn = Array.from(host.querySelectorAll('button')).find(b => b.textContent?.trim() === '挂到 Q2a')!
    expect(mountBtn).toBeDefined()
    await act(async () => mountBtn.click())
    expect(onLinkOrphanObject).toHaveBeenCalledWith('obj-exp', 'q2a')
  })

  it('keeps edge tooltips hidden at rest, reveals on focus/hover, uses dual-clash vs single-block pulses, and allows panning from edge hit paths', async () => {
    const snap = buildDemoQuestionCanvasSnapshot()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push({ root, el: host })

    await act(async () => {
      root.render(
        createElement(
          'div',
          { 'data-werden-ui': '' },
          createElement(QuestionEvolutionCanvas, { snapshot: snap }),
        ),
      )
    })

    // 1. Resting state: all edge tooltips exist in DOM for accessibility but stay closed (no resting clutter on lines)
    const pills = Array.from(host.querySelectorAll<HTMLElement>('[data-slot="qc-edge-pill"]'))
    expect(pills.length).toBeGreaterThan(0)
    for (const pill of pills) {
      expect(pill.dataset.open).toBe('false')
    }

    // 2. Semantic pulse physics: competes has 2 opposing pulses, blocks has 1 halted pulse
    const competesGroup = host.querySelector('[data-slot="qc-question-edge"][data-relation="competes"]')!
    const blocksGroup = host.querySelector('[data-slot="qc-question-edge"][data-relation="blocks"]')!
    expect(competesGroup.querySelectorAll('[data-slot="qc-beam-pulse"]').length).toBe(2)
    expect(blocksGroup.querySelectorAll('[data-slot="qc-beam-pulse"]').length).toBe(1)

    // 3. Focus reveals the matching relation tooltip immediately; Escape closes it cleanly
    const blocksHit = blocksGroup.querySelector<SVGPathElement>('[data-slot="qc-edge-hit"]')!
    const blocksPill = host.querySelector<HTMLElement>('[data-slot="qc-edge-pill"][data-relation="blocks"]')!
    await act(async () => {
      blocksHit.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    })
    expect(blocksPill.dataset.open).toBe('true')
    await act(async () => {
      blocksHit.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(blocksPill.dataset.open).toBe('false')

    // 4. Dragging (>=4px) starting directly on an edge hit path pans the viewport without toggling relation filter
    const viewport = host.querySelector<HTMLElement>('[data-slot="qc-viewport"]')!
    const startX = Number(viewport.dataset.panX)
    const capture = vi.fn()
    Object.defineProperty(viewport, 'setPointerCapture', { value: capture, configurable: true })
    await act(async () => {
      blocksHit.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, button: 0, clientX: 100, clientY: 100, bubbles: true }))
      viewport.dispatchEvent(new PointerEvent('pointermove', { pointerId: 9, button: 0, clientX: 140, clientY: 112, bubbles: true }))
      viewport.dispatchEvent(new PointerEvent('pointerup', { pointerId: 9, button: 0, clientX: 140, clientY: 112, bubbles: true }))
    })
    expect(capture).toHaveBeenCalledExactlyOnceWith(9)
    expect(Number(viewport.dataset.panX)).toBe(startX + 40)
    const blocksLegend = host.querySelector<HTMLButtonElement>('[data-slot="qc-legend-blocks"]')!
    expect(blocksLegend.getAttribute('aria-pressed')).toBe('false')
  })
})

it.each([420, 480, 540, 600])('fits a wide graph in a %ipx split pane including real top and bottom space', width => {
  const bounds = { x: -40, y: 80, width: 1300, height: 710 }
  const { scale, x, y } = computeFitTransform(width, 420, bounds, { left: 12, right: 12, top: 65, bottom: 93 })
  expect(scale).toBeLessThan(0.55)
  expect(x + bounds.x * scale).toBeGreaterThanOrEqual(12 - 1e-6)
  expect(x + (bounds.x + bounds.width) * scale).toBeLessThanOrEqual(width - 12 + 1e-6)
  expect(y + bounds.y * scale).toBeGreaterThanOrEqual(65 - 1e-6)
  expect(y + (bounds.y + bounds.height) * scale).toBeLessThanOrEqual(420 - 93 + 1e-6)
})

it('resolves proposal endpoints, collapses review and waits for the actual decision', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push({ root, el: host })
  const snapshot = buildDemoQuestionCanvasSnapshot()
  const id = 'prop-cec93cbf-7246-4576-8728-f8c382183088'
  const base = { ...snapshot.proposals[0]!, topicId: snapshot.questions[0]!.topicId, status: 'pending' as const }
  let finish!: () => void
  const accepted = new Promise<void>(resolve => { finish = resolve })
  const acceptAll = vi.fn().mockRejectedValueOnce(Error('版本已变化')).mockResolvedValueOnce({ accepted: 1, skipped: 1 })
  await act(async () => root.render(createElement(QuestionEvolutionCanvas, {
    snapshot: { ...snapshot, proposals: [
      { ...base, kind: 'create_question', id, payload: { code: 'Q99', title: '待审父问题' } },
      { ...base, kind: 'link_questions', id: 'edge', summary: '连接 ' + id,
        payload: { fromQuestionId: id, toQuestionId: snapshot.questions[0]!.id, relation: 'decomposes' } },
    ] }, onAcceptProposal: () => accepted, onAcceptAllProposals: acceptAll,
  })))
  const strip = host.querySelector('[data-slot="qc-ghost-strip"]')!
  expect(strip.textContent).toContain('Q99 · 待审父问题')
  expect(strip.textContent).not.toContain('prop-')
  const toggle = strip.querySelector<HTMLButtonElement>('[aria-expanded]')!
  await act(async () => toggle.click())
  expect(strip.querySelector('[data-slot="qc-ghost-proposal"]')).toBeNull()
  await act(async () => toggle.click())
  await act(async () => strip.querySelector<HTMLButtonElement>('[data-slot="qc-accept-active"]')!.click())
  expect(host.textContent).not.toContain('已采纳提议')
  await act(async () => finish())
  expect(host.textContent).toContain('已采纳提议')
  const all = strip.querySelector<HTMLButtonElement>('[data-slot="qc-accept-all"]')!
  await act(async () => all.click())
  expect(host.textContent).toContain('提交失败：版本已变化')
  expect(host.textContent).not.toContain('已采纳提议')
  await act(async () => all.click())
  expect(host.textContent).toContain('已采纳 1 条，未应用 1 条')
})

it('refits on split-pane resize until manual zoom and resumes after fit, cleaning up observers', async () => {
  const listeners = new Set<() => void>()
  vi.stubGlobal('ResizeObserver', class {
    constructor(private readonly notify: () => void) {}
    observe() { listeners.add(this.notify) }
    disconnect() { listeners.delete(this.notify) }
  })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    await act(async () => root.render(createElement(QuestionEvolutionCanvas, { snapshot: buildDemoQuestionCanvasSnapshot() })))
    const viewport = host.querySelector<HTMLElement>('[data-slot="qc-viewport"]')!
    const resize = async (width: number) => act(async () => {
      Object.defineProperties(viewport, {
        clientWidth: { configurable: true, value: width }, clientHeight: { configurable: true, value: 900 },
      })
      for (const notify of [...listeners]) notify()
    })
    const scale = () => Number(viewport.dataset.scale)
    await resize(950)
    const wide = scale()
    await resize(420)
    expect(scale()).toBeLessThan(wide)
    expect(host.querySelector('[data-slot="qc-relation-legend"]')).toBeNull()
    await act(async () => { viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -10 })) })
    const manual = scale()
    await resize(900)
    expect(scale()).toBe(manual)
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="适配全貌"]')!.click())
    expect(scale()).not.toBe(manual)
    await resize(950)
    expect(scale()).toBe(wide)
    await resize(320)
    const fitted = scale()
    expect(fitted).toBeLessThan(0.3)
    await act(async () => { viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: 10 })) })
    expect(scale()).toBeLessThanOrEqual(fitted)
    const wheel = scale()
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="缩小画布"]')!.click())
    expect(scale()).toBeLessThanOrEqual(wheel)
    expect(scale()).toBe(Math.min(0.15, fitted))
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
  expect(listeners.size).toBe(0)
})
