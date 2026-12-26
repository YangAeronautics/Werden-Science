import { spawn } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  globSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { StringDecoder } from 'node:string_decoder'
import { DSH_BUILD_BASELINE } from '../packages/core/contracts/src/dsh-compatibility.ts'

export const DEFAULT_DSH_RELEASE = DSH_BUILD_BASELINE
/** Acceptance-tool acceptance host version; real Web+Desktop acceptance made rc.5 part of the verified range via dsh-compatibility.ts. */
export const RC5_ACCEPTANCE_RELEASE = '0.3.0-rc.5'
export const SUPPORTED_DSH_RELEASES = Object.freeze([DEFAULT_DSH_RELEASE, RC5_ACCEPTANCE_RELEASE])

export const PLUGIN_CLAUDE_ARGS = Object.freeze([
  '-p',
  '--strict-mcp-config',
  '--disable-slash-commands',
  '--permission-mode',
  'dontAsk',
  '--tools',
  '',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--include-partial-messages',
  '--verbose',
])

export const MINIMAL_CLAUDE_ARGS = Object.freeze([
  '-p',
  '--strict-mcp-config',
  '--disable-slash-commands',
  '--permission-mode',
  'dontAsk',
  '--tools',
  '',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--include-partial-messages',
  '--verbose',
])

export const PLUGIN_CODEX_APP_SERVER_ARGS = Object.freeze([
  'app-server',
  '--listen',
  'stdio://',
  '--disable',
  'shell_tool',
  '--disable',
  'unified_exec',
  '--disable',
  'multi_agent',
  '--disable',
  'plugins',
  '--disable',
  'hooks',
  '-c',
  'web_search="disabled"',
  '-c',
  'mcp_servers={}',
])

export const MINIMAL_CODEX_APP_SERVER_ARGS = Object.freeze([
  'app-server',
  '--listen',
  'stdio://',
])

const BASE_ENV_RE =
  /^(?:PATH|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|PATHEXT|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|LANG|TERM|COLORTERM)$/i
const CLI_AUTH_ENV_RE =
  /^(?:HOME|USERPROFILE|APPDATA|LOCALAPPDATA|HOMEDRIVE|HOMEPATH|CLAUDE_CONFIG_DIR|CODEX_HOME|XDG_CONFIG_HOME|XDG_DATA_HOME|XDG_CACHE_HOME|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY)$/i

