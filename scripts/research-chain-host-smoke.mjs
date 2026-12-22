// Deterministic native research chain: supervisor -> experiment -> referee -> manuscript.
//
// Test-only model wire. The real rc.5 host still owns session creation, preset
// binding, dispatch queues, tool execution, provenance and inbox delivery. Only
// the LLM stream is replaced, exactly like scripted-science-model.mjs.
//
// Every step reads the *structured* tool result. Tools whose model-facing
// render is prose are never JSON-parsed; those steps either use a JSON tool or
// a persisted-fact lookup supplied by the caller.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

const text = value => ({ type: 'text', text: value })
const messageText = m => m.content.filter(b => b.type === 'text').map(b => b.text).join('\n')
const idFor = name => 'chain-' + name
const na = { status: 'na', note: '' }

export const chainQuestion = '完成一项可审计的确定性实验，并让独立审查员核验实验与手稿。'

export function experimentDocument() {
  return {
    schemaVersion: 1,
    protocol: {
      kind: 'confirmatory',
      objective: 'Measure whether the candidate intervention reduces drift.',
      variables: { independent: ['intervention'], dependent: ['drift'], controlled: ['seed'] },
      baselines: [],
      successAndKillCriteria: { primaryMetric: 'drift', expectedDirection: 'lower', killThreshold: 'No reduction versus baseline.' },
      lock: { locked: false, postLockAmendments: [] },
    },
    repoRefs: [],
    runs: [],
    resultTables: [],
    evidenceChain: {
      evalIntegrityAudit: {
        auditorAgentId: 'werden-audit-referee', overallStatus: 'pending',
        checks: { dataLeakage: na, metricSemantics: na, alignmentAndEdgeCases: na, formulaVsCode: na, conversionPenaltyChecks: [] },
      },
      claims: [], finalVerdict: { status: 'pending', summary: '' },
    },
  }
}

export function manuscriptDocument(experimentId) {
  const claim = `${experimentId}#claim/CLM-01`
  return {
    schemaVersion: 1, stage: 'drafting',
    venueSelection: { docType: 'tech_paper', outputLanguage: 'en', sourceFormat: 'markdown', candidates: [], backupVenueNames: [] },
    story: {
      paperLevel: { tensionAndInsight: 'Reliable evidence is needed to choose a stable intervention.', twoSentenceForOutsider: 'We test an intervention against measured drift.' },
      skeleton: {
        background: 'Drift limits reliable operation.', limitations: ['Existing evidence is incomplete.'], keyIdeaOrGoal: 'Measure the intervention under controlled conditions.',
        challenges: [], methodModules: [],
        contributions: [{ falsifiableStatement: 'The intervention reduces measured drift.', targetSection: 'results', boundClaimIds: [claim] }],
        consistencyChecks: { limitationsToKeyIdea: 'pass', keyIdeaToChallenges: 'pass', challengesToModules: 'pass', modulesToContributions: 'pass', introFirstSentenceCausalChain: 'pass' },
      },
      antiPatternFlags: [],
    },
    figureTableStoryboard: [],
    libraryExemplars: [],
    evidenceMap: [{ entryId: 'ev-1', section: 'results', claimSentence: 'The intervention reduces measured drift.', witnesses: [{ kind: 'experiment_claim', refId: claim, experimentMaxLevel: 2 }], status: 'supported' }],
    reverseOutline: [], meaningRiskDiffs: [], rebuttalRounds: [],
  }
}

/**
 * Read one durable tool result as structured data.
 * A rendered body that is not a whole JSON value is rejected: rendered prose is
 * model-facing text, not a contract, and must never be parsed for IDs.
 */
export function structuredResult(messages, name) {
  const row = messages.findLast(m => m.role === 'tool' && m.toolCallId === idFor(name))
  if (!row) return undefined
  const body = messageText(row)
  assert(!row.isError, `${name}: ${body.slice(0, 300)}`)
  let parsed
  try { parsed = JSON.parse(body) } catch { parsed = undefined }
  assert(parsed !== undefined && parsed !== null && typeof parsed === 'object',
    `${name} rendered prose instead of a structured result: ${body.slice(0, 200)}`)
  return parsed
}

