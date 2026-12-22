import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import {
  BUILTIN_PRESET_IDS,
  INTAKE_PRESET,
  type AgentRevision,
  type SessionBinding,
  type TableDocument,
} from '@werden-science/dsh-contracts'
import * as workspacePlugin from '@werden-science/dsh-workspace'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { builtinSpecs } from '../../workspace/src/agent-spec.ts'
import { isReadOnlyTool, revisionPolicy } from '../src/decorate.ts'
import { stageCreateObjectProposal } from '../src/object-proposals.ts'
import { objectTools } from '../src/object-tools.ts'
import { checkDocumentChange } from '../src/object-tools-policy.ts'
import type { Orchestrator } from '../src/orchestrator.ts'
import { isReviewerRevision, rolePermitsTool } from '../src/role-tools.ts'
import { sessionTools } from '../src/tools.ts'

const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)
const HASH_C = 'c'.repeat(64)

function makeScriptTable(overrides: Partial<TableDocument> = {}): TableDocument {
  return {
    schemaVersion: 1,
    kind: 'summary_table',
    sourceMode: 'script_generated',
    slotLabel: 'Tab. 1',
    headlineFinding: 'Method A improves accuracy by +3.4%.',
    captionDraft: {
      title: 'Main comparison across benchmarks',
      footnotes: 'Best results in bold.',
    },
    presentation: {
      decimals: 2,
      highlightBest: true,
      baselineRowId: 'row-base',
      bestRowId: 'row-ours',
    },
    provenance: {
      sourceKind: 'experiment',
      sourceObjectId: 'exp-1',
      sourceRunIds: ['run-1', 'run-2'],
      generatedByScriptPath: 'scripts/agg.py',
      scriptSha256: HASH_A,
      l1InputHash: HASH_B,
      contentSha256: HASH_C,
    },
    columns: [
      { key: 'method', label: 'Method', role: 'group' },
      { key: 'acc', label: 'Accuracy', unit: '%', role: 'metric' },
    ],
    rows: [
      { id: 'row-base', label: 'Baseline', values: { method: 'Base', acc: '81.20' } },
      { id: 'row-ours', label: 'Ours', values: { method: 'Ours', acc: '84.60' } },
    ],
    ...overrides,
  }
}

function makeManualTable(overrides: Partial<TableDocument> = {}): TableDocument {
  return {
    schemaVersion: 1,
    kind: 'literature_comparison',
    sourceMode: 'manual_entry',
    headlineFinding: 'Manual comparison of reported baselines.',
    captionDraft: {
      title: 'Literature comparison',
      footnotes: 'Values taken from cited papers.',
    },
    presentation: {
      decimals: 1,
      highlightBest: false,
    },
    provenance: {
      sourceKind: 'manual',
      sourceRunIds: [],
    },
    columns: [
      { key: 'paper', label: 'Paper', role: 'meta' },
      { key: 'f1', label: 'F1', unit: '%', role: 'metric' },
    ],
    rows: [
      { id: 'r1', label: 'Smith 2024', values: { paper: 'Smith et al.', f1: '79.5' } },
    ],
    ...overrides,
  }
}

function expectHarnessCode(fn: () => unknown, expectedCode: string): void {
  try {
    fn()
    expect.unreachable(`Expected HarnessError with code ${expectedCode}, but did not throw`)
  } catch (error) {
    expect(error).toBeInstanceOf(HarnessError)
    expect((error as HarnessError).code).toBe(expectedCode)
    if (expectedCode !== 'OBJECT_DOMAIN_TOOL_REQUIRED') {
      expect((error as HarnessError).code).not.toBe('OBJECT_DOMAIN_TOOL_REQUIRED')
    }
  }
}

function specFor(id: string, overrides: Partial<AgentRevision> = {}): AgentRevision {
  const base = builtinSpecs.find(s => s.id === id) ?? builtinSpecs.find(s => s.id === 'werden-supervisor')!
  return {
    ...base,
    revision: 1,
    updatedAt: '2026-01-01T00:00:00Z',
    archived: false,
    isModified: false,
    ...overrides,
  }
}

