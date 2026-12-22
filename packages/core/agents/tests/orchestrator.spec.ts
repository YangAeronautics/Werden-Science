import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it, vi } from 'vitest'
import type { BridgeOpen } from '@werden-science/dsh-contracts'
import { Orchestrator } from '../src/orchestrator.ts'

it('opens independent topic conversations and keeps failure local', async () => {
  const ctx = new Context(), dataRoot = mkdtempSync(join(tmpdir(),'werden-fresh-'))
  const fiber = ctx.plugin(workspace,{dataRoot}); await fiber.await()
  const create = vi.fn(async (req:{sessionId:string;agentPreset:string}) => req)
  const engine = new Orchestrator(ctx.werdenWorkspace,{create,prompt:vi.fn(),admit:async()=>'absent',cancel:vi.fn()})
  const scope = {presetId:'werden-supervisor',topicId:'t'}
  try {
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({id:'t',slug:'topic',title:'Topic',phase:'ideating',updatedAt:1})
    const [old,duplicate] = await Promise.all([engine.ensureSession(scope),engine.ensureSession(scope)])
    expect(duplicate.sessionId).toBe(old.sessionId)
    expect(create).toHaveBeenCalledTimes(1)
    // Supervisor is strictly one singleton session per topic even if fresh:true is requested concurrently.
    const [one,two] = await Promise.all([engine.ensureSession({...scope,fresh:true}),engine.ensureSession({...scope,fresh:true})])
    expect(one.sessionId).toBe(old.sessionId)
    expect(two.sessionId).toBe(old.sessionId)
    expect(create).toHaveBeenCalledTimes(1)
    expect(await engine.ensureSession({...scope,sessionId:old.sessionId})).toEqual(old)
    // Specialist presets can still open multiple independent fresh sessions in the same topic.
    const specScope = { presetId: 'werden-ideation', topicId: 't' }
    const [specA, specB] = await Promise.all([
      engine.ensureSession({ ...specScope, fresh: true }),
      engine.ensureSession({ ...specScope, fresh: true }),
    ])
    expect(new Set([specA.sessionId, specB.sessionId, old.sessionId]).size).toBe(3)
    expect(create).toHaveBeenCalledTimes(3)
    ws.upsertTopic({id:'other',slug:'other',title:'Other',phase:'ideating',updatedAt:1})
    const foreign = await engine.ensureSession({...scope,topicId:'other'})
    await expect(engine.ensureSession({presetId:scope.presetId} as BridgeOpen)).rejects.toMatchObject({code:'TOPIC_REQUIRED'})
    expect(foreign.topicId).not.toBe(old.topicId)
    expect(foreign.sessionId).not.toBe(old.sessionId)
    const before = ws.listBindings()
    create.mockRejectedValueOnce(new Error('host offline'))
    await expect(engine.ensureSession({...specScope,fresh:true})).rejects.toThrow('host offline')
    expect(ws.listBindings()).toEqual(before)
    expect((await engine.ensureSession(specScope)).sessionId).toBe(specB.sessionId)
    expect(ws.listBindings(true).filter(b=>b.state==='archived')).toHaveLength(1)
  } finally { await engine.dispose(); await fiber.dispose(); await ctx.fiber.dispose(); rmSync(dataRoot,{recursive:true,force:true}) }
})

it('recreates an active binding when the host lost its native session', async () => {
  const ctx = new Context(), dataRoot = mkdtempSync(join(tmpdir(), 'werden-recover-'))
  const fiber = ctx.plugin(workspace, { dataRoot }); await fiber.await()
  const create = vi.fn(async (req: { sessionId: string; agentPreset: string }) => req)
  const engine = new Orchestrator(ctx.werdenWorkspace, {
    create,
    available: async sessionId => sessionId !== 'missing',
    prompt: vi.fn(),
    admit: async () => 'absent',
    cancel() {},
  })
  try {
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't', slug: 'topic', title: 'Topic', phase: 'ideating', updatedAt: 1 })
    const binding = await engine.ensureSession({ presetId: 'werden-supervisor', topicId: 't' })
    ws.archiveBinding(binding.sessionId, binding.revision ?? 1)
    ws.bindSession({ ...binding, sessionId: 'missing', state: 'active' }, { fresh: true })
    const recovered = await engine.ensureSession({ sessionId: 'missing', topicId: 't', presetId: 'werden-supervisor' })
    expect(recovered.sessionId).toBe('missing')
    expect(create).toHaveBeenLastCalledWith({
      sessionId: 'missing', cwd: dataRoot, agentPreset: 'werden-supervisor',
    })
  } finally {
    await engine.dispose(); await fiber.dispose(); await ctx.fiber.dispose(); rmSync(dataRoot, { recursive: true, force: true })
  }
})