const steps = {
  experiment: ['create', 'lock', 'script', 'run', 'claim', 'dispatch_referee', 'report'],
  refereeExperiment: ['inspect', 'audit', 'report'],
  manuscript: ['create', 'evidence', 'dispatch_referee', 'report'],
  refereeManuscript: ['inspect', 'evidence', 'audit', 'report'],
}

function supervisorReply({ messages, tools = [] }) {
  const user = messages.filter(m => m.role === 'user').map(messageText)
  const call = (name, args) => {
    assert(tools.some(t => t.name === name), `Model did not receive ${name}`)
    return { type: 'tool-call', id: idFor(name), name, arguments: JSON.stringify(args) }
  }
  const experimentReport = user.findLast(m => m.includes('chain-experiment-done'))
  const manuscriptReport = user.findLast(m => m.includes('chain-manuscript-done'))
  if (manuscriptReport) return text('chain-all-done')
  if (experimentReport) {
    assert(user?.some(m => m.includes(chainQuestion)), 'supervisor did not see the request')
    const experimentId = experimentReport.match(/werden:experiment\/([0-9a-f-]{36})/)?.[1]
    assert(experimentId, 'experiment report carried no exact object id')
    return call('werden_dispatch_session', {
      presetId: 'werden-manuscript', nodeTitle: '确定性手稿',
      task: `${chainQuestion}\nexperiment:${experimentId}`,
    })
  }
  assert(user.some(m => m.includes(chainQuestion)), 'supervisor did not see the request')
  if (structuredResult(messages, 'werden_dispatch_session')) return text('已派发确定性实验，等待实验分身回报。')
  return call('werden_dispatch_session', { presetId: 'werden-experiment', nodeTitle: '确定性实验', task: chainQuestion })
}

