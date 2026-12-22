import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  FIGURE_ANALYSIS_STATES,
  FIGURE_PURPOSE_GROUPS,
  FIGURE_PURPOSE_L1_IDS,
  MIGRATION_STATUSES,
  PUBLICATION_KINDS,
  PUBLISHED_PRECISIONS,
  findFigurePurposeGroup,
  isFigureAnalysisState,
  isFigurePurposeL1,
  isFigurePurposeStatus,
  isFigurePurposeTag,
  isMigrationStatus,
  isPublicationKind,
  isPublishedPrecision,
  matchesPublishedYmRange,
  type CustomPurposeTagRecord,
  type FigureAnalysisCandidate,
  type FigureAnalysisHistoryEntry,
  type FigureMaterialRecord,
  type FigurePurposeL1,
  type FigurePurposeTag,
  type GlossaryTermRecord,
  type LegacyUpgradeHandler,
  type LegacyUpgradeTriggerResult,
  type MaterialEnrichmentProvider,
  type PaperFigureDialogueRecord,
  type PaperFigureDialogueTurn,
  type PaperMetadataExt,
} from '../src/index.ts'

describe('Material Library V3 contracts', () => {
  it('defines 6 L1 research purpose groups covering all spec presets', () => {
    expect(FIGURE_PURPOSE_L1_IDS).toHaveLength(6)
    expect(FIGURE_PURPOSE_GROUPS).toHaveLength(6)
    const ids = FIGURE_PURPOSE_GROUPS.map(g => g.id)
    expect(ids).toEqual([...FIGURE_PURPOSE_L1_IDS])

    const allPresets = FIGURE_PURPOSE_GROUPS.flatMap(g => g.presets)
    expect(allPresets.length).toBeGreaterThanOrEqual(22)
    expect(new Set(allPresets).size).toBe(allPresets.length)
    expect(findFigurePurposeGroup('results_comparison').presets).toEqual(['主结果对比', '定性效果', '效率与成本'])
    expect(findFigurePurposeGroup('limitations_failure').labelZh).toBe('局限与失败')
  })

  it('validates purpose, publication, analysis, and migration guards', () => {
    expect(isFigurePurposeL1('method_system')).toBe(true)
    expect(isFigurePurposeL1('invalid_group')).toBe(false)
    expect(isFigurePurposeStatus('confirmed')).toBe(true)
    expect(isFigurePurposeStatus('pending')).toBe(true)
    expect(isFigurePurposeStatus('unknown')).toBe(false)
    expect(isFigurePurposeTag({ l1: 'validation_analysis', l2: '消融实验' })).toBe(true)
    expect(isFigurePurposeTag({ l1: 'validation_analysis', l2: '   ' })).toBe(false)
    expect(isFigurePurposeTag({ l1: 'bad', l2: '消融实验' })).toBe(false)

    for (const kind of PUBLICATION_KINDS) expect(isPublicationKind(kind)).toBe(true)
    expect(isPublicationKind('blog')).toBe(false)
    for (const p of PUBLISHED_PRECISIONS) expect(isPublishedPrecision(p)).toBe(true)
    expect(isPublishedPrecision('day')).toBe(false)
    for (const s of MIGRATION_STATUSES) expect(isMigrationStatus(s)).toBe(true)
    expect(isMigrationStatus('done')).toBe(false)
    for (const st of FIGURE_ANALYSIS_STATES) expect(isFigureAnalysisState(st)).toBe(true)
    expect(isFigureAnalysisState('pending')).toBe(false)
  })

  it('evaluates formal publishedYm range with unknown-month and preprint rules', () => {
    const cvprMonth = { publicationKind: 'conference' as const, publishedYm: '2024-06', publishedPrecision: 'month' as const }
    const yearOnly2024 = { publicationKind: 'journal' as const, publishedYm: '2024', publishedPrecision: 'year' as const }
    const unknownDate = { publicationKind: 'journal' as const, publishedPrecision: 'unknown' as const }
    const preprint2025 = { publicationKind: 'preprint' as const, preprintYm: '2025-03', publishedPrecision: 'unknown' as const }

    // Sub-year range: month matches, year-only excluded by default, included with includeUnknownMonth
    expect(matchesPublishedYmRange(cvprMonth, { publishedFromYm: '2024-03', publishedToYm: '2024-08' })).toBe(true)
    expect(matchesPublishedYmRange(yearOnly2024, { publishedFromYm: '2024-03', publishedToYm: '2024-08' })).toBe(false)
    expect(
      matchesPublishedYmRange(yearOnly2024, {
        publishedFromYm: '2024-03',
        publishedToYm: '2024-08',
        includeUnknownMonth: true,
      }),
    ).toBe(true)

    // Full-year range automatically includes year-only records for that year
    expect(matchesPublishedYmRange(yearOnly2024, { publishedFromYm: '2024-01', publishedToYm: '2024-12' })).toBe(true)
    expect(matchesPublishedYmRange(yearOnly2024, { publishedFromYm: '2023-01', publishedToYm: '2025-12' })).toBe(true)

    // Unknown date only included when includeUnknownMonth=true
    expect(matchesPublishedYmRange(unknownDate, { publishedFromYm: '2024-01', publishedToYm: '2024-12' })).toBe(false)
    expect(
      matchesPublishedYmRange(unknownDate, {
        publishedFromYm: '2024-01',
        publishedToYm: '2024-12',
        includeUnknownMonth: true,
      }),
    ).toBe(true)

    // Preprints: kept when no range is set, excluded by default when range is set, matched by preprintYm when enabled
    expect(matchesPublishedYmRange(preprint2025, {})).toBe(true)
    expect(matchesPublishedYmRange(preprint2025, { includePreprints: false })).toBe(false)
    expect(matchesPublishedYmRange(preprint2025, { publishedFromYm: '2025-01', publishedToYm: '2025-12' })).toBe(false)
    expect(
      matchesPublishedYmRange(preprint2025, {
        publishedFromYm: '2025-01',
        publishedToYm: '2025-12',
        includePreprints: true,
      }),
    ).toBe(true)
    expect(
      matchesPublishedYmRange(preprint2025, {
        publishedFromYm: '2024-01',
        publishedToYm: '2024-12',
        includePreprints: true,
      }),
    ).toBe(false)
  })

  it('exports typed V3 contracts while keeping legacy fields compatible', () => {
    expectTypeOf<FigurePurposeTag['l1']>().toEqualTypeOf<FigurePurposeL1>()
    expectTypeOf<CustomPurposeTagRecord['tagId']>().toEqualTypeOf<string>()
    expectTypeOf<PaperMetadataExt['domains']>().toEqualTypeOf<readonly string[]>()
    expectTypeOf<FigureMaterialRecord['analysisCandidate']>().toEqualTypeOf<FigureAnalysisCandidate | undefined>()
    expectTypeOf<FigureAnalysisHistoryEntry['materialId']>().toEqualTypeOf<string>()
    expectTypeOf<PaperFigureDialogueRecord['turns']>().toEqualTypeOf<readonly PaperFigureDialogueTurn[]>()
    expectTypeOf<GlossaryTermRecord['englishFullName']>().toEqualTypeOf<string | undefined>()
    expectTypeOf<GlossaryTermRecord['formula']>().toEqualTypeOf<string | undefined>()
    expectTypeOf<GlossaryTermRecord['sourceLabel']>().toEqualTypeOf<string | undefined>()
    expectTypeOf<GlossaryTermRecord['sourceUrl']>().toEqualTypeOf<string | undefined>()
    expectTypeOf<MaterialEnrichmentProvider['upgradeLegacyPapers']>().toEqualTypeOf<LegacyUpgradeHandler | undefined>()
    expectTypeOf<NonNullable<MaterialEnrichmentProvider['answerPaperDialogue']>>().toBeFunction()
    expectTypeOf<LegacyUpgradeTriggerResult['queuedCount']>().toEqualTypeOf<number>()
    expectTypeOf<LegacyUpgradeTriggerResult['paperIds']>().toEqualTypeOf<readonly string[]>()
  })
})