describe('Batch 2 table policy & checkDocumentChange', () => {
  it('throws TABLE_VALUES_READONLY (not OBJECT_DOMAIN_TOOL_REQUIRED) when creating a script_generated table from scratch', () => {
    expectHarnessCode(() => checkDocumentChange('table', undefined, makeScriptTable()), 'TABLE_VALUES_READONLY')
  })

  it('throws TABLE_VALUES_READONLY (not OBJECT_DOMAIN_TOOL_REQUIRED) when mutating script_generated rows, columns, sourceMode, or provenance', () => {
    const base = makeScriptTable()

    const forbiddenMutations: Array<[string, unknown]> = [
      [
        'rows value change',
        makeScriptTable({
          rows: [
            { id: 'row-base', label: 'Baseline', values: { method: 'Base', acc: '81.20' } },
            { id: 'row-ours', label: 'Ours', values: { method: 'Ours', acc: '99.99' } },
          ],
        }),
      ],
      [
        'rows addition',
        makeScriptTable({
          rows: [
            ...base.rows,
            { id: 'row-extra', label: 'Extra', values: { method: 'Extra', acc: '85.00' } },
          ],
        }),
      ],
      [
        'columns modification',
        makeScriptTable({
          columns: [
            { key: 'method', label: 'Model', role: 'group' },
            { key: 'acc', label: 'Accuracy', unit: '%', role: 'metric' },
          ],
        }),
      ],
      [
        'sourceMode downgrade',
        makeScriptTable({
          sourceMode: 'manual_entry',
          provenance: { sourceKind: 'manual', sourceRunIds: [] },
        }),
      ],
      [
        'provenance mutation',
        makeScriptTable({
          provenance: {
            ...base.provenance,
            scriptSha256: HASH_B,
          },
        }),
      ],
      ['document deletion (undefined)', undefined],
    ]

    for (const [_label, mutated] of forbiddenMutations) {
      expectHarnessCode(() => checkDocumentChange('table', base, mutated), 'TABLE_VALUES_READONLY')
    }
  })

  it('allows presentation, captionDraft, headlineFinding, and slotLabel updates on script_generated tables', () => {
    const base = makeScriptTable()
    const updated = makeScriptTable({
      slotLabel: 'Tab. 2',
      headlineFinding: 'Updated summary emphasizing statistical significance.',
      captionDraft: {
        title: 'Refined main comparison',
        footnotes: 'Paired t-test p < 0.01.',
      },
      presentation: {
        decimals: 3,
        highlightBest: false,
        baselineRowId: 'row-base',
      },
      upstreamStale: false,
    })

    expect(() => checkDocumentChange('table', base, updated)).not.toThrow()
  })

  it('throws TABLE_PROVENANCE_FORBIDDEN when manual_entry sets provenance.scriptSha256 or provenance.l1InputHash', () => {
    const prev = makeManualTable()

    const withScriptSha = makeManualTable({
      provenance: {
        sourceKind: 'manual',
        sourceRunIds: [],
        scriptSha256: HASH_A,
      },
    })
    const withL1Hash = makeManualTable({
      provenance: {
        sourceKind: 'manual',
        sourceRunIds: [],
        l1InputHash: HASH_B,
      },
    })

    for (const candidate of [withScriptSha, withL1Hash]) {
      expectHarnessCode(() => checkDocumentChange('table', undefined, candidate), 'TABLE_PROVENANCE_FORBIDDEN')
      expectHarnessCode(() => checkDocumentChange('table', prev, candidate), 'TABLE_PROVENANCE_FORBIDDEN')
    }
  })

  it('allows row value edits on manual_entry tables while protecting columns, sourceMode, and provenance', () => {
    const prev = makeManualTable()
    const editedRows = makeManualTable({
      headlineFinding: 'Updated manual finding.',
      rows: [
        { id: 'r1', label: 'Smith 2024', values: { paper: 'Smith et al.', f1: '80.1' } },
        { id: 'r2', label: 'Doe 2025', values: { paper: 'Doe et al.', f1: '82.3' } },
      ],
    })
    expect(() => checkDocumentChange('table', prev, editedRows)).not.toThrow()

    const changedColumns = makeManualTable({
      columns: [
        { key: 'paper', label: 'Reference', role: 'meta' },
        { key: 'f1', label: 'F1', unit: '%', role: 'metric' },
      ],
    })
    expectHarnessCode(() => checkDocumentChange('table', prev, changedColumns), 'OBJECT_DOMAIN_TOOL_REQUIRED')
  })
})

