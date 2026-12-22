// A closed, synthetic test corpus. No real research conclusions or external searches.
// Domain decisions, audit receipts, derived hashes and approval flags are NOT fixture inputs.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { experimentDocument, manuscriptDocument } from './research-chain-host-smoke.mjs'

export const digest = value => createHash('sha256').update(value).digest('hex')
export const runId = 'RUN-03'
export const tableId = 'TAB-03'
export const periodRows = [12, 16, 14, 18].map((period, index) => ({ id: `wave-${index + 1}`, period }))
function summarize(rows) {
  const mean = rows.reduce((total, row) => total + row.period, 0) / rows.length
  return `statistic,period_ms\nmean,${mean}\n`
}
function splitIndex(rows) {
  return rows.map(({ id }, index) => ({ id, split: index < rows.length / 2 ? 'train' : 'test' }))
}
export const split = JSON.stringify(splitIndex(periodRows))
export const resultCsv = summarize(periodRows)
export const mean = Number(resultCsv.split('\n')[1].split(',')[1])
export const diff = {
  diffId: 'meaning-1', section: 'main', before: '四组测试序列的平均周期为 15 毫秒。', after: '所有序列的平均周期均为 15 毫秒。',
  reason: '检查是否扩大适用范围', riskNote: '不能从四组合成样本推断所有序列。',
}
export const manuscriptText = `# 测试稿件 · 周期信号\n\n${diff.before}\n\n这里只演示合成样本，不作科学推断。\n`
export const caption = '合成序列的平均周期为 15 毫秒。'
export const question = '为什么需要保留证据版本？'
export const catalogQuery = 'Synthetic prior fixture'

export async function prepareExperiment(store, id) {
  const doc = experimentDocument()
  doc.protocol.kind = 'exploratory'
  doc.protocol.objective = '比较合成周期序列的平均值与目标值'
  doc.protocol.variables = { independent: ['序列编号'], dependent: ['周期（毫秒）'], controlled: ['生成规则'] }
  doc.protocol.successAndKillCriteria = { primaryMetric: 'period_ms', expectedDirection: 'within_tolerance', killThreshold: '均值偏离 15 毫秒超过 1 毫秒' }
  let draft = await store.writeStructuredDoc(id, 'experiment', doc, 0)
  const raw = JSON.stringify(periodRows)
  draft = await store.writeDraft(id, 'samples.json', raw, draft.draftRevision)
  draft = await store.writeDraft(id, 'aggregate.js', summarize.toString(), draft.draftRevision)
  draft = await store.writeDraft(id, 'results/period.csv', resultCsv, draft.draftRevision)
  return [
    ['werden_experiment_record_run', { objectId: id, expectedDraftRevision: draft.draftRevision, payload: { run: {
      runId, label: '四组合成序列', role: 'main', source: 'external_import', status: 'completed',
      executedAt: new Date().toISOString(), environment: { summary: '测试脚本内计算，非外部实验' },
      parameters: { samples: periodRows.length }, headlineMetrics: { period_ms: mean },
      rawArtifacts: [{ label: '测试输入', pathOrDatasetId: 'draft/samples.json', sha256: digest(raw) }],
    } } }],
    ['werden_experiment_register_result_table', { objectId: id, expectedDraftRevision: draft.draftRevision + 1, payload: { table: {
      tableId, title: '测试序列周期均值', kind: 'summary_table', format: 'csv', filePath: 'draft/results/period.csv',
      generatedByScriptPath: 'draft/aggregate.js', sourceRunIds: [runId], columns: [
        { name: 'statistic', role: 'group' }, { name: 'period_ms', role: 'y_metric', unit: 'ms' },
      ],
    } } }],
    ['werden_experiment_aggregate_table', {
      objectId: id,
      expectedDraftRevision: draft.draftRevision + 2,
      tableId,
      title: '测试序列周期均值',
      kind: 'summary_table',
      slotLabel: 'Tab.1',
      headlineFinding: caption,
      captionTitle: '测试序列周期均值汇总',
      footnotes: '仅展示四组合成周期样本，不作统计推断。',
      decimals: 2,
      highlightBest: true,
    }],
  ]
}

