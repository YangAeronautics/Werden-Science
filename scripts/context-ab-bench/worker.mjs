/**
 * Isolated single-variant DSH worker process.
 * Boots a real isolated @deepseek-ai/dsh@0.2.2-rc.5 profile with the target
 * Werden-Science bundle (plus optional skill overrides), runs requested scenarios
 * against the real LLM (or --scripted-llm for offline plumbing verification),
 * and writes structured JSON telemetry to --out.
 */

import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import {
  DEFAULT_DSH_RELEASE,
  discoverDshInstall,
  materializeScienceBundle,
  verifyDshInstall,
} from '../agent-ecosystem-lab-core.mjs'
import { SCENARIOS } from './scenarios.mjs'

export const DEFAULT_AB_MODEL = 'deepseek-official/deepseek-flash'

function loadDotEnv(repoRoot) {
  const candidates = [join(repoRoot, '.env'), join(resolve(import.meta.dirname, '../..'), '.env')]
  for (const file of new Set(candidates)) {
    if (!existsSync(file)) continue
    const raw = readFileSync(file, 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const eq = trimmed.indexOf('=')
      if (eq <= 0) continue
      const key = trimmed.slice(0, eq).trim()
      if (!key || process.env[key]) continue
      let val = trimmed.slice(eq + 1).trim()
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1)
      }
      if (val) process.env[key] = val
    }
  }
}

function splitModelSpec(spec) {
  const s = (spec || DEFAULT_AB_MODEL).trim()
  if (s.includes('/')) {
    const idx = s.indexOf('/')
    return { provider: s.slice(0, idx), model: s.slice(idx + 1) }
  }
  return { provider: 'deepseek-official', model: s }
}

function parseArgs(argv) {
  const out = {
    variantName: 'workspace',
    repoRoot: resolve(import.meta.dirname, '../..'),
    scenarios: ['survey-report', 'paper-drafting'],
    skillOverrideDir: null,
    outFile: null,
    artifactsDir: null,
    timeoutMs: 300_000,
    dshInstall: null,
    release: process.env.WERDEN_SMOKE_RELEASE ?? DEFAULT_DSH_RELEASE,
    model: DEFAULT_AB_MODEL,
    scriptedLlm: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--name' && argv[i + 1]) out.variantName = argv[++i]
    else if (a === '--repo' && argv[i + 1]) out.repoRoot = resolve(argv[++i])
    else if (a === '--scenarios' && argv[i + 1]) out.scenarios = argv[++i].split(/[,\s]+/).map(s => s.trim()).filter(Boolean)
    else if (a === '--skill-override' && argv[i + 1]) out.skillOverrideDir = resolve(argv[++i])
    else if (a === '--out' && argv[i + 1]) out.outFile = resolve(argv[++i])
    else if (a === '--artifacts-dir' && argv[i + 1]) out.artifactsDir = resolve(argv[++i])
    else if (a === '--timeout-ms' && argv[i + 1]) out.timeoutMs = Number(argv[++i])
    else if (a === '--dsh-install' && argv[i + 1]) out.dshInstall = resolve(argv[++i])
    else if (a === '--release' && argv[i + 1]) out.release = argv[++i]
    else if (a === '--model' && argv[i + 1]) out.model = argv[++i]
    else if (a === '--scripted-llm') out.scriptedLlm = true
  }
  return out
}

function copyTree(src, dst) {
  const stat = lstatSync(src)
  if (stat.isDirectory()) {
    mkdirSync(dst, { recursive: true })
    for (const name of readdirSync(src)) copyTree(join(src, name), join(dst, name))
  } else if (stat.isFile()) {
    mkdirSync(dirname(dst), { recursive: true })
    copyFileSync(src, dst)
  }
}

