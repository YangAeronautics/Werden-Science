#!/usr/bin/env node
/**
 * Real-DSH Context & Skill A/B Benchmark Runner.
 *
 * Examples:
 *   # Compare pre-refactor git:HEAD vs current working tree across all 4 scenarios:
 *   pnpm run bench:context-ab
 *
 *   # Fast iteration on survey-report & paper-drafting with a candidate skill folder (no rebuild!):
 *   pnpm run bench:context-ab -- \
 *     --variant current=workspace \
 *     --variant candidate=skill-override:./my-candidate-skills \
 *     --scenarios survey-report,paper-drafting
 *
 *   # Offline plumbing check without API calls:
 *   pnpm run bench:context-ab -- --variant a=workspace --variant b=workspace --scripted-llm
 */

import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_DSH_RELEASE } from '../agent-ecosystem-lab-core.mjs'
import { DEFAULT_JUDGE_MODEL, judgePairwiseBlind, scoreSingleBlind } from './blind-judge.mjs'
import { DEFAULT_SCENARIO_IDS, SCENARIOS } from './scenarios.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '../..')

export const DEFAULT_AB_MODEL = 'deepseek-official/deepseek-flash'

export function parseRunnerArgs(argv) {
  const variants = []
  const out = {
    variants,
    scenarios: [...DEFAULT_SCENARIO_IDS],
    model: DEFAULT_AB_MODEL,
    timeoutMs: 300_000,
    outDir: null,
    dshInstall: null,
    release: process.env.WERDEN_SMOKE_RELEASE ?? DEFAULT_DSH_RELEASE,
    scriptedLlm: false,
    judge: false,
    judgeModel: DEFAULT_JUDGE_MODEL,
    serve: false,
    port: 4181,
    help: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--help' || a === '-h') out.help = true
    else if (a === '--variant' && argv[i + 1]) {
      const raw = argv[++i]
      const eq = raw.indexOf('=')
      if (eq <= 0) throw new Error(`Invalid --variant "${raw}"; expected <name>=<spec>`)
      variants.push({ name: raw.slice(0, eq).trim(), spec: raw.slice(eq + 1).trim() })
    } else if (a === '--scenarios' && argv[i + 1]) {
      out.scenarios = argv[++i].split(/[,\s]+/).map(s => s.trim()).filter(Boolean)
    } else if (a === '--model' && argv[i + 1]) out.model = argv[++i]
    else if (a === '--timeout-ms' && argv[i + 1]) out.timeoutMs = Number(argv[++i])
    else if (a === '--out-dir' && argv[i + 1]) out.outDir = resolve(argv[++i])
    else if (a === '--dsh-install' && argv[i + 1]) out.dshInstall = resolve(argv[++i])
    else if (a === '--release' && argv[i + 1]) out.release = argv[++i]
    else if (a === '--scripted-llm') out.scriptedLlm = true
    else if (a === '--judge') out.judge = true
    else if (a === '--judge-model' && argv[i + 1]) { out.judge = true; out.judgeModel = argv[++i] }
    else if (a === '--serve') out.serve = true
    else if (a === '--port' && argv[i + 1]) out.port = Number(argv[++i])
  }
  if (!variants.length) {
    variants.push(
      { name: 'baseline', spec: 'git:HEAD' },
      { name: 'refactored', spec: 'workspace' },
    )
  }
  for (const sc of out.scenarios) {
    if (!SCENARIOS[sc]) throw new Error(`Unknown scenario "${sc}". Available: ${DEFAULT_SCENARIO_IDS.join(', ')}`)
  }
  return out
}

