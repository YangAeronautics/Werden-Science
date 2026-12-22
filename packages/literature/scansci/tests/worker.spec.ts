import { spawn as spawnChild, type ChildProcess } from 'node:child_process'
import { once, EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  runWorker,
  runLoginWorker,
  runInstitutionalWorker,
  runInteractiveLoginWorker,
  runProbeChannelsWorker,
  type WorkerRequest,
} from '../src/worker.ts'

// Replace only the interpreter/script, keeping real OS pipes, process events, and signalling.
vi.mock('node:child_process', async importOriginal => {
  const native = await importOriginal<typeof import('node:child_process')>()
  return { ...native, spawn: vi.fn(native.spawn) }
})
const spawn = vi.mocked(spawnChild)
const request: WorkerRequest = {
  version: 1, query: '带空格 & ; 文献', stageDir: '/example/private stage', source: 'auto',
  attachments: false, markdown: true, citations: false, credentials: { apiKey: 'private-provider-key' },
}
const success = { version: 1, ok: true, file: 'paper.pdf', bytes: 20, sha256: 'a'.repeat(64),
  source: 'arxiv', metadata: { title: '论文' }, artifacts: [{ file: 'paper.md', kind: 'markdown', bytes: 4,
    sha256: 'b'.repeat(64) }], warnings: [] }
const invoke = (ms = 30000, signal = new AbortController().signal) => runWorker(request, 'python configured', ms, signal)
let native: typeof import('node:child_process')
let child: ChildProcess
function fixture(js: string) {
  spawn.mockImplementation(((_file: string, _args: string[], opts: import('node:child_process').SpawnOptions) => {
    child = native.spawn(process.execPath, ['-e', js], opts)
    return child
  }) as typeof spawnChild)
}
// Parser cases do not need one OS process each; real spawn is kept for lifecycle tests.
function rawReply(raw: string | Buffer, stderr = '', exitCode = 0) {
  spawn.mockImplementation((() => {
    const mock = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
    queueMicrotask(() => { mock.stdout.end(raw); mock.stderr.end(stderr); mock.emit('close', exitCode) })
    return mock
  }) as unknown as typeof spawnChild)
}
const reply = (v: unknown) => rawReply(JSON.stringify(v))

