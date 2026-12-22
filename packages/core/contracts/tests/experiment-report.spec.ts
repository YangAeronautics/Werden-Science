import { expect, it } from 'vitest'
import { parseExperimentReportLayout, parseExperimentReportRequest } from '../src/experiment-report.ts'

const ref = { kind: 'resultTable', objectId: 'a', itemId: '1', sha256: 'a'.repeat(64) }
const group = { id: 'finding-1', heading: '反例', refs: [ref] }
const request = { sessionId: 'topic-session', expectedRevision: 2, layoutHash: '3'.repeat(64), groups: [group] }

it('keeps client identifiers and server-issued evidence separate', () => {
  expect(parseExperimentReportRequest(request)).toEqual(request)
  const stored = { schemaVersion: 1, groups: [{ ...group, refs: [{ ...ref, revision: 1, captureId: '0'.repeat(64) }] }] }
  expect(parseExperimentReportLayout(stored)).toEqual(stored)
  expect(() => parseExperimentReportRequest({ ...request, groups: stored.groups })).toThrow()
  expect(() => parseExperimentReportLayout({ schemaVersion: 1, groups: [group] })).toThrow()
})

it('rejects approval spoofing, empty groups, duplicate or unbounded data and arbitrary file fields', () => {
  for (const extra of [
    { confirmedByUser: true }, { expectedRevision: -1 }, { sessionId: '' }, { layoutHash: 'wrong' },
    { groups: [] }, { groups: [group, group] }, { groups: [{ ...group, heading: ' ' }] },
    { groups: [{ ...group, captionOverride: 'x'.repeat(1201) }] },
    { groups: [{ ...group, refs: [ref, ref] }] }, { groups: [{ ...group, refs: [] }] },
    { groups: [{ ...group, refs: [{ ...ref, file: 'draft/raw.csv' }] }] },
    { groups: [{ ...group, refs: [{ ...ref, objectId: '../x' }] }] },
  ]) expect(() => parseExperimentReportRequest({ ...request, ...extra })).toThrow()
})
