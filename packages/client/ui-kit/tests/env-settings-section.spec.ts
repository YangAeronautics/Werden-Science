// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EnvRuntimeSettingsSection, type EnvRuntimePrefs } from '../src/client/env-settings-section.tsx'
import {
  DSH_BUILD_BASELINE,
  DSH_DECLARED_RANGE,
  DSH_OUTSIDE_RANGE_NOTICE,
  DSH_UNVERIFIED_NOTICE,
  DSH_VERIFIED_LABEL,
  DSH_VERIFIED_RANGE,
  DSH_VERIFIED_VERSIONS,
  type DshCompatibilityInfo,
} from '@werden-science/dsh-contracts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const roots = new Set<ReturnType<typeof createRoot>>()
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })

afterEach(() => {
  act(() => roots.forEach(root => root.unmount()))
  roots.clear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

const LABELS = {
  leanCommand: 'Lean 4 / Lake 可执行文件',
  lakeProjectDir: 'Lake 工程目录',
  tavottoCommand: 'Tavotto CLI 路径',
  claudeExecutable: 'Claude Code 可执行文件',
  codexExecutable: 'Codex CLI 可执行文件',
  digupCommand: 'DigUp 本地检索命令',
} as const

const FAKE_HOST: EnvRuntimePrefs = {
  leanCommand: '',
  lakeProjectDir: '',
  tavottoCommand: 'C:\\fake\\tavotto.exe',
  claudeExecutable: 'C:\\fake\\claude.exe',
  codexExecutable: 'C:\\fake\\codex.exe',
  digupCommand: 'C:\\fake\\digup.exe',
}

type Put = { body: Partial<EnvRuntimePrefs>; resolve: (doc: EnvRuntimePrefs) => void; fail: (message: string) => void }

/**
 * Host stand-in that behaves like `PUT /werden/api/preferences`: the patch is merged into the
 * stored document and the *whole* document comes back. `defer` keeps responses in flight so a
 * test can control the order they land in.
 */
function fakeHost(options: { defer?: boolean } = {}) {
  const stored: EnvRuntimePrefs = { ...FAKE_HOST }
  const puts: Put[] = []
  const requests: Array<{ method: string; body: Partial<EnvRuntimePrefs> | null }> = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Partial<EnvRuntimePrefs>) : null
    requests.push({ method, body })
    if (method === 'GET') return new Response(JSON.stringify({ ...stored }), { status: 200 })
    Object.assign(stored, body)
    const snapshot = { ...stored }
    if (!options.defer) return new Response(JSON.stringify(snapshot), { status: 200 })
    return new Promise<Response>((resolve, reject) => {
      puts.push({
        body: body ?? {},
        resolve: () => resolve(new Response(JSON.stringify(snapshot), { status: 200 })),
        fail: message => reject(new Error(message)),
      })
    })
  })
  return { document: stored, puts, requests }
}

function setValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function field(host: HTMLElement, keyOrLabel: keyof typeof LABELS | string) {
  const label = keyOrLabel in LABELS ? LABELS[keyOrLabel as keyof typeof LABELS] : keyOrLabel
  const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)
  if (!input) throw new Error(`Missing field: ${label}`)
  return input
}

async function settle(ms = 20) {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms))
  })
}

async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    setValue(input, value)
  })
}

async function pressEnter(input: HTMLInputElement) {
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await settle()
}

async function mount(real = true) {
  const onSaved = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.add(root)
  await act(async () => root.render(createElement(EnvRuntimeSettingsSection, { real, diagnostics: null, onSaved })))
  await settle()
  return { host, root, onSaved, unmount: () => { act(() => root.unmount()); roots.delete(root) } }
}

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function submit(input: HTMLInputElement) {
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
}

function probeButton(host: HTMLElement) {
  const button = [...host.querySelectorAll('button')].find(button => button.textContent?.includes('实测 DigUp 并保存'))
  if (!button) throw new Error('Missing DigUp probe button')
  return button
}

const leanLabel = 'Lean 4 / Lake 可执行文件'
const digupLabel = 'DigUp 本地检索命令'

