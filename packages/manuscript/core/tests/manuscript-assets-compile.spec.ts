import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import {
  chmodSync,
  linkSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { crc32, deflateRawSync } from 'node:zlib'
import { basename, join } from 'node:path'
import { Context, FiberState } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import {
  validateObjectDocument,
  type FigureDocument,
  type ManuscriptDocument,
  type ObjectProvenance,
  type TableDocument,
} from '@werden-science/dsh-contracts'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as manuscriptPlugin from '../src/index.ts'
import { readTemplateZip } from '../src/template-files.ts'
import {
  checkEvidence,
  compileManuscriptPdf,
  formatTableBooktabsTex,
  LATEX_ENV_UNCONFIGURED_REASON,
  probeLatexToolchain,
  resolveSectionPath,
  resolveStoryboardLinks,
  syncManagedAssets,
} from '../src/index.ts'

type ExecFileCallback = (error: Error | null, stdout: string, stderr: string) => void

interface StubProcessControl {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly finish: (error: Error | null, stdout?: string, stderr?: string) => void
  onKill?: (signal?: NodeJS.Signals | number) => void
}

const hoisted = vi.hoisted(() => ({
  handler: null as ((ctrl: StubProcessControl) => void) | null,
}))

vi.mock('node:child_process', async () => {
  const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process')
  return {
    ...actual,
    execFile(
      command: string,
      argsOrOptions?: readonly string[] | Record<string, unknown> | ExecFileCallback,
      optionsOrCb?: Record<string, unknown> | ExecFileCallback,
      maybeCb?: ExecFileCallback,
    ) {
      if (!hoisted.handler) {
        return (actual.execFile as (...params: unknown[]) => unknown)(command, argsOrOptions, optionsOrCb, maybeCb)
      }
      const args = Array.isArray(argsOrOptions) ? argsOrOptions : []
      const opts = (Array.isArray(argsOrOptions) ? optionsOrCb : argsOrOptions) as { cwd?: string } | ExecFileCallback | undefined
      const cb = (typeof maybeCb === 'function'
        ? maybeCb
        : typeof optionsOrCb === 'function'
          ? optionsOrCb
          : typeof argsOrOptions === 'function'
            ? argsOrOptions
            : () => {}) as ExecFileCallback
      const cwd = typeof opts === 'object' && opts && typeof opts.cwd === 'string' ? opts.cwd : process.cwd()

      const proc = new EventEmitter() as EventEmitter & {
        killed: boolean
        kill: (signal?: NodeJS.Signals | number) => boolean
      }
      proc.killed = false
      let settled = false
      const ctrl: StubProcessControl = {
        command,
        args,
        cwd,
        finish(error, stdout = '', stderr = '') {
          if (settled) return
          settled = true
          queueMicrotask(() => cb(error, stdout, stderr))
        },
      }
      proc.kill = (signal?: NodeJS.Signals | number) => {
        proc.killed = true
        ctrl.onKill?.(signal)
        return true
      }
      queueMicrotask(() => hoisted.handler?.(ctrl))
      return proc as unknown as ReturnType<typeof actual.execFile>
    },
  }
})

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('fake-png-payload-0123456789'),
])
const SVG_BYTES = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>', 'utf8')
const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'latin1')

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const allowTableValuesGuard = Object.assign(() => {}, { allowTableValues: true as const })

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function createStubExecutable(dir: string, filename: string): string {
  const full = join(dir, filename)
  writeFileSync(full, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  if (process.platform !== 'win32') {
    chmodSync(full, 0o755)
  }
  return full
}

function makeManuscriptDoc(overrides: Partial<ManuscriptDocument> = {}): ManuscriptDocument {
  return {
    schemaVersion: 1,
    stage: 'drafting',
    venueSelection: {
      docType: 'tech_paper',
      outputLanguage: 'en',
      sourceFormat: 'latex',
      candidates: [],
      backupVenueNames: [],
    },
    story: {
      paperLevel: { tensionAndInsight: 'Tension', twoSentenceForOutsider: 'Insight' },
      skeleton: {
        background: 'Background',
        limitations: ['Limit'],
        keyIdeaOrGoal: 'Goal',
        challenges: [],
        methodModules: [],
        contributions: [],
        consistencyChecks: {
          limitationsToKeyIdea: 'pass',
          keyIdeaToChallenges: 'pass',
          challengesToModules: 'pass',
          modulesToContributions: 'pass',
          introFirstSentenceCausalChain: 'pass',
        },
      },
      antiPatternFlags: [],
    },
    figureTableStoryboard: [],
    libraryExemplars: [],
    evidenceMap: [],
    reverseOutline: [],
    meaningRiskDiffs: [],
    rebuttalRounds: [],
    ...overrides,
  }
}

function makeFigureDoc(overrides: Partial<FigureDocument> = {}): FigureDocument {
  return {
    schemaVersion: 1,
    renderMode: 'quantitative_py',
    dataBindingMode: 'live_bound',
    declaredSizeMm: { width: 85, height: 60 },
    brief: {
      singleClaim: 'Sparse kernels improve throughput.',
      rhetoricalRole: 'results',
      lane: 'fast_direct',
      linkedClaimIds: [],
      referenceMaterialIds: [],
    },
    dataBindings: [
      {
        bindingId: 'bind-1',
        sourceKind: 'dataset',
        sourceObjectId: 'dataset-1',
        boundInputHash: 'c'.repeat(64),
      },
    ],
    styling: {
      journalPresetId: 'ieee-two-col',
      paletteId: 'okabe-ito',
      templateIds: [],
      dualEncodingVerified: true,
    },
    qualityAudit: {},
    captionDraft: {
      firstSentenceFinding: 'Sparse kernels improve throughput.',
      detailsAndStats: 'n = 5 seeds.',
    },
    ...overrides,
  }
}

function makeTableDoc(overrides: Partial<TableDocument> = {}): TableDocument {
  return {
    schemaVersion: 1,
    kind: 'summary_table',
    sourceMode: 'script_generated',
    slotLabel: 'Tab. 1',
    headlineFinding: 'SparseOurs achieves 94.57% accuracy (+13.33%).',
    captionDraft: {
      title: 'Main Benchmark Results & Gain (%)',
      footnotes: 'Best values in bold; p < 0.01.',
    },
    presentation: {
      decimals: 2,
      highlightBest: true,
      baselineRowId: 'r-dense',
      bestRowId: 'r-ours',
    },
    provenance: {
      sourceKind: 'experiment',
      sourceRunIds: ['run-1'],
      scriptSha256: 'a'.repeat(64),
      l1InputHash: 'b'.repeat(64),
    },
    columns: [
      { key: 'method', label: 'Method', role: 'group' },
      { key: 'acc', label: 'Acc', unit: '%', role: 'metric' },
      { key: 'delta', label: 'Gain', unit: '%', role: 'delta' },
      { key: 'pval', label: 'p-val', role: 'p_value' },
    ],
    rows: [
      { id: 'r-dense', label: 'Dense_Base', values: { method: 'Dense_Base', acc: '81.234', delta: '0.0', pval: '—' } },
      { id: 'r-ours', label: 'Sparse_Ours', values: { method: 'Sparse_Ours', acc: '94.567', delta: '13.333', pval: '0.002' } },
    ],
    ...overrides,
  }
}

function parseOutDirFromArgs(args: readonly string[]): string {
  const outIdx = args.indexOf('--outdir')
  if (outIdx >= 0 && args[outIdx + 1]) return args[outIdx + 1]!
  const eqArg = args.find(arg => arg.startsWith('-output-directory='))
  if (eqArg) return eqArg.slice('-output-directory='.length)
  throw new Error(`Unable to locate output directory in engine args: ${args.join(' ')}`)
}

async function withWorkspaceContext(
  run: (ctx: Context, ws: workspace.WerdenWorkspaceService) => Promise<void>,
): Promise<void> {
  const root = makeTempDir('werden-ms-ac-')
  const ctx = new Context()
  try {
    ctx.provide('workspaceRegistry', { create: async () => ({ id: 'science-root' }) } as never)
    ctx.provide('sessionController', { create: async (r: unknown) => r } as never)
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't1', slug: 't1', title: 'Primary Topic', phase: 'writing', updatedAt: 1 })
    ws.upsertTopic({ id: 't2', slug: 't2', title: 'Secondary Topic', phase: 'writing', updatedAt: 2 })
    await run(ctx, ws)
  } finally {
    await ctx.fiber.dispose()
  }
}

function makeToolExec(sessionId: string, name: string, signal = new AbortController().signal): ToolRunContext {
  const callId = `call-${name}`
  return {
    name,
    signal,
    callId,
    rootCallId: callId,
    agent: {
      id: sessionId,
      session: {
        snapshotEvents: () => [
          { seq: 1, type: 'turn/start', data: { turn: 1 } },
          { seq: 2, type: 'tool/call', data: { turn: 1, name, callId } },
        ],
      },
    },
  } as unknown as ToolRunContext
}

