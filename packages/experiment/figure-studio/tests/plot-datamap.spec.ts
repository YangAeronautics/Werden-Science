import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { Orchestrator } from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it, vi } from 'vitest'
import * as studio from '../src/index.ts'
import { PLOT_TEMPLATES, renderStandaloneTemplateScript, type FigureSourceDataFile } from '../src/plot-catalog.ts'
import { profileData, type ColumnMapping } from '../src/plot-datamap.ts'
import { createFigureStudioTools } from '../src/tools.ts'

function render(templateId: string, format: FigureSourceDataFile['format'], raw: string, columnMapping?: ColumnMapping) {
  const filename = `metrics.${format}`
  const file = { filename, relativePath: filename, location: 'assets' as const, format, ...profileData(Buffer.from(raw), format) }
  return renderStandaloneTemplateScript({ templateId, sourceData: { sourceObjectId: 'results', sourceKind: 'dataset', files: [file] },
    ...(columnMapping ? { columnMapping } : {}) })
}

const cases = [
  { ids: /^line\.(?!calibration$)/, format: 'csv', raw: 'model,epoch,loss,std\nA,1,2.1,0.1\nA,2,1.7,0.2\nB,1,2.4,0.2\n',
    roles: { x: 'epoch', y: 'loss', series: 'model', error: 'std' }, mark: 'ax.fill_between' },
  { ids: /^line\.calibration$/, format: 'csv', raw: 'confidence,accuracy\n0.1,0.2\n0.9,0.85\n',
    roles: { x: 'confidence', y: 'accuracy' }, mark: 'ax.plot' },
  { ids: /^eval\.roc$/, format: 'csv', raw: 'fpr,tpr\n0,0\n0.1,0.88\n1,1\n', roles: { x: 'fpr', y: 'tpr' }, mark: 'ax.plot' },
  { ids: /^eval\.pr$/, format: 'csv', raw: 'recall,precision\n0.1,0.95\n0.5,0.88\n1,0.56\n', roles: { x: 'recall', y: 'precision' }, mark: 'ax.plot' },
  { ids: /^(bar\.|composite\.(radial_grouped_bar|grouped_bar_3d))/, format: 'tsv', raw: 'arm\tdataset\tdelta\tyerr\nFull\tA\t1.2\t0.2\nNo encoder\tA\t-0.5\t0.1\n',
    roles: { x: 'arm', y: 'delta', series: 'dataset', error: 'yerr' }, mark: 'ax.bar' },
  { ids: /^(scatter\.|area\.pareto_front|composite\.joint_marginal)/, format: 'jsonl', raw: '{"model":"A","cost":11,"accuracy":0.91,"size":6}\n{"model":"B","cost":9,"accuracy":0.88,"size":4}',
    roles: { x: 'cost', y: 'accuracy', series: 'model', size: 'size' }, mark: 'ax.scatter' },
  { ids: /^dist\./, format: 'json', raw: '[{"specimen":"cell A","fluorescence":-1.2},{"specimen":"cell A","fluorescence":2.5}]',
    roles: { group: 'specimen', value: 'fluorescence' }, mark: 'by_group' },
  { ids: /^(heat|matrix)\./, format: 'csv', raw: 'actual,predicted,count\ncat,cat,8\ncat,dog,2\ndog,cat,1\ndog,dog,9\n',
    roles: { row: 'actual', col: 'predicted', value: 'count' }, mark: 'ax.imshow' },
] as const