function runSyncOrThrow(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(cmd),
    ...opts,
  })
  if (res.error) throw res.error
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(' ')}`)
  }
}

function ensureGitWorktreeBuilt(ref) {
  const rev = spawnSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
  if (rev.status !== 0) throw new Error(`Unable to resolve git ref "${ref}": ${rev.stderr}`)
  const fullSha = rev.stdout.trim()
  const shortSha = fullSha.slice(0, 10)
  const cacheRoot = join(tmpdir(), 'werden-ab-worktrees')
  mkdirSync(cacheRoot, { recursive: true })
  const wtDir = join(cacheRoot, shortSha)
  const builtMarker = join(wtDir, '.ab-built')

  if (!existsSync(wtDir)) {
    console.error(`[ab-runner] creating cached detached worktree for ${ref} (${shortSha}) at ${wtDir} ...`)
    runSyncOrThrow('git', ['worktree', 'add', '--detach', wtDir, fullSha], { cwd: REPO_ROOT })
  }
  if (!existsSync(builtMarker)) {
    console.error(`[ab-runner] installing & building cached worktree ${shortSha} (one-time per commit)...`)
    const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
    const installRes = spawnSync(pnpmCmd, ['install', '--prefer-offline', '--frozen-lockfile'], {
      cwd: wtDir,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    })
    if (installRes.status !== 0) {
      runSyncOrThrow(pnpmCmd, ['install', '--prefer-offline'], { cwd: wtDir, shell: process.platform === 'win32' })
    }
    runSyncOrThrow(pnpmCmd, ['run', 'build'], { cwd: wtDir, shell: process.platform === 'win32' })
    writeFileSync(builtMarker, `${fullSha}\n${new Date().toISOString()}\n`, 'utf8')
  } else {
    console.error(`[ab-runner] reusing pre-built cached worktree ${shortSha} at ${wtDir}`)
  }
  return { repoRoot: wtDir, skillOverrideDir: null, resolvedSpec: `git:${ref} (${shortSha})` }
}

export function resolveVariantSpec(spec) {
  if (spec === 'workspace') {
    return { repoRoot: REPO_ROOT, skillOverrideDir: null, resolvedSpec: 'workspace' }
  }
  if (spec.startsWith('git:')) {
    return ensureGitWorktreeBuilt(spec.slice(4))
  }
  if (spec.startsWith('dir:')) {
    const dir = resolve(spec.slice(4))
    if (!existsSync(dir)) throw new Error(`Variant directory not found: ${dir}`)
    return { repoRoot: dir, skillOverrideDir: null, resolvedSpec: `dir:${dir}` }
  }
  if (spec.startsWith('skill-override:')) {
    const ov = resolve(spec.slice('skill-override:'.length))
    if (!existsSync(ov)) throw new Error(`Skill override directory not found: ${ov}`)
    return { repoRoot: REPO_ROOT, skillOverrideDir: ov, resolvedSpec: `skill-override:${ov}` }
  }
  if (spec.startsWith('json:')) {
    const file = resolve(spec.slice('json:'.length))
    if (!existsSync(file)) throw new Error(`Saved variant JSON not found: ${file}`)
    return { savedJsonFile: file, resolvedSpec: `json:${file}` }
  }
  throw new Error(`Unsupported variant spec "${spec}". Use workspace | git:<ref> | dir:<path> | skill-override:<path> | json:<file>`)
}

function runWorker({ variantName, repoRoot, skillOverrideDir, scenarios, outFile, artifactsDir, timeoutMs, dshInstall, release, model, scriptedLlm }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const args = [
      join(HERE, 'worker.mjs'),
      '--name', variantName,
      '--repo', repoRoot,
      '--scenarios', scenarios.join(','),
      '--out', outFile,
      '--timeout-ms', String(timeoutMs),
      '--release', release,
    ]
    if (artifactsDir) args.push('--artifacts-dir', artifactsDir)
    if (skillOverrideDir) args.push('--skill-override', skillOverrideDir)
    if (dshInstall) args.push('--dsh-install', dshInstall)
    if (model) args.push('--model', model)
    if (scriptedLlm) args.push('--scripted-llm')

    const child = spawn(process.execPath, args, {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      env: process.env,
    })
    child.on('error', rejectPromise)
    child.on('exit', code => {
      if (code === 0) resolvePromise()
      else rejectPromise(new Error(`Worker "${variantName}" exited with code ${code}`))
    })
  })
}

export function buildComparisonReport(variantPayloads, scenarioIds, pairwiseByScenario = {}) {
  const variantSummaries = {}
  for (const v of variantPayloads) {
    let totalScore = 0
    let maxScore = 0
    let l1Score = 0
    let l1Max = 0
    let l2Score = 0
    let l2Max = 0
    let redlineCount = 0
    let totalDurationMs = 0
    let totalTokens = 0
    let totalToolCalls = 0
    const models = new Set()
    for (const r of v.results) {
      l1Score += r.evaluation.totalScore
      l1Max += r.evaluation.maxScore
      if (r.evaluation.redlineBlocked) redlineCount++
      if (r.blindJudge) {
        l2Score += r.blindJudge.totalScore
        l2Max += r.blindJudge.maxScore
      }
      totalScore += r.evaluation.totalScore + (r.blindJudge?.totalScore ?? 0)
      maxScore += r.evaluation.maxScore + (r.blindJudge?.maxScore ?? 0)
      totalDurationMs += r.durationMs
      totalTokens += r.totalTokens
      totalToolCalls += r.toolCalls.length
      if (r.observedModel) models.add(r.observedModel)
    }
    variantSummaries[v.variantName] = {
      totalScore: Math.round(totalScore * 10) / 10,
      maxScore,
      l1Score,
      l1Max,
      l2Score: Math.round(l2Score * 10) / 10,
      l2Max,
      redlineCount,
      avgPct: maxScore > 0 ? Math.round((totalScore / maxScore) * 1000) / 10 : 0,
      totalDurationMs,
      totalTokens,
      totalToolCalls,
      models: [...models],
    }
  }

  const comparisons = {}
  for (const scId of scenarioIds) {
    const byVariant = {}
    for (const v of variantPayloads) {
      const hit = v.results.find(r => r.scenarioId === scId)
      if (hit) byVariant[v.variantName] = hit
    }
    const baseName = variantPayloads[0]?.variantName
    const candName = variantPayloads[1]?.variantName
    const baseRun = baseName ? byVariant[baseName] : null
    const candRun = candName ? byVariant[candName] : null
    const baseScore = (baseRun?.evaluation?.totalScore ?? 0) + (baseRun?.blindJudge?.totalScore ?? 0)
    const candScore = (candRun?.evaluation?.totalScore ?? 0) + (candRun?.blindJudge?.totalScore ?? 0)
    comparisons[scId] = {
      scenarioId: scId,
      title: SCENARIOS[scId]?.title ?? scId,
      byVariant,
      pairwise: pairwiseByScenario[scId] ?? null,
      deltaScore: variantPayloads.length >= 2 ? Math.round((candScore - baseScore) * 10) / 10 : null,
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    mode: variantPayloads[0]?.mode ?? 'unknown',
    dshVersion: variantPayloads[0]?.dshVersion ?? 'unknown',
    scenarioIds,
    variants: variantPayloads.map(v => ({
      variantName: v.variantName,
      spec: v.spec,
      repoRoot: v.repoRoot,
      skillOverrides: v.skillOverrides ?? [],
      model: v.model,
    })),
    variantSummaries,
    comparisons,
  }
}

export function renderHtmlReport(comparisonReport) {
  const tpl = readFileSync(join(HERE, 'report-template.html'), 'utf8')
  const safeJson = JSON.stringify(comparisonReport).replaceAll('</script>', '<\\/script>')
  return tpl.replace('__AB_REPORT_JSON__', safeJson)
}

function printConsoleSummary(report, htmlPath) {
  console.log('\n====================================================================')
  console.log(`Werden-Science Context & Skill A/B Benchmark (${report.mode} · DSH ${report.dshVersion})`)
  console.log('====================================================================')
  for (const v of report.variants) {
    const s = report.variantSummaries[v.variantName]
    console.log(
      `  [${v.variantName}] ${s.totalScore}/${s.maxScore} (${s.avgPct}%) | ${(s.totalDurationMs / 1000).toFixed(1)}s | ${s.totalTokens} tok | ${s.totalToolCalls} tools | ${v.spec}`,
    )
  }
  console.log('--------------------------------------------------------------------')
  for (const scId of report.scenarioIds) {
    const c = report.comparisons[scId]
    const parts = report.variants.map(v => {
      const r = c.byVariant[v.variantName]
      return `${v.variantName}=${r.evaluation.totalScore}/${r.evaluation.maxScore} (skills:${r.loadedSkills.join('+') || 'none'})`
    })
    const deltaStr = c.deltaScore === null ? '' : ` | delta=${c.deltaScore >= 0 ? '+' : ''}${c.deltaScore}`
    console.log(`  ${scId.padEnd(24)} ${parts.join('  vs  ')}${deltaStr}`)
  }
  console.log('--------------------------------------------------------------------')
  console.log(`HTML Report: ${htmlPath}`)
  console.log('====================================================================\n')
}

async function main() {
  const args = parseRunnerArgs(process.argv.slice(2))
  if (args.help) {
    console.log(`Usage: pnpm run bench:context-ab -- [options]
