// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DSH_BUILD_BASELINE,
  DSH_DECLARED_RANGE,
  DSH_VERIFIED_LABEL,
  DSH_VERIFIED_RANGE,
  DSH_VERIFIED_VERSIONS,
  type DshCompatibilityInfo,
  type UpdaterCandidate,
  type UpdaterDshCompatibility,
  type UpdaterStatus,
} from '@werden-science/dsh-contracts'
import { UpdaterSettingsSection } from '../src/client/updater-settings-section.tsx'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const roots = new Set<ReturnType<typeof createRoot>>()

afterEach(() => {
  vi.useRealTimers()
  act(() => roots.forEach(root => root.unmount()))
  roots.clear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

const DSH_VERIFIED: DshCompatibilityInfo = {
  status: 'verified',
  version: '0.3.0-rc.4',
  declaredRange: DSH_DECLARED_RANGE,
  verifiedRange: DSH_VERIFIED_RANGE,
  verifiedLabel: DSH_VERIFIED_LABEL,
  verifiedVersions: DSH_VERIFIED_VERSIONS,
  buildBaseline: DSH_BUILD_BASELINE,
  notice: null,
}

const CANDIDATE: UpdaterCandidate = {
  version: '0.2.0',
  tag: 'v0.2.0',
  spec: 'github:YangAeronautics/Werden-Science#v0.2.0',
  channel: 'stable',
  title: '科研工作台 0.2.0',
  notes: '新增应用内更新与界面修复。',
  publishedAt: '2026-12-25T00:00:00.000Z',
  htmlUrl: 'https://github.com/YangAeronautics/Werden-Science/releases/tag/v0.2.0',
  requiredDshRange: DSH_DECLARED_RANGE,
  prerelease: false,
}

const COMPATIBLE: UpdaterDshCompatibility = {
  status: 'compatible',
  currentDsh: '0.3.0-rc.4',
  requiredDshRange: DSH_DECLARED_RANGE,
  minimumDsh: '0.3.0-rc.1',
  message: null,
  upgradeMethod: null,
}

function status(overrides: Partial<UpdaterStatus> = {}): UpdaterStatus {
  return {
    phase: 'idle',
    channel: 'stable',
    defaultChannel: 'stable',
    currentVersion: '0.1.0',
    currentSource: 'github:YangAeronautics/Werden-Science#v0.1.0',
    sourceKind: 'tag',
    profileName: 'web',
    dsh: DSH_VERIFIED,
    candidate: null,
    compatibility: null,
    legacy: null,
    progress: null,
    error: null,
    check: { status: 'never', checkedAt: null, errorCode: null, errorMessage: null },
    lastUpdated: null,
    message: null,
    ...overrides,
  }
}

interface FakeHost {
  status: UpdaterStatus
  calls: Array<{ route: string; method: string; body: unknown }>
  checkResult?: UpdaterStatus
  channelResult?: (channel: string) => UpdaterStatus
  installResult?: (body: Record<string, unknown>) => { status?: UpdaterStatus; error?: { status: number; code: string; message: string } }
  cancelResult?: UpdaterStatus
  ackResult?: UpdaterStatus
  getCount: number
}

function json(value: unknown, responseStatus = 200): Response {
  return new Response(JSON.stringify(value), { status: responseStatus, headers: { 'content-type': 'application/json' } })
}

function fakeHost(initial: UpdaterStatus): FakeHost {
  vi.restoreAllMocks()
  const host: FakeHost = { status: structuredClone(initial), calls: [], getCount: 0 }
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    const route = url.replace('/werden/api/', '')
    const method = (init?.method ?? 'GET').toUpperCase()
    const body = typeof init?.body === 'string' && init.body ? (JSON.parse(init.body) as Record<string, unknown>) : undefined
    host.calls.push({ route, method, body })
    if (route === 'updater' && method === 'GET') {
      host.getCount += 1
      return json(host.status)
    }
    if (route === 'updater/check' && method === 'POST') {
      host.status = host.checkResult ? structuredClone(host.checkResult) : { ...host.status, phase: 'up-to-date', check: { status: 'ok', checkedAt: '2026-12-25T00:00:00.000Z', errorCode: null, errorMessage: null } }
      return json(host.status)
    }
    if (route === 'updater/channel' && method === 'PUT') {
      const channel = String(body?.channel ?? '')
      host.status = host.channelResult ? host.channelResult(channel) : { ...host.status, channel: channel === 'next' ? 'next' : 'stable' }
      return json(host.status)
    }
    if (route === 'updater/install' && method === 'POST') {
      const result = host.installResult ? host.installResult(body ?? {}) : undefined
      if (result?.error) return json({ code: result.error.code, message: result.error.message }, result.error.status)
      host.status = result?.status ?? { ...host.status, phase: 'installing', progress: { step: 'preparing', message: '正在准备更新…' } }
      return json(host.status)
    }
    if (route === 'updater/cancel' && method === 'POST') {
      host.status = host.cancelResult ?? { ...host.status, progress: { step: 'rolling-back', message: '正在取消更新并恢复旧版本…' } }
      return json(host.status)
    }
    if (route === 'updater/acknowledge' && method === 'POST') {
      host.status = host.ackResult ?? { ...host.status, phase: 'idle', lastUpdated: null }
      return json(host.status)
    }
    return json({ code: 'NOT_FOUND', message: 'not found' }, 404)
  })
  return host
}