const SECRET_REPLACEMENTS = [
  { regex: /\x1b\[[0-9;]*[A-Za-z]/g, replacement: '' },
  { regex: /([?#])[^\s"'<>]+/g, replacement: '$1[redacted]' },
  { regex: /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, replacement: '$1 [redacted]' },
  { regex: /\b(?:sk-[A-Za-z0-9*_-]{6,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|AKIA[0-9A-Z]{16})\b/g, replacement: '[redacted]' },
  { regex: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, replacement: '[redacted]' },
  { regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, replacement: '[redacted-key]' },
  {
    regex: /((?:authorization|cookie|set-cookie|password|passwd|passphrase|secret|credential|api[_-]?key|access[_-]?key|refresh[_-]?token|auth[_-]?token)["']?\s*[:=]\s*["']?)([^\s"',}\]]+)/gi,
    replacement: '$1[redacted]',
  },
]

export function redactText(raw, extraSecrets = []) {
  let out = String(raw ?? '')
  for (const secret of extraSecrets) {
    if (typeof secret === 'string' && secret.length >= 4) {
      out = out.replaceAll(secret, '[redacted]')
    }
  }
  for (const { regex, replacement } of SECRET_REPLACEMENTS) {
    out = out.replace(regex, replacement)
  }
  return out
}

export function buildLabEnv(root, sourceEnv = process.env, options = {}) {
  const { inheritCliAuth = false, smokeApiKey } = options
  const env = {}
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value === undefined) continue
    if (BASE_ENV_RE.test(key)) env[key] = value
    else if (inheritCliAuth && CLI_AUTH_ENV_RE.test(key)) env[key] = value
  }
  if (!inheritCliAuth) {
    env.HOME = root
    env.USERPROFILE = root
    env.APPDATA = join(root, 'roaming')
    env.LOCALAPPDATA = join(root, 'local')
  }
  env.TEMP = join(root, 'tmp')
  env.TMP = join(root, 'tmp')
  env.TMPDIR = join(root, 'tmp')
  env.DSH_HOME = join(root, 'dsh')
  env.DSH_TELEMETRY_DISABLED = '1'
  const apiKey = smokeApiKey ?? sourceEnv.WERDEN_SMOKE_API_KEY
  if (apiKey) env.DEEPSEEK_API_KEY = apiKey
  // Explicit acceptance inputs only; do not inherit the daily profile's credentials or model paths.
  if (sourceEnv.WERDEN_SMOKE_MINERU_API_KEY) env.MINERU_API_KEY = sourceEnv.WERDEN_SMOKE_MINERU_API_KEY
  if (sourceEnv.WERDEN_SMOKE_DIGUP_MODELS) env.DIGUP_MODELS = sourceEnv.WERDEN_SMOKE_DIGUP_MODELS
  return env
}

export function verifyDshInstall(prefix, expectedRelease = DEFAULT_DSH_RELEASE) {
  if (!SUPPORTED_DSH_RELEASES.includes(expectedRelease)) {
    throw new Error(`Unsupported DSH release "${expectedRelease}". Supported: ${SUPPORTED_DSH_RELEASES.join(', ')}`)
  }
  const absPrefix = resolve(prefix)
  const manifestPath = join(absPrefix, 'node_modules', '@deepseek-ai', 'dsh', 'package.json')
  if (!existsSync(manifestPath)) {
    throw new Error(`Missing @deepseek-ai/dsh manifest under ${absPrefix}`)
  }
  const pkg = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (pkg.name !== '@deepseek-ai/dsh' || pkg.version !== expectedRelease) {
    throw new Error(`Expected @deepseek-ai/dsh@${expectedRelease} in ${absPrefix}, found ${pkg.name}@${pkg.version}`)
  }
  return {
    prefix: absPrefix,
    version: pkg.version,
    manifestPath,
    require: createRequire(manifestPath),
  }
}

export function discoverDshInstall(options = {}) {
  const release = options.release ?? options.env?.WERDEN_SMOKE_RELEASE ?? DEFAULT_DSH_RELEASE
  const tempRoot = options.tempDir ?? tmpdir()
  const candidates = []
  if (options.explicitPrefix) candidates.push({ path: options.explicitPrefix, source: '--dsh-install' })
  if (options.env?.WERDEN_SMOKE_INSTALL) candidates.push({ path: options.env.WERDEN_SMOKE_INSTALL, source: 'WERDEN_SMOKE_INSTALL' })

  if (existsSync(tempRoot)) {
    const preferred = join(tempRoot, release === DEFAULT_DSH_RELEASE ? 'werden-host-cli-rc5' : `werden-host-cli-${release}`)
    if (existsSync(preferred)) candidates.push({ path: preferred, source: 'temp-cache' })
    const entries = readdirSync(tempRoot, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && /^werden-(?:host|alpha)-cli-/.test(entry.name))
      .map(entry => {
        const full = join(tempRoot, entry.name)
        let mtimeMs = 0
        try {
          mtimeMs = statSync(full).mtimeMs
        } catch {
          mtimeMs = 0
        }
        return { path: full, mtimeMs }
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
    for (const item of entries) {
      if (!candidates.some(c => resolve(c.path) === resolve(item.path))) {
        candidates.push({ path: item.path, source: 'temp-scan' })
      }
    }
  }

  const errors = []
  for (const candidate of candidates) {
    try {
      const verified = verifyDshInstall(candidate.path, release)
      let hasPlaywright = false
      try {
        verified.require.resolve('playwright-core')
        hasPlaywright = true
      } catch {
        hasPlaywright = false
      }
      return {
        found: true,
        prefix: verified.prefix,
        version: verified.version,
        source: candidate.source,
        hasPlaywright,
      }
    } catch (error) {
      errors.push(`${candidate.source} (${candidate.path}): ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  return {
    found: false,
    release,
    reason: errors.length > 0 ? errors[0] : `No @deepseek-ai/dsh@${release} prefix found`,
    installHint:
      process.platform === 'win32'
        ? `$env:WERDEN_SMOKE_INSTALL = Join-Path $env:TEMP 'werden-host-cli-rc5'; npm install --prefix $env:WERDEN_SMOKE_INSTALL --no-audit --no-fund '@deepseek-ai/dsh@${release}' 'playwright-core@1.57.0'`
        : `export WERDEN_SMOKE_INSTALL="/tmp/werden-host-cli-rc5" && npm install --prefix "$WERDEN_SMOKE_INSTALL" --no-audit --no-fund "@deepseek-ai/dsh@${release}" "playwright-core@1.57.0"`,
  }
}

export function discoverBrowserExecutable(options = {}) {
  const candidates = [
    options.explicitPath ? { path: options.explicitPath, source: '--browser' } : null,
    options.env?.WERDEN_SMOKE_BROWSER ? { path: options.env.WERDEN_SMOKE_BROWSER, source: 'WERDEN_SMOKE_BROWSER' } : null,
    ...(process.platform === 'win32'
      ? [
          { path: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', source: 'system-edge' },
          { path: 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', source: 'system-edge' },
          { path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', source: 'system-chrome' },
        ]
      : process.platform === 'darwin'
        ? [
            { path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', source: 'system-chrome' },
            { path: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', source: 'system-edge' },
          ]
        : [
            { path: '/usr/bin/google-chrome', source: 'system-chrome' },
            { path: '/usr/bin/chromium', source: 'system-chromium' },
            { path: '/usr/bin/chromium-browser', source: 'system-chromium' },
          ]),
  ].filter(Boolean)

  for (const candidate of candidates) {
    if (existsSync(candidate.path)) {
      return { found: true, path: candidate.path, source: candidate.source }
    }
  }
  return { found: false, reason: 'No Chromium/Chrome/Edge executable found' }
}

function resolveNativeFromShimDir(kind, shimDir) {
  if (kind === 'claude') {
    const candidates = [
      join(shimDir, 'claude.exe'),
      join(shimDir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
    ]
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate
    }
    return undefined
  }

  const archOrder =
    process.arch === 'arm64'
      ? [
          ['codex-win32-arm64', 'aarch64-pc-windows-msvc'],
          ['codex-win32-x64', 'x86_64-pc-windows-msvc'],
        ]
      : [
          ['codex-win32-x64', 'x86_64-pc-windows-msvc'],
          ['codex-win32-arm64', 'aarch64-pc-windows-msvc'],
        ]

  const candidates = [join(shimDir, 'codex.exe')]
  for (const [pkgName, triple] of archOrder) {
    candidates.push(join(shimDir, 'node_modules', '@openai', 'codex', 'node_modules', '@openai', pkgName, 'vendor', triple, 'bin', 'codex.exe'))
    candidates.push(join(shimDir, 'node_modules', '@openai', pkgName, 'vendor', triple, 'bin', 'codex.exe'))
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

export function resolveNativeCliExecutable(kind, options = {}) {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const explicit = options.explicitPath ?? (kind === 'claude' ? env.WERDEN_CLAUDE_EXE : env.WERDEN_CODEX_EXE)
  if (explicit) {
    const abs = resolve(explicit)
    if (!existsSync(abs)) {
      return { found: false, kind, reason: `Configured ${kind} executable does not exist: ${abs}` }
    }
    if (platform === 'win32' && !/\.exe$/i.test(abs)) {
      return { found: false, kind, shimPath: abs, reason: `Windows requires a native .exe path for ${kind}, got: ${abs}` }
    }
    return { found: true, kind, path: abs, source: 'explicit' }
  }

  const pathEntries = (env.PATH ?? env.Path ?? '')
    .split(delimiter)
    .map(part => part.trim().replace(/^"|"$/g, ''))
    .filter(Boolean)

  const extensions = platform === 'win32' ? ['.exe', '.ps1', '.cmd', '.bat'] : ['']
  let firstShim

  for (const dir of pathEntries) {
    for (const ext of extensions) {
      const candidate = join(dir, `${kind}${ext}`)
      if (!existsSync(candidate)) continue
      try {
        if (!statSync(candidate).isFile()) continue
      } catch {
        continue
      }
      if (platform !== 'win32' || ext === '.exe') {
        return { found: true, kind, path: candidate, source: 'PATH' }
      }
      if (!firstShim) firstShim = candidate
      const nativePath = resolveNativeFromShimDir(kind, dir)
      if (nativePath) {
        return { found: true, kind, path: nativePath, shimPath: candidate, source: 'shim-unwrapped' }
      }
    }
  }

  return {
    found: false,
    kind,
    ...(firstShim ? { shimPath: firstShim } : {}),
    reason: firstShim
      ? `Found wrapper ${firstShim} on PATH, but could not locate the underlying native .exe`
      : `Could not locate ${kind} on PATH`,
  }
}

export function checkWorkspaceBuild(repoRoot) {
  const missing = []
  const packages = globSync('packages/*/*/package.json', { cwd: repoRoot })
  for (const rel of packages) {
    const dir = dirname(join(repoRoot, rel))
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    if (pkg.main && !existsSync(join(dir, pkg.main))) missing.push(`${pkg.name}:${pkg.main}`)
    if (pkg.dsh?.client && pkg.exports?.['./client'] && !existsSync(join(dir, 'lib/client.js'))) {
      missing.push(`${pkg.name}:lib/client.js`)
    }
  }
  return {
    ready: missing.length === 0,
    packageCount: packages.length,
    missing,
  }
}

function copyRuntimeEntry(src, dst) {
  const entry = lstatSync(src)
  if (entry.isDirectory()) {
    mkdirSync(dst, { recursive: true })
    for (const name of readdirSync(src)) copyRuntimeEntry(join(src, name), join(dst, name))
  } else {
    if (!entry.isFile()) throw new Error(`Expected regular package file: ${src}`)
    mkdirSync(dirname(dst), { recursive: true })
    copyFileSync(src, dst)
  }
}

/**
 * Materialize built `@werden-science/*` runtime files into an isolated DSH profile directory.
 * Mirrors `smoke-science-host.mjs`: never copies `src/` and never shadows host `@deepseek-ai/*` peers.
 */
export function materializeScienceBundle(repoRoot, profileDir) {
  const installed = []
  for (const file of globSync('packages/*/*/package.json', { cwd: repoRoot })) {
    const src = dirname(join(repoRoot, file))
    const pkg = JSON.parse(readFileSync(join(src, 'package.json'), 'utf8'))
    const dst = join(profileDir, 'node_modules', pkg.name)
    mkdirSync(dst, { recursive: true })
    for (const entry of new Set(['package.json', ...globSync(pkg.files ?? [], { cwd: src })])) {
      if (/^src(?:[/\\]|$)/.test(entry)) continue
      copyRuntimeEntry(join(src, entry), join(dst, entry))
    }
    for (const dep of Object.keys(pkg.dependencies ?? {})) {
      if (dep.startsWith('@werden-science/') || dep.startsWith('@deepseek-ai/')) continue
      const origin = join(src, 'node_modules', dep)
      const target = join(dst, 'node_modules', dep)
      if (!existsSync(origin) || existsSync(target)) continue
      mkdirSync(dirname(target), { recursive: true })
      symlinkSync(realpathSync(origin), target, process.platform === 'win32' ? 'junction' : 'dir')
    }
    if (pkg.main && !existsSync(join(dst, pkg.main))) {
      throw new Error(`Missing built ${pkg.name}/${pkg.main}; run pnpm run build first`)
    }
    installed.push(pkg.name)
  }
  const manifestPath = join(profileDir, 'package.json')
  const profile = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (!profile.dsh.profile.bundles.includes('@werden-science/dsh-science')) {
    profile.dsh.profile.bundles.push('@werden-science/dsh-science')
  }
  profile.dependencies['@werden-science/dsh-science'] = '*'
  return { manifestPath, profile, installed }
}

export function classifyCliOutcome(telemetry) {
  const combined = [
    ...(telemetry.stderrLines ?? []),
    ...(telemetry.errorMessages ?? []),
    telemetry.resultErrorText ?? '',
  ]
    .join('\n')
    .toLowerCase()

  if (telemetry.handshakeOnly && telemetry.handshakeOk) {
    return { category: 'HANDSHAKE_OK', summary: 'Protocol handshake succeeded' }
  }
  if (telemetry.gotResult && telemetry.exitCode === 0) {
    return { category: 'FIRST_TURN_OK', summary: 'First turn completed cleanly with exit code 0' }
  }
  if (telemetry.timedOut) return { category: 'TIMEOUT', summary: 'CLI did not complete before probe timeout' }
  if (/(?:unexpected argument|unknown option|unrecognized option|unknown flag|invalid value|found argument .* wasn't expected|error: unknown)/i.test(combined)) {
    return { category: 'INVALID_CLI_FLAG', summary: 'CLI rejected one or more launch flags' }
  }
  if (/(?:unknown configuration field|unrecognized configuration)/i.test(combined)) {
    return { category: 'INVALID_USER_CONFIG_STRICT', summary: 'CLI rejected legacy/unknown fields in user config under strict config mode' }
  }
  if (/(?:not logged in|login required|please log in|authentication|unauthorized|invalid api key|api key.*missing|401\b|auth.*failed)/i.test(combined)) {
    return { category: 'AUTH_REQUIRED', summary: 'CLI requires authentication or valid login session' }
  }
  if (/(?:rate limit|quota|429\b|insufficient|credit|usage limit|too many requests)/i.test(combined)) {
    return { category: 'QUOTA_OR_USAGE', summary: 'CLI reported quota, rate-limit, or usage restriction' }
  }
  if (/(?:econnrefused|enotfound|etimedout|econnreset|fetch failed|network|tls|certificate|socket hang up|proxy|502\b|503\b|connection refused|dns)/i.test(combined)) {
    return { category: 'NETWORK_OR_PROXY', summary: 'CLI failed to reach remote API endpoint (network/proxy)' }
  }
  if (/(?:model.*not found|unsupported model|invalid model|unknown model)/i.test(combined)) {
    return { category: 'MODEL_ERROR', summary: 'CLI rejected the requested or default model' }
  }
  if (/(?:sandbox|eperm|eacces|erofs|permission denied)/i.test(combined)) {
    return { category: 'SANDBOX_ERROR', summary: 'CLI hit a filesystem or sandbox permission error' }
  }
  if (telemetry.gotResult && telemetry.exitCode !== 0) {
    return { category: 'EXIT_NONZERO_AFTER_RESULT', summary: `Received terminal result event, then process exited with code ${telemetry.exitCode}` }
  }
  if (!telemetry.handshakeOk && telemetry.frameCount === 0) {
    return { category: 'EARLY_EOF', summary: `Process exited (${telemetry.exitCode ?? telemetry.signal ?? 'unknown'}) before emitting any protocol frame` }
  }
  return { category: 'UNCLASSIFIED', summary: `Exited with code ${telemetry.exitCode ?? 'null'} (signal ${telemetry.signal ?? 'none'})` }
}

function attachLineReader(stream, onLine) {
  if (!stream) return
  const decoder = new StringDecoder('utf8')
  let pending = ''
  stream.on('data', chunk => {
    pending += decoder.write(chunk)
    const parts = pending.split('\n')
    pending = parts.pop() ?? ''
    for (const part of parts) {
      const cleaned = part.replace(/\r$/, '')
      if (cleaned.trim()) onLine(cleaned)
    }
  })
  stream.on('end', () => {
    pending += decoder.end()
    const cleaned = pending.replace(/\r$/, '')
    if (cleaned.trim()) onLine(cleaned)
  })
}

async function runSimpleCommand(exe, args, { cwd, env, timeoutMs = 15_000, extraSecrets = [] }) {
  const startedAt = Date.now()
  return await new Promise(resolvePromise => {
    const child = spawn(exe, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const stdout = []
    const stderr = []
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeoutMs)
    attachLineReader(child.stdout, line => {
      if (stdout.length < 40) stdout.push(redactText(line, extraSecrets).slice(0, 600))
    })
    attachLineReader(child.stderr, line => {
      if (stderr.length < 40) stderr.push(redactText(line, extraSecrets).slice(0, 600))
    })
    child.on('error', error => {
      clearTimeout(timer)
      resolvePromise({
        exitCode: null,
        signal: null,
        timedOut,
        durationMs: Date.now() - startedAt,
        stdout,
        stderr: [...stderr, redactText(error.message, extraSecrets)],
      })
    })
    child.on('close', (exitCode, signal) => {
      clearTimeout(timer)
      resolvePromise({ exitCode, signal, timedOut, durationMs: Date.now() - startedAt, stdout, stderr })
    })
  })
}

export async function runClaudeInteractiveProbe(exe, args, options = {}) {
  const {
    cwd,
    env,
    prompt = 'Reply with exactly: PROBE_OK',
    closeStdinAfterSend = true,
    timeoutMs = 45_000,
    extraSecrets = [],
  } = options
  const startedAt = Date.now()
  return await new Promise(resolvePromise => {
    const child = spawn(exe, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const frameSummary = []
    const stderrLines = []
    const errorMessages = []
    let initTools = null
    let sessionId = null
    let resultEvent = null
    let assistantText = ''
    let gotResult = false
    let timedOut = false
    let terminatedAfterResult = false

    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeoutMs)

    let postResultTimer
    attachLineReader(child.stdout, line => {
      const safe = redactText(line, extraSecrets)
      try {
        const msg = JSON.parse(line)
        const tag = msg.subtype ? `${msg.type}/${msg.subtype}` : String(msg.type ?? 'unknown')
        if (frameSummary.length < 30) frameSummary.push(tag)
        if (msg.session_id && !sessionId) sessionId = '[redacted-session-id]'
        if (msg.type === 'system' && msg.subtype === 'init') {
          initTools = Array.isArray(msg.tools) ? msg.tools.length : null
        }
        if (msg.type === 'stream_event' && msg.event?.type === 'content_block_delta' && typeof msg.event?.delta?.text === 'string') {
          assistantText += msg.event.delta.text
        }
        if (msg.type === 'result') {
          gotResult = true
          resultEvent = {
            subtype: msg.subtype ?? null,
            is_error: msg.is_error ?? null,
            hasResultText: typeof msg.result === 'string' && msg.result.trim().length > 0,
            resultPreview: typeof msg.result === 'string' ? redactText(msg.result, extraSecrets).slice(0, 300) : null,
            permissionDenials: Array.isArray(msg.permission_denials) ? msg.permission_denials.length : 0,
            errors: Array.isArray(msg.errors) ? msg.errors.map(e => redactText(String(e), extraSecrets).slice(0, 300)) : [],
          }
          if (msg.is_error || msg.subtype !== 'success') {
            if (resultEvent.resultPreview) errorMessages.push(resultEvent.resultPreview)
            errorMessages.push(...resultEvent.errors)
          } else if (!assistantText && typeof msg.result === 'string') {
            assistantText = msg.result
          }
          if (!closeStdinAfterSend) {
            postResultTimer = setTimeout(() => {
              terminatedAfterResult = true
              child.stdin?.end()
              child.kill()
            }, 800)
          }
        }
        if (msg.type === 'error') {
          errorMessages.push(redactText(JSON.stringify(msg.error ?? msg.message ?? msg), extraSecrets).slice(0, 300))
        }
      } catch {
        if (frameSummary.length < 30) frameSummary.push(`non-json:${safe.slice(0, 80)}`)
      }
    })

    attachLineReader(child.stderr, line => {
      if (stderrLines.length < 40) stderrLines.push(redactText(line, extraSecrets).slice(0, 500))
    })

    const frame = JSON.stringify({
      type: 'user',
      message: { role: 'user', content: prompt },
      parent_tool_use_id: null,
      session_id: 'default',
      client_composed: true,
    })
    child.stdin.on('error', () => {
      // Child may exit before accepting stdin when launch flags are invalid; exit handler reports details.
    })
    child.stdin.write(`${frame}\n`)
    if (closeStdinAfterSend) child.stdin.end()

    child.on('error', error => {
      clearTimeout(timer)
      clearTimeout(postResultTimer)
      stderrLines.push(redactText(error.message, extraSecrets))
      const classification = classifyCliOutcome({ exitCode: null, signal: null, timedOut, stderrLines, errorMessages, frameCount: frameSummary.length, handshakeOk: false, gotResult: false })
      resolvePromise({ exitCode: null, signal: null, timedOut, durationMs: Date.now() - startedAt, frameSummary, initTools, resultEvent, stderrLines, classification })
    })

    child.on('close', (exitCode, signal) => {
      clearTimeout(timer)
      clearTimeout(postResultTimer)
      const succeeded = gotResult && resultEvent?.is_error === false && resultEvent?.subtype === 'success'
      const effectiveExit = terminatedAfterResult && succeeded ? 0 : exitCode
      const classification = classifyCliOutcome({
        exitCode: effectiveExit,
        signal,
        timedOut,
        stderrLines,
        errorMessages,
        resultErrorText: resultEvent?.is_error ? resultEvent.resultPreview : '',
        frameCount: frameSummary.length,
        handshakeOk: initTools !== null || frameSummary.length > 0,
        gotResult: succeeded,
      })
      resolvePromise({
        exitCode,
        signal,
        timedOut,
        terminatedAfterResult,
        durationMs: Date.now() - startedAt,
        frameSummary,
        initTools,
        sessionBound: Boolean(sessionId),
        assistantPreview: redactText(assistantText, extraSecrets).slice(0, 300),
        resultEvent,
        stderrLines,
        classification,
      })
    })
  })
}

export async function runCodexAppServerProbe(exe, args, options = {}) {
  const {
    cwd,
    env,
    prompt = 'Reply with exactly: PROBE_OK',
    handshakeOnly = false,
    timeoutMs = 45_000,
    extraSecrets = [],
  } = options
  const startedAt = Date.now()
  return await new Promise(resolvePromise => {
    const child = spawn(exe, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const frameSummary = []
    const stderrLines = []
    const errorMessages = []
    let handshakeOk = false
    let threadStarted = false
    let threadId = null
    let gotResult = false
    let assistantText = ''
    let timedOut = false
    let finishedCleanly = false

    let forceKillTimer
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
      forceKillTimer = setTimeout(() => child.kill('SIGKILL'), 1500)
    }, timeoutMs)

    const stopChildCleanly = () => {
      clearTimeout(timer)
      try {
        child.stdin.end()
      } catch {
        // Ignore already-closed stdin.
      }
      child.kill()
      if (!forceKillTimer) {
        forceKillTimer = setTimeout(() => child.kill('SIGKILL'), 1500)
      }
    }

    const send = obj => {
      if (!child.stdin.destroyed && child.stdin.writable) {
        child.stdin.write(`${JSON.stringify(obj)}\n`)
      }
    }

    child.stdin.on('error', () => {
      // Child may reject flags and close before stdin flush; close handler records stderr & exit code.
    })

    attachLineReader(child.stdout, line => {
      const safe = redactText(line, extraSecrets)
      try {
        const msg = JSON.parse(line)
        const tag = msg.method ? `notif:${msg.method}` : msg.id !== undefined ? `resp:${msg.id}${msg.error ? ':err' : ':ok'}` : 'unknown'
        if (frameSummary.length < 30) frameSummary.push(tag)

        if (msg.error) {
          errorMessages.push(redactText(JSON.stringify(msg.error), extraSecrets).slice(0, 400))
        }
        if (msg.id === 0 && !msg.error) {
          handshakeOk = true
          send({ method: 'initialized', params: {} })
          send({ id: 1, method: 'thread/start', params: { approvalPolicy: 'never', sandbox: 'read-only' } })
        } else if (msg.id === 1 && !msg.error) {
          threadId = msg.result?.thread?.id ?? null
          threadStarted = Boolean(threadId)
          if (handshakeOnly) {
            finishedCleanly = true
            stopChildCleanly()
          } else if (threadId) {
            send({
              id: 2,
              method: 'turn/start',
              params: {
                threadId,
                input: [{ type: 'text', text: prompt }],
                approvalPolicy: 'never',
                sandboxPolicy: { type: 'readOnly', networkAccess: false },
              },
            })
          }
        } else if (msg.method === 'item/agentMessage/delta' && typeof msg.params?.delta === 'string') {
          assistantText += msg.params.delta
        } else if (msg.method === 'item/completed' && msg.params?.item?.type === 'agentMessage' && typeof msg.params.item.text === 'string') {
          assistantText = msg.params.item.text
        } else if (msg.method === 'error') {
          errorMessages.push(redactText(JSON.stringify(msg.params ?? {}), extraSecrets).slice(0, 400))
        } else if (msg.method === 'turn/completed') {
          const status = msg.params?.turn?.status
          if (status === 'completed' && !msg.params?.turn?.error) {
            gotResult = true
            finishedCleanly = true
          } else {
            errorMessages.push(redactText(JSON.stringify(msg.params?.turn?.error ?? status), extraSecrets).slice(0, 400))
          }
          stopChildCleanly()
        }
      } catch {
        if (frameSummary.length < 30) frameSummary.push(`non-json:${safe.slice(0, 80)}`)
      }
    })

    attachLineReader(child.stderr, line => {
      if (stderrLines.length < 40) stderrLines.push(redactText(line, extraSecrets).slice(0, 500))
    })

    send({
      id: 0,
      method: 'initialize',
      params: { clientInfo: { name: 'werden_science', title: 'Werden Science', version: '0.1.0' } },
    })

    child.on('error', error => {
      clearTimeout(timer)
      clearTimeout(forceKillTimer)
      stderrLines.push(redactText(error.message, extraSecrets))
      const classification = classifyCliOutcome({ exitCode: null, signal: null, timedOut, stderrLines, errorMessages, frameCount: frameSummary.length, handshakeOk, gotResult, handshakeOnly })
      resolvePromise({ exitCode: null, signal: null, timedOut, durationMs: Date.now() - startedAt, handshakeOk, threadStarted, frameSummary, stderrLines, errorMessages, classification })
    })

    child.on('close', (exitCode, signal) => {
      clearTimeout(timer)
      clearTimeout(forceKillTimer)
      const effectiveExit = finishedCleanly ? 0 : exitCode
      const classification = classifyCliOutcome({
        exitCode: effectiveExit,
        signal,
        timedOut,
        stderrLines,
        errorMessages,
        frameCount: frameSummary.length,
        handshakeOk: handshakeOk && threadStarted,
        gotResult,
        handshakeOnly,
      })
      resolvePromise({
        exitCode,
        signal,
        timedOut,
        finishedCleanly,
        durationMs: Date.now() - startedAt,
        handshakeOk,
        threadStarted,
        assistantPreview: redactText(assistantText, extraSecrets).slice(0, 300),
        frameSummary,
        errorMessages,
        stderrLines,
        classification,
      })
    })
  })
}

export async function runCodexExecProbe(exe, options = {}) {
  const {
    cwd,
    env,
    prompt = 'Reply with exactly: PROBE_OK',
    timeoutMs = 45_000,
    extraSecrets = [],
  } = options
  const args = ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'read-only', '-C', cwd, '-']
  const startedAt = Date.now()
  return await new Promise(resolvePromise => {
    const child = spawn(exe, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const frameSummary = []
    const stderrLines = []
    const errorMessages = []
    let threadStarted = false
    let gotResult = false
    let assistantText = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeoutMs)

    child.stdin.on('error', () => {
      // Reported by close handler.
    })
    attachLineReader(child.stdout, line => {
      try {
        const msg = JSON.parse(line)
        if (frameSummary.length < 30) frameSummary.push(String(msg.type ?? 'unknown'))
        if (msg.type === 'thread.started') threadStarted = true
        if (msg.type === 'item.completed' && msg.item?.type === 'agent_message' && typeof msg.item.text === 'string') {
          assistantText = msg.item.text
        }
        if (msg.type === 'turn.completed') {
          gotResult = true
          clearTimeout(timer)
        }
        if (msg.type === 'error' || msg.type === 'turn.failed') {
          errorMessages.push(redactText(JSON.stringify(msg.error ?? msg.message ?? msg), extraSecrets).slice(0, 400))
        }
      } catch {
        if (frameSummary.length < 30) frameSummary.push(`non-json:${redactText(line, extraSecrets).slice(0, 80)}`)
      }
    })
    attachLineReader(child.stderr, line => {
      if (stderrLines.length < 40) stderrLines.push(redactText(line, extraSecrets).slice(0, 500))
    })

    child.stdin.write(prompt)
    child.stdin.end()

    child.on('close', (exitCode, signal) => {
      clearTimeout(timer)
      const classification = classifyCliOutcome({
        exitCode,
        signal,
        timedOut,
        stderrLines,
        errorMessages,
        frameCount: frameSummary.length,
        handshakeOk: threadStarted,
        gotResult: gotResult && errorMessages.length === 0,
      })
      resolvePromise({
        args,
        exitCode,
        signal,
        timedOut,
        durationMs: Date.now() - startedAt,
        threadStarted,
        assistantPreview: redactText(assistantText, extraSecrets).slice(0, 300),
        frameSummary,
        errorMessages,
        stderrLines,
        classification,
      })
    })
  })
}

export async function runDirectCliDiagnostics(target, executables, options = {}) {
  const { inheritCliAuth = false, handshakeOnly = false, timeoutMs = 45_000, sourceEnv = process.env } = options
  const root = mkdtempSync(join(tmpdir(), 'werden-cli-probe-'))
  const workDir = join(root, 'empty-cwd')
  const env = buildLabEnv(root, sourceEnv, { inheritCliAuth })
  mkdirSync(workDir, { recursive: true })
  for (const dir of [env.TEMP, join(root, 'roaming'), join(root, 'local')]) mkdirSync(dir, { recursive: true })
  const extraSecrets = [sourceEnv.WERDEN_SMOKE_API_KEY, sourceEnv.DEEPSEEK_API_KEY, sourceEnv.ANTHROPIC_API_KEY, sourceEnv.OPENAI_API_KEY].filter(Boolean)

  try {
    const report = {
      authMode: inheritCliAuth ? 'inherited-local-cli' : 'isolated',
      handshakeOnly,
      targets: {},
    }

    if (target === 'all' || target === 'claude') {
      const exe = executables.claude
      if (!exe) {
        report.targets.claude = { status: 'EXTERNAL_REQUIRED', reason: 'Claude native executable not found' }
      } else {
        const version = await runSimpleCommand(exe, ['--version'], { cwd: workDir, env, timeoutMs: 15_000, extraSecrets })
        const pluginAuth = await runSimpleCommand(exe, ['auth', 'status', '--json'], { cwd: workDir, env, timeoutMs: 15_000, extraSecrets })
        const plainAuth = await runSimpleCommand(exe, ['auth', 'status', '--json'], { cwd: workDir, env, timeoutMs: 15_000, extraSecrets })
        const pluginRun = handshakeOnly
          ? { status: 'SKIPPED', reason: '--handshake-only' }
          : await runClaudeInteractiveProbe(exe, [...PLUGIN_CLAUDE_ARGS], { cwd: workDir, env, timeoutMs, extraSecrets })
        const minimalRun = handshakeOnly
          ? { status: 'SKIPPED', reason: '--handshake-only' }
          : await runClaudeInteractiveProbe(exe, [...MINIMAL_CLAUDE_ARGS], { cwd: workDir, env, timeoutMs, extraSecrets })
        report.targets.claude = {
          executable: exe,
          version: version.stdout[0] ?? null,
          versionExit: version.exitCode,
          pluginAuth: { exitCode: pluginAuth.exitCode, stdout: pluginAuth.stdout, stderr: pluginAuth.stderr },
          plainAuth: { exitCode: plainAuth.exitCode, stdout: plainAuth.stdout, stderr: plainAuth.stderr },
          pluginArgsProbe: pluginRun,
          minimalArgsProbe: minimalRun,
        }
      }
    }

    if (target === 'all' || target === 'codex') {
      const exe = executables.codex
      if (!exe) {
        report.targets.codex = { status: 'EXTERNAL_REQUIRED', reason: 'Codex native executable not found' }
      } else {
        const version = await runSimpleCommand(exe, ['--version'], { cwd: workDir, env, timeoutMs: 15_000, extraSecrets })
        const loginStatus = await runSimpleCommand(exe, ['login', 'status'], { cwd: workDir, env, timeoutMs: 15_000, extraSecrets })
        const pluginAppServer = await runCodexAppServerProbe(exe, [...PLUGIN_CODEX_APP_SERVER_ARGS], { cwd: workDir, env, handshakeOnly, timeoutMs, extraSecrets })
        const minimalAppServer = await runCodexAppServerProbe(exe, [...MINIMAL_CODEX_APP_SERVER_ARGS], { cwd: workDir, env, handshakeOnly, timeoutMs, extraSecrets })
        const execJson = handshakeOnly
          ? { status: 'SKIPPED', reason: '--handshake-only' }
          : await runCodexExecProbe(exe, { cwd: workDir, env, timeoutMs, extraSecrets })
        report.targets.codex = {
          executable: exe,
          version: version.stdout[0] ?? null,
          versionExit: version.exitCode,
          loginStatus: { exitCode: loginStatus.exitCode, stdout: loginStatus.stdout, stderr: loginStatus.stderr },
          pluginAppServerProbe: pluginAppServer,
          minimalAppServerProbe: minimalAppServer,
          execJsonProbe: execJson,
        }
      }
    }

    return report
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 })
  }
}

export const PLUGIN_DISABLE_ALIASES = Object.freeze({
  'werden-figures': 'werden-figure-studio',
  'werden-digup': 'werden-retrieval-digup',
  'werden-resume': 'werden-resume-session',
})

export function resolveDisablePluginId(rawId) {
  const trimmed = String(rawId ?? '').trim()
  if (!trimmed) throw new Error('Plugin ID passed to --disable must be non-empty')
  return PLUGIN_DISABLE_ALIASES[trimmed] ?? trimmed
}

export function loadPatchRowsFromFile(filePath) {
  const abs = resolve(filePath)
  if (!existsSync(abs)) {
    throw new Error(`Patch JSON file does not exist: ${abs}`)
  }
  const parsed = JSON.parse(readFileSync(abs, 'utf8'))
  const rows = Array.isArray(parsed) ? parsed : [parsed]
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.id !== 'string' || !row.id.trim()) {
      throw new Error(`Invalid Cordis patch row in ${abs}: every entry must be an object with a non-empty string "id"`)
    }
  }
  return rows
}

export function buildProfilePatchRows({
  scienceRoot,
  importsRoot,
  externalChat = true,
  claudeExe,
  codexExe,
  disable = [],
  extraPatchRows = [],
}) {
  const agentsConfig = {
    experimentalExternalChat: Boolean(externalChat),
    ...(claudeExe ? { claudeExecutable: claudeExe } : {}),
    ...(codexExe ? { codexExecutable: codexExe } : {}),
  }
  const byId = new Map([
    ['werden-workspace', { id: 'werden-workspace', config: { dataRoot: scienceRoot } }],
    ['werden-literature', { id: 'werden-literature', config: { importDirectory: importsRoot, allowCloudUpload: false } }],
    ['werden-agents', { id: 'werden-agents', config: agentsConfig }],
  ])

  for (const rawId of disable) {
    const id = resolveDisablePluginId(rawId)
    const existing = byId.get(id)
    byId.set(id, existing ? { ...existing, disabled: true } : { id, disabled: true })
  }

  for (const row of extraPatchRows) {
    const existing = byId.get(row.id)
    if (existing) {
      const mergedConfig =
        existing.config && row.config && typeof existing.config === 'object' && typeof row.config === 'object'
          ? { ...existing.config, ...row.config }
          : (row.config ?? existing.config)
      byId.set(row.id, {
        ...existing,
        ...row,
        ...(mergedConfig !== undefined ? { config: mergedConfig } : {}),
      })
    } else {
      byId.set(row.id, { ...row })
    }
  }

  return [...byId.values()]
}

/**
 * Generates a valid PDF 1.4 fixture containing both extractable academic text (including a
 * quantitative benchmark sentence and a figure caption) and a real embedded RGB bitmap XObject
 * image so both pdfjs text extraction and PyMuPDF figure extraction yield real samples offline.
 */
export function makeBitmapPdf(options = {}) {
  const {
    title = 'NeoGraph Synthetic Benchmark Study',
    sentence = 'Our method NeoGraph achieves 94.2 percent accuracy on Benchmark-X with 12.5 ms latency.',
    caption = 'Figure 1: Convergence curve of NeoGraph versus baseline on Benchmark-X.',
    width = 160,
    height = 120,
  } = options
  const sanitizePdfText = text => String(text).replace(/[()\\]/g, ' ').replace(/[^\x20-\x7e]/g, ' ')
  const safeTitle = sanitizePdfText(title)
  const safeSentence = sanitizePdfText(sentence)
  const safeCaption = sanitizePdfText(caption)

  // Raw 8-bit RGB raster (gradient + colored chart bars) so PyMuPDF recognizes it as a non-trivial figure image.
  const pixelBytes = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3
      const inBar = x > 20 && x < 140 && y > 20 && y < 100 && (x % 24 < 12)
      pixelBytes[idx] = inBar ? 38 : 244
      pixelBytes[idx + 1] = inBar ? 112 : 246
      pixelBytes[idx + 2] = inBar ? 204 : 250
    }
  }

  const contentStream = [
    'BT /F1 14 Tf 40 740 Td',
    `(${safeTitle}) Tj`,
    '0 -24 Td /F1 11 Tf',
    `(${safeSentence}) Tj`,
    '0 -220 Td',
    `(${safeCaption}) Tj`,
    'ET',
    'q 240 0 0 180 40 520 cm /Im1 Do Q',
  ].join('\n')

  const header = Buffer.from('%PDF-1.4\n%\xff\xff\xff\xff\n', 'binary')
  const objects = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'ascii'),
    Buffer.from('<< /Type /Pages /Count 1 /Kids [3 0 R] >>', 'ascii'),
    Buffer.from(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> /XObject << /Im1 6 0 R >> >> /Contents 5 0 R >>',
      'ascii',
    ),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', 'ascii'),
    Buffer.from(`<< /Length ${Buffer.byteLength(contentStream, 'ascii')} >>\nstream\n${contentStream}\nendstream`, 'ascii'),
    Buffer.concat([
      Buffer.from(
        `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${pixelBytes.length} >>\nstream\n`,
        'ascii',
      ),
      pixelBytes,
      Buffer.from('\nendstream', 'ascii'),
    ]),
  ]

  const chunks = [header]
  let offset = header.length
  const offsets = []
  for (let i = 0; i < objects.length; i++) {
    offsets.push(offset)
    const prefix = Buffer.from(`${i + 1} 0 obj\n`, 'ascii')
    const suffix = Buffer.from('\nendobj\n', 'ascii')
    chunks.push(prefix, objects[i], suffix)
    offset += prefix.length + objects[i].length + suffix.length
  }

  const xrefOffset = offset
  const xrefLines = [
    'xref',
    `0 ${objects.length + 1}`,
    '0000000000 65535 f ',
    ...offsets.map(o => `${String(o).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    'startxref',
    String(xrefOffset),
    '%%EOF\n',
  ]
  chunks.push(Buffer.from(xrefLines.join('\n'), 'ascii'))
  return Buffer.concat(chunks)
}

/**
 * Deterministic CJK + Latin/ASCII token estimator for offline prompt & tool output budget auditing.
 */
export function estimateTokens(text) {
  const raw = String(text ?? '')
  if (!raw) return 0
  let cjkChars = 0
  let otherChars = 0
  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 0
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf) || (code >= 0x3000 && code <= 0x303f) || (code >= 0xff00 && code <= 0xffef)) {
      cjkChars++
    } else {
      otherChars++
    }
  }
  return Math.max(1, Math.ceil(cjkChars * 0.72 + otherChars * 0.25))
}

export function computeLatencyStats(samplesMs) {
  const sorted = [...samplesMs].filter(n => typeof n === 'number' && Number.isFinite(n)).sort((a, b) => a - b)
  if (sorted.length === 0) {
    return { count: 0, minMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, meanMs: 0 }
  }
  const round2 = v => Math.round(v * 100) / 100
  const pct = p => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
    return round2(sorted[idx])
  }
  const sum = sorted.reduce((acc, v) => acc + v, 0)
  return {
    count: sorted.length,
    minMs: round2(sorted[0]),
    p50Ms: pct(50),
    p95Ms: pct(95),
    p99Ms: pct(99),
    maxMs: round2(sorted[sorted.length - 1]),
    meanMs: round2(sum / sorted.length),
  }
}

export function parseLabArgs(argv) {
  const args = [...argv]
  // `pnpm run lab:ecosystem -- api …` / `pnpm run lab:ecosystem:serve -- --port …` forward a literal
  // `--` (pnpm 10). Drop the first one so it is neither read as the command nor kept as a positional.
  const separator = args.indexOf('--')
  if (separator !== -1) args.splice(separator, 1)
  const command = args[0] && !args[0].startsWith('-') ? args.shift() : 'help'
  const flags = {
    json: false,
    inheritCliAuth: false,
    externalChat: true,
    seed: true,
    reset: false,
    ephemeral: false,
    scriptedLlm: false,
    scriptedExternal: false,
    withBrowser: false,
    uiAudit: false,
    withToolSweep: false,
    handshakeOnly: false,
    rpc: false,
    raw: false,
    port: 0,
    target: 'all',
    timeoutMs: 60_000,
    iterations: 15,
    disable: [],
    patchFiles: [],
    positionals: [],
  }

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    switch (arg) {
      case '--json': flags.json = true; break
      case '--inherit-cli-auth': flags.inheritCliAuth = true; break
      case '--external-chat': flags.externalChat = true; break
      case '--no-external-chat': flags.externalChat = false; break
      case '--seed': flags.seed = true; break
      case '--no-seed': flags.seed = false; break
      case '--reset': flags.reset = true; break
      case '--ephemeral': flags.ephemeral = true; break
      case '--scripted-llm': flags.scriptedLlm = true; break
      case '--scripted-external': flags.scriptedExternal = true; break
      case '--with-browser': flags.withBrowser = true; break
      case '--ui-audit': flags.uiAudit = true; break
      case '--with-tool-sweep': flags.withToolSweep = true; break
      case '--handshake-only': flags.handshakeOnly = true; break
      case '--rpc': flags.rpc = true; break
      case '--raw': flags.raw = true; break
      case '--disable': {
        const val = args[++i]
        if (val) {
          for (const item of val.split(',').map(s => s.trim()).filter(Boolean)) {
            flags.disable.push(item)
          }
        }
        break
      }
      case '--patch': {
        const val = args[++i]
        if (val) flags.patchFiles.push(val)
        break
      }
      case '--out': flags.out = args[++i]; break
      case '--iterations': flags.iterations = Math.max(1, Number(args[++i]) || 15); break
      case '--state-dir': flags.stateDir = args[++i]; break
      case '--dsh-install': flags.dshInstall = args[++i]; break
      case '--release': flags.release = args[++i]; break
      case '--browser': flags.browser = args[++i]; break
      case '--claude-exe': flags.claudeExe = args[++i]; break
      case '--codex-exe': flags.codexExe = args[++i]; break
      case '--target': flags.target = args[++i]; break
      case '--port': flags.port = Number(args[++i]); break
      case '--timeout-ms': flags.timeoutMs = Number(args[++i]); break
      case '--worker': flags.worker = args[++i]; break
      case '-h':
      case '--help':
        return { command: 'help', flags }
      default:
        flags.positionals.push(arg)
    }
  }
  return { command, flags }
}
