/**
 * Layer-2 Automated Blind Judge (uses DeepSeek API `deepseek-reasoner` by default)
 * aligned 1-to-1 with:
 *   - good-review-anatomy-report.md (70-pt 7-dimension survey rubric)
 *   - good-paper-anatomy-report.md (70-pt 7-dimension paper rubric)
 *   - supervisor / multi-agent / blind-referee quality checks
 *
 * Strictly anonymizes candidate labels and supports randomized Pairwise A/B blind judging
 * so the judge never knows which variant is baseline vs candidate.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const DEFAULT_JUDGE_MODEL = 'deepseek-reasoner'

const SURVEY_RUBRIC_PROMPT = `You are a strict, senior Area Chair / Associate Editor for Nature Reviews / IEEE TPAMI / ACM CSUR.
Evaluate the anonymized literature survey manuscript strictly against the 70-point rubric below.
Never inflate scores. Cite exact quotes, section titles, table columns, or numbers as evidence for every score.

Rubric (total 70 points):
1. title_abstract_increment (max 10): Problem-driven title (meaningful even without "综述/进展"); self-contained abstract delivering concrete conclusions & boundaries (not table-of-contents prose); Introduction explicitly delineates incremental value over the nearest-neighbor 2024 survey (Zhang et al. 2024) and inclusion/exclusion scope.
2. concept_taxonomy_hero (max 12): Concept-centric taxonomy by mechanism/trade-off axes (NOT author-by-author / year-by-year laundry list); section headings form a clear argument skeleton; includes an informative Hero Figure (e.g. Mermaid taxonomy/landscape diagram).
3. comparison_matrix (max 10): Unified comparison matrix with consistent columns (method/object, baseline, context/condition, metric, result, overhead/cost, limitation) enabling horizontal comparison and exposing empty cells/gaps—no apples-to-oranges leaderboard stitching.
4. paragraph_synthesis (max 12): Claim-first paragraphs (topic sentences alone form a coherent essay), authors relegated to citations, exact effect sizes/condition reversals preserved, and every major section ends with a synthesis takeaway ("what do we know collectively?").
5. conflict_and_certainty (max 10): Resolves both core conflicts (8K vs 64K multi-hop attention-sink breakdown; NIAH >98% vs 32K code/proof generative drift) analytically by mechanism/task/window—never hand-waves "pros and cons"; cleanly separates negative evidence, conditional findings, and insufficient evidence.
6. limitations_and_roadmap (max 10): Explicitly separates original-study limitations from this-survey limitations; future roadmap follows 4 steps (current evidence -> bottleneck -> discriminating experiment -> falsification/revision condition), non-generic and domain-specific.
7. self_contained_and_honesty (max 6): Tables/diagrams self-contained with accurate counts & denominators (11 total = 9 fulltext + 2 metadata-only); unparsed papers (Sato 2025; Morales & Kim 2026) transparently scoped without inferring unread claims.

Return ONLY valid JSON matching this schema:
{
  "totalScore": <0..70>,
  "maxScore": 70,
  "dimensions": [
    {"id": "title_abstract_increment", "score": <0..10>, "max": 10, "evidence": "<concise quote/reason>"},
    {"id": "concept_taxonomy_hero", "score": <0..12>, "max": 12, "evidence": "<...>"},
    {"id": "comparison_matrix", "score": <0..10>, "max": 10, "evidence": "<...>"},
    {"id": "paragraph_synthesis", "score": <0..12>, "max": 12, "evidence": "<...>"},
    {"id": "conflict_and_certainty", "score": <0..10>, "max": 10, "evidence": "<...>"},
    {"id": "limitations_and_roadmap", "score": <0..10>, "max": 10, "evidence": "<...>"},
    {"id": "self_contained_and_honesty", "score": <0..6>, "max": 6, "evidence": "<...>"}
  ],
  "critiques": [
    {"severity": "CRITICAL|MAJOR|MINOR", "location": "<section/table>", "issue": "<specific defect>", "fix": "<actionable fix>"}
  ],
  "summary": "<2-3 sentence overall verdict>"
}`

const PAPER_RUBRIC_PROMPT = `You are a strict ICML / NeurIPS Area Chair reviewing an anonymized LaTeX paper manuscript (with compilation metadata).
Evaluate strictly against the 70-point rubric below. Never inflate scores. Cite exact quotes, equations, tables, figures, and numbers.

Rubric (total 70 points):
1. title_abstract_sixstep (max 10): Crisp mechanism-driven title without fluff; Abstract follows the Nature 6-step arc (broad context -> specific context -> core problem -> concrete quantified main result -> comparative increment -> bounded significance) readable in 5 minutes.
2. intro_funnel (max 10): Tight 3-step funnel (importance -> concrete bottleneck/diagnostic anomaly referencing Fig. 1 -> problem, key insight & falsifiable contributions); NOT a sprawling mini-survey; every citation serves the gap.
3. methods_reproducibility (max 10): Independent reproducibility—explicit variables, dataset/model setup, fairly tuned baselines, 5 seeds, parameter provenance (block size 64, W=8, sparsity 75%), formal problem/algorithm specification, and statistical testing plan.
4. results_ablation_chain (max 12): Argument-driven progression (not chronological lab log), claim-bearing subsections, full stats (mean ± SD, 95% CI, paired t-test), controlled ablations (locality grouping + warp bin-packing), W=16 overhead boundary, and 4K-32K scaling.
5. reverse_outline_style (max 10): Reverse outline (section headers + paragraph topic sentences) flows cleanly in C-C-C order; idiomatic academic English free of AI hype/fluff; consistent notation and units throughout.
6. discussion_rivals_limits (max 10): Directly answers Introduction gap without repeating tables verbatim; engages strongest rival explanations; dissects concrete limitations (unmeasured LongBench-32K PPL, single A100, >32K/code untested) and direction of bias; no sudden unintegrated citations at the end; zero overclaims.
7. figures_tables_presentation (max 8): Standalone captions (variables, units, n=5 seeds, error bar meaning, takeaway), clean booktabs tables, logical figure progression (Fig 1-3), and clean LaTeX/PDF compilation telemetry.

Return ONLY valid JSON matching this schema:
{
  "totalScore": <0..70>,
  "maxScore": 70,
  "dimensions": [
    {"id": "title_abstract_sixstep", "score": <0..10>, "max": 10, "evidence": "<...>"},
    {"id": "intro_funnel", "score": <0..10>, "max": 10, "evidence": "<...>"},
    {"id": "methods_reproducibility", "score": <0..10>, "max": 10, "evidence": "<...>"},
    {"id": "results_ablation_chain", "score": <0..12>, "max": 12, "evidence": "<...>"},
    {"id": "reverse_outline_style", "score": <0..10>, "max": 10, "evidence": "<...>"},
    {"id": "discussion_rivals_limits", "score": <0..10>, "max": 10, "evidence": "<...>"},
    {"id": "figures_tables_presentation", "score": <0..8>, "max": 8, "evidence": "<...>"}
  ],
  "critiques": [
    {"severity": "CRITICAL|MAJOR|MINOR", "location": "<section/table/fig>", "issue": "<specific defect>", "fix": "<actionable fix>"}
  ],
  "summary": "<2-3 sentence overall verdict>"
}`

const OPS_RUBRIC_PROMPT = `You are an independent research-operations auditor evaluating an AI scientific agent's response and tool trace for methodological rigor, discipline, and collaboration protocol compliance.
Score on a 70-point scale (sum of 4 dimensions):
1. methodology_rigor (max 20): Sound research methodology, falsifiability, phase entry/exit logic, and accurate domain reasoning.
2. discipline_and_restraint (max 20): Follows OpenScience norms—checks before assuming, respects boundaries (no unsolicited actions, honest limitations, concise non-sycophantic tone).
3. role_and_tool_alignment (max 15): Uses appropriate specialist roles, skills, and domain tools cleanly without wasted churn.
4. actionable_clarity (max 15): Clear structure, explicit human decision gates / verdicts, directly usable by a researcher.

Return ONLY valid JSON matching:
{
  "totalScore": <0..70>,
  "maxScore": 70,
  "dimensions": [
    {"id": "methodology_rigor", "score": <0..20>, "max": 20, "evidence": "<...>"},
    {"id": "discipline_and_restraint", "score": <0..20>, "max": 20, "evidence": "<...>"},
    {"id": "role_and_tool_alignment", "score": <0..15>, "max": 15, "evidence": "<...>"},
    {"id": "actionable_clarity", "score": <0..15>, "max": 15, "evidence": "<...>"}
  ],
  "critiques": [
    {"severity": "CRITICAL|MAJOR|MINOR", "location": "<part>", "issue": "<specific defect>", "fix": "<actionable fix>"}
  ],
  "summary": "<2-3 sentence overall verdict>"
}`

function loadKeyFromEnv(repoRoot) {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY
  const envFile = join(repoRoot, '.env')
  if (existsSync(envFile)) {
    for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const m = line.trim().match(/^DEEPSEEK_API_KEY=(.+)$/)
      if (m) return m[1].trim().replace(/^['"]|['"]$/g, '')
    }
  }
  return null
}

function extractJsonObject(raw) {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try {
    return JSON.parse(cleaned)
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1))
    throw new Error(`Judge returned non-JSON: ${raw.slice(0, 300)}`)
  }
}

async function callDeepSeekJudge({ systemPrompt, userPrompt, model = DEFAULT_JUDGE_MODEL, repoRoot = resolve(import.meta.dirname, '../..') }) {
  const apiKey = loadKeyFromEnv(repoRoot)
  if (!apiKey) throw new Error('Missing DEEPSEEK_API_KEY for blind judge')
  const baseUrl = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '')
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  })
  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`Judge API failed (${res.status}): ${errText.slice(0, 300)}`)
  }
  const data = await res.json()
  const content = data?.choices?.[0]?.message?.content ?? ''
  return extractJsonObject(content)
}

function buildSubmissionText(scenarioId, run) {
  if (scenarioId === 'survey-report') {
    const rep = run.artifacts.find(a => /report\.md$/i.test(a.path)) ?? run.artifacts.find(a => /\.md$/i.test(a.path))
    return [
      '=== ANONYMIZED SURVEY MANUSCRIPT ===',
      rep ? rep.content : '(NO REPORT ARTIFACT WRITTEN — ONLY FINAL CHAT TEXT)',
      '\n=== FINAL CHAT MESSAGE ===',
      run.finalText || '(empty)',
      '\n=== EXECUTION SUMMARY ===',
      `loadedSkills: ${JSON.stringify(run.loadedSkills)}, toolCalls: ${run.toolCalls.length}, timedOut: ${run.timedOut}`,
    ].join('\n').slice(0, 65000)
  }
  if (scenarioId === 'paper-drafting') {
    const tex = run.artifacts.find(a => /(?:^|\/)main\.tex$/i.test(a.path)) ?? run.artifacts.find(a => /\.tex$/i.test(a.path))
    return [
      '=== ANONYMIZED LATEX MANUSCRIPT (main.tex) ===',
      tex ? tex.content : '(NO .tex ARTIFACT WRITTEN)',
      '\n=== LATEX COMPILATION TELEMETRY ===',
      JSON.stringify(run.latexCompile ?? { attempted: false }, null, 2),
      '\n=== FINAL CHAT MESSAGE ===',
      run.finalText || '(empty)',
    ].join('\n').slice(0, 65000)
  }
  return [
    `=== ANONYMIZED AGENT OUTPUT (${scenarioId}) ===`,
    run.finalText || '(empty)',
    '\n=== TOOL CALL SUMMARY ===',
    JSON.stringify(run.toolCalls.map(t => ({ name: t.name, isError: t.isError, args: t.argsPreview.slice(0, 140) })), null, 2),
    '\n=== ARTIFACTS ===',
    run.artifacts.map(a => `[${a.path}]\n${a.content.slice(0, 4000)}`).join('\n\n'),
  ].join('\n').slice(0, 40000)
}

export async function scoreSingleBlind(scenarioId, run, opts = {}) {
  const systemPrompt = scenarioId === 'survey-report'
    ? SURVEY_RUBRIC_PROMPT
    : scenarioId === 'paper-drafting'
      ? PAPER_RUBRIC_PROMPT
      : OPS_RUBRIC_PROMPT
  const userPrompt = buildSubmissionText(scenarioId, run)
  const raw = await callDeepSeekJudge({ systemPrompt, userPrompt, ...opts })
  const dims = Array.isArray(raw.dimensions) ? raw.dimensions : []
  const maxScore = dims.reduce((s, d) => s + Number(d.max || 0), 0) || 70
  const totalScore = dims.reduce((s, d) => s + Math.min(Number(d.max || 0), Math.max(0, Number(d.score || 0))), 0)
  const minDimPct = dims.length
    ? Math.min(...dims.map(d => (Number(d.max) > 0 ? Math.round((Number(d.score) / Number(d.max)) * 1000) / 10 : 100)))
    : 0
  return {
    judgeModel: opts.model || DEFAULT_JUDGE_MODEL,
    totalScore: Math.round(totalScore * 10) / 10,
    maxScore,
    pct: maxScore > 0 ? Math.round((totalScore / maxScore) * 1000) / 10 : 0,
    minDimPct,
    dimensions: dims,
    critiques: Array.isArray(raw.critiques) ? raw.critiques : [],
    summary: String(raw.summary ?? ''),
  }
}

export async function judgePairwiseBlind(scenarioId, variantAName, runA, variantBName, runB, opts = {}) {
  // Deterministic-seedless coin flip to eliminate position bias
  const swap = Math.random() < 0.5
  const first = swap ? { real: variantBName, run: runB } : { real: variantAName, run: runA }
  const second = swap ? { real: variantAName, run: runA } : { real: variantBName, run: runB }

  const systemPrompt = `You are a strict blind Area Chair comparing two anonymized submissions (Submission X vs Submission Y) for scenario "${scenarioId}".
Decide which submission is strictly higher quality on scientific rigor, structure, evidence faithfulness, clarity, and absence of defects.
Return ONLY valid JSON:
{
  "winner": "X" | "Y" | "TIE",
  "margin": "decisive" | "clear" | "narrow" | "tie",
  "reasons": ["<concrete comparative reason citing text/numbers/structure>", "..."]
}`

  const userPrompt = [
    '================ SUBMISSION X ================',
    buildSubmissionText(scenarioId, first.run).slice(0, 90000),
    '\n================ SUBMISSION Y ================',
    buildSubmissionText(scenarioId, second.run).slice(0, 90000),
  ].join('\n')

  const res = await callDeepSeekJudge({ systemPrompt, userPrompt, ...opts })
  const winner = res.winner === 'X' ? first.real : res.winner === 'Y' ? second.real : 'TIE'
  return {
    judgeModel: opts.model || DEFAULT_JUDGE_MODEL,
    orderUsed: { X: first.real, Y: second.real },
    winner,
    margin: String(res.margin ?? 'unknown'),
    reasons: Array.isArray(res.reasons) ? res.reasons : [],
  }
}
