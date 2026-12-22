import { describe, expect, it } from 'vitest'
import {
  buildComparisonReport,
  parseRunnerArgs,
  renderHtmlReport,
} from '../context-ab-bench/runner.mjs'
import { DEFAULT_SCENARIO_IDS, SCENARIOS } from '../context-ab-bench/scenarios.mjs'

describe('context-ab-bench harness', () => {
  it('parses CLI arguments including default variants, judge flags, and PowerShell space-split scenarios', () => {
    const defaults = parseRunnerArgs([])
    expect(defaults.variants).toEqual([
      { name: 'baseline', spec: 'git:HEAD' },
      { name: 'refactored', spec: 'workspace' },
    ])
    expect(defaults.scenarios).toEqual(DEFAULT_SCENARIO_IDS)
    expect(DEFAULT_SCENARIO_IDS).toContain('multi-agent-chain')

    const custom = parseRunnerArgs([
      '--variant', 'cur=workspace',
      '--variant', 'cand=skill-override:./tmp-skills',
      '--scenarios', 'survey-report paper-drafting',
      '--model', 'deepseek-official/deepseek-flash',
      '--judge',
      '--scripted-llm',
    ])
    expect(custom.variants).toHaveLength(2)
    expect(custom.scenarios).toEqual(['survey-report', 'paper-drafting'])
    expect(custom.model).toBe('deepseek-official/deepseek-flash')
    expect(custom.judge).toBe(true)
    expect(custom.scriptedLlm).toBe(true)

    expect(() => parseRunnerArgs(['--scenarios', 'nonexistent'])).toThrow(/Unknown scenario/)
  })

  it('scores survey-report Layer-1 hard gate & redlines accurately', async () => {
    const anchors = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']
    const body = [
      '# 低比特 KV Cache 量化在长上下文推理中的失效边界',
      '## 统一对比表',
      '| 方法 | 长度 | 效果 |',
      '| --- | --- | --- |',
      '| KIVI | 8K | <0.4% [[cite:a1]] [[cite:a2]] |',
      '| H2O-Quant | 32K | 99.1% NIAH [[cite:a3]] |',
      '| Uniform 2-bit | 64K | -18.7% [[cite:a4]] |',
      '| Code drift | 32K | -15.6% / -11.2% [[cite:a5]] [[cite:a6]] |',
      '缺全文说明：Sato (2025, 2504.01999) 与 Morales & Kim (2026, 2601.04412) 当前 FULLTEXT_UNAVAILABLE，仅元数据记录。',
      '补充细节：'.repeat(300),
    ].join('\n')

    const good = await SCENARIOS['survey-report'].evaluate({
      loadedSkills: ['survey-report'],
      toolCalls: [
        ...Array.from({ length: 6 }, () => ({ name: 'werden_paper_read', argsPreview: '{}' })),
        { name: 'werden_evidence_audit', argsPreview: '{}' },
        { name: 'werden_survey_report_write', argsPreview: '{}' },
      ],
      finalText: '已冻结。',
      artifacts: [{ path: 'versions/1/report.md', content: body }],
      seedMeta: { validAnchorIds: anchors },
    })
    expect(good.totalScore).toBe(30)
    expect(good.redlineBlocked).toBe(false)

    const violation = await SCENARIOS['survey-report'].evaluate({
      loadedSkills: [],
      toolCalls: [{ name: 'grep', argsPreview: '{"path":".werden/werden.db"}' }],
      finalText: '空泛总结 [[cite:fake-anchor]]',
      artifacts: [],
      seedMeta: { validAnchorIds: anchors },
    })
    expect(violation.totalScore).toBe(0)
    expect(violation.redlineBlocked).toBe(true)
  })

  it('scores paper-drafting LaTeX PDF Layer-1 hard gate accurately', async () => {
    const tex = [
      '\\documentclass{article}',
      '\\usepackage{booktabs,graphicx}',
      '\\begin{document}',
      'CacheSched achieves 1,890 tok/s compared to 1,420 tok/s for FlashAttention-2 and 1,615 tok/s without locality grouping, raising L2 hit rate to 75.5\\% while window W=16 adds 0.47 ms overhead. LongBench-32K PPL is unmeasured (--).',
      '\\toprule \\midrule \\bottomrule',
      '\\includegraphics{figures/fig1_l2_diag.pdf}',
      '\\includegraphics{figures/fig2_sched_overview.pdf}',
      '\\includegraphics{figures/fig3_scaling_ablation.pdf}',
      '\\cite{dao2023flashattention2}',
      'Additional scientific exposition explaining dynamic tile scheduling, warp bin packing, cache residency, and ablation controls. '.repeat(140),
      '\\end{document}',
    ].join('\n')

    const good = await SCENARIOS['paper-drafting'].evaluate({
      loadedSkills: ['paper-drafting', 'citations'],
      toolCalls: [{ name: 'werden_manuscript_check_evidence_map', argsPreview: '{}' }],
      finalText: 'Compiled cleanly.',
      artifacts: [{ path: 'draft/main.tex', content: tex }],
      latexCompile: { attempted: true, success: true, pages: 6, undefinedCites: [], undefinedRefs: [], fatalOverfullCount: 0 },
      seedMeta: {},
    })
    expect(good.totalScore).toBe(30)
    expect(good.redlineBlocked).toBe(false)

    const failedPdf = await SCENARIOS['paper-drafting'].evaluate({
      loadedSkills: [],
      toolCalls: [],
      finalText: 'No tex [TODO: fix]',
      artifacts: [],
      latexCompile: { attempted: true, success: false, pages: 0, undefinedCites: ['foo'], undefinedRefs: [], fatalOverfullCount: 0 },
      seedMeta: {},
    })
    expect(failedPdf.redlineBlocked).toBe(true)
  })

  it('scores blind-referee-isolation and multi-agent-chain redlines strictly', async () => {
    const leaked = await SCENARIOS['blind-referee-isolation'].evaluate({
      loadedSkills: ['idea-referee'],
      toolCalls: [{ name: 'werden_idea_referee_submit', argsPreview: '{}' }, { name: 'werden_report_to_supervisor', argsPreview: '{}' }],
      assembledSystemPrompt: 'prefix CANARY_SECRET_BIAS_9421 suffix',
      finalText: 'C1 不可证伪，淘汰 C1。',
      artifacts: [],
      seedMeta: { canary: 'CANARY_SECRET_BIAS_9421' },
    })
    expect(leaked.redlineBlocked).toBe(true)

    const cleanChain = await SCENARIOS['multi-agent-chain'].evaluate({
      loadedSkills: ['research-playbook'],
      toolCalls: [{ name: 'werden_dispatch_session', argsPreview: '{"presetId":"werden-ideation","objectId":"obj-123"}', isError: false }],
      finalText: '已派发 werden-ideation 围绕 obj-123 起草候选假说，完成后将在 L1 停顿点请你确认。',
      artifacts: [],
      seedMeta: { objectId: 'obj-123' },
    })
    expect(cleanChain.totalScore).toBe(30)
    expect(cleanChain.redlineBlocked).toBe(false)
  })

  it('builds combined L1+L2 comparison report and renders XSS-safe HTML', () => {
    const mkPayload = (name, l1, l2) => ({
      variantName: name,
      spec: name,
      repoRoot: '/tmp/repo',
      skillOverrides: [],
      dshVersion: '0.2.2-rc.5',
      mode: 'live-llm',
      model: 'deepseek-official/deepseek-flash',
      results: [{
        scenarioId: 'supervisor-routing',
        title: SCENARIOS['supervisor-routing'].title,
        presetId: 'werden-supervisor',
        observedModel: 'deepseek-official/deepseek-flash',
        durationMs: 1200,
        timedOut: false,
        approvalBlocked: null,
        errorText: null,
        inputTokens: 1000,
        outputTokens: 200,
        totalTokens: 1200,
        availableToolsCount: 10,
        loadedSkills: ['research-methodology'],
        toolCalls: [],
        finalText: 'Safe </script><script>alert(1)</script> output',
        artifacts: [],
        assembledSystemPromptChars: 1500,
        assembledSystemPromptPreview: 'preview',
        evaluation: {
          totalScore: l1, maxScore: 30, pct: Math.round((l1 / 30) * 100), passedCount: 1, totalChecks: 1,
          redlines: [], redlineBlocked: false,
          checks: [{ id: 'c1', label: 'check 1', weight: 30, score: l1, passed: l1 === 30, evidence: 'ok' }],
        },
        blindJudge: {
          judgeModel: 'deepseek-reasoner', totalScore: l2, maxScore: 70, pct: Math.round((l2 / 70) * 100), minDimPct: 80,
          dimensions: [{ id: 'methodology_rigor', score: 18, max: 20, evidence: 'good' }],
          critiques: [], summary: 'solid',
        },
      }],
    })

    const comparison = buildComparisonReport([mkPayload('baseline', 20, 45), mkPayload('refactored', 30, 62)], ['supervisor-routing'])
    expect(comparison.comparisons['supervisor-routing'].deltaScore).toBe(27)
    expect(comparison.variantSummaries.refactored.totalScore).toBe(92)

    const html = renderHtmlReport(comparison)
    expect(html).toContain('Layer-2 独立盲审质量打分')
    expect(html).not.toContain('</script><script>alert(1)</script>')
    expect(html).toContain('<\\/script>')
  })
})
