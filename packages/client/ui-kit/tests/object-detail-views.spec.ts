// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { validateObjectDocument, type ObjectDetail, type ObjectDetailFile, type ObjectDetailKind,
  type ObjectDocumentMap } from '@werden-science/dsh-contracts'
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ObjectDetailController } from '../src/client/object-detail-controller.tsx'
import { ObjectDetailViews } from '../src/client/object-detail-views.tsx'
import { compileManuscriptPdf } from '../src/client/object-detail-actions.ts'
import { sheetSample, snapshotReader } from '../src/client/object-detail-views/files.ts'
import { projectReading } from '../src/client/object-detail-views/project.ts'
import { chooseStage } from '../src/client/object-detail-views/records.ts'
import { checkedSelection } from '../src/client/object-detail-views/selection.ts'

const hash = 'a'.repeat(64)
const anchorId = '40213d1d-d582-48ee-9321-d68431b84b61'
const anchor = { id: anchorId, address: `werden:anchor/${anchorId}`, paperId: 'paper-a', paperTitle: 'Time scales',
  precision: 'page', page: 4, parseId: 'parse-1', quote: 'Field observations' } as const
const survey = {
  schemaVersion: 1, brief: { mode: 'whale', domain: '星体时标', researchQuestions: [] },
  cognition: { taxonomy: { axes: [], branches: [], milestones: [], emptyCells: [], straddlers: [] },
    comparison: { fields: [], rows: [] }, insights: { consensus: [], contradictions: [], opportunities: [] } }, papers: [],
} as const satisfies ObjectDocumentMap['survey']
const idea = { schemaVersion: 1, context: { goal: '降低误差', stage: 'iterating' }, candidates: [{ id: 'C1', title: '校准时钟',
  status: 'iterating', summary: '提高稳定性', ifThenDraft: '若校准则漂移减小', lens: 'tension_hunting', originMode: 'problem_first' }],
  iterations: [{ round: 2, candidateId: 'C1', steelMan: '校正偏移', attacks: [{ id: 'A1', severity: 'MAJOR',
    failureMode: '系统偏差', critique: '参照不稳定', defenseHint: '增加校准点' }] }],
  scorecards: [], selected: [] } as const satisfies ObjectDocumentMap['idea']
const na = { status: 'na', note: '' } as const
const experiment = {
  schemaVersion: 1, protocol: { kind: 'exploratory', objective: '量化漂移', variables: { independent: ['频率'], dependent: [], controlled: [] },
    baselines: [], successAndKillCriteria: { primaryMetric: '误差', expectedDirection: 'lower', killThreshold: '未下降' },
    lock: { locked: false, postLockAmendments: [] } }, runs: [], resultTables: [], repoRefs: [],
  evidenceChain: { evalIntegrityAudit: { overallStatus: 'pending', auditorAgentId: 'review', checks: { dataLeakage: na,
    metricSemantics: na, alignmentAndEdgeCases: na, formulaVsCode: na, conversionPenaltyChecks: [] } },
    finalVerdict: { status: 'pending', summary: '' }, claims: [] },
} as const satisfies ObjectDocumentMap['experiment']
const dataset = {
  schemaVersion: 1, datasheet: { originKind: 'synthetic', description: '星表数据', collectionProtocolSummary: '分层抽取',
    releasePolicy: 'private_restricted', containsHumanOrPrivateData: false },
  columns: [{ name: 'duration', dtype: 'float', unit: 's', rangeOrSummary: '非负', missingRate: 0 }],
  cohortCounts: [{ unitName: '时段', count: 391, computedByScriptPath: 'count.py' }],
  storage: { mode: 'external_pointer', manifestSha256: hash, externalPointer: { uriOrPath: 'https://example.org/dataset', totalSizeHuman: '3 GB' } },
  qualityAudit: { duplicateCount: 0, warnings: ['采集时段有空缺'] }, exclusionLog: [{ rule: '数值为空', excludedCount: 4, reason: '不可用' }],
} as const satisfies ObjectDocumentMap['dataset']
const figure = {
  schemaVersion: 1, renderMode: 'quantitative_py', dataBindingMode: 'live_bound', declaredSizeMm: { width: 90, height: 60 },
  brief: { singleClaim: '推移与时间有关', rhetoricalRole: '趋势', lane: 'fast_direct', linkedClaimIds: ['CLM-A'], referenceMaterialIds: [] },
  dataBindings: [{ bindingId: 'source', sourceKind: 'experiment_result_table', sourceObjectId: 'e1', resultTableId: 'RES-A', boundInputHash: hash }],
  styling: { journalPresetId: 'single', templateIds: [], paletteId: 'mono', dualEncodingVerified: false },
  captionDraft: { firstSentenceFinding: '时钟偏移', detailsAndStats: '均值与区间' }, qualityAudit: {},
} as const satisfies ObjectDocumentMap['figure']
const manuscript = {
  schemaVersion: 1, stage: 'drafting', venueSelection: { docType: 'tech_paper', outputLanguage: 'zh', sourceFormat: 'latex',
    candidates: [], backupVenueNames: [] }, story: { paperLevel: { tensionAndInsight: '校准误差来源', twoSentenceForOutsider: '' },
    skeleton: { background: '实验环境', limitations: [], keyIdeaOrGoal: '', challenges: [], methodModules: [], contributions: [],
      consistencyChecks: { limitationsToKeyIdea: 'pass', keyIdeaToChallenges: 'fail', challengesToModules: 'fail',
        modulesToContributions: 'fail', introFirstSentenceCausalChain: 'fail' } }, antiPatternFlags: [] },
  figureTableStoryboard: [{ slotId: 'Figure 2', kind: 'figure', targetSection: '方法', rhetoricalMessage: '展示漂移',
    boundClaimIds: ['CLM-X'], status: 'stale_after_rerun' }], libraryExemplars: [], evidenceMap: [], reverseOutline: [],
  meaningRiskDiffs: [], rebuttalRounds: [],
} as const satisfies ObjectDocumentMap['manuscript']

function file(name: string, text: string, format: ObjectDetailFile['format'] = 'markdown', version = 0): ObjectDetailFile {
  const location = version > 0 ? `version-${version}` : 'draft-7'
  return { name, address: `werden:file/object-preview/o1/${location}/${name}`, format, text, size: text.length }
}

function detail<K extends ObjectDetailKind>(kind: K, overrides: Partial<ObjectDetail<K>> = {}): ObjectDetail<K> {
  return { objectId: 'o1', topicId: 't1', kind, title: '测试对象', address: `werden:${kind}/o1`, role: 'primary',
    sharedTopicCount: 1, currentVersion: 2, versions: [1, 2], draftRevision: 7, version: 0, source: 'draft',
    anchors: [], files: [], degraded: false, capabilities: { freeze: false, rollback: false }, ...overrides } as ObjectDetail<K>
}

let host: HTMLElement, root: Root, ctx: Context
const open = vi.fn()
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: false, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent() { return false },
  }))
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: () => undefined })
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: () => undefined })
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = vi.fn(() => 'blob:mock-preview')
    static override revokeObjectURL = vi.fn()
  })
  host = document.createElement('div')
  host.dataset.werdenUi = ''
  document.body.append(host)
  root = createRoot(host)
  ctx = new Context()
  ctx.effect(() => () => root.unmount())
  open.mockClear()
})
afterEach(async () => {
  await act(async () => { await ctx.fiber.dispose() })
  expect(host.childNodes).toHaveLength(0)
  host.remove()
  vi.unstubAllGlobals()
})

