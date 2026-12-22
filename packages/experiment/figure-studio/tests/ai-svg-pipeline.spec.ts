import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { Orchestrator } from '@werden-science/dsh-agents'
import * as workspacePlugin from '@werden-science/dsh-workspace'
import { afterEach, describe, expect, it } from 'vitest'
import {
  auditLayeredSvg,
  buildScientificConceptPrompt,
  normalizeImagesBaseUrl,
  resolveCodexSpawnTarget,
  WerdenFigureStudioService,
  type CodexSpawnInput,
} from '../src/index.ts'

// Minimal valid 1x1 PNG padded > 64 bytes with a tEXt chunk so decoder validation passes.
const SAMPLE_PNG_BYTES = Buffer.concat([
  Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde,
  ]),
  Buffer.alloc(64, 0x41),
])

const VALID_LAYERED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="180mm" height="90mm" viewBox="0 0 1800 900">
  <g id="layer-bg"><rect width="1800" height="900" fill="#ffffff"/></g>
  <g id="layer-nodes"><rect x="120" y="240" width="420" height="220" rx="16" fill="#eef4fb" stroke="#2b6cb0"/></g>
  <g id="layer-arrows"><path d="M540 350 H860" stroke="#4a5568" stroke-width="6"/></g>
  <g id="layer-labels" font-family="Arial, sans-serif" font-size="28">
    <text x="200" y="360" fill="#1a365d">Encoder Module</text>
  </g>