it('reads runtime paths, rolls back a rejected write, and retries the same value using host acknowledgement', async () => {
  const writes: unknown[] = []
  let persisted = '/initial/lake'
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    expect(String(input)).toBe('/werden/api/preferences')
    if (init?.method === 'PUT') {
      writes.push(JSON.parse(String(init.body)))
      if (writes.length === 1) return json({ code: 'SAVE_REJECTED', message: '不能保存路径' }, 503)
      persisted = '/resolved/lake'
    }
    return json({ leanCommand: persisted, digupCommand: '/initial/digup' })
  })
  const { host, onSaved, unmount } = await mount()
  expect(field(host, leanLabel).value).toBe('/initial/lake')
  await type(field(host, leanLabel), '/requested/lake')
  await submit(field(host, leanLabel))
  expect(field(host, leanLabel).value).toBe('/initial/lake')
  expect(host.querySelector('[role="status"]')?.textContent).toContain('保存失败：不能保存路径（SAVE_REJECTED）')
  expect(onSaved).not.toHaveBeenCalled()

  await type(field(host, leanLabel), '/requested/lake')
  await submit(field(host, leanLabel))
  expect(writes).toEqual([{ leanCommand: '/requested/lake' }, { leanCommand: '/requested/lake' }])
  expect(field(host, leanLabel).value).toBe('/resolved/lake')
  expect(host.querySelector('[role="status"]')?.textContent).toBe('路径已保存，但未验证工具能否运行。')
  expect(onSaved).toHaveBeenCalledTimes(1)
  unmount()
  expect(field((await mount()).host, leanLabel).value).toBe('/resolved/lake')
})

it('withholds DigUp success if the worker cannot start or the saved path cannot be read back', async () => {
  const requests: Array<[string, string, string | undefined]> = []
  let persisted = '/initial/digup'
  const candidate = '/new/digup'
  let attempts = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const route = String(input)
    requests.push([route, init?.method ?? 'GET', typeof init?.body === 'string' ? init.body : undefined])
    if (route === '/werden/api/preferences') return json({ digupCommand: persisted })
    attempts++
    if (attempts === 1) return json({ verified: false, degraded: true, tier: 'R0', reason: 'worker 握手失败' })
    if (attempts === 4) persisted = candidate
    return json({ verified: true, degraded: false, tier: 'R1', command: candidate, executable: '/resolved/digup',
      ...(attempts > 2 ? { embeddingDimensions: 768 } : {}) })
  })
  const { host, onSaved, unmount } = await mount()
  await type(field(host, digupLabel), ` ${candidate} `)
  await act(async () => probeButton(host).click())
  expect(host.querySelector('[role="status"]')?.textContent).toBe('验证失败，路径未保存：worker 握手失败')
  expect(onSaved).not.toHaveBeenCalled()
  expect(requests).toEqual([
    ['/werden/api/preferences', 'GET', undefined],
    ['/werden/api/models/digup/probe', 'POST', JSON.stringify({ command: candidate })],
  ])
  await act(async () => probeButton(host).click())
  expect(host.querySelector('[role="status"]')?.textContent).toBe('无法确认 DigUp 已生成有效的测试向量或已保存路径。')
  expect(onSaved).not.toHaveBeenCalled()

  await act(async () => probeButton(host).click())
  expect(host.querySelector('[role="status"]')?.textContent).toBe('DigUp 已生成 768 维文本向量。尚未确认路径已保存。')
  expect(onSaved).not.toHaveBeenCalled()

  await act(async () => probeButton(host).click())
  expect(host.querySelector('[role="status"]')?.textContent).toBe('DigUp 已生成 768 维文本向量（R1），并读回了保存的路径。')
  expect(field(host, digupLabel).value).toBe(candidate)
  expect(onSaved).toHaveBeenCalledTimes(1)
  expect(requests.slice(2).map(([, method]) => method)).toEqual(['POST', 'POST', 'GET', 'POST', 'GET'])
  unmount()
  expect(field((await mount()).host, digupLabel).value).toBe(candidate)
})

