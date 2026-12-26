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
    if (url.includes('plugins/status')) return Response.json({ items: [], degraded: false, reason: null })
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
    if (url.includes('plugins/status')) return Response.json({ items: [], degraded: false, reason: null })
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
    if (url.includes('plugins/status')) return Response.json({ items: [], degraded: false, reason: null })
    throw new Error(`unexpected ${url}`)
  })
  vi.stubGlobal('fetch', fetch)
  await mount()
  expect(host!.textContent).toContain('社区索引不可用')
  expect(host!.textContent).toContain('已降级展示本机 Skill')
  expect(host!.textContent).toContain('local-evidence')
  expect(host!.textContent).toContain('宿主插件')
})

const calcItem = {
  kind: 'plugin' as const, id: 'community/lab/calc', version: '1.0.0', name: '计算插件', description: 'Pinned calculator bundle',
  license: 'MIT', sha256: 'd'.repeat(64), bytes: 42, publisher: 'Lab', path: 'packages/lab/calc/1.0.0/plugin.werden-plugin.json',
}
const calcPreview = {
  manifest: {
    schemaVersion: 'werden-plugin.v2', id: calcItem.id, name: calcItem.name, version: calcItem.version, license: 'MIT',
    description: calcItem.description, compatibility: { dsh: '>=0.3.0-rc.1 <0.4.0-0' },
    source: { type: 'npm', package: '@lab/calc', url: 'https://www.npmjs.com/package/@lab/calc' },
    permissions: { network: 'none', subprocess: false, credentials: [] },
    runtime: 'dsh-bundle', install: { packageName: '@lab/calc', spec: '@lab/calc@1.0.0' },
    tools: ['calc_eval', 'calc_convert', 'calc_date'], setup: { credentials: [] },
  },
  path: calcItem.path, content: '{}', canConfirm: true, canInstall: true, findings: [],
  item: calcItem, sha256: calcItem.sha256, previewToken: 'plugin-ticket',
}

it('shows 使用 and 设置 on community plugin cards and keeps host-only plugins read-only', async () => {
  const fetch = vi.fn(async (url: string) => {
    if (url.includes('community/market-search')) return Response.json({ items: [calcItem] })
    if (url.includes('catalog/skills')) return Response.json([])
    if (url.includes('skills/local-list')) return Response.json({ items: [] })
    if (url.includes('catalog/plugins-and-mcps')) return Response.json({ items: [{ id: 'host-plugin', name: '宿主插件', kind: 'plugin', status: 'available', hostStatus: 'ready' }], degraded: false, reason: null })
    if (url.includes('plugins/status')) return Response.json({ items: [], degraded: false, reason: null })
    throw new Error(`unexpected ${url}`)
  })
  vi.stubGlobal('fetch', fetch)
  await mount()
  const card = host!.querySelector('[data-plugin-card="community/lab/calc"]')
  expect(card).not.toBeNull()
  expect([...card!.querySelectorAll('button')].map(button => button.textContent)).toEqual(expect.arrayContaining(['使用', '设置']))
  expect(host!.textContent).toContain('宿主插件')
  expect(host!.textContent).toContain('不自行解压、执行或静默安装')
  const hostCard = [...host!.querySelectorAll('article')].find(article => article.textContent?.includes('宿主插件'))
  expect([...hostCard!.querySelectorAll('button')].some(button => button.textContent === '使用' || button.textContent === '设置')).toBe(false)
})

it('requires confirm before calling plugin install', async () => {
  const requests: Array<{ url: string; body: Record<string, unknown> }> = []
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : {} })
    if (url.includes('community/market-search')) return Response.json({ items: [calcItem] })
    if (url.includes('catalog/skills')) return Response.json([])
    if (url.includes('skills/local-list')) return Response.json({ items: [] })
    if (url.includes('catalog/plugins-and-mcps')) return Response.json({ items: [], degraded: false, reason: null })
    if (url.includes('plugins/status')) return Response.json({ items: [], degraded: false, reason: null })
    if (url.includes('plugins/preview')) return Response.json(calcPreview)
    if (url.includes('plugins/confirm-install')) return Response.json({
      id: calcItem.id, version: calcItem.version, sha256: calcItem.sha256, runtime: 'dsh-bundle',
      packageName: '@lab/calc', spec: '@lab/calc@1.0.0', tools: ['calc_eval'], permissions: calcPreview.manifest.permissions,
      status: 'ready', label: '已就绪', degraded: false, reason: null, needsRestart: false, assembled: false, application: 'applied', updatedAt: 1,
    })
    throw new Error(`unexpected ${url}`)
  })
  vi.stubGlobal('fetch', fetch)
  await mount()
  const use = [...host!.querySelectorAll('button')].find(button => button.textContent === '使用')
  await act(async () => { use!.click() })
  expect(requests.some(row => row.url === '/werden/api/plugins/preview')).toBe(true)
  expect(requests.some(row => row.url === '/werden/api/plugins/confirm-install')).toBe(false)
  expect(host!.textContent).toContain('插件安装确认')
  expect(host!.textContent).toContain('@lab/calc@1.0.0')
  expect(host!.textContent).toContain('allowBuilds')
  const confirm = [...host!.querySelectorAll('button')].find(button => button.textContent?.includes('确认安装并探测'))
  expect(confirm).toBeDefined()
  expect((confirm as HTMLButtonElement).disabled).toBe(true)
  await act(async () => { confirm!.click() })
  expect(requests.some(row => row.url === '/werden/api/plugins/confirm-install')).toBe(false)
  const checkbox = [...host!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(input => input.parentElement?.textContent?.includes('钉扎来源'))
  await act(async () => { checkbox!.click() })
  await act(async () => { confirm!.click() })
  expect(requests.some(row => row.url === '/werden/api/plugins/confirm-install' && row.body.previewToken === 'plugin-ticket' && row.body.reviewed === true)).toBe(true)
})

