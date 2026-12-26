import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as agents from '@werden-science/dsh-agents'
import type {
  AutoOrganizeStatus,
  LibraryAutoOrganizerProvider,
  PaperImportProvider,
  PaperImportRequest,
} from '@werden-science/dsh-contracts'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it } from 'vitest'
import * as bridge from '../src/index.ts'

describe('bridge auto-organize status, scan trigger, and snapshot projection', () => {
  it('projects autoOrganize in snapshot, serves GET status, triggers POST scan, and returns 503 when provider is absent', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-bridge-auto-'))
    const ctx = new Context()
    let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
    const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
    await listenFetchSafeServer(server)
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`

    ctx.provide('workspaceRegistry', { create: async () => ({ id: 'ws-auto' }) } as never)
    ctx.provide('sessionController', {
      create: async (r: { sessionId: string; agentPreset: string }) => r,
      state: async () => ({ running: false }),
      prompt: async () => ({ opId: 'op' }),
      cancel: async () => ({ ok: true }),
      events: async () => ({ records: [], hasMore: false }),
    } as never)
    ctx.provide('webServer' as never, {
      register: (r: { path: string; handler: typeof handler }) => {
        handler = r.handler
        return () => {
          handler = undefined
        }
      },
    } as never)
    ctx.provide('connection' as never, {
      fetch: { register: () => async () => {} },
      admit: (req: IncomingMessage) =>
        req.headers.cookie === 'owner'
          ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }
          : { rejection: 401 },
    } as never)

    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      await ctx.plugin(agents).await()
      await ctx.plugin(bridge).await()

      // Without provider mounted: fallback status works on GET, POST /scan returns 503
      const fallbackRes = await fetch(`${base}auto-organize/status`, { headers: { cookie: 'owner' } })
      expect(fallbackRes.status).toBe(200)
      expect(await fallbackRes.json()).toMatchObject({
        status: { enabled: false, running: false, stage: 'idle', totalPdfPapers: 0, completedPapers: 0 },
      })

      const unavailableScan = await fetch(`${base}auto-organize/scan`, {
        method: 'POST',
        headers: { cookie: 'owner', 'content-type': 'application/json' },
        body: '{}',
      })
      expect(unavailableScan.status).toBe(503)
      expect(await unavailableScan.json()).toMatchObject({ code: 'AUTO_ORGANIZER_UNAVAILABLE' })

      const unavailableImport = await fetch(`${base}papers/import`, {
        method: 'POST',
        headers: { cookie: 'owner', 'content-type': 'application/json' },
        body: JSON.stringify({ identifiers: ['arXiv:2308.04079'] }),
      })
      expect(unavailableImport.status).toBe(503)
      expect(await unavailableImport.json()).toMatchObject({ code: 'PAPER_IMPORTER_UNAVAILABLE' })

      // Mount Cordis werdenAutoOrganizer provider dynamically
      let scannedPaperId: string | undefined
      let mockStatus: AutoOrganizeStatus = {
        enabled: true,
        running: true,
        stage: 'texts',
        totalPdfPapers: 5,
        completedPapers: 3,
        queuedPapers: 2,
        failedPapers: 0,
        currentPaperId: 'p-4',
        currentPaperTitle: 'MotionGS SLAM',
        lastError: null,
        updatedAt: 1000,
      }
      const provider: LibraryAutoOrganizerProvider = {
        getStatus: () => mockStatus,
        triggerScan: async (paperId) => {
          scannedPaperId = paperId
          mockStatus = { ...mockStatus, running: false, stage: 'idle', completedPapers: 5, queuedPapers: 0 }
          return mockStatus
        },
      }
      ctx.provide('werdenAutoOrganizer', provider)

      const snapRes = await fetch(`${base}snapshot`, { headers: { cookie: 'owner' } })
      expect(snapRes.status).toBe(200)
      const snap = (await snapRes.json()) as { autoOrganize: AutoOrganizeStatus }
      expect(snap.autoOrganize).toMatchObject({
        running: true,
        stage: 'texts',
        totalPdfPapers: 5,
        completedPapers: 3,
        currentPaperTitle: 'MotionGS SLAM',
      })

      const scanRes = await fetch(`${base}auto-organize/scan`, {
        method: 'POST',
        headers: { cookie: 'owner', 'content-type': 'application/json' },
        body: JSON.stringify({ paperId: 'p-4' }),
      })
      expect(scanRes.status).toBe(200)
      expect(scannedPaperId).toBe('p-4')
      expect(await scanRes.json()).toMatchObject({
        status: { running: false, completedPapers: 5, queuedPapers: 0 },
      })

      let capturedImport: PaperImportRequest | undefined
      const importProvider: PaperImportProvider = {
        importPapers: async (req) => {
          capturedImport = req
          return {
            importedCount: (req.files?.length ?? 0) + (req.identifiers?.length ?? 0),
            pdfSavedCount: req.files?.length ?? 0,
            results: [
              ...(req.files ?? []).map((f, idx) => ({
                input: f.filename,
                ok: true,
                paperId: `pdf-${idx}`,
                title: f.title ?? f.filename,
                hasPdf: true,
              })),
              ...(req.identifiers ?? []).map((id, idx) => ({
                input: id,
                ok: true,
                paperId: `id-${idx}`,
                title: `Resolved ${id}`,
                hasPdf: true,
              })),
            ],
            autoOrganize: mockStatus,
          }
        },
      }
      ctx.provide('werdenPaperImport', importProvider)

      const emptyImport = await fetch(`${base}papers/import`, {
        method: 'POST',
        headers: { cookie: 'owner', 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
      expect(emptyImport.status).toBe(400)

      // 600 KB base64 payload exceeds standard 256 KB body limit and succeeds on /papers/import
      const largeBase64 = Buffer.alloc(450 * 1024, 0x41).toString('base64')
      const okImport = await fetch(`${base}papers/import`, {
        method: 'POST',
        headers: { cookie: 'owner', 'content-type': 'application/json' },
        body: JSON.stringify({
          topicId: 'topic-3dgs',
          files: [{ filename: 'DynamicGS.pdf', pdfBase64: largeBase64, title: 'DynamicGS' }],
          identifiers: ['arXiv:2308.04079'],
        }),
      })
      expect(okImport.status).toBe(200)
      expect(capturedImport?.topicId).toBe('topic-3dgs')
      expect(capturedImport?.files?.[0]?.pdfBase64.length).toBe(largeBase64.length)
      expect(capturedImport?.identifiers).toEqual(['arXiv:2308.04079'])
      expect(await okImport.json()).toMatchObject({
        importedCount: 2,
        pdfSavedCount: 1,
      })
    } finally {
      await ctx.fiber.dispose()
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
      rmSync(root, { recursive: true, force: true })
    }
  })
})