export function chainReply(role, phase, { messages, tools = [], startLocked = false }) {
  if (phase === 'supervisor') return supervisorReply({ messages, tools })
  const user = messages.filter(m => m.role === 'user').map(messageText)
  const call = (name, args) => {
    assert(tools.some(t => t.name === name), `Model did not receive ${name}`)
    return { type: 'tool-call', id: idFor(name), name, arguments: JSON.stringify(args) }
  }
  // The unlocked variant omits the human-approved lock step so the hops after it
  // can run unattended. The object stays an unlocked draft: this variant proves
  // referee/manuscript plumbing only, never protocol-lock evidence.
  const plan = phase === 'experiment' && startLocked
    ? steps.experiment.filter(step => step !== 'lock')
    : steps[phase]
  assert(plan, `Unknown chain phase ${phase}`)
  const done = {
    create: () => structuredResult(messages, 'werden_object_create'),
    lock: () => structuredResult(messages, 'werden_experiment_lock_protocol'),
    inspect: () => structuredResult(messages, 'werden_object_inspect'),
    script: () => structuredResult(messages, 'werden_object_write_file'),
    run: () => structuredResult(messages, 'werden_experiment_record_run'),
    claim: () => structuredResult(messages, 'werden_experiment_upsert_claim'),
    evidence: () => structuredResult(messages, 'werden_manuscript_check_evidence_map'),
    audit: () => structuredResult(messages, 'werden_audit_submit_report'),
    dispatch_referee: () => structuredResult(messages, 'werden_domain_dispatch'),
    report: () => structuredResult(messages, 'werden_report_to_supervisor'),
  }
  for (const step of plan) {
    if (done[step]()) continue
    if (step === 'create') {
      assert(user.some(m => m.includes(chainQuestion)), `${phase} did not see its assignment`)
      return phase === 'experiment'
        ? call('werden_object_create', { kind: 'experiment', title: 'Deterministic chain experiment', initialDoc: experimentDocument(), initialPrimaryText: 'print("deterministic chain fixture")\n', initialPrimaryFilename: 'model.py' })
        : call('werden_object_create', { kind: 'manuscript', title: 'Deterministic chain manuscript', initialDoc: manuscriptDocument(experimentIdOf(messages)) })
    }
    if (step === 'inspect') return call('werden_object_inspect', { objectId: objectIdOf(messages) })
    if (step === 'lock') return call('werden_experiment_lock_protocol', { objectId: objectIdOf(messages), expectedDraftRevision: draftRevisionOf(messages), payload: { timestamp: '2026-01-01T00:00:00.000Z' } })
    if (step === 'script') return call('werden_object_write_file', { objectId: objectIdOf(messages), relPath: 'results/table.csv', content: 'seed,drift\n1,0.15\n2,0.13\n3,0.14\n', expectedDraftRevision: draftRevisionOf(messages) })
    if (step === 'run') return call('werden_experiment_record_run', {
      objectId: objectIdOf(messages), expectedDraftRevision: draftRevisionOf(messages),
      payload: {
        timestamp: '2026-01-02T00:00:00.000Z',
        run: {
          runId: 'RUN-01', label: 'chain fixture', source: 'agent_run', role: 'main', status: 'completed',
          executedAt: '2026-01-02T00:00:00.000Z',
          parameters: { seed: 1 },
          environment: { summary: 'deterministic scripted fixture; no external inference' },
          rawArtifacts: [{ label: 'model script', pathOrDatasetId: 'draft/model.py' }],
          headlineMetrics: { drift: 0.14 },
        },
      },
    })
    if (step === 'claim') return call('werden_experiment_upsert_claim', {
      objectId: objectIdOf(messages), expectedDraftRevision: draftRevisionOf(messages),
      payload: {
        timestamp: '2026-01-02T00:00:01.000Z',
        claim: {
          claimId: 'CLM-01', title: 'Intervention reduces drift',
          l1Sources: { runIds: ['RUN-01'] },
          l2Derived: { generationMode: 'script_generated', scriptPath: 'draft/model.py', derivedValues: [{ label: 'mean drift', value: '0.14' }] },
          l3Statement: {
            text: 'The intervention reduces measured drift.', claimedLevel: 2,
            basisMetrics: { settingsCount: 1, replicatesCount: 3, hasFairlyTunedBaseline: false, hasStatisticalCI: false, hasControlledAblation: false, hasMechanisticEvidence: false, hasBoundsAnalysis: false, hasPreregisteredReplication: false },
          },
          chainStatus: 'verified',
        },
      },
    })
    if (step === 'evidence') return call('werden_manuscript_check_evidence_map', { objectId: objectIdOf(messages) })
    if (step === 'audit') return phase === 'refereeExperiment'
      ? call('werden_audit_submit_report', {
        objectId: objectIdOf(messages), expectedDraftRevision: draftRevisionOf(messages),
        payload: {
          overallStatus: 'pass',
          checks: { dataLeakage: { status: 'pass', note: 'no leakage' }, metricSemantics: { status: 'pass', note: 'metric matches' }, alignmentAndEdgeCases: { status: 'pass', note: 'aligned' }, formulaVsCode: { status: 'pass', note: 'matches code' } },
          conversionPenaltyChecks: [],
        },
      })
      : call('werden_audit_submit_report', {
        objectId: objectIdOf(messages), expectedDraftRevision: draftRevisionOf(messages),
        payload: {
          auditedAt: '2026-01-03T00:00:00.000Z', venueFitVerdict: 'strong_fit', venueFitNote: 'Scope matches the venue.',
          paperCheck7: { numbers: 'warning', terminology: 'pass', codeVsPaper: 'pass', formulasVsCode: 'pass', citations: 'pass', evalIntegrityInherited: 'warning', submissionAndAnonymity: 'pass' },
          findings: [{ id: 'A-1', source: 'paper_check_7', severity: 'MAJOR', location: 'Results', quotedText: 'reduces measured drift', issue: 'Claim must reflect rerun evidence.', suggestedFix: 'Resolve after robustness experiment.', resolved: false }],
        },
      })
    // A domain owner dispatches its own subagents with werden_domain_dispatch;
    // werden_dispatch_session belongs to the topic supervisor. Use whichever this
    // agent actually exposes, and let the assertion name it if neither exists.
    if (step === 'dispatch_referee') return call(dispatchTool(tools), {
      presetId: 'werden-audit-referee',
      task: `${phase === 'experiment' ? '独立审查实验记录。' : '独立审查手稿预提交。'} object:${objectIdOf(messages)}`,
      objectId: objectIdOf(messages),
    })
    if (step === 'report') {
      const kind = phase === 'experiment' ? 'experiment' : 'manuscript'
      return call('werden_report_to_supervisor', { status: 'completed', summary: `chain-${phase}-done`, artifacts: [`werden:${kind}/${objectIdOf(messages)}`] })
    }
  }
  return text(`chain-${phase}-complete`)
}