</svg>`

const EMBEDDED_RASTER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="180mm" height="90mm" viewBox="0 0 1800 900">
  <g id="layer-bg"><image href="data:image/png;base64,iVBORw0KGgo=" width="1800" height="900"/></g>
  <g id="layer-labels"><text x="40" y="40">Label</text></g>
</svg>`

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('AI concept generation & Codex/Astra layered SVG pipeline', () => {
  it('validates layered Tavotto-friendly SVGs and catches embedded rasters, foreignObject, and missing mm dimensions', () => {
    const good = auditLayeredSvg(VALID_LAYERED_SVG)
    expect(good.pass).toBe(true)
    expect(good.widthMm).toBe(180)
    expect(good.heightMm).toBe(90)
    expect(good.layerIds).toEqual(['layer-bg', 'layer-nodes', 'layer-arrows', 'layer-labels'])
    expect(good.textCount).toBe(1)
    expect(good.embeddedImageCount).toBe(0)
    expect(good.foreignObjectCount).toBe(0)

    const badRaster = auditLayeredSvg(EMBEDDED_RASTER_SVG)
    expect(badRaster.pass).toBe(false)
    expect(badRaster.embeddedImageCount).toBeGreaterThan(0)
    expect(badRaster.issues.join('\n')).toContain('内嵌位图')

    const badNoMm = auditLayeredSvg('<svg viewBox="0 0 100 100"><g id="only"><foreignObject/></g></svg>')
    expect(badNoMm.pass).toBe(false)
    expect(badNoMm.foreignObjectCount).toBe(1)
    expect(badNoMm.issues.join('\n')).toContain('毫米尺寸')
    expect(badNoMm.issues.join('\n')).toContain('foreignObject')
  })

  it('resolves Windows .cmd/.bat Codex shims to vendor codex.exe or cmd.exe fallback so spawn never hits EINVAL', () => {
    const withVendor = resolveCodexSpawnTarget(
      'C:\\tooling\\npm-global\\codex.cmd',
      ['exec', '-m', 'gpt-6.3-astra'],
      'win32',
      p => p.endsWith('codex.exe'),
    )
    expect(withVendor.cmd.replace(/\\/g, '/')).toContain('codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe')
    expect(withVendor.args).toEqual(['exec', '-m', 'gpt-6.3-astra'])

    const fallback = resolveCodexSpawnTarget(
      'C:\\tools\\codex.cmd',
      ['exec'],
      'win32',
      () => false,
    )
    expect(fallback.cmd).toBe('cmd.exe')
    expect(fallback.args).toEqual(['/d', '/c', 'C:\\tools\\codex.cmd', 'exec'])

    const ps1 = resolveCodexSpawnTarget('C:\\tools\\codex.ps1', ['exec'], 'win32', () => false)
    expect(ps1.cmd).toBe('powershell.exe')
    expect(ps1.args).toContain('-File')
  })

  it('normalizes OpenAI Images base URLs and injects anti-plagiarism reference rules into prompts', () => {
    expect(normalizeImagesBaseUrl('https://ip2.hackstart.org/v1/')).toBe('https://ip2.hackstart.org/v1')
    expect(normalizeImagesBaseUrl('https://pool.example.test')).toBe('https://pool.example.test/v1')
    const compiled = buildScientificConceptPrompt({
      prompt: 'Three-stage retrieval-augmented reasoning architecture',
      singleClaim: 'Parallel grounding cuts hallucination by 42%',
      aspectRatio: '16:9',
      journalLabel: 'Nature',
      referenceSummaries: [{ materialId: 'mat-1', figureTaxonomy: 'architecture', summary: 'Left-to-right modular flow' }],
    })
    expect(compiled).toContain('NEVER copy source text, numbers, logos, or experimental data')
    expect(compiled).toContain('pure solid white (#FFFFFF)')
    expect(compiled).toContain('16:9')
  })

  it('runs material-resolve -> AI concept generation -> Codex/Astra SVG vectorization inside a figure Object and cleans up on dispose', async () => {
    const dataRoot = makeTempDir('werden-ai-svg-')
    const ctx = new Context()
    let configuredImageKey: string | undefined
    ctx.provide('credentials' as never, {
      resolve: async () => (configuredImageKey ? { value: configuredImageKey, source: 'secret' } : undefined),
      describe: async () => ({ configured: Boolean(configuredImageKey) }),
    } as never)

    const wsFiber = ctx.plugin(workspacePlugin, { dataRoot })
    await wsFiber.await()
    const ws = ctx.werdenWorkspace
    const engine = new Orchestrator(ws, {
      async create(req) { return req },
      async admit() { return 'absent' },
      async prompt() {},
      cancel() {},
    })
    ctx.provide('werdenAgents' as never, engine as never)
    const studioFiber = ctx.plugin(WerdenFigureStudioService, {
      autoProvision: false,
      tavottoCommand: 'nonexistent-tavotto-binary',
      preferredPort: 0,
      startupTimeoutMs: 2_000,
    })
    await studioFiber.await()
    const studio = ctx.werdenFigureStudio

    try {
      ws.upsertTopic({ id: 'topic-vision', slug: 'vision', title: 'Vision Systems', phase: 'surveying', updatedAt: Date.now() })
      const q1 = ws.questionCanvas.upsertQuestion({
        id: 'q-vision-1',
        topicId: 'topic-vision',
        code: 'Q1',
        title: 'How does three-stage routing reduce hallucination?',
        what: 'Three-stage grounded routing mechanism',
        why: 'Single-pass decoding accumulates grounding errors',
        how: 'Compare modular routing against baseline',
        progress: 'Drafting architecture figure',
        tier: 'active',
        status: 'active',
      })

      // Seed a real paper + parse + figure crop in the Material Library.
      const refPaper = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2601.04321',
          title: 'Reference Paper (2026)',
          authors: ['Li', 'Zhang'],
          year: 2026,
          doi: null,
          arxiv: '2601.04321',
          pmid: null,
          url: 'https://arxiv.org/abs/2601.04321',
        },
        'topic-vision',
      )
      ws.evidence.saveParse({
        paperId: refPaper.paperId,
        parseId: 'parse-1',
        quality: 'layout',
        blocks: [{ kind: 'image', page: 1, bbox: [20, 40, 800, 420], text: 'Figure 1: Overall pipeline.' }],
      })
      const parsedMat = ws.evidence.materialsForParse('parse-1')[0]!
      const figDir = join(ws.pathFor('libraryDerived'), refPaper.paperId, 'parse', 'parse-1', 'figures')
      mkdirSync(figDir, { recursive: true })
      writeFileSync(join(figDir, 'fig1_arch.png'), SAMPLE_PNG_BYTES)
      const refMaterial = ws.materialGallery.upsertParsedFigure({
        materialId: parsedMat.materialId,
        anchorId: parsedMat.anchorId,
        paperId: refPaper.paperId,
        parseId: 'parse-1',
        kind: 'figure',
        title: 'Modular Pipeline Reference',
        summaryTagZh: '左到右三阶段模块化框架图',
        caption: 'Figure 1: Overall pipeline.',
        captionZh: '图 1：三阶段模块化框架总览。',
        paperType: 'method',
        figureTaxonomy: 'architecture',
        imageName: 'fig1_arch.png',
        page: 1,
      })

      ws.preferences?.putPreferences({
        imageGenEndpoint: 'https://ip2.hackstart.org/v1',
        imageGenModel: 'gpt-image-2.5-sunburst',
        figureVectorizeModel: 'auto/gpt-6.3-astra',
        figureVectorizeEffort: 'xhigh',
        pythonCommand: 'C:/tools/python.exe',
        codexExecutable: 'codex',
      })
      const figuresSpec = ws.agents.get('werden-figures')!
      const domain = engine.domainFor(figuresSpec)
      const byName = new Map<string, ToolDefinition>(domain.tools.map(t => [t.name, t]))
      const exec = { signal: new AbortController().signal } as Parameters<ToolDefinition['execute']>[1]

      // 1. Resolve material library reference image
      const resolveTool = byName.get('werden_material_image_resolve')!
      const resolved = (await resolveTool.execute({ materialId: refMaterial.materialId }, exec)) as Record<string, unknown>
      expect(resolved.degraded).toBe(false)
      expect(resolved.mimeType).toBe('image/png')
      expect(String(resolved.relativePath)).toContain('fig1_arch.png')

      const missingMat = (await resolveTool.execute({ materialId: 'nonexistent-mat' }, exec)) as Record<string, unknown>
      expect(missingMat.degraded).toBe(true)

      // 2. Unconfigured IMAGE_GEN_API_KEY must degrade honestly without faking success
      const genTool = byName.get('werden_figure_generate_concept')!
      const degradedGen = (await genTool.execute({
        topicId: 'topic-vision',
        prompt: 'Three-stage scientific reasoning pipeline',
        referenceMaterialIds: [refMaterial.materialId],
      }, exec)) as Record<string, unknown>
      expect(degradedGen.degraded).toBe(true)
      expect(degradedGen.assetName).toBe('')
      expect(String(degradedGen.reason)).toContain('IMAGE_GEN_API_KEY')
      expect(String(degradedGen.compiledPrompt)).toContain(refMaterial.materialId)

      // 3. Configure key & mock fetch to test reference-guided /images/edits with custom UA and b64_json
      configuredImageKey = 'test-hackstart-key'
      const fetchCalls: Array<{ url: string; ua: string; isFormData: boolean }> = []
      studio.fetchImpl = (async (input, init) => {
        const headers = new Headers(init?.headers)
        fetchCalls.push({
          url: String(input),
          ua: headers.get('User-Agent') ?? '',
          isFormData: init?.body instanceof FormData,
        })
        return new Response(
          JSON.stringify({ data: [{ b64_json: SAMPLE_PNG_BYTES.toString('base64') }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }) as typeof fetch

      const genOk = (await genTool.execute({
        objectId: String(degradedGen.objectId),
        targetQuestionId: 'Q1',
        prompt: 'Clean three-stage architecture diagram',
        userConfirmed: false,
        singleClaim: 'Three-stage routing reduces error propagation',
        aspectRatio: '16:9',
        referenceMaterialIds: [refMaterial.materialId],
      }, exec)) as Record<string, unknown>
      expect(genOk.degraded).toBe(false)
      expect(ws.questionCanvas.snapshot('topic-vision').objectLinks.some(l => l.objectId === String(genOk.objectId) && l.questionId === q1.id)).toBe(true)
      expect(genOk.endpointUsed).toBe('images/edits')
      expect(genOk.model).toBe('gpt-image-2.5-sunburst')
      expect(genOk.assetName).toBe('concept_v1.png')
      expect(genOk.awaitingUserConfirmation).toBe(true)
      expect(genOk.figureDocumentWritten).toBe(true)
      expect(fetchCalls).toHaveLength(1)
      expect(fetchCalls[0]!.url).toBe('https://ip2.hackstart.org/v1/images/edits')
      expect(fetchCalls[0]!.ua).toContain('werden-figure-studio')
      expect(fetchCalls[0]!.isFormData).toBe(true)

      const figureId = String(genOk.objectId)
      const afterConcept = await studio.inspectFigureObject(figureId)
      expect(JSON.parse(readFileSync(join(afterConcept.assetsDir, 'concept_v1.meta.json'), 'utf8'))).toMatchObject({
        userConfirmed: false, visualComparisonVerified: false,
      })
      expect(afterConcept.primaryPreviewUrl).toContain('concept_v1.png')

      // 4. Vectorize via mocked Codex/Astra runner verifying exact stdin + variadic -i handling
      const capturedRuns: CodexSpawnInput[] = []
      studio.codexSpawnRunner = async input => {
        capturedRuns.push(input)
        writeFileSync(join(input.cwd, 'arch_fig1.svg'), VALID_LAYERED_SVG, 'utf8')
        writeFileSync(
          join(input.cwd, 'vectorize_audit.json'),
          JSON.stringify({ rounds: 2, pass: true, layerIds: ['layer-bg', 'layer-nodes', 'layer-arrows', 'layer-labels'], fixesApplied: ['Aligned arrow tip'] }),
          'utf8',
        )
        writeFileSync(join(input.cwd, 'compare.png'), SAMPLE_PNG_BYTES)
        writeFileSync(join(input.cwd, 'rendered.png'), SAMPLE_PNG_BYTES)
        return { exitCode: 0, stdout: 'Completed 2 verification rounds and generated arch_fig1.svg.', stderr: '' }
      }

      const vecTool = byName.get('werden_figure_vectorize_svg')!
      const vecOk = (await vecTool.execute({
        objectId: figureId,
        outputFilename: 'arch_fig1.svg',
      }, exec)) as Record<string, unknown>
      expect(vecOk.degraded).toBe(false)
      expect(vecOk.auditPass).toBe(true)
      expect(vecOk.svgFilename).toBe('arch_fig1.svg')
      expect(vecOk.compareAssetName).toBe('compare_arch_fig1.png')
      expect(vecOk.roundsReported).toBe(2)
      expect(vecOk.visualComparisonVerified).toBe(true)
      expect(vecOk.model).toBe('auto/gpt-6.3-astra')
      expect(vecOk.reasoningEffort).toBe('xhigh')
      expect(vecOk.layerIds).toEqual(['layer-bg', 'layer-nodes', 'layer-arrows', 'layer-labels'])

      // Verify CLI args keep prompt on stdin ("-") after variadic "-i <file>"
      expect(capturedRuns).toHaveLength(1)
      expect(capturedRuns[0]!.args).toContain('auto/gpt-6.3-astra')
      expect(capturedRuns[0]!.args).toContain('model_reasoning_effort="xhigh"')
      expect(capturedRuns[0]!.args.at(-1)).toBe('-')
      expect(capturedRuns[0]!.stdinData).toContain('C:/tools/python.exe')
      expect(capturedRuns[0]!.stdinData).toContain('render_and_compare.py')

      // Inspecting the figure object now prefers the layered SVG preview and exposes draft SVG for Tavotto
      const afterVec = await studio.inspectFigureObject(figureId)
      expect(afterVec.draftFiles).toContain('arch_fig1.svg')
      expect(afterVec.draftFiles).toContain('vectorize_audit.json')
      expect(afterVec.assets).toContain('compare_arch_fig1.png')
      expect(afterVec.primaryPreviewUrl).toContain('arch_fig1.svg')

      // 5. Embedded raster output from Codex must fail the static editability gate honestly
      studio.codexSpawnRunner = async input => {
        writeFileSync(join(input.cwd, 'bad_embedded.svg'), EMBEDDED_RASTER_SVG, 'utf8')
        return { exitCode: 0, stdout: 'Done', stderr: '' }
      }
      const vecDegraded = (await vecTool.execute({
        objectId: figureId,
        outputFilename: 'bad_embedded.svg',
      }, exec)) as Record<string, unknown>
      expect(vecDegraded.auditPass).toBe(false)
      expect(vecDegraded).toMatchObject({ roundsReported: 0, visualComparisonVerified: false })
      expect(vecDegraded.degraded).toBe(true)
      expect(String(vecDegraded.reason)).toContain('内嵌位图')
    } finally {
      await studioFiber.dispose()
      const figuresAfter = engine.domainFor(ws.agents.get('werden-figures')!)
      expect(figuresAfter.tools.some(t => t.name === 'werden_figure_vectorize_svg')).toBe(false)
      await wsFiber.dispose()
    }
  })
})
