// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AGENT_BRAND_MARKS,
  AGENT_BRAND_MARK_META,
} from '../src/client/registry/lib/agent-brand-marks.ts'
import { AGENT_BRANDS, getAgentBrand } from '../src/client/registry/lib/agent-brands.ts'
import { RESEARCH_AGENT_AVATAR_LICENSE } from '../src/client/registry/lib/research-agent-avatars.ts'
import { AgentMark } from '../src/client/registry/ui/agent-mark.tsx'
import { ModelProviderMark } from '../src/client/registry/ui/model-provider-mark.tsx'
import { modelProviderMark } from '../src/client/registry/ui/model-providers.ts'
import { getVisualAsset } from '../src/client/registry/ui/visual-assets.ts'

const UI_KIT = resolve(import.meta.dirname, '..')
const read = (path: string) => readFileSync(resolve(UI_KIT, path), 'utf8')

const EXCLUDED_BRANDS = ['zcode', 'teleagent', 'mimo-code'] as const

describe('rights review remediation in ui-kit', () => {
  it('uses the rights-holder MIT statement for research avatars', () => {
    expect(RESEARCH_AGENT_AVATAR_LICENSE).toContain('MIT License')
    expect(RESEARCH_AGENT_AVATAR_LICENSE).toContain('Copyright (c) 2026 Werden Science Contributors')
    expect(RESEARCH_AGENT_AVATAR_LICENSE).not.toContain('All Rights Reserved')
    expect(RESEARCH_AGENT_AVATAR_LICENSE).not.toContain('授权内部')
    expect(read('src/client/registry/lib/research-agent-avatars.ts')).not.toContain('All Rights Reserved')
  })

  it('uses self-drawn fallbacks for B-class service-provider marks while keeping readable names', () => {
    expect(read('src/client/registry/lib/agent-brand-marks.ts')).not.toContain('data:image/png;base64')
    expect(read('src/client/registry/ui/model-providers.ts')).not.toContain('M12 0C8.016')
    for (const id of EXCLUDED_BRANDS) {
      expect(AGENT_BRAND_MARKS[id]).toBeUndefined()
      expect(AGENT_BRAND_MARK_META[id]).toBeUndefined()
      const brand = getAgentBrand(id)
      expect(brand, id).toBeDefined()
      expect(brand.name.length).toBeGreaterThan(0)
      expect(brand.monogram.length).toBeGreaterThan(0)
      const asset = getVisualAsset(`client:${id}`)
      expect(asset?.description).toContain('自绘通用单字兜底')
      expect(asset?.source).toContain('自绘单字兜底')
    }
    expect(AGENT_BRANDS).toHaveLength(36)

    const xiaomi = modelProviderMark('xiaomi')
    expect(xiaomi?.label).toBe('Xiaomi')
    expect(xiaomi?.body).toContain('<text x="12"')
    expect(xiaomi?.body).toContain('>X</text>')
    expect(getVisualAsset('provider:xiaomi')?.source).toContain('自绘通用单字兜底')
  })

  it('records the authorizations and clean-room replacements without unresolved code attributions', () => {
    const licenses = read('ASSET-LICENSES.md')
    for (const token of ['Rights-holder confirmation (2026-12-20)', 'Public-visible service marks (confirmed 2026-12-21)', 'Clean-room replacements', 'MIT License', 'Xiaomi', 'zcode', 'teleagent', 'hsla-to-rgba.ts', 'content-disposition.ts']) {
      expect(licenses).toContain(token)
    }
    expect(licenses).not.toContain('All Rights Reserved')
    expect(licenses).not.toContain('mjackson')
    expect(licenses).not.toContain('open-in-browser')
    const pkg = JSON.parse(read('package.json'))
    expect(pkg.files).toContain('ASSET-LICENSES.md')
    const derivations = read('UI-DERIVATIONS.md')
    expect(derivations).toContain('## Clean-room replacements (no third-party adapted code remains)')
    expect(derivations).toContain('Missing or unknown rights block distribution')
    expect(derivations).toContain('No unresolved third-party code attribution remains')
    expect(derivations).not.toContain('mjackson')
    expect(derivations).not.toContain('open-in-browser')
    expect(derivations).not.toContain('Unresolved — do not infer distribution permission')
  })
})

describe('self-drawn fallbacks after rights remediation', () => {
  let host: HTMLElement
  let root: Root

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    host = document.createElement('div')
    host.dataset.werdenUi = ''
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    expect(host.childNodes).toHaveLength(0)
    host.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('renders self-drawn monograms without an embedded image for excluded agent brands', async () => {
    await act(async () => {
      root.render(
        createElement(
          'div',
          null,
          ...EXCLUDED_BRANDS.map((id) => createElement(AgentMark, { key: id, brand: id })),
        ),
      )
    })
    for (const id of EXCLUDED_BRANDS) {
      const mark = host.querySelector(`[data-brand="${id}"]`)
      expect(mark, id).not.toBeNull()
      expect(mark?.getAttribute('data-bundled')).toBeNull()
      expect(mark?.querySelector('img')).toBeNull()
      expect(mark?.getAttribute('aria-label')).toBe(getAgentBrand(id).name)
      expect(mark?.textContent).toBe(getAgentBrand(id).monogram.slice(0, 2))
      expect(mark?.innerHTML).not.toContain('data:image')
    }
  })

  it('renders the self-drawn Xiaomi single-letter mark with its readable label', async () => {
    await act(async () => {
      root.render(createElement(ModelProviderMark, { providerId: 'xiaomi' }))
    })
    const mark = host.querySelector('[data-slot="model-provider-mark"]')
    expect(mark).not.toBeNull()
    expect(mark?.getAttribute('aria-label')).toBe('Xiaomi')
    expect(mark?.querySelector('svg')).not.toBeNull()
    expect(mark?.textContent).toBe('X')
    expect(mark?.querySelector('path')).toBeNull()
  })
})
