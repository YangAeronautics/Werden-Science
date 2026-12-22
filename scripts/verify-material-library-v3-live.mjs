#!/usr/bin/env node
/**
 * Live end-to-end verification script for Material Library V3 & Experiment Library V2+.
 * Never hardcodes API keys or fakes success:
 *   - exit 0: all 4 live chains passed against real configured global LLM
 *   - exit 2: EXTERNAL_REQUIRED (no real global LLM / credentials configured)
 *   - exit 1: one or more live chains failed
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))

async function loadWorkspaceModule(pkgRel) {
  const built = join(repoRoot, pkgRel, 'lib', 'index.js')
  const src = join(repoRoot, pkgRel, 'src', 'index.ts')
  const target = existsSync(built) ? built : src
  return import(pathToFileURL(target).href)
}

function summarizeText(text, maxLen = 140) {
  const clean = String(text ?? '').replace(/\s+/gu, ' ').trim()
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean
}

async function runChain(id, title, fn) {
  const started = Date.now()
  try {
    const detail = await fn()
    return {
      id,
      title,
      status: 'PASS',
      durationMs: Date.now() - started,
      ...detail,
    }
  } catch (err) {
    return {
      id,
      title,
      status: 'FAIL',
      durationMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

async function main() {
  const workspaceMod = await loadWorkspaceModule('packages/core/workspace')
  const literatureMod = await loadWorkspaceModule('packages/literature/core')

  const {
    resolveGlobalResearchLlm,
    retrieveFigureContextSnippets,
    enrichDerivedFigures,
    defineGlossaryTermWithGlobalLlm,
    answerPaperFigureQuestion,
    runExperimentV2Pipeline,
  } = literatureMod

  const ctx = new Context()
  const probeText = await resolveGlobalResearchLlm(ctx, { requiresVision: false })
  const probeVision = await resolveGlobalResearchLlm(ctx, { requiresVision: true })

  if (!probeText.ok && !probeVision.ok) {
    const report = {
      status: 'EXTERNAL_REQUIRED',
      reason: probeText.code || 'NO_MODEL_CONFIGURED',
      guidanceZh: probeText.guidanceZh || '未检测到真实全局大模型配置或 API 凭据，请先配置后复跑。',
      textProbe: { ok: probeText.ok, code: probeText.code, capabilityReason: probeText.capabilityReason },
      visionProbe: { ok: probeVision.ok, code: probeVision.code, capabilityReason: probeVision.capabilityReason },
      chains: [],
    }
    console.log(JSON.stringify(report, null, 2))
    process.exitCode = 2
    return
  }

  const baseTemp = process.env.TEMP || process.env.TMP || tmpdir()
  const dataRoot = mkdtempSync(join(baseTemp, 'werden-v3-live-'))
  const controller = new AbortController()
  const signal = controller.signal

  try {
    await ctx.plugin(workspaceMod, { dataRoot }).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 'live-t1', slug: 'live-v3', title: 'Live V3 Verification', phase: 'experimenting', updatedAt: Date.now() })

    const paper = ws.paperCatalog.import(
      {
        source: 'crossref',
        sourceId: '10.1000/live-v3-verify',
        title: 'Adaptive Thermal Control for Hypersonic Vehicles: Benchmark Study',
        authors: ['Zhang', 'Li'],
        year: 2025,
        doi: '10.1000/live-v3-verify',
        arxiv: null,
        pmid: null,
        url: 'https://doi.org/10.1000/live-v3-verify',
      },
      'live-t1',
    )

    const tableHtml = [
      'Table 1. Quantitative ablation and benchmark comparison on Replica.',
      '<table>',
      '  <tr><th rowspan="2">Method</th><th colspan="2">Replica</th><th rowspan="2">FPS</th></tr>',
      '  <tr><th>PSNR</th><th>ATE RMSE (cm)</th></tr>',
      '  <tr><td>BaselineNet</td><td>31.40</td><td>1.25</td><td>42</td></tr>',
      '  <tr><td>AdaptiveCtrl</td><td>35.80</td><td>0.48</td><td>88</td></tr>',
      '</table>',
    ].join('\n')

    ws.evidence.saveParse({
      paperId: paper.paperId,
      parseId: 'live-parse-1',
      quality: 'layout',
      blocks: [
        { kind: 'text', page: 2, bbox: null, text: '3. Method' },
        { kind: 'text', page: 2, bbox: null, text: 'As illustrated in Fig. 1, AdaptiveCtrl couples a dual-loop thermal estimator with a sparse feedback controller (lr=1e-3, 1x RTX 4090).' },
        { kind: 'text', page: 4, bbox: null, text: '4. Experiments' },
        { kind: 'text', page: 4, bbox: null, text: 'We evaluate PSNR as the per-scene average on the 8-scene Replica RGB-D split using the official evaluation script.' },
        { kind: 'table', page: 5, bbox: null, text: tableHtml },
        { kind: 'text', page: 8, bbox: null, text: 'References' },
        { kind: 'text', page: 8, bbox: null, text: 'LegacyRef reports PSNR = 99.9 dB on Replica.' },
      ],
    })

    const savedSentences = ws.textLibrary.saveSentences('live-parse-1', 'live-chk-1', [
      { sentenceId: 'ls-1', paperId: paper.paperId, parseId: 'live-parse-1', documentChecksum: 'live-chk-1', blockId: 'b1', page: 2, rects: null, charStart: 0, charEnd: 9, originalText: '3. Method', mappingMethod: 'intl-segmenter' },
      { sentenceId: 'ls-2', paperId: paper.paperId, parseId: 'live-parse-1', documentChecksum: 'live-chk-1', blockId: 'b2', page: 2, rects: null, charStart: 20, charEnd: 150, originalText: 'As illustrated in Fig. 1, AdaptiveCtrl couples a dual-loop thermal estimator with a sparse feedback controller (lr=1e-3, 1x RTX 4090).', mappingMethod: 'intl-segmenter' },
      { sentenceId: 'ls-3', paperId: paper.paperId, parseId: 'live-parse-1', documentChecksum: 'live-chk-1', blockId: 'b3', page: 4, rects: null, charStart: 160, charEnd: 174, originalText: '4. Experiments', mappingMethod: 'intl-segmenter' },
      { sentenceId: 'ls-4', paperId: paper.paperId, parseId: 'live-parse-1', documentChecksum: 'live-chk-1', blockId: 'b4', page: 4, rects: null, charStart: 180, charEnd: 295, originalText: 'We evaluate PSNR as the per-scene average on the 8-scene Replica RGB-D split using the official evaluation script.', mappingMethod: 'intl-segmenter' },
      { sentenceId: 'ls-5', paperId: paper.paperId, parseId: 'live-parse-1', documentChecksum: 'live-chk-1', blockId: 'b6', page: 8, rects: null, charStart: 320, charEnd: 330, originalText: 'References', mappingMethod: 'intl-segmenter' },
      { sentenceId: 'ls-6', paperId: paper.paperId, parseId: 'live-parse-1', documentChecksum: 'live-chk-1', blockId: 'b7', page: 8, rects: null, charStart: 340, charEnd: 384, originalText: 'LegacyRef reports PSNR = 99.9 dB on Replica.', mappingMethod: 'intl-segmenter' },
    ])

    const savedMats = ws.evidence.materialsForParse('live-parse-1')
    const figAnchor = savedMats[1] ?? savedMats[0]
    const figMat = ws.materialGallery.upsertParsedFigure({
      materialId: figAnchor.materialId,
      anchorId: figAnchor.anchorId,
      paperId: paper.paperId,
      parseId: 'live-parse-1',
      kind: 'figure',
      page: 2,
      bbox: null,
      title: 'Fig. 1. Overall architecture of AdaptiveCtrl.',
      caption: 'Fig. 1. Overall architecture of AdaptiveCtrl coupling dual-loop thermal estimation and sparse feedback control.',
      paperType: 'method',
      figureTaxonomy: 'architecture',
      summaryTagZh: 'AdaptiveCtrl 双环架构',
      summaryTitleZh: 'AdaptiveCtrl 双环架构',
      ocrBlocks: [{ id: 'o1', text: 'Thermal Estimator', bbox: [100, 100, 300, 180] }],
    })

    const chains = []

    // Chain A: Figure dynamic interpretation with body context snippets
    chains.push(
      await runChain('chain_a_figure_context_analysis', '带正文引用上下文的图表动态解读', async () => {
        const snippets = retrieveFigureContextSnippets({
          caption: figMat.caption,
          kind: figMat.kind,
          sentences: savedSentences,
        })
        if (snippets.length === 0) throw new Error('未能召回引用 Fig. 1 的正文段落')
        const enriched = await enrichDerivedFigures({
          ctx,
          paperTitle: paper.title,
          figures: [figMat],
          images: new Map(),
          paperSentences: savedSentences,
          options: { ctx },
          signal,
        })
        const first = enriched[0]
        if (!first?.summaryTitleZh && !first?.summaryTagZh) throw new Error('模型未返回中文总概括')
        if (!first?.analysisModel) throw new Error('未透出实际调用模型名 analysisModel')
        if (first.analysisState === 'failed' || first.analysisState === 'unconfigured') {
          throw new Error(`图表解读失败：state=${first.analysisState}, error=${first.analysisError ?? 'unknown'}`)
        }
        if (first.deepExplanation?.summaryZh?.includes('三维高斯基元')) {
          throw new Error('非 3DGS 论文出现硬编码三维高斯基元污染')
        }
        return {
          activeModel: first.analysisModel,
          analysisState: first.analysisState,
          purposePrimary: first.purposePrimary,
          excerpt: summarizeText(first.deepExplanation?.summaryZh || first.summaryTitleZh || first.summaryTagZh),
        }
      }),
    )

    // Chain B: Global AI glossary definition (no boilerplate)
    chains.push(
      await runChain('chain_b_glossary_define', '划词通用术语 AI 释义与入库', async () => {
        const def = await defineGlossaryTermWithGlobalLlm({ ctx, term: 'PSNR', options: { ctx }, signal })
        if (!def.zhExplanation || def.zhExplanation.includes('该术语用于指代文中对应的核心模块')) {
          throw new Error('术语释义为空或退化为旧套话模板')
        }
        ws.glossary.upsert({
          canonicalTerm: 'PSNR',
          zhShortTitle: def.zhShortTitle,
          zhExplanation: def.zhExplanation,
          sourceType: 'ai_global',
          ...(def.englishFullName ? { englishFullName: def.englishFullName } : {}),
          ...(def.formula ? { formula: def.formula } : {}),
          ...(def.sourceLabel ? { sourceLabel: def.sourceLabel } : {}),
        })
        return {
          activeModel: def.activeModel,
          fallbackUsed: def.fallbackUsed,
          zhShortTitle: def.zhShortTitle,
          englishFullName: def.englishFullName ?? '',
          excerpt: summarizeText(def.zhExplanation),
        }
      }),
    )

    // Chain C: Paper-wide cross-figure continuous dialogue
    chains.push(
      await runChain('chain_c_paper_dialogue', '同篇论文跨图连续对话', async () => {
        const q1 = '请简述图 1 的核心控制结构。'
        const r1 = await answerPaperFigureQuestion({
          ctx,
          material: figMat,
          question: q1,
          history: [],
          options: { ctx },
          signal,
        })
        if (!r1.answer || (r1.degraded && r1.reason !== 'TEXT_ONLY_QA')) throw new Error(`第 1 轮对话失败或降级：${r1.reason}`)
        const history = [
          { turnId: 't1-u', paperId: paper.paperId, role: 'user', content: q1, materialId: figMat.materialId, figureLabel: 'Fig. 1', createdAt: 1 },
          { turnId: 't1-a', paperId: paper.paperId, role: 'assistant', content: r1.answer, materialId: figMat.materialId, figureLabel: 'Fig. 1', createdAt: 2 },
        ]
        const r2 = await answerPaperFigureQuestion({
          ctx,
          material: { ...figMat, title: 'Table 1', caption: 'Table 1. Quantitative results on Replica.' },
          question: '结合上一轮讨论，这个设计在 Table 1 里主要提升了哪类指标？若表中未体现请直说。',
          history,
          options: { ctx },
          signal,
        })
        if (!r2.answer || (r2.degraded && r2.reason !== 'TEXT_ONLY_QA')) throw new Error(`第 2 轮跨图对话失败或降级：${r2.reason}`)
        return {
          activeModel: r2.activeModel,
          fallbackUsed: r2.fallbackUsed,
          degraded: r2.degraded,
          ...(r2.reason ? { reason: r2.reason } : {}),
          excerpt: summarizeText(r2.answer),
        }
      }),
    )

    // Chain D: Experiment V2+ table + method + condition + derivation extraction
    chains.push(
      await runChain('chain_d_experiment_v2_pipeline', '真实表格与实验方法/条件/口径抽取', async () => {
        const exp = await runExperimentV2Pipeline({
          ctx,
          ws,
          store: ws.experimentV2,
          paperId: paper.paperId,
          parseId: 'live-parse-1',
          signal,
        })
        if (exp.extractionMode !== 'llm' || exp.degraded) {
          throw new Error(`期望真实 LLM 模式，实际=${exp.extractionMode}, reason=${exp.degradedReason ?? ''}`)
        }
        if (exp.tablesSaved < 1 || exp.metricsSaved < 2) {
          throw new Error(`落库数量不足：tables=${exp.tablesSaved}, metrics=${exp.metricsSaved}`)
        }
        if (exp.metrics.some(m => m.rawValue === 99.9)) {
          throw new Error('References 章节中的假数字 99.9 泄漏入库')
        }
        return {
          activeModel: exp.activeModel ?? probeText.activeModel,
          provider: exp.provider ?? probeText.provider,
          tablesSaved: exp.tablesSaved,
          methodsSaved: exp.methodsSaved,
          metricsSaved: exp.metricsSaved,
          excerpt: summarizeText(exp.methods.map(m => `${m.name}: ${m.archSummaryZh || m.profileLevel}`).join(' | ')),
        }
      }),
    )

    const allPassed = chains.every(c => c.status === 'PASS')
    console.log(JSON.stringify({ status: allPassed ? 'PASS' : 'FAIL', chains }, null, 2))
    process.exitCode = allPassed ? 0 : 1
  } finally {
    await ctx.fiber.dispose()
    rmSync(dataRoot, { recursive: true, force: true })
  }
}

await main()