describe('Batch 2 werden_object_write_file & werden_object_rollback table enforcement', () => {
  let ctx: Context
  let root: string
  let ws: workspacePlugin.WerdenWorkspaceService

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'werden-batch2-obj-tools-'))
    ctx = new Context()
    await ctx.plugin(workspacePlugin, { dataRoot: root }).await()
    ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 'topic-1', slug: 'topic-1', title: 'Batch 2 Topic', updatedAt: 1, phase: 'experimenting' })
  })

  afterEach(async () => {
    await ctx.fiber.dispose()
    expect(ctx.get('werdenObjects')).toBeUndefined()
    rmSync(root, { recursive: true, force: true })
  })

  function makeSession(presetId = 'werden-supervisor', topicId = 'topic-1') {
    const binding = ws.bindSession({
      sessionId: `${topicId}-${presetId}`,
      presetId,
      topicId,
      title: 'Test Session',
    })
    const tools = objectTools({ ws }, binding)
    const controller = new AbortController()
    const exec = {
      rootCallId: 'call-1',
      signal: controller.signal,
      agent: {
        id: binding.sessionId,
        session: {
          snapshotEvents: () => [
            { type: 'turn/start', seq: 1, data: { turn: 1 } },
            { type: 'tool/call', seq: 2, data: { turn: 1, callId: 'call-1' } },
          ],
        },
      },
    } as unknown as ToolRunContext
    const call = (name: string, args: Record<string, unknown>) =>
      tools.find(t => t.name === `werden_object_${name}`)!.execute(args, exec)
    return { tools, binding, exec, call }
  }

  it('rejects creating sourceMode: script_generated on a brand-new table object via werden_object_write_file with TABLE_VALUES_READONLY', async () => {
    const { call } = makeSession()
    const tableObj = await ws.createObject('table', 'topic-1', { title: 'Fresh Table' })
    const scriptDoc = makeScriptTable()

    await expect(
      call('write_file', {
        objectId: tableObj.id,
        relPath: 'table.json',
        content: JSON.stringify(scriptDoc),
        expectedDraftRevision: 0,
      }),
    ).rejects.toMatchObject({ code: 'TABLE_VALUES_READONLY' })

    await expect(
      call('write_file', {
        objectId: tableObj.id,
        relPath: 'table.json',
        encoding: 'base64',
        content: Buffer.from(JSON.stringify(scriptDoc)).toString('base64'),
        expectedDraftRevision: 0,
      }),
    ).rejects.toMatchObject({ code: 'TABLE_VALUES_READONLY' })
  })

  it('enforces TABLE_VALUES_READONLY on script_generated table writes while permitting presentation/captionDraft/headlineFinding updates', async () => {
    const { call } = makeSession()
    const tableObj = await ws.createObject('table', 'topic-1', { title: 'Main Results' })
    const initial = makeScriptTable()
    const allowTableGuard: workspacePlugin.ObjectWriteGuard = Object.assign(() => {}, { allowTableValues: true as const })
    const written = await ws.objects.writeStructuredDoc(tableObj.id, 'table', initial, 0, undefined, allowTableGuard)
    expect(written.draftRevision).toBe(1)

    // Mutating rows, columns, sourceMode, or provenance must fail with TABLE_VALUES_READONLY
    const badDocs: TableDocument[] = [
      makeScriptTable({
        rows: [
          { id: 'row-base', label: 'Baseline', values: { method: 'Base', acc: '81.20' } },
          { id: 'row-ours', label: 'Ours', values: { method: 'Ours', acc: '95.00' } },
        ],
      }),
      makeScriptTable({
        columns: [
          { key: 'method', label: 'Method', role: 'group' },
          { key: 'acc', label: 'Top-1 Acc', unit: '%', role: 'metric' },
        ],
      }),
      makeScriptTable({
        sourceMode: 'manual_entry',
        provenance: { sourceKind: 'manual', sourceRunIds: [] },
      }),
      makeScriptTable({
        provenance: { ...initial.provenance, l1InputHash: HASH_C },
      }),
    ]

    for (const badDoc of badDocs) {
      await expect(
        call('write_file', {
          objectId: tableObj.id,
          relPath: 'table.json',
          content: JSON.stringify(badDoc),
          expectedDraftRevision: 1,
        }),
      ).rejects.toMatchObject({ code: 'TABLE_VALUES_READONLY' })
    }

    // Also block base64-encoded row mutation
    await expect(
      call('write_file', {
        objectId: tableObj.id,
        relPath: 'table.json',
        encoding: 'base64',
        content: Buffer.from(JSON.stringify(badDocs[0])).toString('base64'),
        expectedDraftRevision: 1,
      }),
    ).rejects.toMatchObject({ code: 'TABLE_VALUES_READONLY' })

    // Presentation, captionDraft, and headlineFinding updates succeed
    const allowedDoc = makeScriptTable({
      headlineFinding: 'Ours achieves 84.60% (+3.40%) with statistical significance.',
      captionDraft: {
        title: 'Table 1: Benchmark Summary',
        footnotes: 'Averaged over 5 seeds.',
      },
      presentation: {
        decimals: 3,
        highlightBest: true,
        baselineRowId: 'row-base',
        bestRowId: 'row-ours',
      },
    })
    const result = (await call('write_file', {
      objectId: tableObj.id,
      relPath: 'table.json',
      content: JSON.stringify(allowedDoc),
      expectedDraftRevision: 1,
    })) as { draftRevision: number; body: Record<string, unknown> }
    expect(result.draftRevision).toBe(2)
    expect(result.body).toMatchObject({
      kind: 'summary_table',
      sourceMode: 'script_generated',
      headlineFinding: 'Ours achieves 84.60% (+3.40%) with statistical significance.',
      hasScriptProvenance: true,
    })
  })

  it('rejects TABLE_PROVENANCE_FORBIDDEN via werden_object_write_file when manual_entry includes scriptSha256 or l1InputHash', async () => {
    const { call } = makeSession()
    const tableObj = await ws.createObject('table', 'topic-1', { title: 'Manual Table' })

    for (const badProvenance of [
      { sourceKind: 'manual' as const, sourceRunIds: [], scriptSha256: HASH_A },
      { sourceKind: 'manual' as const, sourceRunIds: [], l1InputHash: HASH_B },
    ]) {
      const forged = makeManualTable({ provenance: badProvenance })
      await expect(
        call('write_file', {
          objectId: tableObj.id,
          relPath: 'table.json',
          content: JSON.stringify(forged),
          expectedDraftRevision: 0,
        }),
      ).rejects.toMatchObject({ code: 'TABLE_PROVENANCE_FORBIDDEN' })
    }

    // Seed valid manual_entry table via trusted store API, then verify subsequent generic edits & provenance forgery checks
    const validManual = makeManualTable()
    const seeded = await ws.objects.writeStructuredDoc(tableObj.id, 'table', validManual, 0)
    expect(seeded.draftRevision).toBe(1)

    for (const badProvenance of [
      { sourceKind: 'manual' as const, sourceRunIds: [], scriptSha256: HASH_A },
      { sourceKind: 'manual' as const, sourceRunIds: [], l1InputHash: HASH_B },
    ]) {
      const forged = makeManualTable({ provenance: badProvenance })
      await expect(
        call('write_file', {
          objectId: tableObj.id,
          relPath: 'table.json',
          content: JSON.stringify(forged),
          expectedDraftRevision: 1,
        }),
      ).rejects.toMatchObject({ code: 'TABLE_PROVENANCE_FORBIDDEN' })
    }

    const updatedRows = makeManualTable({
      rows: [
        ...validManual.rows,
        { id: 'r2', label: 'Lee 2025', values: { paper: 'Lee et al.', f1: '81.0' } },
      ],
    })
    const res2 = (await call('write_file', {
      objectId: tableObj.id,
      relPath: 'table.json',
      content: JSON.stringify(updatedRows),
      expectedDraftRevision: 1,
    })) as { draftRevision: number; body: { rowCount: number } }
    expect(res2.draftRevision).toBe(2)
    expect(res2.body.rowCount).toBe(2)
  })
})