const render = (data: ObjectDetail, studio?: ReactNode) => act(async () => {
  if (data.document) validateObjectDocument(data.kind, data.document)
  root.render(createElement(ObjectDetailViews, { detail: data, onOpenAddress: open,
    ...(studio ? { renderFigure: () => studio, figureStages: ['preview'] as const } : {}) }))
})
const tabs = () => [...host.querySelectorAll('[role="tab"]')].map(tab => tab.textContent)
function button(label: string) {
  const match = [...host.querySelectorAll('button')].find(b => b.textContent === label)
  if (!match) throw Error(`Missing button: ${label}`)
  return match
}
const click = (label: string) => act(async () => button(label).click())
async function openMenuItem(triggerLabel: string, itemLabel: string) {
  const trigger = [...host.querySelectorAll<HTMLElement>('[data-slot="underline-menu-trigger"]')].find(
    el => el.textContent?.includes(triggerLabel),
  )
  if (!trigger) throw Error(`Missing menu trigger: ${triggerLabel}`)
  const findItem = () => [...document.body.querySelectorAll<HTMLElement>('[data-slot="underline-menu-item"]')].find(
    el => el.textContent?.includes(itemLabel),
  )
  // Hover-open is scheduled by React; under full-suite load its portal can take longer to mount
  // (and an enter event can be lost). Retry the same hover dispatch and poll briefly before the
  // unchanged assertion below; this does not relax what is being asserted.
  let item: HTMLElement | undefined
  for (let attempt = 0; attempt < 4 && !item; attempt++) {
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
      await Promise.resolve()
    })
    const deadline = Date.now() + 500
    while (!item && Date.now() < deadline) {
      item = findItem()
      if (!item) await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    }
    item ??= findItem()
  }
  if (!item) throw Error(`Missing menu item: ${itemLabel}`)
  await act(async () => {
    item.click()
    await Promise.resolve()
  })
}

