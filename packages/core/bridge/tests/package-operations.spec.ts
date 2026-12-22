import { Context } from '@deepseek-ai/cordis'
import { createHash } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as workspace from '@werden-science/dsh-workspace'
import { AGENT_PACKAGE_SCHEMA, type AgentPackagePreview, type AgentRevision, type WerdenAgentSpec } from '@werden-science/dsh-contracts'
import { hubOperation } from '../src/hub-operations.ts'
import { clearPackagePreviews } from '../src/package-operations.ts'

const roots: [Context,string][] = []
afterEach(async () => {
  vi.unstubAllGlobals(); vi.useRealTimers()
  for (const [ctx,root] of roots.splice(0)) {
    await ctx.fiber.dispose()
    rmSync(root,{recursive:true,force:true})
  }
})
async function isolate() {
  const ctx = new Context(), root = mkdtempSync(join(tmpdir(),'ws-package-'))
  roots.push([ctx,root])
  await ctx.plugin(workspace,{dataRoot:root}).await()
  const ws = ctx.werdenWorkspace
  const deps:Record<string,unknown> = {werdenWorkspace:ws,werdenCatalog:{get:()=>null},werdenAgents:{listDomains:()=>[]}}
  const bridge = {get:(key:string)=>deps[key]} as unknown as Context
  const call = <T = AgentPackagePreview>(action:string,data:unknown) => hubOperation(bridge,'agents/'+action,data,new AbortController().signal) as Promise<T>
  const confirm = (preview:AgentPackagePreview, conflict='reject') => call<{entryAgentId:string;agents:AgentRevision[]}>('import-confirm',{previewToken:preview.previewToken,reviewed:true,conflict})
  return { ws, bridge, call, confirm, deps }
}
const spec:WerdenAgentSpec = { id:'werden-reader',name:'核对',role:'复核',kind:'custom',runtime:'dsh-native',mode:'all',model:'auto',tone:2,
  skills:[],plugins:[],mcpServers:[],permissions:{default:'restrict',write_werden_dir:'deny',mcp:'deny',overrides:{}},systemPrompt:'报告证据位置。' }
const options = {ids:[spec.id],publisherId:'example',publisherName:'Example',license:'MIT',version:'2.1.0'}

it('moves a real tree and private scoped skill across two databases, preserving pins, conflicts and revisions',async()=>{
  const a = await isolate(), b = await isolate()
  const content = '---\nname: read-notes\ndescription: 核对笔记\n---\n记录证据出处。'
  const dir = join(a.ws.pathFor('skillsRoot'),'read-notes')
  mkdirSync(dir,{recursive:true}); writeFileSync(join(dir,'SKILL.md'),content)
  await a.call('save',{spec:{...spec,skills:['read-notes'],hierarchy:{delegatableAgentIds:['child']}},expectedRevision:0})
  await a.call('save',{spec:{...spec,id:'child',hierarchy:{parentAgentId:spec.id}},expectedRevision:0})
  const bundle = await a.call('export-bundle',options)
  expect(bundle).toMatchObject({canConfirm:true,manifest:{version:'2.1.0',schemaVersion:AGENT_PACKAGE_SCHEMA}})
  expect(bundle.archiveBase64).toBe((await a.call('export-bundle',options)).archiveBase64)
  expect(bundle.manifest.artifacts).toHaveLength(3)
  const preview = () => b.call('import-preview',{archiveBase64:bundle.archiveBase64})
  const x = await preview()
  expect(x).toMatchObject({conflicts:[],sha256:bundle.sha256,canConfirm:true})
  expect(b.ws.agents.get(spec.id)).toBeUndefined()
  await expect(a.confirm(x)).rejects.toMatchObject({code:'IMPORT_PREVIEW_EXPIRED'})
  await expect(b.call('import-confirm',{reviewed:true,agents:[spec],previewToken:x.previewToken})).rejects.toMatchObject({code:'INVALID_ARGS'})
  await expect(b.call('import-confirm',{reviewed:false,previewToken:x.previewToken})).rejects.toMatchObject({code:'REVIEW_REQUIRED'})
  const result = await b.confirm(x)
  expect(result.agents.map(r=>r.id)).toEqual([spec.id,'child'])
  expect(result.agents[0]?.provenance).toMatchObject({source:'local',sourceCommit:bundle.sha256,permissionsMapped:true})
  expect(b.ws.agents.packageSkill(bundle.sha256!,'read-notes')).toBe(content)
  expect(a.ws.agents.packageSkill(bundle.sha256!,'read-notes')).toBeUndefined()
  await expect(b.confirm(x)).rejects.toMatchObject({status:410})
  await expect(b.confirm(await preview())).rejects.toMatchObject({code:'VERSION_CONFLICT'})
  const renamed = await b.confirm(await preview(),'rename')
  expect(renamed.entryAgentId).not.toBe(spec.id)
  expect(renamed.agents[1]?.hierarchy?.parentAgentId).toBe(renamed.entryAgentId)
  expect(renamed.agents[0]?.hierarchy?.delegatableAgentIds).toEqual([renamed.agents[1]?.id])
  expect(b.ws.agents.get(spec.id)?.revision).toBe(1)
  const y = await preview()
  clearPackagePreviews(b.bridge)
  await expect(b.confirm(y)).rejects.toMatchObject({status:410})
  const z = await preview()
  vi.useFakeTimers(); vi.setSystemTime(Date.now()+301_000)
  await expect(b.confirm(z)).rejects.toMatchObject({status:410})
})