function dispatchTool(tools) {
  return tools.some(t => t.name === 'werden_domain_dispatch') ? 'werden_domain_dispatch' : 'werden_dispatch_session'
}
function objectIdOf(messages) {
  const created = structuredResult(messages, 'werden_object_create')
  if (created?.objectId) return created.objectId
  // A referee receives the object only as assignment context, never as a create result.
  const fromAssignment = messages.filter(m => m.role === 'user').map(messageText).join('\n').match(/object:([0-9a-f-]{36})/)?.[1]
  assert(fromAssignment, 'no object id in this turn')
  return fromAssignment
}
function draftRevisionOf(messages) {
  const rows = messages.filter(m => m.role === 'tool' && !m.isError).map(m => {
    try { return JSON.parse(messageText(m)) } catch { return undefined }
  }).filter(row => row && typeof row.draftRevision === 'number')
  assert(rows.length, 'no structured draftRevision in this turn')
  return rows.at(-1).draftRevision
}
function experimentIdOf(messages) {
  // The manuscript phase receives the experiment object id through its assignment text.
  const fromAssignment = messages.filter(m => m.role === 'user').map(messageText).join('\n').match(/experiment:([0-9a-f-]{36})/)?.[1]
  assert(fromAssignment, 'manuscript phase lacks the experiment object id')
  return fromAssignment
}

/**
 * Run the chain in a real isolated rc.5 host.
 * `facts` is optional and only used when a step needs an ID that the tool does
 * not return structurally (none in this chain today).
 */
/** Deterministic phase per real binding; a referee's phase follows its actual parent. */
export function chainPhaseFor(presetId, parentPresetId) {
  if (presetId === 'werden-supervisor') return 'supervisor'
  if (presetId === 'werden-experiment') return 'experiment'
  if (presetId === 'werden-manuscript') return 'manuscript'
  if (presetId === 'werden-audit-referee') return parentPresetId === 'werden-manuscript' ? 'refereeManuscript' : 'refereeExperiment'
  return undefined
}

