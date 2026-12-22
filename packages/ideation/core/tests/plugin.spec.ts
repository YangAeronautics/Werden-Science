import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as ideation from '../src/index.ts'
import { candidates, card, winner } from './fixtures.ts'

const denied = {code:'OBJECT_SCOPE_DENIED'}, conflict = {code:'VERSION_CONFLICT'}
describe('ideation plugin: role isolation, funnel persistence and clean unload',()=>{
  const dirs:string[]=[]
  afterEach(()=>{for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true})})

  async function boot() {
    const root=mkdtempSync(join(tmpdir(),'werden-ideation-')); dirs.push(root)
    const ctx=new Context()
    ctx.provide('workspaceRegistry',{create:async()=>({id:'ideation-ws'})} as never)
    ctx.provide('sessionController',{create:async()=>({}),prompt:async()=>({}),cancel:async()=>({}),events:async()=>({records:[],hasMore:false}),state:async()=>({running:false})} as never)
    ctx.provide('agents',{list:()=>[],get:()=>undefined} as never)
    await ctx.plugin(workspace,{dataRoot:root}).await()
    await ctx.plugin(agents).await()
    const fiber=ctx.plugin(ideation,{})
    await fiber.await()
    const ws=ctx.werdenWorkspace
    ws.upsertTopic({id:'t1',slug:'funnel',title:'Funnel',updatedAt:0,phase:'ideating'})
    const session=(presetId:string,topicId='t1',parentSessionId?:string)=>{
      const b=ws.bindSession({sessionId:`${topicId}-${presetId}`,presetId,topicId,title:presetId,runtime:'dsh-native',agentRevision:ws.agents.get(presetId)!.revision,...(parentSessionId?{parentSessionId}:{})})
      ws.activateBinding(b.sessionId)
      const events=[{type:'turn/start',seq:3,data:{turn:1}},{type:'tool/call',seq:4,data:{turn:1,callId:'root'}}]
      const exec={rootCallId:'root',signal:new AbortController().signal,agent:{id:b.sessionId,session:{snapshotEvents:()=>events}}} as unknown as ToolRunContext
      return {b,exec}
    }
    return {ctx,fiber,ws,session}
  }

  it.each(['success', 'interrupted'])('commits multiple winners only after a scoped owner decision; split request: %s',async scenario=>{
    const {ctx,fiber,ws,session}=await boot()
    try {
      const supervisor=session('werden-supervisor')
      const author=session('werden-ideation','t1',supervisor.b.sessionId), referee=session('werden-ideation-referee','t1',author.b.sessionId)
      const {author:authorTools,referee:refereeTools}=ctx.werdenIdeation.tools
      expect(authorTools.map(t=>t.name)).toEqual([
        'werden_idea_upsert_candidates',
        'werden_idea_commit_winners',
        'werden_idea_draft_criteria',
        'werden_idea_confirm_criteria',
      ])
      expect(refereeTools.map(t=>t.name)).toEqual(['werden_idea_referee_submit'])
      const authorDomain = ctx.werdenAgents.listDomains().find(d => d.presetId === 'werden-ideation')
      const refereeDomain = ctx.werdenAgents.listDomains().find(d => d.presetId === 'werden-ideation-referee')
      expect(authorDomain?.promptSection).toContain('werden_idea_upsert_candidates')
      expect(authorDomain?.promptSection).toContain('werden_idea_confirm_criteria')
      expect(refereeDomain?.promptSection).toContain('werden_idea_referee_submit')
      const call=(tools:readonly {name:string;execute:(a:Record<string,unknown>,e:ToolRunContext)=>Promise<unknown>}[],name:string,args:Record<string,unknown>,exec:ToolRunContext)=>tools.find(t=>t.name===name)!.execute(args,exec)
      const upsert=authorTools.find(t=>t.name==='werden_idea_upsert_candidates')!
      const review=refereeTools[0]!, commit=authorTools[1]!

      const idea=await ws.createObject('idea','t1',{title:'Funnel'})
      expect(ws.getBinding(author.b.sessionId,true)).toMatchObject({topicId:'t1'})
      expect(ws.topicObjectSnapshot('t1').objects).toContainEqual(expect.objectContaining({objectId:idea.id,kind:'idea',state:'active'}))
      await expect(call(refereeTools,'werden_idea_referee_submit',{objectId:idea.id,expectedDraftRevision:idea.draftRevision,scorecards:candidates.map((_,i)=>card(i))},author.exec)).rejects.toMatchObject(denied)
      await expect(upsert.execute({objectId:idea.id,expectedDraftRevision:idea.draftRevision,goal:'Study treatment',candidates},referee.exec)).rejects.toMatchObject(denied)
      const first=await upsert.execute({objectId:idea.id,expectedDraftRevision:idea.draftRevision,goal:'Study treatment',candidates},author.exec) as {draftRevision:number;stage:string}
      expect(first).toMatchObject({stage:'diverging',candidateCount:10})
      await expect(upsert.execute({objectId:idea.id,expectedDraftRevision:idea.draftRevision,candidates},author.exec)).rejects.toMatchObject(conflict)

      const scored=await review.execute({objectId:idea.id,expectedDraftRevision:first.draftRevision,scorecards:candidates.map((_,i)=>card(i,i<4?'shortlist':'revise'))},referee.exec) as {draftRevision:number;stage:string}
      expect(scored.stage).toBe('scoring')
      let rev=scored.draftRevision
      for(const [index,id] of ['I0','I1','I2','I3'].entries()) {
        const attackResult=await review.execute({objectId:idea.id,expectedDraftRevision:rev,iteration:{round:1,candidateId:id,steelMan:'Best case',attacks:[{id:`A${index}`,severity:'MAJOR',failureMode:'bias',critique:'Selection bias',defenseHint:'Randomize'}]}},referee.exec) as {draftRevision:number}
        const response=await upsert.execute({objectId:idea.id,expectedDraftRevision:attackResult.draftRevision,candidateId:id,round:1,revisionResponse:{summaryOfChanges:'Randomized',addressedAttackIds:[`A${index}`],remainingRisks:[],updatedIfThen:'If randomized then outcome changes'}},author.exec) as {draftRevision:number}
        rev=response.draftRevision
      }

      const service = ctx.werdenAgents.objectDecisions
      ctx.effect(() => service.attachAuthority(async () => 'workspace-write'))
      const sessionId = author.b.sessionId, name = 'werden_idea_commit_winners', signal = author.exec.signal
      const approvedCall = (outcome: string) => ({ name, rootCallId: 'root', callId: 'root', signal,
        agent: { id: sessionId, session: { snapshotEvents: () => [
          { type: 'turn/start', seq: 3, data: { turn: 1 } }, { type: 'tool/call', seq: 4, data: { turn: 1, name, callId: 'root' } },
          { type: 'approval/asked', seq: 5, data: { id: 'a', toolName: name, callId: 'root' } }, { type: 'approval/decided', seq: 6, data: { id: 'a', outcome } },
        ] } } }) as unknown as ToolRunContext
      const args = { objectId: idea.id, expectedDraftRevision: rev, splitIntoSeparateObjects: true, winners: [winner('I0'), winner('I1')].map(w => ({ ...w,
        l1ResearcherSignoff: { ...w.l1ResearcherSignoff, confirmedByUser: false },
      })) }
      await expect(commit.execute({ ...args, winners: [winner('I0')] }, approvedCall('allowed-once'))).rejects.toThrow('不得代替研究者')
      expect(ws.questionCanvas.listPendingProposals('t1')).toEqual([])
      await expect(commit.execute(args, approvedCall('rejected'))).rejects.toMatchObject({ code: 'DECISION_FORBIDDEN' })
      expect(service.pending(sessionId)).toEqual([])
      await expect(commit.execute(args, approvedCall('allowed-once'))).resolves.toMatchObject({ status: 'pending', proposedCount: 2 })
      expect(service.pending(referee.b.sessionId)).toEqual([])
      const [row] = service.pending(sessionId)
      expect(row!.detail).toContain('最小实验')
      expect(row!.detail).toContain('1 项待确认的空白构想建点建议：')
      expect(row!.detail).toContain('Winner I1')
      expect(ws.questionCanvas.listPendingProposals('t1')).toEqual([])
      expect(JSON.parse(await ws.objects.read(idea.id,'idea.json')).selected).toEqual([])
      const answer = { decision: 'accept', expectedRevision: rev, digest: row!.digest } as const
      if (scenario === 'interrupted') vi.spyOn(ws.questionCanvas, 'createProposal').mockImplementationOnce(() => { throw Error('Interrupted') })
      const receipt = await service.answer(sessionId, row!.id, answer, signal)
      expect(receipt).toMatchObject({ status: 'applied', draftRevision: rev + 1 })
      expect(receipt.reason).toContain(scenario === 'interrupted' ? '未成功提交' : '须在画布另行确认')
      expect(await service.answer(sessionId, row!.id, answer, signal)).toEqual(receipt)
      const main=JSON.parse(await ws.objects.read(idea.id,'idea.json'))
      expect(main.selected).toMatchObject([{ candidateId:'I0', l1ResearcherSignoff:{confirmedByUser:true} }, { candidateId:'I1', l1ResearcherSignoff:{confirmedByUser:true} }])
      expect(main.context.stage).toBe('committed')
      expect(ws.topicObjectSnapshot('t1').objects).toHaveLength(1)
      expect(ws.objects.decisionStamp(idea.id)?.id).toBe(row!.id)
      expect(ws.questionCanvas.listPendingProposals('t1')).toHaveLength(scenario === 'interrupted' ? 0 : 1)
      const resume = { ...args, winners: [], expectedDraftRevision: rev + 1, resumeSplitDecisionId: row!.id }
      await expect(commit.execute(resume, approvedCall('rejected'))).rejects.toMatchObject({ code: 'DECISION_FORBIDDEN' })
      await expect(commit.execute(resume, approvedCall('allowed-once'))).resolves.toMatchObject({ status: 'canvas-proposals' })
      const proposals = ws.questionCanvas.listPendingProposals('t1')
      expect(proposals).toHaveLength(1)
      expect(proposals[0]).toMatchObject({ kind: 'create_object', payload: { kind: 'idea', title: 'Winner I1', parentSelectionObjectId: idea.id, candidateId: 'I1' } })
      ws.questionCanvas.rejectProposal(proposals[0]!.id)
      await expect(commit.execute(resume, approvedCall('allowed-once'))).resolves.toMatchObject({ proposals: [{ status: 'rejected' }] })
      expect(ws.questionCanvas.listPendingProposals('t1')).toEqual([])
      expect(ws.topicObjectSnapshot('t1').objects).toHaveLength(1)
      expect((await ws.objects.inspect(idea.id)).draftRevision).toBe(rev + 1)
    } finally {
      await fiber.dispose()
      expect(ctx.get('werdenIdeation')).toBeUndefined()
      await ctx.fiber.dispose()
    }
  })

  it('drafts and confirms verification criteria via ObjectDecisions and invalidates confirmation on edits', async () => {
    const { ctx, fiber, ws, session } = await boot()
    try {
      const supervisor = session('werden-supervisor')
      const author = session('werden-ideation', 't1', supervisor.b.sessionId)
      const referee = session('werden-ideation-referee', 't1', author.b.sessionId)
      const { author: authorTools, referee: refereeTools } = ctx.werdenIdeation.tools
      const upsert = authorTools.find(t => t.name === 'werden_idea_upsert_candidates')!
      const commit = authorTools.find(t => t.name === 'werden_idea_commit_winners')!
      const draftTool = authorTools.find(t => t.name === 'werden_idea_draft_criteria')!
      const confirmTool = authorTools.find(t => t.name === 'werden_idea_confirm_criteria')!
      const review = refereeTools[0]!

      const idea = await ws.createObject('idea', 't1', { title: 'Criteria Funnel' })
      const first = await upsert.execute({ objectId: idea.id, expectedDraftRevision: idea.draftRevision, goal: 'Study', candidates }, author.exec) as { draftRevision: number; objectId: string; title: string }
      expect(upsert.output.presentationMeta?.({}, first as never)).toMatchObject({ deliverable: true, deliverableKind: 'idea', objectId: idea.id })
      const scored = await review.execute({ objectId: idea.id, expectedDraftRevision: first.draftRevision, scorecards: candidates.map((_, i) => card(i, i < 4 ? 'shortlist' : 'revise')) }, referee.exec) as { draftRevision: number }
      let rev = scored.draftRevision
      for (const [index, id] of ['I0', 'I1', 'I2', 'I3'].entries()) {
        const atk = await review.execute({ objectId: idea.id, expectedDraftRevision: rev, iteration: { round: 1, candidateId: id, steelMan: 'Best', attacks: [{ id: `A${index}`, severity: 'MAJOR', failureMode: 'bias', critique: 'Bias', defenseHint: 'Fix' }] } }, referee.exec) as { draftRevision: number }
        const res = await upsert.execute({ objectId: idea.id, expectedDraftRevision: atk.draftRevision, candidateId: id, round: 1, revisionResponse: { summaryOfChanges: 'Fixed', addressedAttackIds: [`A${index}`], remainingRisks: [], updatedIfThen: 'If fixed then better' } }, author.exec) as { draftRevision: number }
        rev = res.draftRevision
      }

      const service = ctx.werdenAgents.objectDecisions
      ctx.effect(() => service.attachAuthority(async () => 'workspace-write'))
      const sessionId = author.b.sessionId, signal = author.exec.signal
      const callCtx = (name: string) => ({
        name, rootCallId: 'root', callId: 'root', signal,
        agent: {
          id: sessionId,
          session: {
            snapshotEvents: () => [
              { type: 'turn/start', seq: 3, data: { turn: 1 } },
              { type: 'tool/call', seq: 4, data: { turn: 1, name, callId: 'root' } },
              { type: 'approval/asked', seq: 5, data: { id: 'a', toolName: name, callId: 'root' } },
              { type: 'approval/decided', seq: 6, data: { id: 'a', outcome: 'allowed-once' } },
            ],
          },
        },
      }) as unknown as ToolRunContext

      // Model may not pre-confirm criteria during winner commit.
      const forged = { ...winner('I0'), l1ResearcherSignoff: { ...winner('I0').l1ResearcherSignoff, confirmedByUser: false }, hypothesisContract: { ...winner('I0').hypothesisContract, verificationCriteria: { dataset: 'D', metric: 'M', method: 'X' }, criteriaConfirmed: true } }
      await expect(commit.execute({ objectId: idea.id, expectedDraftRevision: rev, winners: [forged] }, callCtx('werden_idea_commit_winners'))).rejects.toThrow('不得代替研究者确认验证标准')

      // Commit a legacy-like winner without verificationCriteria first.
      const baseWinner = { ...winner('I0'), l1ResearcherSignoff: { ...winner('I0').l1ResearcherSignoff, confirmedByUser: false } }
      await commit.execute({ objectId: idea.id, expectedDraftRevision: rev, winners: [baseWinner] }, callCtx('werden_idea_commit_winners'))
      const [winCard] = service.pending(sessionId)
      const winReceipt = await service.answer(sessionId, winCard!.id, { decision: 'accept', expectedRevision: rev, digest: winCard!.digest }, signal)
      expect(winReceipt.status).toBe('applied')
      rev = winReceipt.draftRevision!
      expect(ws.objects.ideaDispatchState(idea.id)).toEqual({ dispatchable: false, criteriaBlocker: 'missing-criteria' })

      // Model drafts criteria -> still unconfirmed and not dispatchable.
      const drafted = await draftTool.execute({ objectId: idea.id, expectedDraftRevision: rev, verificationCriteria: { dataset: 'Bench-A', metric: 'Recall@10', method: 'Equal-budget baseline' } }, author.exec) as { draftRevision: number }
      rev = drafted.draftRevision
      expect(ws.objects.ideaDispatchState(idea.id)).toEqual({ dispatchable: false, criteriaBlocker: 'unconfirmed-criteria' })

      // Model proposes confirmation via ObjectDecisions -> researcher confirms in chat -> dispatchable!
      await expect(confirmTool.execute({ objectId: idea.id, expectedDraftRevision: rev }, callCtx('werden_idea_confirm_criteria'))).resolves.toMatchObject({ status: 'pending', candidateId: 'I0' })
      const [critCard] = service.pending(sessionId)
      expect(critCard!.title).toContain('确认验证标准')
      expect(critCard!.detail).toContain('Bench-A')
      const critReceipt = await service.answer(sessionId, critCard!.id, { decision: 'accept', expectedRevision: rev, digest: critCard!.digest }, signal)
      expect(critReceipt.status).toBe('applied')
      rev = critReceipt.draftRevision!
      expect(ws.objects.ideaDispatchState(idea.id)).toEqual({ dispatchable: true, criteriaBlocker: null })

      // Editing criteria invalidates prior confirmation immediately.
      const revised = await draftTool.execute({ objectId: idea.id, expectedDraftRevision: rev, verificationCriteria: { dataset: 'Bench-B', metric: 'Recall@10', method: 'Equal-budget baseline' } }, author.exec) as { draftRevision: number }
      rev = revised.draftRevision
      expect(ws.objects.ideaDispatchState(idea.id)).toEqual({ dispatchable: false, criteriaBlocker: 'unconfirmed-criteria' })
    } finally {
      await fiber.dispose()
      expect(ctx.get('werdenIdeation')).toBeUndefined()
      await ctx.fiber.dispose()
    }
  })
})
