import { mkdtemp, mkdir, writeFile, symlink, rm, link } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { randomUUID } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { readManagedResource } from '../src/resources.ts'

it('previews registered UTF-8 deliverables within the owning topic only',async()=>{
  const root=await mkdtemp(join(tmpdir(),'werden-preview-')),topicDir=join(root,'topics','test')
  const paths=['topics/test/note.md','topics/test/redirect/note.md','topics/test/copy.txt','topics/test/large.md','topics/test/data.pdf','.werden/private.json','topics/other/file.md']
  const ws={dataRoot:root,topicDir:()=>topicDir,snapshot:()=>({topics:[{id:'t',slug:'test'}],nodes:[{topicId:'t',artifactPaths:paths}]})} as unknown as WerdenWorkspaceService
  const preview=(path:string,ver?:number)=>readManagedResource(ws,{read:async()=>''},'werden:file/'+path,ver)
  try{
    await mkdir(topicDir,{recursive:true}); const outside=join(root,'other');await mkdir(outside)
    await writeFile(join(topicDir,'note.md'),'## 正文\n');await writeFile(join(outside,'note.md'),'outside')
    await symlink(outside,join(topicDir,'redirect'),'junction');await link(join(outside,'note.md'),join(topicDir,'copy.txt'))
    await writeFile(join(topicDir,'large.md'),Buffer.alloc(1024*1024+1))
    expect(await preview(paths[0]!)).toMatchObject({text:'## 正文\n',kind:'file'})
    for(const path of ['../note.md','C:\\private','/absolute.md','topics/test/redirect/note.md','topics/test/copy.txt','.werden/private.json','topics/other/file.md']) await expect(preview(path)).rejects.toMatchObject({status:400})
    await expect(preview('topics/test/unregistered.md')).rejects.toMatchObject({status:404})
    await expect(preview(paths[0]!,2)).rejects.toMatchObject({status:400})
    await expect(preview('topics/test/large.md')).rejects.toMatchObject({status:413})
    await expect(preview('topics/test/data.pdf')).rejects.toMatchObject({status:415})
  }finally{await rm(root,{recursive:true,force:true})}
})

it('opens a working document by werden:doc address without promoting it to an Object', async () => {
  const root = await mkdtemp(join(tmpdir(), 'werden-doc-resource-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't1', slug: 'one', title: 'one', phase: 'surveying', updatedAt: 0 })
    const doc = ws.workingDocs.create({ topicId: 't1', kind: 'derivation', title: '完整推导', text: '# 证明\n结论', origin: { sessionId: 's1', presetId: 'werden-math' } })
    const address = `werden:doc/${doc.docId}`
    await expect(readManagedResource(ws, ctx.werdenObjects, address, undefined))
      .resolves.toMatchObject({ address, kind: 'doc', title: '完整推导', text: '# 证明\n结论' })
    await expect(readManagedResource(ws, ctx.werdenObjects, address, 1)).rejects.toMatchObject({ status: 400, code: 'INVALID_RESOURCE_VERSION' })
    await expect(readManagedResource(ws, ctx.werdenObjects, `werden:doc/${randomUUID()}`, undefined)).rejects.toMatchObject({ status: 404, code: 'RESOURCE_NOT_FOUND' })
    expect(ws.topicObjectSnapshot('t1').objects).toEqual([])
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

it('previews only named survey drafts without exposing them to version, export or index readers', async () => {
  const root = await mkdtemp(join(tmpdir(), 'werden-survey-preview-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace, store = ctx.werdenObjects
    ws.upsertTopic({ id: 't', slug: 'test', title: 'Test', phase: 'surveying', updatedAt: 0 })
    const { id } = await store.create('survey', 't')
    const address = `werden:survey/${id}`
    const preview = (version?: number) => readManagedResource(ws, store, address, version)
    await store.writeDraft(id, 'private.md', 'not a preview', 0)
    await expect(preview()).rejects.toMatchObject({ status: 404 })
    await store.writeDraft(id, 'R1_brief.md', '# Brief', 1)
    expect(await preview()).toMatchObject({ address, version: 0, file: 'R1_brief.md', text: '# Brief',
      status: 'draft', sourceLabel: '非正式草稿 · 未核验', draftRevision: 2 })
    await expect(preview(1)).rejects.toMatchObject({ status: 404 })
    await expect(readManagedResource(ws, store, `werden:idea/${id}`, undefined)).rejects.toMatchObject({ status: 404 })
    await store.writeDraft(id, 'card.md', 'working', 2)
    expect(await preview()).toMatchObject({ file: 'card.md', text: 'working', version: 0 })
    await store.writeDraft(id, 'report.md', 'published', 3)
    expect((await store.readDeliverable(id, undefined, true)).files).toEqual([])
    await store.saveVersion(id, 4)
    await store.writeDraft(id, 'card.md', 'later draft', 5)
    expect(await preview()).toEqual({ address, version: 1, text: 'published' })
    expect(await preview(1)).toEqual(await preview())
    expect((await store.readDeliverable(id, undefined, true)).files).toEqual([{ name: 'report.md', version: 1, text: 'published' }])
    await store.archive(id, 6)
    await expect(preview()).rejects.toMatchObject({ status: 404 })
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

it('rejects unsafe legacy survey briefs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'werden-unsafe-brief-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace, store = ctx.werdenObjects
    ws.upsertTopic({ id: 't', slug: 'test', title: 'Test', phase: 'surveying', updatedAt: 0 })
    const { id } = await store.create('survey', 't')
    const preview = () => readManagedResource(ws, store, `werden:survey/${id}`, undefined)
    const path = join(root, 'objects', id, 'draft', 'R1_brief.md')
    for (const data of [Buffer.from([0xff]), Buffer.from('a\0b')]) {
      await writeFile(path, data)
      await expect(preview()).rejects.toMatchObject({ status: 415 })
    }
    await writeFile(path, Buffer.alloc(2 * 1024 * 1024 + 1))
    await expect(preview()).rejects.toMatchObject({ status: 413 })
    await rm(path)
    await writeFile(join(root, 'outside'), 'secret')
    await link(join(root, 'outside'), path)
    await expect(preview()).rejects.toMatchObject({ status: 404 })
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