export async function prepareDataset(store, id) {
  const csv = 'id,period_ms\n' + periodRows.map(r => `${r.id},${r.period}`).join('\n') + '\n'
  let draft = await store.writeAsset(id, 'period.csv', Buffer.from(csv), 0)
  draft = await store.writeDraft(id, 'split.js', splitIndex.toString(), draft.draftRevision)
  draft = await store.writeDraft(id, 'index.json', split, draft.draftRevision)
  return ['werden_dataset_register', { objectId: id, expectedDraftRevision: draft.draftRevision, payload: { document: {
    schemaVersion: 1,
    datasheet: { originKind: 'synthetic', description: '用于界面测试的周期样本', rowUnit: '一组周期序列', hasHeader: true,
      collectionProtocolSummary: '确定性脚本生成，不涉及真实受试者', releasePolicy: 'private_restricted', containsHumanOrPrivateData: false },
    storage: { mode: 'bundled_assets', bundledPaths: ['assets/period.csv'] },
    cohortCounts: [], exclusionLog: [], qualityAudit: { duplicateCount: periodRows.length - new Set(periodRows.map(row => row.id)).size, warnings: [] },
    columns: [
      { name: 'id', description: '合成序列编号', dtype: 'string', missingRate: 0, rangeOrSummary: 'wave-1 至 wave-4' },
      { name: 'period_ms', description: '一个完整周期的时长', dtype: 'integer', unit: 'ms', missingRate: 0, rangeOrSummary: '12–18' },
    ],
    splitIndexPath: 'draft/index.json', splitManifest: { strategy: 'grouped', groupKey: 'id', preparedByScriptPath: 'draft/split.js',
      splits: ['train', 'test'].map(name => ({ name, count: 2, ratio: 0.5 })), crossSplitOverlapCount: 0 },
  } } }]
}

export function surveyInput(source, anchor, id) {
  assert.equal(source.anchorId, anchor.anchorId)
  // rc.5's parse-status text exposes parseId, not paperId. Resolve the paper
  // from that frozen anchor rather than guessing the identity from the title.
  assert(anchor.paperId)
  assert.equal(source.parseId, anchor.parseId)
  const { paperId, parseId, anchorId, text } = anchor
  const reference = `[[cite:${anchorId}]]`
  return ['werden_survey_report_write', { objectId: id, expectedDraftRevision: 0,
    markdown: `# 测试调研\n\n> ${text} ${reference}\n\n同一摘录再次引用，仍需复核其适用条件。${reference}`,
    document: {
      schemaVersion: 1, brief: { mode: 'fishing', domain: '合成文献的出处核验',
        researchQuestions: [{ id: 'RQ1', question, answerSummary: '每份摘录应指向不可变版本。' }] },
      cognition: { taxonomy: { axes: [], branches: [], milestones: [], emptyCells: [], straddlers: [] },
        comparison: { fields: [], rows: [] }, insights: { consensus: [], contradictions: [], opportunities: [] } },
      papers: [{ paperId, readDepth: 'fulltext', role: 'representative', takeaway: '演示版本与摘录对应' }],
      questionEvidence: [{ questionId: 'RQ1', conditions: ['只限随附合成文献'], support: [{ paperId, parseId, anchorId }],
        oppose: [], contradictionIds: [], opportunityIds: [] }],
    },
  }]
}

export async function prepareManuscript(store, id, experimentId) {
  const doc = manuscriptDocument(experimentId)
  doc.venueSelection.outputLanguage = 'zh'
  doc.story.paperLevel = { tensionAndInsight: '平均周期是否足以说明波形？', twoSentenceForOutsider: '演示从样本到均值的过程，不作外推。' }
  Object.assign(doc.story.skeleton, { background: '小样本的适用范围有限。', limitations: ['仅四组合成数据。'],
    keyIdeaOrGoal: '展示一条待复核的文字变更。', contributions: [] })
  for (const key of Object.keys(doc.story.skeleton.consistencyChecks)) doc.story.skeleton.consistencyChecks[key] = 'fail'
  doc.evidenceMap = []
  const first = await store.writeStructuredDoc(id, 'manuscript', doc, 0)
  let draft = await store.writeDraft(id, 'main.md', manuscriptText, first.draftRevision)
  // Cross the eight-file inline budget using small unprotected supplementary notes.
  for (let i = 1; i <= 8; i++) {
    draft = await store.writeDraft(id, `note-${i}.txt`, `只读补充记录 ${i}`, draft.draftRevision)
  }
  return ['werden_manuscript_propose_diffs', { objectId: id, expectedDraftRevision: draft.draftRevision, diffs: [diff] }]
}

