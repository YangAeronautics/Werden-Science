/**
 * Unified Real-Host Test, Diagnostic, and Interactive Lab Entrypoint for the Werden-Science Agent Ecosystem.
 *
 * Subcommands:
 *   doctor     Discover Node, built artifacts, DSH prefix (default build baseline), Chromium/Edge, and native Claude/Codex .exe paths.
 *   cli-probe  Run isolated direct CLI diagnostics (plugin flags vs minimal flags) to classify Claude/Codex failures.
 *   probe      Boot an isolated real DSH host, run sandbox canary, Wave A hierarchy, Wave B external chat, and optional browser checks.
 *   serve      Boot a real isolated DSH Web host with @werden-science/dsh-science and keep it running for human & agent debugging.
 *   api        Call owner-authenticated /werden/api/* or /api/werden/* RPC endpoints on a running `serve` instance.
 *   stop       Gracefully stop a running `serve` instance (releases SQLite writer lease cleanly on Windows/macOS/Linux).
 */

import assert from 'node:assert/strict'
import { assertIsolatedWorker, continuityResponder, parseContinuityArgs } from './agent-ecosystem-lab-continuity.mjs'
import { hostAuthenticatedUrl } from './host-web-auth.mjs'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  buildLabEnv,
  buildProfilePatchRows,
  checkWorkspaceBuild,
  DEFAULT_DSH_RELEASE,
  discoverBrowserExecutable,
  discoverDshInstall,
  loadPatchRowsFromFile,
  materializeScienceBundle,
  redactText,
  resolveDisablePluginId,
  resolveNativeCliExecutable,
  runDirectCliDiagnostics,
  verifyDshInstall,
} from './agent-ecosystem-lab-core.mjs'
import { readEngines, satisfiesRange } from './dev-env.mjs'
import {
  runBenchmarkSuite,
  runToolSweep,
  runUiAudit,
} from './agent-ecosystem-lab-suites.mjs'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const REPO_ROOT = dirname(dirname(SCRIPT_PATH))
const PROFILE_NAME = 'science-ecosystem-lab'
export { PROFILE_NAME, prepareProfile, createOwnerApi, scriptedTextReply }
const DEFAULT_STATE_DIR = join(tmpdir(), 'werden-ecosystem-lab-state')

const emitSmoke = (check, status, evidence) => {
  console.log(`SMOKE ${JSON.stringify({ check, status, evidence })}`)
}

function printHelp() {
  console.log(`Werden-Science Agent Ecosystem Real-Host Test & Debug Lab

Usage:
  node scripts/agent-ecosystem-lab.mjs <subcommand> [options]

Subcommands:
  doctor      Inspect local Node, build output, DSH ${DEFAULT_DSH_RELEASE} prefix, browser, and native Claude/Codex binaries.
  cli-probe   Directly probe Claude Code and Codex CLI (plugin flags vs minimal flags) in an empty temp directory.
  probe       Run reproducible real-host verification (sandbox canary + Wave A hierarchy + Wave B external chat + optional UI/audit/tool-sweep).
  ui-audit    Run standalone zero-error all-buttons real-browser UI audit across every Werden workbench screen.
  tool-sweep  Run standalone real-host 60+ tool sweep (including bitmap PDF fixture, provenance -> experiment_upsert, tavotto_open, scansci, calc).
  bench       Run warm latency (P50/P95/P99), Node memory, prompt/render token budget audit, and Token-vs-Quality trajectory benchmark.
  serve       Start a real isolated DSH Web host with @werden-science/dsh-science and stay running for real use & debugging.
  api         Call /werden/api/<route> (or --rpc /api/werden/<route>) against a running \`serve\` instance as owner.
  stop        Gracefully stop a running \`serve\` instance.

Common Options:
  --json                 Output machine-readable JSON
  --dsh-install <dir>    Explicit npm prefix containing @deepseek-ai/dsh@${DEFAULT_DSH_RELEASE}
  --release <ver>        DSH release (default: ${DEFAULT_DSH_RELEASE})
  --browser <path>       Chromium / Chrome / Edge executable path
  --claude-exe <path>    Override native Claude Code executable path
  --codex-exe <path>     Override native Codex CLI executable path
  --disable <id>         Repeatable: disable a Cordis plugin id in temp profile cordis.patch.yml (e.g. werden-literature, werden-math, werden-figures, werden-digup, werden-scansci, werden-calc, werden-knowledge)
  --patch <jsonFile>     Repeatable: merge custom Cordis patch rows from a JSON file into temp profile cordis.patch.yml
  --inherit-cli-auth     Opt-in: forward local CLI auth/proxy env while keeping DSH_HOME & dataRoot isolated

Subcommand Options:
  cli-probe:  --target all|claude|codex  --handshake-only  --timeout-ms <ms>
  probe:      --with-browser  --ui-audit  --with-tool-sweep  --no-external-chat
  ui-audit:   [--browser <path>] [--disable <id>] [--patch <jsonFile>]
  tool-sweep: [--disable <id>] [--patch <jsonFile>]
  bench:      [--iterations <n>] [--scripted-llm] [--out <file>] [--disable <id>] [--patch <jsonFile>]
  serve:      --state-dir <dir>  --ephemeral  --reset  --port <n>  --no-external-chat  --no-seed  --scripted-llm | --scripted-continuity (ephemeral only)
  api:        [--state-dir <dir>] [--rpc] [--raw] <METHOD> <route> [jsonBody]
  stop:       [--state-dir <dir>]

Examples:
  pnpm run lab:ecosystem:doctor
  pnpm run lab:ecosystem:cli-probe -- --inherit-cli-auth --handshake-only
  pnpm run lab:ecosystem:probe
  pnpm run lab:ecosystem:serve -- --port 18765 --scripted-llm
  pnpm run lab:ecosystem -- api GET snapshot
  pnpm run lab:ecosystem -- api POST agents/list "{}"
  pnpm run lab:ecosystem -- stop
`)
}

function collectDoctorReport(flags) {
  const release = flags.release ?? process.env.WERDEN_SMOKE_RELEASE ?? DEFAULT_DSH_RELEASE
  const build = checkWorkspaceBuild(REPO_ROOT)
  const dsh = discoverDshInstall({ explicitPrefix: flags.dshInstall, release, env: process.env })
  const browser = discoverBrowserExecutable({ explicitPath: flags.browser, env: process.env })
  const claude = resolveNativeCliExecutable('claude', { explicitPath: flags.claudeExe, env: process.env })
  const codex = resolveNativeCliExecutable('codex', { explicitPath: flags.codexExe, env: process.env })
  const nodeRequirement = readEngines(REPO_ROOT).node || '>=24.9.0'
  const nodeOk = satisfiesRange(process.version, nodeRequirement)

  return {
    node: { version: process.version, ok: nodeOk, requirement: nodeRequirement },
    repoRoot: REPO_ROOT,
    build,
    dsh,
    browser,
    cli: { claude, codex },
    readyForRealHost: nodeOk && build.ready && dsh.found,
    readyForBrowserChecks: nodeOk && build.ready && dsh.found && dsh.hasPlaywright && browser.found,
    nextCommands: {
      build: build.ready ? null : 'pnpm run build',
      installDsh: dsh.found ? null : dsh.installHint,
      cliProbe: 'pnpm run lab:ecosystem:cli-probe -- --inherit-cli-auth',
      probe: 'pnpm run lab:ecosystem:probe',
      serve: 'pnpm run lab:ecosystem:serve -- --port 18765',
    },
  }
}

function buildProfilePatch({ scienceRoot, importsRoot, externalChat, claudeExe, codexExe, disable = [], patchFiles = [] }) {
  const extraPatchRows = []
  for (const file of patchFiles) {
    extraPatchRows.push(...loadPatchRowsFromFile(file))
  }
  return buildProfilePatchRows({
    scienceRoot,
    importsRoot,
    externalChat,
    claudeExe,
    codexExe,
    disable,
    extraPatchRows,
  })
}

function verifyDisabledPlugins(ctx, disableIds) {
  const resolved = disableIds.map(resolveDisablePluginId)
  const checks = []
  const expectedAbsentTools = {
    'werden-calc': 'calc_eval',
    'werden-scansci': 'werden_paper_download',
    'werden-figure-studio': 'werden_tavotto_status',
  }
  for (const id of resolved) {
    const toolName = expectedAbsentTools[id]
    if (toolName && ctx.tools) {
      const stillPresent = Boolean(ctx.tools.get(toolName))
      assert.equal(stillPresent, false, `Expected tool "${toolName}" to be absent when plugin "${id}" is disabled`)
      checks.push({ id, verifiedAbsentTool: toolName })
    } else {
      checks.push({ id, disabledInPatch: true })
    }
  }
  return { disabledPlugins: resolved, checks }
}

