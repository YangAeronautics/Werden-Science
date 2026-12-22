import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'
import { manuscriptPrompt } from '../src/composer.ts'

it('checks the exact server file, UTF-16 source offsets, historical isolation, revocation and cancellation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-selection-')), ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace, sessionId = 's', topicId = 't', scope = { kind: 'manuscript', topicId } as const
    ws.upsertTopic({ id: topicId, slug: topicId, title: 'test', phase: 'writing', updatedAt: 0 })
    ws.bindSession({ sessionId, presetId: 'werden-manuscript', topicId, title: 'synthetic' })
    const { id: objectId } = await ws.createObject('manuscript', topicId)
    const source = '📊 repeat repeat\r\n$not-a-quote$\r\n```\ncode\n```\n'
    await ws.objects.writeDraft(objectId, 'main.tex', source, 0)
    const ctl = new AbortController()
    const view = await ws.objects.readDetail(objectId, scope)
    const file = view.files[0]!, start = source.lastIndexOf('repeat')
    const selection = { sessionId, topicId, objectId, source: 'draft', draftRevision: view.draftRevision, version: 0,
      fileId: file.fileId, sha256: file.sha256, snapshotKey: view.snapshotKey, start, end: start + 6, quote: 'repeat' }
    const { sessionId: _testSession, ...ref } = selection
    const send = (patch: object = {}) => manuscriptPrompt(ws, sessionId, { text: 'Discuss.', manuscriptSelection: { ...ref, ...patch } }, ctl.signal)
    await expect(send()).resolves.toMatchObject({ type: 'text', text: expect.stringContaining(`"start":${start}`) })
    for (const patch of [{ fileId: '0'.repeat(64) }, { sha256: '0'.repeat(64) }, { snapshotKey: '0'.repeat(64) },
      { source: 'version' }, { draftRevision: 5 }, { quote: 'repeat'.repeat(501) }, { end: start + 7 },
      { quote: source[0], start: 0, end: 1 }, ...['not-a-quote', 'code', 'repeat\r\n$not-a-quote'].map(quote =>
        ({ quote, start: source.indexOf(quote), end: source.indexOf(quote) + quote.length }))]) await expect(send(patch)).rejects.toThrow()
    await ws.objects.saveVersion(objectId, 1)
    const frozen = await ws.objects.readDetail(objectId, scope, 1)
    await ws.objects.writeDraft(objectId, 'main.tex', 'changed manuscript', 2)
    await expect(send()).rejects.toThrow()
    const historical = { source: 'version', version: 1, snapshotKey: frozen.snapshotKey, fileId: frozen.files[0]!.fileId, draftRevision: frozen.draftRevision }
    const content = await send(historical)
    expect(content).toMatchObject({ type: 'text', text: expect.stringContaining('"version":1') })
    expect(JSON.stringify(content)).not.toContain('draftRevision')
    await expect(send({ ...historical, fileId: ref.fileId })).rejects.toThrow()
    ws.archiveBinding(sessionId, 1)
    await expect(send(historical)).rejects.toMatchObject({ code: 'SELECTION_FORBIDDEN' })
    ctl.abort()
    await expect(send(historical)).rejects.toMatchObject({ name: 'AbortError' })
  } finally { await ctx.fiber.dispose(); expect(ctx.get('werdenWorkspace')).toBeUndefined(); rmSync(root, { recursive: true, force: true }) }
})