describe('Batch 2 rolePermitsTool & isReadOnlyTool isolation', () => {
  const scopedTools = [
    'werden_manuscript_sync_assets',
    'werden_manuscript_compile',
    'werden_experiment_aggregate_table',
  ] as const

  it('blocks manuscript sync/compile and experiment aggregate_table for all -referee roles and clones', () => {
    const refereeSpecs: AgentRevision[] = [
      specFor('werden-ideation-referee'),
      specFor('werden-audit-referee'),
      specFor('werden-math-referee'),
      specFor('werden-ideation-referee', {
        id: 'custom-ideation-judge',
        kind: 'custom',
        baseBuiltinId: 'werden-ideation-referee',
      }),
      specFor('werden-audit-referee', {
        id: 'custom-audit-judge',
        kind: 'custom',
        baseBuiltinId: 'werden-audit-referee',
      }),
      specFor('werden-math-referee', {
        id: 'custom-math-judge',
        kind: 'custom',
        baseBuiltinId: 'werden-math-referee',
      }),
      specFor('werden-supervisor', {
        id: 'werden-custom-referee',
        kind: 'custom',
        baseBuiltinId: null,
      }),
    ]

    for (const spec of refereeSpecs) {
      expect(isReviewerRevision(spec)).toBe(true)
      for (const toolName of scopedTools) {
        expect(rolePermitsTool(spec, toolName)).toBe(false)
        // Even with an explicit allow override, revisionPolicy denies it
        const withOverride = {
          ...spec,
          permissions: {
            ...spec.permissions,
            overrides: { ...spec.permissions.overrides, [toolName]: 'allow' as const },
          },
        }
        expect(revisionPolicy(withOverride, toolName, {})).toBe('deny')
      }
    }
  })

  it('scopes manuscript sync/compile strictly to werden-manuscript and aggregate_table strictly to werden-experiment (including clones)', () => {
    const manuscriptBuiltin = specFor('werden-manuscript')
    const manuscriptClone = specFor('werden-manuscript', {
      id: 'custom-manuscript-writer',
      kind: 'custom',
      baseBuiltinId: 'werden-manuscript',
    })
    const experimentBuiltin = specFor('werden-experiment')
    const experimentClone = specFor('werden-experiment', {
      id: 'custom-experiment-runner',
      kind: 'custom',
      baseBuiltinId: 'werden-experiment',
    })

    for (const spec of [manuscriptBuiltin, manuscriptClone]) {
      expect(rolePermitsTool(spec, 'werden_manuscript_sync_assets')).toBe(true)
      expect(rolePermitsTool(spec, 'werden_manuscript_compile')).toBe(true)
      expect(rolePermitsTool(spec, 'werden_experiment_aggregate_table')).toBe(false)
      expect(revisionPolicy(spec, 'werden_experiment_aggregate_table', {})).toBe('deny')
    }

    for (const spec of [experimentBuiltin, experimentClone]) {
      expect(rolePermitsTool(spec, 'werden_experiment_aggregate_table')).toBe(true)
      expect(rolePermitsTool(spec, 'werden_manuscript_sync_assets')).toBe(false)
      expect(rolePermitsTool(spec, 'werden_manuscript_compile')).toBe(false)
      expect(revisionPolicy(spec, 'werden_manuscript_sync_assets', {})).toBe('deny')
      expect(revisionPolicy(spec, 'werden_manuscript_compile', {})).toBe('deny')
    }

    // All other non-matching builtin presets (including supervisor, figures, literature, etc.) and intake are denied
    for (const presetId of BUILTIN_PRESET_IDS) {
      const spec = specFor(presetId)
      if (presetId !== 'werden-manuscript') {
        expect(rolePermitsTool(spec, 'werden_manuscript_sync_assets')).toBe(false)
        expect(rolePermitsTool(spec, 'werden_manuscript_compile')).toBe(false)
      }
      if (presetId !== 'werden-experiment') {
        expect(rolePermitsTool(spec, 'werden_experiment_aggregate_table')).toBe(false)
      }
    }

    const intake = specFor('werden-supervisor', { id: INTAKE_PRESET, baseBuiltinId: INTAKE_PRESET })
    for (const toolName of scopedTools) {
      expect(rolePermitsTool(intake, toolName)).toBe(false)
    }
  })

  it('never misclassifies sync_assets, compile, or aggregate_table as read-only tools in isReadOnlyTool / werdenReadToolRe', () => {
    for (const toolName of scopedTools) {
      expect(isReadOnlyTool(toolName)).toBe(false)
    }

    // Read-only tools stay read-only
    expect(isReadOnlyTool('werden_manuscript_check_evidence_map')).toBe(true)
    expect(isReadOnlyTool('werden_experiment_list')).toBe(true)
    expect(isReadOnlyTool('werden_object_list')).toBe(true)
    expect(isReadOnlyTool('werden_object_inspect')).toBe(true)
    expect(isReadOnlyTool('werden_object_read_file')).toBe(true)

    // Under a 'restrict' (read-only) domain override, revisionPolicy resolves to 'restrict' and
    // decorate's guard blocks them because isReadOnlyTool(name) is false
    const restrictedManuscript = specFor('werden-manuscript', {
      permissions: {
        default: 'restrict',
        write_werden_dir: 'deny',
        mcp: 'deny',
        overrides: {},
      },
    })
    expect(revisionPolicy(restrictedManuscript, 'werden_manuscript_sync_assets', {})).toBe('restrict')
    expect(revisionPolicy(restrictedManuscript, 'werden_manuscript_compile', {})).toBe('restrict')

    const restrictedExperiment = specFor('werden-experiment', {
      permissions: {
        default: 'restrict',
        write_werden_dir: 'deny',
        mcp: 'deny',
        overrides: {},
      },
    })
    expect(revisionPolicy(restrictedExperiment, 'werden_experiment_aggregate_table', {})).toBe('restrict')
  })
})