it('pins each launch to its own revision and resumes that revision after later edits', async()=>{
  const ctx=new Context(),dataRoot=mkdtempSync(join(tmpdir(),'werden-session-rev-'))
  const fiber=ctx.plugin(workspace,{dataRoot});await fiber.await()
  const create=vi.fn(async (request:{sessionId:string;agentPreset:string})=>request)
  const engine=new Orchestrator(ctx.werdenWorkspace,{create,prompt:vi.fn(),admit:async()=>'absent',cancel:vi.fn()})
  try {
    ctx.werdenWorkspace.upsertTopic({id:'t',title:'Topic',slug:'topic',phase:'ideating',updatedAt:1})
    const first=await engine.ensureSession({presetId:'werden-ideation',topicId:'t'})
    const pinned=engine.pinned(first)
    ctx.werdenWorkspace.agents.save({...pinned,systemPrompt:'新版角色提示词'},pinned.revision)
    const fresh=await engine.ensureSession({presetId:pinned.id,topicId:'t',fresh:true})
    expect(fresh.sessionId).not.toBe(first.sessionId)
    expect(engine.pinned(fresh).systemPrompt).toBe('新版角色提示词')
    expect(engine.pinned(await engine.ensureSession({sessionId:first.sessionId,presetId:pinned.id}))).toEqual(pinned)
    expect(create).toHaveBeenCalledTimes(2)
    const external = ctx.werdenWorkspace.agents.save({...engine.pinned(fresh),id:'external-ideas',kind:'custom',runtime:'codex'},0)
    await expect(engine.ensureSession({presetId:external.id,topicId:'t',fresh:true})).rejects.toMatchObject({code:'EXTERNAL_RUNTIME_REQUIRED'})
    expect(create).toHaveBeenCalledTimes(2)
    expect((await engine.ensureSession({sessionId:first.sessionId})).sessionId).toBe(first.sessionId)
    for(const input of [{sessionId:'unmanaged'}, {sessionId:first.sessionId,presetId:'wrong'}, {sessionId:first.sessionId,topicId:'other'}, {sessionId:first.sessionId,fresh:true}]) {
      await expect(engine.ensureSession(input as BridgeOpen)).rejects.toMatchObject({code:'SESSION_SCOPE'})
    }
    const ws=ctx.werdenWorkspace
    for(const id of ['older','newer']){
      ws.bindSession({sessionId:id,topicId:'t',presetId:pinned.id,title:id,state:'active'})
    }
    expect((await engine.ensureSession({topicId:'t',presetId:pinned.id})).sessionId).toBe('newer')
    ws.appendEvent('session-message',{sessionId:'older'})
    expect((await engine.ensureSession({topicId:'t',presetId:pinned.id})).sessionId).toBe('older')
    ws.archiveBinding('older',1)
    await expect(engine.ensureSession({sessionId:'older'})).rejects.toMatchObject({code:'SESSION_SCOPE'})
    expect((await engine.ensureSession({topicId:'t',presetId:pinned.id})).sessionId).toBe('newer')
  } finally {await engine.dispose();await fiber.dispose();await ctx.fiber.dispose();rmSync(dataRoot,{recursive:true,force:true})}
})

