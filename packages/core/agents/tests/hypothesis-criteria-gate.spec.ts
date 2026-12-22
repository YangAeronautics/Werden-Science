import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { describe, expect, it } from 'vitest'
import * as workspace from '@werden-science/dsh-workspace'
import type { IdeaDocument } from '@werden-science/dsh-contracts'
import { Orchestrator } from '../src/index.ts'
import { sessionTools } from '../src/tools.ts'

function ideaDoc(options: {
  signed?: boolean
  criteria?: { dataset: string; metric: string; method: string }
  confirmed?: boolean
} = {}): IdeaDocument {
  const { signed = true, criteria, confirmed } = options
  return {
    schemaVersion: 1,
    context: { goal: 'Verify criteria gate', stage: signed ? 'committed' : 'iterating' },
    candidates: [{
      id: 'C1',
      title: 'Sparse retrieval',
      lens: 'mechanism_shift' as unknown as IdeaDocument['candidates'][number]['lens'],
      originMode: 'problem_first',
      ifThenDraft: 'If sparse routing then faster recall',
      summary: 'Sparse routing',
      status: signed ? 'selected' : 'iterating',
    }].map(c => ({ ...c, lens: 'cross_pollination' as const })),
    scorecards: [],
    iterations: [],
    selected: [{
      candidateId: 'C1',
      title: 'Sparse retrieval',
      contributionType: 'novel_method',
      twoSentenceStory: { problemAndConsequence: 'Slow recall', methodAndWhyItWorks: 'Sparse routing' },
      l1ResearcherSignoff: { whoHurts: 'Users', whoseDecisionChanges: 'Engineers', stillCareIn3Years: true, confirmedByUser: signed },
      hypothesisContract: {
        subkind: 'empirical',
        mainHypothesis: { statement: 'H1', scopeConditions: 'Long ctx', mechanism: 'Routing', predictedOutcome: 'Higher recall' },
        rivals: [{ label: 'R0', kind: 'null', statement: 'No effect', contrastingPrediction: 'Flat' }],
        killCriterion: 'No gain',
        minimumDiscriminatingTest: 'Controlled A/B',
        ...(criteria ? { verificationCriteria: criteria } : {}),
        ...(confirmed !== undefined ? { criteriaConfirmed: confirmed } : {}),
      },
      outcomeState: 'ready_to_test',
    }],
  }
}

