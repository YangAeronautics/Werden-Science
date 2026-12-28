import { describe, expect, it } from 'vitest'
import type { BridgeModelCatalog } from '../src/client/agent-options.ts'
import {
  composerKnowledgeDistillPercent,
  composerKnowledgeLabel,
} from '../src/client/registry/blocks/agent-ui/composer-panel.tsx'
import type { IngestJob, IngestSnapshot } from '../src/client/registry/blocks/agent-ui/research-workbench/library-contract.ts'
import { knowledgeModelOptions } from '../src/client/use-library-engines.ts'
import {
  deriveKnowledgeDisplay,
  knowledgeChipState,
  knowledgeDistillFeedback,
  knowledgeReasonText,
  type KnowledgeSummaryDto,
} from '../src/client/use-knowledge.ts'

const summary = (patch: Partial<KnowledgeSummaryDto> = {}): KnowledgeSummaryDto => ({
  ready: true, topicId: 'topic-1', cardCount: 2, insightCount: 0, deadEndCount: 0, reviewedCount: 0,
  pendingPaperCount: 1, undistilledCardCount: 0, distilling: false, degradedReason: null, lastDistilledAt: null,
  ...patch,
})

describe('domain knowledge chip state', () => {
  it('reports the four states from the bridge summary without guessing', () => {
    expect(knowledgeChipState(summary({ insightCount: 12 }), '', true)).toBe('on')
    expect(knowledgeChipState(summary({ insightCount: 12 }), '', false)).toBe('off')
    expect(knowledgeChipState(summary(), '', true)).toBe('pending')
    expect(knowledgeChipState(undefined, '', true)).toBe('pending')
    expect(knowledgeChipState(summary({ ready: false, degradedReason: 'KNOWLEDGE_DISABLED' }), '', true)).toBe('unavailable')
    expect(knowledgeChipState(summary({ insightCount: 12 }), '网络错误', true)).toBe('unavailable')
  })

  it('maps degraded reasons and passes unknown codes through verbatim', () => {
    expect(knowledgeReasonText(null)).toBe('')
    expect(knowledgeReasonText('KNOWLEDGE_DISABLED')).toBe('领域知识插件未启用。')
    expect(knowledgeReasonText('SOME_NEW_CODE')).toBe('SOME_NEW_CODE')
  })

  it('never shows stuck 抽取中 (0/4) when all ingest jobs are failed or paused, and surfaces degradedReason honestly', () => {
    const makeJob = (index: number, patch: Partial<IngestJob>): IngestJob => ({
      sourceId: `paper-${index}`,
      title: `Paper ${index}`,
      stage: 'failed',
      parseDone: false,
      deriveDone: false,
      embedDone: false,
      condenseDone: false,
      condenseStatus: 'pending',
      ...patch,
    })

    // 1. All 4 jobs failed -> must NOT show 抽取中 (0/4); shows unavailable + honest failure reason
    const failedIngest: IngestSnapshot = {
      running: false,
      paused: false,
      done: 0,
      total: 4,
      jobs: [1, 2, 3, 4].map(i => makeJob(i, { stage: 'failed', errorCode: 'MINERU_FAILED' })),
    }
    const failedDisplay = deriveKnowledgeDisplay({
      summary: summary({ ready: true, insightCount: 0, degradedReason: null }),
      error: '',
      contextError: '',
      effective: true,
      ingest: failedIngest,
    })
    expect(failedDisplay.state).toBe('unavailable')
    expect(failedDisplay.progress).toBeUndefined()
    expect(failedDisplay.reason).toContain('MINERU_FAILED')
    expect(
      composerKnowledgeLabel({
        state: failedDisplay.state,
        enabled: true,
        followsDefault: true,
        ...(failedDisplay.progress ? { progress: failedDisplay.progress } : {}),
      }),
    ).not.toContain('抽取中')

    // 2. Queue paused with queued jobs -> must NOT show 抽取中 (0/4); shows idle pending + paused reason
    const pausedIngest: IngestSnapshot = {
      running: false,
      paused: true,
      done: 0,
      total: 4,
      jobs: [1, 2, 3, 4].map(i => makeJob(i, { stage: 'queued' })),
    }
    const pausedDisplay = deriveKnowledgeDisplay({
      summary: summary({ ready: true, insightCount: 0, degradedReason: null }),
      error: '',
      contextError: '',
      effective: true,
      ingest: pausedIngest,
    })
    expect(pausedDisplay.state).toBe('pending')
    expect(pausedDisplay.progress).toBeUndefined()
    expect(pausedDisplay.reason).toContain('暂停')
    expect(
      composerKnowledgeLabel({
        state: pausedDisplay.state,
        enabled: true,
        followsDefault: true,
        ...(pausedDisplay.progress ? { progress: pausedDisplay.progress } : {}),
      }),
    ).toBe('领域知识 · 待抽取')

    // 3. summary.ready === true with non-empty degradedReason and 0 insights -> unavailable + degradedReason surfaced
    const degradedSummaryDisplay = deriveKnowledgeDisplay({
      summary: summary({ ready: true, insightCount: 0, degradedReason: 'KNOWLEDGE_LLM_UNAVAILABLE' }),
      error: '',
      contextError: '',
      effective: true,
      ingest: undefined,
    })
    expect(degradedSummaryDisplay.state).toBe('unavailable')
    expect(degradedSummaryDisplay.progress).toBeUndefined()
    expect(degradedSummaryDisplay.reason).toBe('没有可用的模型，领域知识暂时无法抽取。')

    // 4. Job condenseStatus === 'degraded' -> unavailable + condenseReason surfaced
    const degradedJobsIngest: IngestSnapshot = {
      running: false,
      paused: false,
      done: 2,
      total: 2,
      jobs: [1, 2].map(i =>
        makeJob(i, { stage: 'degraded', condenseStatus: 'degraded', condenseReason: 'MISSING_CREDENTIAL' }),
      ),
    }
    const degradedJobsDisplay = deriveKnowledgeDisplay({
      summary: summary({ ready: true, insightCount: 0, degradedReason: null }),
      error: '',
      contextError: '',
      effective: true,
      ingest: degradedJobsIngest,
    })
    expect(degradedJobsDisplay.state).toBe('unavailable')
    expect(degradedJobsDisplay.progress).toBeUndefined()
    expect(degradedJobsDisplay.reason).toBe('缺少模型凭据，领域知识暂时无法抽取。')

    // 5. Actively running (not paused, active stage) -> shows real progress
    const activeIngest: IngestSnapshot = {
      running: true,
      paused: false,
      done: 1,
      total: 4,
      jobs: [
        makeJob(1, { stage: 'ready', parseDone: true, deriveDone: true, embedDone: true, condenseDone: true, condenseStatus: 'done' }),
        makeJob(2, { stage: 'condensing' }),
        makeJob(3, { stage: 'parsing' }),
        makeJob(4, { stage: 'queued' }),
      ],
    }
    const activeDisplay = deriveKnowledgeDisplay({
      summary: summary({ ready: true, insightCount: 0, degradedReason: null }),
      error: '',
      contextError: '',
      effective: true,
      ingest: activeIngest,
    })
    expect(activeDisplay.state).toBe('pending')
    expect(activeDisplay.progress).toEqual({ done: 1, total: 4 })
    expect(
      composerKnowledgeLabel({
        state: activeDisplay.state,
        enabled: true,
        followsDefault: true,
        ...(activeDisplay.progress ? { progress: activeDisplay.progress } : {}),
      }),
    ).toBe('领域知识 · 抽取中 (1/4)')

    // 6. insightCount > 0 -> real ready state regardless of failed ingest jobs
    const readyDisplay = deriveKnowledgeDisplay({
      summary: summary({ ready: true, insightCount: 7, degradedReason: null }),
      error: '',
      contextError: '',
      effective: true,
      ingest: failedIngest,
    })
    expect(readyDisplay.state).toBe('on')
    expect(readyDisplay.progress).toBeUndefined()
    expect(
      composerKnowledgeLabel({
        state: readyDisplay.state,
        enabled: true,
        followsDefault: true,
        insightCount: 7,
      }),
    ).toBe('领域知识 · 已开启（已积累 7 条知识要点）')
  })

  it('surfaces live background distillation progress on the outer chip and immediate click feedback', () => {
    expect(knowledgeDistillFeedback({ status: 'started', topicId: 't1' })).toEqual({
      tone: 'info',
      text: '已开始后台蒸馏，可继续对话，完成后自动更新。',
    })
    expect(knowledgeDistillFeedback({ status: 'running', topicId: 't1' })).toEqual({
      tone: 'info',
      text: '后台蒸馏正在进行中，可继续对话，完成后自动更新。',
    })
    expect(knowledgeDistillFeedback({ status: 'idle', topicId: 't1' })).toEqual({
      tone: 'info',
      text: '当前暂无可蒸馏的论文贡献卡。',
    })
    expect(knowledgeDistillFeedback({ status: 'degraded', topicId: 't1', reason: 'MISSING_CREDENTIAL' })).toEqual({
      tone: 'warning',
      text: '缺少模型凭据，领域知识暂时无法抽取。',
    })

    // Outer chip shows live step progress even when existing insights are already loaded (`state: 'on'`).
    expect(
      composerKnowledgeLabel({
        state: 'on',
        enabled: true,
        followsDefault: true,
        insightCount: 10,
        distilling: true,
        distillProgress: { stage: 'preparing', step: 1, totalSteps: 3, label: '归拢 4 篇贡献卡' },
      }),
    ).toBe('领域知识 · 蒸馏中 (1/3)')
    expect(
      composerKnowledgeLabel({
        state: 'pending',
        enabled: true,
        followsDefault: true,
        distilling: true,
        distillProgress: { stage: 'distilling', step: 2, totalSteps: 3, label: '强模型提炼洞察与脉络' },
      }),
    ).toBe('领域知识 · 蒸馏中 (2/3)')
    expect(
      composerKnowledgeLabel({
        state: 'on',
        enabled: true,
        followsDefault: true,
        insightCount: 10,
        distilling: true,
        distillProgress: {
          stage: 'checking',
          step: 3,
          totalSteps: 3,
          checkedCount: 2,
          checkTotal: 6,
          label: '反证核查 2/6',
        },
      }),
    ).toBe('领域知识 · 蒸馏中 (3/3 · 核查 2/6)')

    // When turned off manually, outer chip keeps `关` rather than confusingly showing `蒸馏中`.
    expect(
      composerKnowledgeLabel({
        state: 'off',
        enabled: false,
        followsDefault: false,
        distilling: true,
        distillProgress: { stage: 'distilling', step: 2, totalSteps: 3, label: '强模型提炼洞察与脉络' },
      }),
    ).toBe('领域知识 · 关')

    // Monotonic progress bar percentages across the 3 stages.
    const p1 = composerKnowledgeDistillPercent({ stage: 'preparing', step: 1, totalSteps: 3, label: '归拢' })
    const p2 = composerKnowledgeDistillPercent({ stage: 'distilling', step: 2, totalSteps: 3, label: '提炼' })
    const p3Start = composerKnowledgeDistillPercent({
      stage: 'checking',
      step: 3,
      totalSteps: 3,
      checkedCount: 0,
      checkTotal: 4,
      label: '核查 0/4',
    })
    const p3End = composerKnowledgeDistillPercent({
      stage: 'checking',
      step: 3,
      totalSteps: 3,
      checkedCount: 4,
      checkTotal: 4,
      label: '核查 4/4',
    })
    expect(p1).toBeLessThan(p2)
    expect(p2).toBeLessThan(p3Start)
    expect(p3Start).toBeLessThan(p3End)
    expect(p3End).toBeLessThanOrEqual(100)
  })
})