it('opens settings for a ready plugin and shows degraded reason when not ready', async () => {
  const ready = {
    id: calcItem.id, version: calcItem.version, sha256: calcItem.sha256, runtime: 'dsh-bundle' as const,
    packageName: '@lab/calc', spec: '@lab/calc@1.0.0', tools: ['calc_eval', 'calc_convert', 'calc_date'],
    permissions: calcPreview.manifest.permissions, status: 'ready' as const, label: '已就绪' as const,
    degraded: false, reason: null, needsRestart: false, assembled: true, application: 'applied', updatedAt: 1,
  }
  const fetch = vi.fn(async (url: string) => {
    if (url.includes('community/market-search')) return Response.json({ items: [calcItem] })
    if (url.includes('catalog/skills')) return Response.json([])
    if (url.includes('skills/local-list')) return Response.json({ items: [] })
    if (url.includes('catalog/plugins-and-mcps')) return Response.json({ items: [], degraded: false, reason: null })
    if (url.includes('plugins/status')) return Response.json({ items: [ready], degraded: false, reason: null })
    if (url.includes('plugins/preview')) return Response.json(calcPreview)
    if (url.includes('plugins/settings')) return Response.json({
      ...ready, host: { pluginManager: true, inspect: true, installBundle: true, listBundles: true, listPlugins: true, removeBundle: true, setBundleEnabled: true, setPluginEnabled: true },
      uninstallAvailable: true, notes: ['calc 参数说明：calc_eval 计算表达式，calc_convert 换算单位，calc_date 处理日期。第一期不写密钥。'],
    })
    throw new Error(`unexpected ${url}`)
  })
  vi.stubGlobal('fetch', fetch)
  await mount()
  expect(host!.textContent).toContain('已就绪')
  const use = [...host!.querySelectorAll('button')].find(button => button.textContent === '使用')
  await act(async () => { use!.click() })
  expect(host!.textContent).toContain('插件设置')
  expect(host!.textContent).toContain('calc 参数说明')
  expect(host!.textContent).toContain('第一期不写密钥')
})

it('shows degraded and reason on a 未就绪 plugin card', async () => {
  const notReady = {
    id: calcItem.id, version: calcItem.version, sha256: calcItem.sha256, runtime: 'dsh-bundle' as const,
    packageName: '@werden-science/dsh-calc', spec: '', tools: ['calc_eval'], permissions: calcPreview.manifest.permissions,
    status: 'not-ready' as const, label: '未就绪' as const, degraded: true, reason: '当前没有可供市场调用的 calc 独立 bundle 钉扎 spec',
    needsRestart: false, assembled: false, application: null, updatedAt: 1,
  }
  const fetch = vi.fn(async (url: string) => {
    if (url.includes('community/market-search')) return Response.json({ items: [calcItem] })
    if (url.includes('catalog/skills')) return Response.json([])
    if (url.includes('skills/local-list')) return Response.json({ items: [] })
    if (url.includes('catalog/plugins-and-mcps')) return Response.json({ items: [], degraded: false, reason: null })
    if (url.includes('plugins/status')) return Response.json({ items: [notReady], degraded: false, reason: null })
    throw new Error(`unexpected ${url}`)
  })
  vi.stubGlobal('fetch', fetch)
  await mount()
  expect(host!.textContent).toContain('未就绪')
  expect(host!.textContent).toContain('degraded: true')
  expect(host!.textContent).toContain('reason: 当前没有可供市场调用的 calc 独立 bundle 钉扎 spec')
})