describe('experiment dispatch gate for idea verification criteria', () => {
  it('blocks both werden_dispatch_session and delegate_agent (native and external) until criteria are complete and confirmed', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'werden-criteria-gate-'))
    const ctx = new Context()
    const fiber = ctx.plugin(workspace, { dataRoot })
    await fiber.await()

    const host = {
      create: async (request: { sessionId: string; agentPreset: string }) => request,
      prompt: async () => ({}),
      admit: async () => 'present' as const,
      cancel: () => ({}),
    }
    const engine = new Orchestrator(ctx.werdenWorkspace, host)
    engine.registerSpecialistDomain({ presetId: 'werden-experiment', nodeKind: 'experiment', tools: [], skills: [], promptSection: 'experiment' })
    engine.registerSpecialistDomain({ presetId: 'werden-literature', nodeKind: 'survey', tools: [], skills: [], promptSection: 'literature' })
    engine.delegation.register({
      id: 'claude-code',
      probe: async () => ({ available: true, degraded: false }),
      run: async () => ({ summary: 'done' }),
    })

    const exec = { signal: new AbortController().signal } as ToolRunContext
    try {
      ctx.werdenWorkspace.upsertTopic({ id: 't', slug: 't', title: 'Criteria Gate', updatedAt: 0, phase: 'ideating' })
      const supRev = ctx.werdenWorkspace.agents.get('werden-supervisor')!.revision
      const sup = ctx.werdenWorkspace.bindSession({ sessionId: 'sup', topicId: 't', presetId: 'werden-supervisor', state: 'active', title: '小准', agentRevision: supRev })
      ctx.werdenWorkspace.activateBinding(sup.sessionId)

      const tools = sessionTools(engine, sup)
      const dispatch = tools.find(t => t.name === 'werden_dispatch_session')!
      const delegate = tools.find(t => t.name === 'delegate_agent')!

      const idea = await ctx.werdenObjects.create('idea', 't')
      let rev = idea.draftRevision

      // Empty idea without idea.json is blocked on both dispatch and delegate.
      await expect(dispatch.execute({ presetId: 'werden-experiment', task: 'run', objectId: idea.id }, exec)).rejects.toMatchObject({ code: 'HYPOTHESIS_CRITERIA_UNCONFIRMED' })
      await expect(delegate.execute({ agentId: 'werden-experiment', task: 'run', objectId: idea.id }, exec)).rejects.toMatchObject({ code: 'HYPOTHESIS_CRITERIA_UNCONFIRMED' })

      // Legacy committed idea without verificationCriteria is blocked.
      const writeIdea = async (doc: IdeaDocument) => {
        const next = await ctx.werdenObjects.writeStructuredDoc(idea.id, 'idea', doc, rev)
        rev = next.draftRevision
      }
      await writeIdea(ideaDoc({ signed: true }))
      await expect(dispatch.execute({ presetId: 'werden-experiment', task: 'run', objectId: idea.id }, exec)).rejects.toThrow(/尚未制定验证标准/)
      await expect(delegate.execute({ agentId: 'werden-experiment', task: 'run', objectId: idea.id }, exec)).rejects.toThrow(/尚未制定验证标准/)

      // Unsigned winner is blocked even if criteria are filled.
      await writeIdea(ideaDoc({ signed: false, criteria: { dataset: 'D', metric: 'M', method: 'X' }, confirmed: true }))
      await expect(dispatch.execute({ presetId: 'werden-experiment', task: 'run', objectId: idea.id }, exec)).rejects.toThrow(/尚未选定要验证的猜想/)

      // Drafted but unconfirmed criteria are blocked.
      await writeIdea(ideaDoc({ signed: true, criteria: { dataset: 'Bench', metric: 'Recall', method: 'Control' }, confirmed: false }))
      await expect(dispatch.execute({ presetId: 'werden-experiment', task: 'run', objectId: idea.id }, exec)).rejects.toThrow(/尚未经研究者确认/)
      await expect(delegate.execute({ agentId: 'werden-experiment', task: 'run', objectId: idea.id }, exec)).rejects.toThrow(/尚未经研究者确认/)

      // External-runtime clone of werden-experiment is also blocked until confirmed.
      const { revision: _rev, updatedAt: _u, archived: _a, isModified: _m, ...baseExp } = ctx.werdenWorkspace.agents.get('werden-experiment')!
      const extAgent = ctx.werdenWorkspace.agents.save({
        ...baseExp,
        id: 'exp-claude',
        kind: 'custom',
        name: 'External Exp',
        runtime: 'claude-code',
        baseBuiltinId: 'werden-experiment',
        plugins: ['werden-experiment'],
        skills: [],
        systemPrompt: 'Run experiment',
      }, 0)
      await expect(delegate.execute({ agentId: extAgent.id, task: 'run', objectId: idea.id }, exec)).rejects.toThrow(/尚未经研究者确认/)

      // Complete & researcher-confirmed criteria unlock both native dispatch and external delegation.
      await writeIdea(ideaDoc({ signed: true, criteria: { dataset: 'Bench', metric: 'Recall', method: 'Control' }, confirmed: true }))
      await expect(dispatch.execute({ presetId: 'werden-experiment', task: 'run', objectId: idea.id }, exec)).resolves.toMatchObject({ status: 'dispatched', objectId: idea.id })
      const waiting = await delegate.execute({ agentId: extAgent.id, task: 'run external', objectId: idea.id }, exec) as { runId: string; status: string }
      expect(waiting.status).toBe('waiting_approval')

      // If criteria are modified (confirmation revoked) before external run approval, approve() also fails closed.
      await writeIdea(ideaDoc({ signed: true, criteria: { dataset: 'Bench-2', metric: 'Recall', method: 'Control' }, confirmed: false }))
      await expect(engine.delegation.approve(waiting.runId)).rejects.toMatchObject({ code: 'HYPOTHESIS_CRITERIA_UNCONFIRMED' })

      // Non-experiment presets and non-idea objects are unaffected.
      await expect(dispatch.execute({ presetId: 'werden-literature', task: 'search', objectId: idea.id }, exec)).resolves.toMatchObject({ status: 'dispatched' })
      const survey = await ctx.werdenObjects.create('survey', 't')
      await expect(dispatch.execute({ presetId: 'werden-experiment', task: 'run', objectId: survey.id }, exec)).resolves.toMatchObject({ status: 'dispatched' })
      await expect(dispatch.execute({ presetId: 'werden-experiment', task: 'free run' }, exec)).resolves.toMatchObject({ status: 'dispatched' })
    } finally {
      await engine.dispose()
      await fiber.dispose()
      await ctx.fiber.dispose()
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })
})
