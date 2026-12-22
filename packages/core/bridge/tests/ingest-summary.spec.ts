import { describe, expect, it } from 'vitest'
import { summarizeIngest } from '../src/ingest-and-engines.ts'

const job = (overrides: Record<string, unknown>) => ({
  jobId: 'j', sourceId: 's', title: 't', sourceKind: 'paper',
  stage: 'queued', parseDone: false, deriveDone: false, embedDone: false, condenseDone: false,
  priority: 0, attempts: 0, updatedAt: 0, ...overrides,
})

describe('ingest status summary', () => {
  it('counts a settled degraded job as done while keeping the stages separable', () => {
    const summary = summarizeIngest([
      job({ stage: 'degraded', parseDone: true, embedDone: false }),
      job({ stage: 'degraded', parseDone: true, embedDone: false }),
      job({ stage: 'ready', parseDone: true, embedDone: true }),
      job({ stage: 'failed', parseDone: true, embedDone: false }),
      job({ stage: 'parsing', parseDone: false }),
    ] as never)
    expect(summary).toEqual({ done: 3, degradedJobs: 2, parseCompleted: 4, embedCompleted: 1 })
  })

  it('never counts a failed or queued job as done', () => {
    expect(summarizeIngest([
      job({ stage: 'failed', parseDone: true }),
      job({ stage: 'queued' }),
      job({ stage: 'embedding', parseDone: true }),
    ] as never)).toEqual({ done: 0, degradedJobs: 0, parseCompleted: 2, embedCompleted: 0 })
  })
})
