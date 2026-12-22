import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { handleInsights, noteInsightInteraction } from '../src/insights.ts'

const id = '4aeb76d2-df57-4c09-95ae-db5b37cde090'
const signal = new AbortController().signal
const body = (data: Record<string, unknown> = {}) => async () => data

describe('owner insights bridge', () => {
  it('bounds detail read, scopes feedback to a known completed turn, and propagates queue refusal', async () => {
    const ctx = new Context()
    const interaction = vi.fn(async () => false)
    const getTrace = vi.fn(() => ({ traceId: id, sessionId: 'bound', rootSessionId: 'root', totalSteps: 120, steps: [{ stepNo: 40 }] }))
    const hasTurn = vi.fn((_id: string, n: number) => n === 2)
    const listTraces = vi.fn(() => [])
    ctx.provide('werdenInsights' as never, { getTrace, interaction, hasTurn, listTraces } as never)
    const request = (route: string, method: string, q = '', data?: Record<string, unknown>) =>
      handleInsights(ctx, route, method, new URLSearchParams(q), body(data), signal)
    try {
      expect(await request(`insights/traces/${id}`, 'GET')).toMatchObject({ nextStep: 40 })
      expect(getTrace).toHaveBeenCalledWith(id, { afterStep: 0, limit: 40 })
      expect(listTraces).toHaveBeenCalledWith({ rootSessionId: 'root', limit: 100 })
      await expect(request('insights/feedback', 'POST', '', { traceId: id, turn: 3, rating: 'down' })).rejects.toMatchObject({ status: 404 })
      await expect(request('insights/feedback', 'POST', '', { traceId: id, turn: 2, rating: 'down', tag: 'citation' })).rejects.toMatchObject({ status: 503 })
      expect(interaction).toHaveBeenCalledOnce()
      expect(interaction).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'bound', turn: 2, kind: 'feedback-down', tag: 'citation' }))
      interaction.mockResolvedValueOnce(true)
      expect(await request('insights/feedback', 'POST', '', { traceId: id, turn: 2, rating: 'up' })).toEqual({ accepted: true })
    } finally { await ctx.fiber.dispose() }
  })

  it('validates settings and requires explicit confirmation before clearing', async () => {
    const ctx = new Context()
    const updateSettings = vi.fn(() => ({ captureEnabled: false }))
    const clearTraces = vi.fn(() => ({ deleted: 1 }))
    ctx.provide('werdenInsights' as never, { updateSettings, clearTraces, health: () => ({ issueCount: 0 }) } as never)
    const route = (path: string, method: string, data: Record<string, unknown>) => handleInsights(ctx, path, method, new URLSearchParams(), body(data), signal)
    try {
      await expect(route('insights/settings', 'PUT', { enabled: true })).rejects.toMatchObject({ status: 400 })
      await expect(route('insights/settings', 'PUT', { toolPayloadBytes: 16385 })).rejects.toMatchObject({ status: 400 })
      expect(await route('insights/settings', 'PUT', { captureEnabled: false, retentionDays: 30 })).toMatchObject({ settings: { captureEnabled: false } })
      expect(updateSettings).toHaveBeenCalledExactlyOnceWith({ captureEnabled: false, retentionDays: 30 })
      await expect(route('insights/clear', 'POST', { confirm: 'yes' })).rejects.toMatchObject({ status: 400 })
      expect(clearTraces).not.toHaveBeenCalled()
      expect(await route('insights/clear', 'POST', { confirm: true })).toEqual({ deleted: 1 })
    } finally { await ctx.fiber.dispose() }
  })

  it('defaults to disabled and exposes only bounded review receipts of known traces', async () => {
    const ctx = new Context()
    const listSuggestions = vi.fn(() => [{ suggestionId: id }])
    const review = vi.fn(async () => ({ state: 'completed', accepted: 2, internalPrompt: 'private' }))
    const getTrace = vi.fn((traceId: string) => traceId === id ? { rootSessionId: 'tracked-root' } : undefined)
    let enabled = false
    const setAnalysisEnabled = vi.fn(async (value: boolean) => { enabled = value; return enabled })
    const service = { get analysisEnabled() { return enabled }, setAnalysisEnabled, listSuggestions, review, getTrace }
    ctx.provide('werdenInsights' as never, service as never)
    const route = (path: string, method = 'GET', data?: Record<string, unknown>) => handleInsights(ctx, path, method, new URLSearchParams(), body(data), signal)
    try {
      expect(await route('insights/suggestions')).toEqual({ enabled: false, items: [] })
      await expect(route('insights/review', 'POST', { scope: 'macro' })).rejects.toMatchObject({ code: 'INSIGHTS_ANALYSIS_DISABLED' })
      expect(listSuggestions).not.toHaveBeenCalled()
      expect(review).not.toHaveBeenCalled()
      await expect(route('insights/analysis-settings', 'PUT', { enabled: 'true' })).rejects.toMatchObject({ status: 400 })
      await expect(route('insights/analysis-settings', 'PUT', { enabled: true, scope: 'macro' })).rejects.toMatchObject({ status: 400 })
      expect(setAnalysisEnabled).not.toHaveBeenCalled()
      expect(await route('insights/analysis-settings', 'PUT', { enabled: true })).toEqual({ enabled: true })
      expect(setAnalysisEnabled).toHaveBeenCalledExactlyOnceWith(true)
      expect(await route('insights/suggestions')).toEqual({ enabled: true, items: [{ suggestionId: id }] })
      await expect(route('insights/review', 'POST', { scope: 'macro', traceId: id })).rejects.toMatchObject({ status: 400 })
      await expect(route('insights/review', 'POST', { scope: 'micro', root: 'arbitrary' })).rejects.toMatchObject({ status: 400 })
      await expect(route('insights/review', 'POST', { scope: 'micro', traceId: 'de44e615-a80d-421a-9f07-814f9f47546c' })).rejects.toMatchObject({ status: 404 })
      expect(await route('insights/review', 'POST', { scope: 'macro' })).toEqual({ state: 'completed', accepted: 2 })
      expect(await route('insights/review', 'POST', { scope: 'micro', traceId: id })).toEqual({ state: 'completed', accepted: 2 })
      expect(review.mock.calls).toEqual([['macro'], ['micro', 'tracked-root']])
    } finally { await ctx.fiber.dispose() }
    await expect(route('insights/suggestions')).rejects.toMatchObject({ code: 'INSIGHTS_UNAVAILABLE' })
  })

  it('requires exact confirmation for workspace changes and keeps both exports separate', async () => {
    const ctx = new Context()
    const draft = { state: 'in_review', draft: { content: 'private candidate' } }
    const prepareSuggestion = vi.fn(async () => draft)
    const adoptSuggestion = vi.fn(() => ({ state: 'adopted' }))
    const rollbackSuggestion = vi.fn(() => ({ state: 'rolled_back' }))
    const dismissSuggestion = vi.fn(() => true)
    const exportSuggestion = vi.fn(() => ({ format: 'markdown', content: '# Canonical RFC', truncated: false, draft }))
    const exportDiagnostics = vi.fn(() => ({ format: 'jsonl', content: '{}\n', truncated: false }))
    ctx.provide('werdenInsights' as never, { analysisEnabled: true, prepareSuggestion, adoptSuggestion, rollbackSuggestion,
      dismissSuggestion, suggestionWork: () => ({ draft: draft.draft, backtest: { status: 'complete' }, base: 'private base' }),
      exportDiagnostics, exportSuggestion } as never)
    const route = (path: string, method = 'POST', data?: Record<string, unknown>) => handleInsights(ctx, path, method, new URLSearchParams(), body(data), signal)
    const base = `insights/suggestions/${id}`
    try {
      await expect(route('insights/suggestions/invalid/dismiss')).rejects.toMatchObject({ status: 400 })
      await expect(route(`${base}/prepare`)).rejects.toMatchObject({ status: 400 })
      await expect(route(`${base}/adopt`, 'POST', { confirm: true, draft: 'client override' })).rejects.toMatchObject({ status: 400 })
      await expect(route(`${base}/rollback`, 'POST', { confirm: 'true' })).rejects.toMatchObject({ status: 400 })
      expect(prepareSuggestion).not.toHaveBeenCalled()
      expect(adoptSuggestion).not.toHaveBeenCalled()
      expect(rollbackSuggestion).not.toHaveBeenCalled()
      expect(await route(`${base}/prepare`, 'POST', { confirm: true })).toEqual(draft)
      expect(await route(base, 'GET')).toEqual({ work: { ...draft, backtest: { status: 'complete' } } })
      expect(await route(`${base}/adopt`, 'POST', { confirm: true })).toEqual({ state: 'adopted' })
      expect(await route(`${base}/rollback`, 'POST', { confirm: true })).toEqual({ state: 'rolled_back' })
      expect(await route(`${base}/dismiss`)).toEqual({ dismissed: true })
      dismissSuggestion.mockReturnValueOnce(false)
      await expect(route(`${base}/dismiss`)).rejects.toMatchObject({ status: 404 })
      expect(await route(`${base}/export`)).toEqual({ format: 'markdown', content: '# Canonical RFC', truncated: false })
      expect(await route('insights/export')).toEqual({ format: 'jsonl', content: '{}\n', truncated: false })
      expect(exportDiagnostics).toHaveBeenCalledExactlyOnceWith({}, 'jsonl')
    } finally { await ctx.fiber.dispose() }
  })

  it('never invalidates core writes when optional observation throws', async () => {
    const ctx = new Context()
    try {
      expect(() => noteInsightInteraction(ctx, 'bound', 'steer')).not.toThrow()
      ctx.provide('werdenInsights' as never, { interaction() { throw new Error('observer failed') } } as never)
      expect(() => noteInsightInteraction(ctx, 'bound', 'branch')).not.toThrow()
    } finally { await ctx.fiber.dispose() }
  })
})
