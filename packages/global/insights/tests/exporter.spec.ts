import { describe, expect, it } from 'vitest'
import { anonymousDiagnostics, renderAnonymousDiagnostics } from '../src/exporter.ts'
import type { TraceDetail } from '../src/telemetry-store.ts'

describe('strong-anonymous engineering exports', () => {
  it('does not serialize research material, paths, identifiers, times, and unknown labels even from metadata', () => {
    const privateText = 'RESEARCH_TITLE_UNPUBLISHED'
    const trace = {
      traceId: privateText, sessionId: privateText, rootSessionId: privateText, topicId: privateText,
      presetId: privateText, startedAt: '2026-10-03T00:00:00.000Z',
      steps: [
        { stepNo: 1, kind: 'user', payload: privateText },
        { stepNo: 2, kind: 'reasoning', payload: privateText },
        { stepNo: 3, kind: 'tool_call', toolName: privateText, summary: privateText, payload: privateText },
        { stepNo: 4, kind: 'tool_result', toolName: privateText, errorCode: privateText, durationMs: 12, degraded: true, degradedReason: privateText },
        { stepNo: 5, kind: 'tool_result', toolName: 'werden_paper_import', errorCode: 'INVALID_ARGS' },
      ],
      signals: [{ kind: 'TOOL_DEGRADED', severity: privateText, scoreDelta: 2, metadata: privateText },
        { kind: privateText, severity: privateText, scoreDelta: 2 }],
    } as TraceDetail
    const bundle = anonymousDiagnostics([trace], true)
    expect(bundle.traces[0]?.steps.map(s => s.tool)).toEqual(['custom-tool-1', 'custom-tool-1', 'werden_paper_import'])
    for (const format of ['jsonl', 'markdown'] as const) {
      const out = renderAnonymousDiagnostics(bundle, format)
      expect(out).toContain('TOOL_DEGRADED')
      expect(out).toContain('OTHER_ERROR')
      expect(out).toContain('INVALID_ARGS')
      expect(out).not.toContain(privateText)
      expect(out).not.toContain('2026-10-03')
    }
  })
})