Options:
  --variant <name>=<spec>   Repeatable. Spec: workspace | git:<ref> | dir:<path> | skill-override:<path>
                            Defaults: baseline=git:HEAD and refactored=workspace
  --scenarios <csv>         Comma-separated: ${DEFAULT_SCENARIO_IDS.join(',')}
  --model <provider/model>  Model route (default: ${DEFAULT_AB_MODEL})
  --timeout-ms <ms>         Per-scenario timeout (default: 240000)
  --out-dir <dir>           Output directory (default: .tmp/context-ab-bench/<timestamp>)
  --scripted-llm            Offline plumbing test without live LLM API calls
  --serve [--port 4181]     Start a local HTTP server to preview report.html`)
    return
  }

  const stamp = new Date().toISOString().replaceAll(':', '-').replace(/\..+$/, '')
  const outDir = args.outDir ?? join(REPO_ROOT, '.tmp', 'context-ab-bench', stamp)
  mkdirSync(outDir, { recursive: true })

  const variantPayloads = []
  for (const v of args.variants) {
    const resolved = resolveVariantSpec(v.spec)
    const safeName = v.name.replace(/[^a-z0-9_-]/gi, '_')
    const outFile = join(outDir, `${safeName}.json`)
    const artifactsDir = join(outDir, 'artifacts', safeName)
    let data
    if (resolved.savedJsonFile) {
      console.error(`\n[ab-runner] === Reusing saved variant "${v.name}" (${resolved.resolvedSpec}) ===`)
      data = JSON.parse(readFileSync(resolved.savedJsonFile, 'utf8'))
      data.variantName = v.name
      writeFileSync(outFile, JSON.stringify(data, null, 2), 'utf8')
    } else {
      console.error(`\n[ab-runner] === Variant "${v.name}" (${resolved.resolvedSpec}) ===`)
      await runWorker({
        variantName: v.name,
        repoRoot: resolved.repoRoot,
        skillOverrideDir: resolved.skillOverrideDir,
        scenarios: args.scenarios,
        outFile,
        artifactsDir,
        timeoutMs: args.timeoutMs,
        dshInstall: args.dshInstall,
        release: args.release,
        model: args.model,
        scriptedLlm: args.scriptedLlm,
      })
      data = JSON.parse(readFileSync(outFile, 'utf8'))
    }
    variantPayloads.push({ ...data, spec: resolved.resolvedSpec })
  }

  const pairwiseByScenario = {}
  if (args.judge && !args.scriptedLlm) {
    console.error(`\n[ab-runner] === Running Layer-2 Blind Judge (${args.judgeModel}) ===`)
    for (const v of variantPayloads) {
      for (const r of v.results) {
        if (!args.scenarios.includes(r.scenarioId)) continue
        try {
          console.error(`[ab-judge] blind-scoring ${v.variantName} / ${r.scenarioId} ...`)
          r.blindJudge = await scoreSingleBlind(r.scenarioId, r, { model: args.judgeModel, repoRoot: REPO_ROOT })
          console.error(`[ab-judge] ${v.variantName} / ${r.scenarioId} => L2=${r.blindJudge.totalScore}/${r.blindJudge.maxScore} (minDim=${r.blindJudge.minDimPct}%)`)
        } catch (err) {
          console.error(`[ab-judge] WARN failed for ${v.variantName}/${r.scenarioId}:`, err.message)
        }
      }
      const safeName = v.variantName.replace(/[^a-z0-9_-]/gi, '_')
      writeFileSync(join(outDir, `${safeName}.json`), JSON.stringify(v, null, 2), 'utf8')
    }
    if (variantPayloads.length >= 2) {
      const vA = variantPayloads[0]
      const vB = variantPayloads[1]
      for (const scId of args.scenarios) {
        const rA = vA.results.find(r => r.scenarioId === scId)
        const rB = vB.results.find(r => r.scenarioId === scId)
        if (!rA || !rB) continue
        try {
          pairwiseByScenario[scId] = await judgePairwiseBlind(scId, vA.variantName, rA, vB.variantName, rB, { model: args.judgeModel, repoRoot: REPO_ROOT })
          console.error(`[ab-judge] pairwise ${scId} => winner=${pairwiseByScenario[scId].winner} (${pairwiseByScenario[scId].margin})`)
        } catch (err) {
          console.error(`[ab-judge] WARN pairwise failed for ${scId}:`, err.message)
        }
      }
    }
  }

  const comparison = buildComparisonReport(variantPayloads, args.scenarios, pairwiseByScenario)
  const jsonPath = join(outDir, 'comparison.json')
  const htmlPath = join(outDir, 'report.html')
  writeFileSync(jsonPath, JSON.stringify(comparison, null, 2), 'utf8')
  writeFileSync(htmlPath, renderHtmlReport(comparison), 'utf8')
  printConsoleSummary(comparison, htmlPath)

  if (args.serve) {
    const html = readFileSync(htmlPath, 'utf8')
    const server = createServer((req, res) => {
      if (req.url === '/comparison.json') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(readFileSync(jsonPath, 'utf8'))
      } else {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(html)
      }
    })
    server.listen(args.port, '127.0.0.1', () => {
      console.log(`Serving A/B report at http://127.0.0.1:${args.port}`)
    })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    console.error('[ab-runner] FATAL:', err)
    process.exit(1)
  })
}