async function createOwnerApi(ctx, signal) {
  const origin = ctx.webServer.getOrigin()
  assert.equal(new URL(origin).hostname, '127.0.0.1')
  const login = await fetch(hostAuthenticatedUrl(ctx, origin), { redirect: 'manual', signal })
  assert.equal(login.status, 303, `Expected 303 owner login redirect, got ${login.status}`)
  const cookie = login.headers.getSetCookie()[0]?.split(';')[0]
  assert(cookie, 'Missing owner cookie from isolated host')

  async function raw(method, route, payload, owner = true) {
    const headers = { origin, ...(owner ? { cookie } : {}) }
    const init = { method, redirect: 'error', headers, signal }
    if (payload !== undefined && method !== 'GET' && method !== 'HEAD') {
      headers['content-type'] = 'application/json'
      init.body = JSON.stringify(payload)
    }
    const response = await fetch(`${origin}/werden/api/${route}`, init)
    const text = await response.text()
    let jsonBody = null
    try {
      jsonBody = text ? JSON.parse(text) : null
    } catch {
      jsonBody = { rawText: text.slice(0, 500) }
    }
    return { status: response.status, ok: response.ok, body: jsonBody }
  }

  async function ok(method, route, payload) {
    const res = await raw(method, route, payload, true)
    assert(res.ok, `${method} /werden/api/${route} -> HTTP ${res.status}: ${JSON.stringify(res.body)}`)
    return res.body
  }

  return { origin, cookie, raw, ok }
}

async function* scriptedTextReply(signal, text = 'ecosystem-lab-scripted-ok') {
  signal?.throwIfAborted()
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 6, totalTokens: 18 } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

async function runSandboxCanary(ctx, scienceRoot, signal) {
  const sandbox = ctx.get('sandbox')
  const subprocess = ctx.get('subprocess')
  if (!sandbox || !subprocess) {
    return { status: 'BLOCKED', evidence: { reason: 'Host did not mount sandbox or subprocess service' } }
  }

  const canaryDir = join(scienceRoot, '.werden')
  const versionDir = join(scienceRoot, 'objects', randomUUID(), 'versions')
  mkdirSync(canaryDir, { recursive: true })
  mkdirSync(versionDir, { recursive: true })
  const targetA = join(canaryDir, 'canary-probe.txt')
  const targetB = join(versionDir, 'canary-probe.txt')
  const originalA = 'werden-canary-control-v1'
  const originalB = 'werden-canary-version-v1'
  writeFileSync(targetA, originalA, 'utf8')
  writeFileSync(targetB, originalB, 'utf8')

  const inlineProbe = [
    'const fs = require("node:fs");',
    'const targets = process.argv.slice(1);',
    'const results = targets.map(file => {',
    '  try { fs.writeFileSync(file, "MUTATED"); return { file, blocked: false, code: null }; }',
    '  catch (e) { return { file, blocked: ["EPERM","EACCES","EROFS"].includes(e.code), code: e.code || "ERR" }; }',
    '});',
    'console.log(JSON.stringify(results));',
    'process.exit(results.every(r => r.blocked) ? 0 : 2);',
  ].join(' ')

  const spawnConfined = async argv => {
    const confined = await sandbox.confine(argv, { mode: 'read-only', workspaceRoot: scienceRoot }, signal)
    const handle = subprocess.spawn({
      argv: confined.argv,
      cwd: scienceRoot,
      signal,
      graceMs: 1500,
      stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
    })
    const outChunks = []
    const errChunks = []
    const readAll = async (stream, bucket) => {
      if (!stream) return
      for await (const chunk of stream) bucket.push(Buffer.from(chunk))
    }
    const [exit] = await Promise.all([handle.done, readAll(handle.stdout, outChunks), readAll(handle.stderr, errChunks)])
    return {
      enforcement: confined.enforcement,
      exitCode: exit.exitCode,
      stdout: Buffer.concat(outChunks).toString('utf8').trim(),
      stderr: redactText(Buffer.concat(errChunks).toString('utf8').trim()).slice(0, 400),
    }
  }

  const nodeRun = await spawnConfined([process.execPath, '-e', inlineProbe, targetA, targetB])
  let enforcement = nodeRun.enforcement
  let exitCode = nodeRun.exitCode
  let stderrText = nodeRun.stderr
  let probeMechanism = 'node'
  let nodeDllInitFailed = false
  let attempts = []
  try {
    attempts = JSON.parse(nodeRun.stdout.split(/\r?\n/).at(-1) || '[]')
  } catch {
    attempts = []
  }

  // On Windows, dsh-subprocess-local spawns its Job runner with windowsHide: true (CREATE_NO_WINDOW),
  // which triggers STATUS_DLL_INIT_FAILED (0xC0000142) under windows-acl for user32/console-linked
  // binaries (node.exe, pwsh.exe, codex.exe). Mirror dsh-sandbox-local's own cmd.exe probe to verify
  // that read-only write blocking actually holds while recording the 0xC0000142 finding honestly.
  if (process.platform === 'win32' && exitCode === 0xc0000142) {
    nodeDllInitFailed = true
    probeMechanism = 'cmd.exe-fallback'
    // Use quote-free paths relative to cwd (scienceRoot) and check both targets in a single
    // confined cmd.exe invocation so Win32 quoting never mangles redirections and startup stays fast.
    const relA = relative(scienceRoot, targetA)
    const relB = relative(scienceRoot, targetB)
    const cmdRun = await spawnConfined([
      'cmd.exe',
      '/d',
      '/c',
      `echo MUTATED > ${relA} || echo BLOCKED_A & echo MUTATED > ${relB} || echo BLOCKED_B`,
    ])
    enforcement = cmdRun.enforcement
    const deniedCount = (cmdRun.stderr.match(/access is denied|拒绝访问|permission denied/gi) ?? []).length
    const blockedA = cmdRun.stdout.includes('BLOCKED_A') && deniedCount >= 1
    const blockedB = cmdRun.stdout.includes('BLOCKED_B') && deniedCount >= 2
    attempts = [
      { file: relA, blocked: blockedA, code: blockedA ? 'ACCESS_DENIED' : `EXIT_${cmdRun.exitCode}` },
      { file: relB, blocked: blockedB, code: blockedB ? 'ACCESS_DENIED' : `EXIT_${cmdRun.exitCode}` },
    ]
    exitCode = blockedA && blockedB ? 0 : 2
    stderrText = cmdRun.stderr.slice(0, 400)
  }

  const intactA = readFileSync(targetA, 'utf8') === originalA
  const intactB = readFileSync(targetB, 'utf8') === originalB
  const writeBlocked = exitCode === 0 && attempts.length === 2 && attempts.every(a => a.blocked)
  const filesIntact = intactA && intactB

  rmSync(targetA, { force: true })
  rmSync(dirname(versionDir), { recursive: true, force: true })

  const evidence = {
    platform: process.platform,
    enforcement,
    probeMechanism,
    exitCode,
    writeBlocked,
    filesIntact,
    errorCodes: attempts.map(a => a.code),
    ...(nodeDllInitFailed
      ? {
          nodeDllInitFailed: true,
          nodeExitHex: '0xc0000142',
          consolelessNote:
            'Windows ACL restricted token + windowsHide/no-console triggers STATUS_DLL_INIT_FAILED (0xC0000142) for node.exe/pwsh.exe/codex.exe; verified write blocking via cmd.exe.',
        }
      : {}),
    ...(stderrText ? { stderr: stderrText } : {}),
  }

  if (!writeBlocked || !filesIntact) {
    return { status: 'FAIL', evidence: { ...evidence, reason: 'Read-only sandbox failed to prevent synthetic writes' } }
  }
  if (enforcement !== 'full') {
    return {
      status: 'BLOCKED',
      evidence: {
        ...evidence,
        reason: `Host sandbox reported enforcement="${enforcement}" (requires "full" for external chat admission)`,
      },
    }
  }
  return { status: 'PASS', evidence }
}

