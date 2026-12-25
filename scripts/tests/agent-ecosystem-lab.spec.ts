import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildLabEnv,
  buildProfilePatchRows,
  classifyCliOutcome,
  computeLatencyStats,
  DEFAULT_DSH_RELEASE,
  RC5_ACCEPTANCE_RELEASE,
  discoverDshInstall,
  estimateTokens,
  loadPatchRowsFromFile,
  makeBitmapPdf,
  parseLabArgs,
  redactText,
  resolveDisablePluginId,
  resolveNativeCliExecutable,
  runClaudeInteractiveProbe,
  runCodexAppServerProbe,
  SUPPORTED_DSH_RELEASES,
  verifyDshInstall,
} from '../agent-ecosystem-lab-core.mjs'

const temps: string[] = []
function makeTemp(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

afterEach(() => {
  while (temps.length > 0) {
    rmSync(temps.pop()!, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 })
  }
})

describe('agent-ecosystem-lab core helpers', () => {
  it('strictly isolates environment by default and keeps DSH_HOME isolated even with --inherit-cli-auth', () => {
    const root = join(tmpdir(), 'lab-root')
    const source = {
      PATH: '/usr/bin',
      HOME: '/daily/home',
      USERPROFILE: 'C:\\Home\\daily',
      APPDATA: 'C:\\Home\\daily\\AppData\\Roaming',
      LOCALAPPDATA: 'C:\\Home\\daily\\AppData\\Local',
      DSH_HOME: '/daily/dsh',
      DEEPSEEK_API_KEY: 'sk-daily-secret-12345678901234567890',
      MINERU_API_KEY: 'unrelated-mineru-key',
      DIGUP_MODELS: '/daily/digup-models',
      HTTP_PROXY: 'http://proxy.example:8080',
      CLAUDE_CONFIG_DIR: 'C:\\Home\\daily\\.claude',
      CODEX_HOME: 'C:\\Home\\daily\\.codex',
    }

    const isolated = buildLabEnv(root, source, { inheritCliAuth: false })
    expect(isolated.DSH_HOME).toBe(join(root, 'dsh'))
    expect(isolated.HOME).toBe(root)
    expect(isolated.USERPROFILE).toBe(root)
    expect(isolated.DEEPSEEK_API_KEY).toBeUndefined()
    expect(isolated.MINERU_API_KEY).toBeUndefined()
    expect(isolated.DIGUP_MODELS).toBeUndefined()
    const acceptance = buildLabEnv(root, { ...source, WERDEN_SMOKE_MINERU_API_KEY: 'dedicated-mineru', WERDEN_SMOKE_DIGUP_MODELS: '/fixtures/models' })
    expect(acceptance.MINERU_API_KEY).toBe('dedicated-mineru')
    expect(acceptance.DIGUP_MODELS).toBe('/fixtures/models')
    expect(acceptance.DSH_HOME).toBe(join(root, 'dsh'))
    expect(isolated.HTTP_PROXY).toBeUndefined()
    expect(isolated.CLAUDE_CONFIG_DIR).toBeUndefined()
    expect(isolated.CODEX_HOME).toBeUndefined()

    const inherited = buildLabEnv(root, source, { inheritCliAuth: true, smokeApiKey: 'dedicated-key' })
    expect(inherited.DSH_HOME).toBe(join(root, 'dsh'))
    expect(inherited.TEMP).toBe(join(root, 'tmp'))
    expect(inherited.USERPROFILE).toBe('C:\\Home\\daily')
    expect(inherited.CLAUDE_CONFIG_DIR).toBe('C:\\Home\\daily\\.claude')
    expect(inherited.CODEX_HOME).toBe('C:\\Home\\daily\\.codex')
    expect(inherited.HTTP_PROXY).toBe('http://proxy.example:8080')
    expect(inherited.DEEPSEEK_API_KEY).toBe('dedicated-key')
  })

  it('redacts query tokens, bearer credentials, API keys, masked prefixes, ANSI codes, and explicit secrets', () => {
    const raw =
      '\x1b[31morigin=http://127.0.0.1:8080/?token=secret123\x1b[0m Authorization: Bearer abcdef1234567890 api_key=my_secret_val sk-FIXTURE***FIXTURE custom-tok-9999'
    const safe = redactText(raw, ['custom-tok-9999'])
    expect(safe).not.toContain('secret123')
    expect(safe).not.toContain('abcdef1234567890')
    expect(safe).not.toContain('my_secret_val')
    expect(safe).not.toContain('sk-FIXTURE')
    expect(safe).not.toContain('\x1b[31m')
    expect(safe).not.toContain('custom-tok-9999')
    expect(safe).toContain('?[redacted]')
  })

  it('unwraps native Windows .exe executables behind .ps1 npm shims for claude and codex', () => {
    const root = makeTemp('werden-lab-shims-')
    const claudeExe = join(root, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')
    const codexExe = join(
      root,
      'node_modules',
      '@openai',
      'codex',
      'node_modules',
      '@openai',
      'codex-win32-x64',
      'vendor',
      'x86_64-pc-windows-msvc',
      'bin',
      'codex.exe',
    )
    mkdirSync(join(root, 'node_modules', '@anthropic-ai', 'claude-code', 'bin'), { recursive: true })
    mkdirSync(
      join(root, 'node_modules', '@openai', 'codex', 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin'),
      { recursive: true },
    )
    writeFileSync(join(root, 'claude.ps1'), '# shim')
    writeFileSync(join(root, 'codex.ps1'), '# shim')
    writeFileSync(claudeExe, 'MZ')
    writeFileSync(codexExe, 'MZ')

    const claude = resolveNativeCliExecutable('claude', { platform: 'win32', env: { PATH: `${root}${delimiter}` } })
    const codex = resolveNativeCliExecutable('codex', { platform: 'win32', env: { PATH: `${root}${delimiter}` } })
    expect(claude).toMatchObject({ found: true, path: claudeExe, source: 'shim-unwrapped' })
    expect(codex).toMatchObject({ found: true, path: codexExe, source: 'shim-unwrapped' })

    const badExplicit = resolveNativeCliExecutable('claude', { platform: 'win32', explicitPath: join(root, 'claude.ps1') })
    expect(badExplicit.found).toBe(false)
    expect(badExplicit.reason).toContain('.exe')
  })

  it('discovers and validates exact DSH release installations', () => {
    const tempRoot = makeTemp('werden-lab-dsh-')
    const rc5Dir = join(tempRoot, 'werden-host-cli-rc5')
    const dshPkgDir = join(rc5Dir, 'node_modules', '@deepseek-ai', 'dsh')
    mkdirSync(dshPkgDir, { recursive: true })
    writeFileSync(join(dshPkgDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: DEFAULT_DSH_RELEASE }))

    const found = discoverDshInstall({ tempDir: tempRoot, env: {} })
    expect(found).toMatchObject({ found: true, prefix: rc5Dir, version: DEFAULT_DSH_RELEASE, source: 'temp-cache' })
    expect(() => verifyDshInstall(rc5Dir, 'latest')).toThrow(/Unsupported/)
    expect(() => verifyDshInstall(rc5Dir, '0.2.3-alpha.3')).toThrow(/Unsupported/)

    expect(DEFAULT_DSH_RELEASE).toBe('0.3.0-rc.4')
    expect(RC5_ACCEPTANCE_RELEASE).toBe('0.3.0-rc.5')
    expect(SUPPORTED_DSH_RELEASES).toEqual([DEFAULT_DSH_RELEASE, RC5_ACCEPTANCE_RELEASE])
    const candidateDir = join(tempRoot, 'werden-host-cli-candidate-rc5')
    const candidatePkgDir = join(candidateDir, 'node_modules', '@deepseek-ai', 'dsh')
    mkdirSync(candidatePkgDir, { recursive: true })
    writeFileSync(join(candidatePkgDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.3.0-rc.5' }))
    expect(verifyDshInstall(candidateDir, '0.3.0-rc.5')).toMatchObject({ version: '0.3.0-rc.5' })
    expect(() => verifyDshInstall(candidateDir, '0.3.0-rc.6')).toThrow(/Unsupported/)
    expect(discoverDshInstall({ tempDir: tempRoot, env: {}, release: '0.3.0-rc.5' })).toMatchObject({
      found: true,
      prefix: candidateDir,
      version: '0.3.0-rc.5',
    })
  })

  it('classifies invalid CLI flags, strict config errors, auth failures, early EOF, and exit-nonzero-after-result accurately', () => {
    expect(classifyCliOutcome({ exitCode: 1, stderrLines: ['Error: config.toml:4:1: unknown configuration field `disable_response_storage`'], frameCount: 0 }).category).toBe(
      'INVALID_USER_CONFIG_STRICT',
    )
    expect(classifyCliOutcome({ exitCode: 2, stderrLines: ["error: unexpected argument '--strict-config' found"], frameCount: 0 }).category).toBe(
      'INVALID_CLI_FLAG',
    )
    expect(classifyCliOutcome({ exitCode: 1, stderrLines: ['Not logged in. Please run login'], frameCount: 0 }).category).toBe('AUTH_REQUIRED')
    expect(classifyCliOutcome({ exitCode: 1, stderrLines: [], frameCount: 0, handshakeOk: false }).category).toBe('EARLY_EOF')
    expect(classifyCliOutcome({ exitCode: 1, stderrLines: [], frameCount: 3, handshakeOk: true, gotResult: true }).category).toBe(
      'EXIT_NONZERO_AFTER_RESULT',
    )
    expect(classifyCliOutcome({ exitCode: 0, stderrLines: [], frameCount: 3, handshakeOk: true, gotResult: true }).category).toBe('FIRST_TURN_OK')
  })

  it('parses subcommand flags and API positionals cleanly', () => {
    const parsed = parseLabArgs(['api', '--state-dir', '/tmp/x', '--rpc', 'POST', 'agents/list', '{}'])
    expect(parsed.command).toBe('api')
    expect(parsed.flags.stateDir).toBe('/tmp/x')
    expect(parsed.flags.rpc).toBe(true)
    expect(parsed.flags.positionals).toEqual(['POST', 'agents/list', '{}'])

    const serve = parseLabArgs(['serve', '--port', '18765', '--no-external-chat', '--scripted-llm', '--inherit-cli-auth'])
    expect(serve.command).toBe('serve')
    expect(serve.flags.port).toBe(18765)
    expect(serve.flags.externalChat).toBe(false)
    expect(serve.flags.scriptedLlm).toBe(true)
    expect(serve.flags.inheritCliAuth).toBe(true)

    const qa = parseLabArgs([
      'probe',
      '--disable',
      'werden-literature',
      '--disable',
      'werden-figures,werden-calc',
      '--patch',
      'custom-patch.json',
      '--ui-audit',
      '--with-tool-sweep',
      '--iterations',
      '25',
      '--out',
      'bench.json',
    ])
    expect(qa.command).toBe('probe')
    expect(qa.flags.disable).toEqual(['werden-literature', 'werden-figures', 'werden-calc'])
    expect(qa.flags.patchFiles).toEqual(['custom-patch.json'])
    expect(qa.flags.uiAudit).toBe(true)
    expect(qa.flags.withToolSweep).toBe(true)
    expect(qa.flags.iterations).toBe(25)
    expect(qa.flags.out).toBe('bench.json')

    expect(parseLabArgs(['ui-audit']).command).toBe('ui-audit')
    expect(parseLabArgs(['tool-sweep']).command).toBe('tool-sweep')
    expect(parseLabArgs(['bench', '--scripted-llm']).command).toBe('bench')
  })

  it('resolves --disable aliases, loads --patch JSON, and merges Cordis profile patch rows cleanly', () => {
    expect(resolveDisablePluginId('werden-figures')).toBe('werden-figure-studio')
    expect(resolveDisablePluginId('werden-digup')).toBe('werden-retrieval-digup')
    expect(resolveDisablePluginId('werden-literature')).toBe('werden-literature')
    expect(() => resolveDisablePluginId('   ')).toThrow(/non-empty/)

    const dir = makeTemp('werden-lab-patch-')
    const patchFile = join(dir, 'patch.json')
    writeFileSync(
      patchFile,
      JSON.stringify([
        { id: 'werden-agents', config: { experimentalExternalChat: false } },
        { id: 'werden-knowledge', disabled: true },
      ]),
    )
    const loaded = loadPatchRowsFromFile(patchFile)
    expect(loaded).toHaveLength(2)

    const merged = buildProfilePatchRows({
      scienceRoot: '/tmp/science',
      importsRoot: '/tmp/imports',
      externalChat: true,
      disable: ['werden-literature', 'werden-figures', 'werden-calc'],
      extraPatchRows: loaded,
    })
    const byId = Object.fromEntries(merged.map(r => [r.id, r]))
    expect(byId['werden-literature']).toMatchObject({ id: 'werden-literature', disabled: true })
    expect(byId['werden-figure-studio']).toMatchObject({ id: 'werden-figure-studio', disabled: true })
    expect(byId['werden-calc']).toMatchObject({ id: 'werden-calc', disabled: true })
    expect(byId['werden-knowledge']).toMatchObject({ id: 'werden-knowledge', disabled: true })
    expect(byId['werden-agents'].config.experimentalExternalChat).toBe(false)

    const badFile = join(dir, 'bad.json')
    writeFileSync(badFile, JSON.stringify([{ disabled: true }]))
    expect(() => loadPatchRowsFromFile(badFile)).toThrow(/Invalid Cordis patch row/)
  })

  it('generates a valid minimal bitmap-embedded PDF fixture with text and RGB XObject image', () => {
    const pdf = makeBitmapPdf({
      title: 'Test Study',
      sentence: 'NeoGraph reaches 94.2 percent accuracy.',
      caption: 'Figure 1: Synthetic convergence.',
      width: 32,
      height: 24,
    })
    expect(Buffer.isBuffer(pdf)).toBe(true)
    const latin1 = pdf.toString('latin1')
    expect(latin1.startsWith('%PDF-1.4\n')).toBe(true)
    expect(latin1).toContain('/Subtype /Image')
    expect(latin1).toContain('/Width 32 /Height 24')
    expect(latin1).toContain('NeoGraph reaches 94.2 percent accuracy.')
    expect(latin1).toContain('Figure 1: Synthetic convergence.')
    expect(latin1).toContain('xref\n0 7\n')
    expect(latin1.trimEnd().endsWith('%%EOF')).toBe(true)
  })

  it('estimates CJK/ASCII token budgets and computes P50/P95/P99 latency statistics accurately', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('hello world')).toBeGreaterThan(0)
    expect(estimateTokens('科研工作台文献综述与出处审计')).toBeGreaterThan(8)

    const stats = computeLatencyStats([10, 20, 30, 40, 50, 60, 70, 80, 90, 100])
    expect(stats).toEqual({
      count: 10,
      minMs: 10,
      p50Ms: 50,
      p95Ms: 100,
      p99Ms: 100,
      maxMs: 100,
      meanMs: 55,
    })
    expect(computeLatencyStats([])).toEqual({
      count: 0,
      minMs: 0,
      p50Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      maxMs: 0,
      meanMs: 0,
    })
  })

  it('probes synthetic Claude and Codex stdio protocol scripts end-to-end', async () => {
    const dir = makeTemp('werden-lab-fake-cli-')
    const fakeClaude = join(dir, 'fake-claude.mjs')
    writeFileSync(
      fakeClaude,
      `
      import { createInterface } from 'node:readline'
      const rl = createInterface({ input: process.stdin })
      rl.once('line', () => {
        console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sid-1', tools: [] }))
        console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 'sid-1', result: 'PROBE_OK' }))
        process.exit(1)
      })
      `,
    )
    const fakeCodex = join(dir, 'fake-codex.mjs')
    writeFileSync(
      fakeCodex,
      `
      import { createInterface } from 'node:readline'
      const rl = createInterface({ input: process.stdin })
      rl.on('line', line => {
        const msg = JSON.parse(line)
        if (msg.method === 'initialize') console.log(JSON.stringify({ id: msg.id, result: { userAgent: 'codex-fixture' } }))
        else if (msg.method === 'thread/start') console.log(JSON.stringify({ id: msg.id, result: { thread: { id: 'thr-1' }, approvalPolicy: 'never', sandbox: { type: 'readOnly', networkAccess: false } } }))
        else if (msg.method === 'turn/start') {
          console.log(JSON.stringify({ id: msg.id, result: { turn: { id: 'turn-1', status: 'inProgress' } } }))
          console.log(JSON.stringify({ method: 'item/completed', params: { threadId: 'thr-1', turnId: 'turn-1', item: { id: 'i1', type: 'agentMessage', text: 'PROBE_OK' } } }))
          console.log(JSON.stringify({ method: 'turn/completed', params: { threadId: 'thr-1', turn: { id: 'turn-1', status: 'completed' } } }))
        }
      })
      `,
    )
    if (process.platform !== 'win32') {
      chmodSync(fakeClaude, 0o755)
      chmodSync(fakeCodex, 0o755)
    }

    const claudeRes = await runClaudeInteractiveProbe(process.execPath, [fakeClaude], { cwd: dir, env: process.env, timeoutMs: 10_000 })
    expect(claudeRes.initTools).toBe(0)
    expect(claudeRes.exitCode).toBe(1)
    expect(claudeRes.classification.category).toBe('EXIT_NONZERO_AFTER_RESULT')

    const codexRes = await runCodexAppServerProbe(process.execPath, [fakeCodex], { cwd: dir, env: process.env, timeoutMs: 10_000 })
    expect(codexRes.handshakeOk).toBe(true)
    expect(codexRes.threadStarted).toBe(true)
    expect(codexRes.assistantPreview).toBe('PROBE_OK')
    expect(codexRes.classification.category).toBe('FIRST_TURN_OK')
  }, 15_000)
})
