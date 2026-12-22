import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import { apply } from '../src/index.ts'

it('exports only on demand, preserves existing files, and retains immutable version provenance', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-export-'))
  const ctx = new Context()
  const fiber = ctx.plugin(apply, { dataRoot: root })
  try {
    await fiber.await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 'scope', title: 'Scope', slug: 'scope', phase: 'ideating', updatedAt: 0 })
    const object = await ws.createObject('idea', 'scope', { title: 'Editable Idea' })
    const store = ctx.werdenObjects
    const first = { topicId: 'scope', sessionId: 'session', agentId: 'werden-ideation', turnSeq: 10, createdAt: 1 }
    const second = { ...first, turnSeq: 14, createdAt: 2 }
    await store.writeDraft(object.id, 'idea.md', 'immutable', 0, first)
    await store.saveVersion(object.id, 1, first)
    await store.writeDraft(object.id, 'idea.md', 'latest draft', 2, second)
    expect(await store.inspect(object.id)).toMatchObject({ provenance: second, versionProvenance: { 1: first } })
    expect(existsSync(ws.topicDir('scope'))).toBe(false)
    const result = await ws.exportTopicDeliverables('scope')
    expect(result.files).toEqual(['00-课题总览.md', '01-Editable-Idea-1-idea.md'])
    expect(readFileSync(join(result.directory, result.files[1]!), 'utf8')).toBe('latest draft')
    writeFileSync(join(result.directory, 'manual.txt'), 'keep me')
    await ws.exportTopicDeliverables('scope')
    expect(readFileSync(join(result.directory, 'manual.txt'), 'utf8')).toBe('keep me')
    expect(await store.read(object.id, 'idea.md', 1)).toBe('immutable')
    await expect(async () => ws.exportTopicDeliverables('missing')).rejects.toMatchObject({ code: 'UNKNOWN_TOPIC' })
    await fiber.dispose()
    expect(ctx.get('werdenObjects')).toBeUndefined()
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

it('never exports or previews layout storage, retained evidence, or decision journals as ordinary deliverables', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-report-export-')), ctx = new Context()
  try {
    await ctx.plugin(apply, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace, store = ctx.werdenObjects
    ws.upsertTopic({ id: 'a', title: 'Experiment', slug: 'study', phase: 'experimenting', updatedAt: 0 })
    const { id } = await ws.createObject('experiment', 'a', { title: 'Measurements' })
    await store.writeDraft(id, 'plan.md', 'Plan', 0)
    for (const name of ['report-layout.json', 'REPORT-LAYOUT.JSON']) {
      await expect(store.writeDraft(id, name, 'invalid', 1)).rejects.toMatchObject({ code: 'OBJECT_DOMAIN_TOOL_REQUIRED' })
    }
    const path = join(root, 'objects', id)
    writeFileSync(join(path, 'draft', 'report-layout.json'), '{"test":"protected"}')
    await expect(store.saveVersion(id, 1)).rejects.toMatchObject({ code: 'INVALID_REPORT_LAYOUT' })
    const { files } = await ws.exportTopicDeliverables('a')
    expect(files).toEqual(['00-课题总览.md', '01-Measurements-1-plan.md'])
    expect((await store.readDetail(id, { kind: 'experiment', topicId: 'a' })).fileIndex?.map(f => f.name)).toEqual(['plan.md'])
  } finally {
    await ctx.fiber.dispose()
    expect(ctx.get('werdenObjects')).toBeUndefined()
    rmSync(root, { recursive: true, force: true })
  }
})

it('exports figure binary publication assets (.pdf/.png) and searches cross-topic objects', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-fig-export-'))
  const ctx = new Context()
  const fiber = ctx.plugin(apply, { dataRoot: root })
  try {
    await fiber.await()
    const ws = ctx.werdenWorkspace
    const store = ctx.werdenObjects
    ws.upsertTopic({ id: 'aero', title: 'Aero Topic', slug: 'aero-topic', phase: 'experimenting', updatedAt: 1 })
    ws.upsertTopic({ id: 'slam', title: 'SLAM Topic', slug: 'slam-topic', phase: 'writing', updatedAt: 2 })

    const fig = await ws.createObject('figure', 'aero', { title: 'Shock Heat Flux' })
    const pdfBytes = Buffer.from('%PDF-1.4\nvector-figure')
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    await store.writeDraft(fig.id, 'plot.py', '# peak stagnation heat flux reduction\nprint("ok")\n', 0)
    await store.writeAsset(fig.id, 'fig1.pdf', pdfBytes, 1)
    await store.writeAsset(fig.id, 'fig1.png', pngBytes, 2)
    await store.saveVersion(fig.id, 3)

    const draftIdea = await ws.createObject('idea', 'slam', { title: 'Draft Hypothesis' })
    await store.writeDraft(draftIdea.id, 'idea.md', 'stagnation coupling idea', 0)

    ws.shareObject('slam', fig.id)
    const exported = await ws.exportTopicDeliverables('aero')
    expect(exported.files).toEqual([
      '00-课题总览.md',
      '01-Shock-Heat-Flux-1-plot.py',
      '01-Shock-Heat-Flux-asset-1-fig1.pdf',
      '01-Shock-Heat-Flux-asset-2-fig1.png',
    ])
    expect(readFileSync(join(exported.directory, '01-Shock-Heat-Flux-asset-1-fig1.pdf'))).toEqual(pdfBytes)
    expect(readFileSync(join(exported.directory, '01-Shock-Heat-Flux-asset-2-fig1.png'))).toEqual(pngBytes)

    const crossHits = await ws.searchObjects('stagnation')
    expect(crossHits.map(h => h.objectId)).toEqual([fig.id, draftIdea.id])
    expect(crossHits[0]).toMatchObject({
      originKind: 'object',
      kind: 'figure',
      currentVersion: 1,
      address: `werden:figure/${fig.id}`,
      topicIds: expect.arrayContaining(['aero', 'slam']),
    })
    const frozenOnly = await ws.searchObjects('stagnation', { frozenOnly: true })
    expect(frozenOnly.map(h => h.objectId)).toEqual([fig.id])
    const scopedOnly = await ws.searchObjects('stagnation', { topicId: 'aero', includeCrossTopic: false })
    expect(scopedOnly.map(h => h.objectId)).toEqual([fig.id])

    await fiber.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