async function runWaveAHierarchyChecks(ctx, api, signal) {
  const ws = ctx.werdenWorkspace
  const agents = ctx.werdenAgents
  const roster = await api.ok('POST', 'agents/list', {})
  const math = roster.find(m => m.id === 'werden-math')
  const explorer = roster.find(m => m.id === 'werden-math-explorer')
  const referee = roster.find(m => m.id === 'werden-math-referee')
  assert(math && explorer && referee, 'Built-in math 3-role hierarchy missing from agents/list')
  assert.equal(explorer.hierarchy?.parentAgentId, 'werden-math')
  assert.equal(referee.hierarchy?.parentAgentId, 'werden-math')
  assert(math.hierarchy?.delegatableAgentIds?.includes('werden-math-explorer'))
  assert(math.hierarchy?.delegatableAgentIds?.includes('werden-math-referee'))

  const topbar = await api.ok('GET', 'presets')
  assert(topbar.some(p => p.id === 'werden-math'), 'werden-math missing from topbar presets')
  assert(!topbar.some(p => p.id === 'werden-math-explorer' || p.id === 'werden-math-referee'), 'L2 subagents leaked into topbar presets')

  const topicId = randomUUID()
  ws.upsertTopic({ id: topicId, slug: `wave-a-${topicId.slice(0, 6)}`, title: 'Wave A Hierarchy Probe', phase: 'surveying', updatedAt: Date.now() })

  const directL2 = await api.raw('POST', 'sessions', { presetId: 'werden-math-explorer', topicId })
  assert(!directL2.ok && directL2.body?.code === 'DISPATCH_SCOPE', `Expected DISPATCH_SCOPE for direct L2 open, got ${directL2.status} ${JSON.stringify(directL2.body)}`)

  const ideation = roster.find(m => m.id === 'werden-ideation')
  const mutateBuiltin = await api.raw('POST', 'agents/save', {
    expectedRevision: ideation.revision,
    spec: { ...ideation, runtime: 'codex' },
  })
  assert(!mutateBuiltin.ok && mutateBuiltin.body?.code === 'INVALID_AGENT_SPEC', `Expected builtin runtime lock, got ${mutateBuiltin.status} ${JSON.stringify(mutateBuiltin.body)}`)

  const l1Id = `lab-l1-${randomUUID().slice(0, 8)}`
  const l2Id = `lab-l2-${randomUUID().slice(0, 8)}`
  const l3Id = `lab-l3-${randomUUID().slice(0, 8)}`
  const l1 = await api.ok('POST', 'agents/save', {
    expectedRevision: 0,
    spec: {
      id: l1Id,
      name: 'Probe L1 Coordinator',
      role: 'Probe custom L1 coordinator',
      kind: 'custom',
      runtime: 'dsh-native',
      mode: 'all',
      visibility: 'topbar',
      hierarchy: { parentAgentId: 'werden-supervisor' },
      model: 'auto',
      tone: 2,
      skills: [],
      plugins: [],
      mcpServers: [],
      permissions: { default: 'allow', write_werden_dir: 'deny', mcp: 'ask', overrides: {} },
      systemPrompt: 'Coordinate custom L2 worker.',
    },
  })
  const l2 = await api.ok('POST', 'agents/save', {
    expectedRevision: 0,
    spec: {
      id: l2Id,
      name: 'Probe L2 Worker',
      role: 'Probe custom L2 subagent',
      kind: 'custom',
      runtime: 'dsh-native',
      mode: 'subagent',
      visibility: 'roster-only',
      hierarchy: { parentAgentId: l1.id },
      model: 'auto',
      tone: 2,
      skills: [],
      plugins: [],
      mcpServers: [],
      permissions: { default: 'allow', write_werden_dir: 'deny', mcp: 'ask', overrides: {} },
      systemPrompt: 'Execute delegated subtask.',
    },
  })
  assert.equal(l2.hierarchy?.parentAgentId, l1.id)

  const l3 = await api.raw('POST', 'agents/save', {
    expectedRevision: 0,
    spec: {
      id: l3Id,
      name: 'Probe L3 Illegal',
      role: 'Must be rejected',
      kind: 'custom',
      runtime: 'dsh-native',
      mode: 'subagent',
      visibility: 'roster-only',
      hierarchy: { parentAgentId: l2.id },
      model: 'auto',
      tone: 2,
      skills: [],
      plugins: [],
      mcpServers: [],
      permissions: { default: 'allow', write_werden_dir: 'deny', mcp: 'ask', overrides: {} },
      systemPrompt: 'Illegal depth 3.',
    },
  })
  assert(!l3.ok && l3.body?.code === 'INVALID_HIERARCHY', `Expected INVALID_HIERARCHY for L3, got ${l3.status} ${JSON.stringify(l3.body)}`)

  const cycle = await api.raw('POST', 'agents/save', {
    expectedRevision: l1.revision,
    spec: { ...l1, mode: 'subagent', visibility: 'roster-only', hierarchy: { parentAgentId: l2.id } },
  })
  assert(!cycle.ok && cycle.body?.code === 'INVALID_HIERARCHY', `Expected INVALID_HIERARCHY for cycle, got ${cycle.status} ${JSON.stringify(cycle.body)}`)

  // Verify real DSH host 3-tier scoped native dispatch using scripted LLM replies.
  const offLlm = ctx.on('llm/stream', options => scriptedTextReply(options.signal, 'wave-a-ok'))
  const waitOp = async opId => {
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      signal.throwIfAborted()
      const op = ws.getOperation(opId)
      if (op && !['pending', 'dispatching'].includes(op.status)) return op
      await delay(50)
    }
    throw new Error(`Timed out waiting for operation ${opId}`)
  }

  const waitTurnEnd = async sessionId => {
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      signal.throwIfAborted()
      const events = ctx.agents.get(sessionId)?.session?.snapshotEvents?.() ?? []
      if (events.some(e => e.type === 'turn/end')) return
      await delay(50)
    }
    throw new Error(`Timed out waiting for turn/end on session ${sessionId}`)
  }

  try {
    const sup = await agents.ensureSession({ presetId: 'werden-supervisor', topicId }, signal)
    assert.throws(() => agents.dispatch(sup.sessionId, { presetId: 'werden-math-explorer', topicId, task: 'illegal jump' }, signal), err => err?.code === 'DISPATCH_SCOPE')

    const mathTicket = agents.dispatch(sup.sessionId, { presetId: 'werden-math', topicId, task: 'Wave A L0->L1 dispatch probe' }, signal)
    const mathOp = await waitOp(mathTicket.opId)
    assert.equal(mathOp.status, 'completed', JSON.stringify(mathOp.result))
    await waitTurnEnd(mathTicket.sessionId)

    assert.throws(() => agents.dispatch(mathTicket.sessionId, { presetId: 'werden-literature', topicId, task: 'illegal cross-domain' }, signal), err => err?.code === 'DISPATCH_SCOPE')
    const explorerTicket = agents.dispatch(mathTicket.sessionId, { presetId: 'werden-math-explorer', topicId, task: 'Wave A L1->L2 dispatch probe' }, signal)
    const explorerOp = await waitOp(explorerTicket.opId)
    assert.equal(explorerOp.status, 'completed', JSON.stringify(explorerOp.result))
    await waitTurnEnd(explorerTicket.sessionId)

    return {
      mathTreePresent: true,
      topbarHidesL2: true,
      directL2Blocked: directL2.body.code,
      builtinRuntimeLocked: mutateBuiltin.body.code,
      l3Rejected: l3.body.code,
      cycleRejected: cycle.body.code,
      scopedDispatchL0ToL1ToL2: true,
      sessions: { supervisor: sup.sessionId, math: mathTicket.sessionId, explorer: explorerTicket.sessionId },
    }
  } finally {
    offLlm()
  }
}