const wideJson = '{"species":["A","B"],"A":[5,2],"B":[1,7]}'
const seedDrift = 'seed,drift\n1,0.12\n2,0.10\n3,0.11\n'
const python = process.env.WERDEN_PLOT_TEST_PYTHON
if (python) {
  it('executes every mapped family and checks real coordinates and SVG/PDF/PNG output', () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-plot-exports-'))
    try {
      const fixtures = [...cases, { ids: /^heat\.confusion$/, format: 'json' as const, raw: wideJson },
        { ids: /^line\.ci_band$/, format: 'csv' as const, raw: seedDrift }]
      let count = 0
      for (const sample of fixtures) {
        for (const { id } of PLOT_TEMPLATES.filter(item => sample.ids.test(item.id))) {
          const dir = join(root, `${count++}-${id}`)
          mkdirSync(dir)
          writeFileSync(join(dir, `metrics.${sample.format}`), sample.raw)
          writeFileSync(join(dir, 'plot.py'), render(id, sample.format, sample.raw).script)
        }
      }
      expect(count).toBe(35)
      execFileSync(python, ['-c', `
from pathlib import Path
import runpy
import matplotlib.pyplot as plt
import numpy as np
for script in Path.cwd().glob('*/plot.py'):
    data = runpy.run_path(str(script))
    axis = data['ax']
    if script.parent.name.endswith('line.ci_band'):
        if axis.get_xlabel() == 'seed':
            np.testing.assert_allclose(axis.lines[0].get_xdata(), [1, 2, 3])
            np.testing.assert_allclose(axis.lines[0].get_ydata(), [0.12, 0.10, 0.11])
        else:
            np.testing.assert_allclose(axis.lines[0].get_ydata(), [2.1, 1.7])
    if script.parent.name.endswith('bar.simple'):
        np.testing.assert_allclose([patch.get_height() for patch in axis.patches], [1.2, -0.5])
    if script.parent.name.endswith('area.pareto_front'):
        np.testing.assert_allclose(axis.collections[0].get_offsets(), [[11, 0.91]])
    if script.parent.name.endswith('dist.raincloud'):
        np.testing.assert_allclose(data['samples'][0], [-1.2, 2.5])
    if script.parent.name.endswith('heat.confusion'):
        expected = [[5, 1], [2, 7]] if script.with_name('metrics.json').exists() else [[8, 2], [1, 9]]
        np.testing.assert_allclose(axis.images[0].get_array(), expected)
    for suffix in ('.svg', '.pdf', '.png'):
        assert script.with_suffix(suffix).stat().st_size > 100
    plt.close(data['fig'])
`], { cwd: root, stdio: 'inherit', env: { ...process.env, MPLBACKEND: 'Agg' } })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }, 120000)
}

for (const sample of cases) {
  for (const template of PLOT_TEMPLATES.filter(item => sample.ids.test(item.id))) {
    it(`maps ${template.id} from ${sample.format} measurements`, () => {
      const result = render(template.id, sample.format, sample.raw)
      expect(result).toMatchObject({ dataFileLinked: true, autoMapped: true, bindingReason: '', columnMapping: sample.roles })
      expect(result.script).not.toMatch(/尚不支持自动数据映射|DEMO|np.random|rng\./)
      expect(result.script).toContain(sample.mark)
      expect(result.script).toContain('"savefig.dpi": 300')
      expect(result.script.match(/fig\.savefig/g)).toHaveLength(3)
    })
  }
}

it('handles wide matrices, quoted headers, JSON columns and explicit role overrides', () => {
  const matrix = render('heat.confusion', 'json', wideJson)
  expect(matrix.columnMapping).toEqual({ row: 'species' })
  expect(matrix.script).toContain('columns = ["A","B"]')
  const custom = render('line.simple', 'csv', '\uFEFF"z, cm",epoch,flux\r\n1,2,4.1', { x: 'z, cm', y: 'flux' })
  expect(custom.columnMapping).toEqual({ x: 'z, cm', y: 'flux' })
  expect(render('dist.box', 'json', '{"rows":[{"batch":"T","ratio":0.3}]}').autoMapped).toBe(true)
  expect(render('bar.grouped_sig', 'csv', 'group,latency_ms\na,1\nb,2').autoMapped).toBe(true)
  expect(render('ablation.delta', 'csv', 'method,delta\nBaseline,0\nFull,3.1').columnMapping).toEqual({ x: 'method', y: 'delta' })
  expect(render('tradeoff.scatter', 'jsonl', '{"params":9,"accuracy":0.7}').columnMapping).toEqual({ x: 'params', y: 'accuracy' })
  expect(render('line.training', 'tsv', 'step\ttrain_loss\tci\n1\t0.8\t0.02').columnMapping).toEqual({ x: 'step', y: 'train_loss', error: 'ci' })
})

