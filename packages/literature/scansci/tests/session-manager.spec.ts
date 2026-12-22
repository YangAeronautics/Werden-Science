import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it, vi } from 'vitest'
import { createDownloader, defaults } from '../src/download.ts'
import * as scansci from '../src/index.ts'
import {
  InstitutionSessionManager,
  computeProfileSafeKey,
  type InstitutionSessionConfig,
} from '../src/session-manager.ts'
import { INTERACTIVE_MIN_TIMEOUT_MS, type LoginProgressEvent, type ProbeChannelsWorkerSuccess } from '../src/worker.ts'

async function makeWorkspace() {
  const root = mkdtempSync(join(tmpdir(), 'scansci-session-'))
  const ctx = new Context()
  await ctx.plugin(workspace, { dataRoot: root }).await()
  const config: InstitutionSessionConfig = {
    pythonCommand: '/opt/mock-scansci-python',
    timeoutMs: 90_000,
    unpaywallEmail: '',
    institutionMethod: 'carsi',
    institutionEntry: '',
  }
  return {
    ctx,
    ws: ctx.werdenWorkspace,
    root,
    config,
    cleanup: async () => {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    },
  }
}

const sampleProbeSuccess: ProbeChannelsWorkerSuccess = {
  version: 1,
  ok: true,
  probedAt: Date.now(),
  sessionAuthenticated: true,
  runtime: {
    pythonOk: true,
    pythonVersion: '3.12.7',
    playwrightInstalled: true,
    browserAvailable: true,
    detectedBrowser: 'msedge',
    ready: true,
  },
  channels: [
    {
      id: 'runtime-python',
      category: 'runtime',
      label: 'Python 3.11+ 运行时',
      status: 'ready',
      latencyMs: 5,
      code: 'OK',
      summary: 'Python 3.12.7 就绪',
      detail: '3.12.7',
    },
    {
      id: 'institutional',
      category: 'institutional',
      label: '清华大学 WebVPN',
      status: 'ready',
      latencyMs: 42,
      code: 'SESSION_VALID',
      summary: '清华大学 WebVPN 会话有效',
      detail: 'verified',
    },
    {
      id: 'arxiv',
      category: 'oa',
      label: 'arXiv',
      status: 'ready',
      latencyMs: 80,
      code: 'OK',
      summary: 'arXiv 开放接口连通',
      detail: 'HTTP 200',
    },
  ],
}