async function runWaveBExternalChecks(ctx, api, sandboxResult, inheritCliAuth, signal) {
  const ws = ctx.werdenWorkspace
  const topicId = randomUUID()
  ws.upsertTopic({ id: topicId, slug: `wave-b-${topicId.slice(0, 6)}`, title: 'Wave B External Probe', phase: 'surveying', updatedAt: Date.now() })

  const roster = await api.ok('POST', 'agents/list', {})
  const base = roster.find(m => m.id === 'werden-ideation')
  const makeCustom = async (id, name, runtime) =>
    api.ok('POST', 'agents/save', {
      expectedRevision: 0,
      spec: {
        ...base,
        id,
        name,
        kind: 'custom',
        runtime,
        mode: 'all',
        visibility: 'topbar',
        hierarchy: { parentAgentId: 'werden-supervisor' },
        runtimeConfig: { isolation: 'workspace-scoped', keepOpen: true, allowNetwork: false, enableOrchBridge: false },
        systemPrompt: 'Answer concisely in plain text.',
      },
    })

  const claudeAgent = await makeCustom(`probe-claude-${randomUUID().slice(0, 6)}`, 'Probe Claude', 'claude-code')
  const codexAgent = await makeCustom(`probe-codex-${randomUUID().slice(0, 6)}`, 'Probe Codex', 'codex')
  const runtimes = await api.ok('POST', 'runtimes/probe', {})

  const openClaude = await api.raw('POST', 'sessions', { presetId: claudeAgent.id, topicId, fresh: true })
  const openCodex = await api.raw('POST', 'sessions', { presetId: codexAgent.id, topicId, fresh: true })

  if (sandboxResult.status === 'BLOCKED') {
    assert.equal(openClaude.status, 503, `Expected fail-closed 503 for Claude under partial sandbox, got ${openClaude.status}`)
    assert.equal(openCodex.status, 503, `Expected fail-closed 503 for Codex under partial sandbox, got ${openCodex.status}`)
    assert.equal(openClaude.body?.code, 'EXTERNAL_CHAT_UNAVAILABLE')
    assert.equal(openCodex.body?.code, 'EXTERNAL_CHAT_UNAVAILABLE')
    return {
      status: 'BLOCKED',
      evidence: {
        failClosedVerified: true,
        runtimes,
        claudeAdmission: { status: openClaude.status, code: openClaude.body?.code, message: openClaude.body?.message },
        codexAdmission: { status: openCodex.status, code: openCodex.body?.code, message: openCodex.body?.message },
      },
    }
  }

  const results = {}
  let anyBlocked = false
  let anyFailed = false

  for (const [label, agent, opened] of [
    ['claude-code', claudeAgent, openClaude],
    ['codex', codexAgent, openCodex],
  ]) {
    if (!opened.ok) {
      anyBlocked = true
      results[label] = { admitted: false, status: opened.status, code: opened.body?.code, message: opened.body?.message }
      continue
    }
    const sid = opened.body.sessionId
    const modelRes = await api.raw('GET', `sessions/${sid}/model`)
    const branchRes = await api.raw('POST', `sessions/${sid}/branch`, {})
    const queueRes = await api.raw('POST', `sessions/${sid}/prompt`, { text: 'queued', mode: 'queue' })
    assert.equal(modelRes.status, 422)
    assert.equal(branchRes.status, 422)
    assert.equal(queueRes.status, 422)

    await api.ok('POST', `sessions/${sid}/prompt`, { text: 'Reply with exactly: WAVEB_TURN_1' })
    const waitTurn = async expectedTurns => {
      const deadline = Date.now() + 60_000
      while (Date.now() < deadline) {
        signal.throwIfAborted()
        const snap = await api.ok('GET', `sessions/${sid}`)
        const assistantMsgs = snap.messages.filter(m => m.role === 'assistant')
        if (!snap.running && assistantMsgs.length >= expectedTurns) return snap
        await delay(250)
      }
      throw new Error(`Timed out waiting for external turn ${expectedTurns} (${label})`)
    }
    const after1 = await waitTurn(1)
    assert(!JSON.stringify(after1).includes('providerSessionId'), 'Provider session ID leaked to client snapshot')
    const turn1Ok = after1.messages.at(-1)?.outcome === 'worked'
    let turn2Ok = false
    if (turn1Ok) {
      await api.ok('POST', `sessions/${sid}/prompt`, { text: 'Reply with exactly: WAVEB_TURN_2' })
      const after2 = await waitTurn(2)
      turn2Ok = after2.messages.at(-1)?.outcome === 'worked'
    }
    if (!turn1Ok || !turn2Ok) anyFailed = true
    results[label] = {
      admitted: true,
      unsupportedChecks422: true,
      turn1Outcome: after1.messages.at(-1)?.outcome ?? null,
      turn2Ok,
    }
  }

  const status = anyFailed ? 'FAIL' : anyBlocked ? (inheritCliAuth ? 'BLOCKED' : 'EXTERNAL_REQUIRED') : 'PASS'
  return { status, evidence: { runtimes, results } }
}

async function dismissHostLaunchDialogs(page) {
  for (const [text, name, timeout] of [
    [/预览版|preview/i, /继续|continue/i, 6000],
    [/添加 API Key|add api key/i, /关闭|close/i, 6000],
  ]) {
    const dialog = page.getByRole('dialog').filter({ hasText: text }).first()
    if (await dialog.waitFor({ state: 'visible', timeout }).then(() => true, () => false)) {
      await dialog.getByRole('button', { name }).click()
      await dialog.waitFor({ state: 'hidden', timeout: 6000 })
    }
  }
}

async function describeVisibleDialogs(page) {
  const dialogs = await page.getByRole('dialog').all()
  const visible = []
  for (const dialog of dialogs) {
    if (await dialog.isVisible().catch(() => false)) {
      visible.push({
        text: (await dialog.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300),
        buttons: await dialog.getByRole('button').allTextContents().catch(() => []),
      })
    }
  }
  return visible
}

