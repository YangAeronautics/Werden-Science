import { expect, expectTypeOf, it } from 'vitest'
import { BUILTIN_PRESET_IDS, DEFAULT_APPROVAL_TOOLS, INTAKE_PRESET, NATIVE_PRESET_IDS, builtinPersona, type ObjectStaleReason } from '../src/index.ts'
import type { BridgeMessage } from '../src/bridge.ts'

it('treats generic and figure freezes as approval milestones and exposes dependency witnesses', () => {
  expect(DEFAULT_APPROVAL_TOOLS).toEqual(expect.arrayContaining(['werden_object_freeze', 'werden_figure_freeze']))
  expectTypeOf<ObjectStaleReason['path']>().toEqualTypeOf<readonly string[]>()
  expectTypeOf<ObjectStaleReason['reason']>().toEqualTypeOf<'untracked'|'version_changed'|'content_changed'|'upstream_stale'>()
})

it('publishes a durable queue and an optional ranked retrieval service through Cordis', () => {
  expectTypeOf<Context['werdenIngest']>().toEqualTypeOf<IngestSupervisorProvider>()
  expectTypeOf<Context['werdenRetriever']>().toEqualTypeOf<MaterialRetriever | undefined>()
  type ImportLocal = NonNullable<MaterialRetriever['importLocalModels']>
  expectTypeOf<Parameters<ImportLocal>[0]>().toEqualTypeOf<string>()
  expectTypeOf<Awaited<ReturnType<ImportLocal>>['verified']>().toEqualTypeOf<boolean>()
  expectTypeOf<ReturnType<IngestSupervisorProvider['control']>>().toEqualTypeOf<Promise<IngestStatus>>()
  expectTypeOf<IngestStatus['jobs'][number]['parseReason']>().toEqualTypeOf<string | null | undefined>()
  expectTypeOf<Awaited<ReturnType<MaterialRetriever['search']>>['hits']>().toEqualTypeOf<RetrievalHit[]>()
  expectTypeOf<MaterialRetriever['indexObject']>().toMatchTypeOf<((objectId: string, signal?: AbortSignal) => Promise<{ degraded: boolean; reason: string | null }>) | undefined>()
})
import type { Context } from '@deepseek-ai/cordis'
import type {
  AgentHierarchyConfig,
  AgentPackageMeta,
  AgentRevision,
  AgentRuntimeId,
  AgentVisibility,
  ExternalRuntimeConfig,
  BridgeCitation,
  BridgeContextUsage,
  BridgeDeliverable,
  BridgeDossierMetrics,
  BridgeDelta,
  BridgeNoticeKind,
  BridgePart,
  BridgePendingTakeover,
  BridgeQueueItem,
  BridgeSession,
  BridgeSessionCapabilities,
  BridgeTodoItem,
  BridgeTurnOutcome,
  BridgeMessage,
  BridgeDiagnosticCheck,
  BridgeDiagnostics,
  BridgePreferences,
  BridgeProfile,
  BridgePrompt,
  DraftSentenceProvenance,
  ExperimentCompareInput,
  ExperimentCompareRow,
  ExperimentEntryRecord,
  ExperimentLandscapeSummary,
  ExperimentListQuery,
  ExperimentMetricValue,
  FigureMaterialRecord,
  GlossaryTermRecord,
  ManuscriptDraftRecord,
  MaterialEnrichmentProvider,
  PaperImportProvider,
  MaterialRetriever,
  IngestSupervisorProvider,
  IngestStatus,
  RetrievalHit,
  PaperSentenceAnchor,
  SessionBinding,
  StructuredTranslation,
  StructuredTranslationSection,
  TextIntentTag,
  TextMaterialEntry,
  TextRecallQuery,
  TextSectionTag,
  WerdenAgentSpec,
  BridgeOpen,
  BridgeTopicSnapshot,
  GhostObjectNode,
  ObjectKind,
  ObjectProvenance,
  TopicObjectPlacement,
  AuditedVerdict,
  CitedMemory,
  CompactStateSheet,
  ResearchBoard,
  StaticGate,
  TieredVerifier,
} from '../src/index.ts'
import {
  DEFAULT_MAX_STATE_SHEET_LINES,
  DEFAULT_RESEARCH_BOARD_MAX_BYTES,
  EVIDENCE_CLASSES,
  REFEREE_VERDICT_KINDS,
  RESEARCH_BOARD_ENTRY_KINDS,
  RESEARCH_DIRECTION_STATUSES,
  TEXT_INTENT_TAGS,
  TEXT_PLACEHOLDER_TAG_FORBIDDEN,
  TEXT_SECTION_TAGS,
  VERIFICATION_TIERS,
  WERDEN_OBJECT_KINDS,
  baiduBaikeItemUrl,
  builtinPersona,
  extractInternalRefs,
  isBuiltinPreset,
  isBuiltinSubagentPreset,
  isFigureTaxonomy,
  isFormallyAuditedEvidence,
  isPaperCategory,
  isPlaceholderTopicTag,
  isTextIntentTag,
  isTextSectionTag,
  nodeStatusForReport,
  normalizeTermKey,
  scanSecretsLinear,
  validateCompactStateSheet,
  validateTextTopicTags,
} from '../src/index.ts'