it('merges optional registered base domains into builtin and derived presets without failing when disabled', async () => {
  const ctx = new Context(), dataRoot = mkdtempSync(join(tmpdir(), 'werden-base-domain-'))
  const fiber = ctx.plugin(workspace, { dataRoot }); await fiber.await()
  const engine = new Orchestrator(ctx.werdenWorkspace, {
    create: vi.fn(async (req: { sessionId: string; agentPreset: string }) => req),
    prompt: vi.fn(),
    admit: async () => 'absent',
    cancel: vi.fn(),
  })
  try {
    const ws = ctx.werdenWorkspace
    const figuresSpec = ws.agents.get('werden-figures')!
    const experimentSpec = ws.agents.get('werden-experiment')!

    // When werden-figure-studio is disabled (domain not registered), domainFor skips gracefully without SPECIALIST_DISABLED
    expect(engine.domainFor(figuresSpec)).toMatchObject({
      presetId: 'werden-figures',
      nodeKind: 'figure',
      promptSection: '',
      tools: [],
    })

    const plotTool = { name: 'werden_plot_scaffold' } as unknown as Parameters<typeof engine.registerSpecialistDomain>[0]['tools'][number]
    const freezeTool = { name: 'werden_figure_freeze' } as unknown as Parameters<typeof engine.registerSpecialistDomain>[0]['tools'][number]
    const offFigures = engine.registerSpecialistDomain({
      presetId: 'werden-figures',
      nodeKind: 'figure',
      promptSection: 'figure-rhetoric-prompt',
      tools: [plotTool, freezeTool],
      skills: [],
    })
    const offExperiment = engine.registerSpecialistDomain({
      presetId: 'werden-experiment',
      nodeKind: 'experiment',
      promptSection: 'experiment-figure-prompt',
      tools: [plotTool],
      skills: [],
    })

    expect(engine.domainFor(figuresSpec)).toMatchObject({
      presetId: 'werden-figures',
      nodeKind: 'figure',
      promptSection: 'figure-rhetoric-prompt',
      tools: [plotTool, freezeTool],
    })
    expect(engine.domainFor(experimentSpec)).toMatchObject({
      presetId: 'werden-experiment',
      nodeKind: 'experiment',
      promptSection: 'experiment-figure-prompt',
      tools: [plotTool],
    })

    const offAddon = engine.registerSpecialistDomain({ presetId: 'optional-addon', extendsPreset: 'werden-figures', nodeKind: 'figure', promptSection: 'addon enabled', skills: [], tools: [freezeTool] })
    expect(engine.domainFor(figuresSpec).promptSection).toContain('addon enabled')
    expect(engine.domainFor(experimentSpec).promptSection).not.toContain('addon enabled')
    offAddon()
    expect(engine.domainFor(figuresSpec).promptSection).not.toContain('addon enabled')

    // Derived custom preset inherits base domain and deduplicates overlapping tools when explicitly adding another plugin
    const derived = ws.agents.clone('werden-figures', 'custom-figures-viz', '定制制图分身')
    expect(engine.domainFor(derived).tools.map(t => t.name)).toEqual(['werden_plot_scaffold', 'werden_figure_freeze'])
    const withOverlap = ws.agents.save({ ...derived, plugins: ['werden-experiment'] }, derived.revision)
    const merged = engine.domainFor(withOverlap)
    expect(merged.tools.map(t => t.name)).toEqual(['werden_plot_scaffold', 'werden_figure_freeze'])
    expect(merged.promptSection).toContain('experiment-figure-prompt')
    expect(merged.promptSection).toContain('figure-rhetoric-prompt')

    // Explicit missing plugin still fails fast with SPECIALIST_DISABLED
    const withMissing = ws.agents.save({ ...withOverlap, plugins: ['werden-literature'] }, withOverlap.revision)
    expect(() => engine.domainFor(withMissing)).toThrow('板块未启用')

    // The audit referee survives experiment being disabled: its manuscript addon remains selectable.
    const auditSpec = ws.agents.get('werden-audit-referee')!
    const auditTool = { name: 'werden_manuscript_check_evidence_map' } as unknown as Parameters<typeof engine.registerSpecialistDomain>[0]['tools'][number]
    const offManuscriptAudit = engine.registerSpecialistDomain({
      presetId: 'werden-manuscript-audit', extendsPreset: 'werden-audit-referee',
      nodeKind: 'manuscript', promptSection: 'manuscript audit addon', skills: [], tools: [auditTool],
    })
    expect(engine.domainFor(auditSpec)).toMatchObject({ promptSection: 'manuscript audit addon', tools: [auditTool] })
    offManuscriptAudit()
    expect(engine.domainFor(auditSpec)).toMatchObject({ promptSection: '', tools: [] })

    // Unregistering optional base domain returns to clean empty state without throwing
    offFigures()
    offExperiment()
    expect(engine.domainFor(figuresSpec)).toMatchObject({
      presetId: 'werden-figures',
      nodeKind: 'figure',
      promptSection: '',
      tools: [],
    })
  } finally {
    await engine.dispose()
    await fiber.dispose()
    await ctx.fiber.dispose()
    rmSync(dataRoot, { recursive: true, force: true })
  }
})