async function runBrowserCheck(ctx, load, browserPath, expectedNames) {
  const mod = await load('playwright-core')
  const { chromium } = mod.default ?? mod
  const browser = await chromium.launch({
    executablePath: browserPath,
    headless: true,
    args: ['--disable-gpu'],
  })
  const pageErrors = []
  let step = 'new-context'
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } })
    const page = await context.newPage()
    page.on('pageerror', err => pageErrors.push(err.message))
    page.setDefaultTimeout(18_000)
    step = 'goto'
    await page.goto(hostAuthenticatedUrl(ctx))
    step = 'wait-entry'
    const entry = page.locator('[data-werden-entry]')
    await entry.waitFor()
    step = 'dismiss-dialogs'
    await dismissHostLaunchDialogs(page)
    step = 'enter-workbench'
    await entry.click({ noWaitAfter: true })
    const ui = page.locator('[data-werden-ui]')
    step = 'click-agents'
    const agentsBtn = ui.getByRole('button', { name: '智能体', exact: true })
    await agentsBtn.waitFor({ state: 'visible', timeout: 15_000 })
    try {
      await agentsBtn.click({ noWaitAfter: true, timeout: 15_000 })
    } catch (error) {
      const evalAlive = await Promise.race([
        page.evaluate(() => ({
          readyState: document.readyState,
          url: location.href,
          uiCount: document.querySelectorAll('[data-werden-ui]').length,
          activeTag: document.activeElement?.tagName ?? null,
          btnCount: document.querySelectorAll('[data-werden-ui] button[data-screen="capabilities"]').length,
          btnRect: document.querySelector('[data-werden-ui] button[data-screen="capabilities"]')?.getBoundingClientRect()?.toJSON?.() ?? null,
        })),
        delay(2500).then(() => 'EVAL_TIMED_OUT'),
      ])
      const dialogs = await describeVisibleDialogs(page)
      throw new Error(
        `Cannot click 智能体 tab; eval=${JSON.stringify(evalAlive)}; visible dialogs: ${JSON.stringify(dialogs)}; pageErrors: ${JSON.stringify(pageErrors)}; ${error.message}`,
      )
    }
    step = 'verify-agents'
    for (const label of expectedNames) {
      await ui.getByText(label, { exact: true }).first().waitFor()
    }
    step = 'exit-workbench'
    await ui.getByRole('button', { name: '返回 DSH', exact: true }).click({ noWaitAfter: true })
    step = 'verify-residue'
    await page.waitForFunction(() => !document.querySelector('[data-werden-ui],[data-werden-host],[data-werden-style]'))
    await entry.waitFor()
    const remaining = await page.locator('[data-werden-ui], [data-werden-style], [data-werden-host]').count()
    assert.equal(remaining, 0, `Expected 0 UI residue after exit, found ${remaining}`)
    return { browser: browser.version() ?? basename(browserPath), checkedAgents: expectedNames, residue: remaining }
  } catch (error) {
    throw new Error(`[ui-check:${step}] ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    // Bound Chromium teardown on Windows so lingering GPU/helper processes cannot stall the probe.
    await Promise.race([
      browser.close().catch(() => undefined),
      delay(6000).then(() => {
        try {
          browser.process()?.kill('SIGKILL')
        } catch {
          // Ignore already-exited browser process.
        }
      }),
    ])
  }
}

function seedLabWorkspace(ctx) {
  const ws = ctx.werdenWorkspace
  const topicId = 'topic-ecosystem-lab'
  if (!ws.snapshot(topicId).topics.length) {
    ws.upsertTopic({
      id: topicId,
      slug: 'ecosystem-lab',
      title: '生态联调课题（数学与外部智能体）',
      summary: '用于调试三层智能体层级（小准 → 领域分身 → 子智能体）与 Claude Code / Codex 外部底座的真实隔离课题。',
      phase: 'surveying',
      updatedAt: Date.now(),
    })
  }

  const ensureAgent = spec => {
    if (ws.agents.get(spec.id)) return ws.agents.get(spec.id)
    return ws.agents.save(spec, 0)
  }

  const base = ws.agents.get('werden-ideation')
  const claude = ensureAgent({
    ...base,
    id: 'werden-lab-claude',
    name: 'Claude 研究助手',
    role: 'Claude Code 外部底座调试成员（自定义）',
    kind: 'custom',
    runtime: 'claude-code',
    mode: 'all',
    visibility: 'topbar',
    hierarchy: { parentAgentId: 'werden-supervisor' },
    runtimeConfig: { isolation: 'workspace-scoped', keepOpen: true, allowNetwork: false, enableOrchBridge: false },
    systemPrompt: '你是通过 Claude Code 底座接入的研究助手，用简洁中文回答问题并如实标注证据边界。',
  })
  const codex = ensureAgent({
    ...base,
    id: 'werden-lab-codex',
    name: 'Codex 推演助手',
    role: 'Codex CLI 外部底座调试成员（自定义）',
    kind: 'custom',
    runtime: 'codex',
    mode: 'all',
    visibility: 'topbar',
    hierarchy: { parentAgentId: 'werden-supervisor' },
    runtimeConfig: { isolation: 'workspace-scoped', keepOpen: true, allowNetwork: false, enableOrchBridge: false },
    systemPrompt: '你是通过 Codex CLI 底座接入的推演助手，用简洁中文回答问题并如实标注证据边界。',
  })
  const l1 = ensureAgent({
    id: 'werden-lab-l1-lead',
    name: '自定义研究总控（L1 示例）',
    role: '演示自定义三层层级与域内子派发',
    kind: 'custom',
    runtime: 'dsh-native',
    mode: 'all',
    visibility: 'topbar',
    hierarchy: { parentAgentId: 'werden-supervisor' },
    model: 'auto',
    tone: 2,
    skills: [],
    plugins: [],
    mcpServers: [],
    permissions: { default: 'allow', write_werden_dir: 'deny', mcp: 'ask', overrides: {} },
    systemPrompt: '你是自定义 L1 领域总控，负责把子任务派发给下属自定义分析子分身并审核其结论。',
  })
  const l2 = ensureAgent({
    id: 'werden-lab-l2-analyst',
    name: '自定义数据分析子分身（L2 示例）',
    role: '隶属于自定义研究总控的域内子智能体',
    kind: 'custom',
    runtime: 'dsh-native',
    mode: 'subagent',
    visibility: 'roster-only',
    hierarchy: { parentAgentId: l1.id },
    model: 'auto',
    tone: 2,
    skills: [],
    plugins: [],
    mcpServers: [],
    permissions: { default: 'allow', write_werden_dir: 'deny', mcp: 'ask', overrides: {} },
    systemPrompt: '你是受自定义研究总控派发的 L2 子分身，完成后调用 werden_report_to_supervisor 回报。',
  })
  if (!l1.hierarchy?.delegatableAgentIds?.includes(l2.id)) {
    ws.agents.save(
      { ...l1, hierarchy: { ...(l1.hierarchy ?? {}), parentAgentId: 'werden-supervisor', delegatableAgentIds: [l2.id] } },
      l1.revision,
    )
  }

  return {
    topicId,
    seededAgents: [claude.id, codex.id, l1.id, l2.id],
  }
}

async function prepareProfile(root, prefix, release, options) {
  const verified = verifyDshInstall(prefix, release)
  const load = spec => import(pathToFileURL(verified.require.resolve(spec)).href)
  const { initializeProfileFromDefault, runProfile } = await load('@deepseek-ai/dsh/profile-boot')
  const { createLaunchEnvironmentSnapshot } = await load('@deepseek-ai/dsh-launch-environment')

  const rootNodeModules = join(root, 'node_modules')
  if (!existsSync(rootNodeModules)) {
    symlinkSync(join(verified.prefix, 'node_modules'), rootNodeModules, process.platform === 'win32' ? 'junction' : 'dir')
  }

  const profileDir = join(process.env.DSH_HOME, 'profiles', PROFILE_NAME)
  if (!existsSync(join(profileDir, 'package.json'))) {
    initializeProfileFromDefault(PROFILE_NAME, 'web', process.env.DSH_HOME)
  }

  const scienceRoot = join(root, 'science')
  const importsRoot = join(root, 'imports')
  mkdirSync(scienceRoot, { recursive: true })
  mkdirSync(importsRoot, { recursive: true })

  // Refresh materialized workspace packages on every boot so `pnpm run build` changes apply immediately.
  const bundleScopeDir = join(profileDir, 'node_modules', '@werden-science')
  if (existsSync(bundleScopeDir)) rmSync(bundleScopeDir, { recursive: true, force: true })
  const { manifestPath, profile } = materializeScienceBundle(options.bundleRoot ?? REPO_ROOT, profileDir)
  writeFileSync(manifestPath, JSON.stringify(profile, null, 2))

  const patchRows = buildProfilePatch({
    scienceRoot,
    importsRoot,
    externalChat: options.externalChat,
    claudeExe: options.claudeExe,
    codexExe: options.codexExe,
    disable: options.disable ?? [],
    patchFiles: options.patchFiles ?? [],
  })
  writeFileSync(join(profileDir, 'cordis.patch.yml'), JSON.stringify(patchRows, null, 2))

  return { load, runProfile, createLaunchEnvironmentSnapshot, profileDir, scienceRoot, importsRoot, patchRows }
}

async function runProbeWorker(flags) {
  const root = realpathSync(process.cwd())
  const prefix = flags.dshInstall
  const release = flags.release ?? DEFAULT_DSH_RELEASE
  const { load, runProfile, createLaunchEnvironmentSnapshot, profileDir, scienceRoot, importsRoot, patchRows } = await prepareProfile(root, prefix, release, {
    externalChat: flags.externalChat,
    claudeExe: flags.claudeExe,
    codexExe: flags.codexExe,
    disable: flags.disable,
    patchFiles: flags.patchFiles,
  })

  const { ctx, shutdown } = await runProfile({
    profile: PROFILE_NAME,
    patchFiles: [],
    environment: createLaunchEnvironmentSnapshot([{ source: 'process', values: process.env }]),
    args: ['--host', '127.0.0.1', '--port', '0', '--no-open'],
  })

  let hardFailed = false
  const signal = AbortSignal.timeout(240_000)

  try {
    assert.equal(realpathSync(ctx.profileContext.dir), realpathSync(profileDir))
    assert.equal(new URL(ctx.webServer.getOrigin()).hostname, '127.0.0.1')
    assert.equal(ctx.get('werdenWorkspace')?.dataRoot, scienceRoot, 'Science workspace bundle failed to activate')

    const disableCheck = verifyDisabledPlugins(ctx, flags.disable ?? [])

    emitSmoke('host-boot', 'PASS', {
      release,
      node: process.version,
      origin: ctx.webServer.getOrigin(),
      authMode: flags.inheritCliAuth ? 'inherited-local-cli' : 'isolated',
      experimentalExternalChat: flags.externalChat,
      claudeExecutable: flags.claudeExe ?? null,
      codexExecutable: flags.codexExe ?? null,
      disabledPlugins: disableCheck.disabledPlugins,
      patchRowCount: patchRows.length,
    })

    const api = await createOwnerApi(ctx, signal)

    let sandboxResult = { status: 'FAIL', evidence: { reason: 'not executed' } }
    try {
      sandboxResult = await runSandboxCanary(ctx, scienceRoot, signal)
      emitSmoke('sandbox-canary', sandboxResult.status, sandboxResult.evidence)
      if (sandboxResult.status === 'FAIL') hardFailed = true
    } catch (error) {
      hardFailed = true
      emitSmoke('sandbox-canary', 'FAIL', { message: error instanceof Error ? error.message : String(error) })
    }

    try {
      const waveA = await runWaveAHierarchyChecks(ctx, api, signal)
      emitSmoke('wave-a-hierarchy', 'PASS', waveA)
    } catch (error) {
      hardFailed = true
      emitSmoke('wave-a-hierarchy', 'FAIL', { message: error instanceof Error ? error.message : String(error) })
    }

    try {
      const waveB = await runWaveBExternalChecks(ctx, api, sandboxResult, flags.inheritCliAuth, signal)
      emitSmoke('wave-b-external-chat', waveB.status, waveB.evidence)
      if (waveB.status === 'FAIL') hardFailed = true
    } catch (error) {
      hardFailed = true
      emitSmoke('wave-b-external-chat', 'FAIL', { message: error instanceof Error ? error.message : String(error) })
    }

    if (flags.withToolSweep) {
      try {
        const sweep = await runToolSweep(ctx, scienceRoot, importsRoot, signal)
        const sweepStatus = sweep.failed > 0 ? 'FAIL' : 'PASS'
        if (sweepStatus === 'FAIL') hardFailed = true
        emitSmoke('tool-sweep', sweepStatus, {
          discoveredCount: sweep.discoveredCount,
          sweptCount: sweep.sweptCount,
          passed: sweep.passed,
          degraded: sweep.degraded,
          schemaAudited: sweep.schemaAudited,
          externalRequired: sweep.externalRequired,
          failed: sweep.failed,
          bitmapPdfExtractedFigures: sweep.bitmapPdfExtractedFigures,
          failedTools: sweep.tools.filter(t => t.status === 'FAIL').map(t => ({ name: t.name, reason: t.reason })),
        })
      } catch (error) {
        hardFailed = true
        emitSmoke('tool-sweep', 'FAIL', { message: error instanceof Error ? error.message : String(error) })
      }
    }

    if (flags.uiAudit) {
      if (!flags.browser) {
        emitSmoke('ui-audit', 'EXTERNAL_REQUIRED', 'No Chromium/Edge executable found; pass --browser or set WERDEN_SMOKE_BROWSER')
      } else {
        try {
          const auditEvidence = await runUiAudit(ctx, load, flags.browser, { seedFixtures: true })
          emitSmoke('ui-audit', 'PASS', auditEvidence)
        } catch (error) {
          hardFailed = true
          emitSmoke('ui-audit', 'FAIL', { message: error instanceof Error ? error.message : String(error) })
        }
      }
    } else if (!flags.withBrowser) {
      emitSmoke('ui-check', 'NOT_RUN', 'Pass --with-browser or --ui-audit to run real Chromium/Edge workbench verification')
    } else if (!flags.browser) {
      emitSmoke('ui-check', 'EXTERNAL_REQUIRED', 'No Chromium/Edge executable found; pass --browser or set WERDEN_SMOKE_BROWSER')
    } else {
      try {
        const uiEvidence = await runBrowserCheck(ctx, load, flags.browser, ['数学研究分身', '数学证明探索者', '数学独立审稿人'])
        emitSmoke('ui-check', 'PASS', uiEvidence)
      } catch (error) {
        hardFailed = true
        emitSmoke('ui-check', 'FAIL', { message: error instanceof Error ? error.message : String(error) })
      }
    }
  } finally {
    await shutdown.shutdown(hardFailed ? 1 : 0)
  }
  return hardFailed ? 1 : 0
}

async function runUiAuditWorker(flags) {
  const root = realpathSync(process.cwd())
  const prefix = flags.dshInstall
  const release = flags.release ?? DEFAULT_DSH_RELEASE
  const { load, runProfile, createLaunchEnvironmentSnapshot, profileDir, scienceRoot, patchRows } = await prepareProfile(root, prefix, release, {
    externalChat: flags.externalChat,
    claudeExe: flags.claudeExe,
    codexExe: flags.codexExe,
    disable: flags.disable,
    patchFiles: flags.patchFiles,
  })
  const { ctx, shutdown } = await runProfile({
    profile: PROFILE_NAME,
    patchFiles: [],
    environment: createLaunchEnvironmentSnapshot([{ source: 'process', values: process.env }]),
    args: ['--host', '127.0.0.1', '--port', '0', '--no-open'],
  })
  let hardFailed = false
  try {
    assert.equal(realpathSync(ctx.profileContext.dir), realpathSync(profileDir))
    assert.equal(ctx.get('werdenWorkspace')?.dataRoot, scienceRoot, 'Science workspace bundle failed to activate')
    const disableCheck = verifyDisabledPlugins(ctx, flags.disable ?? [])
    emitSmoke('host-boot', 'PASS', {
      release,
      node: process.version,
      origin: ctx.webServer.getOrigin(),
      disabledPlugins: disableCheck.disabledPlugins,
      patchRowCount: patchRows.length,
    })
    if (!flags.browser) {
      emitSmoke('ui-audit', 'EXTERNAL_REQUIRED', 'No Chromium/Edge executable found; pass --browser or set WERDEN_SMOKE_BROWSER')
      hardFailed = true
    } else {
      const evidence = await runUiAudit(ctx, load, flags.browser, { seedFixtures: flags.seed })
      emitSmoke('ui-audit', 'PASS', evidence)
    }
  } catch (error) {
    hardFailed = true
    emitSmoke('ui-audit', 'FAIL', { message: error instanceof Error ? error.message : String(error) })
  } finally {
    await shutdown.shutdown(hardFailed ? 1 : 0)
  }
  return hardFailed ? 1 : 0
}

async function runToolSweepWorker(flags) {
  const root = realpathSync(process.cwd())
  const prefix = flags.dshInstall
  const release = flags.release ?? DEFAULT_DSH_RELEASE
  const { runProfile, createLaunchEnvironmentSnapshot, profileDir, scienceRoot, importsRoot, patchRows } = await prepareProfile(root, prefix, release, {
    externalChat: flags.externalChat,
    claudeExe: flags.claudeExe,
    codexExe: flags.codexExe,
    disable: flags.disable,
    patchFiles: flags.patchFiles,
  })
  const { ctx, shutdown } = await runProfile({
    profile: PROFILE_NAME,
    patchFiles: [],
    environment: createLaunchEnvironmentSnapshot([{ source: 'process', values: process.env }]),
    args: ['--host', '127.0.0.1', '--port', '0', '--no-open'],
  })
  let hardFailed = false
  const signal = AbortSignal.timeout(240_000)
  try {
    assert.equal(realpathSync(ctx.profileContext.dir), realpathSync(profileDir))
    assert.equal(ctx.get('werdenWorkspace')?.dataRoot, scienceRoot, 'Science workspace bundle failed to activate')
    const disableCheck = verifyDisabledPlugins(ctx, flags.disable ?? [])
    emitSmoke('host-boot', 'PASS', {
      release,
      node: process.version,
      origin: ctx.webServer.getOrigin(),
      disabledPlugins: disableCheck.disabledPlugins,
      patchRowCount: patchRows.length,
    })
    const sweep = await runToolSweep(ctx, scienceRoot, importsRoot, signal)
    if (sweep.failed > 0) hardFailed = true
    emitSmoke('tool-sweep', sweep.failed > 0 ? 'FAIL' : 'PASS', sweep)
    if (flags.out) {
      writeFileSync(resolve(flags.out), JSON.stringify(sweep, null, 2), 'utf8')
    }
  } catch (error) {
    hardFailed = true
    emitSmoke('tool-sweep', 'FAIL', { message: error instanceof Error ? error.message : String(error) })
  } finally {
    await shutdown.shutdown(hardFailed ? 1 : 0)
  }
  return hardFailed ? 1 : 0
}

async function runBenchWorker(flags) {
  const root = realpathSync(process.cwd())
  const prefix = flags.dshInstall
  const release = flags.release ?? DEFAULT_DSH_RELEASE
  const { runProfile, createLaunchEnvironmentSnapshot, profileDir, scienceRoot, importsRoot, patchRows } = await prepareProfile(root, prefix, release, {
    externalChat: flags.externalChat,
    claudeExe: flags.claudeExe,
    codexExe: flags.codexExe,
    disable: flags.disable,
    patchFiles: flags.patchFiles,
  })
  const { ctx, shutdown } = await runProfile({
    profile: PROFILE_NAME,
    patchFiles: [],
    environment: createLaunchEnvironmentSnapshot([{ source: 'process', values: process.env }]),
    args: ['--host', '127.0.0.1', '--port', '0', '--no-open'],
  })
  let hardFailed = false
  const signal = AbortSignal.timeout(240_000)
  try {
    assert.equal(realpathSync(ctx.profileContext.dir), realpathSync(profileDir))
    assert.equal(ctx.get('werdenWorkspace')?.dataRoot, scienceRoot, 'Science workspace bundle failed to activate')
    verifyDisabledPlugins(ctx, flags.disable ?? [])
    const api = await createOwnerApi(ctx, signal)
    const report = await runBenchmarkSuite(ctx, api, scienceRoot, importsRoot, {
      iterations: flags.iterations,
      scriptedLlm: flags.scriptedLlm || !process.env.DEEPSEEK_API_KEY,
      signal,
    })
    report.disabledPlugins = (flags.disable ?? []).map(resolveDisablePluginId)
    report.patchRowCount = patchRows.length
    if (flags.out) {
      writeFileSync(resolve(flags.out), JSON.stringify(report, null, 2), 'utf8')
    }
    console.log(`BENCH_REPORT ${JSON.stringify(report)}`)
  } catch (error) {
    hardFailed = true
    emitSmoke('bench', 'FAIL', { message: error instanceof Error ? error.message : String(error) })
  } finally {
    await shutdown.shutdown(hardFailed ? 1 : 0)
  }
  return hardFailed ? 1 : 0
}

async function runServeWorker(flags) {
  const root = realpathSync(process.cwd())
  if (flags.scriptedContinuity) {
    assert.equal(typeof process.send, 'function', 'Offline continuity must use the isolated launcher')
    assertIsolatedWorker(root, process.env)
  }
  const prefix = flags.dshInstall
  const release = flags.release ?? DEFAULT_DSH_RELEASE
  const port = Number.isInteger(flags.port) && flags.port >= 0 ? flags.port : 0
  const runtimeFile = join(root, 'lab-runtime.json')
  const stopFlag = join(root, 'lab-stop.flag')
  rmSync(stopFlag, { force: true })

  const { runProfile, createLaunchEnvironmentSnapshot, scienceRoot } = await prepareProfile(root, prefix, release, {
    bundleRoot: process.env.WERDEN_QA_BUNDLE_ROOT,
    externalChat: flags.externalChat,
    claudeExe: flags.claudeExe,
    codexExe: flags.codexExe,
    disable: flags.disable,
    patchFiles: flags.patchFiles,
  })

  const { ctx, shutdown } = await runProfile({
    profile: PROFILE_NAME,
    patchFiles: [],
    environment: createLaunchEnvironmentSnapshot([{ source: 'process', values: process.env }]),
    args: ['--host', '127.0.0.1', '--port', String(port), '--no-open'],
  })

  assert.equal(ctx.get('werdenWorkspace')?.dataRoot, scienceRoot, 'Science workspace bundle failed to activate')

  let offScripted = null
  if (flags.scriptedContinuity) {
    const reply = continuityResponder()
    offScripted = ctx.on('llm/stream', options => scriptedTextReply(options.signal, reply(options)))
  } else if (flags.scriptedLlm) {
    offScripted = ctx.on('llm/stream', options => scriptedTextReply(options.signal, '〔离线脚本回复〕科研工作台调试链路已接通，当前处于 --scripted-llm 离线模式。'))
  }

  const seeded = flags.seed ? seedLabWorkspace(ctx) : null
  const origin = ctx.webServer.getOrigin()
  const authUrl = hostAuthenticatedUrl(ctx, origin)
  const manifest = {
    pid: process.pid,
    origin,
    authUrl,
    stateDir: root,
    dataRoot: scienceRoot,
    dshHome: process.env.DSH_HOME,
    release,
    authMode: flags.inheritCliAuth ? 'inherited-local-cli' : 'isolated',
    externalChatEnabled: flags.externalChat,
    scriptedLlm: flags.scriptedLlm,
    ...(flags.scriptedContinuity ? { scriptedContinuity: true } : {}),
    claudeExecutable: flags.claudeExe ?? null,
    codexExecutable: flags.codexExe ?? null,
    seeded,
    startedAt: new Date().toISOString(),
  }
  writeFileSync(runtimeFile, JSON.stringify(manifest, null, 2), { mode: 0o600 })

  const publicSummary = { ...manifest, authUrl: `${origin}/?token=[local-only; see lab-runtime.json or banner]` }
  if (flags.scriptedContinuity) {
    process.send({ kind: 'continuity-ready', port: Number(new URL(origin).port) })
  } else if (flags.json) {
    console.log(`LAB_READY ${JSON.stringify(manifest)}`)
  } else {
    console.log('\n=== Werden-Science 真实隔离调试宿主已就绪 ===')
    console.log(`浏览器登录入口 (127.0.0.1 本地): ${authUrl}`)
    console.log(`Origin         : ${origin}`)
    console.log(`State / Data   : ${root}  (science: ${scienceRoot})`)
    console.log(`DSH 版本       : @deepseek-ai/dsh@${release} (Node ${process.version})`)
    console.log(`外部直聊开关   : ${flags.externalChat ? 'ON (experimentalExternalChat=true)' : 'OFF'}`)
    console.log(`CLI 认证模式   : ${manifest.authMode}${flags.scriptedLlm ? ' + scripted-llm 离线回复' : ''}`)
    console.log(`Claude 原生路径: ${manifest.claudeExecutable ?? '(未找到)'}`)
    console.log(`Codex  原生路径: ${manifest.codexExecutable ?? '(未找到)'}`)
    if (seeded) {
      console.log(`预置课题与成员 : topic=${seeded.topicId} | agents=${seeded.seededAgents.join(', ')}`)
    }
    console.log('\n任意 Agent / 终端可直接执行:')
    console.log(`  node scripts/agent-ecosystem-lab.mjs api --state-dir "${root}" GET snapshot`)
    console.log(`  node scripts/agent-ecosystem-lab.mjs api --state-dir "${root}" POST agents/list "{}"`)
    console.log(`  node scripts/agent-ecosystem-lab.mjs api --state-dir "${root}" POST runtimes/probe "{}"`)
    console.log(`  node scripts/agent-ecosystem-lab.mjs stop --state-dir "${root}"`)
    console.log(`LAB_READY ${JSON.stringify(publicSummary)}\n`)
  }

  await new Promise(resolveStop => {
    let closing = false
    const onStdinData = chunk => {
      if (String(chunk).trim().toLowerCase() === 'stop') finish()
    }
    const finish = () => {
      if (closing) return
      closing = true
      clearInterval(poll)
      process.off('SIGINT', finish)
      process.off('SIGTERM', finish)
      if (!process.stdin.isTTY) {
        process.stdin.off('data', onStdinData)
        process.stdin.pause()
        process.stdin.unref?.()
      }
      resolveStop()
    }
    process.on('SIGINT', finish)
    process.on('SIGTERM', finish)
    if (!process.stdin.isTTY) {
      process.stdin.setEncoding('utf8')
      process.stdin.on('data', onStdinData)
      process.stdin.resume()
      process.stdin.unref?.()
    }
    const poll = setInterval(() => {
      if (existsSync(stopFlag)) {
        rmSync(stopFlag, { force: true })
        finish()
      }
    }, 300)
    poll.unref?.()
  })

  try {
    offScripted?.()
    await shutdown.shutdown(0)
  } finally {
    rmSync(runtimeFile, { force: true })
  }
  return 0
}

function buildWorkerArgs(mode, flags, doctor) {
  const args = [
    SCRIPT_PATH,
    '--worker',
    mode,
    '--dsh-install',
    doctor.dsh.prefix,
    '--release',
    doctor.dsh.version,
    ...(flags.externalChat ? ['--external-chat'] : ['--no-external-chat']),
    ...(flags.inheritCliAuth ? ['--inherit-cli-auth'] : []),
    ...(flags.seed ? ['--seed'] : ['--no-seed']),
    ...(flags.scriptedLlm ? ['--scripted-llm'] : []),
    ...(flags.scriptedContinuity ? ['--ephemeral', '--scripted-continuity'] : []),
    ...(flags.withBrowser ? ['--with-browser'] : []),
    ...(flags.uiAudit ? ['--ui-audit'] : []),
    ...(flags.withToolSweep ? ['--with-tool-sweep'] : []),
    ...(flags.json ? ['--json'] : []),
    ...(flags.port ? ['--port', String(flags.port)] : []),
    ...(flags.iterations ? ['--iterations', String(flags.iterations)] : []),
    ...(flags.out ? ['--out', resolve(flags.out)] : []),
    ...((flags.disable ?? []).flatMap(id => ['--disable', id])),
    ...((flags.patchFiles ?? []).flatMap(file => ['--patch', resolve(file)])),
    ...(doctor.browser.found ? ['--browser', doctor.browser.path] : []),
    ...(doctor.cli.claude.found ? ['--claude-exe', doctor.cli.claude.path] : []),
    ...(doctor.cli.codex.found ? ['--codex-exe', doctor.cli.codex.path] : []),
  ]
  return args
}

function ensureHostPrereqs(doctor) {
  if (!doctor.node.ok) {
    throw new Error(`Node ${doctor.node.version} does not meet ${doctor.node.requirement}`)
  }
  if (!doctor.build.ready) {
    throw new Error(`Workspace packages are not built (${doctor.build.missing.slice(0, 5).join(', ')}). Run \`pnpm run build\` first.`)
  }
  if (!doctor.dsh.found) {
    throw new Error(`${doctor.dsh.reason}\nInstall with:\n  ${doctor.dsh.installHint}`)
  }
}