it('requires two complete verified local packages before reporting import and never runs a program implicitly', async () => {
  let calls = 0
  const packages = ['text', 'media'].map(id => ({ id, state: 'ready', total: 12, bytes: 12 }))
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (String(input).endsWith('/preferences')) return json({})
    expect(String(input)).toBe('/werden/api/models/digup/import-local')
    expect(JSON.parse(String(init?.body))).toEqual({ directory: '/models' })
    calls++
    if (calls === 1) return json({ degraded: true, verified: false, reason: 'DIGUP_LOCAL_INTEGRITY' })
    if (calls === 2) return json({ degraded: false, verified: true, reason: null, packages: [packages[0], packages[0]] })
    return json({ degraded: false, verified: true, reason: null, packages })
  })
  const { host, onSaved } = await mount()
  const button = () => [...host.querySelectorAll('button')].find(btn => btn.textContent?.includes('校验并导入本地权重'))!
  expect(button().disabled).toBe(true)
  await type(field(host, 'DigUp 本地权重目录'), ' /models ')
  await act(async () => button().click())
  expect(host.textContent).toContain('SHA-256 校验未通过')
  await act(async () => button().click())
  expect(host.textContent).toContain('未确认本地权重已导入')
  expect(onSaved).not.toHaveBeenCalled()
  await act(async () => button().click())
  expect(host.textContent).toContain('请继续实测 DigUp')
  expect(host.textContent).not.toContain('已生成 768 维')
  expect(onSaved).toHaveBeenCalledOnce()
  expect(calls).toBe(3)
})

it('rejects other dimensions and cancels only the owning surface on teardown', async () => {
  const pending = Promise.withResolvers<Response>()
  let probes = 0
  let signal: AbortSignal | null | undefined
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (String(input).endsWith('/preferences')) return json({ digupCommand: '/digup' })
    signal = init?.signal
    return ++probes === 1 ? json({ verified: true, degraded: false, tier: 'R2', embeddingDimensions: 1, command: '/digup' }) : pending.promise
  })
  const { host, onSaved, unmount } = await mount()
  await act(async () => probeButton(host).click())
  expect(host.textContent).toContain('无法确认')
  await act(async () => probeButton(host).click())
  expect(signal?.aborted).toBe(false)
  unmount()
  expect(signal?.aborted).toBe(true)
  await act(async () => pending.resolve(json({ verified: true, degraded: false, tier: 'R2', embeddingDimensions: 768, command: '/digup' })))
  expect(onSaved).not.toHaveBeenCalled()
})

it('aborts pending environment work on unmount without reporting a successful save', async () => {
  let resolveWrite: ((response: Response) => void) | undefined
  let signal: AbortSignal | null | undefined
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
    if (init?.method !== 'PUT') return json({ leanCommand: '/initial/lake' })
    signal = init.signal
    return new Promise<Response>(resolve => { resolveWrite = resolve })
  })
  const { host, onSaved, unmount } = await mount()
  await type(field(host, leanLabel), '/new/lake')
  await submit(field(host, leanLabel))
  expect(resolveWrite).toBeTypeOf('function')
  unmount()
  expect(signal?.aborted).toBe(true)
  await act(async () => resolveWrite?.(json({ leanCommand: '/new/lake' })))
  expect(onSaved).not.toHaveBeenCalled()
})

it('leaves environment controls read-only without host persistence', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch')
  const { host } = await mount(false)
  expect(field(host, leanLabel).disabled).toBe(true)
  expect(field(host, digupLabel).disabled).toBe(true)
  expect(probeButton(host).disabled).toBe(true)
  expect(fetch).not.toHaveBeenCalled()
})

it('persists an empty string for every cleared field, even when the whole page is cleared at once', async () => {
  const host = fakeHost()
  const view = await mount()

  for (const key of Object.keys(LABELS) as Array<keyof typeof LABELS>) {
    const input = field(view.host, key)
    await typeInto(input, '')
    await pressEnter(input)
  }

  // Six clears, but only the four fields that actually held a path owe the host a write;
  // every one of those writes must carry `''` and not be dropped as "unchanged".
  expect(host.requests.filter(request => request.method === 'PUT').map(request => request.body)).toEqual([
    { tavottoCommand: '' },
    { claudeExecutable: '' },
    { codexExecutable: '' },
    { digupCommand: '' },
  ])
  expect(host.document).toEqual({
    leanCommand: '',
    lakeProjectDir: '',
    tavottoCommand: '',
    claudeExecutable: '',
    codexExecutable: '',
    digupCommand: '',
  })
  for (const key of Object.keys(LABELS) as Array<keyof typeof LABELS>) {
    expect(field(view.host, key).value).toBe('')
  }

  await act(async () => view.root.unmount())
})