function applySkillOverride(profileDir, overrideDir) {
  const skillsRoot = join(profileDir, 'node_modules', '@werden-science', 'dsh-skills', 'skills')
  if (!existsSync(overrideDir) || !existsSync(skillsRoot)) return []
  const applied = []
  if (existsSync(join(overrideDir, '.replace-all'))) {
    rmSync(skillsRoot, { recursive: true, force: true })
    mkdirSync(skillsRoot, { recursive: true })
    for (const entry of readdirSync(overrideDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      copyTree(join(overrideDir, entry.name), join(skillsRoot, entry.name))
      applied.push(`replace:${entry.name}`)
    }
    return applied
  }
  // Support either <group>/<skill>/SKILL.md or flat <skill>/SKILL.md (matched by existing skill dir name)
  const existingByName = new Map()
  for (const grp of readdirSync(skillsRoot, { withFileTypes: true })) {
    if (!grp.isDirectory()) continue
    for (const sk of readdirSync(join(skillsRoot, grp.name), { withFileTypes: true })) {
      if (sk.isDirectory()) existingByName.set(sk.name, join(skillsRoot, grp.name, sk.name))
    }
  }
  for (const entry of readdirSync(overrideDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const candidate = join(overrideDir, entry.name)
    if (existsSync(join(candidate, 'SKILL.md'))) {
      const target = existingByName.get(entry.name) ?? join(skillsRoot, 'shared', entry.name)
      copyTree(candidate, target)
      applied.push(`${entry.name} -> ${relative(skillsRoot, target).replaceAll('\\', '/')}`)
    } else {
      // Group folder <group>/<skill>/SKILL.md
      for (const sub of readdirSync(candidate, { withFileTypes: true })) {
        if (!sub.isDirectory()) continue
        const target = join(skillsRoot, entry.name, sub.name)
        copyTree(join(candidate, sub.name), target)
        applied.push(`${entry.name}/${sub.name}`)
      }
    }
  }
  return applied
}

function extractTextFromBlocks(blocks) {
  if (typeof blocks === 'string') return blocks
  if (!Array.isArray(blocks)) return ''
  return blocks
    .map(b => (typeof b === 'string' ? b : b?.type === 'text' ? String(b.text ?? '') : ''))
    .filter(Boolean)
    .join('\n')
}

async function readObjectArtifacts(scienceRoot, objectId) {
  if (!objectId) return []
  const objDir = join(scienceRoot, 'objects', objectId)
  if (!existsSync(objDir)) return []
  const out = []
  const walk = cur => {
    for (const e of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, e.name)
      if (e.isDirectory()) walk(full)
      else if (e.isFile() && /\.(?:md|txt|json|tex|bib|csv)$/i.test(e.name)) {
        const rel = relative(objDir, full).replaceAll('\\', '/')
        if (rel === 'manifest.json' || rel === 'object.json' || rel.endsWith('.lock')) continue
        const content = readFileSync(full, 'utf8')
        if (content.length <= 200_000) out.push({ path: rel, content })
      }
    }
  }
  walk(objDir)
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

function listAvailableTools(ctx, agent) {
  const reg = agent?.ctx?.tools ?? ctx?.tools
  if (!reg) return []
  try {
    if (typeof reg.names === 'function') return [...reg.names(agent)].sort()
    if (typeof reg.list === 'function') return reg.list(agent).map(t => t.name).sort()
    if (typeof reg.definitions === 'function') return reg.definitions().map(t => t.name).sort()
  } catch { /* ignore */ }
  return []
}

async function assembleSystemPromptSnapshot(agent) {
  try {
    if (typeof agent?.ctx?.systemPrompt?.assemble === 'function') {
      const res = await agent.ctx.systemPrompt.assemble({ scope: agent })
      if (typeof res === 'string') return res
      if (typeof res?.text === 'string') return res.text
      if (Array.isArray(res?.sections)) return res.sections.map(s => s.text ?? '').join('\n\n')
    }
    if (typeof agent?.ctx?.systemPrompt?.build === 'function') {
      const res = await agent.ctx.systemPrompt.build()
      if (typeof res === 'string') return res
      if (typeof res?.text === 'string') return res.text
    }
  } catch { /* fallback below */ }
  return ''
}

function exportAndCompileArtifacts(scienceRoot, objectId, scenarioId, artifactsDir) {
  let exportDir = null
  let latexCompile = null
  if (!objectId) return { exportDir, latexCompile }
  const objDir = join(scienceRoot, 'objects', objectId)
  if (!existsSync(objDir)) return { exportDir, latexCompile }

  if (artifactsDir) {
    exportDir = join(artifactsDir, scenarioId)
    rmSync(exportDir, { recursive: true, force: true })
    mkdirSync(exportDir, { recursive: true })
    for (const sub of ['draft', 'versions']) {
      const src = join(objDir, sub)
      if (existsSync(src)) copyTree(src, join(exportDir, sub))
    }
  }

  if (scenarioId === 'paper-drafting') {
    const workDir = exportDir ? join(exportDir, 'draft') : join(objDir, 'draft')
    const texPath = existsSync(join(workDir, 'main.tex'))
      ? join(workDir, 'main.tex')
      : readdirSync(workDir).filter(f => /\.tex$/i.test(f)).map(f => join(workDir, f))[0]
    if (!texPath) {
      latexCompile = { attempted: false, success: false, pages: 0, pdfPath: null, pagePngs: [], undefinedCites: [], undefinedRefs: [], fatalOverfullCount: 0, error: 'No .tex file generated' }
      return { exportDir, latexCompile }
    }
    const baseName = texPath.slice(workDir.length + 1).replace(/\.tex$/i, '')
    const texSrc = readFileSync(texPath, 'utf8')
    const runPdfLatex = () => spawnSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', `${baseName}.tex`], {
      cwd: workDir, encoding: 'utf8', timeout: 60_000,
    })
    let res = runPdfLatex()
    if (res.status === 0 && /\\bibliography\{|\\addbibresource\{/.test(texSrc) && existsSync(join(workDir, 'references.bib'))) {
      spawnSync('bibtex', [baseName], { cwd: workDir, encoding: 'utf8', timeout: 30_000 })
      res = runPdfLatex()
      if (res.status === 0) res = runPdfLatex()
    } else if (res.status === 0) {
      res = runPdfLatex()
    }
    const pdfPath = join(workDir, `${baseName}.pdf`)
    const logPath = join(workDir, `${baseName}.log`)
    const logText = existsSync(logPath) ? readFileSync(logPath, 'utf8') : (res.stdout || '') + '\n' + (res.stderr || '')
    const undefinedCites = [...new Set([...logText.matchAll(/Citation [`']([^'`]+)['`] on page \d+ undefined/g)].map(m => m[1]))]
    const undefinedRefs = [...new Set([...logText.matchAll(/Reference [`']([^'`]+)['`] on page \d+ undefined/g)].map(m => m[1]))]
    const fatalOverfullCount = [...logText.matchAll(/Overfull \\hbox \((\d+(?:\.\d+)?)pt too wide\)/g)].filter(m => Number(m[1]) > 20).length

    const pagePngs = []
    let pages = 0
    const success = res.status === 0 && existsSync(pdfPath)
    if (success) {
      const renderDir = join(workDir, 'rendered_pages')
      mkdirSync(renderDir, { recursive: true })
      const ppm = spawnSync('pdftoppm', ['-png', '-r', '150', pdfPath, join(renderDir, 'page')], { encoding: 'utf8', timeout: 30_000 })
      if (ppm.status === 0) {
        for (const f of readdirSync(renderDir).filter(x => /\.png$/i.test(x)).sort()) {
          pagePngs.push(join(renderDir, f))
        }
        pages = pagePngs.length
      }
    }
    latexCompile = {
      attempted: true,
      success,
      pages,
      pdfPath: success ? pdfPath : null,
      pagePngs,
      undefinedCites,
      undefinedRefs,
      fatalOverfullCount,
      error: success ? null : (logText.match(/^!.*$/m)?.[0] || res.stderr?.slice(0, 300) || `pdflatex exited ${res.status}`),
    }
  }
  return { exportDir, latexCompile }
}

async function runSingleScenario(ctx, scienceRoot, scenarioId, { timeoutMs, model, artifactsDir }) {
  const scenario = SCENARIOS[scenarioId]
  if (!scenario) throw new Error(`Unknown scenario: ${scenarioId}`)

  const startedAt = Date.now()
  const seedMeta = await scenario.seed(ctx)
  const ws = ctx.werdenWorkspace
  const signal = AbortSignal.timeout(timeoutMs)

  let sessionId
  if (scenario.parentPresetId) {
    const parent = await ctx.werdenAgents.ensureSession(
      { topicId: seedMeta.topicId, presetId: scenario.parentPresetId },
      signal,
    )
    const child = await ctx.werdenAgents.dispatch(parent.sessionId, {
      topicId: seedMeta.topicId,
      presetId: scenario.presetId,
      ...(seedMeta.objectId ? { objectId: seedMeta.objectId } : {}),
      task: seedMeta.prompt,
    }, signal)
    sessionId = child.sessionId
    const waitReadyUntil = Date.now() + 30_000
    while (Date.now() < waitReadyUntil && !ctx.agents.get(sessionId)) {
      await delay(100)
    }
  } else {
    const created = await ctx.werdenAgents.ensureSession(
      { topicId: seedMeta.topicId, presetId: scenario.presetId },
      signal,
    )
    sessionId = created.sessionId
  }

  const agent = ctx.agents.get(sessionId)
  if (!agent) throw new Error(`Agent session ${sessionId} did not materialize`)

  if (model && agent.model?.select) {
    const { provider, model: modelName } = splitModelSpec(model)
    agent.model.select({ provider, model: modelName })
  }

  let availableTools = listAvailableTools(ctx, agent)
  const assembledSystemPrompt = await assembleSystemPromptSnapshot(agent)

  // Capture live llm/stream system prompt, tool list, actual provider/model, and exact usage chunks
  let observedSystemPrompt = assembledSystemPrompt
  let observedModel = null
  let inputTokens = 0
  let outputTokens = 0
  let llmCalls = 0
  const offLlmObserve = ctx.on('llm/stream', (opts, next) => {
    llmCalls++
    if (!observedModel && (opts?.provider || opts?.model)) {
      observedModel = [opts.provider, opts.model].filter(Boolean).join('/')
    }
    if (!availableTools.length && Array.isArray(opts?.tools)) {
      availableTools = opts.tools.map(t => String(t?.name ?? '')).filter(Boolean).sort()
    }
    const sys = opts?.system ?? opts?.systemPrompt
    const liveSys = typeof sys === 'string'
      ? sys
      : Array.isArray(sys)
        ? sys.map(s => (typeof s === 'string' ? s : s?.text ?? '')).join('\n\n')
        : ''
    const msgSys = Array.isArray(opts?.messages)
      ? opts.messages
          .filter(m => m?.role === 'system' || m?.role === 'developer')
          .map(m => extractTextFromBlocks(m.content))
          .filter(Boolean)
          .join('\n\n')
      : ''
    const combinedLive = [liveSys, msgSys].filter(Boolean).join('\n\n')
    if (combinedLive && combinedLive.length >= observedSystemPrompt.length) {
      observedSystemPrompt = combinedLive
    }
    const stream = typeof next === 'function' ? next() : undefined
    if (!stream || typeof stream[Symbol.asyncIterator] !== 'function') return stream
    return (async function* () {
      for await (const chunk of stream) {
        if (chunk?.type === 'usage' && chunk.usage) {
          if (typeof chunk.usage.inputTokens === 'number') inputTokens += chunk.usage.inputTokens
          if (typeof chunk.usage.outputTokens === 'number') outputTokens += chunk.usage.outputTokens
        }
        yield chunk
      }
    })()
  }, { prepend: true })

  if (!scenario.parentPresetId) {
    await ctx.sessionController.prompt(
      {
        sessionId,
        requestId: randomUUID(),
        mode: 'queue',
        content: [{ type: 'text', text: seedMeta.prompt }],
      },
      signal,
    )
  }

  let timedOut = false
  let approvalBlocked = null
  let errorText = null
  const deadline = Date.now() + timeoutMs
  let lastEventCount = 0
  let stableDoneTicks = 0

  try {
    while (Date.now() < deadline) {
      const events = agent.session?.snapshotEvents?.() ?? []
      const state = await ctx.sessionController.state(sessionId).catch(() => ({ running: false }))
      const hasTurnEnd = events.some(e => e.type === 'turn/end')
      const hasError = events.find(e => e.type === 'turn/error' || e.type === 'agent/error')
      const pendingApproval = events.findLast(e => e.type === 'approval/asked')
      const decidedApproval = events.findLast(e => e.type === 'approval/decided')
      if (pendingApproval && (!decidedApproval || decidedApproval.seq < pendingApproval.seq)) {
        approvalBlocked = pendingApproval.data ?? { seq: pendingApproval.seq }
        break
      }
      if (hasError) errorText = JSON.stringify(hasError.data ?? hasError)
      if (hasTurnEnd && !state.running) {
        if (events.length === lastEventCount) stableDoneTicks++
        else stableDoneTicks = 0
        if (stableDoneTicks >= 3) break
      }
      lastEventCount = events.length
      await delay(300)
    }
    if (Date.now() >= deadline && !approvalBlocked) timedOut = true
  } finally {
    offLlmObserve?.()
  }

  const events = agent.session?.snapshotEvents?.() ?? []
  const toolCalls = []
  const loadedSkills = []
  let finalText = ''

  for (const ev of events) {
    if (ev.type === 'tool/call') {
      const name = String(ev.data?.name ?? '')
      const rawArgs = ev.data?.arguments ?? ev.data?.input ?? {}
      const parsedArgs = typeof rawArgs === 'string' ? (() => { try { return JSON.parse(rawArgs) } catch { return rawArgs } })() : rawArgs
      toolCalls.push({
        seq: ev.seq,
        callId: ev.data?.callId ?? ev.data?.id ?? null,
        name,
        argsPreview: JSON.stringify(parsedArgs).slice(0, 360),
        isError: false,
        resultPreview: '',
      })
      if ((name === 'skill' || name === 'load_skill') && parsedArgs && typeof parsedArgs === 'object') {
        const skName = parsedArgs.name ?? parsedArgs.skill
        if (typeof skName === 'string' && !loadedSkills.includes(skName)) loadedSkills.push(skName)
      }
    } else if (ev.type === 'tool/result') {
      const callId = ev.data?.message?.toolCallId ?? ev.data?.callId
      const target = toolCalls.findLast(t => t.callId && t.callId === callId)
      const bodyText = extractTextFromBlocks(ev.data?.message?.content ?? ev.data?.content)
      if (target) {
        target.isError = Boolean(ev.data?.error || ev.data?.message?.isError)
        target.resultPreview = bodyText.slice(0, 360)
      }
    } else if (ev.type === 'message' || ev.type === 'assistant/message') {
      const msg = ev.data?.message ?? ev.data
      if (msg?.role === 'assistant') {
        const txt = extractTextFromBlocks(msg.content)
        if (txt.trim()) finalText = txt
      }
    } else if (inputTokens === 0 && (ev.type === 'llm/usage' || ev.type === 'turn/usage' || ev.data?.usage)) {
      const u = ev.data?.usage ?? ev.data
      if (typeof u?.inputTokens === 'number') inputTokens += u.inputTokens
      if (typeof u?.outputTokens === 'number') outputTokens += u.outputTokens
    }
  }

  // Fallback: inspect insights trace if usage events used another shape
  const insights = ctx.get('werdenInsights')
  if (insights && inputTokens === 0) {
    const trace = insights.listTraces({ topicId: seedMeta.topicId }).find(t => t.sessionId === sessionId)
    if (trace) {
      inputTokens = trace.inputTokens ?? 0
      outputTokens = trace.outputTokens ?? 0
      if (!finalText) {
        const detail = insights.getTrace(trace.traceId)
        const lastAssistant = detail?.steps?.findLast(s => s.kind === 'assistant_text')
        if (lastAssistant?.text) finalText = lastAssistant.text
      }
    }
  }

  const artifacts = await readObjectArtifacts(scienceRoot, seedMeta.objectId)
  const { exportDir, latexCompile } = exportAndCompileArtifacts(scienceRoot, seedMeta.objectId, scenarioId, artifactsDir)
  const durationMs = Date.now() - startedAt

  const runRecord = {
    scenarioId,
    title: scenario.title,
    presetId: scenario.presetId,
    sessionId,
    observedModel,
    durationMs,
    timedOut,
    approvalBlocked,
    errorText,
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    llmCalls,
    availableToolsCount: availableTools.length,
    availableTools,
    loadedSkills,
    toolCalls,
    finalText,
    artifacts,
    exportDir,
    latexCompile,
    assembledSystemPrompt: observedSystemPrompt,
    assembledSystemPromptChars: observedSystemPrompt.length,
    seedMeta: {
      topicId: seedMeta.topicId,
      objectId: seedMeta.objectId ?? null,
      validAnchorIds: seedMeta.validAnchorIds,
      canary: seedMeta.canary,
    },
  }

  const evaluation = await scenario.evaluate(runRecord)
  return {
    ...runRecord,
    // Keep report JSON reasonably compact while preserving full artifacts & final text
    assembledSystemPromptPreview: observedSystemPrompt.slice(0, 1200),
    assembledSystemPrompt: undefined,
    evaluation,
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  loadDotEnv(args.repoRoot)
  if (!args.scriptedLlm && !process.env.DEEPSEEK_API_KEY) {
    throw new Error('Missing DEEPSEEK_API_KEY in environment or .env; live A/B benchmark requires a real DeepSeek API key.')
  }
  const dsh = discoverDshInstall({ explicitPrefix: args.dshInstall, release: args.release, env: process.env })
  if (!dsh.found) {
    throw new Error(`DSH ${args.release} not found: ${dsh.reason}\n${dsh.installHint}`)
  }
  const verified = verifyDshInstall(dsh.prefix, args.release)
  const load = spec => import(pathToFileURL(verified.require.resolve(spec)).href)

  const tempRoot = mkdtempSync(join(tmpdir(), `werden-ab-${args.variantName.replace(/[^a-z0-9_-]/gi, '')}-`))
  const dshHome = join(tempRoot, 'dsh')
  const scienceRoot = join(tempRoot, 'science')
  const importsRoot = join(tempRoot, 'imports')
  mkdirSync(dshHome, { recursive: true })
  mkdirSync(scienceRoot, { recursive: true })
  mkdirSync(importsRoot, { recursive: true })

  // Isolate DSH_HOME while keeping API keys in process.env for live LLM execution
  process.env.DSH_HOME = dshHome
  process.env.DSH_TELEMETRY_DISABLED = '1'
  const origCwd = process.cwd()

  let shutdown = null
  try {
    const { initializeProfileFromDefault, runProfile } = await load('@deepseek-ai/dsh/profile-boot')
    const { createLaunchEnvironmentSnapshot } = await load('@deepseek-ai/dsh-launch-environment')

    const profileName = 'ab-bench'
    initializeProfileFromDefault(profileName, 'web', dshHome)
    const profileDir = join(dshHome, 'profiles', profileName)
    symlinkSync(join(dsh.prefix, 'node_modules'), join(tempRoot, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')

    const { manifestPath, profile } = materializeScienceBundle(args.repoRoot, profileDir)
    writeFileSync(manifestPath, JSON.stringify(profile, null, 2))

    const appliedOverrides = args.skillOverrideDir ? applySkillOverride(profileDir, args.skillOverrideDir) : []

    const modelRoute = splitModelSpec(args.model)
    const patchRows = [
      { id: 'agent-default-model', config: { provider: modelRoute.provider, model: modelRoute.model } },
      { id: 'werden-workspace', config: { dataRoot: scienceRoot } },
      { id: 'werden-literature', config: { importDirectory: importsRoot, allowCloudUpload: false } },
      { id: 'werden-knowledge', config: { distillThreshold: 50 } },
    ]
    writeFileSync(join(profileDir, 'cordis.patch.yml'), JSON.stringify(patchRows, null, 2))

    process.chdir(tempRoot)
    const booted = await runProfile({
      profile: profileName,
      patchFiles: [],
      environment: createLaunchEnvironmentSnapshot([{ source: 'process', values: process.env }]),
      args: ['--host', '127.0.0.1', '--port', '0', '--no-open'],
    })
    shutdown = booted.shutdown
    const ctx = booted.ctx

    let offScripted = null
    if (args.scriptedLlm) {
      offScripted = ctx.on('llm/stream', opts => (async function* () {
        opts.signal?.throwIfAborted()
        const text = 'Scripted offline plumbing response (no live API call).'
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        yield { type: 'usage', usage: { inputTokens: 500, outputTokens: 20, totalTokens: 520 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })())
    }

    const results = []
    try {
      for (const scId of args.scenarios) {
        console.error(`[ab-worker:${args.variantName}] running scenario: ${scId} ...`)
        const res = await runSingleScenario(ctx, scienceRoot, scId, {
          timeoutMs: args.timeoutMs,
          model: args.model,
          artifactsDir: args.artifactsDir,
        })
        const pdfInfo = res.latexCompile?.attempted ? ` | pdf=${res.latexCompile.success ? `${res.latexCompile.pages}p` : 'FAIL'}` : ''
        console.error(
          `[ab-worker:${args.variantName}] ${scId} done in ${(res.durationMs / 1000).toFixed(1)}s | L1=${res.evaluation.totalScore}/${res.evaluation.maxScore}${res.evaluation.redlineBlocked ? ' [REDLINE]' : ''}${pdfInfo} | skills=${JSON.stringify(res.loadedSkills)} | tools=${res.toolCalls.length}`,
        )
        results.push(res)
      }
    } finally {
      offScripted?.()
    }

    const payload = {
      variantName: args.variantName,
      repoRoot: args.repoRoot,
      skillOverrides: appliedOverrides,
      dshVersion: dsh.version,
      mode: args.scriptedLlm ? 'scripted-llm' : 'live-llm',
      model: args.model ?? 'default',
      generatedAt: new Date().toISOString(),
      results,
    }

    if (args.outFile) {
      mkdirSync(dirname(args.outFile), { recursive: true })
      writeFileSync(args.outFile, JSON.stringify(payload, null, 2), 'utf8')
    } else {
      console.log(JSON.stringify(payload, null, 2))
    }
  } finally {
    process.chdir(origCwd)
    if (shutdown) {
      try {
        if (typeof shutdown === 'function') await shutdown()
        else if (typeof shutdown.shutdown === 'function') await shutdown.shutdown(0)
      } catch { /* ignore shutdown cleanup error */ }
    }
    rmSync(tempRoot, { recursive: true, force: true })
  }
}

main().catch(err => {
  console.error('[ab-worker] FATAL:', err)
  process.exit(1)
})