it('refuses unreviewed payloads, mismatched hashes, private text, undeclared permissions and missing dependencies',async()=>{
  const a = await isolate()
  await a.call('save',{spec,expectedRevision:0})
  const bundle = await a.call('export-bundle',options)
  for (const bad of ['xxx', ' ', '']) await expect(a.call('import-preview',{archiveBase64:bad})).rejects.toThrow()
  const files = workspace.decodeAgentArchive(Buffer.from(bundle.archiveBase64!,'base64'))
  const preview = () => a.call('import-preview',{archiveBase64:workspace.encodeAgentArchive(files).toString('base64')})
  const path = `agents/${spec.id}.json`, original = files.get(path)!
  files.set(path,original.replace('核对','修订'))
  await expect(preview()).rejects.toMatchObject({code:'INVALID_AGENT_PACKAGE_MANIFEST'})
  files.set(path,original)
  files.set('manifest.json',JSON.stringify({...bundle.manifest,permissions:{...bundle.manifest.permissions,write:'deny'}}))
  await expect(preview()).rejects.toMatchObject({code:'INVALID_AGENT_PACKAGE_MANIFEST'})
  const hidden = await a.call('export-bundle',{...options,publisherName:'Bearer abcdefghijklmnopqrstuvwxyz'})
  expect(hidden.canConfirm).toBe(false); expect(hidden.archiveBase64).toBeUndefined()
  expect(JSON.stringify(hidden)).not.toContain('abcdefghijklmnopqrstuvwxyz')
  a.ws.agents.save({...spec,plugins:['not-installed']},1)
  const refused = await a.call('export-bundle',options)
  expect(refused).toMatchObject({canConfirm:false,findings:[{code:'PLUGIN_UNAVAILABLE'}]})
  expect(refused.archiveBase64).toBeUndefined()
})