it('pairs uncertainty only with its own metric and requires an unambiguous metric for generic errors', () => {
  const raw = 'epoch,loss,accuracy,accuracy_std\n1,0.7,0.9,0.03'
  const map = (csv: string, mapping?: ColumnMapping) => render('line.ci_band', 'csv', csv, mapping).columnMapping
  expect(map(raw)).toEqual({ x: 'epoch', y: 'accuracy', error: 'accuracy_std' })
  expect(map(raw, { y: 'loss' })).toEqual({ x: 'epoch', y: 'loss' })
  expect(map(raw.replace('accuracy_std', 'LOSS_sem'))).toEqual({ x: 'epoch', y: 'loss', error: 'LOSS_sem' })
  const ambiguous = raw.replace('accuracy_std', 'std')
  expect(map(ambiguous)).toEqual({ x: 'epoch', y: 'loss' })
  expect(map(ambiguous, { y: 'accuracy', error: 'std' })).toEqual({ x: 'epoch', y: 'accuracy', error: 'std' })
  expect(map('epoch,accuracy_ci,loss\n1,0.02,0.3')).toEqual({ x: 'epoch', y: 'loss' })
  expect(render('bar.simple', 'csv', 'group,loss,accuracy_err\nA,1,0.2').columnMapping).toEqual({ x: 'group', y: 'loss' })
})

it.each([
  ['eval.roc', 'fpr', 'tpr'],
  ['eval.pr', 'recall', 'precision'],
  ['eval.calibration', 'predicted_probability', 'observed_rate'],
])('requires meaningful or explicitly mapped axes for %s', (template, x, y) => {
  const generic = 'epoch,loss\n1,0.7'
  expect(render(template, 'csv', generic)).toMatchObject({ autoMapped: false, bindingReason: expect.stringContaining('columnMapping') })
  expect(render(template, 'csv', generic, { x: 'epoch' }).autoMapped).toBe(false)
  expect(render(template, 'csv', generic, { x: 'epoch', y: 'loss' }).autoMapped).toBe(true)
  expect(render(template, 'csv', [y, 'epoch', x].join(',') + '\n0.8,1,0.1').columnMapping).toEqual({ x, y })
})

it('uses an identifier as the fallback x axis only when there is no other dimension', () => {
  for (const x of ['seed', 'index', 'run_id', 'id']) {
    const plot = render('line.ci_band', 'csv', seedDrift.replace('seed', x))
    expect(plot.autoMapped).toBe(true)
    expect(plot.columnMapping).toEqual({ x, y: 'drift' })
    expect(plot.script).toContain('ax.plot(xs, ys')
  }
  expect(render('line.ci_band', 'csv', 'seed,epoch,loss\n1,1,0.7\n2,1,0.8').columnMapping)
    .toEqual({ x: 'epoch', y: 'loss', series: 'seed' })
})

it('rejects invalid or incomplete role assignments before export', () => {
  for (const result of [render('line.simple', 'csv', 'epoch,text\n1,bad'), render('scatter.plain', 'csv', 'a,b\n1,2', { y: 'missing' }),
    render('dist.raincloud', 'csv', 'arm,value\n'), render('heat.confusion', 'csv', 'row,col,value\nA,B,NaN'),
    render('vector.contour_stream', 'jsonl', '{"u":3,"v":4}')]) {
    expect(result).toMatchObject({ dataFileLinked: true, autoMapped: false })
    expect(result.bindingReason).toMatch(/检测列.*需要.*columnMapping/)
    expect(result.script).not.toMatch(/fig.savefig|DEMO/)
  }
})

const topicId = 'mapping'
const slot = { slotId: 'Fig. 2', kind: 'figure', targetSection: 'results', rhetoricalMessage: 'Response', boundClaimIds: [], status: 'planned' }
const manuscriptDoc = {
  schemaVersion: 1, stage: 'drafting', venueSelection: { docType: 'tech_paper', outputLanguage: 'en', sourceFormat: 'markdown', candidates: [], backupVenueNames: [] },
  story: { paperLevel: { tensionAndInsight: 'Tension', twoSentenceForOutsider: 'Insight' }, skeleton: {
    background: 'Background', limitations: [], keyIdeaOrGoal: 'Goal', challenges: [], methodModules: [], contributions: [],
    consistencyChecks: { limitationsToKeyIdea: 'pass', keyIdeaToChallenges: 'pass', challengesToModules: 'pass', modulesToContributions: 'pass', introFirstSentenceCausalChain: 'pass' },
  }, antiPatternFlags: [] }, figureTableStoryboard: [slot], libraryExemplars: [], evidenceMap: [], reverseOutline: [], meaningRiskDiffs: [], rebuttalRounds: [],
}