async function settle(ms = 15) {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms))
  })
}

async function mount(initial: UpdaterStatus, props: { real?: boolean; autoCheckNonce?: number } = {}) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.add(root)
  await act(async () => {
    root.render(createElement(UpdaterSettingsSection, { real: props.real ?? true, autoCheckNonce: props.autoCheckNonce ?? 0 }))
  })
  await settle()
  return host
}

function button(host: ParentNode, slot: string): HTMLButtonElement | null {
  return host.querySelector<HTMLButtonElement>(`[data-slot="${slot}"]`)
}

describe('UpdaterSettingsSection UI state machine', () => {
  it('shows the current version/channel/DSH, checks for updates and displays available version, notes and channel', async () => {
    const hostState = fakeHost(status())
    hostState.checkResult = status({
      phase: 'available',
      candidate: CANDIDATE,
      compatibility: COMPATIBLE,
      check: { status: 'ok', checkedAt: '2026-12-25T00:00:00.000Z', errorCode: null, errorMessage: null },
    })
    const host = await mount(hostState.status)
    expect(host.querySelector('[data-slot="updater-settings"]')?.getAttribute('data-phase')).toBe('idle')
    expect(host.querySelector('[data-slot="updater-current-version"]')?.textContent).toContain('0.1.0')
    expect(host.textContent).toContain('Stable')
    expect(host.textContent).toContain('DeepSeek Harness')
    expect(host.querySelector('[data-slot="updater-install-button"]')).toBeNull()
    expect(host.querySelector('[data-slot="updater-idle"]')?.textContent).toContain('尚未检查更新')

    await act(async () => button(host, 'updater-check-button')!.click())
    await settle()
    expect(hostState.calls.some(call => call.route === 'updater/check' && call.method === 'POST')).toBe(true)
    expect(host.querySelector('[data-slot="updater-settings"]')?.getAttribute('data-phase')).toBe('available')
    expect(host.querySelector('[data-slot="updater-candidate-version"]')?.textContent).toContain('0.2.0')
    expect(host.querySelector('[data-slot="updater-notes"]')?.textContent).toContain('新增应用内更新与界面修复')
    expect(host.textContent).toContain('Stable')
    expect(host.querySelector('[data-slot="updater-install-button"]')?.textContent).toContain('更新到 0.2.0')
    expect(host.querySelector('[data-slot="updater-install-button"]')!.hasAttribute('disabled')).toBe(false)
  })

  it('lets an npm registry install from 0.2.0 check and click update when a newer Stable is available', async () => {
    const hostState = fakeHost(status({
      currentVersion: '0.2.0',
      currentSource: '0.2.0',
      sourceKind: 'registry',
    }))
    hostState.checkResult = status({
      phase: 'available',
      currentVersion: '0.2.0',
      currentSource: '0.2.0',
      sourceKind: 'registry',
      candidate: { ...CANDIDATE, version: '0.3.0', tag: 'v0.3.0', spec: 'github:YangAeronautics/Werden-Science#v0.3.0' },
      compatibility: COMPATIBLE,
      check: { status: 'ok', checkedAt: '2026-12-29T00:00:00.000Z', errorCode: null, errorMessage: null },
    })
    const host = await mount(hostState.status)
    expect(button(host, 'updater-channel-stable')).not.toBeNull()
    await act(async () => button(host, 'updater-check-button')!.click())
    await settle()
    expect(host.querySelector('[data-slot="updater-install-button"]')?.textContent).toContain('更新到 0.3.0')
    expect(host.querySelector('[data-slot="updater-install-button"]')!.hasAttribute('disabled')).toBe(false)
  })

  it('switches channels via PUT, clears/updates the candidate and disables install while blocked by higher DSH', async () => {
    const nextCandidate: UpdaterCandidate = {
      ...CANDIDATE,
      version: '0.2.1-next.20261226',
      tag: 'v0.2.1-next.20261226',
      spec: 'github:YangAeronautics/Werden-Science#v0.2.1-next.20261226',
      channel: 'next',
      prerelease: true,
    }
    const hostState = fakeHost(status({ phase: 'available', candidate: CANDIDATE, compatibility: COMPATIBLE }))
    hostState.channelResult = channel =>
      channel === 'next'
        ? status({ phase: 'available', channel: 'next', candidate: nextCandidate, compatibility: COMPATIBLE })
        : status({ phase: 'channel-unavailable', channel: 'stable', message: '暂无可用稳定版' })
    const host = await mount(hostState.status)
    await act(async () => button(host, 'updater-channel-next')!.click())
    await settle()
    expect(hostState.calls.find(call => call.route === 'updater/channel')).toMatchObject({ method: 'PUT', body: { channel: 'next' } })
    expect(host.querySelector('[data-slot="updater-candidate-version"]')?.textContent).toContain('0.2.1-next.20261226')
    expect(button(host, 'updater-channel-next')?.getAttribute('aria-pressed')).toBe('true')

    await act(async () => button(host, 'updater-channel-stable')!.click())
    await settle()
    expect(host.querySelector('[data-slot="updater-settings"]')?.getAttribute('data-phase')).toBe('channel-unavailable')
    expect(host.querySelector('[data-slot="updater-channel-unavailable"]')?.textContent).toContain('暂无可用稳定版')
    expect(host.querySelector('[data-slot="updater-install-button"]')).toBeNull()

    const blocked = fakeHost(
      status({
        phase: 'available',
        candidate: CANDIDATE,
        compatibility: {
          status: 'needs-dsh',
          currentDsh: '0.3.0-rc.2',
          requiredDshRange: '>=0.3.0-rc.3 <0.4.0-0',
          minimumDsh: '0.3.0-rc.3',
          message: '需要先升级 DeepSeek Harness：当前 DSH 0.3.0-rc.2，目标版本要求 >=0.3.0-rc.3 <0.4.0-0（最低 0.3.0-rc.3）。',
          upgradeMethod: '请通过 DeepSeek Harness 桌面端更新或官方安装包升级到满足要求的版本。',
        },
      }),
    )
    const blockedHost = await mount(blocked.status)
    const alert = blockedHost.querySelector('[data-slot="updater-dsh-required"]')!
    expect(alert.textContent).toContain('需要先升级 DeepSeek Harness')
    expect(alert.textContent).toContain('0.3.0-rc.2')
    expect(alert.textContent).toContain('>=0.3.0-rc.3 <0.4.0-0')
    expect(alert.textContent).toContain('最低 0.3.0-rc.3')
    expect(alert.textContent).toContain('升级方法')
    expect(alert.textContent).toContain('请通过 DeepSeek Harness 桌面端更新')
    const install = button(blockedHost, 'updater-install-button')!
    expect(install.hasAttribute('disabled')).toBe(true)
    await act(async () => install.click())
    await settle()
    expect(blocked.calls.some(call => call.route === 'updater/install')).toBe(false)
  })

  it('shows the strategy B unverified warning for 0.3.0 but keeps install available', async () => {
    const unverifiedDsh: DshCompatibilityInfo = {
      ...DSH_VERIFIED,
      status: 'unverified',
      version: '0.3.0',
      notice: '当前 DSH 版本尚未经过我们验证',
    }
    const hostState = fakeHost(
      status({
        phase: 'available',
        dsh: unverifiedDsh,
        candidate: CANDIDATE,
        compatibility: { ...COMPATIBLE, status: 'compatible-unverified', currentDsh: '0.3.0', message: '当前 DSH 版本尚未经过我们验证（已验证范围：0.3.0-rc.1 ～ 0.3.0-rc.5、0.4.0-alpha.1 ～ 0.4.0-alpha.2、0.4.0-rc.1）。' },
      }),
    )
    const host = await mount(hostState.status)
    expect(host.querySelector('[data-slot="updater-host-unverified"]')?.textContent).toContain('当前 DSH 版本尚未经过我们验证')
    expect(host.querySelector('[data-slot="updater-dsh-unverified"]')?.textContent).toContain('当前 DSH 版本尚未经过我们验证')
    expect(host.querySelector('[data-slot="updater-dsh-required"]')).toBeNull()
    expect(button(host, 'updater-install-button')!.hasAttribute('disabled')).toBe(false)
  })

  it('installs only after the user clicks 更新到 X, shows progress, and displays the restart-required notice', async () => {
    const hostState = fakeHost(status({ phase: 'available', candidate: CANDIDATE, compatibility: COMPATIBLE }))
    const host = await mount(hostState.status)
    await act(async () => button(host, 'updater-install-button')!.click())
    await settle()
    const installCall = hostState.calls.find(call => call.route === 'updater/install')
    expect(installCall).toMatchObject({ method: 'POST', body: { channel: 'stable', expectedVersion: '0.2.0' } })
    expect(installCall?.body).not.toHaveProperty('migration')
    expect(host.querySelector('[data-slot="updater-settings"]')?.getAttribute('data-phase')).toBe('installing')
    expect(host.querySelector('[data-slot="updater-progress"]')?.textContent).toContain('正在准备更新')

    // The next poll returns the restart-required state.
    hostState.status = status({ phase: 'restart-required', message: '已安装 0.2.0，重启 DSH 后生效。' })
    await settle(850)
    expect(host.querySelector('[data-slot="updater-restart-required"]')?.textContent).toContain('重启 DSH 后生效')
    expect(host.querySelector('[data-slot="updater-install-button"]')).toBeNull()
  })

  it('shows failure diagnostics, no raw output, retry and a CLI recovery command when repair failed', async () => {
    const failed = status({
      phase: 'failed',
      candidate: CANDIDATE,
      compatibility: COMPATIBLE,
      error: {
        code: 'UPDATE_INSTALL_FAILED',
        message: '更新安装失败。已恢复旧版本 0.1.0，旧版本可继续运行。',
        profileName: 'web',
        fromVersion: '0.1.0',
        toVersion: '0.2.0',
        recoveryCommand: null,
      },
    })
    const hostState = fakeHost(failed)
    hostState.installResult = () => ({ error: { status: 409, code: 'DSH_UPDATE_REQUIRED', message: '需要先升级 DeepSeek Harness' } })
    const host = await mount(failed)
    const alert = host.querySelector('[data-slot="updater-failed"]')!
    expect(alert.textContent).toContain('更新安装失败')
    expect(alert.textContent).toContain('UPDATE_INSTALL_FAILED')
    expect(alert.textContent).toContain('web')
    expect(alert.textContent).toContain('0.1.0')
    expect(alert.textContent).toContain('0.2.0')
    expect(alert.textContent).not.toContain('C:\\')
    expect(alert.textContent).not.toContain('secret')
    const retry = button(host, 'updater-retry-button')!
    expect(retry.textContent).toContain('重试更新到 0.2.0')
    await act(async () => retry.click())
    await settle()
    expect(hostState.calls.some(call => call.route === 'updater/install')).toBe(true)
    // A 409 rejection refreshes the status and shows a safe error message, never crashes.
    expect(host.querySelector('[data-slot="updater-request-error"]')?.textContent).toContain('需要先升级 DeepSeek Harness')

    const repairFailed = status({
      phase: 'failed',
      candidate: CANDIDATE,
      compatibility: COMPATIBLE,
      error: {
        code: 'UPDATE_REPAIR_FAILED',
        message: '更新失败，且旧版本自动修复未完成。请在 DSH Plugins 页面或使用 DSH CLI 重新安装旧版本。',
        profileName: 'web',
        fromVersion: '0.1.0',
        toVersion: '0.2.0',
        recoveryCommand: 'dsh plugin --profile web add github:YangAeronautics/Werden-Science#v0.1.0',
      },
    })
    const repairHostState = fakeHost(repairFailed)
    const repairHost = await mount(repairFailed)
    expect(repairHost.querySelector('[data-slot="updater-recovery-command"]')?.textContent).toContain('dsh plugin --profile web add')
    expect(button(repairHost, 'updater-retry-button')).toBeNull()
    expect(button(repairHost, 'updater-retry-check-button')).not.toBeNull()
    void repairHostState
  })

  it('supports cancelling an in-progress install and acknowledges the one-time updated notice', async () => {
    const installing = status({
      phase: 'installing',
      candidate: CANDIDATE,
      compatibility: COMPATIBLE,
      progress: { step: 'installing', message: '正在安装 @werden-science/dsh-science@0.2.0…' },
    })
    const hostState = fakeHost(installing)
    hostState.cancelResult = status({
      phase: 'failed',
      candidate: CANDIDATE,
      compatibility: COMPATIBLE,
      error: { code: 'UPDATE_CANCELLED', message: '更新已取消。已恢复旧版本 0.1.0，旧版本可继续运行。', profileName: 'web', fromVersion: '0.1.0', toVersion: '0.2.0', recoveryCommand: null },
    })
    const host = await mount(installing)
    expect(host.querySelector('[data-slot="updater-progress"]')?.textContent).toContain('正在安装')
    const cancel = button(host, 'updater-cancel-button')!
    await act(async () => cancel.click())
    await settle()
    expect(hostState.calls.some(call => call.route === 'updater/cancel' && call.method === 'POST')).toBe(true)

    const updated = status({
      phase: 'updated',
      currentVersion: '0.2.0',
      currentSource: 'github:YangAeronautics/Werden-Science#v0.2.0',
      candidate: null,
      compatibility: null,
      lastUpdated: { fromVersion: '0.1.0', toVersion: '0.2.0', at: '2026-12-25T00:00:00.000Z' },
      message: '已更新到 0.2.0。',
    })
    const updatedHostState = fakeHost(updated)
    const updatedHost = await mount(updated)
    expect(updatedHost.querySelector('[data-slot="updater-updated"]')?.textContent).toContain('已更新到 0.2.0')
    expect(updatedHost.querySelector('[data-slot="updater-updated"]')?.textContent).toContain('0.1.0')
    await act(async () => button(updatedHost, 'updater-ack-button')!.click())
    await settle()
    expect(updatedHostState.calls.some(call => call.route === 'updater/acknowledge' && call.method === 'POST')).toBe(true)
    expect(updatedHost.querySelector('[data-slot="updater-settings"]')?.getAttribute('data-phase')).toBe('idle')
  })
})

