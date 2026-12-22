// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { EngineSettings } from '../src/client/registry/blocks/agent-ui/research-workbench/model-settings.tsx'

/**
 * #88（解析收敛 MinerU 云端唯一）删掉了 `EnginePrefs.allowCloudUpload` 与 `mineruChannel`，
 * 采集面板里那两个控件随之失效。合入 #88 后本组件必须只剩「云端唯一 + API Key」这一种形态，
 * 并且保留降级原因的说明，不能因为合并把旧开关又带回来。
 */
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Array<ReturnType<typeof createRoot>> = []

afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()))
  document.body.replaceChildren()
})

async function mount(node: ReturnType<typeof createElement>) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(node)
  })
  return host
}

describe('engine settings after the MinerU cloud-only merge', () => {
  it('offers the MinerU key row and no removed upload controls', async () => {
    const host = await mount(
      createElement(EngineSettings, {
        data: {
          credentials: {
            mineruApiKey: { configured: false },
            visionApiKey: { configured: true, maskedHint: 'sk-…9f2' },
          },
        },
      })
    )

    const section = host.querySelector('[data-slot="research-engine-settings"]')
    expect(section).not.toBeNull()

    // The merge must keep #88's cloud-only contract: key entry stays, the removed toggle does not.
    expect(section!.textContent).toContain('MinerU API Key')
    expect(section!.querySelector('[aria-label="MinerU API Key"]')).not.toBeNull()
    expect(section!.querySelector('[aria-label="允许向云端上传科研 PDF"]')).toBeNull()
    expect(section!.textContent).not.toContain('允许向云端上传科研 PDF')

    // The degrade-reason note survived the merge.
    expect(section!.textContent).toContain('主通道是 MinerU 云端')
    expect(section!.textContent).toContain('MINERU_AUTH')
  })
})
