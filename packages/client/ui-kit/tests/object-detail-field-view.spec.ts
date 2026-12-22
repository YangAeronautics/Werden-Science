// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import type { ObjectDetail, ObjectDocumentMap } from '@werden-science/dsh-contracts'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ObjectDetailViews } from '../src/client/object-detail-views.tsx'
import { abbreviateHash, formatIsoTimestamp, formatMetricNumber, inferTone } from '../src/client/object-detail-views/field-view.tsx'

const hashA = '54e88facbb9b131f37171fb56d24b2a764113993cd43ab4d734db7896b950cdb'
const hashB = 'c63a3311acd4c6504ded4c7020f22cca1322475ddb558653d9a5f979397230f7'
const na = { status: 'na', note: '' } as const

describe('Experiment & Figure right-sidebar structured presentation', () => {
  let host: HTMLElement
  let root: Root
  let ctx: Context

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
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
  })

  it('formats ISO timestamps, abbreviates SHA-256 digests, formats numbers, and infers semantic tones', () => {
    const formatted = formatIsoTimestamp('2026-12-13T17:37:50.358Z')
    expect(formatted.raw).toBe('2026-12-13T17:37:50.358Z')
    expect(formatted.display).not.toContain('T17:37:50.358Z')
    expect(formatted.display).toMatch(/\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2}/)

    expect(abbreviateHash(hashA)).toBe('54e88fac…950cdb')
    expect(formatMetricNumber(0)).toEqual({ display: '0', full: '0' })
    expect(formatMetricNumber(0.515625)).toEqual({ display: '0.515625', full: '0.515625' })
    expect(formatMetricNumber(0.3333333333333333).display).toBe('0.333333')

    expect(inferTone('已完成')).toBe('success')
    expect(inferTone('未通过')).toBe('destructive')
    expect(inferTone('警告')).toBe('warning')
    expect(inferTone('探索性实验')).toBe('info')
  })

  it('renders Experiment run metrics as KPI tiles, params as chips, artifacts as rows with copyable short SHA-256, and formatted time', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })

    const doc: ObjectDocumentMap['experiment'] = {
      schemaVersion: 1,
      protocol: {
        kind: 'exploratory',
        objective: 'ALGOLab H20 基线与时序注意力对比',
        variables: { independent: ['architecture'], dependent: ['best_val_acc'], controlled: ['seed=12345'] },
        baselines: [],
        successAndKillCriteria: { primaryMetric: 'best_val_acc', expectedDirection: 'higher', killThreshold: '低于 0.5' },
        lock: { locked: true, lockedAt: '2026-12-13T17:30:00.000Z', protocolHash: hashA, postLockAmendments: [] },
      },
      runs: [{
        runId: 'algolab-gpu-baseline',
        label: 'GPU Baseline',
        source: 'agent_run',
        role: 'baseline',
        status: 'completed',
        executedAt: '2026-12-13T17:37:50.358Z',
        parameters: { variant: 'baseline', epochs: 6, lr: 0.001 },
        seed: 12345,
        environment: { summary: 'ALGOLab 8×H20-3e (限单卡)' },
        rawArtifacts: [
          { label: 'run_config', pathOrDatasetId: 'draft/results/algolab-gpu-baseline-config.json', sha256: hashA },
          { label: 'run_summary', pathOrDatasetId: 'draft/results/algolab-gpu-baseline-summary.json', sha256: hashB },
        ],
        headlineMetrics: { final_val_acc: 0.515625, best_val_acc: 0.5625, peak_gpu_mem_mib: 67.3 },
      }],
      resultTables: [],
      repoRefs: [],
      evidenceChain: {
        evalIntegrityAudit: {
          overallStatus: 'pending',
          auditorAgentId: 'review',
          checks: { dataLeakage: na, metricSemantics: na, alignmentAndEdgeCases: na, formulaVsCode: na, conversionPenaltyChecks: [] },
        },
        finalVerdict: { status: 'pending', summary: '' },
        claims: [],
      },
    }

    const detail: ObjectDetail<'experiment'> = {
      objectId: 'exp-1',
      topicId: 't-1',
      kind: 'experiment',
      title: '视频理解实验',
      address: 'werden:experiment/exp-1',
      role: 'primary',
      sharedTopicCount: 1,
      currentVersion: 1,
      versions: [1],
      draftRevision: 2,
      version: 0,
      source: 'draft',
      anchors: [],
      files: [],
      degraded: false,
      capabilities: { freeze: false, rollback: false },
      document: doc,
    }

    await act(async () => {
      root.render(createElement(ObjectDetailViews, { detail, onOpenAddress: vi.fn() }))
    })

    // Switch to 运行与监控 tab and expand the run card
    const runsTab = [...host.querySelectorAll('button')].find(b => b.textContent?.includes('运行与监控'))!
    await act(async () => { runsTab.click() })

    const trigger = host.querySelector<HTMLButtonElement>('[data-reading-key]')!
    expect(trigger.textContent).toContain('algolab-gpu-baseline')
    expect(trigger.textContent).toContain('best_val_acc')
    expect(trigger.textContent).toContain('0.5625')
    if (trigger.getAttribute('aria-expanded') !== 'true') {
      await act(async () => { trigger.click() })
    }

    expect(host.querySelector('[data-slot="werden-metrics-grid"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="werden-params-chips"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="werden-artifact-list"]')).not.toBeNull()
    expect(host.textContent).not.toContain('2026-12-13T17:37:50.358Z')
    expect(host.textContent).not.toContain(hashA)
    expect(host.textContent).toContain('54e88fac…950cdb')

    const copyBtn = host.querySelector<HTMLButtonElement>('[data-slot="werden-hash-chip"] button')!
    await act(async () => { copyBtn.click() })
    expect(writeText).toHaveBeenCalledExactlyOnceWith(hashA)
  })
})
