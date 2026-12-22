import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { chainPhaseFor, chainQuestion, chainReply, experimentDocument, manuscriptDocument, structuredResult } from '../research-chain-host-smoke.mjs'

const user = (text: string) => ({ role: 'user', content: [{ type: 'text', text }] })
const callId = (name: string) => 'chain-' + name
const result = (name: string, value: unknown, isError = false) => ({
  role: 'tool', toolCallId: callId(name), isError, content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
})
const tools = (...names: string[]) => names.map(name => ({ name }))

describe('native research chain wire', () => {
  it('derives every runtime phase from the real preset and parent, never a scheduler', () => {
    expect(chainPhaseFor('werden-supervisor')).toBe('supervisor')
    expect(chainPhaseFor('werden-experiment')).toBe('experiment')
    expect(chainPhaseFor('werden-manuscript')).toBe('manuscript')
    expect(chainPhaseFor('werden-audit-referee', 'werden-experiment')).toBe('refereeExperiment')
    expect(chainPhaseFor('werden-audit-referee', 'werden-manuscript')).toBe('refereeManuscript')
    expect(chainPhaseFor('werden-literature')).toBeUndefined()
    // The runtime loop must reference this mapping (regression: an undeclared scheduler set).
    const source = readFileSync(new URL('../research-chain-host-smoke.mjs', import.meta.url), 'utf8')
    expect(source).toContain('const phaseFor = binding =>')
    expect(source).toContain('chainPhaseFor(binding.presetId')
    expect(source).not.toContain('scheduled.add')
  })

  it('unlocked variant omits the lock step and never claims lock evidence', () => {
    const names = tools('werden_object_create', 'werden_object_write_file', 'werden_experiment_record_run', 'werden_experiment_upsert_claim', 'werden_domain_dispatch', 'werden_report_to_supervisor')
    const create = chainReply('werden-experiment', 'experiment', { messages: [user(chainQuestion)], tools: names, startLocked: true })
    const doc = JSON.parse(create.arguments).initialDoc
    expect(doc.protocol.lock.locked).toBe(false)
    const after = [user(chainQuestion), result('werden_object_create', { objectId: 'o-1', draftRevision: 1 })]
    const next = chainReply('werden-experiment', 'experiment', { messages: after, tools: names, startLocked: true })
    expect(next.name).toBe('werden_object_write_file')
    expect(next.name).not.toBe('werden_experiment_lock_protocol')
  })

  it('refuses to parse a model-facing rendered prose result as JSON', () => {
    const prose = [result('werden_paper_import', '已按题录标识去重入库：abc · Title')]
    expect(() => structuredResult(prose, 'werden_paper_import')).toThrow(/rendered prose/)
    expect(structuredResult([result('werden_object_create', { objectId: 'o-1' })], 'werden_object_create')).toEqual({ objectId: 'o-1' })
  })

  it('supervisor dispatches experiment, then waits for the exact report id before dispatching the manuscript', () => {
    const first = chainReply('werden-supervisor', 'supervisor', { messages: [user(chainQuestion)], tools: tools('werden_dispatch_session') })
    expect(first.name).toBe('werden_dispatch_session')
    expect(JSON.parse(first.arguments).presetId).toBe('werden-experiment')

    const dispatched = [user(chainQuestion), result('werden_dispatch_session', { status: 'dispatched', sessionId: 's-1' })]
    // No report yet: the supervisor waits instead of advancing or re-dispatching.
    expect(chainReply('werden-supervisor', 'supervisor', { messages: dispatched, tools: tools('werden_dispatch_session') }).text).toContain('等待实验分身回报')

    // A report without an exact object id must not be turned into an invented dispatch.
    const proseReport = [...dispatched, user('chain-experiment-done werden:experiment/not-a-uuid')]
    expect(() => chainReply('werden-supervisor', 'supervisor', { messages: proseReport, tools: tools('werden_dispatch_session') })).toThrow(/exact object id|No chain phase/)

    const id = '8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
    const reported = [...dispatched, user(`chain-experiment-done werden:experiment/${id}`)]
    const next = chainReply('werden-supervisor', 'supervisor', { messages: reported, tools: tools('werden_dispatch_session') })
    expect(JSON.parse(next.arguments).presetId).toBe('werden-manuscript')
    expect(JSON.parse(next.arguments).task).toContain(`experiment:${id}`)
  })

  it('experiment creates, locks, records a run and claim, then dispatches a referee', () => {
    const id = '8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
    const messages = [user(chainQuestion)]
    const names = tools('werden_object_create', 'werden_experiment_lock_protocol', 'werden_object_write_file', 'werden_experiment_record_run', 'werden_experiment_upsert_claim', 'werden_domain_dispatch', 'werden_report_to_supervisor')
    const create = chainReply('werden-experiment', 'experiment', { messages, tools: names })
    expect(create.name).toBe('werden_object_create')
    const args = JSON.parse(create.arguments)
    expect(args.kind).toBe('experiment')
    expect(args.initialDoc).toEqual(experimentDocument())

    messages.push(result('werden_object_create', { objectId: id, kind: 'experiment', draftRevision: 1 }))
    expect(JSON.parse(chainReply('werden-experiment', 'experiment', { messages, tools: names }).arguments).payload.timestamp).toBe('2026-01-01T00:00:00.000Z')
    messages.push(result('werden_experiment_lock_protocol', { draftRevision: 2 }))
    expect(chainReply('werden-experiment', 'experiment', { messages, tools: names }).name).toBe('werden_object_write_file')
    messages.push(result('werden_object_write_file', { draftRevision: 3 }))
    expect(JSON.parse(chainReply('werden-experiment', 'experiment', { messages, tools: names }).arguments).payload.run.runId).toBe('RUN-01')
    messages.push(result('werden_experiment_record_run', { draftRevision: 4 }))
    expect(chainReply('werden-experiment', 'experiment', { messages, tools: names }).name).toBe('werden_experiment_upsert_claim')
    messages.push(result('werden_experiment_upsert_claim', { draftRevision: 5 }))
    const dispatch = chainReply('werden-experiment', 'experiment', { messages, tools: names })
    expect(dispatch.name).toBe('werden_domain_dispatch')
    // A specialist that exposes only the topic dispatcher still gets a valid call.
    const fallback = chainReply('werden-experiment', 'experiment', {
      messages: [user(chainQuestion), result('werden_object_create', { objectId: id, draftRevision: 1 }),
        result('werden_experiment_lock_protocol', { draftRevision: 2 }), result('werden_object_write_file', { draftRevision: 3 }),
        result('werden_experiment_record_run', { draftRevision: 4 }), result('werden_experiment_upsert_claim', { draftRevision: 5 })],
      tools: tools('werden_dispatch_session', 'werden_report_to_supervisor'),
    })
    expect(fallback.name).toBe('werden_dispatch_session')
    expect(JSON.parse(dispatch.arguments)).toMatchObject({ presetId: 'werden-audit-referee', objectId: id })
    messages.push(result('werden_domain_dispatch', { status: 'dispatched', sessionId: 's-ref' }))
    expect(JSON.parse(chainReply('werden-experiment', 'experiment', { messages, tools: names }).arguments)).toMatchObject({
      status: 'completed', artifacts: [`werden:experiment/${id}`],
    })
  })

  it('referee audits a structured experiment and a manuscript without touching author text', () => {
    const id = '8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
    const names = tools('werden_audit_submit_report', 'werden_report_to_supervisor', 'werden_manuscript_check_evidence_map', 'werden_object_inspect')
    const exp = [user(`独立审查实验记录。 object:${id}`)]
    expect(chainReply('werden-audit-referee', 'refereeExperiment', { messages: exp, tools: names }).name).toBe('werden_object_inspect')
    exp.push(result('werden_object_inspect', { objectId: id, draftRevision: 6 }))
    const expAudit = JSON.parse(chainReply('werden-audit-referee', 'refereeExperiment', { messages: exp, tools: names }).arguments ?? '{}')
    expect(expAudit.payload.checks.dataLeakage.status).toBe('pass')
    expect(expAudit.payload).not.toHaveProperty('paperCheck7')

    const ms = [user(`独立审查手稿预提交。 object:${id}`), result('werden_object_inspect', { objectId: id, draftRevision: 8 })]
    const evidence = chainReply('werden-audit-referee', 'refereeManuscript', { messages: ms, tools: names })
    expect(evidence.name).toBe('werden_manuscript_check_evidence_map')
    ms.push(result('werden_manuscript_check_evidence_map', { objectId: id, result: { warnings: [], checkedWitnesses: 1 } }))
    const msAudit = JSON.parse(chainReply('werden-audit-referee', 'refereeManuscript', { messages: ms, tools: names }).arguments)
    expect(msAudit.payload.paperCheck7.numbers).toBe('warning')
    expect(msAudit.payload.findings[0].resolved).toBe(false)
  })

  it('manuscript references the experiment claim from its assignment instead of inventing one', () => {
    const id = '8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
    const messages = [user(`${chainQuestion}\nexperiment:${id}`)]
    const args = JSON.parse(chainReply('werden-manuscript', 'manuscript', {
      messages, tools: tools('werden_object_create', 'werden_manuscript_check_evidence_map', 'werden_dispatch_session', 'werden_report_to_supervisor'),
    }).arguments)
    expect(args.initialDoc).toEqual(manuscriptDocument(id))
    expect(JSON.stringify(args.initialDoc)).toContain(`${id}#claim/CLM-01`)
    expect(() => chainReply('werden-manuscript', 'manuscript', {
      messages: [user(chainQuestion)], tools: tools('werden_object_create'),
    })).toThrow(/lacks the experiment object id/)
  })
})