it('shares the same runtime and revision types for session pins and member snapshots', () => {
  expectTypeOf<AgentRevision>().toMatchTypeOf<WerdenAgentSpec>()
  expectTypeOf<WerdenAgentSpec['hierarchy']>().toEqualTypeOf<AgentHierarchyConfig | undefined>()
  expectTypeOf<AgentRevision['visibility']>().toEqualTypeOf<AgentVisibility | undefined>()
  expectTypeOf<AgentRevision['runtimeConfig']>().toEqualTypeOf<ExternalRuntimeConfig | undefined>()
  expectTypeOf<AgentRevision['packageMeta']>().toEqualTypeOf<AgentPackageMeta | undefined>()
  expectTypeOf<SessionBinding['runtime']>().toEqualTypeOf<AgentRuntimeId | undefined>()
  expectTypeOf<SessionBinding['agentRevision']>().toEqualTypeOf<AgentRevision['revision'] | undefined>()
})

it('pins managed sessions to a topic and preset with optional parent lineage', () => {
  expectTypeOf<SessionBinding>().toMatchTypeOf<{ topicId: string; presetId: string }>()
  expectTypeOf<SessionBinding['parentSessionId']>().toEqualTypeOf<string | undefined>()
  expectTypeOf<SessionBinding['updatedAt']>().toEqualTypeOf<number | undefined>()
  expectTypeOf<SessionBinding['titleOrigin']>().toEqualTypeOf<'preset' | 'host' | 'user' | undefined>()
  expectTypeOf<Extract<keyof SessionBinding, 'role' | 'nodeId'>>().toEqualTypeOf<never>()
  expectTypeOf<{ presetId: string }>().not.toMatchTypeOf<BridgeOpen>()
  expectTypeOf<{ topicId: string; presetId: string }>().toMatchTypeOf<BridgeOpen>()
  expectTypeOf<{ sessionId: string }>().toMatchTypeOf<BridgeOpen>()
})

it('projects stage objects separately from public assets and links versions to producing turns', () => {
  expect(WERDEN_OBJECT_KINDS).toEqual(['survey', 'idea', 'experiment', 'dataset', 'figure', 'table', 'proof', 'manuscript', 'patent', 'deck'])
  expect(Object.isFrozen(WERDEN_OBJECT_KINDS)).toBe(true)
  expectTypeOf<'paper' | 'material' | 'anchor' | 'glossary'>().not.toMatchTypeOf<ObjectKind>()
  expectTypeOf<TopicObjectPlacement['role']>().toEqualTypeOf<'primary' | 'shared'>()
  expectTypeOf<BridgeTopicSnapshot['placements']>().toEqualTypeOf<readonly TopicObjectPlacement[]>()
  expectTypeOf<BridgeTopicSnapshot['ghostObjects']>().toEqualTypeOf<readonly GhostObjectNode[]>()
  expectTypeOf<GhostObjectNode['kind']>().toEqualTypeOf<ObjectKind>()
  expectTypeOf<ObjectProvenance>().toEqualTypeOf<{
    readonly topicId: string; readonly sessionId: string; readonly turnSeq: number;
    readonly agentId: string; readonly createdAt: number;
  }>()
})

