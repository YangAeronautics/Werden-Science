import { describe, expect, it } from 'vitest'
import { reparseGuard } from '../src/auto-organizer.ts'

const job = (sourceId: string, stage: string) => ({ sourceId, stage }) as never
const status = (paused: boolean, jobs: readonly unknown[]) => ({ paused, jobs }) as never

describe('explicit re-parse guard', () => {
  it('allows a settled job and refuses a missing one', () => {
    expect(reparseGuard(status(false, [job('p1', 'ready')]), 'p1')).toBeNull()
    expect(reparseGuard(status(false, [job('p1', 'ready')]), 'gone')).toBe('missing')
  })

  it('refuses while the queue is paused or that source is mid-flight', () => {
    expect(reparseGuard(status(true, [job('p1', 'ready')]), 'p1')).toBe('paused')
    for (const stage of ['parsing', 'deriving', 'embedding', 'condensing']) {
      expect(reparseGuard(status(false, [job('p1', stage)]), 'p1')).toBe('busy')
    }
    for (const stage of ['queued', 'ready', 'degraded', 'failed', 'paused']) {
      expect(reparseGuard(status(false, [job('p1', stage)]), 'p1')).toBeNull()
    }
  })
})