it('opens the actively running or most recent dispatched child session when selecting a specialist preset', async () => {
  const ctx = new Context(), dataRoot = mkdtempSync(join(tmpdir(), 'werden-specialist-pick-'))
  const fiber = ctx.plugin(workspace, { dataRoot }); await fiber.await()
  const engine = new Orchestrator(ctx.werdenWorkspace, {
    create: vi.fn(async (req: { sessionId: string; agentPreset: string }) => req),
    prompt: vi.fn(),
    admit: async () => 'absent',
    cancel: vi.fn(),
  })
  try {
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't', title: 'Topic', slug: 'topic', phase: 'surveying', updatedAt: 1 })
    engine.registerSpecialistDomain({ presetId: 'werden-literature', nodeKind: 'survey', tools: [], skills: [], promptSection: 'lit' })

    const sup = await engine.ensureSession({ presetId: 'werden-supervisor', topicId: 't' })
    const emptyStandalone = await engine.ensureSession({ presetId: 'werden-literature', topicId: 't' })
    expect(emptyStandalone.parentSessionId).toBeUndefined()

    // Supervisor delegates a live child literature session
    const run = await engine.delegation.start({
      agentId: 'werden-literature',
      parentSessionId: sup.sessionId,
      topicId: 't',
      task: '检索最新蒸馏技术文献',
    })
    await engine.drain()
    expect(run.sessionId).toBeTruthy()

    // Clicking the specialist on the top bar must land on the running child session, not the empty standalone one
    const openedWhileRunning = await engine.ensureSession({ presetId: 'werden-literature', topicId: 't' })
    expect(openedWhileRunning.sessionId).toBe(run.sessionId)
    expect(openedWhileRunning.parentSessionId).toBe(sup.sessionId)

    // Even after completion, if the child session had the most recent activity, reopening selects it
    ws.appendEvent('session-delta', { sessionId: run.sessionId! })
    engine.delegation.noteNative(run.sessionId!, 'completed', '调研已完成')
    const openedAfterDone = await engine.ensureSession({ presetId: 'werden-literature', topicId: 't' })
    expect(openedAfterDone.sessionId).toBe(run.sessionId)

    // Explicitly requesting fresh still creates a clean standalone session without parentSessionId
    const fresh = await engine.ensureSession({ presetId: 'werden-literature', topicId: 't', fresh: true })
    expect(fresh.sessionId).not.toBe(run.sessionId)
    expect(fresh.parentSessionId).toBeUndefined()
  } finally {
    await engine.dispose()
    await fiber.dispose()
    await ctx.fiber.dispose()
    rmSync(dataRoot, { recursive: true, force: true })
  }
})

it('registers context contributors once, sorts them and notifies live sessions', async () => {
  const ctx = new Context(), dataRoot = mkdtempSync(join(tmpdir(),'werden-contrib-'))
  const fiber = ctx.plugin(workspace,{dataRoot}); await fiber.await()
  const engine = new Orchestrator(ctx.werdenWorkspace,{create:vi.fn(),prompt:vi.fn(),admit:async()=>'absent',cancel:vi.fn()})
  try {
    const changes = vi.fn()
    const stop = engine.onDomainsChanged(changes)
    const make = (id: string, order: number) => ({ id, order, label: id, isEnabled: () => true, render: () => '', tools: () => [] })
    const knowledge = make('werden-knowledge', 320)
    const off = engine.registerContextContributor(knowledge)
    const offEarly = engine.registerContextContributor(make('early', 10))
    expect(engine.listContextContributors().map(c => c.id)).toEqual(['early', 'werden-knowledge'])
    expect(() => engine.registerContextContributor(make('werden-knowledge', 1))).toThrow(expect.objectContaining({ code: 'CONTRIBUTOR_EXISTS' }))
    expect(() => engine.registerContextContributor(make('Bad Id', 1))).toThrow(expect.objectContaining({ code: 'INVALID_CONTRIBUTOR' }))
    expect(changes).toHaveBeenCalledTimes(2)
    off(); off()
    expect(changes).toHaveBeenCalledTimes(3)
    expect(engine.listContextContributors().map(c => c.id)).toEqual(['early'])
    const again = engine.registerContextContributor(knowledge)
    off()
    expect(engine.listContextContributors()).toHaveLength(2)
    stop(); again(); offEarly()
    expect(changes).toHaveBeenCalledTimes(4)
    expect(engine.listContextContributors()).toEqual([])
    engine.registerContextContributor(make('left-over', 1))
  } finally { await engine.dispose(); expect(engine.listContextContributors()).toEqual([]); await fiber.dispose(); await ctx.fiber.dispose(); rmSync(dataRoot,{recursive:true,force:true}) }
})