export async function prepareFigure(store, id, experimentId) {
  const doc = JSON.parse(await store.read(experimentId, 'experiment.json'))
  const [table] = doc.resultTables
  assert.equal(table.tableId, tableId)
  assert.equal(table.sha256, digest(resultCsv))
  assert.equal(table.scriptSha256, digest(summarize.toString()))
  // This deliberately small SVG is a file-reader fixture, not a preflighted publication figure.
  const figure = `<svg xmlns="http://www.w3.org/2000/svg" width="88mm" height="33mm" viewBox="0 0 352 132">
    <rect width="352" height="132" fill="white"/>
    <g font-family="Arial" font-size="12" fill="midnightblue" text-anchor="middle">
      <text x="176" y="24">Synthetic fixture · period (ms)</text>
      ${periodRows.map(({ id, period }, i) => `<g transform="translate(${53 + i * 82} 0)"><rect x="-10" y="45" width="20" height="${period * 3}" fill="steelblue"/><text y="40">${period}</text><text y="118">${id}</text></g>`).join('')}
    </g></svg>`
  const shell = await store.writeDraft(id, 'figure.svg', figure, 0)
  await store.writeStructuredDoc(id, 'figure', {
    schemaVersion: 1, renderMode: 'schematic_svg', dataBindingMode: 'live_bound', declaredSizeMm: { width: 88, height: 33 },
    previewAssetPath: 'draft/figure.svg', brief: { singleClaim: '合成周期分布', rhetoricalRole: '读取测试，不作统计推断',
      lane: 'fast_direct', linkedClaimIds: [], referenceMaterialIds: [] },
    dataBindings: [{ bindingId: 'binding-1', sourceKind: 'experiment_result_table', sourceObjectId: experimentId,
      resultTableId: tableId, boundInputHash: table.l1InputHash }],
    styling: { journalPresetId: '', paletteId: '', templateIds: [], dualEncodingVerified: false },
    captionDraft: { firstSentenceFinding: caption, detailsAndStats: '仅展示四组合成数据，不是实测结果。' }, qualityAudit: {},
  }, shell.draftRevision)
}

const lenses = ['problem_vs_solution', 'abstraction_ladder', 'tension_hunting', 'cross_pollination', 'what_changed',
  'failure_boundary', 'simplicity_test', 'stakeholder_rotation', 'compose_decompose', 'two_sentence_test']
export const candidates = ['滑动均值', '分组中位数', '短窗计数', '周期差分', '相位对齐', '端点裁剪', '去除直流', '双窗对照', '顺序反转', '等距重采样']
  .map((title, i) => ({ id: `C${i + 1}`, title, originMode: 'problem_first', lens: lenses[i], status: 'raw',
    ifThenDraft: `若采用${title}，则本组合成序列的周期估计误差应比未处理时更小。`, summary: `只改变${title}处理步骤，其他参数不变。` }))

export function scorecards(priors, searchResult) {
  // The reviewer must actually find three different records in the test library.
  assert.equal(new Set(priors.map(p => p.paperId)).size, 3)
  for (const p of priors) assert(searchResult.includes(p.paperId) && searchResult.includes(p.title), 'Missing local prior in reviewer retrieval')
  return candidates.map(({ id, title }, i) => ({
    id: `score-${id}`, candidateId: id, round: 1,
    recommendation: i === 0 ? 'wildcard' : i < 3 ? 'shortlist' : 'revise',
    l0QuestionGate: { canWriteIfThen: true, falsifiableByData: true, verdict: 'pass', note: `可在合成序列上对照${title}前后误差` },
    finer: { feasible: { score: 4, reason: '只需现有样本' }, interesting: { score: 4, reason: '检验趋势与波动的权衡' },
      novel: { score: i === 0 ? 4 : 2, reason: '只在三份合成题录内比较' }, ethical: { score: 5, reason: '不涉及个人信息' },
      relevant: { score: 4, reason: '直接对应周期估计' } },
    l2Novelty: { kind: 'incremental', retrievalVerified: true, closestPriorWorks: priors.map(({ paperId, title: prior }) => ({
      paperId, title: prior, differingAxis: 'setting', diffNote: `该合成题录未专门对照${title}`,
    })) },
    l1ImportancePrompts: { whoHurtsHint: '周期分析人员', decisionChangedHint: '是否需要平滑步骤' },
    feasibility: { lifecycleMonths: '1', computeRisk: 'green', dataRisk: 'yellow', engineeringRisk: 'green', timelineRisk: 'green' },
  }))
}
export const iteration = { round: 1, candidateId: 'C1', steelMan: '滑动均值能减弱短时扰动。',
  attacks: [{ id: 'A1', severity: 'MAJOR', failureMode: '边界效应', critique: '窗口截断可能改变端点处的周期估计。', defenseHint: '单独核对端点。' }] }