afterEach(() => {
  hoisted.handler = null
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('manuscript managed assets & LaTeX compile', () => {
  if (process.env.WERDEN_CVPR_SMOKE === 'download' || process.env.WERDEN_CVPR_SMOKE === 'texlive') {
    it.each(['cvpr-2025', 'cvpr-2026'])('checks the live official %s archive', templateId => withWorkspaceContext(async (_ctx, ws) => {
      const { id } = await ws.createObject('manuscript', 't1')
      const signal = AbortSignal.timeout(150_000)
      const result = await manuscriptPlugin.importManuscriptTemplate(ws, { objectId: id, templateId }, signal)
      expect(result.templateMeta.templateId).toBe(templateId)
      const main = await ws.objects.read(id, 'main.tex')
      expect(main).not.toContain('Author Guidelines')
      expect(main).toContain('\\input{sec/5_conclusion}')
      expect(main).toContain(`\\def\\confYear{${templateId.slice(-4)}}`)
      expect(manuscriptPlugin.applyBlindMacro(main, 'blind')).toMatch(/^\\usepackage\[review\]\{cvpr\}/m)
      expect(manuscriptPlugin.applyBlindMacro(main, 'camera_ready')).toMatch(/^\\usepackage\{cvpr\}/m)
      if (process.env.WERDEN_CVPR_SMOKE !== 'texlive') return
      ws.preferences.putPreferences({ latexToolchain: 'pdflatex', latexCommand: '' })
      const saved = await ws.objects.writeBatch(id, [
        { folder: 'draft', name: 'sec/1_intro.tex', content: '\\section{Introduction}\nSynthetic integration fixture~\\cite{fixture}.\n' },
        { folder: 'draft', name: 'main.bib', content: '@misc{fixture, author={Test, Example}, title={Synthetic integration fixture}, year={2025}}\n' },
      ], result.draftRevision)
      let revision = saved.draftRevision
      for (const mode of ['blind', 'camera_ready'] as const) {
        const compiled = await compileManuscriptPdf(ws, id, revision, { mode }, signal)
        expect(compiled, compiled.diagnostics.join('\n')).toMatchObject({ ok: true, warnings: { bibtexRan: true, undefinedCitations: [], undefinedReferences: [] } })
        revision = compiled.draftRevision
      }
      expect(await ws.objects.read(id, 'main.tex')).toBe(main)
    }), 160_000)
  }

  it.each([2025, 2026])('adapts only the live package in the CVPR %i preamble in either direction', year => {
    for (const option of ['', '[pagenumbers]', '[rebuttal]', '[review]']) {
      const source = [
        `%% CVPR ${year} Paper Template`, '\\documentclass[10pt,twocolumn,letterpaper]{article}',
        '% \\usepackage{cvpr}', `\\usepackage${option}{cvpr} % keep \\usepackage[review]{cvpr}`,
        '  % \\usepackage[pagenumbers]{cvpr}', '\\input{preamble}', `\\def\\confYear{${year}}`,
      ].join('\n')
      for (const mode of ['blind', 'camera_ready'] as const) {
        const adapted = manuscriptPlugin.applyBlindMacro(source, mode)
        const wanted = mode === 'blind' ? '[review]' : option === '[pagenumbers]' ? option : ''
        expect(adapted).toBe(source.replace(/^\\usepackage.*?\{cvpr\}/m, `\\usepackage${wanted}{cvpr}`))
        expect(manuscriptPlugin.applyBlindMacro(adapted, mode)).toBe(adapted)
      }
    }
    expect(manuscriptPlugin.applyBlindMacro('% \\blindtrue\n\\newif\\ifblind\\blindtrue', 'camera_ready')).toBe('% \\blindtrue\n\\newif\\ifblind\\blindfalse')
  })

  it('imports a clean CVPR project in one revision, preserving official bytes and authored prose', () => withWorkspaceContext(async (ctx, ws) => {
    const root = makeTempDir('werden-kit-')
    const { id } = await ws.createObject('manuscript', 't1')
    const signal = new AbortController().signal
    const original = '\\documentclass{article}\n\\usepackage[pagenumbers]{cvpr}\n\\input{preamble}\n\\title{Guidelines}\n\\begin{document}Lorem Ipsum\\end{document}'
    const kit = { 'main.tex': original, 'cvpr.sty': '%% style\r\n', 'ieeenat_fullname.bst': '% bib\n', 'preamble.tex': '% preamble\r\n' }
    for (const [name, text] of Object.entries(kit)) writeFileSync(join(root, name), text)
    await ws.objects.writeDraft(id, 'sec/1_intro.tex', 'Author text.', 0)
    await ws.objects.writeDraft(id, 'main.bib', '% verified records', 1)
    const input = { objectId: id, templateId: 'cvpr-2026', localPath: root }
    const result = await manuscriptPlugin.importManuscriptTemplate(ws, input, signal)
    expect(result.draftRevision).toBe(3)
    const main = await ws.objects.read(id, 'main.tex')
    expect(main).not.toMatch(/Lorem|Guidelines/)
    expect(main).toContain('\\usepackage[review]{cvpr}')
    expect(main).toContain('\\bibliographystyle{ieeenat_fullname}')
    expect(main.match(/\\input\{sec\//g)).toHaveLength(6)
    for (const [name, text] of Object.entries(kit)) if (name !== 'main.tex') expect(await ws.objects.read(id, name)).toBe(text)
    expect(await ws.objects.read(id, 'sec/1_intro.tex')).toBe('Author text.')
    expect(await ws.objects.read(id, 'main.bib')).toBe('% verified records')
    const doc = JSON.parse(await ws.objects.read(id, 'manuscript.json'))
    expect(resolveSectionPath(doc, 'intro')).toBe('sec/1_intro.tex')
    expect(doc.venueSelection).toMatchObject({ latexTemplateId: 'cvpr-2026', primaryVenue: 'CVPR 2026' })
    await manuscriptPlugin.importManuscriptTemplate(ws, { ...input, overwriteExistingSections: true }, signal)
    expect(await ws.objects.read(id, 'sec/1_intro.tex')).toBe('\\section{Introduction}\n')
    writeFileSync(join(root, 'preamble.tex'), '')
    await expect(manuscriptPlugin.importManuscriptTemplate(ws, input, signal)).rejects.toMatchObject({ code: 'INVALID_TEMPLATE' })
    expect((await ws.objects.inspect(id)).draftRevision).toBe(4)
    const tools = manuscriptPlugin.createManuscriptTools(ctx)
    const list = await tools.listTemplatesTool.execute({}, makeToolExec('writer', 'werden_manuscript_list_templates')) as { templates: { templateId: string }[] }
    expect(list.templates.map(row => row.templateId)).toEqual(['cvpr-2025', 'cvpr-2026', 'medical-imrad', 'local-custom'])
  }), 20_000)

  it('backs up a replaced local entry and preserves an authored preamble unless explicitly overwritten', () => withWorkspaceContext(async (_ctx, ws) => {
    const { id } = await ws.createObject('manuscript', 't1')
    const localPath = makeTempDir('werden-local-')
    const input = { objectId: id, templateId: 'local-custom', localPath }
    const signal = new AbortController().signal
    await ws.objects.writeDraft(id, 'main.tex', 'Original', 0)
    await ws.objects.writeDraft(id, 'preamble.tex', '% authored', 1)
    writeFileSync(join(localPath, 'main.tex'), '\\documentclass{article}\n\\input{preamble}\n\\author{Real Name}\n% \\blindtrue\n% \\usepackage[review]{cvpr}')
    writeFileSync(join(localPath, 'preamble.tex'), '% template')
    const saved = await manuscriptPlugin.importManuscriptTemplate(ws, input, signal)
    expect(saved.preserved).toContain('preamble.tex')
    expect(await ws.objects.read(id, 'preamble.tex')).toBe('% authored')
    expect(await ws.objects.read(id, 'previous-main-2.tex')).toBe('Original')
    expect(await ws.objects.read(id, 'main.tex')).toContain('Real Name')
    const command = createStubExecutable(makeTempDir('werden-pdf-'), process.platform === 'win32' ? 'pdflatex.exe' : 'pdflatex')
    ws.preferences.putPreferences({ latexToolchain: 'pdflatex', latexCommand: command })
    await expect(compileManuscriptPdf(ws, id, saved.draftRevision, { mode: 'blind' }))
      .rejects.toMatchObject({ code: 'BLIND_MODE_UNSUPPORTED', message: expect.stringContaining('camera_ready') })
    expect((await ws.objects.inspect(id)).assets).not.toContain('main_blind.pdf')
    await manuscriptPlugin.importManuscriptTemplate(ws, { ...input, overwriteExistingSections: true }, signal)
    expect(await ws.objects.read(id, 'preamble.tex')).toBe('% template')
  }), 20_000)

  it('reads zipped subdirectories, checks the pinned URL and rejects traversal without a partial write', () => withWorkspaceContext(async (_ctx, ws) => {
    const archive = (name: string) => {
      const bytes = Buffer.from('\\documentclass{article}\n\\begin{document}Custom\\end{document}')
      const compressed = deflateRawSync(bytes)
      const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22)
      local.writeUInt32LE(0x04034b50); local.writeUInt16LE(8, 8); local.writeUInt32LE(crc32(bytes), 14)
      local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(bytes.length, 22); local.writeUInt16LE(name.length, 26)
      central.writeUInt32LE(0x02014b50); local.copy(central, 6, 4, 28)
      end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10)
      end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(30 + name.length + compressed.length, 16)
      return Buffer.concat([local, Buffer.from(name), compressed, central, Buffer.from(name), end])
    }
    const { id } = await ws.createObject('manuscript', 't1')
    const signal = new AbortController().signal
    const localPath = join(makeTempDir('werden-zip-'), 'kit.zip')
    const input = { objectId: id, templateId: 'local-custom', localPath }
    for (const name of ['../main.tex', '/main.tex', 'C:/main.tex', 'dir\\main.tex', 'dir/../../main.tex']) {
      expect(() => readTemplateZip(archive(name))).toThrowError(expect.objectContaining({ code: 'INVALID_TEMPLATE_ARCHIVE' }))
    }
    writeFileSync(localPath, archive('kit/main.tex'))
    await manuscriptPlugin.importManuscriptTemplate(ws, input, signal)
    expect(await ws.objects.read(id, 'main.tex')).toContain('Custom')
    const fetch = vi.fn(async () => new Response(archive('kit/../main.tex')))
    await expect(manuscriptPlugin.importManuscriptTemplate(ws, { objectId: id, templateId: 'cvpr-2025' }, signal, { fetch }))
      .rejects.toMatchObject({ code: 'INVALID_TEMPLATE_ARCHIVE' })
    expect(fetch).toHaveBeenCalledWith('https://github.com/cvpr-org/author-kit/archive/refs/tags/CVPR2025-v3.1%28latex%29.zip', expect.anything())
    expect((await ws.objects.inspect(id)).draftRevision).toBe(1)
  }))

  it('runs sibling BibTeX between TeX passes and reports only final unresolved labels and page count', () => withWorkspaceContext(async (_ctx, ws) => {
    const bin = makeTempDir('werden-tex-'), ext = process.platform === 'win32' ? '.exe' : ''
    const engine = createStubExecutable(bin, `pdflatex${ext}`), bibtex = createStubExecutable(bin, `bibtex${ext}`)
    ws.preferences.putPreferences({ latexToolchain: 'pdflatex', latexCommand: engine })
    const { id } = await ws.createObject('manuscript', 't1')
    const doc = makeManuscriptDoc()
    await ws.objects.writeStructuredDoc(id, 'manuscript', { ...doc, venueSelection: { ...doc.venueSelection, latexTemplateId: 'cvpr-2025' } }, 0)
    await ws.objects.writeDraft(id, 'main.tex', '\\usepackage{cvpr}\n\\bibliography{main}', 1)
    const calls: string[] = []
    hoisted.handler = ctrl => {
      calls.push(ctrl.command)
      if (ctrl.command === bibtex) {
        expect(ctrl.args).toEqual(['main'])
        expect(readFileSync(join(ctrl.cwd, 'main.aux'), 'utf8')).toContain('\\bibdata{main}')
        writeFileSync(join(ctrl.cwd, 'main.blg'), `Warning--I didn't find a database entry for "missing"`)
      } else {
        const out = parseOutDirFromArgs(ctrl.args)
        expect(ctrl.args).toContain('-no-shell-escape')
        writeFileSync(join(out, 'main.aux'), '\\bibdata{main}')
        writeFileSync(join(out, 'main.pdf'), PDF_BYTES)
        writeFileSync(join(out, 'main.log'), calls.length === 4
          ? "Package natbib Warning: Citation `missing' on page 1 undefined on input line 4.\nLaTeX Warning: Reference `fig:a' on page 1 undefined.\nOutput written on main.pdf (9 pages, 123 bytes)."
          : "LaTeX Warning: Citation `temporary' undefined.")
      }
      ctrl.finish(null)
    }
    const result = await compileManuscriptPdf(ws, id, 2, { mode: 'blind' })
    expect(calls).toEqual([engine, bibtex, engine, engine])
    expect(result).toMatchObject({ ok: true, warnings: { undefinedCitations: ['missing'], undefinedReferences: ['fig:a'], bibtexRan: true, pageCount: 9, exceedsPageLimit: true } })
    expect(result.diagnostics.join(' ')).toContain('fig:a')
  }))

  it.each([undefined, 'draft/fig.svg', 'assets/compare_fig.png'])('selects only final exports for preview %s', previewAssetPath => withWorkspaceContext(async (_ctx, ws) => {
    const figure = await ws.createObject('figure', 't1')
    await ws.objects.writeStructuredDoc(figure.id, 'figure', makeFigureDoc(previewAssetPath ? { previewAssetPath } : {}), 0)
    await ws.objects.writeDraft(figure.id, 'fig.svg', SVG_BYTES, 1)
    await ws.objects.writeAsset(figure.id, 'compare_fig.png', PNG_BYTES, 2)
    await ws.objects.writeAsset(figure.id, 'rendered_fig.png', PNG_BYTES, 3)
    await ws.objects.writeAsset(figure.id, 'unrelated.png', PNG_BYTES, 4)
    const { id } = await ws.createObject('manuscript', 't1')
    await ws.objects.writeStructuredDoc(id, 'manuscript', makeManuscriptDoc(), 0)
    ws.upsertObjectEdge({ id: 'final', fromObjectId: figure.id, toObjectId: id, relation: 'evidences' })
    const svg = await syncManagedAssets(ws, id, 1)
    expect(svg.manifest[0]).toMatchObject({ sourceSha256: sha256(SVG_BYTES), warning: expect.stringContaining('SVG') })
    await ws.objects.writeDraft(figure.id, 'fig.pdf', PDF_BYTES, 5)
    const pdf = await syncManagedAssets(ws, id, svg.draftRevision)
    expect(pdf.manifest[0]).toMatchObject({ sourceSha256: sha256(PDF_BYTES), sourceSvgPath: 'draft/fig.svg' })
    expect(pdf.manifest[0]?.warning).toBeUndefined()
  }))

  it('keeps high-resolution PNG over SVG and stages the managed bytes with the same logical path', () => withWorkspaceContext(async (_ctx, ws) => {
    const figure = await ws.createObject('figure', 't1')
    const png = Buffer.concat([PNG_BYTES, Buffer.alloc(2 * 1024 * 1024)])
    await ws.objects.writeStructuredDoc(figure.id, 'figure', makeFigureDoc(), 0)
    await ws.objects.writeDraft(figure.id, 'output.svg', SVG_BYTES, 1)
    await ws.objects.writeAsset(figure.id, 'output.png', png, 2)
    const { id } = await ws.createObject('manuscript', 't1')
    await ws.objects.writeStructuredDoc(id, 'manuscript', makeManuscriptDoc({ figureTableStoryboard: [{ slotId: 'plot', kind: 'figure',
      targetSection: 'intro', rhetoricalMessage: 'A & B', boundClaimIds: [], linkedFigureObjectId: figure.id, status: 'ready' }] }), 0)
    await ws.objects.writeDraft(id, 'main.tex', '\\newif\\ifblind\n\\input{sec/1_intro}', 1)
    const result = await syncManagedAssets(ws, id, 2)
    const attachment = `assets/figures/plot.${sha256(png).slice(0, 32)}.png`
    expect(result.manifest[0]).toMatchObject({ targetRelPath: attachment, stagedAttachmentPath: attachment,
      sourceSha256: sha256(png), sourceSvgPath: 'draft/output.svg' })
    const frozen = await ws.objects.saveVersion(id, result.draftRevision)
    const newer = Buffer.concat([png, Buffer.from('changed')])
    await ws.objects.writeAsset(figure.id, 'output.png', newer, 3)
    const updated = await syncManagedAssets(ws, id, frozen.draftRevision)
    expect(updated.manifest[0]?.targetRelPath).not.toBe(attachment)
    expect((await ws.objects.readAssetBytes(id, attachment.slice(7))).equals(png)).toBe(true)
    const restored = await ws.objects.rollback(id, frozen.currentVersion, updated.draftRevision)
    const rendered = manuscriptPlugin.renderManuscriptProject(JSON.parse(await ws.objects.read(id, 'manuscript.json')))
    expect(rendered.snippets[0]?.tex).toContain('{figures/plot.png}')
    expect(rendered.snippets[0]?.tex).toContain('\\caption{A \\& B}')
    const command = createStubExecutable(makeTempDir('werden-pdf-'), process.platform === 'win32' ? 'pdflatex.exe' : 'pdflatex')
    ws.preferences.putPreferences({ latexToolchain: 'pdflatex', latexCommand: command })
    hoisted.handler = ctrl => {
      expect(readFileSync(join(ctrl.cwd, 'figures/plot.png')).equals(png)).toBe(true)
      writeFileSync(join(parseOutDirFromArgs(ctrl.args), 'main.pdf'), PDF_BYTES)
      ctrl.finish(null)
    }
    const compiled = await compileManuscriptPdf(ws, id, restored.draftRevision, { mode: 'blind' })
    expect(compiled.ok).toBe(true)
    const tampered = await ws.objects.writeAsset(id, attachment.slice(7), newer, compiled.draftRevision)
    await expect(compileManuscriptPdf(ws, id, tampered.draftRevision, { mode: 'camera_ready' }))
      .rejects.toMatchObject({ code: 'MANUSCRIPT_ASSET_INTEGRITY', message: expect.stringContaining('SHA-256') })
  }))

  describe('formatTableBooktabsTex', () => {
    it('renders escaped booktabs LaTeX with units, decimal rounding, best-row bolding, and fallback Item column', () => {
      const table = makeTableDoc({
        captionDraft: { title: 'Gain & Speedup_100% #1', footnotes: 'Cost $5 ~ ^1 \\backslash.' },
      })
      const tex = formatTableBooktabsTex(table, { label: 'tab_1', sourceObjectId: 'obj-123' })

      expect(tex).toContain('% Managed by Werden-Science from table/obj-123')
      expect(tex).toContain('\\caption{Gain \\& Speedup\\_100\\% \\#1}')
      expect(tex).toContain('\\label{tab:tab\\_1}')
      expect(tex).toContain('\\begin{tabular}{lrrr}')
      expect(tex).toContain('\\toprule')
      expect(tex).toContain('Method & Acc (\\%) & Gain (\\%) & p-val \\\\')
      expect(tex).toContain('\\midrule')
      expect(tex).toContain('Dense\\_Base & 81.23 & 0.00 & — \\\\')
      expect(tex).toContain('\\textbf{Sparse\\_Ours} & \\textbf{94.57} & \\textbf{13.33} & 0.002 \\\\')
      expect(tex).toContain('\\bottomrule')
      expect(tex).toContain('\\footnotesize Cost \\$5 \\textasciitilde{} \\textasciicircum{}1 \\textbackslash{}backslash.')

      // When first column is not role='group', prepends Item row-label column
      const metricFirst = makeTableDoc({
        columns: [
          { key: 'acc', label: 'Acc', unit: '%', role: 'metric' },
          { key: 'delta', label: 'Gain', unit: '%', role: 'delta' },
        ],
        rows: [
          { id: 'r-ours', label: 'Ours_A', values: { acc: '95.1', delta: 'N/A' } },
        ],
      })
      const metricFirstTex = formatTableBooktabsTex(metricFirst)
      expect(metricFirstTex).toContain('\\begin{tabular}{lrr}')
      expect(metricFirstTex).toContain('Item & Acc (\\%) & Gain (\\%) \\\\')
      expect(metricFirstTex).toContain('\\textbf{Ours\\_A} & \\textbf{95.10} & \\textbf{N/A} \\\\')
    })
  })

  describe('syncManagedAssets & werden_manuscript_sync_assets', () => {
    it('syncs storyboard, incoming edge, and evidenceMap figure/table assets atomically and writes manifest', () =>
      withWorkspaceContext(async (ctx, ws) => {
        const fiber = ctx.plugin(manuscriptPlugin)
        await fiber.await()

        // 1. Figure via storyboard (has both concept_ svg and assets/figure.png -> prefers assets/figure.png)
        const fig1 = await ws.createObject('figure', 't1', { title: 'Accuracy Plot' })
        await ws.objects.writeStructuredDoc(fig1.id, 'figure', makeFigureDoc({ slotLabel: 'Fig. 1' }), 0)
        await ws.objects.writeDraft(fig1.id, 'concept_sketch.svg', SVG_BYTES, 1)
        await ws.objects.writeAsset(fig1.id, 'figure.png', PNG_BYTES, 2)

        // 2. Figure via incoming edge (same slotLabel -> collision disambiguated; PDF asset)
        const fig2 = await ws.createObject('figure', 't1', { title: 'Collision Plot' })
        await ws.objects.writeStructuredDoc(fig2.id, 'figure', makeFigureDoc({ slotLabel: 'Fig. 1', upstreamStale: true }), 0)
        await ws.objects.writeDraft(fig2.id, 'plot.pdf', PDF_BYTES, 1)

        // 3. Table via storyboard (script_generated, stale row)
        const tab1 = await ws.createObject('table', 't1', { title: 'Main Table' })
        const tab1Doc = makeTableDoc({
          slotLabel: 'Tab. 1',
          rows: [
            { id: 'r-dense', label: 'Dense', values: { method: 'Dense', acc: '80.1', delta: '0' } },
            { id: 'r-ours', label: 'Ours', values: { method: 'Ours', acc: '92.4', delta: '12.3' }, stale: true },
          ],
        })
        await ws.objects.writeStructuredDoc(tab1.id, 'table', tab1Doc, 0, undefined, allowTableValuesGuard)

        // 4. Table via evidenceMap witness (clean, Windows device name slotLabel -> safely prefixed to tab_con)
        const tab2 = await ws.createObject('table', 't1', { title: 'Ablation Table' })
        const tab2Doc = makeTableDoc({ slotLabel: 'con' })
        await ws.objects.writeStructuredDoc(tab2.id, 'table', tab2Doc, 0, undefined, allowTableValuesGuard)

        // 5. Broken figure & missing-doc table -> skipped cleanly
        const brokenFig = await ws.createObject('figure', 't1', { title: 'Broken Fig' })
        await ws.objects.writeStructuredDoc(brokenFig.id, 'figure', makeFigureDoc({ slotLabel: 'Broken' }), 0)
        await ws.objects.writeDraft(brokenFig.id, 'bad.png', Buffer.from('NOT_A_PNG'), 1)

        const emptyTab = await ws.createObject('table', 't1', { title: 'Empty Tab' })

        // 6. Manuscript
        const ms = await ws.createObject('manuscript', 't1', { title: 'Main Paper' })
        const msDoc = makeManuscriptDoc({
          figureTableStoryboard: [
            {
              slotId: 'fig-main',
              kind: 'figure',
              targetSection: 'results',
              rhetoricalMessage: 'Shows throughput.',
              boundClaimIds: [],
              linkedFigureObjectId: fig1.id,
              linkedTableObjectId: tab1.id,
              status: 'ready',
            },
            {
              slotId: 'fig-broken',
              kind: 'figure',
              targetSection: 'results',
              rhetoricalMessage: 'Broken figure.',
              boundClaimIds: [],
              linkedFigureObjectId: brokenFig.id,
              linkedTableObjectId: emptyTab.id,
              status: 'drafting',
            },
          ],
          evidenceMap: [
            {
              entryId: 'ev-1',
              section: 'ablation',
              claimSentence: 'Ablation holds.',
              witnesses: [{ kind: 'figure', refId: tab2.id }],
              status: 'supported',
            },
          ],
        })
        await ws.objects.writeStructuredDoc(ms.id, 'manuscript', msDoc, 0)
        ws.upsertObjectEdge({
          id: 'edge-fig2-ms',
          fromObjectId: fig2.id,
          toObjectId: ms.id,
          relation: 'evidences',
        })

        const msSpec = ws.agents.get('werden-manuscript')!
        ws.bindSession({
          sessionId: 'sess-ms',
          topicId: 't1',
          presetId: msSpec.id,
          agentRevision: msSpec.revision,
          state: 'active',
          title: 'Author',
        })

        const tools = manuscriptPlugin.createManuscriptTools(ctx)
        const syncOutput = await tools.syncAssetsTool.execute(
          { objectId: ms.id, expectedDraftRevision: 1 },
          makeToolExec('sess-ms', tools.syncAssetsTool.name),
        ) as { objectId: string; draftRevision: number; result: unknown }

        expect(syncOutput.objectId).toBe(ms.id)
        expect(syncOutput.draftRevision).toBe(2)
        const result = syncOutput.result as {
          syncedCount: number
          writtenPaths: string[]
          skipped: Array<{ objectId: string; kind: string; reason: string }>
          manifest: Array<{ kind: string; objectId: string; targetRelPath: string; sourceSha256?: string; stale?: boolean }>
        }
        expect(result.syncedCount).toBe(4)
        expect(result.writtenPaths).toEqual([
          'draft/figures/fig-main.png',
          'draft/tables/fig-main.tex',
          'draft/figures/fig_1.pdf',
          'draft/tables/tab_con.tex',
        ])
        expect(result.skipped).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ objectId: brokenFig.id, kind: 'figure' }),
            expect.objectContaining({ objectId: emptyTab.id, kind: 'table' }),
          ]),
        )

        // Verify bytes written to manuscript draft
        expect(await ws.objects.readBytes(ms.id, 'figures/fig-main.png')).toEqual(PNG_BYTES)
        expect(await ws.objects.readBytes(ms.id, 'figures/fig_1.pdf')).toEqual(PDF_BYTES)
        const writtenTab1Tex = await ws.objects.read(ms.id, 'tables/fig-main.tex')
        expect(writtenTab1Tex).toBe(formatTableBooktabsTex(tab1Doc, { label: 'fig-main', sourceObjectId: tab1.id }))

        const savedDoc = validateObjectDocument('manuscript', JSON.parse(await ws.objects.read(ms.id, 'manuscript.json')))
        expect(savedDoc.managedAssetsManifest).toHaveLength(4)
        expect(savedDoc.managedAssetsManifest).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              kind: 'figure',
              objectId: fig1.id,
              targetRelPath: 'draft/figures/fig-main.png',
              sourceSha256: sha256(PNG_BYTES),
              stale: false,
            }),
            expect.objectContaining({
              kind: 'figure',
              objectId: fig2.id,
              targetRelPath: 'draft/figures/fig_1.pdf',
              sourceSha256: sha256(PDF_BYTES),
              stale: true,
            }),
            expect.objectContaining({
              kind: 'table',
              objectId: tab1.id,
              targetRelPath: 'draft/tables/fig-main.tex',
              sourceSha256: sha256(writtenTab1Tex),
              stale: true,
            }),
            expect.objectContaining({
              kind: 'table',
              objectId: tab2.id,
              targetRelPath: 'draft/tables/tab_con.tex',
              stale: false,
            }),
          ]),
        )

        // Non-primary placement rejection (shared into t2)
        ws.shareObject('t2', ms.id)
        await expect(
          syncManagedAssets(ws, ms.id, 2, new AbortController().signal, { topicId: 't2' }),
        ).rejects.toMatchObject({ code: 'OBJECT_READ_ONLY' })

        // Version conflict & invalid revision checks
        await expect(syncManagedAssets(ws, ms.id, 1, new AbortController().signal)).rejects.toMatchObject({
          code: 'VERSION_CONFLICT',
        })
        await expect(syncManagedAssets(ws, ms.id, -1, new AbortController().signal)).rejects.toMatchObject({
          code: 'INVALID_ARGS',
        })

        // AbortError propagation
        const aborted = new AbortController()
        aborted.abort()
        await expect(syncManagedAssets(ws, ms.id, 2, aborted.signal)).rejects.toMatchObject({ name: 'AbortError' })

        // Shared-topic session & referee denial on tool
        ws.bindSession({
          sessionId: 'sess-ms-t2',
          topicId: 't2',
          presetId: msSpec.id,
          agentRevision: msSpec.revision,
          state: 'active',
          title: 'Shared Reader',
        })
        await expect(
          tools.syncAssetsTool.execute(
            { objectId: ms.id, expectedDraftRevision: 2 },
            makeToolExec('sess-ms-t2', tools.syncAssetsTool.name),
          ),
        ).rejects.toMatchObject({ code: 'MANUSCRIPT_SCOPE_DENIED' })

        const auditSpec = ws.agents.get('werden-audit-referee')!
        ws.bindSession({
          sessionId: 'sess-ref',
          topicId: 't1',
          presetId: auditSpec.id,
          agentRevision: auditSpec.revision,
          parentSessionId: 'sess-ms',
          state: 'active',
          title: 'Referee',
        })
        await expect(
          tools.syncAssetsTool.execute(
            { objectId: ms.id, expectedDraftRevision: 2 },
            makeToolExec('sess-ref', tools.syncAssetsTool.name),
          ),
        ).rejects.toMatchObject({ code: 'MANUSCRIPT_SCOPE_DENIED' })

        // Verify provenance & presentationMeta
        const provenance: ObjectProvenance = {
          topicId: 't1',
          sessionId: 'sess-ms',
          turnSeq: 9,
          agentId: 'werden-manuscript',
          createdAt: 100,
        }
        const directRes = await syncManagedAssets(ws, ms.id, 2, new AbortController().signal, {
          topicId: 't1',
          provenance,
        })
        expect(directRes.draftRevision).toBe(3)
        expect((await ws.objects.inspect(ms.id)).provenance).toEqual(provenance)
      }))

    it('disambiguates duplicate figure slugs when multiple figures share the same slotLabel', () =>
      withWorkspaceContext(async (_ctx, ws) => {
        const figA = await ws.createObject('figure', 't1', { title: 'Same' })
        await ws.objects.writeStructuredDoc(figA.id, 'figure', makeFigureDoc({ slotLabel: 'SameLabel' }), 0)
        await ws.objects.writeDraft(figA.id, 'figure.svg', SVG_BYTES, 1)

        const figB = await ws.createObject('figure', 't1', { title: 'Same' })
        await ws.objects.writeStructuredDoc(figB.id, 'figure', makeFigureDoc({ slotLabel: 'SameLabel' }), 0)
        await ws.objects.writeDraft(figB.id, 'figure.svg', SVG_BYTES, 1)

        const ms = await ws.createObject('manuscript', 't1', { title: 'Slug Test' })
        await ws.objects.writeStructuredDoc(ms.id, 'manuscript', makeManuscriptDoc(), 0)
        ws.upsertObjectEdge({ id: 'e-a', fromObjectId: figA.id, toObjectId: ms.id, relation: 'evidences' })
        ws.upsertObjectEdge({ id: 'e-b', fromObjectId: figB.id, toObjectId: ms.id, relation: 'evidences' })

        const res = await syncManagedAssets(ws, ms.id, 1, new AbortController().signal)
        expect(res.writtenPaths).toHaveLength(2)
        expect(new Set(res.writtenPaths).size).toBe(2)
        expect(res.writtenPaths[0]).toBe('draft/figures/samelabel.svg')
        expect(res.writtenPaths[1]).toMatch(/^draft\/figures\/samelabel_[a-f0-9]{8}\.svg$/)
      }))
  })

  describe('probeLatexToolchain, compileManuscriptPdf & werden_manuscript_compile', () => {
    it('returns LATEX_ENV_UNCONFIGURED and updates compileState.status="unconfigured" when none or missing binary', () =>
      withWorkspaceContext(async (ctx, ws) => {
        const origPath = process.env.PATH
        const origPathWin = process.env.Path
        try {
          process.env.PATH = ''
          process.env.Path = ''

          expect(probeLatexToolchain({ latexToolchain: 'none' })).toEqual({
            available: false,
            configured: false,
            reason: LATEX_ENV_UNCONFIGURED_REASON,
          })
          expect(probeLatexToolchain({ latexToolchain: 'auto' })).toEqual({
            available: false,
            configured: false,
            reason: LATEX_ENV_UNCONFIGURED_REASON,
          })

          const ms = await ws.createObject('manuscript', 't1', { title: 'Unconfigured' })
          await ws.objects.writeStructuredDoc(ms.id, 'manuscript', makeManuscriptDoc(), 0)
          await ws.objects.writeDraft(ms.id, 'main.tex', '\\documentclass{article}\n\\newif\\ifblind\n\\begin{document}Hi\\end{document}\n', 1)

          ws.preferences.putPreferences({ latexToolchain: 'none', latexCommand: '' })
          const resNone = await compileManuscriptPdf(ws, ms.id, 2, { mode: 'camera_ready' })
          expect(resNone).toEqual({
            ok: false,
            degraded: true,
            code: 'LATEX_ENV_UNCONFIGURED',
            reason: LATEX_ENV_UNCONFIGURED_REASON,
            objectId: ms.id,
            draftRevision: 3,
            mode: 'camera_ready',
            compileState: {
              status: 'unconfigured',
              diagnostics: [LATEX_ENV_UNCONFIGURED_REASON],
            },
            diagnostics: [LATEX_ENV_UNCONFIGURED_REASON],
          })

          const shellAfter = await ws.objects.inspect(ms.id)
          expect(shellAfter.assets).toEqual([])
          const savedDoc = validateObjectDocument('manuscript', JSON.parse(await ws.objects.read(ms.id, 'manuscript.json')))
          expect(savedDoc.compileState?.status).toBe('unconfigured')

          // Also via tool when latexToolchain='auto' and no binary in PATH
          ws.preferences.putPreferences({ latexToolchain: 'auto', latexCommand: '' })
          const msSpec = ws.agents.get('werden-manuscript')!
          ws.bindSession({
            sessionId: 'sess-ms',
            topicId: 't1',
            presetId: msSpec.id,
            agentRevision: msSpec.revision,
            state: 'active',
            title: 'Author',
          })
          const tools = manuscriptPlugin.createManuscriptTools(ctx)
          const toolRes = await tools.compileTool.execute(
            { objectId: ms.id, expectedDraftRevision: 3, mode: 'blind' },
            makeToolExec('sess-ms', tools.compileTool.name),
          ) as { draftRevision: number; result: unknown }
          expect(toolRes.draftRevision).toBe(4)
          expect(toolRes.result).toMatchObject({
            ok: false,
            degraded: true,
            code: 'LATEX_ENV_UNCONFIGURED',
            compileState: { status: 'unconfigured' },
          })
          expect((await ws.objects.inspect(ms.id)).assets).toEqual([])
        } finally {
          if (origPath === undefined) delete process.env.PATH
          else process.env.PATH = origPath
          if (origPathWin !== undefined) process.env.Path = origPathWin
        }
      }))

    it.each([
      { latexCommand: '-shell-escape', expectedCode: 'LATEX_SHELL_ESCAPE_FORBIDDEN' },
      { latexCommand: '/usr/bin/pdflatex --shell-escape', expectedCode: 'LATEX_SHELL_ESCAPE_FORBIDDEN' },
      { latexCommand: 'xelatex -shell-escape', expectedCode: 'LATEX_SHELL_ESCAPE_FORBIDDEN' },
      { latexCommand: 'pdflatex; rm -rf /', expectedCode: 'INVALID_LATEX_COMMAND' },
      { latexCommand: 'pdflatex | cat', expectedCode: 'INVALID_LATEX_COMMAND' },
      { latexCommand: 'xelatex && echo hi', expectedCode: 'INVALID_LATEX_COMMAND' },
      { latexCommand: '-halt-on-error', expectedCode: 'INVALID_LATEX_COMMAND' },
      { latexCommand: 'relative/bin/pdflatex', expectedCode: 'INVALID_LATEX_COMMAND' },
      { latexCommand: '/tmp/../bin/pdflatex', expectedCode: 'INVALID_LATEX_COMMAND' },
      { latexCommand: `${tmpdir()}\\..\\bin\\pdflatex.exe`, expectedCode: 'INVALID_LATEX_COMMAND' },
      { latexCommand: '/bin/sh', expectedCode: 'INVALID_LATEX_COMMAND' },
      { latexCommand: 'C:\\Windows\\System32\\cmd.exe', expectedCode: 'INVALID_LATEX_COMMAND' },
      { latexCommand: '/usr/bin/pwsh', expectedCode: 'INVALID_LATEX_COMMAND' },
      { latexCommand: '/usr/bin/node', expectedCode: 'INVALID_LATEX_COMMAND' },
      { latexCommand: 'bash', expectedCode: 'INVALID_LATEX_COMMAND' },
    ])('rejects unsafe latexCommand $latexCommand with $expectedCode', async ({ latexCommand, expectedCode }) => {
      const probe = probeLatexToolchain({ latexToolchain: 'auto', latexCommand })
      expect(probe.available).toBe(false)
      expect(probe.invalidCode).toBe(expectedCode)

      await withWorkspaceContext(async (_ctx, ws) => {
        const ms = await ws.createObject('manuscript', 't1', { title: 'Adversarial' })
        await ws.objects.writeStructuredDoc(ms.id, 'manuscript', makeManuscriptDoc(), 0)
        await ws.objects.writeDraft(ms.id, 'main.tex', '\\documentclass{article}\n\\begin{document}Hi\\end{document}\n', 1)
        ws.preferences.putPreferences({ latexToolchain: 'auto', latexCommand })
        await expect(compileManuscriptPdf(ws, ms.id, 2, { mode: 'camera_ready' })).rejects.toMatchObject({
          code: expectedCode,
        })
      })
    })

    it('compiles camera_ready and blind PDFs (injecting \\blindtrue only in staged copy), writing assets & compileState', () =>
      withWorkspaceContext(async (ctx, ws) => {
        const binDir = makeTempDir('werden-tex-bin-')
        const stubExeName = process.platform === 'win32' ? 'pdflatex.exe' : 'pdflatex'
        const stubCommand = createStubExecutable(binDir, stubExeName)
        expect(probeLatexToolchain({ latexToolchain: 'auto', latexCommand: stubCommand })).toMatchObject({
          available: true,
          configured: true,
          engine: 'pdflatex',
          command: stubCommand,
        })

        const ms = await ws.createObject('manuscript', 't1', { title: 'Compile Success' })
        await ws.objects.writeStructuredDoc(ms.id, 'manuscript', makeManuscriptDoc(), 0)
        const originalMainTex = '\\documentclass{article}\n\\newif\\ifblind\\blindfalse\n\\begin{document}\n\\input{sections/intro}\n\\end{document}\n'
        await ws.objects.writeDraft(ms.id, 'main.tex', originalMainTex, 1)
        await ws.objects.writeDraft(ms.id, 'sections/intro.tex', '\\section{Intro} Hello world.\n', 2)

        const observedInvocations: Array<{ command: string; args: readonly string[]; stagedMainTex: string; stagedIntroTex: string }> = []
        hoisted.handler = ctrl => {
          const outDir = parseOutDirFromArgs(ctrl.args)
          const stagedMainTex = readFileSync(join(ctrl.cwd, 'main.tex'), 'utf8')
          const stagedIntroTex = readFileSync(join(ctrl.cwd, 'sections', 'intro.tex'), 'utf8')
          observedInvocations.push({
            command: ctrl.command,
            args: [...ctrl.args],
            stagedMainTex,
            stagedIntroTex,
          })
          writeFileSync(join(outDir, 'main.pdf'), PDF_BYTES)
          writeFileSync(join(outDir, 'main.log'), 'This is pdfTeX\nOutput written on main.pdf (1 page).\n')
          writeFileSync(join(outDir, 'main.synctex.gz'), Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x01, 0x02]))
          ctrl.finish(null, 'ok', '')
        }

        ws.preferences.putPreferences({ latexToolchain: 'auto', latexCommand: stubCommand })

        // 1. camera_ready via compileManuscriptPdf
        const camRes = await compileManuscriptPdf(ws, ms.id, 3, { mode: 'camera_ready' })
        expect(camRes).toMatchObject({
          ok: true,
          degraded: false,
          objectId: ms.id,
          draftRevision: 4,
          mode: 'camera_ready',
          engine: 'pdflatex',
          pdfRelPath: 'assets/main.pdf',
          logRelPath: 'assets/build/build.log',
          synctexRelPath: 'assets/build/main.synctex.gz',
          diagnostics: [],
          compileState: {
            status: 'ready',
            engine: 'pdflatex',
            mainPdfRelPath: 'assets/main.pdf',
            synctexRelPath: 'assets/build/main.synctex.gz',
          },
        })
        expect(observedInvocations[0]?.command).toBe(stubCommand)
        expect(observedInvocations[0]?.args).toContain('-no-shell-escape')
        expect(observedInvocations[0]?.stagedMainTex).toContain('\\blindfalse')
        expect(observedInvocations[0]?.stagedMainTex).not.toContain('\\blindtrue')
        expect(observedInvocations[0]?.stagedIntroTex).toContain('\\section{Intro}')
        expect(await ws.objects.readAssetBytes(ms.id, 'main.pdf')).toEqual(PDF_BYTES)
        expect((await ws.objects.readAssetBytes(ms.id, 'build/build.log')).toString('utf8')).toContain('Output written on main.pdf')
        expect((await ws.objects.readAssetBytes(ms.id, 'build/main.synctex.gz')).byteLength).toBeGreaterThan(0)

        // 2. blind via werden_manuscript_compile tool
        const msSpec = ws.agents.get('werden-manuscript')!
        ws.bindSession({
          sessionId: 'sess-ms',
          topicId: 't1',
          presetId: msSpec.id,
          agentRevision: msSpec.revision,
          state: 'active',
          title: 'Author',
        })
        const tools = manuscriptPlugin.createManuscriptTools(ctx)
        const blindOut = await tools.compileTool.execute(
          { objectId: ms.id, expectedDraftRevision: 4, mode: 'blind' },
          makeToolExec('sess-ms', tools.compileTool.name),
        ) as { draftRevision: number; result: unknown }
        expect(blindOut.draftRevision).toBe(5)
        expect(blindOut.result).toMatchObject({
          ok: true,
          degraded: false,
          mode: 'blind',
          engine: 'pdflatex',
          pdfRelPath: 'assets/main_blind.pdf',
          logRelPath: 'assets/build/build.log',
          synctexRelPath: 'assets/build/main.synctex.gz',
          compileState: {
            status: 'ready',
            engine: 'pdflatex',
            mainPdfRelPath: 'assets/main.pdf',
            blindPdfRelPath: 'assets/main_blind.pdf',
            synctexRelPath: 'assets/build/main.synctex.gz',
          },
        })
        expect(observedInvocations[1]?.stagedMainTex).toContain('\\blindtrue')
        expect(observedInvocations[1]?.stagedMainTex).not.toContain('\\blindfalse')
        // Stored draft/main.tex remains untouched
        expect(await ws.objects.read(ms.id, 'main.tex')).toBe(originalMainTex)
        expect(await ws.objects.readAssetBytes(ms.id, 'main_blind.pdf')).toEqual(PDF_BYTES)
      }))

    it('resolves tectonic from PATH and records LATEX_COMPILE_FAILED on non-zero exit or invalid PDF header', () =>
      withWorkspaceContext(async (_ctx, ws) => {
        const origPath = process.env.PATH
        const origPathWin = process.env.Path
        const binDir = makeTempDir('werden-tectonic-path-')
        const tectonicName = process.platform === 'win32' ? 'tectonic.exe' : 'tectonic'
        const tectonicPath = createStubExecutable(binDir, tectonicName)
        try {
          process.env.PATH = binDir
          process.env.Path = binDir

          const probed = probeLatexToolchain({ latexToolchain: 'tectonic' })
          expect(probed).toMatchObject({
            available: true,
            configured: true,
            engine: 'tectonic',
          })
          expect(probed.command?.toLowerCase()).toBe(tectonicPath.toLowerCase())

          const ms = await ws.createObject('manuscript', 't1', { title: 'Fail Compile' })
          await ws.objects.writeStructuredDoc(ms.id, 'manuscript', makeManuscriptDoc(), 0)
          await ws.objects.writeDraft(ms.id, 'main.tex', '\\documentclass{article}\n\\begin{document}\\badcmd\\end{document}\n', 1)
          ws.preferences.putPreferences({ latexToolchain: 'tectonic', latexCommand: '' })

          hoisted.handler = ctrl => {
            expect(ctrl.args).toContain('--synctex')
            expect(ctrl.args).toContain('--outdir')
            const outDir = parseOutDirFromArgs(ctrl.args)
            writeFileSync(join(outDir, 'main.log'), '! Undefined control sequence.\nl.2 \\badcmd\n')
            writeFileSync(join(outDir, 'main.pdf'), Buffer.from('NOT_A_VALID_PDF_HEADER'))
            const err = Object.assign(new Error('exit 1'), { code: 1 })
            ctrl.finish(err, '', 'error: compilation failed')
          }

          const failRes = await compileManuscriptPdf(ws, ms.id, 2, { mode: 'camera_ready' })
          expect(failRes).toMatchObject({
            ok: false,
            degraded: true,
            code: 'LATEX_COMPILE_FAILED',
            objectId: ms.id,
            draftRevision: 3,
            engine: 'tectonic',
            compileState: {
              status: 'failed',
              engine: 'tectonic',
            },
          })
          expect(failRes.diagnostics[0]).toContain('! Undefined control sequence.')
          expect((await ws.objects.inspect(ms.id)).assets).not.toContain('main.pdf')
          expect((await ws.objects.readAssetBytes(ms.id, 'build/build.log')).toString('utf8')).toContain('Undefined control sequence')
        } finally {
          if (origPath === undefined) delete process.env.PATH
          else process.env.PATH = origPath
          if (origPathWin !== undefined) process.env.Path = origPathWin
        }
      }))

    it('rejects symlinks/hardlinks in staged outputs, propagates AbortError, and enforces primary & main.tex checks', () =>
      withWorkspaceContext(async (ctx, ws) => {
        const binDir = makeTempDir('werden-sec-bin-')
        const stubCommand = createStubExecutable(binDir, process.platform === 'win32' ? 'xelatex.exe' : 'xelatex')
        ws.preferences.putPreferences({ latexToolchain: 'xelatex', latexCommand: stubCommand })

        const ms = await ws.createObject('manuscript', 't1', { title: 'Security Checks' })
        await ws.objects.writeStructuredDoc(ms.id, 'manuscript', makeManuscriptDoc(), 0)

        // Missing draft/main.tex
        await expect(compileManuscriptPdf(ws, ms.id, 1, { mode: 'camera_ready' })).rejects.toMatchObject({
          code: 'DRAFT_MAIN_TEX_MISSING',
        })

        await ws.objects.writeDraft(ms.id, 'main.tex', '\\documentclass{article}\n\\begin{document}Sec\\end{document}\n', 1)

        // Symlink / hardlink in staged output dir
        const secretTarget = join(makeTempDir('werden-secret-'), 'secret.pdf')
        writeFileSync(secretTarget, PDF_BYTES)
        const stagingDirsBefore = new Set(readdirSync(tmpdir()).filter(n => n.startsWith(`werden-tex-${ms.id.slice(0, 8)}`)))

        hoisted.handler = ctrl => {
          const outDir = parseOutDirFromArgs(ctrl.args)
          const linkedPdf = join(outDir, 'main.pdf')
          try {
            symlinkSync(secretTarget, linkedPdf)
          } catch {
            // Windows without Developer Mode blocks symlinks; hardlink triggers nlink !== 1 check equally
            linkSync(secretTarget, linkedPdf)
          }
          ctrl.finish(null, '', '')
        }

        await expect(compileManuscriptPdf(ws, ms.id, 2, { mode: 'camera_ready' })).rejects.toMatchObject({
          code: 'OBJECT_LINK',
        })
        expect((await ws.objects.inspect(ms.id)).draftRevision).toBe(2)
        expect((await ws.objects.inspect(ms.id)).assets).toEqual([])
        // Staging directory was cleaned up
        const stagingDirsAfter = readdirSync(tmpdir()).filter(n => n.startsWith(`werden-tex-${ms.id.slice(0, 8)}`))
        expect(stagingDirsAfter.filter(n => !stagingDirsBefore.has(n))).toEqual([])

        // Pre-aborted signal
        const preAbort = new AbortController()
        preAbort.abort()
        await expect(compileManuscriptPdf(ws, ms.id, 2, { mode: 'camera_ready' }, preAbort.signal)).rejects.toMatchObject({
          name: 'AbortError',
        })

        // Mid-compilation abort kills child process and cleans up staging dir
        const midAbort = new AbortController()
        let killedWithSignal: NodeJS.Signals | number | undefined
        hoisted.handler = ctrl => {
          ctrl.onKill = sig => {
            killedWithSignal = sig
            ctrl.finish(Object.assign(new Error('killed'), { signal: sig }))
          }
          queueMicrotask(() => midAbort.abort())
        }
        await expect(compileManuscriptPdf(ws, ms.id, 2, { mode: 'camera_ready' }, midAbort.signal)).rejects.toMatchObject({
          name: 'AbortError',
        })
        expect(killedWithSignal).toBe('SIGTERM')
        expect((await ws.objects.inspect(ms.id)).draftRevision).toBe(2)

        // Non-primary placement rejection
        ws.shareObject('t2', ms.id)
        await expect(
          compileManuscriptPdf(ws, ms.id, 2, { mode: 'camera_ready', topicId: 't2' }),
        ).rejects.toMatchObject({ code: 'OBJECT_READ_ONLY' })

        // Referee denial via tool
        const msSpec = ws.agents.get('werden-manuscript')!
        ws.bindSession({
          sessionId: 'sess-ms-sec',
          topicId: 't1',
          presetId: msSpec.id,
          agentRevision: msSpec.revision,
          state: 'active',
          title: 'Author',
        })
        const auditSpec = ws.agents.get('werden-audit-referee')!
        ws.bindSession({
          sessionId: 'sess-ref',
          topicId: 't1',
          presetId: auditSpec.id,
          agentRevision: auditSpec.revision,
          parentSessionId: 'sess-ms-sec',
          state: 'active',
          title: 'Referee',
        })
        const tools = manuscriptPlugin.createManuscriptTools(ctx)
        await expect(
          tools.compileTool.execute(
            { objectId: ms.id, expectedDraftRevision: 2, mode: 'camera_ready' },
            makeToolExec('sess-ref', tools.compileTool.name),
          ),
        ).rejects.toMatchObject({ code: 'MANUSCRIPT_SCOPE_DENIED' })
      }))

    it('cleans up staging directory and rejects with AbortError on mid-flight abort of a real OS child process', () =>
      withWorkspaceContext(async (_ctx, ws) => {
        hoisted.handler = null
        const binDir = makeTempDir('werden-real-tex-bin-')
        const exePath = join(binDir, process.platform === 'win32' ? 'pdflatex.exe' : 'pdflatex')
        if (process.platform === 'win32') {
          const csPath = join(binDir, 'sleep.cs')
          writeFileSync(
            csPath,
            'using System.Threading; public class P { public static int Main() { Thread.Sleep(5000); return 0; } }\n',
          )
          execFileSync('powershell.exe', [
            '-NoProfile',
            '-Command',
            `Add-Type -Path '${csPath.replace(/'/g, "''")}' -OutputAssembly '${exePath.replace(/'/g, "''")}' -OutputType ConsoleApplication`,
          ], { stdio: 'pipe' })
        } else {
          writeFileSync(exePath, '#!/usr/bin/env node\nsetTimeout(() => {}, 5000);\n', { mode: 0o755 })
          chmodSync(exePath, 0o755)
        }

        const ms = await ws.createObject('manuscript', 't1', { title: 'Real Abort Test' })
        await ws.objects.writeStructuredDoc(ms.id, 'manuscript', makeManuscriptDoc(), 0)
        await ws.objects.writeDraft(ms.id, 'main.tex', '\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n', 1)
        ws.preferences?.putPreferences({ latexToolchain: 'pdflatex', latexCommand: exePath })

        const prefix = `werden-tex-${ms.id.slice(0, 8)}-`
        const beforeDirs = new Set(readdirSync(tmpdir()).filter(n => n.startsWith(prefix)))
        const ac = new AbortController()
        setTimeout(() => ac.abort(), 120)

        try {
          await expect(
            compileManuscriptPdf(ws, ms.id, 2, { mode: 'camera_ready', topicId: 't1' }, ac.signal),
          ).rejects.toMatchObject({ name: 'AbortError' })
          const leakedDirs = readdirSync(tmpdir()).filter(n => n.startsWith(prefix) && !beforeDirs.has(n))
          expect(leakedDirs).toEqual([])
        } finally {
          // Wait briefly for OS handle release and clean up any leaked staging dir so TMPDIR stays clean
          await new Promise(r => setTimeout(r, 200))
          for (const d of readdirSync(tmpdir()).filter(n => n.startsWith(prefix) && !beforeDirs.has(n))) {
            rmSync(join(tmpdir(), d), { recursive: true, force: true })
          }
        }
      }), 20_000)
  })

  describe('resolveSectionPath, resolveStoryboardLinks & checkEvidence for table witnesses', () => {
    it('resolves section paths for latex and markdown and rejects traversal', () => {
      const latexDoc = makeManuscriptDoc()
      expect(resolveSectionPath(latexDoc, 'main')).toBe('main.tex')
      expect(resolveSectionPath(latexDoc, 'results')).toBe('sections/results.tex')

      const mdDoc = makeManuscriptDoc({
        venueSelection: { ...latexDoc.venueSelection, sourceFormat: 'markdown' },
      })
      expect(resolveSectionPath(mdDoc, 'main')).toBe('main.md')
      expect(resolveSectionPath(mdDoc, 'method-1')).toBe('sections/method-1.md')

      for (const bad of ['', '../secret', 'a/b', 'sec.tex']) {
        expect(() => resolveSectionPath(latexDoc, bad)).toThrowError()
      }
    })

    it('resolves storyboard links and checks table witnesses (fresh, stale, missing)', () =>
      withWorkspaceContext(async (_ctx, ws) => {
        const figFresh = await ws.createObject('figure', 't1', { title: 'Fresh Fig' })
        await ws.objects.writeStructuredDoc(figFresh.id, 'figure', makeFigureDoc(), 0)

        const tabFresh = await ws.createObject('table', 't1', { title: 'Fresh Table' })
        await ws.objects.writeStructuredDoc(tabFresh.id, 'table', makeTableDoc(), 0, undefined, allowTableValuesGuard)

        const tabRowStale = await ws.createObject('table', 't1', { title: 'Row Stale Table' })
        await ws.objects.writeStructuredDoc(
          tabRowStale.id,
          'table',
          makeTableDoc({
            rows: [{ id: 'r-1', label: 'Row1', values: { method: 'A', acc: '1', delta: '0', pval: '0.5' }, stale: true }],
          }),
          0,
          undefined,
          allowTableValuesGuard,
        )

        const tabUpstreamStale = await ws.createObject('table', 't1', { title: 'Upstream Stale Table' })
        await ws.objects.writeStructuredDoc(
          tabUpstreamStale.id,
          'table',
          makeTableDoc({ upstreamStale: true }),
          0,
          undefined,
          allowTableValuesGuard,
        )

        const tabEmpty = await ws.createObject('table', 't1', { title: 'No JSON Table' })

        const tabOtherTopic = await ws.createObject('table', 't2', { title: 'Unshared Table' })
        await ws.objects.writeStructuredDoc(tabOtherTopic.id, 'table', makeTableDoc(), 0, undefined, allowTableValuesGuard)

        const doc = makeManuscriptDoc({
          figureTableStoryboard: [
            {
              slotId: 'slot-1',
              kind: 'figure',
              targetSection: 'results',
              rhetoricalMessage: 'Msg 1',
              boundClaimIds: [],
              linkedFigureObjectId: figFresh.id,
              linkedTableObjectId: tabFresh.id,
              status: 'ready',
            },
            {
              slotId: 'slot-2',
              kind: 'table',
              targetSection: 'ablation',
              rhetoricalMessage: 'Msg 2',
              boundClaimIds: [],
              linkedTableObjectId: tabRowStale.id,
              status: 'stale_after_rerun',
            },
            {
              slotId: 'slot-3',
              kind: 'table',
              targetSection: 'appendix',
              rhetoricalMessage: 'Msg 3',
              boundClaimIds: [],
              linkedTableObjectId: tabOtherTopic.id,
              status: 'planned',
            },
            {
              slotId: 'slot-4',
              kind: 'figure',
              targetSection: 'intro',
              rhetoricalMessage: 'Msg 4',
              boundClaimIds: [],
              linkedFigureObjectId: '00000000-0000-4000-8000-000000000000',
              status: 'planned',
            },
          ],
          evidenceMap: [
            {
              entryId: 'ev-fresh',
              section: 'results',
              claimSentence: 'Fresh table claim.',
              witnesses: [{ kind: 'figure', refId: tabFresh.id }],
              status: 'supported',
            },
            {
              entryId: 'ev-row-stale',
              section: 'results',
              claimSentence: 'Row stale claim.',
              witnesses: [{ kind: 'figure', refId: tabRowStale.id }],
              status: 'stale',
            },
            {
              entryId: 'ev-up-stale',
              section: 'results',
              claimSentence: 'Upstream stale claim.',
              witnesses: [{ kind: 'table' as never, refId: tabUpstreamStale.id }],
              status: 'stale',
            },
            {
              entryId: 'ev-missing-json',
              section: 'results',
              claimSentence: 'Missing table.json claim.',
              witnesses: [{ kind: 'figure', refId: tabEmpty.id }],
              status: 'missing',
            },
          ],
        })

        const links = await resolveStoryboardLinks(ws, doc, new AbortController().signal, 't1')
        expect(links).toEqual([
          { slotId: 'slot-1', slotKind: 'figure', objectId: figFresh.id, kind: 'figure', status: 'ready', visible: true, stale: false },
          { slotId: 'slot-1', slotKind: 'figure', objectId: tabFresh.id, kind: 'table', status: 'ready', visible: true, stale: false },
          { slotId: 'slot-2', slotKind: 'table', objectId: tabRowStale.id, kind: 'table', status: 'stale_after_rerun', visible: true, stale: true },
          {
            slotId: 'slot-3',
            slotKind: 'table',
            objectId: tabOtherTopic.id,
            kind: 'table',
            status: 'planned',
            visible: false,
            stale: false,
            missingReason: expect.any(String),
          },
          {
            slotId: 'slot-4',
            slotKind: 'figure',
            objectId: '00000000-0000-4000-8000-000000000000',
            kind: 'figure',
            status: 'planned',
            visible: false,
            stale: false,
            missingReason: expect.any(String),
          },
        ])

        const report = await checkEvidence(ws, doc, new AbortController().signal, 't1')
        expect(report.checkedWitnesses).toBe(4)
        expect(report.warnings).toEqual([
          { entryId: 'ev-row-stale', refId: tabRowStale.id, code: 'stale', reason: expect.any(String) },
          { entryId: 'ev-up-stale', refId: tabUpstreamStale.id, code: 'stale', reason: expect.any(String) },
          { entryId: 'ev-missing-json', refId: tabEmpty.id, code: 'missing', reason: expect.any(String) },
        ])
        expect(report.sources.map(s => s.objectId)).toEqual(
          expect.arrayContaining([tabFresh.id, tabRowStale.id, tabUpstreamStale.id]),
        )
        expect(basename(resolveSectionPath(doc, 'results'))).toBe('results.tex')
      }))

    it('runs BibTeX multi-pass, extracts pageCount & layoutWarnings, and renders preview PNGs (or degrades gracefully without pdftoppm)', () =>
      withWorkspaceContext(async (ctx, ws) => {
        const origPath = process.env.PATH
        const origPathWin = process.env.Path
        const binDir = makeTempDir('werden-preview-bin-')
        const texExe = createStubExecutable(binDir, process.platform === 'win32' ? 'pdflatex.exe' : 'pdflatex')
        createStubExecutable(binDir, process.platform === 'win32' ? 'bibtex.exe' : 'bibtex')
        createStubExecutable(binDir, process.platform === 'win32' ? 'pdftoppm.exe' : 'pdftoppm')

        try {
          process.env.PATH = binDir
          process.env.Path = binDir

          const ms = await ws.createObject('manuscript', 't1', { title: 'Preview Compile' })
          await ws.objects.writeStructuredDoc(ms.id, 'manuscript', makeManuscriptDoc(), 0)
          await ws.objects.writeDraft(ms.id, 'main.tex', '\\documentclass{article}\n\\newif\\ifblind\n\\begin{document}\\cite{a}\\bibliography{references}\\end{document}\n', 1)
          await ws.objects.writeDraft(ms.id, 'references.bib', '@article{a, title={A}}\n', 2)
          ws.preferences.putPreferences({ latexToolchain: 'pdflatex', latexCommand: texExe })

          const commands: string[] = []
          hoisted.handler = ctrl => {
            commands.push(basename(ctrl.command).toLowerCase())
            if (/bibtex/i.test(ctrl.command)) {
              writeFileSync(join(ctrl.cwd, 'main.bbl'), '\\begin{thebibliography}{1}\\end{thebibliography}\n')
              ctrl.finish(null, 'bibtex ok', '')
              return
            }
            if (/pdftoppm/i.test(ctrl.command)) {
              const prefix = ctrl.args[ctrl.args.length - 1]!
              writeFileSync(`${prefix}-1.png`, PNG_BYTES)
              writeFileSync(`${prefix}-2.png`, PNG_BYTES)
              ctrl.finish(null, '', '')
              return
            }
            const outDir = parseOutDirFromArgs(ctrl.args)
            writeFileSync(join(outDir, 'main.aux'), '\\bibdata{references}\n')
            writeFileSync(join(outDir, 'main.pdf'), PDF_BYTES)
            writeFileSync(
              join(outDir, 'main.log'),
              [
                'This is pdfTeX',
                'Overfull \\hbox (2.1pt too wide) in paragraph at lines 10--12',
                'Overfull \\hbox (14.5pt too wide) in paragraph at lines 42--45',
                'Underfull \\vbox (badness 10000) has occurred while \\output is active',
                "LaTeX Warning: Citation `missing_key' on page 2 undefined on input line 50.",
                'Output written on main.pdf (2 pages, 12345 bytes).',
              ].join('\n'),
            )
            ctrl.finish(null, 'ok', '')
          }

          const msSpec = ws.agents.get('werden-manuscript')!
          ws.bindSession({
            sessionId: 'sess-ms-preview',
            topicId: 't1',
            presetId: msSpec.id,
            agentRevision: msSpec.revision,
            state: 'active',
            title: 'Author',
          })
          const tools = manuscriptPlugin.createManuscriptTools(ctx)
          const firstWrite = await tools.writeDraftTool.execute(
            { objectId: ms.id, relPath: 'main.tex', content: '\\documentclass{article}\n\\newif\\ifblind\n\\begin{document}v1\\end{document}\n', expectedDraftRevision: 3 },
            makeToolExec('sess-ms-preview', tools.writeDraftTool.name),
          )
          expect(firstWrite.draftRevision).toBe(4)
          const secondWrite = await tools.writeDraftTool.execute(
            { objectId: ms.id, relPath: 'main.tex', content: '\\documentclass{article}\n\\newif\\ifblind\n\\begin{document}\\cite{a}\\bibliography{references}\\end{document}\n', expectedDraftRevision: 4 },
            makeToolExec('sess-ms-preview', tools.writeDraftTool.name),
          )
          expect(secondWrite.draftRevision).toBe(5)
          await expect(
            tools.writeDraftTool.execute(
              { objectId: ms.id, relPath: 'manuscript.json', content: '{}', expectedDraftRevision: 5 },
              makeToolExec('sess-ms-preview', tools.writeDraftTool.name),
            ),
          ).rejects.toThrow(/manuscript\.json/)
          const out = await tools.compileTool.execute(
            { objectId: ms.id, expectedDraftRevision: 5, mode: 'blind', renderPreview: true },
            makeToolExec('sess-ms-preview', tools.compileTool.name),
          )
          expect(commands.filter(c => c.startsWith('pdflatex')).length).toBe(3)
          expect(commands.filter(c => c.startsWith('bibtex')).length).toBe(1)
          expect(commands.filter(c => c.startsWith('pdftoppm')).length).toBe(1)
          expect(out.result).toMatchObject({
            ok: true,
            pageCount: 2,
            previewDegraded: false,
            previewRelPaths: ['assets/preview/page-01.png', 'assets/preview/page-02.png'],
            previewPaths: [
              `objects/${ms.id}/assets/preview/page-01.png`,
              `objects/${ms.id}/assets/preview/page-02.png`,
            ],
          })
          expect(out.result.layoutWarnings).toEqual([
            'Overfull \\hbox (14.5pt too wide) in paragraph at lines 42--45',
            'Underfull \\vbox (badness 10000) has occurred while \\output is active',
            "LaTeX Warning: Citation `missing_key' on page 2 undefined on input line 50.",
          ])
          expect(await ws.objects.readAssetBytes(ms.id, 'preview/page-01.png')).toEqual(PNG_BYTES)
          expect(await ws.objects.readAssetBytes(ms.id, 'preview/page-02.png')).toEqual(PNG_BYTES)
          const renderedText = tools.compileTool.output!.render!({ objectId: ms.id, expectedDraftRevision: 3, mode: 'blind', renderPreview: true }, out)[0]!.text
          expect(renderedText).toContain('read_image')
          expect(renderedText).toContain(`objects/${ms.id}/assets/preview/page-01.png`)

          // Without pdftoppm on PATH, renderPreview degrades cleanly while keeping PDF ok
          const emptyBin = makeTempDir('werden-no-ppm-')
          process.env.PATH = emptyBin
          process.env.Path = emptyBin
          const degradedRes = await compileManuscriptPdf(ws, ms.id, out.draftRevision, { mode: 'blind', renderPreview: true })
          expect(degradedRes).toMatchObject({
            ok: true,
            degraded: false,
            previewDegraded: true,
          })
          if (degradedRes.ok) {
            expect(degradedRes.previewReason).toContain('pdftoppm')
          }
        } finally {
          if (origPath === undefined) delete process.env.PATH
          else process.env.PATH = origPath
          if (origPathWin !== undefined) process.env.Path = origPathWin
        }
      }))
  })

  describe('Cordis fiber.dispose() cleanup', () => {
    it('registers syncAssetsTool and compileTool on werden-manuscript only and disposes without remnants', () =>
      withWorkspaceContext(async (ctx) => {
        const fiber1 = ctx.plugin(manuscriptPlugin)
        await fiber1.await()
        expect(fiber1.state).toBe(FiberState.ACTIVE)

        const authorDomain = ctx.werdenAgents.listDomains().find(d => d.presetId === 'werden-manuscript')
        const auditDomain = ctx.werdenAgents.listDomains().find(d => d.presetId === 'werden-manuscript-audit')
        expect(authorDomain?.tools.map(t => t.name)).toEqual(
          expect.arrayContaining(['werden_manuscript_write_draft', 'werden_manuscript_sync_assets', 'werden_manuscript_compile', 'werden_manuscript_list_templates',
            'werden_manuscript_import_template', 'werden_manuscript_render_project']),
        )
        expect(auditDomain?.tools.map(t => t.name)).toEqual(['werden_manuscript_check_evidence_map'])

        await fiber1.dispose()
        expect(fiber1.state).toBe(FiberState.DISPOSED)
        expect(ctx.get('werdenManuscript')).toBeUndefined()
        expect(ctx.werdenAgents.listDomains()).toEqual([])

        // Re-mounting after dispose succeeds cleanly (verifies objectDecisions & domain cleanup)
        const fiber2 = ctx.plugin(manuscriptPlugin)
        await fiber2.await()
        expect(fiber2.state).toBe(FiberState.ACTIVE)
        await fiber2.dispose()
        expect(ctx.get('werdenManuscript')).toBeUndefined()
        expect(ctx.werdenAgents.listDomains()).toEqual([])
      }))
  })
})
