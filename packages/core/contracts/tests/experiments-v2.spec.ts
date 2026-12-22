import { describe, expect, it } from 'vitest'
import {
  ACCURACY_COMPARABILITY_GATES,
  BUILTIN_METRIC_REGISTRY,
  EFFICIENCY_COMPARABILITY_GATES,
  canonicalizeMetricValue,
  computeCompareKey,
  computeMetricCompareOutcome,
  evaluateExperimentComparability,
  findMetricRegistryEntry,
  type ComparabilityTarget,
  type MetricDerivationInfo,
} from '../src/experiments-v2.ts'

function makeTarget(overrides: Partial<ComparabilityTarget> = {}): ComparabilityTarget {
  return {
    dataset: 'Replica',
    split: '8-scene avg',
    modality: 'RGB-D',
    hardware: '1x RTX 4090',
    resolution: '1200x680',
    metricKey: 'psnr',
    canonicalUnit: 'dB',
    evidenceStatus: 'live',
    hasEvidence: true,
    ...overrides,
  }
}

describe('experiments-v2 contracts', () => {
  it('registers standard accuracy, efficiency and neutral metrics with definitions and unit rules', () => {
    const keys = BUILTIN_METRIC_REGISTRY.map(m => m.metricKey)
    expect(keys).toEqual(
      expect.arrayContaining([
        'psnr',
        'ssim',
        'lpips',
        'iou',
        'dice',
        'accuracy',
        'f1',
        'map',
        'ate_rmse',
        'fps',
        'latency',
        'memory',
        'params',
      ]),
    )

    expect(findMetricRegistryEntry('ATE RMSE')?.metricKey).toBe('ate_rmse')
    expect(findMetricRegistryEntry('mIoU')?.metricKey).toBe('iou')
    expect(findMetricRegistryEntry('VRAM')?.category).toBe('efficiency')
    expect(findMetricRegistryEntry('Params')?.category).toBe('neutral')
  })

  it('canonicalizes known units and refuses invalid unit conversion on SSIM/LPIPS', () => {
    const ate = findMetricRegistryEntry('ate_rmse')
    expect(canonicalizeMetricValue(0.12, 'm', ate)).toEqual({
      canonicalValue: 12,
      canonicalUnit: 'cm',
      converted: true,
      unitCompatible: true,
    })
    expect(canonicalizeMetricValue(4.2, 'mm', ate)).toEqual({
      canonicalValue: 0.42,
      canonicalUnit: 'cm',
      converted: true,
      unitCompatible: true,
    })

    const latency = findMetricRegistryEntry('latency')
    expect(canonicalizeMetricValue(0.05, 's', latency).canonicalValue).toBe(50)

    const mem = findMetricRegistryEntry('memory')
    expect(canonicalizeMetricValue(2048, 'MB', mem).canonicalValue).toBe(2.048)

    const ssim = findMetricRegistryEntry('ssim')
    expect(canonicalizeMetricValue(92, '%', ssim)).toEqual({
      canonicalValue: 92,
      canonicalUnit: '%',
      converted: false,
      unitCompatible: false,
    })

    expect(canonicalizeMetricValue(1.5, 'custom_u', undefined)).toEqual({
      canonicalValue: 1.5,
      canonicalUnit: 'custom_u',
      converted: false,
      unitCompatible: true,
    })
  })

  it('enforces 5 hard gates for accuracy metrics while warning on hardware differences', () => {
    const left = makeTarget({ hardware: '1x RTX 4090' })
    const right = makeTarget({ hardware: '1x RTX 3090' })
    const res = evaluateExperimentComparability(left, right, 'accuracy')
    expect(res.requiredGates).toEqual(ACCURACY_COMPARABILITY_GATES)
    expect(res.status).toBe('comparable_with_warning')
    expect(res.canComputeDelta).toBe(true)
    expect(res.mismatches).toEqual([])
    expect(res.warnings.map(w => w.gate)).toEqual(['hardware'])

    const missingSplit = evaluateExperimentComparability(
      makeTarget({ split: '' }),
      makeTarget(),
      'accuracy',
    )
    expect(missingSplit.status).toBe('not_comparable')
    expect(missingSplit.canComputeDelta).toBe(false)
    expect(missingSplit.mismatches.map(m => m.gate)).toContain('split')

    const staleEvidence = evaluateExperimentComparability(
      makeTarget({ evidenceStatus: 'stale' }),
      makeTarget(),
      'accuracy',
    )
    expect(staleEvidence.status).toBe('not_comparable')
    expect(staleEvidence.canComputeDelta).toBe(false)
    expect(staleEvidence.mismatches.map(m => m.gate)).toContain('hard_evidence')
  })

  it('enforces 6 hard gates (including hardware) for efficiency metrics', () => {
    const diffHw = evaluateExperimentComparability(
      makeTarget({ metricKey: 'fps', canonicalUnit: 'FPS', hardware: '1x RTX 4090' }),
      makeTarget({ metricKey: 'fps', canonicalUnit: 'FPS', hardware: '1x A100' }),
      'efficiency',
    )
    expect(diffHw.requiredGates).toEqual(EFFICIENCY_COMPARABILITY_GATES)
    expect(diffHw.status).toBe('not_comparable')
    expect(diffHw.canComputeDelta).toBe(false)
    expect(diffHw.mismatches.map(m => m.gate)).toEqual(['hardware'])

    const missingHw = evaluateExperimentComparability(
      makeTarget({ metricKey: 'latency', canonicalUnit: 'ms', hardware: '' }),
      makeTarget({ metricKey: 'latency', canonicalUnit: 'ms', hardware: '1x RTX 4090' }),
      'efficiency',
    )
    expect(missingHw.canComputeDelta).toBe(false)
    expect(missingHw.mismatches.map(m => m.gate)).toEqual(['hardware'])

    const sameHw = evaluateExperimentComparability(
      makeTarget({ metricKey: 'fps', canonicalUnit: 'FPS', hardware: '1x RTX 4090', isManualOurs: true, hasEvidence: false, evidenceStatus: 'unanchored' }),
      makeTarget({ metricKey: 'fps', canonicalUnit: 'FPS', hardware: '1x RTX 4090' }),
      'efficiency',
    )
    expect(sameHw.status).toBe('comparable')
    expect(sameHw.canComputeDelta).toBe(true)
  })

  it('never marks neutral metrics as win/loss and distinguishes paper_explicit vs general_knowledge derivation', () => {
    expect(computeCompareKey(' Replica ', '8-Scene  Avg', 'RGB-D')).toBe('replica|8-scene avg|rgb-d')
    expect(computeMetricCompareOutcome(2.5, 'higher_better', 'accuracy')).toBe('win')
    expect(computeMetricCompareOutcome(-0.5, 'lower_better', 'accuracy')).toBe('win')
    expect(computeMetricCompareOutcome(12, 'higher_better', 'neutral')).toBe('neutral')
    expect(computeMetricCompareOutcome(0, 'higher_better', 'accuracy')).toBe('tie')

    const paperExplicit: MetricDerivationInfo = {
      source: 'paper_explicit',
      zhSummary: '按官方 Replica 评估脚本在 8 场景上取等权均值。',
      evalProtocol: 'official Replica RGB-D eval',
      evidenceSentenceIds: ['s-eval-1'],
    }
    const generalRef: MetricDerivationInfo = {
      source: 'general_knowledge',
      zhSummary: findMetricRegistryEntry('psnr')!.generalDefinitionZh,
      formula: findMetricRegistryEntry('psnr')!.generalFormula,
    }
    expect(paperExplicit.source).toBe('paper_explicit')
    expect(generalRef.source).toBe('general_knowledge')
  })
})
