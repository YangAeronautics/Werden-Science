import { describe, expect, it } from 'vitest'
import { surfaceDataFromSnapshot } from '../src/client/research-source.ts'

describe('first-run snapshot mapping', () => {
  it('maps snapshot.firstRun into ResearchSurfaceData.firstRunState', () => {
    const data = surfaceDataFromSnapshot({
      topics: [],
      nodes: [],
      edges: [],
      bindings: [],
      presets: [],
      firstRun: {
        completed: false,
        deferred: false,
        lastStage: 'showcase',
        completedAt: null,
        deferredAt: null,
        profileConfirmed: false,
      },
      cursor: 1,
    })

    expect(data?.firstRunState).toEqual({
      completed: false,
      deferred: false,
      lastStage: 'showcase',
      completedAt: null,
      deferredAt: null,
      profileConfirmed: false,
    })
  })

  it('omits firstRunState when snapshot.firstRun is absent or malformed', () => {
    const withoutFirstRun = surfaceDataFromSnapshot({
      topics: [],
      nodes: [],
      edges: [],
      bindings: [],
      presets: [],
      cursor: 2,
    })
    expect(withoutFirstRun?.firstRunState).toBeUndefined()

    const malformed = surfaceDataFromSnapshot({
      topics: [],
      nodes: [],
      edges: [],
      bindings: [],
      presets: [],
      firstRun: { completed: 'yes' },
      cursor: 3,
    })
    expect(malformed?.firstRunState).toBeUndefined()
  })
})