describe('ObjectDetailViews: Agent-UI snapshot boundary', () => {
  it.each(['survey', 'idea', 'experiment', 'dataset', 'figure', 'manuscript', 'patent', 'deck'] as const)(
    'renders a real empty state and no controls for %s', async kind => {
      await render(detail(kind, { source: 'empty' }))
      expect(host.querySelector('[data-slot="empty-title"]')).not.toBeNull()
      expect(host.querySelector('button, [role="tablist"], a')).toBeNull()
      if (kind === 'survey') expect(host.textContent).toBe('尚无已发布报告')
    })

  it('reads an audited report only from the requested version, never a draft or a current fallback', async () => {
    const draft = file('report.md', '工作中的调研')
    const report = file('report.md', '# 冻结报告', 'markdown', 1)
    await render(detail('survey', { document: survey, files: [draft] }))
    expect(host.textContent).not.toMatch(/工作中的调研|星体时标/)
    await render(detail('survey', { version: 1, source: 'version', document: survey, files: [report, draft] }))
    expect(host.querySelector('[data-slot="markdown-view-body"]')?.textContent).toContain('冻结报告')
    expect(host.textContent).not.toMatch(/工作中的调研|已核验|待核验 0/)
    expect(tabs()).toEqual([])
    expect(host.textContent).toContain('未提供审计记录')
    expect(host.querySelector('[contenteditable],textarea')).toBeNull()
    await render(detail('survey', { version: 2, source: 'version', files: [report] }))
    expect(host.textContent).not.toContain('冻结报告')
    expect(host.querySelector('button')).toBeNull()
  })

  it('keeps Markdown safe; unresolved and forged anchors are not clickable; a location is not a verdict', async () => {
    const forgedId = '9abd7389-9510-4f2a-bafa-dfb743924bea'
    const text = `研究 [[cite:${anchorId}]] [[cite:missing]] [[cite:${forgedId}]]\n\n[x](werden:file/outside) ![z](https://example.org/private.png)\n\n<script>alert(1)</script>`
    const data = detail('survey', { version: 1, source: 'version', files: [file('report.md', text, 'markdown', 1)],
      anchors: [anchor, { ...anchor, id: forgedId, address: 'werden:file/private' }], document: {
        ...survey, citationAudit: { unverifiedCiteCount: 0 },
        papers: [{ paperId: 'paper-a', role: 'critic', readDepth: 'abstract_only', takeaway: '未获全文' }],
        cognition: { ...survey.cognition, insights: { ...survey.cognition.insights,
          consensus: [{ id: 'A', claim: '趋势一致', paperIds: ['paper-a'], anchorIds: [anchor.id, 'missing'], strength: 'preliminary' }] } },
      } })
    await render(data)
    expect(tabs()).toEqual(['领域地图', '调研报告', '引用文献1'])
    expect(button('领域地图').getAttribute('aria-selected')).toBe('true')
    await click('调研报告')
    expect(host.textContent).toContain('待核验 0 处')
    expect(host.querySelectorAll('[data-slot="citation"][data-citation-state="pending"]')).toHaveLength(2)
    const located = host.querySelector<HTMLButtonElement>('[data-slot="citation"][data-state-verification]')!
    expect(located.dataset.stateVerification).toBe('located')
    expect(host.querySelector('img, script, a, [data-slot="thread-link"], [data-state-verification="verified"]')).toBeNull()
    await act(async () => located.click())
    expect(open).not.toHaveBeenCalled()
    expect(host.querySelector('[data-slot="markdown-citation-detail"]')?.textContent).toContain('Field observations')
    expect(host.textContent).toContain('仅据摘要')
    await click('打开论文原文')
    expect(open).toHaveBeenCalledExactlyOnceWith(anchor.address)
    await click('领域地图')
    expect(host.textContent).toContain('未定位：missing')
    expect(host.querySelectorAll('[data-slot="citation"][data-state-verification]')).toHaveLength(1)
    await click('引用文献1')
    expect(host.textContent).toContain('Time scales')
    expect(host.textContent).toContain('仅据摘要')
    expect(host.textContent).not.toContain('全文精读')
  })

  it('batches long reference lists and keeps the reading depth distinct from actual source location', async () => {
    const papers = Array.from({ length: 44 }, (_, i) => ({ paperId: `p${i}`, role: 'supporting' as const,
      readDepth: 'fulltext' as const, takeaway: `记录-${i}` }))
    await render(detail('survey', { version: 1, source: 'version', document: { ...survey, papers },
      files: [file('report.md', `文献 [[cite:${anchor.id}]]`, 'markdown', 1)], anchors: [anchor] }))
    expect(host.querySelector('[data-slot="citation"][data-state-verification]')?.getAttribute('data-state-verification')).toBe('located')
    await click('引用文献44')
    expect(host.querySelectorAll('[data-slot="paper-dossier-item"]')).toHaveLength(40)
    await click('显示更多（40/44）')
    expect(host.querySelectorAll('[data-slot="paper-dossier-item"]')).toHaveLength(44)
    expect(host.textContent).toContain('记录-43')
  })

  it('prioritizes taxonomy or questions by survey mode, and displays validation only when supplied', async () => {
    const doc = { ...survey, brief: { ...survey.brief, researchQuestions: [{ id: 'RQ1', question: '边界在哪里？' }] },
      cognition: { ...survey.cognition, taxonomy: { ...survey.cognition.taxonomy, axes: [{ name: '时间', values: ['长', '短'] }] },
        insights: { ...survey.cognition.insights, opportunities: [{ id: 'G', kind: 'validated_gap', title: '对比缺口',
          statement: '同源数据', origin: 'empty_cell', whyItMatters: '有相同基线', ownership: 'ai_suggested',
          validation: { altPhrasingsSearched: ['时基'], recentVenuesChecked: false, arxivChecked: true,
            evidenceOfAbsence: '未发现对应对照', confidence: 'low' } }] } } } as const
    const initial = detail('survey', { document: doc, files: [file('report.md', '综述', 'markdown', 1)], version: 1, source: 'version' })
    await render(initial)
    await click('领域地图')
    expect(host.querySelector('[data-slot="item-title"]')?.textContent).toBe('分类轴 · 时间')
    await render({ ...initial, document: { ...doc, brief: { ...doc.brief, mode: 'fishing' } } })
    expect(host.querySelector('[data-slot="item-title"]')?.textContent).toBe('边界在哪里？')
    expect(host.textContent).toContain('RQ1')
    expect(host.textContent).not.toContain('RQ1 · RQ1')
    expect(host.textContent).toContain('未发现对应对照')
    expect(host.textContent).not.toMatch(/已确认|派生构想/)
  })

  it('renders 2-tab discipline-agnostic dataset overview and files without leaking ML splits, schema, or raw CSV bodies', async () => {
    const fileText = 'a,b\r\n"two\nlines",0\r\n' + Array.from({ length: 35 }, (_, i) => `row-${i},${i}`).join('\r\n')
    await render(detail('dataset', { document: dataset, files: [file('sample.csv', fileText, 'csv')] }))
    expect(tabs()).toEqual(['概览', '文件'])
    expect(button('概览').getAttribute('aria-selected')).toBe('true')
    expect(host.textContent).toContain('https://example.org/dataset')
    expect(host.textContent).toContain('3 GB')
    expect(host.textContent).toContain('sha aaaa…aaaa')
    expect(host.querySelector('a')).toBeNull()
    expect(host.textContent).not.toMatch(/跨集合重叠数|随机种子|泄漏|缺失率|row-34|two\nlines/)
    await click('文件')
    expect(host.textContent).toContain('暂未索引到文件目录。')
    expect(host.textContent).not.toContain('row-34')
    await render(detail('dataset', { document: { ...dataset, splitManifest: { strategy: 'grouped', groupKey: '时段', seed: 0,
      splits: [{ name: 'test', count: 2, ratio: 0.25 }], crossSplitOverlapCount: 0, preparedByScriptPath: 'prepare.py' } } }))
    expect(tabs()).toEqual(['概览', '文件'])
    expect(host.textContent).not.toMatch(/跨集合重叠数|随机种子|零泄漏/)
  })

  it('limits wide samples and reports malformed delimited data as raw text', async () => {
    const wide = file('data.tsv', Array.from({ length: 30 }, (_, i) => `col${i}`).join('\t'), 'tsv')
    const sample = sheetSample(wide)
    expect(sample?.range).toContain('前 24 列')
    expect(sample?.text).not.toContain('col24')
    await render(detail('dataset', { files: [file('broken.csv', 'a,"x', 'csv')] }))
    expect(host.querySelector('table')).toBeNull()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('原始文本')
    expect(host.querySelector('code')?.textContent).toBe('a,"x')
  })

  it('renders 2-tab refine mode for a single iterating idea and surfaces unsigned selection honestly', async () => {
    await render(detail('idea', { document: idea, summary: { score: 100, winner: '伪胜出' } }))
    expect(tabs()).toEqual(['构想', '评估与质疑R2'])
    expect(button('构想').getAttribute('aria-selected')).toBe('true')
    expect(host.textContent).toContain('若校准则漂移减小')
    expect(host.textContent).not.toMatch(/伪胜出|FINER|证伪红线/)
    const start = button('构想')
    await act(async () => { start.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
    expect(document.activeElement).toBe(button('评估与质疑R2'))
    expect(host.textContent).toContain('R2 · C1')
    expect(host.textContent).toContain('参照不稳定')
    expect(host.textContent).not.toContain('v2')
    await render(detail('idea', { document: { ...idea, selected: [{ candidateId: 'C1', title: '时钟', contributionType: 'novel_method',
      twoSentenceStory: { problemAndConsequence: '偏差', methodAndWhyItWorks: '测量' },
      l1ResearcherSignoff: { whoHurts: '观察者', whoseDecisionChanges: '操作者', stillCareIn3Years: false, confirmedByUser: false },
      hypothesisContract: { subkind: 'empirical', mainHypothesis: { statement: '误差下降', mechanism: '对齐',
        scopeConditions: '常温', predictedOutcome: '漂移小' }, rivals: [], killCriterion: '误差不降', minimumDiscriminatingTest: '盲测' },
      outcomeState: 'ready_to_test' }] }, draftRevision: 8 }))
    expect(tabs()).toEqual(['构想', '评估与质疑R2'])
    expect(button('构想').getAttribute('aria-selected')).toBe('true')
    expect(host.textContent).not.toMatch(/已定稿|已选/)
    expect(host.textContent).toContain('待研究者确认')
    expect(host.textContent).toContain('误差不降')
    expect(host.textContent).toContain('L1 待研究者签字')
    expect(host.textContent).not.toContain('R2 · C1')
  })

  it('displays documented FINER scores, reasons, and prior-work retrieval status inside review tab', async () => {
    const check = { score: 2, reason: '缺少数据' } as const
    const doc = { ...idea, scorecards: [{ id: 'S1', candidateId: 'C1', round: 1, reviewerAgentId: 'reviewer',
      l0QuestionGate: { canWriteIfThen: true, falsifiableByData: true, verdict: 'pass', note: '有明确判据' },
      finer: { feasible: check, interesting: check, novel: { score: 5, reason: '新问题' }, ethical: check, relevant: check,
        average: 2.6, minScore: 2, isWildcard: true },
      l2Novelty: { kind: 'problem_reframing', closestPriorWorks: [], retrievalVerified: false },
      l1ImportancePrompts: { whoHurtsHint: '谁受影响', decisionChangedHint: '如何调整' },
      feasibility: { lifecycleMonths: '6', computeRisk: 'green', dataRisk: 'red', engineeringRisk: 'green', timelineRisk: 'yellow' },
      recommendation: 'revise' }] } as const
    await render(detail('idea', { document: doc }))
    await click('评估与质疑R2')
    expect(host.textContent).toContain('未核对')
    const expandBtn = [...host.querySelectorAll('button')].find(el => el.textContent?.includes('展开 FINER 五维详情')) as HTMLButtonElement
    await act(async () => { expandBtn.click() })
    expect(host.textContent).toContain('新问题')
    expect(host.textContent).toContain('先例检索：未核对')
    expect(host.textContent).not.toMatch(/胜出构想|研究者已签字/)
  })

  it('chooses explicit, manual and preferred stages in that order, keeping only valid IDs', () => {
    const ids = ['protocol', 'runs', 'results']
    expect(chooseStage(ids, 'runs', 'protocol', 'results')).toBe('runs')
    expect(chooseStage(ids, 'unknown', 'protocol', 'results')).toBe('protocol')
    expect(chooseStage(ids, undefined, 'missing', 'results')).toBe('results')
    expect(chooseStage([], 'results')).toBeUndefined()
  })

  it('reads only the explicitly requested deferred file, verifies its identity, and aborts when switching versions', async () => {
    const contents = { ...file('late.tex', '第二节', 'tex'), fileId: 'late-id', sha256: hash }
    const data = detail('manuscript', { snapshotKey: 'snapshot', fileIndex: [{ fileId: 'late-id', state: 'available',
      name: contents.name, size: contents.size, format: contents.format }] })
    let token: AbortSignal | undefined
    const load = vi.fn().mockResolvedValueOnce({ ...contents, fileId: 'wrong' }).mockResolvedValueOnce(contents)
      .mockImplementationOnce((_id, signal) => { token = signal; return new Promise(() => {}) })
    const show = (data: ObjectDetail) => act(async () => {
      root.render(createElement(ObjectDetailViews, { detail: data, onOpenAddress: open, onLoadFile: load }))
    })
    await show(data)
    expect(load).not.toHaveBeenCalled()
    await click('载入文件 late.tex')
    expect(host.textContent).toContain('文件与所选版本不匹配')
    expect(host.textContent).not.toContain('第二节')
    await click('载入文件 late.tex')
    expect(host.textContent).toContain('第二节')
    await show({ ...data, snapshotKey: 'snapshot-2' })
    await click('载入文件 late.tex')
    expect(token?.aborted).toBe(false)
    await show({ ...data, source: 'version', version: 1, snapshotKey: 'snapshot-3' })
    expect(token?.aborted).toBe(true)
    expect(host.textContent).not.toContain('第二节')
  })

  it('keeps cut indexes out of registered files, renders raw read-only tree, and flags source mismatch issues', async () => {
    const doc = { ...dataset, datasheet: { ...dataset.datasheet, rowUnit: '样品', hasHeader: true },
      storage: { mode: 'bundled_assets', bundledPaths: ['assets/sample.csv'], manifestSha256: hash },
      splitManifest: { strategy: 'grouped', preparedByScriptPath: 'prepare.py', crossSplitOverlapCount: 0,
        splits: [{ name: 'train', count: 2, ratio: 0.5 }, { name: 'test', count: 2, ratio: 0.5 }],
        scan: { indexPath: 'draft/index.csv', indexSha256: hash, scannedAt: '2026-12-12T00:00:00.000Z',
          rowCount: 4, overlapCount: 0 } } } as const
    const data = detail('dataset', { document: doc, files: [file('index.csv', 'split,hidden', 'csv'),
      file('assets/sample.csv', 'duration\n1', 'csv')] })
    await render(data)
    expect(tabs()).toEqual(['概览', '文件1'])
    expect(host.textContent).not.toContain('split,hidden')
    expect(host.textContent).not.toContain('未发现重叠')
    expect(host.textContent).toContain('CSV')
    await click('文件1')
    expect(host.querySelector('[role="tree"][data-slot="file-tree"]')).not.toBeNull()
    expect(host.textContent).toContain('sample.csv')
    expect(host.textContent).toContain('原材料文件（只读，不展开正文）')
    expect(host.textContent).not.toContain('duration\n1')
    const projectedWarn = projectReading({ ...data, issues: [{ code: 'PREVIEW_MISMATCH', scope: 'file', message: '变更' }] })
    expect(projectedWarn.stages.find(s => s.id === 'overview')?.indicator).toBe('warn')
  })

  it('shows only the declared question links, actual bibliographic titles and occurrence positions', async () => {
    const doc = { ...survey, brief: { ...survey.brief, mode: 'fishing', researchQuestions: [
      { id: 'A', question: '支持？' }, { id: 'B', question: '反方？' }] },
      papers: [{ paperId: 'paper-a', role: 'representative', readDepth: 'fulltext', takeaway: '短答' },
        { paperId: 'paper-b', role: 'seminal', readDepth: 'abstract_only', takeaway: '仅题录' }],
      questionEvidence: [{ questionId: 'A', conditions: ['低温'], support: [{ paperId: anchor.paperId, parseId: anchor.parseId,
        anchorId: anchor.id }], oppose: [], contradictionIds: [], opportunityIds: [] }] } as const
    const text = `本行 [[cite:${anchorId}]]`
    const data = detail('survey', { document: doc, version: 1, source: 'version', anchors: [anchor],
      files: [file('report.md', text, 'markdown', 1)], paperRefs: [
        { paperId: 'paper-a', title: '现实来源', occurrences: [{ line: 1, anchorId, start: 3, end: text.length }] },
        { paperId: 'paper-b', title: '另一篇题录', occurrences: [] }] })
    await render(data)
    expect(button('问题与回答').getAttribute('aria-selected')).toBe('true')
    expect(host.textContent).toContain('适用条件：低温')
    expect(host.textContent).toContain('支持 · 现实来源')
    expect(host.textContent).toContain('尚未关联原文')
    await render({ ...data, anchors: [{ ...anchor, parseId: 'different' }] })
    expect(host.textContent).toContain('来源或解析版本无法核对')
    expect(host.querySelector('[data-slot="citation"][data-state-verification]')).toBeNull()
    await render(data)
    await click('引用文献2')
    expect(host.textContent!.indexOf('另一篇题录')).toBeLessThan(host.textContent!.indexOf('现实来源'))
    const citedRow = [...host.querySelectorAll<HTMLButtonElement>('[data-slot="paper-dossier-item"] > button')].find(el => el.textContent?.includes('现实来源'))!
    await act(async () => citedRow.click())
    expect(host.textContent).toContain('第 1 行 · 偏移 3')
  })

  it('allows an exact read-only source selection only with file ID, digest and the active session callback', async () => {
    const text = '段一\r\n校准光源\r\n段三'
    const source = { ...file('main.tex', text, 'tex'), fileId: 'f', sha256: hash }
    const data = detail('manuscript', { files: [source], snapshotKey: 'snapshot', fileIndex: [{ ...source, state: 'inline' }] })
    const start = text.indexOf('校准'), end = start + 2
    const quote = { start, end, quote: '校准' }
    expect(checkedSelection(data, source, quote)).toMatchObject({ ...quote, snapshotKey: 'snapshot', fileId: 'f', draftRevision: 7 })
    expect(checkedSelection(data, source, { ...quote, quote: '伪造' })).toBeUndefined()
    expect(checkedSelection(data, source, { start: 0, end, quote: text.slice(0, end) })).toBeUndefined()
    expect(checkedSelection(data, { ...source, sha256: 'changed' }, quote)).toBeUndefined()
    expect(checkedSelection(data, { ...source, format: 'pdf' }, quote)).toBeUndefined()
    const pick = vi.fn()
    await act(async () => root.render(createElement(ObjectDetailViews, { detail: data, onOpenAddress: open, onSelectManuscript: pick })))
    const node = host.querySelector('code')!.firstChild!
    const selection = document.getSelection()!
    const range = document.createRange()
    range.setStart(node, start); range.setEnd(node, end)
    selection.removeAllRanges(); selection.addRange(range)
    await act(async () => { host.querySelector('pre')!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })) })
    expect(pick).not.toHaveBeenCalled()
    await click('带选段提问')
    expect(pick).toHaveBeenCalledExactlyOnceWith(checkedSelection(data, source, quote))
    expect(host.textContent).not.toContain('带选段提问')
    expect(host.querySelector('textarea,[contenteditable]')).toBeNull()
    selection.removeAllRanges()
  })

  it('expands a repeated citation under the actual occurrence and restores that location, not an arbitrary twin', async () => {
    const text = `甲 [[cite:${anchorId}]]\n\n乙 [[cite:${anchorId}]]`
    const detailValue = detail('survey', { document: survey, source: 'version', version: 1,
      files: [file('report.md', text, 'markdown', 1)], anchors: [anchor] })
    const changes = vi.fn()
    await act(async () => root.render(createElement(ObjectDetailViews, { detail: detailValue, onOpenAddress: open, onReadingChange: changes })))
    const citations = host.querySelectorAll<HTMLButtonElement>('[data-slot="citation"][data-state-verification]')
    expect(citations).toHaveLength(2)
    await act(async () => citations[1]!.click())
    const evidence = () => host.querySelector<HTMLElement>('[data-slot="markdown-citation-detail"]')
    expect(evidence()?.dataset.occurrence).toBe('1')
    const reading = changes.mock.calls.at(-1)![0]
    await act(async () => root.render(null))
    await act(async () => root.render(createElement(ObjectDetailViews, { detail: detailValue, onOpenAddress: open, reading })))
    expect(evidence()?.dataset.occurrence).toBe('1')
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="citation"][data-state-verification]')!.click())
    expect(evidence()?.dataset.occurrence).toBe('0')
    expect(open).not.toHaveBeenCalled()
  })

  it('passes a plain Markdown selection using source offsets, never a visual editor or a guessed quote', async () => {
    const text = '# 标题\n\n正文短句。'
    const source = { ...file('main.md', text), fileId: 'source', sha256: hash }
    const data = detail('manuscript', { files: [source], snapshotKey: 'snapshot', fileIndex: [{ ...source, state: 'inline' }] })
    const pick = vi.fn()
    await act(async () => root.render(createElement(ObjectDetailViews, { detail: data, onOpenAddress: open, onSelectManuscript: pick })))
    const node = host.querySelector('[data-slot="markdown-view-body"] p [data-md-source-start]')!.firstChild!
    const selection = document.getSelection()!
    const range = document.createRange()
    range.setStart(node, 0); range.setEnd(node, 2)
    selection.removeAllRanges(); selection.addRange(range)
    await act(async () => { node.dispatchEvent(new Event('pointerup', { bubbles: true })) })
    await click('带选段提问')
    expect(pick).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ start: text.indexOf('正文'), quote: '正文', fileId: 'source' }))
    expect(host.querySelector('[contenteditable],textarea')).toBeNull()
    selection.removeAllRanges()
  })

  it('prioritizes unresolved manuscript issues and flags stale reviews and repeated source ranges', async () => {
    const source = { ...file('main.tex', 'abc abc', 'tex'), sha256: hash }
    const doc = { ...manuscript, stage: 'auditing', auditOutdated: true,
      evidenceMap: [{ entryId: 'M1', section: '方法', claimSentence: '待核对', witnesses: [], status: 'missing' }],
      meaningRiskDiffs: [{ diffId: 'D1', section: 'main', before: 'abc', after: 'xyz', reason: '避免歧义', riskNote: '含义',
        decision: 'pending', sourceStart: 0, sourceEnd: 3, sourceSha256: hash }] } as const
    await render(detail('manuscript', { files: [source], document: doc }))
    expect(host.textContent).toContain('审计已过期')
    expect(host.textContent).toContain('需重新检查后才可导出投稿包')
    await click('去修改')
    expect(host.textContent).toContain('abc')
    expect(host.textContent).toContain('xyz')
    expect(host.textContent).not.toMatch(/批准|拒绝|可以投稿/)
  })

  it('never uses shell summary numbers to fabricate an experiment phase', async () => {
    await render(detail('experiment', { summary: { headline: '仅有一行', isProtocolLocked: true, completedRuns: 3 } }))
    expect(host.textContent).toContain('对象摘要')
    expect(host.textContent).toContain('仅有一行')
    expect(host.textContent).not.toMatch(/已锁板|已完成|主张/)
    expect(tabs()).toEqual([])
    await render(detail('experiment', { document: experiment }))
    expect(tabs()).toEqual(['结果与证据', '方案', '运行与监控'])
    expect(button('方案').getAttribute('aria-selected')).toBe('true')
    expect(host.textContent).toContain('未锁板')
    expect(host.textContent).not.toMatch(/已核验|通过/)
  })

  it('shows the active table title once above the data, with its evidence first and other table headings intact', async () => {
    const table = { tableId: 'T1', title: '校准统计', kind: 'summary_table', filePath: 'draft/results/t.csv',
      format: 'csv', rowCount: 1, columns: [], sourceRunIds: ['R1'], l1InputHash: hash, sha256: hash, generatedByScriptPath: 'analyse.py' } as const
    const other = { ...table, tableId: 'T2', title: '独立复核', filePath: 'draft/results/unloaded.csv' }
    await render(detail('experiment', { document: { ...experiment, resultTables: [other, table] },
      files: [{ ...file('results/t.csv', 'metric,value\ndrift,2', 'csv'), sha256: hash }] }))
    expect(host.textContent?.match(/校准统计/g)).toHaveLength(1)
    expect(host.textContent).toContain('T2 · 独立复核')
    expect(host.textContent).toContain('T1 · 校准统计')
    expect(host.textContent).toContain('analyse.py')
    expect(host.textContent).toContain('R1')
    expect(host.textContent).toContain('已核对同版内容')
    expect(host.textContent).toContain('仅有表索引，未能核对同版内容')
  })

  it('separates protocol, ledger and claims, revealing missing or stale evidence even when a claim says verified', async () => {
    const doc = { ...experiment, runs: [{ runId: 'R1', label: '外部测量', source: 'external_import', role: 'main',
      status: 'completed', executedAt: '2026', parameters: { x: false }, seed: 0, environment: { summary: '室内' },
      rawArtifacts: [], headlineMetrics: { loss: 0 } }], resultTables: [{ tableId: 'T1', title: '主结果表', kind: 'summary_table',
      filePath: 'draft/results/t.csv', format: 'csv', rowCount: 1, columns: [], sourceRunIds: ['R1'], l1InputHash: hash, sha256: hash }],
      evidenceChain: { ...experiment.evidenceChain, claims: [{ claimId: 'CL1', title: '实验结论', chainStatus: 'verified',
        l1Sources: { runIds: ['R1', 'R2'], l1CombinedHash: hash }, l2Derived: { generationMode: 'script_generated',
          derivedValues: [], computedAgainstL1Hash: 'b'.repeat(64) }, l3Statement: { text: '小于阈值', computedMaxLevel: 1,
          claimedLevel: 2, verbAudit: { status: 'overclaim', flaggedPhrases: ['必然'] }, basisMetrics: {
            settingsCount: 1, replicatesCount: 1, hasFairlyTunedBaseline: false, hasStatisticalCI: false, hasControlledAblation: false,
            hasMechanisticEvidence: false, hasBoundsAnalysis: false, hasPreregisteredReplication: false } } }] } } as const
    await render(detail('experiment', { document: doc, files: [file('plan.md', '方案说明'), { ...file('results/t.csv', 'x,y\n1,2', 'csv'), sha256: hash }] }))
    expect(tabs()).toEqual(['结果与证据', '方案', '运行与监控1'])
    expect(button('结果与证据').getAttribute('aria-selected')).toBe('true')
    expect(host.textContent).toContain('主结果表')
    await click('方案')
    expect(host.textContent).toContain('判断标准')
    expect(host.textContent).toContain('实验变量')
    expect(host.textContent).toContain('方案说明')
    expect(host.querySelector('table')).toBeNull()
    await click('运行与监控1')
    expect(host.textContent).toContain('外部测量')
    expect(host.textContent).not.toContain('室内')
    await act(async () => host.querySelector<HTMLButtonElement>('[data-reading-key]')!.click())
    expect(host.textContent).toContain('loss：0')
    expect(host.querySelector('table')).toBeNull()
    await click('结果与证据')
    const evidence = host.querySelectorAll<HTMLButtonElement>('[data-reading-key]')
    await act(async () => evidence[0]!.click())
    expect(host.textContent).toContain('缺少运行记录：R2')
    expect(host.textContent).toContain('缺少 L2 加工事实')
    expect(host.textContent).toContain('加工输入与原始指纹不符')
    expect(host.textContent).toContain('L3 陈述小于阈值')
    expect(host.textContent).toContain('越级声称')
    expect(host.textContent).not.toMatch(/已核验|重跑脚本|同步裁决/)
    expect(host.textContent).not.toContain('查看运行 R2')
    await click('查看运行 R1')
    expect(host.textContent).toContain('室内')
    expect(document.activeElement?.textContent).toContain('外部测量')
    await click('返回证据')
    expect(document.activeElement).toBe(button('查看运行 R1'))
    expect(host.textContent).toContain('L3 陈述小于阈值')

    // A raw file by itself is not evidence of a successfully completed run.
    const claim = doc.evidenceChain.claims[0]
    const chain = { ...doc.evidenceChain, claims: [{ ...claim, l1Sources: { runIds: ['R1'], l1CombinedHash: hash },
      l2Derived: { generationMode: 'script_generated', scriptPath: 'generate.py', scriptSha256: hash,
        derivedValues: [{ label: 'offset', value: '0' }], computedAgainstL1Hash: hash },
      l3Statement: { ...claim.l3Statement, claimedLevel: 1, verbAudit: { status: 'pass' } } }] } as const
    for (const status of ['failed', 'planned', 'running', 'invalidated', 'completed'] as const) {
      const run = { ...doc.runs[0], status, rawArtifacts: [{ label: '原始记录', pathOrDatasetId: 'raw.log', sha256: hash }] }
      await render(detail('experiment', { document: { ...doc, evidenceChain: chain, runs: [run] } }))
      if (status === 'completed') expect(host.textContent).toContain('已核验')
      else {
        expect(host.textContent).toContain('运行未完成或无效：R1')
        expect(host.textContent).not.toContain('已核验')
      }
    }
  })

  it('never treats a planned, failed or unreviewed run as a finding', async () => {
    const runs = (['planned', 'running', 'failed', 'invalidated'] as const).map((status, index) => ({
      runId: `run-${index}`, label: `计划 ${index}`, source: 'external_import' as const, role: 'sanity_check' as const,
      status, executedAt: '', parameters: {}, environment: { summary: '未测量' }, rawArtifacts: [], headlineMetrics: {},
    }))
    await render(detail('experiment', { document: { ...experiment, runs } }))
    expect(tabs()).toEqual(['结果与证据', '方案', '运行与监控4'])
    expect(button('运行与监控4').getAttribute('aria-selected')).toBe('true')
    expect(host.querySelectorAll('[data-reading-key]')).toHaveLength(4)
    expect(host.textContent).not.toContain('未测量')
  })

  it('renders Batch2FigurePanel for primary and read-only figures without borrowing a current image for history', async () => {
    const studio = createElement('div', null, '实时工作室')
    const current = detail('figure', { document: figure, files: [file('figure.svg', '<svg/>', 'svg')] })
    await render(current, studio)
    expect(tabs()).toEqual(['图面与预检', '子板与溯源1'])
    expect(host.textContent).toContain('推移与时间有关')
    await click('展开图注草稿')
    expect(host.textContent).toContain('时钟偏移')
    await click('子板与溯源1')
    expect(host.textContent).toContain('实验结果表')
    await render({ ...current, source: 'version', version: 1, files: [] }, studio)
    expect(tabs()).toEqual(['图面与预检', '子板与溯源1'])
    expect(host.textContent).toContain('推移与时间有关')
    expect(host.textContent).toContain('只读快照')
    expect(host.querySelector('img, [data-slot="document-preview"]')).toBeNull()
    expect(host.textContent).not.toContain('实时工作室')
    expect([...host.querySelectorAll('button')].some(b => b.textContent?.trim() === 'Tavotto 精修')).toBe(false)
    await render({ ...current, role: 'shared', files: [] }, studio)
    expect(host.textContent).toContain('只读快照')
    expect(host.textContent).not.toContain('实时工作室')
    expect([...host.querySelectorAll('button')].some(b => b.textContent?.trim() === 'Tavotto 精修')).toBe(false)
  })

  it('unmounts the synchronized image preview, releases its Blob and refuses other files in the reader', async () => {
    const make = vi.fn(() => 'blob:preview'), release = vi.fn()
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = make
      static override revokeObjectURL = release
    })
    const image = file('figure.svg', '<svg xmlns="http://www.w3.org/2000/svg"><text>ABC</text></svg>', 'svg', 1)
    const reader = snapshotReader(image)
    const ac = new AbortController()
    await expect(reader.readBytes('werden:file/other', ac.signal)).rejects.toThrow('文件不属于所选预览')
    expect((await reader.readText(image.address, 1, ac.signal)).text).toEqual(image.text)
    ac.abort()
    await expect(reader.stat(image.address, ac.signal)).rejects.toMatchObject({ name: 'AbortError' })
    await render(detail('figure', { source: 'version', version: 1, files: [image] }))
    expect(host.querySelector('img')?.getAttribute('src')).toBe('blob:preview')
    expect(host.querySelector('svg text')).toBeNull()
    await act(async () => { await ctx.fiber.dispose() })
    expect(host.childNodes).toHaveLength(0)
    expect(release).toHaveBeenCalledExactlyOnceWith('blob:preview')
  })

  it('does not invent a venue or readiness and treats TeX as source, not Markdown', async () => {
    const data = detail('manuscript', { document: manuscript })
    await render(data)
    expect(tabs()).toEqual([])
    expect(host.textContent).toContain('当前尚无正文源码文件')
    await openMenuItem('规划', '图表清单')
    expect(host.textContent).toContain('Figure 2')
    expect(host.textContent).toContain('数据已更新')
    expect(host.textContent).not.toMatch(/可以投稿|主投/)
    await render({ ...data, draftRevision: 8, files: [file('main.tex', '\\section{误差}', 'tex')], document: { ...manuscript,
      evidenceMap: [{ entryId: 'E1', section: '结果', claimSentence: '漂移减小', witnesses: [], status: 'missing' }],
      rebuttalRounds: [{ roundId: 'RV1', venueName: '期刊甲', reviewers: [], decision: 'minor_revision' }] } })
    expect(host.querySelector('[data-slot="block-tex-visual"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="markdown-view"]')).toBeNull()
    await click('看源码')
    expect(host.querySelector('[data-slot="code-block"]')?.textContent).toContain('\\section{误差}')
    expect(host.querySelector('[data-slot="markdown-view"]')).toBeNull()
    await openMenuItem('检查', '审稿回复')
    expect(host.textContent).toContain('小修')
    expect(host.textContent).not.toContain('可以投稿')
  })

  it('blocks submission without an independent audit and does not hide pending edits on dispatch', async () => {
    const doc = { ...manuscript, stage: 'auditing', meaningRiskDiffs: [{ diffId: 'd1', section: 'main', before: 'old', after: 'new', reason: '', riskNote: '', decision: 'pending' }] } as const
    const pending = Promise.withResolvers<void>()
    await act(async () => root.render(createElement(ObjectDetailViews, { detail: detail('manuscript', { document: doc }), onOpenAddress: open, onAskFragment: () => pending.promise })))
    await openMenuItem('检查', '投稿前检查')
    expect(host.textContent).toContain('尚无独立审计')
    expect(host.textContent).not.toContain('可以投稿')
    await click('去修改')
    await click('接受')
    expect(host.textContent).toContain('应用中...')
    await act(async () => pending.resolve())
    expect(host.textContent).toContain('待处理 1 条')
    expect(host.textContent).not.toContain('已处理完毕')
  })

  it('locks version controls, discards per file and retries the saved revision after compile fails', async () => {
    const source = '\\begin{document}\nOriginal\n\n\\input{sec/intro}\n\\input{tables/auto}\n\\input{figures/auto}\n\\input{generated}\n\\end{document}'
    const draft = detail('manuscript', {
      document: { ...manuscript, managedAssetsManifest: [
        { kind: 'table', objectId: 'auto', targetRelPath: 'draft/generated.tex', syncedAt: 'now' },
      ] },
      capabilities: { freeze: true, rollback: false },
      files: [file('main.tex', source, 'tex'), file('sec/intro.tex', 'Intro', 'tex'), file('tables/auto.tex', 'Table', 'tex'),
        file('figures/auto.tex', 'Figure', 'tex'), file('generated.tex', 'Managed', 'tex')],
    })
    const pending = Promise.withResolvers<Response>()
    const saved = { ...draft, draftRevision: 8, files: [file('main.tex', source.replace('Original', 'Saved'), 'tex'), ...draft.files.slice(1)] }
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(draft))
      .mockResolvedValueOnce(Response.json({ objectId: 'o1', draftRevision: 8 }))
      .mockReturnValueOnce(pending.promise).mockResolvedValueOnce(Response.json(saved))
      .mockResolvedValueOnce(Response.json({ code: 'MANUSCRIPT_UNAVAILABLE' }, { status: 503 }))
    vi.stubGlobal('fetch', fetcher)
    const tab = { id: 'paper', title: draft.title, kind: draft.kind, address: draft.address, previewTopicId: 't1' }
    await act(async () => root.render(createElement(ObjectDetailController, {
      tab, topicId: 't1', onVersion: vi.fn(), onReady: vi.fn(), onOpenAnchor: async () => undefined,
    })))
    const edit = async (before: string, next: string) => {
      const field = [...host.querySelectorAll<HTMLElement>('[data-slot="tex-caret"]')].find(el => el.textContent === before)
      expect(field, before).toBeDefined()
      await act(async () => {
        field!.textContent = next
        field!.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    const toggle = () => act(async () => host.querySelector<HTMLButtonElement>('[aria-label="版本与操作"]')!.click())
    const checkLock = async () => {
      await toggle()
      const freeze = [...document.querySelectorAll('button')].find(el => el.textContent === '冻结当前稿')
      expect(freeze?.disabled).toBe(true)
      expect(freeze?.title).toBe('请先保存未保存的 TeX 修改')
      expect(document.querySelector<HTMLButtonElement>('[aria-label="对象版本"]')?.disabled).toBe(true)
      await toggle()
    }
    for (const name of ['Table', 'Figure', 'Managed']) await edit(name, 'Ignored')
    expect(button('保存 TeX').disabled).toBe(true)
    expect(host.textContent).not.toContain('Ignored')
    await edit('Intro', 'Changed')
    await edit('Changed', 'Intro')
    expect(button('保存 TeX').disabled).toBe(true)
    await edit('Original', 'Saved')
    await edit('Intro', 'Temporary')
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="放弃修改 sec/intro.tex"]')!.click())
    expect(host.textContent).toContain('Intro')
    expect(host.textContent).toContain('main.tex · 未保存')
    await checkLock()
    await openMenuItem('正文', '重新编译 PDF')
    expect(JSON.parse(fetcher.mock.calls[1]![1].body)).toEqual({ topicId: 't1', expectedRevision: 7, edits: { 'main.tex': source.replace('Original', 'Saved') } })
    expect(host.textContent).not.toContain('main.tex · 未保存')
    expect(host.textContent).toContain('Saved')
    await checkLock()
    await act(async () => pending.resolve(Response.json({ code: 'MANUSCRIPT_UNAVAILABLE' }, { status: 503 })))
    expect(host.textContent).toContain('MANUSCRIPT_UNAVAILABLE')
    expect(host.textContent).toContain('Saved')
    expect(button('保存 TeX').disabled).toBe(true)
    await openMenuItem('正文', '重新编译 PDF')
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/save-tex'))).toHaveLength(1)
    expect(fetcher.mock.calls[4]![0]).toMatch(/\/compile$/)
    expect(JSON.parse(fetcher.mock.calls[4]![1].body)).toMatchObject({ expectedRevision: 8 })
  })

  it('compiles the returned save revision, never an older draft on save failure', async () => {
    const draft = detail('manuscript', { document: manuscript })
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ objectId: 'o1', draftRevision: 8 }))
      .mockResolvedValueOnce(Response.json({ ok: true })).mockResolvedValueOnce(Response.json({ code: 'VERSION_CONFLICT' }, { status: 409 }))
    vi.stubGlobal('fetch', fetcher)
    const compile = () => compileManuscriptPdf(draft, { mode: 'blind', edits: { 'sec/1_intro.tex': 'Changed' } }, new AbortController().signal)
    await compile()
    expect(fetcher.mock.calls[0]![0]).toMatch(/save-tex$/)
    expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toMatchObject({ expectedRevision: 7, edits: { 'sec/1_intro.tex': 'Changed' } })
    expect(JSON.parse(fetcher.mock.calls[1]![1].body)).toMatchObject({ mode: 'blind', expectedRevision: 8 })
    await expect(compile()).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('uses recorded audit and preflight results only, without inferring readiness or hiding warnings', async () => {
    const audit = { auditedAt: '2026', auditorAgentId: 'editor', venueFitVerdict: 'borderline', venueFitNote: '范围有差距',
      paperCheck7: { numbers: 'pass', terminology: 'warning', codeVsPaper: 'pass', formulasVsCode: 'fail',
        citations: 'warning', evalIntegrityInherited: 'pass', submissionAndAnonymity: 'pass' },
      findings: [{ id: 'F1', source: 'paper_check_7', severity: 'CRITICAL', location: '第 2 页', quotedText: '等式',
        issue: '公式缺项', suggestedFix: '补足假设', resolved: false }] } as const
    await render(detail('manuscript', { document: { ...manuscript, preSubmissionAudit: audit } }))
    await openMenuItem('检查', '投稿前检查')
    expect(host.textContent).toContain('文中公式与计算脚本一致')
    expect(host.textContent).toContain('未通过')
    expect(host.textContent).toContain('公式缺项')
    expect(host.textContent).not.toContain('可以投稿')
    const check = { ranAt: '2025', actualWidthMm: 85, actualHeightMm: 40, sizeErrorMm: 5,
      minFontPt: 6, fontType42: false, cvdGrade: 'warning', status: 'fail' } as const
    await render(detail('figure', { document: { ...figure, qualityAudit: { preflight: check } }, version: 1, source: 'version' }))
    expect(host.textContent).toContain('未通过')
    expect(host.textContent).toContain('告警')
    expect(host.textContent).toContain('非矢量字体')
    expect(host.textContent).toContain('只读快照')
    expect([...host.querySelectorAll('button')].some(b => b.textContent?.trim() === 'Tavotto 精修')).toBe(false)
    expect(host.textContent).not.toMatch(/实时工作室|启动|重新绘图/)
  })

  it.each(['deck', 'patent'] as const)('keeps %s file-only, without pretending raw Office bytes are PDF or parsing claims', async kind => {
    const initial = detail(kind, { summary: { headline: '标题不可作为正文' }, files: [file('outline.md', '第一节')] })
    await render(initial)
    expect(host.textContent).toContain('第一节')
    expect(host.textContent).not.toMatch(/标题不可作为正文|权项数|总页数|导出/)
    expect(tabs()).toEqual([])
    await render({ ...initial, files: [{ ...file('outline.pptx', '', 'office'), base64: 'UEs=' }], degraded: true })
    expect(host.querySelector('button, [data-slot="document-preview"]')).toBeNull()
    const pdf = { ...file('assets/outline.pdf', '', 'pdf'), base64: 'JVBERi0=' }
    expect(projectReading({ ...initial, files: [pdf, { ...pdf, base64: 'AA==' }] }).stages).toEqual([])
    expect(projectReading({ ...initial, source: 'version', version: 1, files: [pdf] }).stages).toEqual([])
    expect(projectReading({ ...initial, files: [pdf] }).stages[0]?.files).toEqual([pdf])
    const bytes = await snapshotReader(pdf).readBytes(pdf.address, new AbortController().signal)
    expect(new TextDecoder().decode(bytes.data)).toBe('%PDF-')
  })

  it('requires a matching sha256 on experiment result files and surfaces idea verification criteria status', () => {
    const expDoc = {
      schemaVersion: 1,
      protocol: {
        kind: 'exploratory',
        objective: 'Check hash',
        variables: { independent: [], dependent: [], controlled: [] },
        baselines: [],
        successAndKillCriteria: { primaryMetric: 'err', expectedDirection: 'lower', killThreshold: 'none' },
        lock: { locked: false, postLockAmendments: [] },
      },
      runs: [],
      repoRefs: [],
      resultTables: [{
        tableId: 'T1', title: 'Table', kind: 'summary_table', filePath: 'draft/results/t.csv', format: 'csv',
        rowCount: 1, columns: [], sourceRunIds: [], l1InputHash: 'a'.repeat(64), sha256: 'b'.repeat(64),
      }],
      evidenceChain: {
        claims: [],
        finalVerdict: { status: 'pending', summary: '' },
        evalIntegrityAudit: {
          auditorAgentId: 'werden-audit-referee',
          overallStatus: 'pending',
          checks: {
            dataLeakage: { status: 'na', note: '' },
            metricSemantics: { status: 'na', note: '' },
            alignmentAndEdgeCases: { status: 'na', note: '' },
            formulaVsCode: { status: 'na', note: '' },
            conversionPenaltyChecks: [],
          },
        },
      },
    } as const
    const missingHash = file('results/t.csv', 'a,b\n1,2', 'csv')
    const matchedHash = { ...missingHash, sha256: 'b'.repeat(64) }
    const unverified = projectReading(detail('experiment', { document: expDoc, files: [missingHash] }))
    expect(unverified.stages.find(s => s.id === 'results')?.files).toEqual([])
    const verified = projectReading(detail('experiment', { document: expDoc, files: [matchedHash] }))
    expect(verified.stages.find(s => s.id === 'results')?.files).toEqual([matchedHash])
  })

  it('explains empty idea, experiment, and manuscript objects without generic unreadable-body text', () => {
    expect(projectReading(detail('experiment', { degraded: true })).empty).toContain('暂时无法预览')
    expect(projectReading(detail('experiment', { source: 'version', version: 1 })).empty).toContain('此版本')
    expect(projectReading(detail('idea')).empty).toBe('尚未生成候选构想')
    expect(projectReading(detail('experiment')).empty).toBe('实验文档尚未加载：运行、结果与证据状态均未核验，请刷新或返回来源')
    expect(projectReading(detail('manuscript')).empty).toBe('尚未生成稿件正文')
  })

  it('normalizes inline LaTeX in paper titles and suppresses mismatch alert for working survey card.md', async () => {
    const { formatScholarlyTitle } = await import('../src/client/object-detail-views/files.ts')
    expect(formatScholarlyTitle('H$_2$O: Heavy-Hitter Oracle for $\\alpha$-Attention')).toBe('H₂O: Heavy-Hitter Oracle for α-Attention')
    const projected = projectReading(detail('survey', {
      source: 'draft',
      surveyAuditState: 'unaudited_working',
      document: survey,
      files: [file('card.md', '# 工作稿笔记')],
    }))
    expect(projected.skippedFiles).toBe(false)
  })
})

it('places the deferred file note and picker after the main figure', async () => {
  const data = detail('figure', { snapshotKey: 'snap', issues: [
    { code: 'PREVIEW_DEFERRED', scope: 'file', message: '部分文件按需载入' },
    { code: 'PREVIEW_UNSUPPORTED', scope: 'file', message: '附件无法预览' },
  ], fileIndex: [{ fileId: 'raw', name: 'raw.csv', format: 'csv', size: 12, state: 'available' }] })
  await act(async () => root.render(createElement(ObjectDetailViews, {
    detail: data, onOpenAddress: open, renderFigure: () => createElement('div', null, '主图内容'),
    figureStages: ['preview'], onLoadFile: vi.fn(),
  })))
  expect(host.textContent).toMatch(/主图内容.*部分文件按需载入.*附件无法预览.*raw.csv/u)
  expect(host.querySelector('[role="alert"]')).toBeNull()
})
