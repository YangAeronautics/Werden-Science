// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { CapabilityMarketPanel } from '../src/client/capability-market-panel.tsx'

const archive = btoa('PK\x03\x04reviewed-agent')
const skillContent = '---\nname: evidence-check\ndescription: 核对公开证据\n---\n只依据公开材料。'
const skillPreview = {
  manifest: { id: 'evidence-check', name: 'evidence-check', version: '1.0.0', license: 'MIT', description: '核对公开证据',
    publisher: { id: 'research-lab', displayName: 'Research Lab' }, artifact: { bytes: skillContent.length, sha256: 'b'.repeat(64) } },
  content: skillContent, sha256: 'b'.repeat(64), bytes: skillContent.length, findings: [], canConfirm: true,
  archiveBase64: archive, filename: 'evidence-check-1.0.0.werden-skill.zip', previewToken: 'skill-ticket', conflicts: [],
}
let root: Root | undefined
let host: HTMLDivElement | undefined
const originalAct = globalThis.IS_REACT_ACT_ENVIRONMENT
globalThis.IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  root?.unmount()
  host?.remove()
  root = undefined
  host = undefined
  globalThis.IS_REACT_ACT_ENVIRONMENT = originalAct
  vi.unstubAllGlobals()
})

async function mount(props: { onOpenAgents?: () => void } = {}) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => { root!.render(createElement(CapabilityMarketPanel, props)) })
}

it('shows community agents, skills and plugins and downloads artifacts through verified routes', async () => {
  const requests: Array<{ url: string; method?: string; body: unknown }> = []
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    requests.push({ url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (url.includes('community/market-search')) return Response.json({ items: [
      { kind: 'agent', id: 'community/lab/reviewer', version: '1.0.0', name: '证据审阅员', description: '核对证据', license: 'MIT', sha256: 'a'.repeat(64), bytes: 42, publisher: 'Lab', path: 'packages/lab/reviewer/1.0.0/agent.werden-agent.zip' },
      { kind: 'skill', id: 'community/lab/evidence-check', version: '1.0.0', name: '证据核验', description: '逐条核验出处', license: 'MIT', sha256: 'b'.repeat(64), bytes: 42, publisher: 'Lab', path: 'packages/lab/evidence-check/1.0.0/skill.werden-skill.zip' },
      { kind: 'plugin', id: 'community/lab/exporter', version: '1.0.0', name: '导出插件', description: 'Export', license: 'MIT', sha256: 'c'.repeat(64), bytes: 42, publisher: 'Lab', path: 'packages/lab/exporter/1.0.0/plugin.werden-plugin.json' },
    ] })
    if (url.includes('catalog/skills')) return Response.json([{ id: 'evidence-skill', name: '证据核验', description: '逐条核验出处', tags: ['literature'] }])
    if (url.includes('skills/local-list')) return Response.json({ items: [] })
    if (url.includes('catalog/plugins-and-mcps')) return Response.json({ items: [{ id: 'host-plugin', name: '宿主插件', kind: 'plugin', status: 'unavailable', hostStatus: null }], degraded: false, reason: null })
    if (url.includes('community/market-download')) return Response.json({ item: { kind: 'agent', id: 'community/lab/reviewer', version: '1.0.0', name: '证据审阅员', description: '核对证据', license: 'MIT', sha256: 'a'.repeat(64), bytes: 42, publisher: 'Lab', path: 'packages/lab/reviewer/1.0.0/agent.werden-agent.zip' }, archiveBase64: archive })
    throw new Error(`unexpected ${url}`)
  })
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:market'), revokeObjectURL: vi.fn() })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
  await mount()
  expect(host!.textContent).toContain('证据审阅员')
  expect(host!.textContent).toContain('证据核验')
  expect(host!.textContent).toContain('宿主插件')
  expect(host!.textContent).toContain('不自行解压、执行或静默安装')
  const download = [...host!.querySelectorAll('button')].find(button => button.textContent?.includes('下载包'))
  expect(download).toBeDefined()
  await act(async () => { download!.click() })
  expect(requests.some(row => row.url === '/werden/api/community/market-download')).toBe(true)
  expect(requests.some(row => row.url === '/werden/api/catalog/plugins-and-mcps' && row.method === 'POST')).toBe(true)
})

it('previews and confirms an uploaded Skill Markdown after secret screening', async () => {
  const requests: Array<{ url: string; body: Record<string, unknown> }> = []
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : {} })
    if (url.includes('community/market-search')) return Response.json({ items: [] })
    if (url.includes('catalog/skills')) return Response.json([])
    if (url.includes('skills/local-list')) return Response.json({ items: [] })
    if (url.includes('catalog/plugins-and-mcps')) return Response.json({ items: [], degraded: false, reason: null })
    if (url.includes('skills/upload-preview')) return Response.json(skillPreview)
    if (url.includes('skills/import-confirm')) return Response.json({ installed: 'evidence-check', version: '1.0.0' })
    throw new Error(`unexpected ${url}`)
  })
  vi.stubGlobal('fetch', fetch)
  await mount()
  const uploadTab = [...host!.querySelectorAll('button')].find(button => button.textContent?.includes('上传 / 投稿'))
  await act(async () => { uploadTab!.click() })
  const input = host!.querySelector<HTMLInputElement>('input[aria-label="选择 Skill Markdown 文件"]')!
  const file = new File([skillContent], 'SKILL.md', { type: 'text/markdown' })
  Object.defineProperty(file, 'text', { value: async () => skillContent })
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); await Promise.resolve() })
  const previewButton = [...host!.querySelectorAll('button')].find(button => button.textContent?.includes('预览并检查密钥'))
  await act(async () => { previewButton!.click() })
  expect(host!.textContent).toContain('Skill 预览')
  const checkbox = host!.querySelector<HTMLInputElement>('input[type="checkbox"]')!
  await act(async () => { checkbox.click() })
  const confirm = [...host!.querySelectorAll('button')].find(button => button.textContent?.includes('保存到本机 Skill 库'))
  await act(async () => { confirm!.click() })
  expect(requests.some(row => row.url === '/werden/api/skills/upload-preview' && row.body.publisherId === 'research-lab')).toBe(true)
  expect(requests.some(row => row.url === '/werden/api/skills/import-confirm' && row.body.previewToken === 'skill-ticket' && row.body.reviewed === true)).toBe(true)
  expect(host!.textContent).toContain('已将 Skill')
})

it('visibly degrades to local skills and host plugins when the community index is unavailable', async () => {
  const fetch = vi.fn(async (url: string) => {
    if (url.includes('community/market-search')) return new Response(JSON.stringify({ error: 'OFFLINE' }), { status: 502 })
    if (url.includes('catalog/skills')) return Response.json([])
    if (url.includes('skills/local-list')) return Response.json({ items: [{ id: 'local-evidence', description: '本机证据检查' }] })
    if (url.includes('catalog/plugins-and-mcps')) return Response.json({ items: [{ id: 'host-plugin', name: '宿主插件', kind: 'plugin', status: 'available', hostStatus: 'ready' }], degraded: false, reason: null })
    throw new Error(`unexpected ${url}`)
  })
  vi.stubGlobal('fetch', fetch)
  await mount()
  expect(host!.textContent).toContain('社区索引不可用')
  expect(host!.textContent).toContain('已降级展示本机 Skill')
  expect(host!.textContent).toContain('local-evidence')
  expect(host!.textContent).toContain('宿主插件')
})
