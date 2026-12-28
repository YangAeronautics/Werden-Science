import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkLiveDigupSettings, checkOfflineDigupImport, checkLiveModelSettings, isSupportedRelease, isolatedEnv, RC5_ACCEPTANCE_RELEASE, supportedReleases, verifyInstall, version, eventReader, makePdf, redactSecrets, savedNoteReceipt } from '../smoke-science-host.mjs'
import { hostAuthenticatedUrl } from '../host-web-auth.mjs'

import { checkDistillState, distinctKnowledgeModels, verifyLiveClaim, verifyPreciseParse } from '../mineru-host-smoke.mjs'
import { verifyContributionLedger } from '../insights-host-smoke.mjs'

describe('real-host smoke isolation', () => {
  it('does not inherit ordinary profile, credentials, project .env or runtime hooks', () => {
    const root = join(tmpdir(), 'sample'); const env = isolatedEnv(root, { PATH:'bin', DSH_HOME:'daily', USERPROFILE:'daily', APPDATA:'daily', DEEPSEEK_API_KEY:'daily', NODE_OPTIONS:'daily', DSH_WEB_URL:'daily', HTTP_PROXY:'daily' })
    expect(env.DSH_HOME).toBe(join(root,'dsh')); expect(env.USERPROFILE).toBe(root); expect(env.APPDATA).toBe(join(root,'roaming'))
    expect(Object.values(env)).not.toContain('daily'); expect(env.DEEPSEEK_API_KEY).toBeUndefined()
    expect(isolatedEnv(root, { WERDEN_SMOKE_API_KEY:'dedicated' }).DEEPSEEK_API_KEY).toBe('dedicated')
  })
  it('only forwards the dedicated cloud credential for the explicit public-PDF mode and redacts it', () => {
    const root = join(tmpdir(), 'sample')
    const creds = { MINERU_API_KEY: 'ordinary-secret', WERDEN_SMOKE_MINERU_API_KEY: 'dedicated-mineru', WERDEN_SMOKE_API_KEY: 'dedicated-model', WERDEN_SMOKE_PUBLIC_PDF: 'approved.pdf' }
    expect(isolatedEnv(root, creds)).not.toHaveProperty('MINERU_API_KEY')
    expect(isolatedEnv(root, creds, { digupLive: true })).not.toHaveProperty('MINERU_API_KEY')
    const live = isolatedEnv(root, creds, { mineruLive: true })
    expect(live.MINERU_API_KEY).toBe('dedicated-mineru')
    expect(live.WERDEN_SMOKE_PUBLIC_PDF).toBe('approved.pdf')
    expect(redactSecrets('failure dedicated-mineru dedicated-model', live)).toBe('failure [redacted] [redacted]')
  })
  it('restricts an optional distinct distillation model to the public-PDF scenario and the routable host catalog', () => {
    const settings = { WERDEN_SMOKE_KNOWLEDGE_STRONG_MODEL: 'strong' }
    const root = join(tmpdir(), 'sample')
    expect(isolatedEnv(root, settings)).not.toHaveProperty('WERDEN_SMOKE_KNOWLEDGE_STRONG_MODEL')
    expect(isolatedEnv(root, settings, { mineruLive: true })).toMatchObject(settings)
    const catalog = { default: { provider: 'p', model: 'weak' }, routableProviders: ['p'], groups: [{ id: 'p', models: [{ id: 'weak' }, { id: 'strong' }] }] }
    expect(distinctKnowledgeModels(catalog, 'strong')).toEqual({ knowledgeWeakModel: catalog.default, knowledgeStrongModel: { provider: 'p', model: 'strong' } })
    for (const model of ['weak', 'missing']) expect(() => distinctKnowledgeModels(catalog, model)).toThrow('distinct routable')
    expect(() => distinctKnowledgeModels({ ...catalog, routableProviders: [] }, 'strong')).toThrow('distinct routable')
  })
  it('forwards the explicit DigUp program and weights only to opt-in modes', () => {
    const root = join(tmpdir(), 'sample')
    const source = { DIGUP_MODELS: '/daily/models', WERDEN_SMOKE_DIGUP_EXE: '/fixtures/digup', WERDEN_SMOKE_DIGUP_MODELS: '/fixtures/weights' }
    expect(isolatedEnv(root, source)).not.toHaveProperty('DIGUP_MODELS')
    expect(isolatedEnv(root, source, { digupLive: true })).toMatchObject({ WERDEN_SMOKE_DIGUP_EXE: '/fixtures/digup', DIGUP_MODELS: '/fixtures/weights' })
    expect(isolatedEnv(root, source, { digupImport: true })).toMatchObject({ WERDEN_SMOKE_DIGUP_EXE: '/fixtures/digup', DIGUP_MODELS: join(root, 'empty-models'), WERDEN_SMOKE_DIGUP_IMPORT: '/fixtures/weights' })
    expect(isolatedEnv(root, source)).not.toHaveProperty('WERDEN_SMOKE_DIGUP_IMPORT')
  })
  it('only accepts the offline import receipt for both distinct packages without persisting an executable', async () => {
    const origin = 'http://127.0.0.1:3456'
    const ctx = { webServer: { getOrigin: () => origin }, connection: { authenticatedUrl: () => `${origin}/?token=fixture` } }
    const rows = ['text', 'media'].map(id => ({ id, state: 'ready', bytes: 10, total: 10 }))
    const fake = (packages: unknown[], prefs = {}) => vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 303, headers: { 'set-cookie': 'owner=fixture; HttpOnly' } }))
      .mockResolvedValueOnce(Response.json({ verified: false, degraded: true }))
      .mockResolvedValueOnce(Response.json({ verified: true, degraded: false, reason: null, packages }))
      .mockResolvedValueOnce(Response.json(prefs))
    const run = (fetcher: typeof fetch) => checkOfflineDigupImport(ctx, '/fixtures/weights', '/missing', fetcher)
    await expect(run(fake([rows[0], rows[0]]))).rejects.toThrow('Incomplete package')
    await expect(run(fake(rows, { digupCommand: 'unknown' }))).rejects.toThrow('silently set')
    const request = fake(rows)
    await expect(run(request)).resolves.toEqual({ verifiedPackages: 2, missingSourceRejected: true })
    expect(request.mock.calls[2]?.[1]?.body).toBe(JSON.stringify({ directory: '/fixtures/weights' }))
    expect(request.mock.calls.some(([url]) => String(url).includes('/download'))).toBe(false)
  })
  it('distinguishes persistent model selection from a real completed response', async () => {
    const origin = 'http://127.0.0.1:3456'
    const selection = { provider: 'test-provider', model: 'alternate-model' }
    const initial = { ...selection, model: 'initial-model' }
    const catalog = { default: initial, routableProviders: [selection.provider], groups: [{ id: selection.provider, models: [{ id: initial.model }, { id: selection.model }] }] }
    const fake = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
    const ctx = { webServer: { getOrigin: () => origin }, connection: { authenticatedUrl: () => `${origin}/?token=fixture` } }
    const pub = vi.fn()
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 303, headers: { 'set-cookie': 'owner=fixture; HttpOnly' } }))
      .mockResolvedValueOnce(fake(catalog)).mockResolvedValueOnce(fake({ selected: selection }))
      .mockResolvedValueOnce(fake({ ...catalog, default: selection }))
      .mockResolvedValueOnce(fake({ verified: false, degraded: true, reason: 'TRANSPORT' }))
    await expect(checkLiveModelSettings(ctx, pub, request)).rejects.toThrow('TRANSPORT')
    expect(pub.mock.calls).toEqual([['settings-model-persistence', 'PASS', { selected: selection, changed: true }]])
    expect(request.mock.calls[4]?.[1]).toMatchObject({ method: 'POST', headers: { cookie: 'owner=fixture', origin }, body: JSON.stringify(selection) })
  })
  it('requires actual embedding dimensions and checks that rejection preserves the saved path', async () => {
    const origin = 'http://127.0.0.1:3456'
    const executable = '/fixtures/digup'
    const ctx = { webServer: { getOrigin: () => origin }, connection: { authenticatedUrl: () => `${origin}/?token=fixture` } }
    const response = (body: unknown) => new Response(JSON.stringify(body))
    const login = () => new Response(null, { status: 303, headers: { 'set-cookie': 'owner=fixture; HttpOnly' } })
    const saved = { command: executable, tier: 'R2', embeddingDimensions: 768, verified: true, degraded: false }
    const withoutVector = vi.fn<typeof fetch>().mockResolvedValueOnce(login())
      .mockResolvedValueOnce(response({ ...saved, embeddingDimensions: undefined }))
    await expect(checkLiveDigupSettings(ctx, executable, '/missing', withoutVector)).rejects.toThrow('768-dimensional')
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(login()).mockResolvedValueOnce(response(saved))
      .mockResolvedValueOnce(response({ digupCommand: executable }))
      .mockResolvedValueOnce(response({ verified: false, degraded: true }))
      .mockResolvedValueOnce(response({ digupCommand: '/missing' }))
    await expect(checkLiveDigupSettings(ctx, executable, '/missing', request)).rejects.toThrow('overwrote')
    expect(request.mock.calls[3]?.[1]?.body).toBe(JSON.stringify({ command: '/missing' }))
  })
  it('requires committed parent/child turns, one native launch, exact usage and a metadata-only receipt', () => {
    const parent = { sessionId: 'private-supervisor', topicId: 'private-topic', presetId: 'werden-supervisor', state: 'active' }
    const worker = { ...parent, sessionId: 'private-worker', parentSessionId: parent.sessionId, presetId: 'werden-literature' }
    const run = { runtime: 'dsh-native', runId: 'private-task', sessionId: worker.sessionId, agentId: worker.presetId, status: 'completed' }
    const events = (name: string, turn: number) => [
      { type: 'turn/start', seq: 0, time: 50, data: { turn } },
      { type: 'assistant/message', seq: 1, time: 55, data: { turn, usage: { inputTokens: 3, outputTokens: 2 } } },
      { type: 'tool/call', seq: 2, data: { name, turn, callId: 'private-call' } },
      { type: 'tool/result', seq: 3, data: { turn, message: { source: { callId: 'private-call' } }, meta: { runId: run.runId } } },
      { type: 'assistant/message', seq: 4, data: { turn, usage: { inputTokens: 9, outputTokens: 4 } } },
      { type: 'turn/end', seq: 5, time: 80, data: { turn, reason: { kind: 'completed' } } },
    ]
    const supervisor = events('delegate_agent', 0), child = events('werden_report_to_supervisor', 1)
    const rows = [parent, worker].map((binding, n) => ({ id: `turn:${binding.sessionId}:${n}`, topicId: binding.topicId,
      agentId: binding.presetId, sessionId: binding.sessionId, parentAgentId: n ? parent.presetId : null,
      startedAt: 50, durationMs: 30, tokensIn: 12, tokensOut: 6, summary: 'private-summary', status: 'completed' }))
    const check = (items: unknown[], workerEvents = child) => verifyContributionLedger({
      totalRuns: items.length, ledger: { rows: items, degraded: false, truncated: false },
    }, parent, worker, run, supervisor, workerEvents)
    expect(check(rows)).toEqual({ ownerRoute: true, matchedNativeTurns: 2, delegatedRunCountedOnce: true, usageMatchesHost: true })
    expect(() => check(rows, child.slice(0, -1))).toThrow('Missing committed')
    expect(() => check(rows, child.filter(e => e.type !== 'tool/result'))).toThrow('Missing successful')
    expect(() => check([rows[0], { ...rows[1], sessionId: 'other' }])).toThrow('does not match')
    expect(() => check([rows[0], { ...rows[1], tokensIn: 0 }])).toThrow('does not match')
    expect(() => check([...rows, rows[1]])).toThrow('exactly one')
    expect(() => check([...rows, { id: `run:${run.runId}` }])).toThrow('turn and a run')
    expect(() => check([rows[0]])).toThrow('exactly one')
  })
  it('requires a successful host tool result for the scoped persisted note', () => {
    const call = { type: 'tool/call', seq: 3, data: { name: 'literature_save_survey_note', callId: 'note-call' } }
    const message = { toolCallId: 'note-call' }
    const meta = { objectId: 'survey-fixture', degraded: false, file: 'note-2-0.md', draftRevision: 1 }
    const result = { type: 'tool/result', seq: 4, data: { message, meta } }
    expect(savedNoteReceipt([result], 'survey-fixture')).toBeUndefined()
    expect(savedNoteReceipt([call, result], 'other-survey')).toBeUndefined()
    expect(savedNoteReceipt([call, { ...result, data: { ...result.data, message: { ...message, isError: true } } }], 'survey-fixture')).toBeUndefined()
    expect(savedNoteReceipt([call, result], 'survey-fixture')).toEqual({ file: 'note-2-0.md', draftRevision: 1 })
  })
  it('accepts only precise, non-degraded layout with artifacts from the exact active revision', async () => {
    const root = mkdtempSync(join(tmpdir(), 'precise-parse-'))
    const job = { extractor: 'mineru-precise', parseReason: null }
    const parse = { paperId: 'paper', parseId: 'current' }
    const ws = {
      pathFor: (name: string) => { expect(name).toBe('libraryDerived'); return root },
      evidence: { parseForSource: () => ({ parseId: parse.parseId, extractor: job.extractor }) },
    }
    const dir = join(root, 'paper', 'parse', 'current')
    const signal = new AbortController().signal
    try {
      mkdirSync(join(dir, 'figures'), { recursive: true })
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...parse, extractor: job.extractor, quality: 'layout', sourceSha256: 'sha', degraded: false, reason: null }))
      writeFileSync(join(dir, 'content_list.json'), '[{"type":"text"}]')
      writeFileSync(join(dir, 'full.md'), 'Published layout')
      await expect(verifyPreciseParse(ws, job, parse, 'sha', signal)).resolves.toMatchObject({ contentItems: 1, parseReason: null, figuresDirectory: true })
      for (const extractor of ['pdfjs-basic', 'mineru-lite']) {
        await expect(verifyPreciseParse(ws, { ...job, extractor }, parse, 'sha', signal)).rejects.toThrow('precise layout')
      }
      await expect(verifyPreciseParse(ws, { ...job, parseReason: 'MINERU_AUTH' }, parse, 'sha', signal)).rejects.toThrow('degraded')
      await expect(verifyPreciseParse(ws, job, { ...parse, parseId: 'stale' }, 'sha', signal)).rejects.toThrow('active parse revision')
      await expect(verifyPreciseParse(ws, job, parse, 'another-sha', signal)).rejects.toThrow('manifest')
      writeFileSync(join(dir, 'content_list.json'), '[]')
      await expect(verifyPreciseParse(ws, job, parse, 'sha', signal)).rejects.toThrow('Empty layout')
      rmSync(join(dir, 'figures'), { recursive: true })
      await expect(verifyPreciseParse(ws, job, parse, 'sha', signal)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally { rmSync(root, { recursive: true, force: true }) }
  })
  it('requires the exact original excerpt from the same paper and immutable parse', () => {
    let activeParseId = 'parse'
    const workspace = { materialIngest: { getSource: () => ({ activeParseId }) },
      evidence: { anchor: (id: string) => id === 'missing' ? undefined : ({ anchorId: 'anchor', paperId: 'paper', parseId: 'parse', text: 'Measured a 45% gain.' }) } }
    const claim = { stance: 'support', sourceKind: 'paper', anchorId: 'anchor', paperId: 'paper', excerpt: '45% gain' }
    expect(verifyLiveClaim(workspace, claim, 'paper', 'parse')).toBe('anchor')
    expect(verifyLiveClaim(workspace, { ...claim, excerpt: '46% gain' }, 'paper', 'parse')).toBeNull()
    expect(verifyLiveClaim(workspace, { ...claim, parseId: 'wrong' }, 'paper', 'wrong')).toBeNull()
    expect(verifyLiveClaim(workspace, { ...claim, sourceKind: 'author-claim' }, 'paper', 'parse')).toBeNull()
    expect(verifyLiveClaim(workspace, { ...claim, stance: 'contradict' }, 'paper', 'parse')).toBeNull()
    expect(verifyLiveClaim(workspace, { ...claim, parseId: 'wrong' }, 'paper', 'parse')).toBeNull()
    for (const anchorId of ['other', 'missing']) expect(verifyLiveClaim(workspace, { ...claim, anchorId }, 'paper', 'parse')).toBeNull()
    activeParseId = 'new'
    expect(verifyLiveClaim(workspace, claim, 'paper', 'parse')).toBeNull()
    expect(verifyLiveClaim(workspace, claim, 'paper', 'new')).toBeNull()
  })
  it('requires persisted insights and distinguishes a degraded round from a missing receipt without exposing provider text', () => {
    const stats = { cardCount: 1, undistilledCardCount: 0, insightCount: 2 }
    const done = { status: 'done', insightsCreated: 2 }
    expect(checkDistillState(null, stats)).toBeNull()
    expect(checkDistillState(done, stats)).toEqual({ cards: 1, pending: 0, insights: 2, created: 2 })
    expect(() => checkDistillState({ ...done, status: 'degraded', reason: 'KNOWLEDGE_OUTPUT_INVALID' }, stats)).toThrow('KNOWLEDGE_OUTPUT_INVALID')
    expect(() => checkDistillState({ ...done, status: 'degraded', reason: 'private-message' }, stats)).toThrow(/^Live distillation failed: UNCLASSIFIED; \{[^}]*\}$/)
    expect(() => checkDistillState({ ...done, insightsCreated: 0 }, { ...stats, insightCount: 0 })).toThrow('persist new insights')
    expect(() => checkDistillState(done, { ...stats, undistilledCardCount: 1 })).toThrow('persist new insights')
  })
  it('generates byte-correct PDF xref and rejects unsupported literal text', () => {
    const bytes=makePdf('Synthetic.').toString('ascii'); const xref=Number(/startxref\n(\d+)/.exec(bytes)?.[1]); expect(bytes.slice(xref,xref+4)).toBe('xref')
    const offsets=[...bytes.matchAll(/(\d{10}) 00000 n /g)].map(m=>Number(m[1])); expect(offsets).toHaveLength(5); offsets.forEach((offset,i)=>expect(bytes.slice(offset)).toMatch(new RegExp(`^${i+1} 0 obj`))); expect(()=>makePdf('(invalid)')).toThrow()
  })
  it('polls multiple bounded event pages without replaying earlier records', () => {
    const rows=Array.from({length:251},(_,i)=>({seq:i+1})); const queries:number[]=[]
    const next=eventReader({eventsSince(after:number,limit:number){expect(limit).toBeLessThanOrEqual(1000); queries.push(after); return rows.slice(after,after+limit)}},0,(e:{seq:number})=>e.seq===252)
    expect(next()).toBeUndefined(); rows.push({seq:252}); expect(next()).toEqual({seq:252}); expect(queries).toEqual([0,250,251])
  })
  it('rejects missing, misidentified and different-release host installations before boot', () => {
    const root = mkdtempSync(join(tmpdir(),'werden-test-release-'))
    try {
      const dir = join(root,'node_modules/@deepseek-ai/dsh'); mkdirSync(dir,{recursive:true})
      expect(() => verifyInstall(root)).toThrow()
      for (const [name, release] of [['wrong',version], ['@deepseek-ai/dsh','0.2.2-rc.4']]) {
        writeFileSync(join(dir,'package.json'),JSON.stringify({name,version:release})); expect(() => verifyInstall(root)).toThrow()
      }
      const unsupported='0.2.3-alpha.3'; writeFileSync(join(dir,'package.json'),JSON.stringify({name:'@deepseek-ai/dsh',version:unsupported})); expect(()=>verifyInstall(root)).toThrow(); expect(()=>verifyInstall(root,unsupported)).toThrow(/Unsupported/); expect(()=>verifyInstall(root,'alpha')).toThrow(/Unsupported/)
    } finally { rmSync(root,{recursive:true}) }
  })
  it('collects the host login URL from webserver/entry-url when connection.authenticatedUrl is absent', () => {
    const origin = 'http://127.0.0.1:3456'
    const ctx = {
      webServer: { getOrigin: () => origin },
      connection: {},
      emit(subject: unknown, event: string, baseUrl: string, entries: Array<{ label: string, url: string, open: boolean }>) {
        expect(subject).toBe(ctx.webServer)
        expect(event).toBe('webserver/entry-url')
        expect(baseUrl).toBe(origin)
        entries.push({ label: 'dsh web', url: `${origin}/?token=launch`, open: true })
      },
    }
    expect(hostAuthenticatedUrl(ctx)).toBe(`${origin}/?token=launch`)
    expect(hostAuthenticatedUrl({
      webServer: { getOrigin: () => origin },
      connection: { authenticatedUrl: () => `${origin}/?token=legacy` },
    })).toBe(`${origin}/?token=legacy`)
    expect(() => hostAuthenticatedUrl({
      webServer: { getOrigin: () => origin },
      connection: {},
      emit() { /* Token listener absent */ },
    })).toThrow(/authenticated Web entry URL/)
  })
  it('allows the rc.5 acceptance candidate while keeping the default baseline and rejecting unknown releases', () => {
    expect(version).toBe('0.3.0-rc.4')
    expect(RC5_ACCEPTANCE_RELEASE).toBe('0.3.0-rc.5')
    expect(supportedReleases).toEqual([
      '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', version, RC5_ACCEPTANCE_RELEASE,
      '0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-rc.1',
    ])
    expect(isSupportedRelease()).toBe(true)
    expect(isSupportedRelease('0.3.0-rc.1')).toBe(true)
    expect(isSupportedRelease('0.3.0-rc.5')).toBe(true)
    expect(isSupportedRelease('0.4.0-alpha.1')).toBe(true)
    expect(isSupportedRelease('0.4.0-alpha.2')).toBe(true)
    expect(isSupportedRelease('0.4.0-rc.1')).toBe(true)
    expect(isSupportedRelease('0.3.0-rc.6')).toBe(false)
    expect(isSupportedRelease('0.4.0-alpha.3')).toBe(false)
    expect(isSupportedRelease('0.4.0')).toBe(false)

    const root = mkdtempSync(join(tmpdir(), 'werden-test-release-rc5-'))
    try {
      const dir = join(root, 'node_modules/@deepseek-ai/dsh')
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.3.0-rc.5' }))
      expect(() => verifyInstall(root, '0.3.0-rc.5')).not.toThrow()
      expect(() => verifyInstall(root)).toThrow(/Wrong DSH release/)
      expect(() => verifyInstall(root, '0.3.0-rc.6')).toThrow(/Unsupported/)
    } finally {
      rmSync(root, { recursive: true })
    }
  })
})