it('fetches a listed ZIP through the same gate, verifies identity, and restores the installed revision',async()=>{
  const a = await isolate(), b = await isolate()
  a.ws.agents.save(spec,0)
  const pkg = await a.call('export-bundle',options), bytes = Buffer.from(pkg.archiveBase64!,'base64')
  const selection = {id:pkg.manifest.id,version:options.version,sha256:pkg.sha256}
  const item = {...selection,name:spec.name,description:spec.role,license:'MIT',publisher:'Example',bytes:bytes.length,path:`packages/example/${spec.id}/2.1.0/agent.werden-agent.zip`}
  vi.stubGlobal('fetch',vi.fn(async (url:string) => url.endsWith('.zip') ? new Response(bytes) : Response.json({schemaVersion:1,items:[item]})))
  expect(await b.call('community-search',{query:'核对'})).toEqual({items:[{kind:'agent',...item}]})
  item.name = '不同名称'
  await expect(b.call('community-preview',selection)).rejects.toMatchObject({code:'COMMUNITY_INTEGRITY'})
  item.name = spec.name
  const preview = await b.call('community-preview',selection)
  const installed = await b.confirm(preview)
  expect(installed.agents[0]?.provenance?.source).toBe('community')
  const id = installed.entryAgentId
  await b.call('save',{spec:{...installed.agents[0],systemPrompt:'另一种方法'},expectedRevision:1})
  expect(await b.call('rollback',{id,expectedRevision:2,revision:1})).toMatchObject({revision:3,systemPrompt:spec.systemPrompt})
  await b.call('delete',{id,expectedRevision:3})
  expect(await b.call('restore',{id,expectedRevision:4})).toMatchObject({revision:5,archived:false})
  expect((await b.call<AgentRevision[]>('revisions',{id})).map(row=>row.revision)).toEqual([5,4,3,2,1])
})