describe('Batch 2 werden_propose_object & stageCreateObjectProposal support for table', () => {
  let ctx: Context
  let root: string
  let ws: workspacePlugin.WerdenWorkspaceService

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'werden-batch2-propose-table-'))
    ctx = new Context()
    await ctx.plugin(workspacePlugin, { dataRoot: root }).await()
    ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't-table', slug: 't-table', title: 'Table Proposal Topic', updatedAt: 1, phase: 'experimenting' })
    ws.questionCanvas.upsertQuestion({
      id: 'q1',
      topicId: 't-table',
      code: 'Q1',
      title: 'Does method X outperform baselines across metrics?',
      what: 'Compare baselines',
      why: 'Verify claim',
      how: 'Run benchmark suite',
      progress: '',
    })
  })

  afterEach(async () => {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('stageCreateObjectProposal stages and deduplicates a table proposal without premature object creation', async () => {
    const binding: SessionBinding = {
      sessionId: 's-sup',
      topicId: 't-table',
      presetId: 'werden-supervisor',
      title: 'Supervisor',
    }

    const staged = stageCreateObjectProposal(ws, binding, {
      kind: 'table',
      title: 'Ablation Results Table',
      rationale: 'Summarize ablation runs before writing manuscript',
      targetQuestionId: 'q1',
      relation: 'validates',
    })

    expect(staged).toMatchObject({
      topicId: 't-table',
      kind: 'table',
      title: 'Ablation Results Table',
      targetQuestionId: 'q1',
      status: 'pending',
    })
    expect(staged.proposalId).toBeTruthy()
    expect(ws.topicObjectSnapshot('t-table').objects).toHaveLength(0)

    // Deduplicates repeated equivalent proposal
    const duplicate = stageCreateObjectProposal(ws, binding, {
      kind: 'table',
      title: '  ablation results table  ',
      targetQuestionId: 'q1',
      relation: 'validates',
    })
    expect(duplicate.proposalId).toBe(staged.proposalId)

    // Researcher acceptance materializes a real 'table' object mounted on q1
    const accepted = await ws.acceptCanvasProposal(staged.proposalId)
    expect(accepted.objectId).toBeTruthy()
    const snap = await ws.questionCanvasSnapshot('t-table')
    expect(snap.objects).toContainEqual(
      expect.objectContaining({
        objectId: accepted.objectId,
        kind: 'table',
        title: 'Ablation Results Table',
      }),
    )
    expect(snap.objectLinks).toContainEqual(
      expect.objectContaining({
        objectId: accepted.objectId,
        questionId: 'q1',
        relation: 'validates',
      }),
    )
  })

  it('werden_propose_object and werden_object_create expose table in their kind enum and execute cleanly', async () => {
    const binding = ws.bindSession({
      sessionId: 's-sup',
      topicId: 't-table',
      presetId: 'werden-supervisor',
      title: 'Supervisor',
    })
    const fakeService = { ws } as unknown as Orchestrator
    const execCtx = {
      rootCallId: 'call-1',
      signal: new AbortController().signal,
      agent: {
        id: binding.sessionId,
        session: {
          snapshotEvents: () => [
            { type: 'turn/start', seq: 1, data: { turn: 1 } },
            { type: 'tool/call', seq: 2, data: { turn: 1, callId: 'call-1' } },
          ],
        },
      },
    } as unknown as ToolRunContext

    const supTools = sessionTools(fakeService, binding)
    const proposeTool = supTools.find(t => t.name === 'werden_propose_object')!
    const kindParam = (proposeTool.parameters as { properties: { kind: { enum: readonly string[] } } }).properties.kind
    expect(kindParam.enum).toContain('table')

    const proposed = (await proposeTool.execute(
      {
        kind: 'table',
        title: 'Main Benchmark Table',
        rationale: 'Organize primary experiment outputs',
        targetQuestionId: 'Q1',
        relation: 'validates',
      } as never,
      execCtx,
    )) as { proposalId: string; kind: string; status: string }
    expect(proposed).toMatchObject({ kind: 'table', status: 'pending' })
    expect(proposeTool.output.presentationMeta?.({ title: 'Main Benchmark Table' }, proposed)).toMatchObject({
      kind: 'table',
      status: 'pending',
      deliverable: false,
    })

    const objTools = objectTools({ ws }, binding)
    const objCreateTool = objTools.find(t => t.name === 'werden_object_create')!
    const objKindParam = (objCreateTool.parameters as { properties: { kind: { enum: readonly string[] } } }).properties.kind
    expect(objKindParam.enum).toContain('table')

    const createdObj = (await objCreateTool.execute(
      {
        kind: 'table',
        title: 'Sensitivity Table',
      } as never,
      execCtx,
    )) as { objectId: string; kind: string; status: string }
    expect(createdObj).toMatchObject({ kind: 'table', status: 'created' })
    expect(createdObj.objectId).toBeTruthy()
  })
})