it('exposes Turn-structured bridge, preferences, profile and dossier contracts', () => {
  expectTypeOf<Extract<BridgeDelta, {type:'tool'}>['callId']>().toEqualTypeOf<string>()
  expectTypeOf<BridgeSession['runningInputModes']>().toEqualTypeOf<readonly ('steer'|'queue')[] | undefined>()
  expectTypeOf<BridgePrompt['mode']>().toEqualTypeOf<'steer' | 'queue' | undefined>()
  expectTypeOf<BridgeCitation['state']>().toEqualTypeOf<'verified' | 'located' | 'stale' | 'abstract_only' | 'unverified'>()
  expectTypeOf<BridgeDeliverable['kind']>().toEqualTypeOf<'survey' | 'paper' | 'material' | 'note' | 'file'>()
  expectTypeOf<BridgeMessage['citations']>().toEqualTypeOf<BridgeCitation[] | undefined>()
  expectTypeOf<BridgeMessage['deliverables']>().toEqualTypeOf<BridgeDeliverable[] | undefined>()
  expectTypeOf<BridgePreferences['skin']>().toEqualTypeOf<'studio' | 'caffeine' | 'mono' | 'aurora' | 'carbon' | 'ember' | 'forest' | 'ocean' | 'sakura'>()
  expectTypeOf<BridgePreferences['colorMode']>().toEqualTypeOf<'system' | 'light' | 'dark'>()
  // Appearance is skin × light/dark only; the retired frame-mode axis must not come back.
  expectTypeOf<'frameMode' extends keyof BridgePreferences ? true : false>().toEqualTypeOf<false>()
  expectTypeOf<BridgeProfile['interests']>().toEqualTypeOf<string[]>()
  expectTypeOf<BridgeDossierMetrics['totalTokens']>().toEqualTypeOf<number | null>()
  expectTypeOf<BridgeProfile['revision']>().toEqualTypeOf<number | undefined>()
  type Receipt = BridgeDossierMetrics['ledger']['rows'][number]
  expectTypeOf<Receipt['verifiedAnchors']>().toEqualTypeOf<number | null>()
  expectTypeOf<Receipt['sessionId']>().toEqualTypeOf<string | null>()
  expectTypeOf<Receipt['costCny']>().toEqualTypeOf<number | null>()
})

it('exposes the extended research control-panel preferences and the aggregated diagnostics contract', () => {
  // The settings panel stores these keys verbatim; a silently dropped union member would break a tab.
  expectTypeOf<BridgePreferences['colorMode']>().toEqualTypeOf<'system' | 'light' | 'dark'>()
  expectTypeOf<BridgePreferences['readingScale']>().toEqualTypeOf<'small' | 'normal' | 'large' | undefined>()
  expectTypeOf<BridgePreferences['canvasCreatePolicy']>().toEqualTypeOf<'propose' | 'draft-only' | undefined>()
  expectTypeOf<BridgePreferences['citationStyle']>().toEqualTypeOf<'apa' | 'ieee' | 'gbt7714' | 'bibtex' | undefined>()
  expectTypeOf<BridgePreferences['maxSearchResults']>().toEqualTypeOf<number | undefined>()
  expectTypeOf<BridgePreferences['mineruChannel']>().toEqualTypeOf<'auto' | 'local' | 'cloud' | 'text-only' | undefined>()
  expectTypeOf<BridgeProfile['institution']>().toEqualTypeOf<string | undefined>()
  expectTypeOf<BridgeDiagnosticCheck['status']>().toEqualTypeOf<'ready' | 'missing' | 'failed'>()
  expectTypeOf<BridgeDiagnosticCheck['action']>().toEqualTypeOf<
    { readonly id: 'return-dsh' | 'open-engines' | 'open-models'; readonly label: string } | undefined
  >()
  expectTypeOf<BridgeDiagnostics['index']>().toEqualTypeOf<{ readonly figures: number; readonly texts: number }>()
  expectTypeOf<BridgeDiagnostics['components']>().toEqualTypeOf<readonly string[]>()
})

it('exposes DSH conversation flow notice, takeover, composer dock, and capability contracts', () => {
  expectTypeOf<BridgeNoticeKind>().toEqualTypeOf<'inherited' | 'compaction' | 'retry' | 'quota' | 'stopped' | 'max-tokens'>()
  expectTypeOf<BridgeTurnOutcome>().toEqualTypeOf<'worked' | 'took' | 'failed' | 'stopped'>()
  expectTypeOf<BridgeMessage['outcome']>().toEqualTypeOf<BridgeTurnOutcome | undefined>()
  expectTypeOf<BridgeMessage['endSeq']>().toEqualTypeOf<number | undefined>()
  expectTypeOf<Extract<BridgePart, { type: 'notice' }>['kind']>().toEqualTypeOf<BridgeNoticeKind>()
  expectTypeOf<Extract<BridgePart, { type: 'tool' }>['parentCallId']>().toEqualTypeOf<string | undefined>()
  expectTypeOf<BridgeSession['todos']>().toEqualTypeOf<readonly BridgeTodoItem[] | undefined>()
  expectTypeOf<BridgeSession['queue']>().toEqualTypeOf<readonly BridgeQueueItem[] | undefined>()
  expectTypeOf<BridgeSession['contextUsage']>().toEqualTypeOf<BridgeContextUsage | undefined>()
  expectTypeOf<BridgeSession['pendingTakeovers']>().toEqualTypeOf<readonly BridgePendingTakeover[] | undefined>()
  expectTypeOf<BridgePendingTakeover['channel']>().toEqualTypeOf<'dsh-remote' | 'werden-run'>()
  expectTypeOf<BridgeSession['runningAgentIds']>().toEqualTypeOf<readonly string[] | undefined>()
  expectTypeOf<BridgeSession['capabilities']>().toEqualTypeOf<BridgeSessionCapabilities | undefined>()
})