export async function runResearchChain(ctx, facts = {}) {
  const ws = ctx.werdenWorkspace
  const topicId = randomUUID()
  ws.upsertTopic({ id: topicId, slug: 'chain', title: 'Native chain fixture', phase: 'surveying', updatedAt: Date.now() })
  let error
  const decisions = []
  // Phase is derived from the real binding, never from a scheduler: a child may
  // start its first turn before this loop observes it.
  const phaseFor = binding => {
    const parent = binding.parentSessionId ? ws.getBinding(binding.parentSessionId) : undefined
    return chainPhaseFor(binding.presetId, parent?.presetId)
  }
  const off = ctx.on('llm/stream', options => {
    try {
      if (options.purpose) return chunks(text('Scripted auxiliary reply'), options.signal)
      const binding = ws.getBinding(options.sessionId)
      assert(binding?.topicId === topicId, 'Unexpected session on the isolated chain wire')
      const phase = phaseFor(binding)
      assert(phase, `No chain phase for preset ${binding.presetId}`)
      const block = chainReply(binding.presetId, phase, { ...options, startLocked: facts.startLocked === true }, facts)
      decisions.push({ preset: binding.presetId, phase, action: block.name ?? 'assistant-text' })
      return chunks(block, options.signal)
    } catch (e) { error ??= e; throw e }
  })
  try {
    const { sessionId: supervisor } = await ctx.werdenAgents.ensureSession({ topicId, presetId: 'werden-supervisor' })
    const signal = AbortSignal.timeout(180_000)
    await ctx.sessionController.prompt({ sessionId: supervisor, requestId: randomUUID(), mode: 'queue', content: [text(chainQuestion)] }, signal)
    const rows = id => ctx.agents.get(id)?.session.snapshotEvents() ?? []
    const transcript = id => rows(id).filter(e => e.type === 'assistant/message').map(e => messageText(e.data.message))
    const until = async (fn, label, ms = 120_000) => {
      const end = Date.now() + ms
      while (Date.now() < end) { if (error) throw error; const value = fn(); if (value) return value; await delay(100) }
      const seen = ws.listBindings().filter(b => b.topicId === topicId).map(b => {
        const agent = ctx.agents.get(b.sessionId)
        const names = ['werden_object_create', 'werden_experiment_lock_protocol', 'werden_domain_dispatch', 'werden_dispatch_session', 'werden_report_to_supervisor']
          .filter(name => agent && ctx.tools.get(name, agent))
        return `${b.presetId}:${b.sessionId.slice(0, 8)}:last=${rows(b.sessionId).at(-1)?.type ?? 'none'}:tools=${names.join(',')}`
      })
      throw new Error(`Timed out: ${label}; error=${error?.message ?? 'none'}; decisions=${JSON.stringify(decisions.slice(-14))}; sessions=${seen.join(' | ')}`)
    }
    // A real host approval request is a human gate, not a failure. Record it and stop:
    // this scenario never answers an approval on the researcher's behalf.
    const approvalOf = () => {
      for (const b of ws.listBindings()) {
        if (b.topicId !== topicId) continue
        const hit = rows(b.sessionId).findLast(e => e.type === 'approval/asked')
        if (hit) return { sessionId: b.sessionId, presetId: b.presetId, event: hit.data }
      }
      return undefined
    }
    const outcome = await until(() => approvalOf()
      ? { approval: approvalOf() }
      : transcript(supervisor).some(s => s === 'chain-all-done') ? { done: true } : undefined,
    'native chain summary', 150_000)
    if (outcome.approval) {
      return {
        status: 'EXTERNAL_REQUIRED',
        reason: 'HUMAN_APPROVAL_REQUIRED',
        model: 'scripted (no external inference)',
        approval: { answered: 0, blockedOn: outcome.approval, visibility: 'browser-scoped carrier only (H61)' },
        decisions,
        summary: 'chain stopped at a real host approval request; no approval was answered',
      }
    }
    // H61: tool approval is a browser-scoped remote event; the host exposes no
    // server-side approval service. This scenario never answers an approval.
    const approvalService = ctx.get('approval')
    return {
      status: 'PASS',
      model: 'scripted (no external inference)',
      approval: {
        answered: 0,
        serverPolicyAvailable: typeof approvalService?.setPolicy === 'function',
        visibility: 'browser-scoped carrier only (H61); a real human decision stays required',
      },
      supervisor,
      experiment: ws.listBindings().find(b => b.presetId === 'werden-experiment' && b.topicId === topicId)?.sessionId ?? null,
      manuscript: ws.listBindings().find(b => b.presetId === 'werden-manuscript' && b.topicId === topicId)?.sessionId ?? null,
      referees: ws.listBindings().filter(b => b.presetId === 'werden-audit-referee' && b.topicId === topicId).map(b => b.sessionId),
      summary: transcript(supervisor).at(-1),
      decisions,
    }
  } finally { off() }
}

function chunks(block, signal) {
  signal?.throwIfAborted()
  const tool = block.type === 'tool-call'
  return (async function* () {
    yield { type: 'block-start', index: 0, blockType: block.type }
    yield tool
      ? { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
      : { type: 'text-delta', index: 0, text: block.text }
    yield { type: 'block-end', index: 0, block }
    yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
    yield { type: 'finish', reason: { kind: tool ? 'tool-calls' : 'stop' } }
  })()
}