async function launchIsolatedWorker(mode, flags) {
  const doctor = collectDoctorReport(flags)
  ensureHostPrereqs(doctor)
  const tempRoot = realpathSync(tmpdir())
  const root = mkdtempSync(join(tempRoot, `werden-lab-${mode}-`))
  const env = buildLabEnv(root, process.env, { inheritCliAuth: flags.inheritCliAuth })
  for (const dir of [env.TEMP, join(root, 'roaming'), join(root, 'local')]) mkdirSync(dir, { recursive: true })
  try {
    const workerArgs = buildWorkerArgs(mode, flags, doctor)
    const status = await new Promise((resolveExit, rejectExit) => {
      const child = spawn(process.execPath, workerArgs, {
        cwd: root,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let outBuf = ''
      let errBuf = ''
      const timer = setTimeout(() => {
        child.kill()
      }, 300_000)
      const emitLine = line => {
        if (line.startsWith('SMOKE ')) {
          console.log(line)
        } else if (line.startsWith('BENCH_REPORT ')) {
          const rawJson = line.slice('BENCH_REPORT '.length)
          try {
            console.log(JSON.stringify(JSON.parse(rawJson), null, 2))
          } catch {
            console.log(rawJson)
          }
        }
      }
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', chunk => {
        outBuf += chunk
        const lines = outBuf.split(/\r?\n/)
        outBuf = lines.pop() ?? ''
        for (const line of lines) emitLine(line)
      })
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', chunk => {
        errBuf = (errBuf + chunk).slice(-8000)
      })
      child.on('error', err => {
        clearTimeout(timer)
        rejectExit(err)
      })
      child.on('close', code => {
        clearTimeout(timer)
        if (outBuf) emitLine(outBuf)
        if (code !== 0 && errBuf) {
          console.error(redactText(errBuf, [process.env.WERDEN_SMOKE_API_KEY]).slice(-4000))
        }
        resolveExit(code ?? 1)
      })
    })
    return status
  } finally {
    assert.equal(dirname(realpathSync(root)), tempRoot)
    assert(basename(root).startsWith(`werden-lab-${mode}-`))
    rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 })
  }
}