describe('InstitutionSessionManager', { timeout: 30_000 }, () => {
  it('runs interactive login with >=300s timeout, tracks live states, persists profile under .werden/scansci/profiles, and clears cleanly', async () => {
    const env = await makeWorkspace()
    try {
      env.ws.preferences.putPreferences({
        institutionMethod: 'webvpn',
        institutionSchoolId: '清华大学',
      })

      let releaseLogin: (() => void) | null = null
      let capturedTimeout = 0
      let capturedProfileDir = ''
      let emitProgress: ((ev: LoginProgressEvent) => void) | undefined

      const manager = new InstitutionSessionManager(env.ctx, env.config, {
        probePython: async (command) => ({ command, ok311: true, hasPlaywright: true }),
        interactiveLogin: async (req, _py, timeoutMs, _signal, onProgress) => {
          capturedTimeout = timeoutMs
          capturedProfileDir = req.profileDir
          emitProgress = onProgress
          await new Promise<void>(resolve => {
            releaseLogin = resolve
          })
          return {
            version: 1,
            ok: true,
            status: 'authenticated',
            method: 'webvpn',
            entryUrl: 'https://webvpn.tsinghua.edu.cn/',
            detectedBrowser: 'msedge',
            cookieCount: 5,
            verificationMethod: 'auto',
          }
        },
        probeChannels: async () => sampleProbeSuccess,
      })

      const initial = await manager.getStatus()
      expect(initial.session).toMatchObject({
        authenticated: false,
        method: 'webvpn',
        schoolId: '清华大学',
        entryUrl: 'https://webvpn.tsinghua.edu.cn/',
        loginState: 'idle',
      })

      const started = await manager.startLogin()
      expect(started.session.loginState).toBe('launching')
      expect(capturedTimeout).toBeGreaterThanOrEqual(INTERACTIVE_MIN_TIMEOUT_MS)
      const expectedKey = computeProfileSafeKey('webvpn', '清华大学', 'webvpn.tsinghua.edu.cn')
      expect(capturedProfileDir).toContain(join('.werden', 'scansci', 'profiles', expectedKey))
      expect(existsSync(capturedProfileDir)).toBe(true)

      emitProgress?.({ state: 'waiting_user', detectedBrowser: 'msedge' })
      const waiting = await manager.getStatus()
      expect(waiting.session.loginState).toBe('waiting_user')
      expect(waiting.session.detectedBrowser).toBe('msedge')

      emitProgress?.({ state: 'verifying', detectedBrowser: 'msedge' })
      expect((await manager.getStatus()).session.loginState).toBe('verifying')

      releaseLogin!()
      // Wait for background login completion
      const finalStatus = await manager.startLogin({ wait: true })
      expect(finalStatus.session).toMatchObject({
        authenticated: true,
        method: 'webvpn',
        schoolId: '清华大学',
        entryUrl: 'https://webvpn.tsinghua.edu.cn/',
        detectedBrowser: 'msedge',
        loginState: 'authenticated',
        cookieCount: 5,
      })
      expect(finalStatus.session.savedAt).toBeTypeOf('number')
      expect(existsSync(join(capturedProfileDir, 'session.json'))).toBe(true)

      const cleared = await manager.clearSession()
      expect(cleared.session).toMatchObject({
        authenticated: false,
        loginState: 'idle',
        savedAt: null,
      })
      expect(existsSync(capturedProfileDir)).toBe(false)

      await manager.dispose()
    } finally {
      await env.cleanup()
    }
  })

  it('cancels in-flight interactive login cleanly and rejects unconfigured gateways', async () => {
    const env = await makeWorkspace()
    try {
      env.ws.preferences.putPreferences({ institutionMethod: 'webvpn', institutionSchoolId: '' })
      let abortedSignal = false
      const manager = new InstitutionSessionManager(env.ctx, env.config, {
        probePython: async (command) => ({ command, ok311: true, hasPlaywright: true }),
        interactiveLogin: async (_req, _py, _timeout, signal) => {
          await new Promise<void>((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              abortedSignal = true
              reject(signal.reason)
            }, { once: true })
          })
          throw new Error('unreachable')
        },
      })

      await expect(manager.startLogin()).rejects.toMatchObject({ code: 'INSTITUTION_CONFIG_REQUIRED' })

      const launching = await manager.startLogin({ method: 'carsi' })
      expect(launching.session.loginState).toBe('launching')

      const cancelled = await manager.cancelLogin({ method: 'carsi' })
      expect(abortedSignal).toBe(true)
      expect(cancelled.session.loginState).toBe('cancelled')
      expect(cancelled.session.authenticated).toBe(false)

      await manager.dispose()
    } finally {
      await env.cleanup()
    }
  })

  it('records timed_out state on INTERACTIVE_TIMEOUT and updates session validity from probeChannels', async () => {
    const env = await makeWorkspace()
    try {
      env.ws.preferences.putPreferences({
        institutionMethod: 'webvpn',
        institutionSchoolId: '清华大学',
        scholarMailto: 'alice@tsinghua.edu.cn',
      })
      let probeCalls = 0
      const manager = new InstitutionSessionManager(env.ctx, env.config, {
        probePython: async (command) => ({ command, ok311: true, hasPlaywright: true }),
        interactiveLogin: async () => {
          throw new HarnessError('Timed out', 'INTERACTIVE_TIMEOUT')
        },
        probeChannels: async (req) => {
          probeCalls += 1
          expect(req.scholarMailto).toBe('alice@tsinghua.edu.cn')
          if (probeCalls === 1) return sampleProbeSuccess
          return {
            ...sampleProbeSuccess,
            sessionAuthenticated: false,
            channels: sampleProbeSuccess.channels.map(c =>
              c.id === 'institutional'
                ? { ...c, status: 'expired', code: 'SESSION_EXPIRED', summary: '会话已过期' }
                : c,
            ),
          }
        },
      })

      const timedOut = await manager.startLogin({ wait: true })
      expect(timedOut.session.loginState).toBe('timed_out')
      expect(timedOut.session.lastErrorCode).toBe('INTERACTIVE_TIMEOUT')

      const firstProbe = await manager.probeChannels()
      expect(firstProbe.sessionAuthenticated).toBe(true)
      expect(firstProbe.degraded).toBe(false)
      expect((await manager.getStatus()).lastProbe?.probedAt).toBe(firstProbe.probedAt)

      expect((await manager.startLogin({ wait: true })).session).toMatchObject({
        authenticated: true, loginState: 'timed_out', lastErrorCode: 'INTERACTIVE_TIMEOUT',
      })
      const secondProbe = await manager.probeChannels()
      expect(secondProbe.sessionAuthenticated).toBe(false)
      expect(secondProbe.degraded).toBe(true)
      expect(secondProbe.reason).toBe('SESSION_EXPIRED')
      expect((await manager.getStatus()).session).toMatchObject({ authenticated: false, lastErrorCode: 'SESSION_EXPIRED' })

      await manager.dispose()
    } finally {
      await env.cleanup()
    }
  })

  it('passes persistent profileDir and >=300s timeout to institutional download worker and cleans up on plugin dispose', async () => {
    const env = await makeWorkspace()
    env.ctx.provide('werdenAgents', {
      registerSpecialistDomain: () => () => {},
    } as never)
    try {
      env.ws.upsertTopic({ id: 't1', slug: 't1', title: 'T1', phase: 'surveying', updatedAt: 0 })
      const paper = env.ws.paperCatalog.import(
        {
          source: 'crossref',
          sourceId: '10.1000/persist',
          title: 'Persistent Session Paper',
          authors: [],
          doi: '10.1000/persist',
          arxiv: null,
          pmid: null,
          url: 'https://doi.org/10.1000/persist',
          year: 2025,
        },
        't1',
      )

      const institutionalSpy = vi.fn(async (req, _py, timeoutMs) => {
        expect(timeoutMs).toBeGreaterThanOrEqual(INTERACTIVE_MIN_TIMEOUT_MS)
        expect(req.profileDir).toBe('/private/profile')
        throw new HarnessError('USER_CANCELLED', 'USER_CANCELLED')
      })

      const download = createDownloader(env.ctx, env.config, undefined, institutionalSpy)
      const result = await download(paper.paperId, defaults, 't1', new AbortController().signal, undefined, {
        platform: 'carsi',
        profileDir: '/private/profile',
      })
      expect(institutionalSpy).toHaveBeenCalledOnce()
      expect(result).toMatchObject({ degraded: true, reason: 'USER_CANCELLED' })

      const fiber = env.ctx.plugin(scansci, {
        ...env.config,
        importDirectory: env.root,
        allowInteractive: false,
      })
      await fiber.await()
      const svc = env.ctx.get('werdenScansci') as Record<string, unknown>
      expect(typeof svc.getStatus).toBe('function')
      expect(typeof svc.startLogin).toBe('function')
      expect(typeof svc.cancelLogin).toBe('function')
      expect(typeof svc.clearSession).toBe('function')
      expect(typeof svc.probeChannels).toBe('function')

      await fiber.dispose()
      expect(env.ctx.get('werdenScansci')).toBeUndefined()
    } finally {
      await env.cleanup()
    }
  })
})