it('does not lock the other fields while one field is being saved', async () => {
  // A real browser neither focuses nor blurs a disabled input, so a section-wide `disabled`
  // flag silently ate the next field's Enter: the draft looked empty on screen but no PUT
  // ever left. Only the field whose own PUT is open may be locked.
  const host = fakeHost({ defer: true })
  const view = await mount()

  const tavotto = field(view.host, 'tavottoCommand')
  await typeInto(tavotto, '')
  await pressEnter(tavotto)
  expect(host.puts).toHaveLength(1)

  const claude = field(view.host, 'claudeExecutable')
  expect(claude.disabled).toBe(false)
  await typeInto(claude, '')
  await pressEnter(claude)

  expect(host.puts.map(put => put.body)).toEqual([{ tavottoCommand: '' }, { claudeExecutable: '' }])
  expect(field(view.host, 'codexExecutable').disabled).toBe(false)

  await act(async () => {
    for (const put of host.puts) put.resolve(host.document)
  })
  await settle()

  expect(field(view.host, 'tavottoCommand').value).toBe('')
  expect(field(view.host, 'claudeExecutable').value).toBe('')

  await act(async () => view.root.unmount())
})

it('keeps a cleared field cleared when an older PUT response lands last', async () => {
  // Two independent round trips can land out of order. A PUT answers with the whole document,
  // so adopting it wholesale rewound every other field to that request's snapshot — the field
  // then displayed its old path again and compared equal to it, which blocked Enter from
  // re-sending the clear.
  const host = fakeHost({ defer: true })
  const view = await mount()

  const tavotto = field(view.host, 'tavottoCommand')
  await typeInto(tavotto, '')
  await pressEnter(tavotto)
  const stale = host.puts[0]!
  // Snapshot taken when the first request was handled: Claude still has its old path.
  const staleSnapshot: EnvRuntimePrefs = { ...host.document, claudeExecutable: 'C:\\fake\\claude.exe' }

  const claude = field(view.host, 'claudeExecutable')
  await typeInto(claude, '')
  await pressEnter(claude)

  await act(async () => {
    host.puts[1]!.resolve(host.document)
  })
  await settle()
  await act(async () => {
    stale.resolve(staleSnapshot)
  })
  await settle()

  expect(field(view.host, 'claudeExecutable').value).toBe('')
  expect(field(view.host, 'tavottoCommand').value).toBe('')

  await act(async () => view.root.unmount())
})

it('rolls a failed save back, reports the host error, and accepts a retry', async () => {
  const host = fakeHost({ defer: true })
  const view = await mount()

  const input = field(view.host, 'digupCommand')
  await typeInto(input, '')
  await pressEnter(input)
  await act(async () => {
    host.puts[0]!.fail('PREFERENCES_UNWRITABLE')
  })
  await settle()

  const status = view.host.querySelector('[role="status"]')
  expect(status?.textContent).toContain('保存失败')
  expect(status?.textContent).toContain('PREFERENCES_UNWRITABLE')
  // No fake success: the field goes back to what the host still holds.
  expect(field(view.host, 'digupCommand').value).toBe('C:\\fake\\digup.exe')

  // Clearing again must still reach the host — a rolled-back field never blocks the retry.
  await typeInto(field(view.host, 'digupCommand'), '')
  await pressEnter(field(view.host, 'digupCommand'))
  const puts = host.requests.filter(request => request.method === 'PUT')
  expect(puts).toHaveLength(2)
  expect(puts[1]!.body).toEqual({ digupCommand: '' })

  await act(async () => {
    host.puts[1]!.resolve(host.document)
  })
  await settle()
  expect(field(view.host, 'digupCommand').value).toBe('')
  await act(async () => view.root.unmount())
})

it('survives unmounting with a save still in flight', async () => {
  const host = fakeHost({ defer: true })
  const view = await mount()

  const input = field(view.host, 'codexExecutable')
  await typeInto(input, '')
  await pressEnter(input)
  expect(host.puts).toHaveLength(1)

  await act(async () => view.root.unmount())
  expect(document.querySelector('[data-slot="research-env-runtime-settings"]')).toBeNull()

  // The late answer must not touch React state or resurrect the section.
  await act(async () => {
    host.puts[0]!.resolve(host.document)
  })
  await settle()
  expect(document.querySelector('[data-slot="research-env-runtime-settings"]')).toBeNull()
  expect(document.querySelector('[role="status"]')).toBeNull()
})