async function withStudio(run: (ctx: Context) => Promise<void>) {
  const dataRoot = mkdtempSync(join(tmpdir(), 'werden-mapping-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot }).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: topicId, slug: topicId, title: 'Mapping', phase: 'writing', updatedAt: 0 })
    const engine = new Orchestrator(ws, { async create(request) { return request }, async admit() { return 'absent' }, async prompt() {}, cancel() {} })
    ctx.provide('werdenAgents' as never, engine as never)
    await ctx.plugin(studio, { autoProvision: false, tavottoCommand: 'tavotto', preferredPort: 0, startupTimeoutMs: 2000, tavottoSpec: studio.PINNED_TAVOTTO_SPEC }).await()
    await run(ctx)
  } finally {
    await ctx.fiber.dispose()
    expect(ctx.get('werdenFigureStudio')).toBeUndefined()
    rmSync(dataRoot, { recursive: true, force: true })
  }
}

it('keeps incompatible JSONL linked but not live and never treats an accepted preflight failure as ready', () =>
  withStudio(async ctx => {
    const ws = ctx.werdenWorkspace
    const tools = createFigureStudioTools(ctx.werdenFigureStudio) as readonly ToolDefinition[]
    const scaffold = tools.find(tool => tool.name === 'werden_plot_scaffold')!
    const exec = { signal: new AbortController().signal } as ToolRunContext
    const dataset = await ws.createObject('dataset', topicId)
    await ws.objects.writeAsset(dataset.id, 'measurements.jsonl', Buffer.from('{"strain":"S","response":3.5}\n'), dataset.draftRevision)
    const options = { topicId, sourceObjectId: dataset.id, filename: 'measured.py', templateId: 'line.simple' }
    const failed = await scaffold.execute(options, exec) as Record<string, unknown>
    expect(failed).toMatchObject({ dataFileLinked: true, autoMapped: false, degraded: true, dataBindingMode: 'placeholder_skeleton' })
    const text = JSON.stringify(scaffold.output!.render!(options, failed as never))
    expect(text).toMatch(/strain.*response.*columnMapping/)
    expect(text).not.toMatch(/运行脚本|将导出|将输出/)
    const objectId = String(failed.objectId)
    const mapped = await scaffold.execute({ ...options, objectId, templateId: 'bar.simple', columnMapping: { x: 'strain', y: 'response' } }, exec)
    expect(mapped).toMatchObject({ autoMapped: true, degraded: false, dataBindingMode: 'live_bound' })
    const manuscript = await ws.createObject('manuscript', topicId)
    await ws.objects.writeStructuredDoc(manuscript.id, 'manuscript', manuscriptDoc, manuscript.draftRevision)
    const figure = JSON.parse(await ws.objects.read(objectId, 'figure.json'))
    figure.brief.linkedManuscriptObjectId = manuscript.id
    figure.slotLabel = slot.slotId
    const updated = await ws.objects.writeStructuredDoc(objectId, 'figure', figure, (await ws.objects.inspect(objectId)).draftRevision)
    const artifact = await ws.objects.writeDraft(objectId, 'plot.svg', '<svg><path d="M0 0L5 5"/></svg>', updated.draftRevision)
    const draft = await ws.objects.writeDraft(objectId, 'preflight.json', JSON.stringify({ journal: 'nature', pass: true, readyForPublication: false, warnings: ['clipped axis'] }), artifact.draftRevision)
    const freeze = tools.find(tool => tool.name === 'werden_figure_freeze')!
    const receipt = await freeze.execute({ objectId, expectedDraftRevision: draft.draftRevision }, exec)
    expect(receipt).toMatchObject({ syncWarning: '' })
    expect(receipt).toMatchObject({ preflightPass: 'warn', preflightWarnings: expect.arrayContaining(['clipped axis']), syncedManuscriptSlot: { manuscriptObjectId: manuscript.id, slotId: slot.slotId } })
    expect(receipt).toMatchObject({ version: 1, syncedManuscriptSlot: { status: 'drafting', reason: expect.stringContaining('预检未通过') } })
    expect(JSON.parse(await ws.objects.read(manuscript.id, 'manuscript.json')).figureTableStoryboard).toEqual([{ ...slot, linkedFigureObjectId: objectId, status: 'drafting' }])
    const before = await ws.objects.inspect(manuscript.id)
    const second = await freeze.execute({ objectId, expectedDraftRevision: (await ws.objects.inspect(objectId)).draftRevision, force: true }, exec)
    expect(second).toMatchObject({ preflightPass: 'warn', syncedManuscriptSlot: { manuscriptObjectId: manuscript.id, slotId: slot.slotId, status: 'drafting' } })
    expect((await ws.objects.inspect(manuscript.id)).draftRevision).toBe(before.draftRevision)
    const otherFigure = await ws.createObject('figure', topicId)
    const conflicting = await ws.objects.writeStructuredDoc(otherFigure.id, 'figure', figure, otherFigure.draftRevision)
    const conflict = await ctx.werdenFigureStudio.freezeFigureObject(otherFigure.id, { expectedDraftRevision: conflicting.draftRevision })
    expect(conflict.syncedManuscriptSlot).toBeUndefined()
    expect(conflict.syncWarning).toContain('未找到')
    expect(conflict).toMatchObject({ degraded: true, reason: conflict.syncWarning, version: 1 })
    expect((await ws.objects.inspect(manuscript.id)).draftRevision).toBe(before.draftRevision)
  }), 30000)

async function linkedFigure(ctx: Context, mode: 'live' | 'placeholder' | 'missing' | 'stale' = 'live') {
  const ws = ctx.werdenWorkspace
  const dataset = await ws.createObject('dataset', topicId)
  await ws.objects.writeAsset(dataset.id, 'scores.csv', Buffer.from(seedDrift), dataset.draftRevision)
  const result = await ctx.werdenFigureStudio.scaffoldTemplate({
    topicId, sourceObjectId: dataset.id, filename: 'plot.py', templateId: mode === 'placeholder' ? 'eval.roc' : 'line.ci_band',
  })
  expect(result.dataBindingMode).toBe(mode === 'placeholder' ? 'placeholder_skeleton' : 'live_bound')
  const id = result.objectId!
  const manuscript = await ws.createObject('manuscript', topicId)
  const experiment = await ws.createObject('experiment', topicId)
  ws.upsertObjectEdge({ id: 'unrelated', fromObjectId: experiment.id, toObjectId: manuscript.id, relation: 'evidences', createdInTopicId: topicId })
  const preSubmissionAudit = { auditedAt: '2026-02-01', auditorAgentId: 'werden-audit-referee', venueFitVerdict: 'strong_fit', venueFitNote: 'prior audit',
    paperCheck7: { numbers: 'pass', terminology: 'pass', codeVsPaper: 'pass', formulasVsCode: 'pass', citations: 'pass', evalIntegrityInherited: 'pass', submissionAndAnonymity: 'pass' }, findings: [] }
  await ws.objects.writeStructuredDoc(manuscript.id, 'manuscript', {
    ...manuscriptDoc, preSubmissionAudit, figureTableStoryboard: [mode === 'stale' ? { ...slot, status: 'stale_after_rerun' } : slot],
  }, manuscript.draftRevision)
  const figure = JSON.parse(await ws.objects.read(id, 'figure.json'))
  figure.brief.linkedManuscriptObjectId = manuscript.id
  figure.slotLabel = slot.slotId
  figure.previewAssetPath = 'draft/plot.svg'
  const updated = await ws.objects.writeStructuredDoc(id, 'figure', figure, (await ws.objects.inspect(id)).draftRevision)
  if (mode !== 'missing') await ws.objects.writeDraft(id, 'plot.svg', '<svg><circle r="2"/></svg>', updated.draftRevision)
  return { id, manuscript, experiment, dataset, preSubmissionAudit,
    read: async () => JSON.parse(await ws.objects.read(manuscript.id, 'manuscript.json')),
    freeze: () => ctx.werdenFigureStudio.freezeFigureObject(id) }
}

it('promotes a real figure without accepting unrelated experiment changes and invalidates prior audits', () =>
  withStudio(async ctx => {
    const { id, manuscript, experiment, preSubmissionAudit, read, freeze } = await linkedFigure(ctx)
    const objects = ctx.werdenWorkspace.objects
    await objects.writeDraft(experiment.id, 'results/rerun.csv', seedDrift, experiment.draftRevision)
    const stale = () => objects.computeUpstreamStale(manuscript.id, { topicId })
    const before = await stale()
    expect(before).toMatchObject([{ upstreamObjectId: experiment.id, reason: 'content_changed' }])
    expect(await freeze()).toMatchObject({ version: 1, degraded: false, syncedManuscriptSlot: { status: 'ready', reason: '' } })
    expect(await stale()).toEqual(before)
    const doc = await read()
    expect(doc).toMatchObject({ preSubmissionAudit, auditOutdated: true, figureTableStoryboard: [{ linkedFigureObjectId: id, status: 'ready' }] })

    // A previously ready slot can receive a different figure version after a new audit.
    await objects.writeStructuredDoc(manuscript.id, 'manuscript', { ...doc, auditOutdated: false }, (await objects.inspect(manuscript.id)).draftRevision)
    await objects.writeDraft(id, 'plot.svg', '<svg><circle r="3"/></svg>', (await objects.inspect(id)).draftRevision)
    expect(await freeze()).toMatchObject({ version: 2, syncedManuscriptSlot: { status: 'ready' } })
    expect(await read()).toMatchObject({ preSubmissionAudit, auditOutdated: true })
    expect(await stale()).toEqual(before)
  }), 30000)

it.each([
  ['placeholder', 'drafting', 'placeholder_skeleton'],
  ['missing', 'drafting', '最终图件'],
  ['stale', 'stale_after_rerun', '重跑'],
] as const)('freezes and links a %s figure without promoting it', (mode, status, reason) =>
  withStudio(async ctx => {
    const { id, read, freeze } = await linkedFigure(ctx, mode)
    expect(await freeze()).toMatchObject({ version: 1, syncWarning: '', syncedManuscriptSlot: { status, reason: expect.stringContaining(reason) } })
    expect(await read()).toMatchObject({ figureTableStoryboard: [{ linkedFigureObjectId: id, status }] })
  }), 30000)

it('keeps the readable snapshot and reports partial degradation on a manuscript revision conflict', () =>
  withStudio(async ctx => {
    const { id, manuscript, freeze, read } = await linkedFigure(ctx)
    const objects = ctx.werdenWorkspace.objects
    const write = objects.writeStructuredDoc.bind(objects)
    const spy = vi.spyOn(objects, 'writeStructuredDoc').mockImplementationOnce(async (...args) => {
      await objects.writeDraft(manuscript.id, 'main.md', 'concurrent edit', args[3])
      return write(...args)
    })
    try {
      const receipt = await freeze()
      expect(receipt).toMatchObject({ version: 1, degraded: true, reason: expect.stringContaining('写回失败') })
      expect(receipt.syncWarning).toBe(receipt.reason)
      expect(receipt.syncedManuscriptSlot).toBeUndefined()
      expect(await objects.read(id, 'plot.svg', receipt.version)).toContain('<circle')
      expect((await read()).figureTableStoryboard).toEqual([slot])
      expect(await objects.read(manuscript.id, 'main.md')).toBe('concurrent edit')
    } finally {
      spy.mockRestore()
    }
  }), 30000)

it('demotes a ready slot when the bound dataset changes, even with a final file and no explicit preview', () =>
  withStudio(async ctx => {
    const { id, dataset, read, freeze } = await linkedFigure(ctx)
    const objects = ctx.werdenWorkspace.objects
    const figure = JSON.parse(await objects.read(id, 'figure.json'))
    delete figure.previewAssetPath
    await objects.writeStructuredDoc(id, 'figure', figure, (await objects.inspect(id)).draftRevision)
    expect(await freeze()).toMatchObject({ syncedManuscriptSlot: { status: 'ready' } })
    await objects.writeAsset(dataset.id, 'scores.csv', Buffer.from(seedDrift.replace('0.12', '0.21')), (await objects.inspect(dataset.id)).draftRevision)
    expect(await freeze()).toMatchObject({ version: 2, syncedManuscriptSlot: { status: 'stale_after_rerun', reason: expect.stringContaining('上游') } })
    expect(await read()).toMatchObject({ figureTableStoryboard: [{ linkedFigureObjectId: id, status: 'stale_after_rerun' }] })
  }), 30000)
