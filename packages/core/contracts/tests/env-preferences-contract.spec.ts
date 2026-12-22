import { expect, it } from 'vitest'
import {
  MINERU_OFFICIAL_API_KEY_URL,
  type BridgeInstitutionProbeResponse,
  type BridgeInstitutionStatusResponse,
  type BridgePreferences,
  type BridgeRuntimeBootstrapStatus,
} from '../src/bridge.ts'

it('includes external CLI and DigUp executable override fields in BridgePreferences contract', () => {
  const sample: Partial<BridgePreferences> = {
    leanCommand: '/opt/elan/bin/lake',
    lakeProjectDir: '/opt/mathlib',
    tavottoCommand: '/opt/tavotto/bin/tavotto',
    claudeExecutable: '/usr/local/bin/claude',
    codexExecutable: '/usr/local/bin/codex',
    digupCommand: '/usr/local/bin/digup',
  }
  expect(Object.keys(sample)).toEqual([
    'leanCommand',
    'lakeProjectDir',
    'tavottoCommand',
    'claudeExecutable',
    'codexExecutable',
    'digupCommand',
  ])
})

it('includes institutional literature authorization fields in BridgePreferences contract', () => {
  const sample: Partial<BridgePreferences> = {
    institutionAllowInteractive: true,
    institutionMethod: 'webvpn',
    institutionSchoolId: '清华大学',
    institutionEntry: 'https://ezproxy.example.edu/login',
    mineruChannel: 'text-only',
  }
  expect(sample).toMatchObject({
    institutionAllowInteractive: true,
    institutionMethod: 'webvpn',
    institutionSchoolId: '清华大学',
    institutionEntry: 'https://ezproxy.example.edu/login',
    mineruChannel: 'text-only',
  })
  expect(MINERU_OFFICIAL_API_KEY_URL).toBe('https://mineru.net/apiManage')
  const bootstrap: BridgeRuntimeBootstrapStatus = {
    running: false,
    autoDownload: true,
    lastRunAt: 1,
    items: [{ id: 'python', label: 'Python 运行时', state: 'ready', summary: 'Python 3.12' }],
  }
  expect(bootstrap.items[0]?.id).toBe('python')

  const probe: BridgeInstitutionProbeResponse = {
    available: true,
    degraded: false,
    reason: '',
    probedAt: 1734230000000,
    method: 'webvpn',
    schoolId: '清华大学',
    entryUrl: 'https://webvpn.tsinghua.edu.cn/',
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
        id: 'institutional',
        category: 'institutional',
        label: '清华大学 WebVPN',
        status: 'ready',
        latencyMs: 30,
        code: 'SESSION_VALID',
        summary: '会话有效',
        detail: 'verified',
      },
    ],
  }
  const status: BridgeInstitutionStatusResponse = {
    available: true,
    degraded: false,
    reason: '',
    session: {
      authenticated: true,
      method: 'webvpn',
      schoolId: '清华大学',
      entryUrl: 'https://webvpn.tsinghua.edu.cn/',
      savedAt: 1734230000000,
      lastVerifiedAt: 1734230000000,
      detectedBrowser: 'msedge',
      loginState: 'authenticated',
      cookieCount: 4,
      lastErrorCode: null,
      lastErrorSummary: null,
    },
    runtime: probe.runtime,
    lastProbe: probe,
  }
  expect(status.session.loginState).toBe('authenticated')
  expect(status.lastProbe?.channels[0]?.status).toBe('ready')
})
