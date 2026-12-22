import type { ManuscriptSelection, ObjectDetail, ObjectDetailFile } from '@werden-science/dsh-contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadSnapshotFile, matchesManuscript, saveFindingGroups } from '../src/client/object-detail-actions.ts'
import { readingPosition, rememberReading, resumeReading, type ObjectReadingMemory } from '../src/client/object-detail.ts'

const text = '计划：比较 A、B。'
const file = {
  name: 'draft.tex', size: 27, fileId: 'file-key', sha256: 'a'.repeat(64),
  format: 'tex', text, address: 'werden:file/object-preview/one/version-1/draft.tex',
} satisfies ObjectDetailFile
const manuscript: ObjectDetail<'manuscript'> = {
  topicId: 'topic', kind: 'manuscript', objectId: 'one', address: 'werden:manuscript/one', snapshotKey: 'signed',
  title: '论文草稿', sharedTopicCount: 1, role: 'primary', currentVersion: 2, version: 1, source: 'version', draftRevision: 4,
  versions: [1, 2], files: [], anchors: [], degraded: true, capabilities: { freeze: false, rollback: false },
  fileIndex: [{ name: file.name, size: file.size, format: 'tex', fileId: file.fileId, state: 'available' }],
}
const selection: ManuscriptSelection = {
  topicId: manuscript.topicId, objectId: manuscript.objectId, source: 'version', version: 1, draftRevision: 4,
  fileId: file.fileId, snapshotKey: 'signed', sha256: file.sha256, start: 3, end: 5, quote: '比较',
}
afterEach(() => { vi.unstubAllGlobals() })

describe('Reading positions and navigation across snapshot boundaries', () => {
  it('only restores expanded records, scroll position and staged file in the same session, placement and edition', () => {
    const memory: ObjectReadingMemory = new Map()
    const identity = readingPosition(manuscript, 'session-a')
    const state = { stageId: 'draft', fileAddress: file.address, scrollTop: 143, expandedIds: ['question:a'], visible: 120 }
    rememberReading(memory, identity, state)
    expect(resumeReading(memory, identity)).toEqual(state)
    expect(resumeReading(memory, readingPosition(manuscript, 'session-b'))).toEqual({})
    expect(resumeReading(memory, readingPosition({ ...manuscript, topicId: 'other' }, 'session-a'))).toEqual({})
    const second = readingPosition({ ...manuscript, version: 2 }, 'session-a')
    expect(resumeReading(memory, second)).toEqual({ stageId: 'draft' })
    rememberReading(memory, second, { fileAddress: 'new-file' })
    expect(resumeReading(memory, identity)).toEqual({ stageId: 'draft' })
    expect(resumeReading(memory, readingPosition({ ...manuscript, role: 'shared' }, 'session-a'))).toEqual({ stageId: 'draft' })
  })

  it('resolves a deferred file by key only, without a generic reader or a draft fallback', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(file))
      .mockResolvedValueOnce(Response.json({ ...file, fileId: 'other' }))
      .mockResolvedValueOnce(Response.json({ code: 'VERSION_CONFLICT' }, { status: 409 }))
    vi.stubGlobal('fetch', fetch)
    const ac = new AbortController()
    await expect(loadSnapshotFile(manuscript, file.fileId, ac.signal)).resolves.toEqual(file)
    expect(fetch).toHaveBeenCalledWith('/werden/api/objects/one/preview?topicId=topic&kind=manuscript&snapshotKey=signed&fileId=file-key&version=1',
      expect.objectContaining({ credentials: 'same-origin', method: 'GET', signal: ac.signal }))
    await expect(loadSnapshotFile(manuscript, file.fileId, ac.signal)).rejects.toThrow('不匹配')
    await expect(loadSnapshotFile(manuscript, file.fileId, ac.signal)).rejects.toMatchObject({ status: 409 })
    await expect(loadSnapshotFile(manuscript, 'other', ac.signal)).rejects.toThrow('清单')
    ac.abort()
    await expect(loadSnapshotFile(manuscript, file.fileId, ac.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('rejects stale or mismatched source offsets and does not treat PDF selections as source text', () => {
    expect(matchesManuscript(manuscript, selection)).toBe(true)
    const inline: ObjectDetail<'manuscript'> = { ...manuscript, files: [file], fileIndex: [{ ...file, state: 'inline' }] }
    expect(matchesManuscript(inline, selection)).toBe(true)
    for (const change of [{ quote: '测试' }, { start: 2 }, { version: 2 }, { draftRevision: 8 }, { topicId: 'other' },
      { objectId: 'other' }, { fileId: 'other' }, { snapshotKey: 'other' }, { sha256: 'b'.repeat(64) }]) {
      expect(matchesManuscript(inline, { ...selection, ...change })).toBe(false)
    }
    expect(matchesManuscript({ ...inline, fileIndex: [{ ...file, format: 'pdf', state: 'inline' }] }, selection)).toBe(false)
  })

  it('uses the report route only for the current writable experiment and distinguishes pending from applied', async () => {
    const detail: ObjectDetail<'experiment'> = {
      ...manuscript, kind: 'experiment', document: undefined, source: 'draft', version: 0, address: 'werden:experiment/one',
      report: { editable: true, layoutHash: 'd'.repeat(64), groups: [], candidates: [] },
    }
    const groups = [{ id: 'a', heading: '同条件对照', refs: [{ kind: 'resultTable', objectId: 'one', itemId: 'result', sha256: file.sha256 }] }] as const
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ status: 'pending', draftRevision: 4, decisionId: 'dec' }))
      .mockResolvedValueOnce(Response.json({ status: 'applied', draftRevision: 5 }))
      .mockResolvedValueOnce(Response.json({ status: 'applied', draftRevision: 4 }))
      .mockResolvedValueOnce(Response.json({ code: 'VERSION_CONFLICT' }, { status: 409 }))
    vi.stubGlobal('fetch', fetch)
    const ac = new AbortController()
    const save = (target: ObjectDetail = detail) => saveFindingGroups(target, 's', groups, ac.signal)
    await expect(save()).resolves.toMatchObject({ status: 'pending', decisionId: 'dec' })
    expect(fetch).toHaveBeenCalledWith('/werden/api/objects/one/report-layout?topicId=topic', expect.objectContaining({ method: 'POST', signal: ac.signal }))
    expect(JSON.parse(fetch.mock.calls[0]![1].body)).toEqual({ sessionId: 's', expectedRevision: 4, layoutHash: detail.report!.layoutHash, groups })
    await expect(save()).resolves.toMatchObject({ status: 'applied', draftRevision: 5 })
    await expect(save()).rejects.toThrow('核实编排结果')
    await expect(save()).rejects.toMatchObject({ status: 409 })
    await expect(save({ ...detail, role: 'shared' })).rejects.toThrow('不允许')
    await expect(save({ ...detail, source: 'version', version: 1 })).rejects.toThrow('不允许')
    expect(fetch).toHaveBeenCalledTimes(4)
  })
})