describe('domain knowledge model options', () => {
  const catalog: BridgeModelCatalog = {
    default: { provider: 'deepseek-official', model: 'chat' },
    routableProviders: ['deepseek-official', 'gateway'],
    groups: [
      { id: 'hidden', name: 'Hidden', models: [{ id: 'x', name: 'X' }] },
      { id: 'gateway', name: 'Custom', models: [{ id: 'pro', name: 'Pro' }] },
      { id: 'deepseek-official', name: 'DeepSeek', models: [
        { id: 'chat', name: 'V4', reasoning: { efforts: [{ id: 'high', name: '高' }, { id: 'max', name: '最高' }] } },
        { id: 'flash', name: 'Flash' },
      ] },
      { id: 'deepseek-account', name: '账号', models: [] },
    ],
  }

  it('keeps only routable providers, orders DeepSeek first and carries reasoning efforts', () => {
    const options = knowledgeModelOptions(catalog)!
    expect(options.map(option => option.label)).toEqual(['DeepSeek · V4', 'DeepSeek · Flash', 'Custom · Pro'])
    expect(options[0]).toMatchObject({ provider: 'deepseek-official', model: 'chat' })
    expect(options[0]?.id).toBe(JSON.stringify(['deepseek-official', 'chat']))
    expect(options[0]?.efforts).toEqual([{ id: 'high', label: '高' }, { id: 'max', label: '最高' }])
    expect(options[1]?.efforts).toBeUndefined()
  })

  it('returns undefined while the host catalog is unavailable', () => {
    expect(knowledgeModelOptions(null)).toBeUndefined()
  })
})
