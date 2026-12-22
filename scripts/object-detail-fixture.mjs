// Test-only records for --object-detail. Populate an empty, isolated science root
// through the workspace plugin, never by editing its metadata or host history.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { basename, join } from 'node:path'
import { experimentDocument } from './research-chain-host-smoke.mjs'

const digest = value => createHash('sha256').update(value).digest('hex')

export async function seedObjectDetail(ws, root) {
  assert.match(basename(root), /^werden-smoke-[\w-]+$/)
  assert.equal(realpathSync(ws.dataRoot), join(root, 'science'))
  assert.equal(ws.snapshot(undefined, true).topics.length, 0, 'Object-detail smoke requires a new science root')

  // Deterministic unconfigured LaTeX state regardless of host PATH tools.
  ws.preferences?.putPreferences?.({ latexToolchain: 'none' })

  const topic = (slug, title) => ws.upsertTopic({
    id: randomUUID(), slug, title: `测试 · ${title}`, phase: 'experimenting', updatedAt: Date.now(),
  })
  const topicId = topic('detail-smoke', '对象详情').id
  const originId = topic('detail-source', '共享构想来源').id
  const objects = {}
  // Keep the chains short enough for the actual rows layout (three nodes per side).
  const groups = [
    { title: '方案与记录', kinds: ['survey', 'experiment', 'figure'] },
    { title: '正文与文件', kinds: ['dataset', 'manuscript', 'deck'] },
    { title: '只读与空态', kinds: ['idea', 'patent'] },
  ]
  for (const [i, group] of groups.entries()) {
    const question = ws.questionCanvas.upsertQuestion({
      topicId, code: `Q${i + 1}`, title: `测试 · ${group.title}`, what: group.title,
      why: '隔离宿主验收', how: '仅使用已标注的合成样本', progress: '非科研结论',
    })
    for (const kind of group.kinds) {
      const title = `测试 · ${kind}`
      const shared = kind === 'idea'
      const { id } = await ws.createObject(kind, shared ? originId : topicId, { title })
      if (shared) ws.shareObject(topicId, id)
      ws.questionCanvas.linkObjectToQuestion({ topicId, questionId: question.id, objectId: id, relation: 'informs' })
      objects[kind] = { id, kind, title, topicId, role: shared ? 'shared' : 'primary' }
    }
  }

  const batch2Groups = [
    {
      title: '图表与数据表',
      items: [
        { key: 'table', kind: 'table', title: '测试 · table' },
        { key: 'figureRich', kind: 'figure', title: '测试 · 拼版图例' },
        { key: 'figureSkeleton', kind: 'figure', title: '测试 · 占位图例' },
      ],
    },
    {
      title: '托管数据与手稿',
      items: [
        { key: 'datasetRich', kind: 'dataset', title: '测试 · 托管数据集' },
        { key: 'manuscriptRich', kind: 'manuscript', title: '测试 · LaTeX手稿' },
      ],
    },
  ]
  for (const [i, group] of batch2Groups.entries()) {
    const question = ws.questionCanvas.upsertQuestion({
      topicId, code: `Q${groups.length + i + 1}`, title: `测试 · ${group.title}`, what: group.title,
      why: 'Batch 2 对象详情验收', how: '仅使用已标注的合成样本', progress: '非科研结论',
    })
    for (const item of group.items) {
      const { id } = await ws.createObject(item.kind, topicId, { title: item.title })
      ws.questionCanvas.linkObjectToQuestion({ topicId, questionId: question.id, objectId: id, relation: 'informs' })
      objects[item.key] = { id, kind: item.kind, title: item.title, topicId, role: 'primary' }
    }
  }

  const store = ws.objects
  const write = (key, name, text, revision = 0) => store.writeDraft(objects[key].id, name, text, revision)
  await write('idea', 'idea.md', '# 测试构想\n\nSharedIdeaFixture')
  await write('dataset', 'data.csv', 'fixture,sample\nSyntheticRow,37\n')
  await write('manuscript', 'main.tex', '\\section{SyntheticManuscript}\n% Test only')
  // The survey stays unpublished. No generic survey write, fake evidence or
  // purportedly successful figure preflight is used to manufacture a positive.
  const experimentId = objects.experiment.id
  let revision = 0
  for (const edition of ['Frozen', 'Current']) {
    const doc = experimentDocument()
    doc.protocol.objective = `测试方案 Protocol${edition}`
    doc.runs = [{
      runId: `test-${edition}`, label: `测试记录 Run${edition}`, source: 'external_import',
      role: 'sanity_check', status: 'planned', executedAt: '', parameters: {},
      environment: { summary: 'Synthetic fixture; no experiment executed.' }, rawArtifacts: [], headlineMetrics: {},
    }]
    const draft = await store.writeStructuredDoc(experimentId, 'experiment', doc, revision)
    if (edition === 'Frozen') revision = (await store.saveVersion(experimentId, draft.draftRevision)).draftRevision
  }
  // Identical UUIDs in two independent namespaces catch accidental dispatch by id alone.
  const entry = ws.experimentLibrary.upsert({
    entryId: experimentId, methodName: '测试公共指标', dataset: 'SyntheticDataset', publishedYm: '2026-01',
    metrics: [{ metricName: 'FixtureScore', value: 37, direction: 'neutral' }],
    sentenceQuote: 'Synthetic example only: FixtureScore 37.', provenanceStatus: 'unanchored',
    sourceCitation: '测试条目 · 非出版物', unanchoredReason: '仅用于隔离验收，无论文来源',
  })

  let deck = await write('deck', 'deck.md', '# 测试大纲\n\nFirstDeckFixture')
  deck = await store.saveVersion(deck.id, deck.draftRevision)
  deck = await write('deck', 'deck.md', '# 测试大纲\n\nSecondDeckFixture', deck.draftRevision)
  deck = await store.saveVersion(deck.id, deck.draftRevision)
  deck = await write('deck', 'deck.md', '# 测试大纲\n\nCurrentDeckFixture', deck.draftRevision)
  await write('deck', 'extra.md', 'DraftExtraFixture', deck.draftRevision)

  // Batch 2 Fixture 1: Script-generated Table
  const aggScript = 'def summarize():\n    return {"baseline": 16.50, "ours": 15.00}\n'
  const tableCsv = 'method,period_ms,delta_pct,p_value\nBaseline,16.50,0.00,1.000\nProposed,15.00,-9.09,0.012\n'
  const tableDraft = await write('table', 'aggregate.py', aggScript)
  await store.writeStructuredDoc(objects.table.id, 'table', {
    schemaVersion: 1,
    kind: 'summary_table',
    sourceMode: 'script_generated',
    slotLabel: 'Tab.1',
    headlineFinding: '测试序列周期均值对比（合成样本）',
    captionDraft: {
      title: '合成周期序列方法对比结果',
      footnotes: '仅用于隔离宿主验收，非真实科研实验结论。',
    },
    presentation: {
      decimals: 2,
      highlightBest: true,
      baselineRowId: 'baseline',
      bestRowId: 'ours',
    },
    provenance: {
      sourceKind: 'experiment',
      sourceObjectId: experimentId,
      sourceRunIds: ['test-Current'],
      generatedByScriptPath: 'draft/aggregate.py',
      scriptSha256: digest(aggScript),
      l1InputHash: digest('test-Current-input'),
      contentSha256: digest(tableCsv),
    },
    columns: [
      { key: 'period_ms', label: '周期均值', unit: 'ms', role: 'metric' },
      { key: 'delta_pct', label: '相对基线', unit: '%', role: 'delta' },
      { key: 'p_value', label: '显著性 p', role: 'p_value' },
    ],
    rows: [
      { id: 'baseline', label: 'Baseline', values: { period_ms: '16.50', delta_pct: '0.00', p_value: '1.000' } },
      { id: 'ours', label: 'Proposed', values: { period_ms: '15.00', delta_pct: '-9.09', p_value: '0.012' } },
    ],
  }, tableDraft.draftRevision, undefined, Object.assign(() => {}, { allowTableValues: true }))

  // Batch 2 Fixture 2: Rich Dataset (bundled_assets + raw/scripts/derived tree)
  const rawCohortCsv = Buffer.from('sample_id,group,value\nS1,ctrl,12.1\nS2,treat,15.4\nS3,treat,14.9\n', 'utf8')
  const cleanScript = 'import csv\n# Synthetic cleaning script\n'
  const derivedCsv = 'group,mean\nctrl,12.1\ntreat,15.15\n'
  let dsDraft = await store.writeAsset(objects.datasetRich.id, 'raw/cohort.csv', rawCohortCsv, 0)
  dsDraft = await store.writeDraft(objects.datasetRich.id, 'scripts/clean.py', cleanScript, dsDraft.draftRevision)
  dsDraft = await store.writeDraft(objects.datasetRich.id, 'derived/summary.csv', derivedCsv, dsDraft.draftRevision)
  const dsManifestSha = digest(JSON.stringify([{ path: 'assets/raw/cohort.csv', sha256: digest(rawCohortCsv) }]))
  await store.writeStructuredDoc(objects.datasetRich.id, 'dataset', {
    schemaVersion: 1,
    datasheet: {
      originKind: 'agent_built',
      description: '由清洗脚本构建的合成队列样本（只读目录索引演示）',
      collectionProtocolSummary: '确定性合成脚本生成，不涉及真实样本',
      builtByScriptPath: 'draft/scripts/clean.py',
      releasePolicy: 'private_restricted',
      containsHumanOrPrivateData: false,
    },
    storage: {
      mode: 'bundled_assets',
      bundledPaths: ['assets/raw/cohort.csv'],
      manifestSha256: dsManifestSha,
    },
    cohortCounts: [],
    columns: [{ name: 'sample_id', dtype: 'string', missingRate: 0, rangeOrSummary: 'S1–S3' }],
    exclusionLog: [],
    qualityAudit: { duplicateCount: 0, warnings: [] },
  }, dsDraft.draftRevision)

  // Batch 2 Fixture 3: Rich Figure (microscopy_panel with 2 panels + SVGs for Carousel)
  const makePanelSvg = (label, bg) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="90mm" height="45mm" viewBox="0 0 360 180">` +
    `<rect width="360" height="180" fill="${bg}"/>` +
    `<text x="180" y="90" text-anchor="middle" font-family="Arial" font-size="14" fill="#111111">${label}</text>` +
    `</svg>`
  let figDraft = await write('figureRich', 'panel_a.svg', makePanelSvg('Synthetic Microscopy Panel A', '#f4f4f5'))
  figDraft = await write('figureRich', 'panel_b.svg', makePanelSvg('Synthetic Microscopy Panel B', '#e4e4e7'), figDraft.draftRevision)
  await store.writeStructuredDoc(objects.figureRich.id, 'figure', {
    schemaVersion: 1,
    renderMode: 'microscopy_panel',
    dataBindingMode: 'live_bound',
    declaredSizeMm: { width: 183, height: 90 },
    slotLabel: 'Fig.2',
    previewAssetPath: 'draft/panel_a.svg',
    brief: {
      singleClaim: '合成显微拼版对比示例（非真实成像）',
      rhetoricalRole: 'before-after',
      lane: 'fast_direct',
      linkedManuscriptObjectId: objects.manuscriptRich.id,
      linkedClaimIds: [],
      referenceMaterialIds: [],
    },
    dataBindings: [{
      bindingId: 'bind-table-1',
      sourceKind: 'table',
      sourceObjectId: objects.table.id,
      resultTableId: 'Tab.1',
      boundInputHash: digest('panel-bind-1'),
    }],
    panels: [
      {
        panelId: 'A',
        label: '对照组显微图',
        sourceKind: 'dataset',
        sourceObjectId: objects.datasetRich.id,
        scaleBarMicrons: 50,
        channelLabels: ['DAPI', 'GFP'],
        rawImagePath: 'panel_a.svg',
      },
      {
        panelId: 'B',
        label: '实验组显微图',
        sourceKind: 'table',
        sourceObjectId: objects.table.id,
        scaleBarMicrons: 50,
        channelLabels: ['DAPI', 'GFP'],
        rawImagePath: 'panel_b.svg',
      },
    ],
    styling: {
      journalPresetId: 'nature.double',
      paletteId: 'okabe_ito',
      templateIds: [],
      dualEncodingVerified: true,
    },
    qualityAudit: {
      imagingComplianceAudit: {
        auditedAt: '2026-01-10T00:00:00.000Z',
        status: 'pass',
        minDpiOk: true,
        scaleBarPresent: true,
        noNonlinearContrast: true,
        rawUneditedAttached: true,
      },
    },
    captionDraft: {
      firstSentenceFinding: '合成拼版示例显示 A/B 两通道对比。',
      detailsAndStats: '比例尺 50 μm，仅作隔离界面验证。',
    },
  }, figDraft.draftRevision)

  // Batch 2 Fixture 4: Placeholder-skeleton Figure (honest dual-lane empty state)
  await store.writeStructuredDoc(objects.figureSkeleton.id, 'figure', {
    schemaVersion: 1,
    renderMode: 'quantitative_py',
    dataBindingMode: 'placeholder_skeleton',
    declaredSizeMm: { width: 89, height: 64 },
    slotLabel: 'Fig.3',
    brief: {
      singleClaim: '定量数据图占位骨架（待绑定数据）',
      rhetoricalRole: 'compare.superiority_gap',
      lane: 'slow_design',
      linkedClaimIds: [],
      referenceMaterialIds: [],
    },
    dataBindings: [],
    styling: {
      journalPresetId: 'nature.single',
      paletteId: 'charter',
      templateIds: [],
      dualEncodingVerified: false,
    },
    qualityAudit: {},
    captionDraft: { firstSentenceFinding: '', detailsAndStats: '' },
  }, 0)

  // Batch 2 Fixture 5: Rich LaTeX Manuscript (auditing + unconfigured LaTeX)
  const mainTex = [
    '\\documentclass{article}',
    '\\usepackage{booktabs}',
    '\\begin{document}',
    '\\section{Introduction}',
    'Synthetic manuscript fixture for Batch 2 verification.',
    '\\input{sections/method.tex}',
    '\\bibliographystyle{plain}',
    '\\bibliography{references}',
    '\\end{document}',
    '',
  ].join('\n')
  const methodSentence = 'All synthetic groups show consistent periodic behavior.'
  const methodTex = `\\section{Method}\n${methodSentence}\n`
  const referencesBib = [
    '@article{synthetic2026fixture,',
    '  title={Synthetic Fixture Reference},',
    '  author={Test, A.},',
    '  year={2026}',
    '}',
    '',
  ].join('\n')
  let msDraft = await write('manuscriptRich', 'main.tex', mainTex)
  msDraft = await write('manuscriptRich', 'sections/method.tex', methodTex, msDraft.draftRevision)
  msDraft = await write('manuscriptRich', 'references.bib', referencesBib, msDraft.draftRevision)
  const methodStart = methodTex.indexOf(methodSentence)
  await store.writeStructuredDoc(objects.manuscriptRich.id, 'manuscript', {
    schemaVersion: 1,
    stage: 'auditing',
    venueSelection: {
      docType: 'tech_paper',
      outputLanguage: 'zh',
      sourceFormat: 'latex',
      primaryVenueName: 'NeurIPS',
      backupVenueNames: ['ICML'],
      candidates: [{
        venueName: 'NeurIPS',
        tier: 'match',
        scopeFit: 'high',
        pageLimit: '9 pages',
        doubleBlind: true,
        latexTemplateId: 'neurips_2025',
        keyRisk: '需要双盲匿名检查',
        rationale: '与方法实验范围匹配',
      }],
    },
    story: {
      paperLevel: {
        tensionAndInsight: '如何在小样本合成数据上核验表图一致性？',
        twoSentenceForOutsider: '演示规划、源码、检查与导出全流程，不代表真实科研结论。',
      },
      skeleton: {
        background: '仅用于隔离宿主验收。',
        limitations: ['仅合成示例。'],
        keyIdeaOrGoal: '验证 Batch 2 论文手稿面板与降级链路。',
        challenges: [],
        methodModules: [],
        contributions: [],
        consistencyChecks: {
          limitationsToKeyIdea: 'pass',
          keyIdeaToChallenges: 'pass',
          challengesToModules: 'pass',
          modulesToContributions: 'pass',
          introFirstSentenceCausalChain: 'pass',
        },
      },
      antiPatternFlags: [],
    },
    figureTableStoryboard: [
      {
        slotId: 'Fig.2',
        kind: 'figure',
        targetSection: 'Method',
        rhetoricalMessage: '显微拼版对照',
        boundClaimIds: [],
        linkedFigureObjectId: objects.figureRich.id,
        status: 'ready',
      },
      {
        slotId: 'Tab.1',
        kind: 'table',
        targetSection: 'Results',
        rhetoricalMessage: '周期均值汇总表',
        boundClaimIds: [],
        linkedTableObjectId: objects.table.id,
        status: 'ready',
      },
    ],
    libraryExemplars: [{
      section: 'Method',
      paperId: 'synthetic-paper-1',
      whatToLearn: '清晰列出实验边界条件',
    }],
    evidenceMap: [],
    reverseOutline: [],
    meaningRiskDiffs: [{
      diffId: 'diff-m1',
      section: 'method',
      before: methodSentence,
      after: 'The four synthetic groups exhibit consistent periodic behavior.',
      reason: '限定样本范围，避免泛化外推',
      riskNote: '勿使用全称量化词',
      decision: 'pending',
      sourceSha256: digest(methodTex),
      sourceStart: methodStart,
      sourceEnd: methodStart + methodSentence.length,
    }],
    preSubmissionAudit: {
      auditedAt: '2026-01-10T00:00:00.000Z',
      auditorAgentId: 'werden-audit-referee',
      venueFitVerdict: 'strong_fit',
      venueFitNote: '符合主投会议格式要求。',
      paperCheck7: {
        numbers: 'pass',
        terminology: 'pass',
        codeVsPaper: 'pass',
        formulasVsCode: 'pass',
        citations: 'warning',
        evalIntegrityInherited: 'pass',
        submissionAndAnonymity: 'fail',
      },
      findings: [{
        id: 'CHK-CRIT-1',
        source: 'paper_check_7',
        severity: 'CRITICAL',
        location: 'sections/method.tex',
        quotedText: 'All synthetic groups',
        issue: '存在未限定的泛化表述及待确认匿名检查项',
        suggestedFix: '采纳润色建议并完成双盲核验后再导出投稿包',
        resolved: false,
      }],
    },
    rebuttalRounds: [],
    compileState: { status: 'unconfigured' },
  }, msDraft.draftRevision)

  return { topicId, objects, entry }
}
