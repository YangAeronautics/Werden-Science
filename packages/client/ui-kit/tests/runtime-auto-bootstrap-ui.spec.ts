// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { MINERU_OFFICIAL_API_KEY_URL, type BridgeRuntimeBootstrapStatus } from '@werden-science/dsh-contracts'
import { EnvRuntimeSettingsSection } from '../src/client/env-settings-section.tsx'
import { EngineSettingsAutoEnhancer } from '../src/client/mineru-key-helper.tsx'
import { EngineSettings } from '../src/client/registry/blocks/agent-ui/research-workbench/model-settings.tsx'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const roots = new Set<ReturnType<typeof createRoot>>()

afterEach(() => {
  act(() => roots.forEach(root => root.unmount()))
  roots.clear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

async function settle(ms = 25) {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms))
  })
}

const SAMPLE_STATUS: BridgeRuntimeBootstrapStatus = {
  running: true,
  autoDownload: true,
  lastRunAt: null,
  items: [
    { id: 'python', label: 'Python 3.11+ · PDF 裁图与系统浏览器驱动', state: 'ready', summary: '已自动就绪（Python 3.12 · 复用系统浏览器）' },
    { id: 'digup', label: 'DigUp 本地语义与图文检索', state: 'downloading', summary: '正在后台通过镜像自动下载图文语义检索权重…' },
    { id: 'tavotto', label: 'Tavotto 矢量图表精修', state: 'ready', summary: '已自动就绪（v0.21.3）' },
    { id: 'claude', label: 'Claude Code 智能体 CLI', state: 'ready', summary: '已自动扫描就绪' },
    { id: 'codex', label: 'Codex 智能体 CLI', state: 'downloading', summary: '正在后台自动下载安装 Codex CLI…' },
    { id: 'lean', label: 'Lean 4 / Lake 形式化验证', state: 'degraded', summary: '未安装（开机仅扫描不自动下载，可按需安装）' },
    { id: 'institution', label: '学校与机构文献授权', state: 'ready', summary: '已根据研究者档案自动匹配：清华大学' },
  ],
}

it('injects MinerU official API key application link and DigUp auto-download banner into EngineSettings and cleans up on unmount', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.add(root)

  await act(async () => {
    root.render(
      createElement(
        'div',
        null,
        createElement(EngineSettings, {
          data: {
            credentials: {
              mineruApiKey: { configured: false },
              visionApiKey: { configured: false },
            },
          },
        }),
        createElement(EngineSettingsAutoEnhancer, {
          rootContainer: host,
          bootstrapStatus: SAMPLE_STATUS,
        }),
      ),
    )
  })
  await settle()

  const applyLink = host.querySelector<HTMLAnchorElement>('a[data-slot="mineru-apply-key-link"]')!
  expect(applyLink).not.toBeNull()
  expect(applyLink.href).toBe(MINERU_OFFICIAL_API_KEY_URL)
  expect(applyLink.target).toBe('_blank')
  expect(applyLink.rel).toContain('noopener')
  expect(applyLink.textContent).toContain('去官网申请 Key')

  const digupBanner = host.querySelector('[data-slot="digup-auto-bootstrap-portal"]')!
  expect(digupBanner).not.toBeNull()
  expect(digupBanner.textContent).toContain('开机自动扫描与后台下载已托管')
  expect(digupBanner.textContent).toContain('正在后台通过镜像自动下载图文语义检索权重')

  act(() => root.unmount())
  roots.delete(root)
  expect(host.querySelector('[data-slot="mineru-apply-key-portal"]')).toBeNull()
})

it('renders auto-bootstrap dashboard with collapsed manual overrides and triggers rescan', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }))
  const trigger = vi.fn(async () => {})
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.add(root)

  await act(async () => {
    root.render(
      createElement(EnvRuntimeSettingsSection, {
        real: true,
        runtimeBootstrap: { status: { ...SAMPLE_STATUS, running: false }, busy: false, trigger },
      }),
    )
  })
  await settle()

  const details = host.querySelector<HTMLDetailsElement>('details[data-slot="runtime-manual-overrides"]')!
  expect(details).not.toBeNull()
  expect(details.open).toBe(false)

  const shortcut = host.querySelector<HTMLAnchorElement>('a[data-slot="mineru-apply-key-shortcut"]')!
  expect(shortcut.href).toBe(MINERU_OFFICIAL_API_KEY_URL)

  const rescanBtn = Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes('重新扫描并补齐'))!
  expect(rescanBtn).toBeDefined()
  await act(async () => rescanBtn.click())
  expect(trigger).toHaveBeenCalledWith(true)

  const leanBtn = host.querySelector<HTMLButtonElement>('button[data-slot="lean-install-on-demand"]')!
  expect(leanBtn).not.toBeNull()
  await act(async () => leanBtn.click())
  expect(trigger).toHaveBeenCalledWith(true, ['lean'])
})