describe('UpdaterSettingsSection legacy migration and error handling', () => {
  const legacy = status({
    phase: 'legacy-fixed-source',
    sourceKind: 'legacy-commit',
    currentSource: 'github:YangAeronautics/Werden-Science#def56ed3a5586e0cc363acd0f506e41ed30524ae',
    legacy: {
      sourceSpec: 'github:YangAeronautics/Werden-Science#def56ed3a5586e0cc363acd0f506e41ed30524ae',
      command: 'dsh plugin --profile web add github:YangAeronautics/Werden-Science#v0.2.0',
      message: '当前为固定提交安装，无法自动发现后续版本。可将插件迁移到版本标签源 v0.2.0（一次性重装，保留科研数据），之后即可使用界面更新。',
      migrationAvailable: true,
    },
    candidate: CANDIDATE,
    compatibility: COMPATIBLE,
  })

  it('shows migration guidance and command but never a normal update button; migration requires explicit confirmation', async () => {
    const hostState = fakeHost(legacy)
    hostState.installResult = () => ({
      status: status({
        phase: 'installing',
        sourceKind: 'legacy-commit',
        candidate: CANDIDATE,
        progress: { step: 'preparing', message: '正在准备更新…' },
      }),
    })
    const host = await mount(legacy)
    expect(host.querySelector('[data-slot="updater-legacy"]')?.textContent).toContain('当前为固定提交安装')
    expect(host.querySelector('[data-slot="updater-legacy-command"]')?.textContent).toContain('dsh plugin --profile web add')
    expect(host.querySelector('[data-slot="updater-install-button"]')).toBeNull()
    const migrate = button(host, 'updater-migrate-button')!
    expect(migrate.textContent).toContain('迁移到版本标签源 0.2.0')

    await act(async () => migrate.click())
    expect(host.querySelector('[data-slot="updater-migration-confirm"]')).not.toBeNull()
    expect(hostState.calls.some(call => call.route === 'updater/install')).toBe(false)
    await act(async () => button(host, 'updater-migration-cancel-button')!.click())
    expect(host.querySelector('[data-slot="updater-migration-confirm"]')).toBeNull()
    expect(hostState.calls.some(call => call.route === 'updater/install')).toBe(false)

    await act(async () => button(host, 'updater-migrate-button')!.click())
    await act(async () => button(host, 'updater-migration-confirm-button')!.click())
    await settle()
    expect(hostState.calls.find(call => call.route === 'updater/install')).toMatchObject({
      method: 'POST',
      body: { channel: 'stable', expectedVersion: '0.2.0', migration: true },
    })
    expect(host.querySelector('[data-slot="updater-settings"]')?.getAttribute('data-phase')).toBe('installing')
  })

  it('legacy source without a migration candidate shows the prompt and CLI command only', async () => {
    const noCandidate = status({
      phase: 'legacy-fixed-source',
      sourceKind: 'legacy-commit',
      currentSource: 'github:YangAeronautics/Werden-Science#def56ed3a5586e0cc363acd0f506e41ed30524ae',
      legacy: {
        sourceSpec: 'github:YangAeronautics/Werden-Science#def56ed3a5586e0cc363acd0f506e41ed30524ae',
        command: 'dsh plugin --profile web add github:YangAeronautics/Werden-Science#vX.Y.Z',
        message: '当前为固定提交安装，无法自动发现后续版本。当前通道暂无可用版本化标签；待有合法发布标签后，可在 DSH Plugins 页面或使用 DSH CLI 重装一次以进入更新轨道。',
        migrationAvailable: false,
      },
      candidate: null,
      compatibility: null,
    })
    const hostState = fakeHost(noCandidate)
    const host = await mount(noCandidate)
    expect(host.querySelector('[data-slot="updater-legacy"]')?.textContent).toContain('暂无可用版本化标签')
    expect(host.querySelector('[data-slot="updater-legacy-command"]')?.textContent).toContain('dsh plugin --profile web add')
    expect(host.querySelector('[data-slot="updater-migrate-button"]')).toBeNull()
    expect(host.querySelector('[data-slot="updater-install-button"]')).toBeNull()
    await act(async () => button(host, 'updater-check-button')!.click())
    await settle()
    expect(hostState.calls.some(call => call.route === 'updater/check')).toBe(true)
  })

  it('reports check failures honestly, supports retry, and handles initial load failure', async () => {
    const failedCheck = status({
      phase: 'idle',
      check: {
        status: 'failed',
        checkedAt: '2026-12-25T00:00:00.000Z',
        errorCode: 'GITHUB_RATE_LIMITED',
        errorMessage: 'GitHub 接口请求受限，请稍后重试。',
      },
    })
    const hostState = fakeHost(failedCheck)
    hostState.checkResult = status({ phase: 'up-to-date', message: '已是最新版本', check: { status: 'ok', checkedAt: '2026-12-25T00:00:00.000Z', errorCode: null, errorMessage: null } })
    const host = await mount(failedCheck)
    expect(host.querySelector('[data-slot="updater-check-failed"]')?.textContent).toContain('检查更新失败')
    expect(host.querySelector('[data-slot="updater-check-failed"]')?.textContent).toContain('GitHub 接口请求受限')
    expect(host.textContent).not.toContain('已是最新版本')
    await act(async () => button(host, 'updater-check-button')!.click())
    await settle()
    expect(host.querySelector('[data-slot="updater-up-to-date"]')?.textContent).toContain('已是最新版本')

    // Initial GET failure shows a safe retry panel; retrying recovers.
    const recoverable = status({ phase: 'idle' })
    let failFirst = true
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      if (failFirst) {
        failFirst = false
        return json({ code: 'UNAVAILABLE', message: 'temporary' }, 503)
      }
      return json(recoverable)
    })
    const retryHost = await mount(recoverable)
    expect(retryHost.querySelector('[data-slot="updater-request-error"]')?.textContent).toContain('无法读取更新状态')
    await act(async () => retryHost.querySelector<HTMLButtonElement>('[data-slot="updater-request-error"] button')!.click())
    await settle()
    expect(retryHost.querySelector('[data-slot="updater-settings"]')?.getAttribute('data-phase')).toBe('idle')

    const disabledHost = await mount(status(), { real: false })
    expect(disabledHost.querySelector('[data-slot="updater-settings"]')?.getAttribute('data-phase')).toBe('disabled')
    expect(disabledHost.textContent).toContain('仅在连接到真实科研宿主时可用')
  })

  it('checks the Stable channel when the bell asks for an update check', async () => {
    const hostState = fakeHost(status({ channel: 'next' }))
    hostState.channelResult = channel => status({
      channel: channel === 'next' ? 'next' : 'stable',
      phase: 'available',
      candidate: CANDIDATE,
      compatibility: COMPATIBLE,
      check: { status: 'ok', checkedAt: '2026-12-25T00:00:00.000Z', errorCode: null, errorMessage: null },
    })
    const host = await mount(hostState.status, { autoCheckNonce: 1 })
    expect(hostState.calls.find(call => call.route === 'updater/channel')).toMatchObject({
      method: 'PUT',
      body: { channel: 'stable' },
    })
    expect(host.querySelector('[data-slot="updater-settings"]')?.getAttribute('data-phase')).toBe('available')
    expect(host.querySelector('[data-slot="updater-install-button"]')?.textContent).toContain('更新到 0.2.0')
  })

  it('stops polling on unmount and does not leave an interval behind', async () => {
    const installing = status({
      phase: 'installing',
      candidate: CANDIDATE,
      progress: { step: 'installing', message: '正在安装…' },
    })
    const hostState = fakeHost(installing)
    const host = await mount(installing)
    const initialGets = hostState.getCount
    await settle(850)
    expect(hostState.getCount).toBeGreaterThan(initialGets)

    act(() => {
      roots.forEach(root => root.unmount())
    })
    roots.clear()
    const afterUnmount = hostState.getCount
    await settle(850)
    expect(hostState.getCount).toBe(afterUnmount)
    void host
  })
})
