import { describe, expect, it } from 'vitest'
import {
  WORKING_DOC_ADDRESS_RE,
  WORKING_DOC_KINDS,
  isWorkingDocKind,
  parseWorkingDocAddress,
  workingDocAddress,
  workingDocKindLabel,
  type WorkingDocMeta,
} from '../src/index.ts'

const DOC_ID = '3f2a9a0d-1c2b-4d5e-8f90-abcdef012345'

describe('working document contracts', () => {
  it('round-trips a document address and rejects other shapes', () => {
    expect(workingDocAddress(DOC_ID)).toBe(`werden:doc/${DOC_ID}`)
    expect(parseWorkingDocAddress(`werden:doc/${DOC_ID}`)).toBe(DOC_ID)
    expect(WORKING_DOC_ADDRESS_RE.test(`werden:doc/${DOC_ID.toUpperCase()}`)).toBe(true)
    expect(parseWorkingDocAddress(`werden:doc/${DOC_ID.toUpperCase()}`)).toBe(DOC_ID)
    for (const bad of [
      'werden:doc/not-a-uuid',
      `werden:doc/${DOC_ID}/extra`,
      `werden:paper/${DOC_ID}`,
      `werden:file/working/${DOC_ID}`,
      '',
    ]) {
      expect(parseWorkingDocAddress(bad)).toBeUndefined()
    }
  })

  it('keeps the kind enum and labels in sync', () => {
    expect(WORKING_DOC_KINDS).toEqual(['derivation', 'note', 'log', 'state', 'card', 'file'])
    for (const kind of WORKING_DOC_KINDS) {
      expect(isWorkingDocKind(kind)).toBe(true)
      expect(workingDocKindLabel(kind).length).toBeGreaterThan(0)
    }
    expect(isWorkingDocKind('proof')).toBe(false)
    expect(isWorkingDocKind(undefined)).toBe(false)
  })

  it('describes a meta record without requiring the body', () => {
    const meta: WorkingDocMeta = {
      docId: DOC_ID,
      topicId: 'topic-1',
      kind: 'derivation',
      title: '引理 3 的完整推导',
      filename: 'derivation.md',
      revision: 2,
      state: 'active',
      pinned: true,
      origin: { sessionId: 'session-1', presetId: 'werden-math', turn: 4 },
      bytes: 120,
      lineCount: 8,
      updatedAt: 1,
    }
    expect(meta.linkedObjectId).toBeUndefined()
    expect(parseWorkingDocAddress(workingDocAddress(meta.docId))).toBe(meta.docId)
  })
})