it('distinguishes the built-in literature and math presets from custom presets and subagents', () => {
  expect(isBuiltinPreset('werden-literature')).toBe(true)
  expect(isBuiltinPreset('werden-math')).toBe(true)
  expect(isBuiltinPreset('werden-math-explorer')).toBe(true)
  expect(isBuiltinPreset('werden-math-referee')).toBe(true)
  expect(isBuiltinPreset('werden-figures')).toBe(true)
  expect(isBuiltinPreset('werden-my-literature')).toBe(false)
  expect(isBuiltinSubagentPreset('werden-math-explorer')).toBe(true)
  expect(isBuiltinSubagentPreset('werden-math-referee')).toBe(true)
  for (const id of ['werden-ideation-referee','werden-audit-referee']) {
    expect(isBuiltinPreset(id)).toBe(true)
    expect(isBuiltinSubagentPreset(id)).toBe(true)
  }
  expect(isBuiltinSubagentPreset('werden-math')).toBe(false)
})
it('reserves the native intake identity without exposing a team member or handoff prompt', () => {
  expect(isBuiltinPreset(INTAKE_PRESET)).toBe(true)
  expect(isBuiltinSubagentPreset(INTAKE_PRESET)).toBe(false)
  expect(BUILTIN_PRESET_IDS).not.toContain(INTAKE_PRESET)
  expect(NATIVE_PRESET_IDS).toEqual([...BUILTIN_PRESET_IDS, INTAKE_PRESET])
  expect(builtinPersona(INTAKE_PRESET)).toContain('werden_intake_submit_draft')
  expect(builtinPersona(INTAKE_PRESET)).not.toMatch(/werden_report|werden_dispatch/)
})
it('does not close a research node just because a worker stopped', () => {
  expect(nodeStatusForReport('unreported')).toBe('needs-review')
  expect(nodeStatusForReport('blocked')).toBe('needs-review')
  expect(nodeStatusForReport('completed')).toBe('completed')
})

it('validates figure library taxonomies, paper categories, glossary keys and zero-palette records', () => {
  expect(isFigureTaxonomy('architecture')).toBe(true)
  expect(isFigureTaxonomy('result_table')).toBe(true)
  expect(isFigureTaxonomy('palette_tone')).toBe(false)
  expect(isPaperCategory('survey')).toBe(true)
  expect(isPaperCategory('invalid')).toBe(false)
  expect(normalizeTermKey('  3DGS   SLAM  ')).toBe('3dgs slam')
  expect(baiduBaikeItemUrl('SLAM')).toBe('https://baike.baidu.com/item/SLAM')
  expectTypeOf<FigureMaterialRecord['qaInsights']>().toMatchTypeOf<readonly { id: string }[]>()
  expectTypeOf<GlossaryTermRecord['sourceType']>().toEqualTypeOf<'baidu_baike' | 'paper_context' | 'table_notes'>()
})


it('restores StructuredTranslation and exposes Cordis MaterialEnrichmentProvider seam', () => {
  expectTypeOf<FigureMaterialRecord['structuredTranslation']>().toEqualTypeOf<StructuredTranslation | undefined>()
  expectTypeOf<StructuredTranslation['sections']>().toEqualTypeOf<readonly StructuredTranslationSection[]>()
  expectTypeOf<Context['werdenMaterialEnrich']>().toEqualTypeOf<MaterialEnrichmentProvider | undefined>()
  expectTypeOf<Context['werdenPaperImport']>().toEqualTypeOf<PaperImportProvider | undefined>()
})

