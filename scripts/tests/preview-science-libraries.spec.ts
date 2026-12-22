import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as agents from '@werden-science/dsh-agents'
import * as bridge from '@werden-science/dsh-bridge'
import * as literature from '@werden-science/dsh-literature'
import * as scansci from '@werden-science/dsh-scansci'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it } from 'vitest'
import { surfaceDataFromSnapshot } from '../../packages/client/workbench/src/client/research-source.ts'
import { inferFigMeta, makeVectorPdf, parseMarkdownBlocksAndMedia } from '../preview-corpus-seeder.mjs'
import { startScienceLibrariesPreview } from '../preview-science-libraries.mjs'

const previewModules = {
  workspacePlugin: workspace,
  agentsPlugin: agents,
  literaturePlugin: literature,
  scansciPlugin: scansci,
  bridgePlugin: bridge,
  surfaceDataFromSnapshot,
}

describe('Three-Library standalone preview harness', () => {
  it('resolves named Markdown figures only within the sidecar media folders', () => {
    const parse = (path: string) => parseMarkdownBlocksAndMedia([`![](${path})`, 'Fig. 1: Overview of MotionGS.'].join(String.fromCharCode(10))).media
    expect(parse('/Assets/papers/3DGS-full/_markdown_sources/figures/guo2024motiongs_fig1.png')).toMatchObject([
      { imgDir: 'figures', imgFile: 'guo2024motiongs_fig1.png' },
    ])
    expect(parse('images/ab123.jpg')).toMatchObject([{ imgDir: 'images', imgFile: 'ab123.jpg' }])
    expect(parse('figures/../private.png')).toHaveLength(0)
  })

  it('distinguishes method diagrams from result comparisons and method feature tables', () => {
    const taxonomy = (kind: string, text: string) => inferFigMeta(kind, text, 'PanoSLAM', '').figureTaxonomy
    expect(taxonomy('figure', 'Fig. 1: Overview of the visual SLAM system')).toBe('architecture')
    expect(taxonomy('figure', 'Fig. 2: Render Performance in Replica')).toBe('qualitative')
    expect(taxonomy('table', 'Quantitative comparison with other methods')).toBe('result_table')
    expect(taxonomy('table', 'Method characteristics')).toBe('method_table')
  })

  it('distinguishes a task overview from a framework diagram in the same paper', () => {
    expect(inferFigMeta('figure', 'Figure 1. We present a SLAM system.', 'SLAM', '').summaryTagZh).toContain('任务与方法概览')
    expect(inferFigMeta('figure', 'Figure 2. Overview of the SLAM framework.', 'SLAM', '').summaryTagZh).toContain('方法框架与模块')
  })

  it('retains the full method name in figure and table labels', () => {
    for (const kind of ['figure', 'table']) {
      const meta = inferFigMeta(kind, 'Experimental fixture', 'Gaussian Splatting SLAM: A new approach', '')
      expect(meta.summaryTagZh).toContain('Gaussian Splatting SLAM ·')
    }
  })

  it('boots built-in 4-paper 3DGS fixture and auto-organizes figures, texts, experiments, and draft provenance', async () => {
    const handle = await startScienceLibrariesPreview({
      port: 0,
      builtinOnly: true,
      pollMs: 0,
      allowUnbuiltClient: true,
      modules: previewModules,
    })
    try {
      expect(handle.seeded.mode).toBe('builtin-fixture')
      expect(handle.seeded.importedPapers).toBe(4)
      expect(handle.seeded.importedFigures).toBe(8)

      const autoStatus = await handle.waitForAutoOrganize()
      expect(autoStatus.totalPdfPapers).toBe(4)
      expect(autoStatus.completedPapers).toBe(4)
      expect(autoStatus.failedPapers).toBe(0)

      const htmlRes = await fetch(`${handle.origin}/`)
      expect(htmlRes.status).toBe(200)
      expect(await htmlRes.text()).toContain('Werden-Science')

      const statusRes = await fetch(`${handle.origin}/werden/api/auto-organize/status`)
      expect(statusRes.status).toBe(200)
      const statusJson = (await statusRes.json()) as { status: { completedPapers: number; totalPdfPapers: number } }
      expect(statusJson.status.completedPapers).toBe(4)
      expect(statusJson.status.totalPdfPapers).toBe(4)

      const surfaceRes = await fetch(`${handle.origin}/werden/preview-surface-data`)
      expect(surfaceRes.status).toBe(200)
      const surface = (await surfaceRes.json()) as {
        papers: unknown[]
        materials: Array<{ page?: number; ocrBlocks?: unknown[]; caption: string; captionZh?: string; tableNotes?: { notesOriginal?: string } }>
        textMaterials: Array<{ originalText: string; zhTranslation: string }>
        experiments: unknown[]
        glossaryTerms: unknown[]
        autoOrganize: { completedPapers: number; totalPdfPapers: number }
      }
      expect(surface.papers).toHaveLength(4)
      expect(surface.materials).toHaveLength(8)
      expect(surface.materials.every(m => m.page === undefined && !m.ocrBlocks?.length)).toBe(true)
      expect(surface.materials.every(m => Boolean(m.captionZh && /[\u4e00-\u9fff]/.test(m.captionZh)))).toBe(true)
      expect(surface.materials.some(m => /中文图注|中文表注|Figure from/.test(m.captionZh ?? ''))).toBe(false)
      expect(surface.materials.some(m => m.tableNotes?.notesOriginal?.startsWith('Notes:'))).toBe(true)
      expect(surface.textMaterials.length).toBeGreaterThan(0)
      expect(surface.textMaterials.some(t => /^(?:Fig\.|Table)\s*(?:\d+|[IVX]+)?\.?$/i.test(t.originalText))).toBe(false)
      expect(surface.textMaterials.some(t => t.originalText.startsWith('Fig. 3. PanoSLAM') && t.zhTranslation.includes('PanoSLAM'))).toBe(true)
      expect(surface.textMaterials.every(t => /[\u4e00-\u9fff]/.test(t.zhTranslation) && !t.zhTranslation.includes('未配置翻译模型'))).toBe(true)
      expect(surface.experiments.length).toBeGreaterThan(0)
      expect(surface.glossaryTerms.length).toBeGreaterThanOrEqual(6)
      expect(surface.autoOrganize.completedPapers).toBe(4)

      const draftRes = await fetch(`${handle.origin}/werden/api/writing/drafts/default-draft`)
      expect(draftRes.status).toBe(200)
      const draftJson = (await draftRes.json()) as { sentenceProvenance: unknown[] }
      expect(draftJson.sentenceProvenance.length).toBeGreaterThan(0)

      const schoolsRes = await fetch(`${handle.origin}/werden/api/institutions/schools?q=${encodeURIComponent('清华大学')}`)
      expect(schoolsRes.status).toBe(200)
      await expect(schoolsRes.json()).resolves.toMatchObject({
        available: true,
        schools: [{ schoolId: '清华大学', entryUrl: 'https://webvpn.tsinghua.edu.cn/' }],
      })
    } finally {
      await handle.close()
    }
  }, 60_000)

  it('discovers and organizes a local PDF + BibTeX + _markdown_sources corpus directory', async () => {
    const corpusDir = mkdtempSync(join(tmpdir(), 'werden-local-corpus-test-'))
    try {
      const stem = 'Matsuki - 2024 - Mini 3DGS Corpus Test'
      writeFileSync(join(corpusDir, `${stem}.pdf`), makeVectorPdf('Mini 3DGS Corpus Test'))
      writeFileSync(
        join(corpusDir, 'refs.bib'),
        `@article{matsuki2024,\n  title = {Mini 3DGS Corpus Test},\n  author = {Hidenobu Matsuki and Andrew Davison},\n  year = {2024},\n  eprint = {2401.99999},\n  file = {${stem}.pdf}\n}\n`,
      )
      const mdDir = join(corpusDir, '_markdown_sources')
      mkdirSync(join(mdDir, 'images'), { recursive: true })
      const imgHex = 'abcdef012345.png'
      writeFileSync(join(mdDir, 'images', imgHex), Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'))
      writeFileSync(
        join(mdDir, `${stem}.md`),
        [
          '# Mini 3DGS Corpus Test',
          'We propose an explicit 3D Gaussian Splatting SLAM system for real-time dense indoor tracking and mapping.',
          `![](images/${imgHex})`,
          '(a)',
          'Fig. 1. Architecture of our explicit 3D Gaussian tracking and mapping system.',
          'On Replica, our method achieves 38.10 dB PSNR and 0.49 cm ATE RMSE at 60 fps.',
          'Table 1. Quantitative evaluation on Replica indoor sequences.',
          '<table><tr><td>Method</td><td>PSNR</td></tr><tr><td>Ours</td><td>38.10</td></tr></table>',
        ].join('\n\n'),
      )

      const handle = await startScienceLibrariesPreview({
        port: 0,
        corpusDir,
        pollMs: 0,
        allowUnbuiltClient: true,
        modules: previewModules,
      })
      try {
        expect(handle.seeded.mode).toBe('local-corpus')
        expect(handle.seeded.importedPapers).toBe(1)
        expect(handle.seeded.importedFigures).toBe(2)

        const autoStatus = await handle.waitForAutoOrganize()
        expect(autoStatus.totalPdfPapers).toBe(1)
        expect(autoStatus.completedPapers).toBe(1)
        expect(autoStatus.failedPapers).toBe(0)

        const surface = (await (await fetch(`${handle.origin}/werden/preview-surface-data`)).json()) as {
          papers: Array<{ title: string }>
          materials: Array<{ kind: string; caption: string; captionZh?: string; ocrBlocks?: Array<{ text: string }> }>
          textMaterials: unknown[]
          experiments: unknown[]
        }
        expect(surface.papers[0]?.title).toBe('Mini 3DGS Corpus Test')
        expect(surface.materials).toHaveLength(2)
        expect(surface.materials.some(m => m.caption.startsWith('Fig. 1. Architecture'))).toBe(true)
        expect(surface.materials.some(m => /中文图注|中文表注|Figure from/.test(m.captionZh ?? ''))).toBe(false)
        const tblMat = surface.materials.find(m => m.kind === 'table')
        // This PDF contains only the title. The Markdown sidecar must not fabricate
        // either a screenshot or evenly spaced word boxes for a non-existent table.
        expect(tblMat).toBeDefined()
        expect(tblMat).not.toHaveProperty('imageSrc')
        expect(tblMat?.ocrBlocks ?? []).toEqual([])
        expect(tblMat).not.toHaveProperty('tableHtml')
        expect(surface.textMaterials.length).toBeGreaterThan(0)
        expect(surface.experiments.length).toBeGreaterThan(0)
      } finally {
        await handle.close()
      }
    } finally {
      rmSync(corpusDir, { recursive: true, force: true })
    }
  }, 30_000)

  it('derives from text-only Markdown sidecars while still parsing PDFs without sidecars', async () => {
    const corpusDir = mkdtempSync(join(tmpdir(), 'werden-preview-text-sources-'))
    try {
      const finding = 'On Replica, our method achieves 38.10 dB PSNR and 0.49 cm ATE RMSE at 60 fps.'
      writeFileSync(join(corpusDir, 'Sidecar Paper.pdf'), makeVectorPdf('Sidecar Paper'))
      writeFileSync(join(corpusDir, 'Sidecar Paper.md'), finding)
      writeFileSync(join(corpusDir, 'Raw Paper.pdf'), makeVectorPdf('Raw PDF tracking baseline'))
      const handle = await startScienceLibrariesPreview({ corpusDir, port: 0, pollMs: 0, allowUnbuiltClient: true, modules: previewModules })
      try {
        expect((await handle.waitForAutoOrganize()).completedPapers).toBe(2)
        const ingestRes = await fetch(`${handle.origin}/werden/api/ingest/status`)
        expect(ingestRes.status).toBe(200)
        const { jobs } = await ingestRes.json() as {
          jobs: Array<{ title: string; sourceId: string; extractor: string; parseDone: boolean }>
        }
        const sidecar = jobs.find(job => job.title === 'Sidecar Paper')!
        const raw = jobs.find(job => job.title === 'Raw Paper')!
        expect(sidecar).toMatchObject({ extractor: 'preview-markdown-sidecar', parseDone: true })
        expect(raw).toMatchObject({ parseDone: true })
        expect(raw.extractor).not.toBe(sidecar.extractor)
        const manifest = JSON.parse(readFileSync(join(handle.dataRoot, 'library', 'derived', sidecar.sourceId, 'parse', 'parse-local-002', 'manifest.json'), 'utf8'))
        expect(manifest).toMatchObject({
          paperId: sidecar.sourceId,
          extractor: sidecar.extractor,
          quality: 'text-only',
          sourceSha256: createHash('sha256').update(readFileSync(join(corpusDir, 'Sidecar Paper.pdf'))).digest('hex'),
        })
        const surface = await (await fetch(`${handle.origin}/werden/preview-surface-data`)).json() as {
          textMaterials: Array<{ originalText: string }>
        }
        const texts = surface.textMaterials.map(item => item.originalText)
        expect(texts).toContain(finding)
        expect(texts.some(text => text.includes('Raw PDF tracking baseline'))).toBe(true)
      } finally {
        await handle.close()
      }
    } finally {
      rmSync(corpusDir, { recursive: true, force: true })
    }
  }, 30_000)
})