describe('DSH host compatibility notice (strategy B)', () => {
  function dshInfo(status: DshCompatibilityInfo['status'], version: string | null): DshCompatibilityInfo {
    return {
      status,
      version,
      declaredRange: DSH_DECLARED_RANGE,
      verifiedRange: DSH_VERIFIED_RANGE,
      verifiedLabel: DSH_VERIFIED_LABEL,
      verifiedVersions: DSH_VERIFIED_VERSIONS,
      buildBaseline: DSH_BUILD_BASELINE,
      notice:
        status === 'unverified'
          ? DSH_UNVERIFIED_NOTICE
          : status === 'outside'
            ? DSH_OUTSIDE_RANGE_NOTICE
            : null,
    }
  }

  async function mountWithDsh(dsh: DshCompatibilityInfo): Promise<HTMLElement> {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    roots.add(root)
    const diagnostics = {
      storageRoot: '$DATA_ROOT',
      schemaVersion: 1,
      layoutVersion: 1,
      components: ['workspace', 'bridge'],
      checks: [],
      index: { figures: 0, texts: 0 },
      degraded: dsh.status !== 'verified',
      reason: null,
      generatedAt: 1,
      dsh,
    }
    await act(async () => {
      root.render(createElement(EnvRuntimeSettingsSection, { real: false, diagnostics, onSaved: vi.fn() }))
    })
    await settle()
    return host
  }

  it('shows no warning for a verified version while still displaying version and verified range', async () => {
    const host = await mountWithDsh(dshInfo('verified', '0.3.0-rc.4'))
    expect(host.querySelector('[data-slot="dsh-compatibility"]')?.getAttribute('data-status')).toBe('verified')
    expect(host.querySelector('[data-slot="dsh-compatibility-notice"]')).toBeNull()
    expect(host.querySelector('[data-slot="dsh-compatibility-status"]')?.textContent).toBe('已验证')
    const text = host.querySelector('[data-slot="dsh-compatibility"]')?.textContent ?? ''
    expect(text).toContain('当前 DSH 版本：0.3.0-rc.4')
    expect(text).toContain(`已验证范围：${DSH_VERIFIED_LABEL}`)
    expect(text).toContain(DSH_DECLARED_RANGE)
  })

  it('shows the non-blocking unverified notice for rc.5 with current version and verified range', async () => {
    const host = await mountWithDsh(dshInfo('unverified', '0.3.0-rc.5'))
    expect(host.querySelector('[data-slot="dsh-compatibility"]')?.getAttribute('data-status')).toBe('unverified')
    const notice = host.querySelector('[data-slot="dsh-compatibility-notice"]')!
    expect(notice).not.toBeNull()
    expect(notice.getAttribute('role')).toBe('status')
    expect(notice.getAttribute('role')).not.toBe('alert')
    expect(notice.textContent).toContain('当前 DSH 版本尚未经过我们验证')
    expect(notice.textContent).toContain('当前 DSH 版本：0.3.0-rc.5')
    expect(notice.textContent).toContain(`已验证范围：${DSH_VERIFIED_LABEL}`)
    expect(host.querySelector('[data-slot="dsh-compatibility-status"]')?.textContent).toBe('未验证（可继续使用）')
    // The settings fields stay available; the notice never blocks the workbench.
    expect(host.querySelector('[data-slot="research-env-runtime-settings"]')).not.toBeNull()
  })

  it('clearly flags a version outside the declared range and reports unknown versions without guessing', async () => {
    const outside = await mountWithDsh(dshInfo('outside', '0.4.0'))
    expect(outside.querySelector('[data-slot="dsh-compatibility"]')?.getAttribute('data-status')).toBe('outside')
    expect(outside.querySelector('[data-slot="dsh-compatibility-notice"]')?.textContent).toContain('当前 DSH 版本不在本版本声明的兼容范围内')
    expect(outside.querySelector('[data-slot="dsh-compatibility-notice"]')?.textContent).toContain('当前 DSH 版本：0.4.0')
    expect(outside.querySelector('[data-slot="dsh-compatibility-status"]')?.textContent).toBe('超出声明范围')

    const unknown = await mountWithDsh(dshInfo('unknown', null))
    expect(unknown.querySelector('[data-slot="dsh-compatibility"]')?.getAttribute('data-status')).toBe('unknown')
    expect(unknown.querySelector('[data-slot="dsh-compatibility-notice"]')).toBeNull()
    expect(unknown.querySelector('[data-slot="dsh-compatibility-status"]')?.textContent).toBe('版本未知')
    expect(unknown.querySelector('[data-slot="dsh-compatibility"]')?.textContent).toContain('当前 DSH 版本：未知（无法读取宿主版本）')
    expect(unknown.querySelector('[data-slot="dsh-compatibility"]')?.textContent).toContain(`已验证范围：${DSH_VERIFIED_LABEL}`)
  })
})