it('validates R2 text library tags, placeholder rejections, and R3 experiment contracts', () => {
  expect(TEXT_SECTION_TAGS).toContain('Method')
  expect(TEXT_INTENT_TAGS).toContain('机理解释')
  expect(isTextSectionTag('Introduction')).toBe(true)
  expect(isTextSectionTag('Conclusion')).toBe(false)
  expect(isTextIntentTag('背景立意')).toBe(true)
  expect(isTextIntentTag('闲聊')).toBe(false)

  expect(isPlaceholderTopicTag('todo')).toBe(true)
  expect(isPlaceholderTopicTag('tag1')).toBe(true)
  expect(isPlaceholderTopicTag('待补充')).toBe(true)
  expect(isPlaceholderTopicTag('动态掩码')).toBe(false)

  const badPlaceholder = validateTextTopicTags(['3DGS', 'placeholder'])
  expect(badPlaceholder.ok).toBe(false)
  if (!badPlaceholder.ok) {
    expect(badPlaceholder.code).toBe(TEXT_PLACEHOLDER_TAG_FORBIDDEN)
  }

  const tooFew = validateTextTopicTags(['3DGS'])
  expect(tooFew.ok).toBe(false)
  if (!tooFew.ok) {
    expect(tooFew.code).toBe('TEXT_TOPIC_TAGS_INVALID')
  }

  const good = validateTextTopicTags(['3DGS', '动态掩码', '位姿估计'])
  expect(good).toEqual({ ok: true, tags: ['3DGS', '动态掩码', '位姿估计'] })

  expectTypeOf<TextMaterialEntry['sectionTag']>().toEqualTypeOf<TextSectionTag>()
  expectTypeOf<TextMaterialEntry['intentTag']>().toEqualTypeOf<TextIntentTag>()
  expectTypeOf<PaperSentenceAnchor['mappingMethod']>().toEqualTypeOf<'intl-segmenter' | 'regex-fallback'>()
  expectTypeOf<DraftSentenceProvenance['matchedEntries']>().toEqualTypeOf<readonly TextMaterialEntry[]>()
  expectTypeOf<ManuscriptDraftRecord['draftId']>().toEqualTypeOf<string>()
  expectTypeOf<TextRecallQuery['limit']>().toEqualTypeOf<number | undefined>()

  expectTypeOf<ExperimentMetricValue['direction']>().toEqualTypeOf<'higher_better' | 'lower_better' | 'neutral'>()
  expectTypeOf<ExperimentEntryRecord['metrics']>().toEqualTypeOf<readonly ExperimentMetricValue[]>()
  expectTypeOf<ExperimentLandscapeSummary['totalEntries']>().toEqualTypeOf<number>()
  expectTypeOf<ExperimentCompareInput['myMetrics']>().toMatchTypeOf<readonly { metricName: string; value: number }[]>()
  expectTypeOf<ExperimentCompareRow['entryId']>().toEqualTypeOf<string>()
  expectTypeOf<ExperimentListQuery['dataset']>().toEqualTypeOf<string | undefined>()
})