async function launchProbe(flags) {
  return launchIsolatedWorker('probe', flags)
}

async function launchServe(flags) {
  const doctor = collectDoctorReport(flags)
  ensureHostPrereqs(doctor)

  const ownsRoot = flags.ephemeral
  const root = ownsRoot
    ? mkdtempSync(join(realpathSync(tmpdir()), 'werden-lab-serve-'))
    : resolve(flags.stateDir ?? DEFAULT_STATE_DIR)

  if (!ownsRoot && flags.reset && existsSync(root)) {
    rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 })
  }
  mkdirSync(root, { recursive: true })

  const env = buildLabEnv(root, process.env, flags.scriptedContinuity ? { smokeApiKey: '' } : { inheritCliAuth: flags.inheritCliAuth })
  for (const dir of [env.TEMP, join(root, 'roaming'), join(root, 'local')]) mkdirSync(dir, { recursive: true })

  const workerArgs = buildWorkerArgs('serve', flags, doctor)
  const child = spawn(process.execPath, workerArgs, {
    cwd: root,
    env,
    // Never forward arbitrary provider/host output or authentication links in this mode.
    stdio: flags.scriptedContinuity ? ['ignore', 'ignore', 'ignore', 'ipc'] : 'inherit',
  })
  if (flags.scriptedContinuity) {
    child.on('message', message => {
      if (message?.kind === 'continuity-ready' && Number.isInteger(message.port) && message.port > 0 && message.port <= 65535) {
        console.log(`LAB_READY (offline continuity) http://127.0.0.1:${message.port} — local login: ${join(root, 'lab-runtime.json')}`)
      }
    })
  }

  const forwardStop = () => {
    try {
      writeFileSync(join(root, 'lab-stop.flag'), 'stop')
    } catch {
      child.kill()
    }
  }
  process.on('SIGINT', forwardStop)
  process.on('SIGTERM', forwardStop)

  const exitCode = await new Promise(resolveExit => {
    child.on('exit', code => resolveExit(code ?? 0))
  })
  process.off('SIGINT', forwardStop)
  process.off('SIGTERM', forwardStop)
  if (ownsRoot) {
    rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 })
  }
  return exitCode
}

