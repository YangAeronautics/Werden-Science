// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { validateObjectDocument, type ObjectAskRequest, type ObjectDetail, type ObjectDocumentMap } from '@werden-science/dsh-contracts'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkSnapshot, objectTab } from '../src/client/object-detail.ts'
import { ObjectDetailViews } from '../src/client/object-detail-views.tsx'
import { ExperimentStructuredOverview } from '../src/client/object-detail-views/batch1-panels.tsx'
import { experimentStages } from '../src/client/object-detail-views/experiment.ts'
import { ObjectFinderPopover, type ObjectFinderNode } from '../src/client/registry/blocks/agent-ui/research-workbench/research-surface.tsx'
import { AgentChatThread } from '../src/client/registry/blocks/agent-ui/agent-chat-thread.tsx'
import { mapSessionToThreadProps } from '../src/client/dsh-dialogue-mapper.ts'

const anchorId = '40213d1d-d582-48ee-9321-d68431b84b61'
const na = { status: 'na', note: '' } as const

let host: HTMLElement, root: Root, ctx: Context
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }))
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: () => undefined })
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: () => undefined })
  host = document.createElement('div')
  host.dataset.werdenUi = ''
  document.body.append(host)
  root = createRoot(host)
  ctx = new Context()
  ctx.effect(() => () => root.unmount())
})
afterEach(async () => {
  await act(async () => { await ctx.fiber.dispose() })
  expect(host.childNodes).toHaveLength(0)
  host.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Batch 1 structured detail views (Survey, Idea, Experiment)', () => {
  it('renders Scheme B working survey with MECE grid, +add-column composer handoff, and rejects unaudited report.md', async () => {
    const surveyDoc: ObjectDocumentMap['survey'] = {
      schemaVersion: 1,
      brief: { mode: 'whale', domain: '高超声速钝体转捩', researchQuestions: [{ id: 'q1', question: '钝化半径如何影响转捩？' }] },
      cognition: {
        taxonomy: {
          axes: [
            { name: '手段', values: ['外形', '等离子体'] },
            { name: '方法', values: ['仿真', '理论'] },
          ],
          branches: [{ id: 'b1', name: '外形优化', definition: '展向钝化', mechanismSummary: '相位调制', limitations: '高速受限', paperIds: ['p1'] }],
          milestones: [],
          emptyCells: [{ id: 'E1', coords: { 手段: '等离子体', 方法: '理论' }, note: '缺口', linkedOpportunityId: 'opp-1' }],
          cells: [{ coords: { 手段: '外形', 方法: '仿真' }, paperIds: ['p1'] }],
          straddlers: [],
        },
        comparison: {
          fields: [{ key: 'cost', label: '计算代价', description: '仿真成本' }],
          rows: [{ targetId: 'b1', targetKind: 'branch', label: '外形优化', values: { cost: { text: '中', status: 'reported' } } }],
        },
        insights: {
          consensus: [],
          contradictions: [{
            id: 'c1', topic: 'Ma 6 以上热流趋势',
            sideA: { claim: '持续下降', conditions: '层流主导', paperIds: ['p1'] },
            sideB: { claim: '反而上升', conditions: '横流转捩', paperIds: ['p1'] },
            conditionDiff: '来流雷诺数不同', decisiveTestHint: '固定 Re 扫描幅值', ownership: 'ai_suggested',
          }],
          opportunities: [{
            id: 'opp-1', kind: 'sub_question', title: '等离子体理论边界', statement: '尚无闭合模型',
            origin: 'empty_cell', whyItMatters: '决定主动控制上限', ownership: 'ai_suggested',
          }],
        },
      },
      papers: [
        { paperId: 'p1', role: 'seminal', readDepth: 'fulltext', branchId: 'b1', takeaway: '主基准' },
        { paperId: 'p2', role: 'supporting', readDepth: 'pending_fulltext', takeaway: '待补全文' },
      ],
    }
    validateObjectDocument('survey', surveyDoc)

    const detail: ObjectDetail<'survey'> = {
      objectId: 's1', topicId: 't1', kind: 'survey', title: '高超声速钝体转捩',
      address: 'werden:survey/s1', role: 'primary', sharedTopicCount: 1,
      versions: [], currentVersion: 0, draftRevision: 2, source: 'draft', version: 0,
      surveyAuditState: 'unaudited_working',
      workingState: { hasDraft: true, draftRevision: 2, paperCounts: { total: 2, fulltext: 1, abstractOnly: 0, pendingFulltext: 1 } },
      document: surveyDoc, files: [], anchors: [], degraded: false,
      capabilities: { freeze: false, rollback: false },
    }
    const tab = objectTab('werden:survey/s1', 't1', [{ id: 's1', topicId: 't1', kind: 'survey', title: '高超声速钝体转捩', state: 'done', x: 0, y: 0 }])!
    expect(checkSnapshot(detail, tab, 't1').surveyAuditState).toBe('unaudited_working')
    expect(() => checkSnapshot({
      ...detail,
      files: [{ name: 'report.md', format: 'markdown', address: 'werden:file/object-preview/s1/draft-2/report.md', size: 4, text: 'leak' }],
    }, tab, 't1')).toThrow()

    const asked: ObjectAskRequest[] = []
    await act(async () => {
      root.render(createElement(ObjectDetailViews, {
        detail,
        onOpenAddress: vi.fn(),
        onAskFragment: req => asked.push(req),
      }))
    })

    const mece = host.querySelector('[data-slot="mece-matrix"]')
    expect(mece).not.toBeNull()
    expect(mece?.className).toContain('werden-mece-compact')
    expect(host.querySelector('[data-slot="comparison-matrix"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="evidence-comparison"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="proportion-bar"]')).not.toBeNull()
    // StageTabs must stay lighter (text-xs) than the primary breadcrumb title (text-sm font-semibold)
    const stageTab = host.querySelector('[data-slot="research-stage-tabs"] [role="tab"]')
    expect(stageTab?.className).toContain('text-xs')
    expect(stageTab?.className).toContain('h-9')

    // Click "+ 加列" popover and add preset column -> optimistic pending column + composer handoff
    const addBtn = host.querySelector<HTMLButtonElement>('button[aria-label="添加对比维度列"]')!
    await act(async () => { addBtn.click() })
    const presetBtn = [...document.body.querySelectorAll('button')].find(b => b.textContent?.trim() === '能耗代价')!
    await act(async () => { presetBtn.click() })
    expect(host.textContent).toContain('待小准补齐')
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ actionHint: 'add_column', meta: { columnLabel: '能耗代价' } })

    // Switch to Tab 3 (引用文献) -> renders Agent-UI PaperTable dossier (Proposal B: role groups + accordion drawer)
    const papersTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent?.startsWith('引用文献')) as HTMLButtonElement
    await act(async () => { papersTab.click() })
    const paperTable = host.querySelector('[data-slot="paper-table"]')
    expect(paperTable).not.toBeNull()
    expect(paperTable?.getAttribute('data-variant')).toBe('dossier')
    expect(host.querySelectorAll('[data-slot="paper-dossier-item"]')).toHaveLength(2)
    expect(host.textContent).toContain('奠基文献')
    expect(host.textContent).toContain('支持文献')
    // Click second paper (pending_fulltext) to open inline accordion drawer -> reveals 补齐全文
    const items = host.querySelectorAll<HTMLButtonElement>('[data-slot="paper-dossier-item"] > button')
    await act(async () => { items[1]!.click() })
    expect(host.textContent).toContain('待补全文')
    expect(host.textContent).toContain('补齐全文')
    // Toggle grouping to 按深度 -> regroups by reading depth
    const byDepthBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === '按深度') as HTMLButtonElement
    await act(async () => { byDepthBtn.click() })
    expect(host.textContent).toContain('全文精读')
    expect(host.textContent).toContain('待补全文')
  })

  it('renders Idea refine 2-tab view with verificationCriteria gate, EvalSummaryStrip, and R1-CRITICAL resolved in R2', async () => {
    const ideaDoc: ObjectDocumentMap['idea'] = {
      schemaVersion: 1,
      context: { goal: '解耦峰值热流与转捩', mode: 'refine', stage: 'committed' },
      candidates: [
        { id: 'C1', title: '方案 A', status: 'selected', summary: '展向调制', ifThenDraft: '若展向渐变则后移', lens: 'tension_hunting', originMode: 'problem_first' },
        { id: 'C2', title: '方案 B', status: 'selected', summary: '联合标度', ifThenDraft: '若联合标度则误差降', lens: 'cross_pollination', originMode: 'problem_first' },
      ],
      scorecards: [{
        id: 'SC1', candidateId: 'C1', round: 1, reviewerAgentId: 'werden-ideation-referee',
        l0QuestionGate: { canWriteIfThen: true, falsifiableByData: true, verdict: 'pass', note: '可证伪' },
        finer: {
          feasible: { score: 4, reason: '风洞可达' },
          interesting: { score: 5, reason: '高张力' },
          novel: { score: 5, reason: '机制变化' },
          ethical: { score: 5, reason: '合规' },
          relevant: { score: 4, reason: '核心问题' },
          average: 4.6, minScore: 4, isWildcard: false,
        },
        l2Novelty: {
          kind: 'mechanism_shift', retrievalVerified: true,
          closestPriorWorks: [{ title: 'Okafor 2023', year: 2023, differingAxis: 'object', diffNote: '均匀钝化 vs 展向渐变' }],
        },
        l1ImportancePrompts: { whoHurtsHint: '防热外形设计', decisionChangedHint: '外形选型' },
        feasibility: { lifecycleMonths: '3', computeRisk: 'green', dataRisk: 'green', engineeringRisk: 'yellow', timelineRisk: 'green' },
        recommendation: 'shortlist',
      }],
      iterations: [
        {
          round: 1, candidateId: 'C1', steelMan: '展向调制解耦两种效应',
          attacks: [{ id: 'A1', severity: 'CRITICAL', failureMode: '缺少等平均半径对照', critique: '未排除平均半径效应', defenseHint: '补入 H0 对照' }],
          revisionResponse: { summaryOfChanges: '补入等平均半径对照', addressedAttackIds: ['A1'], remainingRisks: ['Ma 8'], updatedIfThen: '若展向渐变则相对等平均半径后移' },
        },
        {
          round: 2, candidateId: 'C1', steelMan: '对照完整且可证伪',
          attacks: [{ id: 'A2', severity: 'MAJOR', failureMode: 'Ma 8 横流主导区可能失效', critique: '建议收窄至 Ma 5-6.5', defenseHint: '限定适用范围' }],
        },
      ],
      selected: [
        {
          candidateId: 'C1', title: '方案 A', contributionType: 'novel_method', outcomeState: 'ready_to_test',
          twoSentenceStory: { problemAndConsequence: '问题 A', methodAndWhyItWorks: '方法 A' },
          hypothesisContract: {
            subkind: 'empirical',
            mainHypothesis: { statement: '主假设 A', scopeConditions: 'Ma 6', mechanism: '相位调制', predictedOutcome: '热流降 15%' },
            rivals: [{ label: 'H0-A', kind: 'null', statement: '仅平均半径决定', contrastingPrediction: '无差异' }],
            killCriterion: '热流上升超 5%', minimumDiscriminatingTest: 'Ma 6 两工况',
            verificationCriteria: { dataset: 'Ma 6 风洞', metric: '峰值热流与转捩点', method: '等平均半径对照' },
            criteriaConfirmed: false,
          },
          l1ResearcherSignoff: { confirmedByUser: true, whoHurts: '总体组', whoseDecisionChanges: '外形迭代', stillCareIn3Years: true },
          linkedExperimentObjectIds: [],
        },
        {
          candidateId: 'C2', title: '方案 B', contributionType: 'theoretical_insight', outcomeState: 'ready_to_test',
          twoSentenceStory: { problemAndConsequence: '问题 B', methodAndWhyItWorks: '方法 B' },
          hypothesisContract: {
            subkind: 'empirical',
            mainHypothesis: { statement: '主假设 B', scopeConditions: '多构型', mechanism: '联合无量纲数', predictedOutcome: '误差 < 8%' },
            rivals: [{ label: 'H0-B', kind: 'confound', statement: '熵层细节主导', contrastingPrediction: '跨构型失效' }],
            killCriterion: '误差 > 15%', minimumDiscriminatingTest: '留一构型检验',
            verificationCriteria: { dataset: '跨外形库', metric: '预测误差', method: '留一检验' },
            criteriaConfirmed: true,
          },
          l1ResearcherSignoff: { confirmedByUser: true, whoHurts: '气动组', whoseDecisionChanges: '标度选型', stillCareIn3Years: true },
          linkedExperimentObjectIds: [],
        },
      ],
    }
    validateObjectDocument('idea', ideaDoc)
    const detail: ObjectDetail<'idea'> = {
      objectId: 'i1', topicId: 't1', kind: 'idea', title: '展向非均匀钝化',
      address: 'werden:idea/i1', role: 'primary', sharedTopicCount: 1,
      versions: [], currentVersion: 0, draftRevision: 3, source: 'draft', version: 0,
      document: ideaDoc, files: [], anchors: [], degraded: false,
      capabilities: { freeze: true, rollback: false },
    }
    const asked: ObjectAskRequest[] = []
    await act(async () => {
      root.render(createElement(ObjectDetailViews, {
        detail, onOpenAddress: vi.fn(), onAskFragment: req => asked.push(req),
      }))
    })
    // C1 has unconfirmed criteria -> blocks 派生实验, offers 提交确认验证标准
    expect(host.textContent).toContain('主假设 A')
    expect(host.textContent).toContain('待研究者确认')
    expect([...host.querySelectorAll('button')].some(b => b.textContent?.trim() === '派生实验')).toBe(false)
    const confirmCritBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === '提交确认验证标准')!
    await act(async () => { confirmCritBtn.click() })
    expect(asked[0]).toMatchObject({ actionHint: 'confirm_criteria', meta: { candidateId: 'C1' } })

    // Switch to C2 (criteriaConfirmed: true) -> unlocks 派生实验
    const segB = [...host.querySelectorAll('[role="tab"], button')].find(el => el.textContent?.includes('B · 方案 B')) as HTMLElement
    await act(async () => { segB.click() })
    expect(host.textContent).toContain('主假设 B')
    expect(host.textContent).toContain('已锁定 · 可派发实验')
    const spawnBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === '派生实验')!
    await act(async () => { spawnBtn.click() })
    expect(asked[1]).toMatchObject({ actionHint: 'spawn_experiment', meta: { candidateId: 'C2' } })

    // Switch back to C1 and inspect Tab 2: 评估与质疑
    const segA = [...host.querySelectorAll('[role="tab"], button')].find(el => el.textContent?.includes('A · 方案 A')) as HTMLElement
    await act(async () => { segA.click() })
    const reviewTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent?.startsWith('评估与质疑')) as HTMLButtonElement
    await act(async () => { reviewTab.click() })
    expect(host.querySelector('[data-slot="eval-summary-strip"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="risk-dot-strip"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="round-severity-strip"]')).not.toBeNull()
    expect(host.textContent).toContain('Okafor 2023')
    expect(host.textContent).toContain('1 严重 · 已解')
    // Click R1 in RoundSeverityStrip to verify R2 复审已解 badge
    const r1Btn = [...host.querySelectorAll('[data-slot="round-severity-strip"] button')].find(b => b.textContent?.includes('R1')) as HTMLButtonElement
    await act(async () => { r1Btn.click() })
    expect(host.textContent).toContain('R2 复审已解')
  })

  it('renders Idea explore 2-tab master-detail table and ObjectFinderPopover keyboard switching', async () => {
    const exploreDoc: ObjectDocumentMap['idea'] = {
      schemaVersion: 1,
      context: { goal: '高超声速创新选题', mode: 'explore', stage: 'scoring' },
      candidates: [
        { id: 'C03', title: '展向非均匀钝化', status: 'shortlisted', summary: '几何解耦', ifThenDraft: '若展向渐变则解耦', lens: 'tension_hunting', originMode: 'problem_first' },
        { id: 'C07', title: '曲率–逆压标度律', status: 'wildcard', summary: '统一阈值', ifThenDraft: '若联合参数标度则统一', lens: 'abstraction_ladder', originMode: 'problem_first' },
        { id: 'C12', title: '后缘吸气条', status: 'dead_end', statusNote: '气源增重超标', summary: '主动控制', ifThenDraft: '若吸气则推迟', lens: 'failure_boundary', originMode: 'problem_first' },
      ],
      scorecards: [
        {
          id: 'SC03', candidateId: 'C03', round: 1, reviewerAgentId: 'werden-ideation-referee',
          l0QuestionGate: { canWriteIfThen: true, falsifiableByData: true, verdict: 'pass', note: '清晰' },
          finer: {
            feasible: { score: 4, reason: 'ok' }, interesting: { score: 4, reason: 'ok' }, novel: { score: 4, reason: 'ok' },
            ethical: { score: 5, reason: 'ok' }, relevant: { score: 4, reason: 'ok' }, average: 4.2, minScore: 4, isWildcard: false,
          },
          l2Novelty: { kind: 'capability_gap', retrievalVerified: true, closestPriorWorks: [{ title: 'P1', differingAxis: 'object', diffNote: 'diff' }] },
          l1ImportancePrompts: { whoHurtsHint: '总体组', decisionChangedHint: '防热设计' },
          feasibility: { lifecycleMonths: '3', computeRisk: 'green', dataRisk: 'green', engineeringRisk: 'green', timelineRisk: 'green' },
          recommendation: 'shortlist',
        },
        {
          id: 'SC07', candidateId: 'C07', round: 1, reviewerAgentId: 'werden-ideation-referee',
          l0QuestionGate: { canWriteIfThen: true, falsifiableByData: true, verdict: 'pass', note: '清晰' },
          finer: {
            feasible: { score: 3, reason: '中' }, interesting: { score: 4, reason: '高' }, novel: { score: 4, reason: '高' },
            ethical: { score: 5, reason: 'ok' }, relevant: { score: 4, reason: 'ok' }, average: 4.0, minScore: 3, isWildcard: true,
          },
          l2Novelty: { kind: 'mechanism_shift', retrievalVerified: true, closestPriorWorks: [{ title: 'P2', differingAxis: 'mechanism', diffNote: 'diff' }] },
          l1ImportancePrompts: { whoHurtsHint: '理论组', decisionChangedHint: '标度选型', soWhatWarning: '工程拟合周期偏长' },
          feasibility: { lifecycleMonths: '6', computeRisk: 'green', dataRisk: 'green', engineeringRisk: 'yellow', timelineRisk: 'green' },
          recommendation: 'wildcard',
        },
      ],
      iterations: [],
      selected: [],
    }
    validateObjectDocument('idea', exploreDoc)
    const detail: ObjectDetail<'idea'> = {
      objectId: 'i2', topicId: 't1', kind: 'idea', title: '高超声速创新选题',
      address: 'werden:idea/i2', role: 'primary', sharedTopicCount: 1,
      versions: [], currentVersion: 0, draftRevision: 1, source: 'draft', version: 0,
      document: exploreDoc, files: [], anchors: [], degraded: false,
      capabilities: { freeze: true, rollback: false },
    }
    const asked: ObjectAskRequest[] = []
    await act(async () => {
      root.render(createElement(ObjectDetailViews, {
        detail, onOpenAddress: vi.fn(), onAskFragment: req => asked.push(req),
      }))
    })
    // Default selected row is wildcard C07
    expect(host.textContent).toContain('发散池')
    expect(host.textContent).toContain('已孵化')
    expect(host.querySelector('[data-slot="idea-candidate-decision-card"]')?.textContent).toContain('曲率–逆压标度律')
    // Click C03 row -> decision card and active selection dot both switch to C03
    const c03Btn = [...host.querySelectorAll('[data-slot="comparison-matrix"] th button')].find(b => b.textContent?.includes('C03')) as HTMLButtonElement
    await act(async () => { c03Btn.click() })
    expect(host.querySelector('[data-slot="idea-candidate-decision-card"]')?.textContent).toContain('展向非均匀钝化')
    const selectedRows = host.querySelectorAll('[data-slot="comparison-matrix"] tbody tr[data-selected="true"]')
    expect(selectedRows).toHaveLength(1)
    expect(selectedRows[0]?.textContent).toContain('C03')
    expect(selectedRows[0]?.querySelector('[data-selected-dot="true"]')).not.toBeNull()
    const incubateBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === '孵化为独立构想')!
    await act(async () => { incubateBtn.click() })
    expect(asked[0]).toMatchObject({ actionHint: 'incubate_refine', meta: { candidateId: 'C03' } })

    // Switch to Tab 2: 全部与淘汰
    const archiveTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent?.startsWith('全部与淘汰')) as HTMLButtonElement
    await act(async () => { archiveTab.click() })
    expect(host.textContent).toContain('气源增重超标')

    // Verify ObjectFinderPopover leaf selection and keyboard navigation
    const selectedLeaves: { id: string; newTab: boolean }[] = []
    const finderRoots: ObjectFinderNode[] = [
      {
        id: 'kind:idea', label: '科研构想', meta: '2',
        children: [
          { id: 'werden:idea/i2', label: '高超声速创新选题', isOpen: true },
          { id: 'werden:idea/i1', label: '展向非均匀钝化' },
        ],
      },
    ]
    await act(async () => {
      root.render(createElement(ObjectFinderPopover, {
        open: true,
        onOpenChange: vi.fn(),
        roots: finderRoots,
        activeLeafId: 'werden:idea/i2',
        initialDepth: 1,
        onSelectLeaf: (leaf, opts) => selectedLeaves.push({ id: leaf.id, newTab: opts.newTab }),
      }))
    })
    const leafBtn = [...host.querySelectorAll('[role="option"]')].find(el => el.textContent?.includes('展向非均匀钝化')) as HTMLButtonElement
    await act(async () => { leafBtn.click() })
    expect(selectedLeaves).toEqual([{ id: 'werden:idea/i1', newTab: false }])
  })

  function experimentFixture() {
    const hash = 'a'.repeat(64)
    const expDoc: ObjectDocumentMap['experiment'] = {
      schemaVersion: 1,
      protocol: {
        kind: 'reproduction',
        objective: '复现 Chen 2019 钝体热流',
        variables: { independent: ['R'], dependent: ['q_max'], controlled: ['Ma=6'] },
        baselines: [],
        successAndKillCriteria: { primaryMetric: 'q_max', expectedDirection: 'lower', killThreshold: '偏差 > 10%' },
        lock: { locked: false, postLockAmendments: [] },
      },
      reproductionTarget: {
        paperId: 'p1',
        claimedMetrics: [{ metric: 'q_max', setting: 'R=10', reportedValue: -23, unit: '%' }],
        deviations: [{ aspect: 'missing_detail', detail: '原文未报告湍流度', suspectedImpact: 'high' }],
        gapSummary: [{ metric: 'q_max / R=10', reportedValue: -23, reproducedValue: -11, delta: '12 pp', diagnosis: 'paper_overclaim' }],
      },
      runs: [{
        runId: 'RUN-01', label: '主工况', role: 'reproduction', source: 'agent_run', status: 'completed',
        executedAt: '2026-12-01', parameters: { R: '10' }, environment: { summary: 'A100' },
        headlineMetrics: { q_max: '-11%' }, rawArtifacts: [{ label: 'flux', pathOrDatasetId: 'run01.parquet', sha256: hash }],
      }],
      repoRefs: [],
      resultTables: [],
      evidenceChain: {
        evalIntegrityAudit: {
          auditorAgentId: 'werden-audit-referee', overallStatus: 'pass',
          checks: { dataLeakage: { status: 'pass', note: 'ok' }, metricSemantics: { status: 'pass', note: 'ok' }, alignmentAndEdgeCases: na, formulaVsCode: { status: 'pass', note: 'ok' }, conversionPenaltyChecks: [] },
        },
        finalVerdict: { status: 'reproduction_gap', summary: '存在 12 pp 复现差距' },
        claims: [{
          claimId: 'CLM-01', title: 'R=10 差距',
          l1Sources: { runIds: ['RUN-01'], l1CombinedHash: hash },
          l2Derived: { generationMode: 'script_generated', scriptPath: 'agg.py', scriptSha256: hash, computedAgainstL1Hash: hash, derivedValues: [{ label: 'q_max', value: '-11%' }] },
          l3Statement: {
            text: '复现结果低于原文声称', claimedLevel: 3, computedMaxLevel: 4,
            basisMetrics: {
              settingsCount: 1, replicatesCount: 3, hasFairlyTunedBaseline: true,
              hasStatisticalCI: true, hasControlledAblation: false, hasMechanisticEvidence: false,
              hasBoundsAnalysis: false, hasPreregisteredReplication: false,
            },
            verbAudit: { status: 'pass', flaggedPhrases: [] },
          },
          chainStatus: 'verified',
        }],
      },
    }
    validateObjectDocument('experiment', expDoc)
    const detail: ObjectDetail<'experiment'> = {
      objectId: 'e1', topicId: 't1', kind: 'experiment', title: '复现 Chen 2019',
      address: 'werden:experiment/e1', role: 'primary', sharedTopicCount: 1,
      versions: [], currentVersion: 0, draftRevision: 1, source: 'draft', version: 0,
      document: expDoc, files: [], anchors: [{ id: anchorId, address: `werden:anchor/${anchorId}`, paperId: 'p1', paperTitle: 'Chen 2019', precision: 'page', page: 2, parseId: 'p', quote: 'q' }],
      degraded: false, capabilities: { freeze: true, rollback: false },
    }
    return { detail, expDoc, hash }
  }

  async function renderResults(doc: ObjectDocumentMap['experiment']) {
    const { detail } = experimentFixture()
    await act(async () => {
      root.render(createElement(ExperimentStructuredOverview, {
        detail: { ...detail, document: doc }, stageId: 'results', onAskFragment: vi.fn(),
      }))
    })
  }

  it('keeps historical values and audit labels without endorsing unsupported findings or verdicts', async () => {
    const { expDoc, hash } = experimentFixture()
    const run = expDoc.runs[0]!
    const claim = expDoc.evidenceChain.claims[0]!
    const artifact = run.rawArtifacts[0]!
    const chain = expDoc.evidenceChain
    for (const patch of [
      { runs: [] }, { runs: [run, run] },
      { runs: [{ ...run, status: 'running' as const }] },
      { runs: [{ ...run, rawArtifacts: [{ ...artifact, pathOrDatasetId: ' ' }] }] },
      { runs: [{ ...run, rawArtifacts: [{ ...artifact, sha256: '' }] }] },
      { evidenceChain: { ...chain, claims: [{ ...claim, l1Sources: { runIds: [], datasetObjectIds: ['dataset'], l1CombinedHash: hash } }] } },
      { evidenceChain: { ...chain, claims: [{ ...claim, l2Derived: { ...claim.l2Derived, scriptPath: ' ' } }] } },
      { evidenceChain: { ...chain, claims: [{ ...claim, chainStatus: 'unverified_l1' as const }] } },
      { evidenceChain: { ...chain, claims: [{ ...claim, l2Derived: { ...claim.l2Derived, generationMode: 'manual_lab_log' as const,
        manualLabLogEvidence: { notebookScanAssetPath: 'scan.pdf', signedAt: '2026', signedByUser: true } } }] } },
    ]) {
      await renderResults({ ...expDoc, ...patch })
      expect(host.textContent).toContain('结果未绑定完整证据')
      expect(host.textContent).toContain('存在 12 pp 复现差距')
      expect(host.textContent).toContain('历史裁决 · 证据未核验')
      expect(host.textContent).toContain('泄漏：通过')
      expect(host.textContent).not.toMatch(/已核验|带入写作/)
      expect(host.querySelector('[data-slot="evidence-ladder"]')).toBeNull()
    }
    expect(host.textContent).toContain('研究者签字未核验')
  })

  it('shows the recorded reproduction gap as unverified when the run is missing', async () => {
    const { expDoc } = experimentFixture()
    await renderResults({ ...expDoc, runs: [] })
    expect(host.textContent).toContain('存在 12 pp 复现差距')
    expect(host.textContent).toContain('历史裁决 · 证据未核验')
    expect(host.querySelector('[data-slot="evidence-ladder"]')).toBeNull()
  })

  it('distinguishes planned, running, missing and unpreviewable results from a matching file', async () => {
    const { detail, expDoc, hash } = experimentFixture()
    const run = expDoc.runs[0]!
    const base = { ...expDoc, reproductionTarget: { ...expDoc.reproductionTarget!, gapSummary: [] },
      evidenceChain: { claims: [], evalIntegrityAudit: { ...expDoc.evidenceChain.evalIntegrityAudit, overallStatus: 'pending' as const },
        finalVerdict: { status: 'pending' as const, summary: '' } } }
    for (const [status, message] of [['planned', '尚未运行'], ['running', '运行中，暂无结果'], ['completed', '暂无结果']] as const) {
      await renderResults({ ...base, runs: [{ ...run, status }] })
      expect(host.textContent).toContain(message)
      expect(host.textContent).not.toMatch(/已核验|自动派生|发起实验运行/)
    }
    const table = { tableId: 'T', title: '历史表', kind: 'summary_table', format: 'csv', filePath: 'draft/results/a.csv',
      rowCount: 1, columns: [{ name: 'score', role: 'y_metric' }], sourceRunIds: ['missing'], sha256: hash, l1InputHash: hash } as const
    const doc = { ...base, resultTables: [table] }
    await renderResults(doc)
    expect(host.textContent).toContain('表格不可预览')
    expect(host.textContent).toContain('缺少运行记录：missing')
    expect(host.querySelector('[data-slot="comparison-matrix"]')).toBeNull()
    const file = { name: 'results/a.csv', format: 'csv', size: 7, address: 'fixture', text: 'score\n0', sha256: hash } as const
    const project = (files: ObjectDetail['files']) => experimentStages({ ...detail, document: doc }, files).find(s => s.id === 'results')!
    expect(project([{ ...file, sha256: 'b'.repeat(64) }]).files).toEqual([])
    expect(project([{ ...file, name: 'results/b.csv' }]).files).toEqual([])
    expect(project([file]).files).toEqual([file])
    expect(project([file]).records?.()[0]?.description).toContain('来源未核验')
  })

  it('renders Experiment evidence ladder, reproduction matrix without +add-column, and lock handoff without fake switch', async () => {
    const { detail } = experimentFixture()
    const asked: ObjectAskRequest[] = []
    await act(async () => {
      root.render(createElement(ObjectDetailViews, {
        detail, onOpenAddress: vi.fn(), onAskFragment: req => asked.push(req),
      }))
    })
    expect(host.querySelector('[data-slot="evidence-ladder"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="finding-group-card"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="comparison-matrix"]')).not.toBeNull()
    expect(host.querySelector('button[aria-label="添加对比维度列"]')).toBeNull()
    // Switch to 运行与监控 -> RunLedgerRow
    const runsTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent?.startsWith('运行与监控')) as HTMLButtonElement
    await act(async () => { runsTab.click() })
    expect(host.querySelector('[data-slot="run-ledger-row"]')).not.toBeNull()
    // Switch to 方案 -> ProtocolMetaBar
    const planTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent === '方案') as HTMLButtonElement
    await act(async () => { planTab.click() })
    expect(host.querySelector('[data-slot="protocol-meta-bar"]')).not.toBeNull()

    const protoTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent === '方案') as HTMLButtonElement
    await act(async () => { protoTab.click() })
    expect(host.querySelector('[role="switch"]')).toBeNull()
    const lockBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === '提交锁板')!
    await act(async () => { lockBtn.click() })
    expect(asked[0]).toMatchObject({ actionHint: 'lock_protocol' })
  })

  it('keeps streaming reasoning step DOM node identity stable across chunk updates (U-10)', async () => {
    const renderChunk = async (text: string) => {
      const { messages } = mapSessionToThreadProps({
        binding: { sessionId: 's-jitter', presetId: 'werden-supervisor', title: '小准' },
        running: true,
        messages: [{
          id: 'a-stream',
          role: 'assistant',
          parts: [{ type: 'reasoning', text, status: 'streaming' }],
        }],
      })
      await act(async () => {
        root.render(createElement(AgentChatThread, { messages, streaming: true, detail: 'standard' }))
      })
    }
    await renderChunk('第一段思考内容正在生成')
    const triggerBefore = host.querySelector('[data-slot="collapsible-trigger"]')
    expect(triggerBefore).not.toBeNull()
    await renderChunk('第一段思考内容正在生成，补充更多细节\n\n第二段新思路开始展开')
    const triggerAfter = host.querySelector('[data-slot="collapsible-trigger"]')
    expect(triggerAfter).toBe(triggerBefore)
  })
})
