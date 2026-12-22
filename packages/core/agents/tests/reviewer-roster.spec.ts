import { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import * as workspace from '@werden-science/dsh-workspace'
import { Orchestrator } from '../src/orchestrator.ts'
import { rolePermitsTool, sharedReadNames } from '../src/role-tools.ts'

const def = (name: string) => defineTool({ name, description: name, parameters: {}, output: {schema:{type:'null'},render:()=>[]}, async execute(){return null} })

it('shares only library reads, and lets each authorized coordinator create a separate auditor session', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'werden-review-')), ctx = new Context()
  const fiber = ctx.plugin(workspace, { dataRoot }); await fiber.await()
  const ws = ctx.werdenWorkspace
  const service = new Orchestrator(ws, {async create(x){return x}, async admit(){return 'absent'}, async prompt(){}, cancel(){} })
  try {
    ws.upsertTopic({id:'t', title:'Study', slug:'study', phase:'ideating', updatedAt:1})
    const members = ['werden-experiment','werden-manuscript','werden-ideation']
    const [experiment, manuscript, ideation] = await Promise.all(members.map(presetId=>service.ensureSession({presetId, topicId:'t'})))
    const audit = 'werden-audit-referee', blind = 'werden-ideation-referee'
    // An unregistered subagent with no declared plugins must not leak into the roster.
    expect(service.domainChildren(manuscript!)).toHaveLength(0)
    // Enabling an add-on that extends the referee makes it dispatchable from that coordinator.
    const stopAddon = service.registerSpecialistDomain({presetId:'werden-manuscript-audit', extendsPreset:audit, nodeKind:'manuscript', promptSection:'manuscript audit addon', skills:[], tools:[]})
    expect(service.domainChildren(manuscript!).map(m=>m.id)).toEqual([audit])
    stopAddon()
    expect(service.domainChildren(manuscript!)).toHaveLength(0)
    const release = service.registerSpecialistDomain({presetId:audit, nodeKind:'experiment', promptSection:'audit', skills:[], tools:[def('werden_audit_submit_report'),def('werden_idea_commit_winners')]})
    const stopBlind = service.registerSpecialistDomain({presetId:blind, nodeKind:'idea', promptSection:'blind', skills:[], tools:[]})
    const names = (id: string) => service.domainFor(ws.agents.get(id)!).tools.map(t=>t.name)
    expect(names(audit)).toEqual(['werden_audit_submit_report'])
    expect(()=>service.registerSharedReadTools([def('werden_paper_read'),def('werden_paper_import')])).toThrow(expect.objectContaining({code:'NOT_SHARED_READ_TOOL'}))
    expect(names(audit)).not.toContain('werden_paper_read')
    const share = service.registerSharedReadTools([...sharedReadNames].map(def))
    expect(names(audit)).toHaveLength(9)
    expect(names('werden-ideation')).toEqual([...sharedReadNames])
    expect(names('werden-supervisor')).toEqual([...sharedReadNames])
    expect(names(audit)).not.toContain('werden_paper_import')
    expect(()=>service.registerSharedReadTools([def('werden_paper_read')])).toThrow(expect.objectContaining({code:'SHARED_TOOL_EXISTS'}))
    const a = service.dispatch(experiment!.sessionId,{presetId:audit, task:'核查实验'})
    const b = service.dispatch(manuscript!.sessionId,{presetId:audit, task:'核查稿件'})
    expect(a.sessionId).not.toBe(b.sessionId)
    expect(ws.getBinding(b.sessionId)?.parentSessionId).toBe(manuscript!.sessionId)
    expect(service.domainChildren(ideation!).map(m=>m.id)).toEqual([blind])
    expect(()=>service.dispatch(ideation!.sessionId,{presetId:audit, task:'越权'})).toThrow(expect.objectContaining({code:'DISPATCH_SCOPE'}))
    expect(()=>service.sendToSession(manuscript!.sessionId,a.sessionId,'越界')).toThrow(expect.objectContaining({code:'SESSION_SCOPE'}))
    const owner = ws.agents.get('werden-manuscript')!
    ws.agents.save({...owner, hierarchy:{...owner.hierarchy, disabledDelegatableAgentIds:[audit]}}, owner.revision)
    expect(service.domainChildren(manuscript!)).toHaveLength(0)
    expect(service.domainChildren(experiment!).map(m=>m.id)).toEqual([audit])
    expect(rolePermitsTool({...owner, baseBuiltinId:'werden-audit-referee'}, 'werden_audit_submit_report')).toBe(false)
    share(); share(); expect(names(audit)).toEqual(['werden_audit_submit_report'])
    stopBlind(); release(); expect(service.domainChildren(experiment!)).toHaveLength(0)
  } finally {await service.dispose(); await fiber.dispose(); await ctx.fiber.dispose(); rmSync(dataRoot,{recursive:true,force:true})}
})
