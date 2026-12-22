import { describe, expect, it } from 'vitest'
import { mapLiveLibrarySnapshot } from '../src/client/snapshot-library-mapper.ts'

const snapshot = (hasPdf: unknown) => ({
  papers: [{ paperId: 'p1', title: 'Paper', authors: 'A', venue: 'ARXIV', year: 2024, stage: 'ready', topicIds: ['t1'], hasPdf }],
})

describe('snapshot library mapper: paper PDF availability', () => {
  it('carries a stored-PDF flag through to the workbench paper row', () => {
    const mapped = mapLiveLibrarySnapshot(snapshot(true))
    expect(mapped?.papers?.[0]?.hasPdf).toBe(true)
  })

  it('keeps an explicit false and never infers availability from the stage', () => {
    expect(mapLiveLibrarySnapshot(snapshot(false))?.papers?.[0]?.hasPdf).toBe(false)
    expect(mapLiveLibrarySnapshot(snapshot(undefined))?.papers?.[0]?.hasPdf).toBe(false)
    expect(mapLiveLibrarySnapshot(snapshot('yes'))?.papers?.[0]?.hasPdf).toBe(false)
  })
})
