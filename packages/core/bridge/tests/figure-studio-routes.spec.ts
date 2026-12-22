import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { handleFigureStudioRoute, tryServeFigureStudioPreview } from '../src/figure-studio.ts'

describe('bridge figure-studio routes', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()
      if (dir) rmSync(dir, { recursive: true, force: true })
    }
  })

  it('returns explicit degraded status and empty catalog when werden-figure-studio plugin is disabled', async () => {
    const ac = new AbortController()
    const status = (await handleFigureStudioRoute(
      undefined,
      'status',
      'GET',
      new URLSearchParams(),
      async () => ({}),
      ac.signal,
    )) as { available: boolean; degraded: boolean; reason: string }

    expect(status.available).toBe(false)
    expect(status.degraded).toBe(true)
    expect(status.reason).toContain('werden-figure-studio')

    const catalog = (await handleFigureStudioRoute(
      undefined,
      'catalog',
      'GET',
      new URLSearchParams(),
      async () => ({}),
      ac.signal,
    )) as { available: boolean; degraded: boolean; journalLayouts: unknown[] }
    expect(catalog.available).toBe(false)
    expect(catalog.degraded).toBe(true)
    expect(catalog.journalLayouts).toEqual([])
  })

  it('forwards status, start, catalog, scaffold, and figure object inspect/preview/freeze/rollback routes', async () => {
    const ac = new AbortController()
    const tmp = mkdtempSync(join(tmpdir(), 'werden-bridge-fig-'))
    tempDirs.push(tmp)
    const svgPath = join(tmp, 'plot.svg')
    writeFileSync(svgPath, '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>', 'utf8')

    const calls: string[] = []
    const figureId = '11111111-1111-4111-8111-111111111111'
    const stub = {
      async status() {
        calls.push('status')
        return { state: 'stopped', installed: true, degraded: false, reason: '' }
      },
      async start(opts: { objectId?: string; topicId?: string }) {
        calls.push(`start:${opts.objectId ?? opts.topicId ?? 'shared'}`)
        return { state: 'running', embedUrl: 'http://127.0.0.1:50001/#dnonce=abc', degraded: false, reason: '' }
      },
      async stop() {
        calls.push('stop')
      },
      catalog(q = '') {
        calls.push(`catalog:${q}`)
        return { journals: [], journalLayouts: [{ id: 'nature.single' }], templates: [{ id: 'kinetics_ci' }], palettes: [], ecosystem: [] }
      },
      async scaffoldTemplate(opts: {
        templateId: string
        topicId: string
        expectedDraftRevision: number
        filename: string
        objectId?: string
        palette?: string
        sourceObjectId?: string
        inspirationMaterialId?: string
      }) {
        expect(opts).toMatchObject({ topicId: 'a', expectedDraftRevision: 2 })
        calls.push(
          `scaffold:${opts.templateId}:${opts.filename}:${opts.objectId ?? ''}:${opts.palette ?? ''}:${opts.sourceObjectId ?? ''}:${opts.inspirationMaterialId ?? ''}`,
        )
        return { relativePath: `objects/${figureId}/draft/plot.py`, stem: 'plot', objectId: opts.objectId ?? null }
      },
      async inspectFigureObject(objectId: string) {
        calls.push(`inspect:${objectId}`)
        return {
          objectId,
          kind: 'figure',
          currentVersion: 1,
          versions: [1],
          draftFiles: ['plot.py', 'plot.svg', 'preflight.json'],
          assets: ['plot.png'],
          previews: [{ filename: 'plot.svg', location: 'draft', format: 'svg', previewUrl: `/werden/api/figure-studio/object/${objectId}/preview/plot.svg` }],
          primaryPreviewUrl: `/werden/api/figure-studio/object/${objectId}/preview/plot.svg`,
          preflight: { journal: 'nature', pass: true },
          scripts: [{ filename: 'plot.py', content: 'print(1)', sizeBytes: 8 }],
        }
      },
      async freezeFigureObject(objectId: string, opts?: { note?: string }) {
        expect(opts).toMatchObject({ topicId: 'a', expectedDraftRevision: 3, signal: ac.signal })
        calls.push(`freeze:${objectId}:${opts?.note ?? ''}`)
        return { objectId, version: 2, versions: [1, 2], degraded: false, reason: '' }
      },
      async rollbackFigureObject(objectId: string, version: number, opts: unknown) {
        expect(opts).toMatchObject({ topicId: 'a', expectedDraftRevision: 4, signal: ac.signal })
        calls.push(`rollback:${objectId}:${version}`)
        return { objectId, currentVersion: 3, versions: [1, 2, 3] }
      },
      async resolveFigureObjectAsset(objectId: string, filename: string) {
        if (objectId === figureId && filename === 'plot.svg') {
          return { filePath: svgPath, contentType: 'image/svg+xml; charset=utf-8' }
        }
        return null
      },
    }

    const started = (await handleFigureStudioRoute(
      stub,
      'start',
      'POST',
      new URLSearchParams(),
      async () => ({ objectId: figureId }),
      ac.signal,
    )) as { state: string; embedUrl: string }
    expect(started.state).toBe('running')
    expect(started.embedUrl).toContain('127.0.0.1')

    const catalog = (await handleFigureStudioRoute(
      stub,
      'catalog',
      'GET',
      new URLSearchParams('q=cfd'),
      async () => ({}),
      ac.signal,
    )) as { available: boolean; templates: Array<{ id: string }>; journalLayouts: Array<{ id: string }> }
    expect(catalog.available).toBe(true)
    expect(catalog.templates[0]?.id).toBe('kinetics_ci')
    expect(catalog.journalLayouts[0]?.id).toBe('nature.single')

    const inspected = (await handleFigureStudioRoute(
      stub,
      `object/${figureId}`,
      'GET',
      new URLSearchParams(),
      async () => ({}),
      ac.signal,
    )) as { available: boolean; objectId: string; preflight: { pass: boolean } }
    expect(inspected.available).toBe(true)
    expect(inspected.objectId).toBe(figureId)
    expect(inspected.preflight.pass).toBe(true)

    const scaffolded = (await handleFigureStudioRoute(
      stub,
      `object/${figureId}/scaffold`,
      'POST',
      new URLSearchParams(),
      async () => ({
        templateId: 'line.ci_band',
        topicId: 'a',
        expectedRevision: 2,
        filename: 'plot.py',
        palette: 'okabe_ito',
        sourceObjectId: '22222222-2222-4222-8222-222222222222',
        inspirationMaterialId: 'mat-1',
      }),
      ac.signal,
    )) as { stem: string; objectId: string }
    expect(scaffolded.stem).toBe('plot')
    expect(scaffolded.objectId).toBe(figureId)

    await expect(handleFigureStudioRoute(stub, `object/${figureId}/scaffold`, 'POST', new URLSearchParams(),
      async () => ({ templateId: 'line.ci_band', filename: 'plot.py' }), ac.signal)).rejects.toMatchObject({ code: 'INVALID_ARGS' })
    for (const action of ['freeze', 'rollback']) {
      for (const payload of [{}, { topicId: 'a' }, { expectedRevision: 1 }, { topicId: 'a', expectedRevision: '1' },
        { topicId: 'a', expectedRevision: 1, filename: '../other' }]) {
        await expect(handleFigureStudioRoute(stub, `object/${figureId}/${action}`, 'POST', new URLSearchParams(),
          async () => payload, ac.signal)).rejects.toMatchObject({ code: 'INVALID_ARGS' })
      }
    }

    const frozen = (await handleFigureStudioRoute(
      stub,
      `object/${figureId}/freeze`,
      'POST',
      new URLSearchParams(),
      async () => ({ note: '首版投稿图', topicId: 'a', expectedRevision: 3 }),
      ac.signal,
    )) as { version: number }
    expect(frozen.version).toBe(2)

    const rolled = (await handleFigureStudioRoute(
      stub,
      `object/${figureId}/rollback`,
      'POST',
      new URLSearchParams(),
      async () => ({ version: 1, topicId: 'a', expectedRevision: 4 }),
      ac.signal,
    )) as { currentVersion: number }
    expect(rolled.currentVersion).toBe(3)

    expect(calls).toEqual([
      `start:${figureId}`,
      'catalog:cfd',
      `inspect:${figureId}`,
      `scaffold:line.ci_band:plot.py:${figureId}:okabe_ito:22222222-2222-4222-8222-222222222222:mat-1`,
      `freeze:${figureId}:首版投稿图`,
      `rollback:${figureId}:1`,
    ])

    let statusCode = 0
    let headers: Record<string, string> = {}
    let payload: unknown = null
    const res = {
      writeHead(code: number, h: Record<string, string>) {
        statusCode = code
        headers = h
        return this
      },
      end(body?: unknown) {
        payload = body
      },
    }

    const handledSvg = await tryServeFigureStudioPreview(stub, `object/${figureId}/preview/plot.svg`, 'GET', res as never)
    expect(handledSvg).toBe(true)
    expect(statusCode).toBe(200)
    expect(headers['Content-Type']).toContain('image/svg+xml')
    expect(headers['Content-Security-Policy']).toBe('sandbox')
    expect(String(payload)).toContain('<svg')

    const preview = `object/${figureId}/preview/plot.svg`
    const scoped = { store: { readFigurePreview: (id: string, name: string, revision: number, scope: { topicId: string }) => {
      expect([id, name, revision, scope.topicId]).toEqual([figureId, 'plot.svg', 1, 'a'])
      return Buffer.from('<svg>scoped</svg>')
    } } as never, signal: ac.signal }
    await tryServeFigureStudioPreview(stub, preview, 'GET', res as never, { ...scoped, query: new URLSearchParams('topicId=a&rev=1') })
    expect(String(payload)).toContain('scoped')
    expect(headers['Content-Security-Policy']).toBe('sandbox')
    for (const invalid of ['rev=1', 'topicId=a', 'topicId=a&rev=-1', 'topicId=a&rev=2&rev=3', 'topicId=a&rev=1&path=other']) {
      await expect(tryServeFigureStudioPreview(stub, preview, 'GET', res as never, {
        ...scoped, query: new URLSearchParams(invalid),
      })).rejects.toMatchObject({ code: 'INVALID_ARGS' })
    }
    const handledMissingObj = await tryServeFigureStudioPreview(stub, `object/${figureId}/preview/missing.png`, 'GET', res as never)
    expect(handledMissingObj).toBe(true)
    expect(statusCode).toBe(404)

    const handledMissingTpl = await tryServeFigureStudioPreview(stub, 'preview/missing.png', 'GET', res as never)
    expect(handledMissingTpl).toBe(true)
    expect(statusCode).toBe(404)
  })
})