it('requires a fresh review after a dependency changes or an import is cancelled', async () => {
  const a = await isolate(), b = await isolate()
  const domain = { presetId: 'werden-literature' }
  const provider = { listDomains: () => [domain] }
  a.deps.werdenAgents = b.deps.werdenAgents = provider
  a.ws.agents.save({ ...spec, baseBuiltinId: domain.presetId, plugins: [domain.presetId] }, 0)
  const { archiveBase64 } = await a.call('export-bundle', options)
  const preview = () => b.call('import-preview', { archiveBase64 })
  const reviewed = await preview()
  expect(reviewed.previewToken).toBeTruthy()
  b.deps.werdenAgents = { listDomains: () => [] }
  await expect(b.confirm(reviewed)).rejects.toMatchObject({ code: 'IMPORT_PREVIEW_CHANGED' })
  const blocked = await preview()
  expect(blocked.canConfirm).toBe(false)
  expect(blocked.previewToken).toBeUndefined()
  b.deps.werdenAgents = provider
  await expect(b.confirm(reviewed)).rejects.toMatchObject({ status: 410 })
  const { previewToken } = await preview()
  await expect(hubOperation(b.bridge, 'agents/import-confirm', { previewToken, reviewed: true, conflict: 'reject' }, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
  expect(b.ws.agents.get(spec.id)).toBeUndefined()
})


it('scans, previews, confirms and installs a portable Skill; rejects replay and conflicts', async () => {
  const a = await isolate()
  const content = '---\nname: evidence-check\ndescription: 核对公开证据\n---\n只依据公开材料。'
  const signal = new AbortController().signal
  const upload = await hubOperation(a.bridge, 'skills/upload-preview', { content, publisherId: 'lab', publisherName: 'Lab', version: '1.0.0', license: 'MIT' }, signal) as any
  expect(upload).toMatchObject({ canConfirm: true, conflicts: [], manifest: { id: 'evidence-check' } })
  expect(upload.previewToken).toBeTruthy()
  expect(upload.archiveBase64).toMatch(/^UEs/)
  await expect(hubOperation(a.bridge, 'skills/import-confirm', { previewToken: upload.previewToken, reviewed: false }, signal)).rejects.toMatchObject({ code: 'REVIEW_REQUIRED' })
  const installed = await hubOperation(a.bridge, 'skills/import-confirm', { previewToken: upload.previewToken, reviewed: true }, signal)
  expect(installed).toMatchObject({ installed: 'evidence-check', version: '1.0.0' })
  expect(readFileSync(join(a.ws.dataRoot, 'skills', 'evidence-check', 'SKILL.md'), 'utf8')).toBe(content)
  await expect(hubOperation(a.bridge, 'skills/import-confirm', { previewToken: upload.previewToken, reviewed: true }, signal)).rejects.toMatchObject({ status: 410 })
  const again = await hubOperation(a.bridge, 'skills/upload-preview', { content, publisherId: 'lab', publisherName: 'Lab', version: '1.0.0', license: 'MIT' }, signal) as any
  expect(again).toMatchObject({ canConfirm: false, conflicts: ['evidence-check'] })
  expect(again.previewToken).toBeUndefined()
  const local = await hubOperation(a.bridge, 'skills/local-list', {}, signal) as any
  expect(local.items).toEqual([{ id: 'evidence-check', description: '核对公开证据' }])
  const plugin = JSON.stringify({ schemaVersion: 'werden-plugin.v1', id: 'community/lab/exporter', name: 'Exporter', version: '1.0.0', publisher: { id: 'lab', displayName: 'Lab' }, license: 'MIT', description: 'Export plugin metadata', compatibility: { dsh: '>=0.2.2-rc.5 <0.3.0-0' }, source: { type: 'npm', package: '@lab/exporter', url: 'https://www.npmjs.com/package/@lab/exporter' }, permissions: { network: 'none', subprocess: false, credentials: [] }, provenance: { source: 'local' } })
  const preview = await hubOperation(a.bridge, 'plugins/upload-preview', { content: plugin }, signal) as any
  expect(preview).toMatchObject({ canConfirm: true, path: 'packages/lab/exporter/1.0.0/plugin.werden-plugin.json' })
  const unsafe = await hubOperation(a.bridge, 'plugins/upload-preview', { content: plugin.replace('Export plugin metadata', 'token=sk-test-12345678901234567890') }, signal) as any
  expect(unsafe.canConfirm).toBe(false)
})


it('imports a community Skill only after digest-bound preview and explicit confirmation', async () => {
  const b = await isolate()
  const content = '---\nname: community-check\ndescription: 社区证据核验\n---\n只依据公开证据。'
  const body = Buffer.from(content)
  const manifest = { schemaVersion: 'werden-skill.v1', id: 'community-check', name: 'community-check', version: '1.0.0', publisher: { id: 'example', displayName: 'Example' }, license: 'MIT', description: '社区证据核验', artifact: { path: 'SKILL.md', bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') }, compatibility: { runtimes: ['dsh-native'] }, provenance: { source: 'local' } }
  const built = workspace.previewSkillPackage(manifest, content)
  const bytes = Buffer.from(built.archiveBase64!, 'base64')
  const sha = createHash('sha256').update(bytes).digest('hex')
  const item = { kind: 'skill', id: 'community/example/community-check', version: '1.0.0', name: 'community-check', description: '社区证据核验', license: 'MIT', publisher: 'Example', sha256: sha, bytes: bytes.length, path: 'packages/example/community-check/1.0.0/skill.werden-skill.zip' }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('.zip') ? new Response(bytes) : Response.json({ schemaVersion: 2, items: [item] })))
  const signal = new AbortController().signal
  const preview = await hubOperation(b.bridge, 'skills/community-preview', { id: item.id, version: item.version, sha256: sha }, signal) as any
  expect(preview).toMatchObject({ canConfirm: true, conflicts: [], manifest: { id: 'community-check', provenance: { source: 'community' } } })
  expect(preview.previewToken).toBeTruthy()
  const installed = await hubOperation(b.bridge, 'skills/import-confirm', { previewToken: preview.previewToken, reviewed: true }, signal)
  expect(installed).toMatchObject({ installed: 'community-check', source: 'community' })
  expect(readFileSync(join(b.ws.dataRoot, 'skills', 'community-check', 'SKILL.md'), 'utf8')).toBe(content)
})
