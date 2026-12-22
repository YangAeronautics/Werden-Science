/**
 * Offline native DSH smoke for the community agent package contract.
 *
 * This deliberately boots two independent DSH profiles. The first profile exports a
 * custom dsh-native agent; the second imports and reviews that public archive, runs
 * a real native session with a deterministic transport, then exercises revision,
 * rollback, archive and restore. It never forwards credentials or executes package
 * code (agent packages are data-only JSON/Markdown archives).
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
const hostLab = () => import('./agent-ecosystem-lab.mjs')
import { redactText, buildLabEnv, discoverDshInstall, DEFAULT_DSH_RELEASE } from './agent-ecosystem-lab-core.mjs'

export const DEFAULT_AGENT_ID = 'werden-evidence-review'
export const SAMPLE_DIGEST = 'db53ed0e29165379155b63d1d19def4c1b85493a591ea3c80dc51a7add05966b'
export const DEFAULT_TIMEOUT_MS = 90_000
const SCRIPT_PATH = fileURLToPath(import.meta.url)
const PROFILE_NAME = 'science-ecosystem-lab'

export function parseAgentPackageArgs(argv) {
  const flags = { community: false, archive: undefined, outArchive: undefined, dshInstall: undefined, timeoutMs: DEFAULT_TIMEOUT_MS, keep: false, worker: false, input: undefined }
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index]
    if (['--archive','--out-archive','--dsh-install','--input'].includes(value) && (!argv[index+1] || argv[index+1].startsWith('--'))) throw new Error('MISSING_ARGUMENT')
    if (value === '--community') flags.community = true
    else if (value === '--archive') flags.archive = argv[++index]
    else if (value === '--out-archive') flags.outArchive = argv[++index]
    else if (value === '--dsh-install') flags.dshInstall = argv[++index]
    else if (value === '--timeout-ms') flags.timeoutMs = Number(argv[++index])
    else if (value === '--keep') flags.keep = true
    else if (value === '--worker') flags.worker = true
    else if (value === '--input') flags.input = argv[++index]
    else if (value === '--help' || value === '-h') flags.help = true
    else throw new Error(`UNKNOWN_ARG:${value}`)
  }
  if (!Number.isSafeInteger(flags.timeoutMs) || flags.timeoutMs < 5_000) throw new Error('INVALID_TIMEOUT')
  if (flags.community && (flags.archive || flags.outArchive || flags.input)) throw new Error('INCOMPATIBLE_INPUT')
  if (flags.input && !flags.worker) throw new Error('INTERNAL_OPTION')
  return flags
}

export function buildCustomEvidenceSpec(id = DEFAULT_AGENT_ID, systemPrompt = '你是证据审阅员。仅根据用户提供的公开证据，核对主张与出处是否一致；无法确认时明确说明。') {
  return {
    id, name: '证据审阅员', role: '公开证据审阅', kind: 'custom', runtime: 'dsh-native', mode: 'primary',
    visibility: 'topbar', model: 'auto', tone: 2, skills: [], plugins: [], mcpServers: [],
    permissions: { default: 'restrict', write_werden_dir: 'deny', mcp: 'deny', overrides: {} },
    systemPrompt,
  }
}

export function assertIsolatedEnvironment(env, root) {
  assert.equal(env.DSH_HOME, join(root, 'dsh'))
  assert.equal(env.HOME, root)
  assert.equal(env.USERPROFILE, root)
  assert.equal(env.DEEPSEEK_API_KEY, undefined)
  assert.equal(env.WERDEN_SMOKE_API_KEY, undefined)
  for (const key of ['TEMP', 'APPDATA', 'LOCALAPPDATA']) assert.equal(typeof env[key], 'string')
}

async function waitForTurn(ctx, sessionId, timeoutMs) {
  const session = () => ctx.agents.get(sessionId)?.session
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const events = session()?.snapshotEvents?.() ?? []
    const end = events.findLast(event => event.type === 'turn/end')
    if (end) {
      if (end.data.reason.kind !== 'completed') throw new Error(`DSH_TURN_FAILED ${redactText(JSON.stringify(end.data.reason)).slice(0,500)} events=${events.map(event => event.type).slice(-18).join(',')}`)
      return { events, end }
    }
    await new Promise(resolveWait => setTimeout(resolveWait, 40))
  }
  throw new Error(`NATIVE_TURN_TIMEOUT:${sessionId}`)
}

async function boot(root, prefix, timeoutMs) {
  const env = buildLabEnv(root, {}, { inheritCliAuth: false, smokeApiKey: '' })
  assertIsolatedEnvironment(env, root)
  for (const directory of [env.TEMP, env.APPDATA, env.LOCALAPPDATA, env.DSH_HOME]) mkdirSync(directory, { recursive: true })
  process.env.DSH_HOME = env.DSH_HOME
  const { prepareProfile } = await hostLab()
  const { runProfile, createLaunchEnvironmentSnapshot, profileDir, scienceRoot, importsRoot } = await prepareProfile(root, prefix, DEFAULT_DSH_RELEASE, {
    externalChat: false,
    disable: [],
    patchFiles: [],
  })
  const launched = await runProfile({
    profile: PROFILE_NAME,
    patchFiles: [],
    environment: createLaunchEnvironmentSnapshot([{ source: 'process', values: env }]),
    args: ['--host', '127.0.0.1', '--port', '0', '--no-open'],
  })
  assert.equal(realPath(launched.ctx.profileContext.dir), realPath(profileDir))
  assert.equal(launched.ctx.werdenWorkspace.dataRoot, scienceRoot)
  return { ...launched, env, importsRoot, timeoutMs }
}

function realPath(path) {
  return resolve(path)
}

async function runExportWorker(root, prefix, timeoutMs) {
  const host = await boot(root, prefix, timeoutMs)
  const { ctx, shutdown } = host
  const signal = AbortSignal.timeout(timeoutMs)
  let failed = false
  try {
    const api = await (await hostLab()).createOwnerApi(ctx, signal)
    const topicId = randomUUID()
    ctx.werdenWorkspace.upsertTopic({ id: topicId, slug: 'agent-package-export', title: 'Agent package export', phase: 'surveying', updatedAt: Date.now() })
    const saved = await api.ok('POST', 'agents/save', { expectedRevision: 0, spec: buildCustomEvidenceSpec() })
    const exported = await api.ok('POST', 'agents/export-bundle', {
      ids: [DEFAULT_AGENT_ID], publisherId: 'yangaeronautics', publisherName: 'Werden Science Community', license: 'MIT', version: '1.0.0',
    })
    assert.equal(exported.manifest.entryAgentId, DEFAULT_AGENT_ID)
    assert.equal(exported.manifest.publisher.id, 'yangaeronautics')
    assert.equal(exported.manifest.publisher.displayName, 'Werden Science Community')
    assert.equal(exported.manifest.license, 'MIT')
    assert.equal(exported.manifest.version, '1.0.0')
    assert.equal(exported.manifest.permissions.network, 'none')
    assert.equal(exported.manifest.permissions.subprocess, false)
    assert.equal(exported.canConfirm, true)
    assert(typeof exported.archiveBase64 === 'string' && exported.archiveBase64.length > 0, 'EXPORT_ARCHIVE_MISSING')
    return { kind: 'export', savedRevision: saved.revision, manifest: exported.manifest, archiveBase64: exported.archiveBase64 }
  } catch (error) {
    failed = true
    process.stderr.write(`AGENT_PACKAGE_WORKER_ERROR ${redactText(error instanceof Error ? error.message : String(error))}\n`)
    throw error
  } finally {
    await shutdown.shutdown(failed ? 1 : 0)
  }
}

async function runImportWorker(root, prefix, timeoutMs, archiveBase64) {
  const host = await boot(root, prefix, timeoutMs)
  const { ctx, shutdown } = host
  const signal = AbortSignal.timeout(timeoutMs)
  let failed = false
  try {
    const api = await (await hostLab()).createOwnerApi(ctx, signal)
    let preview
    if (archiveBase64 === undefined) {
      const response = await api.ok('POST','agents/community-search',{query:'证据审阅员'})
      const id = `community/yangaeronautics/${DEFAULT_AGENT_ID}`
      const item = response.items.find(row => row.id === id && row.version === '1.0.0')
      if (!item) throw new Error('COMMUNITY_NOT_PUBLISHED')
      assert.equal(item.sha256, SAMPLE_DIGEST, 'COMMUNITY_DIGEST_CHANGED')
      preview = await api.ok('POST','agents/community-preview',{id,version:item.version,sha256:SAMPLE_DIGEST})
    } else {
      preview = await api.ok('POST', 'agents/import-preview', { archiveBase64 })
    }
    assert.equal(preview.sha256,SAMPLE_DIGEST,'UNREVIEWED_SAMPLE')
    assert.equal(preview.agents.length,1)
    assert.deepEqual(preview.agents[0],buildCustomEvidenceSpec())
    assert.equal((await api.ok('POST','agents/list',{})).some(row=>row.id===DEFAULT_AGENT_ID),false)
    const entryAgentId = preview.manifest?.entryAgentId
    assert(typeof entryAgentId === 'string' && entryAgentId.length > 0, 'IMPORT_ENTRY_AGENT_MISSING')
    assert.equal(preview.manifest.permissions?.network, 'none')
    assert.equal(preview.manifest.permissions?.subprocess, false)
    assert.deepEqual(preview.manifest.dependencies?.skills ?? [], [])
    assert.deepEqual(preview.manifest.dependencies?.plugins ?? [], [])
    assert.deepEqual(preview.manifest.dependencies?.mcp ?? [], [])
    assert.equal(preview.canConfirm, true)
    assert.deepEqual(preview.conflicts, [])
    assert(typeof preview.previewToken === 'string' && preview.previewToken.length > 0, 'IMPORT_PREVIEW_TOKEN_MISSING')
    const imported = await api.ok('POST', 'agents/import-confirm', { previewToken: preview.previewToken, reviewed: true, conflict: 'reject' })
    const importedAgent = imported.agents.find(row => row.id === entryAgentId)
    assert(importedAgent, 'IMPORTED_AGENT_MISSING')
    assert.equal(imported.entryAgentId, entryAgentId)
    assert.equal(importedAgent.provenance.source,archiveBase64 === undefined ? 'community' : 'local')
    assert.equal(importedAgent.provenance.sourceCommit,SAMPLE_DIGEST)
    assert.equal(importedAgent.permissions.default, 'restrict')
    assert.equal(importedAgent.permissions.mcp, 'deny')

    const topicId = randomUUID()
    ctx.werdenWorkspace.upsertTopic({ id: topicId, slug: 'agent-package-import', title: 'Agent package import', phase: 'surveying', updatedAt: Date.now() })
    const task = '证据 A：样本量为 12。主张：样本量为 20。请核对是否一致。'
    const requests = []
    const off = ctx.on('llm/stream', options => {
      options.signal?.throwIfAborted()
      if (!JSON.stringify(options.messages ?? []).includes(task)) throw new Error('NATIVE_TASK_MISSING')
      requests.push({ sessionId: options.sessionId })
      if (!JSON.stringify([options.system, options.messages]).includes(importedAgent.systemPrompt)) throw new Error('NATIVE_CONTEXT_PROMPT_MISSING')
      return (async function* reply() {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: `不一致。证据 A 为 12，主张为 20。native-evidence-ok:${entryAgentId}` }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: `不一致。证据 A 为 12，主张为 20。native-evidence-ok:${entryAgentId}` } }
        yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 6, totalTokens: 18 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    })
    try {
      const binding = await ctx.werdenAgents.ensureSession({ presetId: entryAgentId, topicId, fresh: true }, signal)
      const native = ctx.agents.get(binding.sessionId)
      assert(native, 'NATIVE_SESSION_MISSING')
      assert.equal(native.session.header.agentPreset, entryAgentId)
      assert.equal(binding.agentRevision, importedAgent.revision)
      await ctx.sessionController.prompt({ sessionId: binding.sessionId, requestId: 'agent-package-evidence-turn', mode: 'queue', form: 'task', content: [{ type: 'text', text: task }] }, signal)
      const completed = await waitForTurn(ctx, binding.sessionId, timeoutMs)
      assert.equal(completed.end.data.reason.kind, 'completed')
      assert(completed.events.some(event => JSON.stringify(event).includes(`native-evidence-ok:${entryAgentId}`)), 'NATIVE_REPLY_MISSING')
    } finally {
      off()
    }

    const edited = await api.ok('POST', 'agents/save', { expectedRevision: importedAgent.revision, spec: { ...importedAgent, systemPrompt: '编辑后的证据回执。' } })
    const rolledBack = await api.ok('POST', 'agents/rollback', { id: entryAgentId, expectedRevision: edited.revision, revision: 1 })
    assert.equal(rolledBack.revision, edited.revision + 1)
    assert.equal(rolledBack.systemPrompt, importedAgent.systemPrompt)
    const archived = await api.ok('POST', 'agents/delete', { id: entryAgentId, expectedRevision: rolledBack.revision })
    assert.equal(archived.archived, true)
    const restored = await api.ok('POST', 'agents/restore', { id: entryAgentId, expectedRevision: archived.revision })
    assert.equal(restored.archived, false)
    const revisions = (await api.ok('POST','agents/revisions',{id:entryAgentId})).map(row => row.revision).reverse()
    assert.deepEqual(revisions,[importedAgent.revision, edited.revision, rolledBack.revision, archived.revision, restored.revision])
    assert(new Set(revisions).size >= 5)
    const restoredRequests = []
    const offRestored = ctx.on('llm/stream', options => {
      options.signal?.throwIfAborted()
      restoredRequests.push({ sessionId: options.sessionId })
      if (!JSON.stringify([options.system, options.messages]).includes(restored.systemPrompt)) throw new Error('RESTORED_CONTEXT_PROMPT_MISSING')
      return (async function* reply() {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: `native-evidence-ok:${entryAgentId}:restored` }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: `native-evidence-ok:${entryAgentId}:restored` } }
        yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 6, totalTokens: 18 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    })
    try {
      const restoredBinding = await ctx.werdenAgents.ensureSession({ presetId: entryAgentId, topicId, fresh: true }, signal)
      assert.equal(restoredBinding.agentRevision, restored.revision)
      assert.notEqual(restoredBinding.sessionId, requests[0]?.sessionId)
      const restoredNative = ctx.agents.get(restoredBinding.sessionId)
      assert(restoredNative, 'RESTORED_NATIVE_SESSION_MISSING')
      assert.equal(restoredNative.session.header.agentPreset, entryAgentId)
      await ctx.sessionController.prompt({ sessionId: restoredBinding.sessionId, requestId: 'agent-package-restored-turn', mode: 'queue', form: 'task', content: [{ type: 'text', text: '请复核恢复后的公开证据上下文。' }] }, signal)
      const restoredCompleted = await waitForTurn(ctx, restoredBinding.sessionId, timeoutMs)
      assert.equal(restoredCompleted.end.data.reason.kind, 'completed')
      assert(restoredCompleted.events.some(event => JSON.stringify(event).includes(`native-evidence-ok:${entryAgentId}:restored`)), 'RESTORED_REPLY_MISSING')
    } finally {
      offRestored()
    }
    // Market smoke: a portable Skill is scanned, previewed, confirmed into the private Skill root,
    // and a metadata-only plugin manifest is validated without executing plugin code.
    const skillContent = '---\nname: smoke-evidence\ndescription: 核对公开证据\n---\n只依据用户提供的公开材料核对主张。'
    const skillPreview = await api.ok('POST', 'skills/upload-preview', { content: skillContent, publisherId: 'yangaeronautics', publisherName: 'Werden Science Community', version: '1.0.0', license: 'MIT' })
    assert.equal(skillPreview.canConfirm, true)
    assert(typeof skillPreview.previewToken === 'string' && typeof skillPreview.archiveBase64 === 'string', 'SKILL_PREVIEW_MISSING')
    const denied = await api.raw('POST', 'skills/import-confirm', { previewToken: skillPreview.previewToken, reviewed: false })
    assert.equal(denied.status, 400)
    const skillInstalled = await api.ok('POST', 'skills/import-confirm', { previewToken: skillPreview.previewToken, reviewed: true })
    assert.equal(skillInstalled.installed, 'smoke-evidence')
    assert(existsSync(join(host.ctx.werdenWorkspace.dataRoot, 'skills', 'smoke-evidence', 'SKILL.md')), 'SKILL_NOT_WRITTEN')
    const localSkills = await api.ok('POST', 'skills/local-list', {})
    assert(localSkills.items.some(item => item.id === 'smoke-evidence'), 'LOCAL_SKILL_NOT_LISTED')
    const pluginManifest = JSON.stringify({ schemaVersion: 'werden-plugin.v1', id: 'community/yangaeronautics/smoke-exporter', name: 'Smoke Exporter', version: '1.0.0', publisher: { id: 'yangaeronautics', displayName: 'Werden Science Community' }, license: 'MIT', description: 'Metadata-only smoke fixture', compatibility: { dsh: '>=0.2.2-rc.5 <0.3.0-0' }, source: { type: 'npm', package: '@yangaeronautics/smoke-exporter', url: 'https://www.npmjs.com/package/@yangaeronautics/smoke-exporter' }, permissions: { network: 'none', subprocess: false, credentials: [] }, provenance: { source: 'local' } })
    const pluginPreview = await api.ok('POST', 'plugins/upload-preview', { content: pluginManifest })
    assert.equal(pluginPreview.canConfirm, true)
    assert.equal(pluginPreview.path, 'packages/yangaeronautics/smoke-exporter/1.0.0/plugin.werden-plugin.json')
    return { kind: 'import', preview: { manifest: preview.manifest, findings: preview.findings, conflicts: preview.conflicts }, imported: importedAgent, native: { sessionId: requests[0]?.sessionId, requestCount: requests.length, restoredSessionId: restoredRequests[0]?.sessionId }, lifecycle: { edited, rolledBack, archived, restored, revisions }, market: { skill: { installed: skillInstalled.installed, source: skillInstalled.source }, pluginManifest: pluginPreview.path } }
  } catch (error) {
    failed = true
    process.stderr.write(`AGENT_PACKAGE_WORKER_ERROR ${redactText(error instanceof Error ? error.message : String(error))}\n`)
    throw error
  } finally {
    await shutdown.shutdown(failed ? 1 : 0)
  }
}

async function runWorker(flags) {
  const root = realPath(process.cwd())
  const prefix = flags.dshInstall ?? discoverDshInstall({ env: process.env }).prefix
  if (!prefix) throw new Error('DSH_INSTALL_MISSING: pass --dsh-install or set WERDEN_SMOKE_INSTALL')
  const archiveBase64 = flags.input ? readFileSync(flags.input, 'utf8') : undefined
  const result = flags.input || flags.community ? await runImportWorker(root, prefix, flags.timeoutMs, archiveBase64) : await runExportWorker(root, prefix, flags.timeoutMs)
  process.stdout.write(`AGENT_PACKAGE_RESULT ${JSON.stringify(result)}\n`)
}

const unpublished = JSON.stringify({ status: 'BLOCKED', check: 'community-main-install', reason: 'COMMUNITY_NOT_PUBLISHED' })

export function parseWorkerReceipt(code, stdout, stderr, community) {
  const lines = stdout.trimEnd().split(/\r?\n/)
  if (community && code === 2 && lines.at(-1) === unpublished) throw new Error('COMMUNITY_NOT_PUBLISHED')
  const results = lines.filter(line => line.startsWith('AGENT_PACKAGE_RESULT '))
  if (code !== 0 || results.length !== 1) throw new Error(`AGENT_PACKAGE_WORKER_FAILED:${code}:${redactText(stderr).slice(-1000)}`)
  return JSON.parse(results[0].slice('AGENT_PACKAGE_RESULT '.length))
}

function spawnWorker(root, prefix, timeoutMs, input, community = false) {
  return new Promise((resolveWorker, rejectWorker) => {
    const env = buildLabEnv(root, {}, { inheritCliAuth: false, smokeApiKey: '' })
    assertIsolatedEnvironment(env, root)
    for (const directory of [env.TEMP, env.APPDATA, env.LOCALAPPDATA, env.DSH_HOME]) mkdirSync(directory, { recursive: true })
    const args = [SCRIPT_PATH, '--worker', '--dsh-install', prefix, '--timeout-ms', String(timeoutMs)]
    if (input) args.push('--input', input)
    if (community) args.push('--community')
    const child = spawn(process.execPath, args, { cwd: root, env, timeout: timeoutMs * 2 + 120000, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-8000) })
    child.on('error', rejectWorker)
    child.on('close', code => {
      try { resolveWorker(parseWorkerReceipt(code, stdout, stderr, community)) }
      catch (error) { rejectWorker(error) }
    })
  })
}

async function main() {
  const flags = parseAgentPackageArgs(process.argv.slice(2))
  if (flags.help) {
    console.log('node scripts/agent-package-lab.mjs [--community | --archive reviewed-example.zip] [--out-archive file.zip] [--dsh-install prefix] [--timeout-ms ms]')
    return
  }
  if (flags.worker) {
    await runWorker(flags)
    return
  }
  const doctor = discoverDshInstall({ explicitPrefix: flags.dshInstall, env: process.env })
  if (!doctor.found) {
    console.log(JSON.stringify({ status: 'EXTERNAL_REQUIRED', check: 'dsh-native-package-smoke', reason: doctor.reason, installHint: doctor.installHint }))
    process.exitCode = 2
    return
  }
  const rootA = mkdtempSync(join(resolve(tmpdir()), 'werden-agent-package-export-'))
  const rootB = mkdtempSync(join(resolve(tmpdir()), 'werden-agent-package-import-'))
  let inputPath
  try {
    if (flags.community) {
      const imported = await spawnWorker(rootB,doctor.prefix,flags.timeoutMs,undefined,true)
      console.log(JSON.stringify({status:'PASS',check:'community-main-install',dsh:doctor.version,transport:'scripted',sha256:SAMPLE_DIGEST,native:imported.native,revisions:imported.lifecycle.revisions,market:imported.market},null,2))
      return
    }
    if (flags.archive) {
      const info = lstatSync(resolve(flags.archive))
      assert(info.isFile() && info.size <= 180 * 1024, 'INVALID_SAMPLE_FILE')
    }
    const exported = flags.archive ? { archiveBase64: readFileSync(resolve(flags.archive), 'base64'), manifest: null } : await spawnWorker(rootA, doctor.prefix, flags.timeoutMs)
    inputPath = join(rootB, 'public-agent.werden-agent.b64')
    writeFileSync(inputPath, exported.archiveBase64, { encoding: 'utf8', mode: 0o600 })
    const imported = await spawnWorker(rootB, doctor.prefix, flags.timeoutMs, inputPath)
    if (flags.outArchive) {
      const archiveBytes = Buffer.from(exported.archiveBase64, 'base64')
      mkdirSync(dirname(resolve(flags.outArchive)), { recursive: true })
      writeFileSync(resolve(flags.outArchive), archiveBytes, { mode: 0o600, flag: 'wx' })
    }
    console.log(JSON.stringify({status:'PASS',check:flags.archive ? 'reviewed-archive-install' : 'two-profile-roundtrip',
      dsh:doctor.version, transport:'scripted',sha256:SAMPLE_DIGEST,entry:imported.imported.id,native:imported.native,
      revisions:imported.lifecycle.revisions,market:imported.market,...(flags.keep ? {roots:[rootA,rootB]} : {})},null,2))
  } finally {
    if (!flags.keep) {
      rmSync(rootA, { recursive: true, force: true, maxRetries: 4 })
      rmSync(rootB, { recursive: true, force: true, maxRetries: 4 })
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH) {
  main().catch(error => {
    if (error instanceof Error && error.message === 'COMMUNITY_NOT_PUBLISHED') {
      console.log(unpublished)
      process.exitCode = 2
    } else { console.error(redactText(error instanceof Error ? error.message : String(error))); process.exitCode = 1 }
  })
}