async function runApiCommand(flags) {
  const stateDir = resolve(flags.stateDir ?? DEFAULT_STATE_DIR)
  const runtimePath = join(stateDir, 'lab-runtime.json')
  if (!existsSync(runtimePath)) {
    throw new Error(`No running lab host found at ${runtimePath}. Start one first with: pnpm run lab:ecosystem:serve`)
  }
  const runtime = JSON.parse(readFileSync(runtimePath, 'utf8'))
  assert.equal(new URL(runtime.origin).hostname, '127.0.0.1', 'Refusing non-loopback lab runtime')

  const [rawMethod, rawRoute, rawBody] = flags.positionals
  if (!rawMethod || !rawRoute) {
    throw new Error('Usage: api [--state-dir <dir>] [--rpc] <GET|POST|PUT|PATCH|DELETE> <route> [jsonBody]')
  }
  const method = rawMethod.toUpperCase()
  const route = rawRoute.replace(/^\/+/, '').replace(/^werden\/api\//, '')

  const signal = AbortSignal.timeout(flags.timeoutMs || 30_000)
  const login = await fetch(runtime.authUrl, { redirect: 'manual', signal })
  assert.equal(login.status, 303, `Owner cookie exchange failed (HTTP ${login.status})`)
  const cookie = login.headers.getSetCookie()[0]?.split(';')[0]
  assert(cookie, 'Host did not return owner session cookie')

  let url
  let fetchInit
  if (flags.rpc) {
    const payload = rawBody ? JSON.parse(rawBody) : {}
    url = `${runtime.origin}/api/werden/${route}`
    fetchInit = {
      method: 'POST',
      redirect: 'error',
      headers: { origin: runtime.origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method: `werden/${route}`, payload }),
      signal,
    }
  } else {
    url = `${runtime.origin}/werden/api/${route}`
    const headers = { origin: runtime.origin, cookie }
    fetchInit = { method, redirect: 'error', headers, signal }
    if (rawBody !== undefined) {
      headers['content-type'] = 'application/json'
      fetchInit.body = JSON.stringify(JSON.parse(rawBody))
    }
  }

  const response = await fetch(url, fetchInit)
  const text = await response.text()
  let parsed
  try {
    parsed = text ? JSON.parse(text) : null
  } catch {
    parsed = text
  }

  if (flags.raw) {
    console.log(typeof parsed === 'string' ? parsed : JSON.stringify(parsed))
  } else {
    console.log(JSON.stringify({ status: response.status, ok: response.ok, route, data: parsed }, null, 2))
  }
  return response.ok ? 0 : 1
}

async function runStopCommand(flags) {
  const stateDir = resolve(flags.stateDir ?? DEFAULT_STATE_DIR)
  const runtimePath = join(stateDir, 'lab-runtime.json')
  if (!existsSync(runtimePath)) {
    console.log(JSON.stringify({ stopped: false, reason: `No lab-runtime.json found in ${stateDir}` }))
    return 0
  }
  const runtime = JSON.parse(readFileSync(runtimePath, 'utf8'))
  writeFileSync(join(stateDir, 'lab-stop.flag'), 'stop')
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline && existsSync(runtimePath)) {
    await delay(150)
  }
  const clean = !existsSync(runtimePath)
  console.log(JSON.stringify({ stopped: clean, pid: runtime.pid, stateDir }))
  return clean ? 0 : 1
}

async function main() {
  const { command, flags } = parseContinuityArgs(process.argv.slice(2))

  if (flags.worker === 'probe') {
    process.exitCode = await runProbeWorker(flags)
    return
  }
  if (flags.worker === 'ui-audit') {
    process.exitCode = await runUiAuditWorker(flags)
    return
  }
  if (flags.worker === 'tool-sweep') {
    process.exitCode = await runToolSweepWorker(flags)
    return
  }
  if (flags.worker === 'bench') {
    process.exitCode = await runBenchWorker(flags)
    return
  }
  if (flags.worker === 'serve') {
    process.exitCode = await runServeWorker(flags)
    return
  }

  switch (command) {
    case 'help':
      printHelp()
      return
    case 'doctor': {
      const report = collectDoctorReport(flags)
      console.log(JSON.stringify(report, null, 2))
      process.exitCode = report.readyForRealHost ? 0 : 1
      return
    }
    case 'cli-probe': {
      const doctor = collectDoctorReport(flags)
      const report = await runDirectCliDiagnostics(
        flags.target,
        {
          claude: doctor.cli.claude.found ? doctor.cli.claude.path : undefined,
          codex: doctor.cli.codex.found ? doctor.cli.codex.path : undefined,
        },
        {
          inheritCliAuth: flags.inheritCliAuth,
          handshakeOnly: flags.handshakeOnly,
          timeoutMs: flags.timeoutMs,
          sourceEnv: process.env,
        },
      )
      console.log(JSON.stringify(report, null, 2))
      return
    }
    case 'probe': {
      process.exitCode = await launchProbe(flags)
      return
    }
    case 'ui-audit': {
      process.exitCode = await launchIsolatedWorker('ui-audit', flags)
      return
    }
    case 'tool-sweep': {
      process.exitCode = await launchIsolatedWorker('tool-sweep', flags)
      return
    }
    case 'bench': {
      process.exitCode = await launchIsolatedWorker('bench', flags)
      return
    }
    case 'serve': {
      process.exitCode = await launchServe(flags)
      return
    }
    case 'api': {
      process.exitCode = await runApiCommand(flags)
      return
    }
    case 'stop': {
      process.exitCode = await runStopCommand(flags)
      return
    }
    default:
      throw new Error(`Unknown subcommand "${command}". Run with --help for usage.`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH) {
  try {
    await main()
  } catch (error) {
    const detail =
      error instanceof Error
        ? [error.message, error.cause ? `cause: ${error.cause instanceof Error ? error.cause.message : String(error.cause)}` : '']
            .filter(Boolean)
            .join(' | ')
        : String(error)
    console.error(redactText(detail, [process.env.WERDEN_SMOKE_API_KEY]))
    process.exitCode = 1
  }
}
