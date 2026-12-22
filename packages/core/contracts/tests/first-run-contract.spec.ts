import { expect, it } from 'vitest'
import {
  MINERU_OFFICIAL_API_KEY_URL,
  type BridgeFirstRunRecord,
  type BridgeFirstRunSummary,
  type BridgeToolProbeResult,
} from '../src/bridge.ts'

it('defines first-run record, summary, and tool probe contracts cleanly', () => {
  const summary: BridgeFirstRunSummary = {
    completed: false,
    deferred: false,
    lastStage: 'setup',
    completedAt: null,
    deferredAt: null,
    profileConfirmed: false,
  }
  const record: BridgeFirstRunRecord = {
    ...summary,
    profileStep: 'background',
    draftAnswers: {
      background: '博士二年级',
      fields: '机器学习与优化',
    },
    draftExtras: {
      summary: '关注实验消融与严谨复现',
    },
    confirmedAnswers: {},
    confirmedExtras: {},
    updatedAt: 1700000000000,
  }
  const probe: BridgeToolProbeResult = {
    ready: true,
    detail: 'Python 3.12 · 可用',
    latencyMs: 18,
  }

  expect(record.lastStage).toBe('setup')
  expect(record.draftAnswers.fields).toBe('机器学习与优化')
  expect(record.draftExtras.summary).toContain('消融')
  expect(probe.ready).toBe(true)
  expect(probe.detail).toContain('Python 3.12')
  expect(MINERU_OFFICIAL_API_KEY_URL).toBe('https://mineru.net/apiManage')
})