it('exports the five universal domain-agent primitives, P7 audit guard, ref extractor, and linear secret scanner', () => {
  expect(DEFAULT_RESEARCH_BOARD_MAX_BYTES).toBe(44 * 1024)
  expect(DEFAULT_MAX_STATE_SHEET_LINES).toBe(60)
  expect(RESEARCH_DIRECTION_STATUSES).toEqual(['active', 'needs_revision', 'accepted', 'abandoned'])
  expect(RESEARCH_BOARD_ENTRY_KINDS).toContain('dead_end')
  expect(REFEREE_VERDICT_KINDS).toEqual(['complete', 'minor_gap', 'fatal_gap', 'unverified_claim'])
  expect(VERIFICATION_TIERS).toEqual(['tier1_static_referee', 'tier2_symbolic', 'tier3_lean_kernel'])
  expect(EVIDENCE_CLASSES).toEqual(['formal_verified', 'symbolic_checked', 'informal_unaudited'])

  expectTypeOf<ResearchBoard['capacity']['rejectOnOverflow']>().toEqualTypeOf<true>()
  expectTypeOf<CompactStateSheet['maxLines']>().toEqualTypeOf<number>()
  expectTypeOf<StaticGate['check']>().toBeFunction()
  expectTypeOf<TieredVerifier<unknown, { readonly audit: AuditedVerdict }>['verify']>().toBeFunction()
  expectTypeOf<CitedMemory['distill']>().toBeFunction()

  expect(validateCompactStateSheet('   ')).toMatchObject({ ok: false, code: 'INVALID_STATE' })
  expect(validateCompactStateSheet(Array.from({ length: 61 }, (_, i) => `row ${i + 1}`).join('\n'))).toMatchObject({
    ok: false,
    code: 'STATE_TOO_LONG',
    lineCount: 61,
  })
  expect(validateCompactStateSheet('# STATE\n- proved [M-1]\n')).toEqual({
    ok: true,
    normalized: '# STATE\n- proved [M-1]',
    lineCount: 2,
  })

  expect(isFormallyAuditedEvidence({ tier: 'tier3_lean_kernel', verified: true, degraded: false, evidenceClass: 'formal_verified' })).toBe(true)
  expect(isFormallyAuditedEvidence({ tier: 'tier1_static_referee', verified: true, degraded: false, evidenceClass: 'formal_verified' })).toBe(false)
  expect(isFormallyAuditedEvidence({ tier: 'tier2_symbolic', verified: false, degraded: true, evidenceClass: 'symbolic_checked' })).toBe(false)
  expect(isFormallyAuditedEvidence({ tier: 'tier3_lean_kernel', verified: true, degraded: true, evidenceClass: 'formal_verified' })).toBe(false)

  expect(extractInternalRefs('Uses [M-1], [M-2] and re-cites [M-1] plus [EXP-12].')).toEqual(['M-1', 'M-2', 'EXP-12'])

  expect(scanSecretsLinear('Theorem: for all n >= 0, n + 0 = n.')).toEqual({ clean: true, findings: [] })
  const leak = scanSecretsLinear([
    'safe line',
    `token = "${'sk-' + 'abcdefghijklmnopqrstuvwxyz1234'}"`,
    `header: Bearer ${'A'.repeat(24)}`,
  ].join('\n'))
  expect(leak.clean).toBe(false)
  expect(leak.findings.map(f => f.rule)).toEqual(['OPENAI_OR_DEEPSEEK_KEY', 'BEARER_CREDENTIAL'])
  expect(leak.findings.map(f => f.line)).toEqual([2, 3])
})

it('carries a durable parse ID with an optional distinct native job key', () => {
  expectTypeOf<BridgeMessage['parseNotice']>().toEqualTypeOf<{
    jobId: string
    nativeJobId?: string
  } | undefined>()
  const fallback: NonNullable<BridgeMessage['parseNotice']> = { jobId: 'durable-id' }
  const native: NonNullable<BridgeMessage['parseNotice']> = { ...fallback, nativeJobId: 'host-job-key' }
  expect(fallback).not.toHaveProperty('nativeJobId')
  expect(native.nativeJobId).not.toBe(native.jobId)
})

it('keeps literature queue and authentication guidance within the preset budget', () => {
  const prompt = builtinPersona('werden-literature')
  expect(prompt.length).toBeLessThan(2600)
  expect(prompt).toContain('先保存可核对的阶段草稿并回报')
  expect(prompt).toMatch(/werden_paper_download.*fulltextJobId.*status.*403.*仅 LOGIN_REQUIRED.*resume/)
})

it('keeps supervisor persona within budget while carrying milestone and managed-freeze guidance', () => {
  const prompt = builtinPersona('werden-supervisor')
  expect(prompt.length).toBeLessThan(2600)
  expect(prompt).toContain('todo_write')
  expect(prompt).toMatch(/先问研究类型.*先派文献分身检索.*领域地图.*再追问选题/)
  expect(prompt).toContain('Idea 锁定后并行选刊')
  expect(prompt).toContain('不让用户手动冻结或修复')
})

it('supports paper-scoped citation numbers and optional local canvas placement without requiring them on legacy rows', () => {
  expectTypeOf<BridgeCitation['paperId']>().toEqualTypeOf<string | undefined>()
  type Placement = import('../src/question-canvas.ts').CanvasObjectProjection['placement']
  expectTypeOf<Placement>().toEqualTypeOf<import('../src/objects.ts').TopicObjectPlacement | undefined>()
})

it('states the DSH-only figure model boundary in the figures persona prompt', () => {
  const prompt = builtinPersona('werden-figures')
  expect(prompt).toContain('本版本不提供插件内图像生成或 SVG 拆解模型能力')
  expect(prompt).not.toContain(['werden_figure', 'generate', 'concept'].join('_'))
  expect(prompt).not.toContain(['werden_figure', 'vectorize', 'svg'].join('_'))
})