import { spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it } from 'vitest'
import { seedObjectDetail } from '../object-detail-fixture.mjs'
import { checkReadability } from '../object-detail-visual.mjs'
import { nextBlock } from '../object-detail-content-turns.mjs'
import { candidates, diff, digest, iteration, manuscriptText, mean, prepareDataset, prepareExperiment, prepareFigure, prepareManuscript, scorecards, split, surveyInput } from '../object-detail-content-fixture.mjs'
import { registerDataset } from '../../packages/experiment/core/src/dataset-audit.ts'
import { transformExperiment } from '../../packages/experiment/core/src/engines.ts'
import { attack, newFunnel, scoreCandidates, upsertCandidates } from '../../packages/ideation/core/src/funnel.ts'

// These tests cover the smoke runner and real store inputs, not a DSH browser result.
describe('object-detail host scenario', () => {
  it('creates isolated, independently verifiable snapshots, placements and library identity', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'werden-smoke-test-')))
    const ctx = new Context()
    const fiber = ctx.plugin(workspace, { dataRoot: join(root, 'science') })
    try {
      await fiber.await()
      const ws = ctx.werdenWorkspace
      await expect(seedObjectDetail(ws, join(root, 'not-smoke'))).rejects.toThrow()
      const { topicId, objects, entry } = await seedObjectDetail(ws, root)
      await expect(seedObjectDetail(ws, root)).rejects.toThrow(/new science root/)
      const graph = await ws.questionCanvasSnapshot(topicId)
      expect(graph.objects.map(row => row.kind).sort()).toEqual([
        'dataset', 'dataset', 'deck', 'experiment', 'figure', 'figure', 'figure',
        'idea', 'manuscript', 'manuscript', 'patent', 'survey', 'table',
      ])
      expect(graph.questions.map(q => q.code)).toEqual(['Q1', 'Q2', 'Q3', 'Q4', 'Q5'])
      expect(graph.objectLinks.map(row => row.objectId).sort()).toEqual(graph.objects.map(row => row.objectId).sort())
      expect(ws.objectPlacements(topicId).find(row => row.objectId === objects.idea.id)?.role).toBe('shared')
      expect(ws.experimentLibrary.get(objects.experiment.id)).toMatchObject({ entryId: entry.entryId, provenanceStatus: 'unanchored' })
      expect((await ws.objects.inspect(objects.survey.id)).versions).toHaveLength(0)
      expect(await ws.objects.read(objects.experiment.id, 'experiment.json', 1)).toContain('RunFrozen')
      expect(await ws.objects.read(objects.experiment.id, 'experiment.json')).toContain('RunCurrent')
      expect(await ws.objects.read(objects.deck.id, 'deck.md', 1)).toContain('FirstDeckFixture')
      expect(await ws.objects.read(objects.deck.id, 'deck.md', 2)).toContain('SecondDeckFixture')
      expect(await ws.objects.read(objects.deck.id, 'deck.md')).toContain('CurrentDeckFixture')
      await expect(ws.objects.read(objects.deck.id, 'extra.md', 2)).rejects.toThrow()

      // Batch 2 seeded fixtures: script-generated table, bundled dataset, dual-lane figures, auditing LaTeX manuscript
      const tableDoc = JSON.parse(await ws.objects.read(objects.table.id, 'table.json'))
      expect(tableDoc).toMatchObject({ sourceMode: 'script_generated', slotLabel: 'Tab.1', provenance: { sourceObjectId: objects.experiment.id } })
      expect(await ws.objects.read(objects.table.id, 'aggregate.py')).toContain('def summarize')

      const datasetDoc = JSON.parse(await ws.objects.read(objects.datasetRich.id, 'dataset.json'))
      expect(datasetDoc.storage).toMatchObject({ mode: 'bundled_assets', bundledPaths: ['assets/raw/cohort.csv'] })
      expect((await ws.objects.readAssetBytes(objects.datasetRich.id, 'raw/cohort.csv')).toString('utf8')).toContain('sample_id')
      expect(await ws.objects.read(objects.datasetRich.id, 'scripts/clean.py')).toContain('Synthetic cleaning script')
      expect(await ws.objects.read(objects.datasetRich.id, 'derived/summary.csv')).toContain('15.15')

      const figureRichDoc = JSON.parse(await ws.objects.read(objects.figureRich.id, 'figure.json'))
      expect(figureRichDoc).toMatchObject({
        renderMode: 'microscopy_panel',
        dataBindingMode: 'live_bound',
        qualityAudit: { imagingComplianceAudit: { status: 'pass' } },
      })
      expect(figureRichDoc.panels).toHaveLength(2)
      expect(await ws.objects.read(objects.figureRich.id, 'panel_a.svg')).toContain('Panel A')
      expect(await ws.objects.read(objects.figureRich.id, 'panel_b.svg')).toContain('Panel B')

      const figureSkeletonDoc = JSON.parse(await ws.objects.read(objects.figureSkeleton.id, 'figure.json'))
      expect(figureSkeletonDoc).toMatchObject({ renderMode: 'quantitative_py', dataBindingMode: 'placeholder_skeleton', dataBindings: [] })

      const manuscriptRichDoc = JSON.parse(await ws.objects.read(objects.manuscriptRich.id, 'manuscript.json'))
      expect(manuscriptRichDoc).toMatchObject({ stage: 'auditing', compileState: { status: 'unconfigured' } })
      expect(manuscriptRichDoc.meaningRiskDiffs).toHaveLength(1)
      expect(await ws.objects.read(objects.manuscriptRich.id, 'sections/method.tex')).toContain('consistent periodic behavior')
      expect(await ws.objects.read(objects.manuscriptRich.id, 'references.bib')).toContain('synthetic2026fixture')
    } finally {
      await fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
  }, 20_000)

  const run = (flags: string[], env = {}) => spawnSync(process.execPath, ['scripts/smoke-science-host.mjs', ...flags], {
    encoding: 'utf8', env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, ...env },
  })
  it.each([
    { flags: ['--object-detail'] }, { flags: ['--', '--object-detail'] },
    { flags: ['--object-detail-content'] }, { flags: ['--object-detail-visual'] },
  ])('rejects missing prerequisites for $flags without claiming a browser PASS', ({ flags }) => {
    const result = run(flags)
    expect(result.status).toBe(1)
    expect(result.stdout).toContain(`"check":"${flags.at(-1)!.slice(2)}-browser","status":"EXTERNAL_REQUIRED"`)
    expect(result.stdout).not.toContain('PASS')
  })

  it.each([
    {
      name: '--object-detail with --backend-only',
      flags: ['--object-detail', '--backend-only'],
      env: {},
      expected: 'standalone real-browser scenario',
    },
    {
      name: '--object-detail with an API key',
      flags: ['--object-detail'],
      env: { WERDEN_SMOKE_API_KEY: 'test-only' },
      expected: 'runs offline',
    },
    {
      name: '--object-detail with an unsupported release',
      flags: ['--object-detail'],
      env: { WERDEN_SMOKE_RELEASE: '0.2.3-alpha.3' },
      expected: 'requires a supported DSH release',
    },
    {
      name: '--object-detail-content with --native-job-probe',
      flags: ['--object-detail-content', '--native-job-probe'],
      env: {},
      expected: 'standalone real-browser scenario',
    },
    {
      name: '--object-detail-visual with --object-detail',
      flags: ['--object-detail-visual', '--object-detail'],
      env: {},
      expected: 'standalone real-browser scenario',
    },
  ])('never boots a combined, networked or unsupported-release scenario: $name', ({ flags, env, expected }) => {
    expect(run(flags, env).stderr).toContain(expected)
  })

  it('accepts the rc.5 acceptance candidate for the object-detail smoke gate without claiming a browser PASS', () => {
    const result = run(['--object-detail'], { WERDEN_SMOKE_RELEASE: '0.3.0-rc.5' })
    expect(result.status).toBe(1)
    expect(result.stderr).not.toContain('requires a supported DSH release')
    expect(result.stdout).toContain('"check":"object-detail-browser","status":"EXTERNAL_REQUIRED"')
    expect(result.stdout).not.toContain('PASS')
  })

  it('derives an actual row count, run hashes, split scan and bound figure from the synthetic input', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'werden-smoke-data-')))
    const ctx = new Context()
    const fiber = ctx.plugin(workspace, { dataRoot: join(root, 'science') })
    try {
      await fiber.await()
      const ws = ctx.werdenWorkspace, store = ws.objects
      const topic = ws.upsertTopic({ id: 't', slug: 'fixture', title: '测试', phase: 'experimenting', updatedAt: 1 })
      const create = async (kind: 'experiment' | 'dataset' | 'figure' | 'manuscript') => (await ws.createObject(kind, topic.id)).id
      const [experiment, dataset, figure, manuscript] = await Promise.all([create('experiment'), create('dataset'), create('figure'), create('manuscript')])
      const read = (id: string) => (path: string) => path.startsWith('assets/') ? store.readAssetBytes(id, path.slice(7)) : store.readBytes(id, path.slice(6))
      const [, { payload }] = await prepareDataset(store, dataset)
      expect(payload.document.splitManifest.scan).toBeUndefined()
      const registered = await registerDataset(payload, read(dataset))
      expect(registered.splitManifest?.scan).toMatchObject({ indexSha256: digest(split), rowCount: 4, overlapCount: 0 })
      const [[, run], [, table]] = await prepareExperiment(store, experiment)
      const initial = JSON.parse(await store.read(experiment, 'experiment.json'))
      const record = await transformExperiment('record_run', initial, run.payload, read(experiment))
      const doc = await transformExperiment('register_result_table', record, table.payload, read(experiment))
      expect(doc.resultTables[0]).toMatchObject({ rowCount: 1, scriptSha256: expect.stringMatching(/^[a-f0-9]{64}$/) })
      expect(doc.runs[0]?.headlineMetrics.period_ms).toBe(mean)
      await store.writeStructuredDoc(experiment, 'experiment', doc, run.expectedDraftRevision)
      await prepareFigure(store, figure, experiment)
      const graphic = JSON.parse(await store.read(figure, 'figure.json'))
      expect(graphic.dataBindings[0].boundInputHash).toBe(doc.resultTables[0]?.l1InputHash)
      expect(graphic.qualityAudit).toEqual({})
      const [, request] = await prepareManuscript(store, manuscript, experiment)
      expect(request.diffs).toEqual([diff])
      expect(await store.read(manuscript, 'main.md')).toBe(manuscriptText)
      const view = await store.readDetail(manuscript, { kind: 'manuscript', topicId: topic.id })
      expect(view.files).toHaveLength(8)
      expect(view.fileIndex?.filter(file => file.state === 'available')).toMatchObject([{ name: 'note-8.txt' }])
      expect(JSON.parse(await store.read(manuscript, 'manuscript.json')).meaningRiskDiffs).toEqual([])
    } finally {
      await fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
  })

  it('keeps unsigned suggestions separate and demands actual role-specific tool evidence', () => {
    const priors = [1, 2, 3].map(i => ({ paperId: `p${i}`, title: `测试题录${i}` }))
    expect(() => scorecards(priors, '')).toThrow(/Missing local prior/)
    const cards = scorecards(priors, priors.map(p => `${p.paperId} · ${p.title}`).join('\n'))
    const before = upsertCandidates(newFunnel('测试候选'), candidates)
    const after = attack(scoreCandidates(before, cards), iteration)
    expect(after.context.stage).toBe('iterating')
    expect(after.selected).toEqual([])
    expect(() => surveyInput({ anchorId: 'a', parseId: 'first' }, { paperId: 'p', anchorId: 'a', parseId: 'other' }, 'o')).toThrow()
    for (const name of ['werden_idea_commit_winners', 'werden_experiment_lock_protocol', 'werden_manuscript_resolve_meaning_diffs']) {
      expect(() => nextBlock([[name, {}]], { messages: [], tools: [{ name }] })).toThrow(/outside the test scenario/)
    }
    const name = 'werden_idea_referee_submit'
    const plan = [[name, { iteration }]]
    expect(() => nextBlock(plan, { messages: [], tools: [] })).toThrow(/Not available/)
    const { id } = nextBlock(plan, { messages: [], tools: [{ name }] })
    expect(() => nextBlock(plan, { messages: [{ role: 'tool', toolCallId: id, content: [], isError: true }], tools: [{ name }] })).toThrow(/failed/)
  })

  it('reports visual defects separately from successful browser navigation', () => {
    const metrics = { name: 'studio-light-experiment', firstBodyTextTop: 160, minimumFont: 12, externalOverflow: 0,
      scrolling: [], obscured: [], docks: 1, tablist: { client: [104, 44], scroll: [104, 44], firstVisible: true, lastVisible: true } }
    expect(checkReadability([metrics])).toEqual([])
    const broken = { ...metrics, firstBodyTextTop: 300, tablist: { ...metrics.tablist, client: [104, 43] } }
    expect(checkReadability([broken]).map(row => row.code)).toEqual(['FIRST_CONTENT', 'SHORT_TABS_OVERFLOW'])
    expect(checkReadability([{ ...metrics, name: 'studio-dark-experiment-single', returnToCanvas: false }])).toMatchObject([{ code: 'NO_CANVAS_RETURN' }])
  })
})