beforeEach(async () => { native = await vi.importActual('node:child_process') })
afterEach(() => { spawn.mockReset(); vi.unstubAllEnvs() })
describe('ScanSci single-process worker transport', { timeout: 45000 }, () => {
  it('reports publisher verification separately from an expired school login', async () => {
    reply({ version: 1, ok: false, code: 'HUMAN_VERIFICATION_REQUIRED', reason: 'private details' })
    const pending = runInstitutionalWorker({ version: 1, action: 'institutional', platform: 'carsi',
      query: '10.1016/test', stageDir: '/stage' }, 'python', 5000, new AbortController().signal)
    await expect(pending).rejects.toMatchObject({ code: 'HUMAN_VERIFICATION_REQUIRED', message: '出版社要求在机构浏览器中完成人机验证。' })
  })
  it('passes UTF-8 JSON only over stdin and launches the packaged script without shell or ambient keys', async () => {
    vi.stubEnv('PROVIDER_SECRET_TEST', 'private-env')
    fixture(`let data='';process.stdin.setEncoding('utf8');process.stdin.on('data', x=>data+=x);process.stdin.on('end',()=>{
      if(JSON.stringify(JSON.parse(data))!==${JSON.stringify(JSON.stringify(request))} || process.env.PROVIDER_SECRET_TEST)process.exit(42);
      process.stdout.write(${JSON.stringify(JSON.stringify(success))});process.stderr.write('private-stderr')})`)
    await expect(invoke()).resolves.toEqual(success)
    expect(spawn).toHaveBeenCalledTimes(1)
    expect(spawn).toHaveBeenCalledWith('python configured', ['-I', '-B', expect.stringMatching(/[/\\]scansci[/\\]python[/\\]worker\.py$/)],
      expect.objectContaining({ shell: false, stdio: ['pipe', 'pipe', 'pipe'] }))
  })
  it.each([
    { ...success, sha256: 'bad' }, { ...success, bytes: 1.5 }, { ...success, file: '../paper.pdf' },
    { ...success, metadata: [] }, { ...success, artifacts: [{ ...success.artifacts[0], file: '../paper.md' }] },
    { ...success, warnings: [42] }, { ...success, metadata: { title: request.credentials!.apiKey } },
  ])('rejects malformed or sensitive success data', async v => {
    reply(v); await expect(invoke()).rejects.toMatchObject({ code: 'WORKER_PROTOCOL' })
  })
  it('binds enrich to the staged library digest and rejects library as a download source', async () => {
    const signal = new AbortController().signal
    const enrich = (digest: string) => runWorker({ ...request, action: 'enrich', existingSha256: digest }, 'python', 5000, signal)
    await expect(enrich('not a digest')).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
    expect(spawn).not.toHaveBeenCalled()
    const cached = { ...success, source: 'library' }
    reply(cached); await expect(enrich(success.sha256)).resolves.toEqual(cached)
    const proc = spawn.mock.results[0]!.value as ChildProcess
    expect(JSON.parse((proc.stdin as PassThrough).read().toString())).toMatchObject({ action: 'enrich', existingSha256: success.sha256 })
    reply(cached); await expect(enrich('f'.repeat(64))).rejects.toMatchObject({ code: 'WORKER_PROTOCOL' })
    reply(success); await expect(enrich(success.sha256)).rejects.toMatchObject({ code: 'WORKER_PROTOCOL' })
    reply(cached); await expect(invoke()).rejects.toMatchObject({ code: 'WORKER_PROTOCOL' })
  })
  it.each(['{}{}', 'not JSON', ''])('rejects missing or non-single JSON', async raw => {
    rawReply(raw)
    await expect(invoke()).rejects.toMatchObject({ code: 'WORKER_PROTOCOL' })
  })
  it('does not leak reason, stderr, or the exception cause', async () => {
    reply({ version: 1, ok: false, code: 'AUTH_REQUIRED', reason: 'private-url-and-token' })
    await expect(invoke()).rejects.toMatchObject({ code: 'AUTH_REQUIRED', message: 'Authorization is required for this source.' })
    fixture(`process.stdin.resume();process.stderr.write('private-url-and-token');process.exitCode=9`)
    await expect(invoke()).rejects.toMatchObject({ code: 'WORKER_FAILED', stage: 'download', exitCode: 9, stderrTail: '', message: expect.not.stringContaining('private') })
  })
  it('keeps bounded diagnostics without disclosing paths, credentials or request data', async () => {
    rawReply('', 'Permission denied' + 'x'.repeat(5000) + '\nFileNotFoundError: No such file or directory /private/path https://host/?key=private-provider-key', 7)
    await expect(invoke()).rejects.toMatchObject({
      code: 'WORKER_FAILED', stage: 'download', exitCode: 7,
      stderrTail: 'FileNotFoundError: No such file or directory',
      message: expect.not.stringMatching(/private|https|Permission denied/),
    })
  })
  it('rejects invalid UTF-8 instead of replacing bytes', async () => {
    const [first, last] = JSON.stringify(success).split('论文')
    rawReply(Buffer.concat([Buffer.from(first!), Buffer.from([255]), Buffer.from(last!)]))
    await expect(invoke()).rejects.toMatchObject({ code: 'WORKER_PROTOCOL' })
  })
  it('kills a noisy process without waiting for EOF and settles after close', async () => {
    fixture(`process.stdin.resume();setInterval(()=>process.stdout.write(Buffer.alloc(16384)),1)`)
    const outcome = invoke(); const closed = vi.fn(); child.once('close', closed)
    await expect(outcome).rejects.toMatchObject({ code: 'WORKER_OUTPUT_LIMIT' }); expect(closed).toHaveBeenCalledOnce()
  })
  it('cancels before spawn or waits for close when already running', async () => {
    const ctl = new AbortController(); ctl.abort()
    await expect(invoke(5000, ctl.signal)).rejects.toBe(ctl.signal.reason); expect(spawn).not.toHaveBeenCalled()
    const active = new AbortController(); fixture('setInterval(()=>{},1000)')
    const outcome = invoke(5000, active.signal); const closed = vi.fn(); child.once('close', closed)
    await once(child, 'spawn'); active.abort()
    await expect(outcome).rejects.toBe(active.signal.reason); expect(closed).toHaveBeenCalledOnce()
  })
  it('waits for close on timeout and stdin EPIPE', async () => {
    fixture('setInterval(()=>{},1000)')
    const timed = invoke(60); const closed = vi.fn(); child.once('close', closed)
    await expect(timed).rejects.toMatchObject({ code: 'WORKER_TIMEOUT' }); expect(closed).toHaveBeenCalledOnce()
    const piped = invoke(); const pipeClosed = vi.fn(); child.once('close', pipeClosed)
    child.stdin!.emit('error', Object.assign(new Error('sensitive pipe text'), { code: 'EPIPE' }))
    await expect(piped).rejects.toMatchObject({ code: 'WORKER_FAILED' }); expect(pipeClosed).toHaveBeenCalledOnce()
  })
  it('returns only static official login links or the exact configured portal', async () => {
    const routes = [{ platform: 'cnki', label: 'CNKI', method: 'manual-browser', url: 'https://www.cnki.net/' },
      { platform: 'webvpn', label: 'Campus', method: 'manual-browser', url: 'https://webvpn.example.edu/' }]
    const response = { version: 1, ok: true, status: 'action_required', degraded: true, reason: 'login', routes }
    const login = () => runLoginWorker({ version: 1, action: 'login', institution: { method: 'webvpn',
      entryUrl: 'https://webvpn.example.edu/' } }, 'python', 5000, new AbortController().signal)
    reply(response); await expect(login()).resolves.toMatchObject({ routes })
    reply({ ...response, routes: [{ ...routes[0], url: 'https://www.cnki.net.attacker.example/' }] })
    await expect(login()).rejects.toMatchObject({ code: 'WORKER_PROTOCOL' })
  })
  it('rejects an action mismatch before a regular download can launch an interactive browser', async () => {
    await expect(runWorker({ ...request, action: 'institutional' as 'download' }, 'python', 5000, new AbortController().signal))
      .rejects.toMatchObject({ code: 'INVALID_REQUEST' }); expect(spawn).not.toHaveBeenCalled()
  })
  it('cancels an interactive worker and its non-detached descendant', async () => {
    const ctl = new AbortController(); const script = `const c=require('node:child_process').spawn(process.execPath,
      ['-e','setInterval(()=>{},1000)'],{stdio:'ignore'}); c.once('spawn',()=>process.stdout.write(c.pid+'\\n'));setInterval(()=>{},1000)`
    const original = native.spawn
    spawn.mockImplementation(((cmd: string, args: string[], opts: import('node:child_process').SpawnOptions) => {
      if (cmd === 'python') { child = original(process.execPath, ['-e', script], opts); return child }
      return original(cmd, args, opts)
    }) as typeof spawnChild)
    const pending = runInstitutionalWorker({version: 1, action: 'institutional', query: 'test', platform: 'cnki', stageDir: '/stage'},
      'python', 15000, ctl.signal)
    const [pidData] = await once(child.stdout!, 'data'); const pid = Number(pidData.toString().trim())
    expect(Number.isSafeInteger(pid) && pid > 0).toBe(true)
    try {
      const closed = vi.fn()
      child.once('close', closed)
      if (process.platform === 'win32') expect(process.kill(pid, 0)).toBe(true)
      ctl.abort(); await expect(pending).rejects.toBe(ctl.signal.reason)
      expect(closed).toHaveBeenCalledOnce()
      // POSIX can briefly report a killed orphan as a zombie until init reaps it.
      if (process.platform === 'win32') expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }))
    } finally {
      try { process.kill(pid, 'SIGKILL') } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e }
    }
  }, 20000)
  it.skipIf(process.platform !== 'win32').each(['abort', 'timeout'] as const)(
    'settles after root close when the Windows tree helper stalls on %s', async mode => {
      const controller = new AbortController()
      const closed = vi.fn()
      const helperKilled = vi.fn()
      spawn.mockImplementation(((cmd: string, _args: string[], opts: import('node:child_process').SpawnOptions) => {
        if (cmd === 'python') {
          child = native.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], opts)
          child.once('close', closed)
          return child
        }
        expect(cmd).toMatch(/[/\\]taskkill\.exe$/i)
        return Object.assign(new EventEmitter(), { kill: helperKilled })
      }) as typeof spawnChild)
      const pending = runInstitutionalWorker({ version: 1, action: 'institutional', query: 'test', platform: 'cnki', stageDir: '/stage' },
        'python', mode === 'abort' ? 10000 : 100, controller.signal)
      if (mode === 'abort') {
        controller.abort()
        await expect(pending).rejects.toBe(controller.signal.reason)
      } else {
        await expect(pending).rejects.toMatchObject({ code: 'WORKER_CLEANUP_FAILED' })
      }
      expect(helperKilled).toHaveBeenCalledWith('SIGKILL')
      expect(closed).toHaveBeenCalledOnce()
    }, 10000,
  )
  it('reports a missing interpreter without disclosing the configured command', async () => {
    spawn.mockImplementation(native.spawn)
    await expect(invoke()).rejects.toMatchObject({ code: 'WORKER_UNAVAILABLE', message: 'Could not start the configured Python worker.' })
  })
  it('distinguishes a full session disk from failed SSO without forwarding private paths', async () => {
    reply({ version: 1, ok: false, code: 'SESSION_STORAGE_FULL', reason: 'private/profile/path' })
    await expect(runInteractiveLoginWorker(
      { version: 1, action: 'interactive_login', platform: 'carsi', profileDir: '/profile' },
      'python', 5000, new AbortController().signal,
    )).rejects.toMatchObject({
      code: 'SESSION_STORAGE_FULL', message: '磁盘空间不足，无法保存机构会话。请释放空间后重新认证。',
    })
  })
  it('streams sanitized login progress events from interactive_login and kills descendant tree on abort', async () => {
    const events: Array<{ state: string; detectedBrowser?: string }> = []
    const okReply = {
      version: 1,
      ok: true,
      status: 'authenticated',
      method: 'carsi',
      entryUrl: 'https://www.carsi.edu.cn/',
      detectedBrowser: 'msedge',
      cookieCount: 4,
      verificationMethod: 'auto',
    }
    fixture(`process.stdin.resume();
      process.stderr.write('WERDEN_LOGIN_EVENT:{"state":"waiting_user","detectedBrowser":"msedge"}\\n');
      process.stderr.write('noise line ignored\\n');
      process.stderr.write('WERDEN_LOGIN_EVENT:{"state":"verifying","detectedBrowser":"msedge"}\\n');
      process.stdout.write(${JSON.stringify(JSON.stringify(okReply))});`)
    const res = await runInteractiveLoginWorker(
      { version: 1, action: 'interactive_login', platform: 'carsi', profileDir: '/profile' },
      'python',
      15000,
      new AbortController().signal,
      ev => events.push(ev),
    )
    expect(res).toEqual(okReply)
    expect(events).toEqual([
      { state: 'waiting_user', detectedBrowser: 'msedge' },
      { state: 'verifying', detectedBrowser: 'msedge' },
    ])
  })
  it('validates probe_channels output and rejects leaked credentials', async () => {
    const probeReply = {
      version: 1,
      ok: true,
      probedAt: Date.now(),
      sessionAuthenticated: false,
      runtime: {
        pythonOk: true,
        pythonVersion: '3.12.7',
        playwrightInstalled: true,
        browserAvailable: true,
        detectedBrowser: 'chrome',
        ready: true,
      },
      channels: [
        {
          id: 'elsevier',
          category: 'oa',
          label: 'Elsevier TDM API',
          status: 'ready',
          latencyMs: 40,
          code: 'OK',
          summary: 'Elsevier 官方 API 鉴权连通',
          detail: 'HTTP 200',
        },
      ],
    }
    reply(probeReply)
    await expect(runProbeChannelsWorker(
      { version: 1, action: 'probe_channels', platform: 'carsi', credentials: { apiKey: 'els-secret-123' } },
      'python',
      10000,
      new AbortController().signal,
    )).resolves.toEqual(probeReply)

    reply({
      ...probeReply,
      channels: [{ ...probeReply.channels[0], detail: 'leaked els-secret-123' }],
    })
    await expect(runProbeChannelsWorker(
      { version: 1, action: 'probe_channels', platform: 'carsi', credentials: { apiKey: 'els-secret-123' } },
      'python',
      10000,
      new AbortController().signal,
    )).rejects.toMatchObject({ code: 'WORKER_PROTOCOL' })
  })
})
