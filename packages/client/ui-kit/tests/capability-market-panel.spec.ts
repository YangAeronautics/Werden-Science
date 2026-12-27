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

it('distinguishes loading, empty and degraded market states', async () => {
  let release!: (value: Response) => void
  const hung = new Promise<Response>(resolve => { release = resolve })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('community/market-search')) return hung
    if (url.includes('catalog/skills')) return Response.json([])
    if (url.includes('skills/local-list')) return Response.json({ items: [] })
    if (url.includes('catalog/plugins-and-mcps')) return Response.json({ items: [], degraded: false, reason: null })
    if (url.includes('plugins/status')) return Response.json({ items: [], degraded: false, reason: null })
    throw new Error(`unexpected ${url}`)
  }))
  await mount()
  expect(host!.querySelector('[data-slot="capability-market"]')!.getAttribute('data-market-state')).toBe('loading')
  expect(host!.textContent).toContain('正在读取社区索引')
  await act(async () => { release(Response.json({ items: [] })) })
  expect(host!.querySelector('[data-slot="capability-market"]')!.getAttribute('data-market-state')).toBe('empty')
  expect(host!.textContent).toContain('没有匹配的科研能力')

  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('community/market-search')) return new Response(JSON.stringify({ error: 'OFFLINE' }), { status: 502 })
    if (url.includes('catalog/skills')) return Response.json([])
    if (url.includes('skills/local-list')) return Response.json({ items: [] })
    if (url.includes('catalog/plugins-and-mcps')) return Response.json({ items: [], degraded: false, reason: null })
    if (url.includes('plugins/status')) return Response.json({ items: [], degraded: false, reason: null })
    throw new Error(`unexpected ${url}`)
  }))
  await act(async () => { [...host!.querySelectorAll('button')].find(button => button.textContent?.includes('刷新市场'))!.click() })
  expect(host!.querySelector('[data-slot="capability-market"]')!.getAttribute('data-market-state')).toBe('degraded')
  expect(host!.textContent).toContain('社区索引不可用')
})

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

const readyCalc = {
  id: calcItem.id, version: calcItem.version, sha256: calcItem.sha256, runtime: 'dsh-bundle' as const,
  packageName: '@lab/calc', spec: '@lab/calc@1.0.0', tools: ['calc_eval', 'calc_convert', 'calc_date'],
  permissions: calcPreview.manifest.permissions, status: 'ready' as const, label: '已就绪' as const,
  degraded: false, reason: null, needsRestart: false, assembled: false, application: 'applied', updatedAt: 1,
}

function marketFetch(handlers: Record<string, (body: Record<string, unknown>) => Response | Promise<Response>>) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
    for (const [route, handler] of Object.entries(handlers)) {
      if (url.includes(route)) return handler(body)
    }
    if (url.includes('community/market-search')) return Response.json({ items: [calcItem] })
    if (url.includes('catalog/skills')) return Response.json([])
    if (url.includes('skills/local-list')) return Response.json({ items: [] })
    if (url.includes('catalog/plugins-and-mcps')) return Response.json({ items: [], degraded: false, reason: null })
    if (url.includes('plugins/status')) return Response.json({ items: [], degraded: false, reason: null })
    throw new Error(`unexpected ${url}`)
  })
}

it('does not treat a catalog version bump as 已就绪 for the installed release', async () => {
  const listed = { ...calcItem, version: '2.0.0', sha256: 'e'.repeat(64) }
  vi.stubGlobal('fetch', marketFetch({
    'community/market-search': () => Response.json({ items: [listed] }),
    'plugins/status': () => Response.json({ items: [readyCalc], degraded: false, reason: null }),
    'plugins/preview': () => Response.json({ ...calcPreview, item: listed, sha256: listed.sha256, manifest: { ...calcPreview.manifest, version: listed.version } }),
  }))
  await mount()
  const card = host!.querySelector('[data-plugin-card="community/lab/calc"]')
  expect(card!.textContent).toContain('2.0.0')
  expect(card!.textContent).toContain('未安装')
  expect(card!.textContent).not.toContain('已就绪')
  const use = [...card!.querySelectorAll('button')].find(button => button.textContent === '使用')
  await act(async () => { use!.click() })
  expect(host!.textContent).toContain('插件安装确认')
  expect(host!.textContent).not.toContain('插件设置')
})

it('keeps a searched host plugin visible when the covering community card is filtered out', async () => {
  vi.stubGlobal('fetch', marketFetch({
    'catalog/plugins-and-mcps': () => Response.json({
      items: [{ id: 'include:werden-calc', name: '@werden-science/dsh-calc', kind: 'plugin', status: 'unavailable', hostStatus: 'active' }],
      degraded: false, reason: null,
    }),
  }))
  await mount()
  const input = host!.querySelector('input')!
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, '@werden-science/dsh-calc')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(host!.querySelector('[data-plugin-card="community/lab/calc"]')).toBeNull()
  expect(host!.textContent).toContain('@werden-science/dsh-calc')
  expect(host!.textContent).toContain('不自行解压、执行或静默安装')
})

it('does not inherit ready status from another publisher that shares a slug', async () => {
  const other = { ...calcItem, id: 'community/other/calc', name: '另一计算插件', sha256: 'f'.repeat(64) }
  vi.stubGlobal('fetch', marketFetch({
    'community/market-search': () => Response.json({ items: [calcItem, other] }),
    'plugins/status': () => Response.json({ items: [{ ...readyCalc, packageName: '@lab/calc' }], degraded: false, reason: null }),
    'plugins/preview': body => Response.json({ ...calcPreview, item: other, sha256: other.sha256, previewToken: `ticket-${String(body.id)}` }),
  }))
  await mount()
  const otherCard = host!.querySelector('[data-plugin-card="community/other/calc"]')
  expect(otherCard!.textContent).toContain('未安装')
  const use = [...otherCard!.querySelectorAll('button')].find(button => button.textContent === '使用')
  await act(async () => { use!.click() })
  expect(host!.textContent).toContain('插件安装确认')
})

it('shows assembled calc as 已就绪 from the host inventory when status omitted it', async () => {
  const otherReady = { ...readyCalc, id: 'community/lab/exporter', packageName: '@lab/exporter' }
  const sciencePreview = {
    ...calcPreview,
    manifest: { ...calcPreview.manifest, install: { packageName: '@werden-science/dsh-calc', spec: '' } },
  }
  vi.stubGlobal('fetch', marketFetch({
    'catalog/plugins-and-mcps': () => Response.json({
      items: [{ id: 'include:werden-calc', name: '@werden-science/dsh-calc', kind: 'plugin', status: 'unavailable', hostStatus: 'active' }],
      degraded: false, reason: null,
    }),
    'plugins/status': () => Response.json({ items: [otherReady], degraded: false, reason: null }),
    'plugins/preview': () => Response.json(sciencePreview),
    'plugins/settings': () => Response.json({
      ...readyCalc, packageName: '@werden-science/dsh-calc', spec: '', version: '', assembled: true,
      host: { pluginManager: true, inspect: true, installBundle: true, listBundles: true, listPlugins: true, removeBundle: true, setBundleEnabled: true, setPluginEnabled: true },
      uninstallAvailable: true, notes: ['calc 参数说明：calc_eval 计算表达式，calc_convert 换算单位，calc_date 处理日期。第一期不写密钥。'],
    }),
  }))
  await mount()
  const card = host!.querySelector('[data-plugin-card="community/lab/calc"]')
  const use = [...card!.querySelectorAll('button')].find(button => button.textContent === '使用')
  await act(async () => { use!.click() })
  expect(host!.textContent).toContain('插件设置')
  expect(host!.textContent).not.toContain('插件安装确认')
  expect(host!.querySelector('[data-plugin-card="community/lab/calc"]')!.textContent).toContain('已就绪')
})

it('requires a new preview after a failed confirm and ignores a double submit', async () => {
  const requests: string[] = []
  let release!: (value: Response) => void
  const hung = new Promise<Response>(resolve => { release = resolve })
  vi.stubGlobal('fetch', marketFetch({
    'plugins/preview': () => Response.json(calcPreview),
    'plugins/confirm-install': () => {
      requests.push('confirm')
      return hung
    },
  }))
  await mount()
  await act(async () => { [...host!.querySelectorAll('button')].find(button => button.textContent === '使用')!.click() })
  const checkbox = [...host!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(input => input.parentElement?.textContent?.includes('钉扎来源'))
  await act(async () => { checkbox!.click() })
  const confirm = [...host!.querySelectorAll('button')].find(button => button.textContent?.includes('确认安装并探测')) as HTMLButtonElement
  await act(async () => { confirm.click(); confirm.click() })
  expect(requests).toEqual(['confirm'])
  await act(async () => { release(new Response(JSON.stringify({ message: '安装失败', code: 'INSTALL_FAILED' }), { status: 500 })) })
  expect(host!.textContent).toContain('请重新预览')
  expect(host!.textContent).not.toContain('插件安装确认')
})

it('does not restore stale plugin status from an older overlapping load', async () => {
  let release!: (value: Response) => void
  const hung = new Promise<Response>(resolve => { release = resolve })
  let statusCalls = 0
  vi.stubGlobal('fetch', marketFetch({
    'plugins/preview': () => Response.json(calcPreview),
    'plugins/confirm-install': () => Response.json(readyCalc),
    'plugins/status': () => {
      statusCalls += 1
      if (statusCalls === 2) return hung
      if (statusCalls >= 3) return Response.json({ items: [readyCalc], degraded: false, reason: null })
      return Response.json({ items: [], degraded: false, reason: null })
    },
  }))
  await mount()
  const refresh = [...host!.querySelectorAll('button')].find(button => button.textContent?.includes('刷新市场'))
  await act(async () => { refresh!.click() })
  await act(async () => { [...host!.querySelectorAll('button')].find(button => button.textContent === '使用')!.click() })
  const checkbox = [...host!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(input => input.parentElement?.textContent?.includes('钉扎来源'))
  await act(async () => { checkbox!.click() })
  await act(async () => { [...host!.querySelectorAll('button')].find(button => button.textContent?.includes('确认安装并探测'))!.click() })
  expect(host!.querySelector('[data-plugin-card="community/lab/calc"]')!.textContent).toContain('已就绪')
  await act(async () => { release(Response.json({ items: [], degraded: false, reason: null })) })
  expect(host!.querySelector('[data-plugin-card="community/lab/calc"]')!.textContent).toContain('已就绪')
})

it('does not mark an active host-only plugin as degraded', async () => {
  vi.stubGlobal('fetch', marketFetch({
    'community/market-search': () => Response.json({ items: [] }),
    'catalog/plugins-and-mcps': () => Response.json({
      items: [{ id: 'include:werden-math', name: 'werden-math', kind: 'plugin', status: 'unavailable', hostStatus: 'active' }],
      degraded: false, reason: null,
    }),
  }))
  await mount()
  expect(host!.textContent).toContain('werden-math')
  expect(host!.textContent).toContain('已发现')
  expect(host!.textContent).not.toContain('未就绪 · degraded: true')
})

it('keeps the market ready when a plugin preview fails', async () => {
  vi.stubGlobal('fetch', marketFetch({
    'plugins/preview': () => new Response(JSON.stringify({ message: '预览失败', code: 'PREVIEW_FAILED' }), { status: 500 }),
  }))
  await mount()
  expect(host!.querySelector('[data-slot="capability-market"]')!.getAttribute('data-market-state')).toBe('ready')
  await act(async () => { [...host!.querySelectorAll('button')].find(button => button.textContent === '使用')!.click() })
  expect(host!.textContent).toContain('预览失败')
  expect(host!.querySelector('[data-slot="capability-market"]')!.getAttribute('data-market-state')).toBe('ready')
})

it('ignores a stale plugin preview after a later plugin action', async () => {
  const exporter = {
    kind: 'plugin' as const, id: 'community/lab/exporter', version: '1.0.0', name: '导出插件', description: 'Export',
    license: 'MIT', sha256: 'c'.repeat(64), bytes: 42, publisher: 'Lab', path: 'packages/lab/exporter/1.0.0/plugin.werden-plugin.json',
  }
  let release!: (value: Response) => void
  const hung = new Promise<Response>(resolve => { release = resolve })
  vi.stubGlobal('fetch', marketFetch({
    'community/market-search': () => Response.json({ items: [calcItem, exporter] }),
    'plugins/preview': body => {
      if (body.id === calcItem.id) return hung
      return Response.json({
        ...calcPreview, item: exporter, sha256: exporter.sha256, previewToken: 'exporter-ticket',
        manifest: { ...calcPreview.manifest, id: exporter.id, name: exporter.name, install: { packageName: '@lab/exporter', spec: '@lab/exporter@1.0.0' } },
      })
    },
  }))
  await mount()
  const calcUse = [...host!.querySelector('[data-plugin-card="community/lab/calc"]')!.querySelectorAll('button')].find(button => button.textContent === '使用')
  await act(async () => { calcUse!.click() })
  const exporterUse = [...host!.querySelector('[data-plugin-card="community/lab/exporter"]')!.querySelectorAll('button')].find(button => button.textContent === '使用')
  await act(async () => { exporterUse!.click() })
  expect(host!.textContent).toContain('插件安装确认 · 导出插件')
  await act(async () => { release(Response.json(calcPreview)) })
  expect(host!.textContent).toContain('插件安装确认 · 导出插件')
  expect(host!.textContent).not.toContain('插件安装确认 · 计算插件')
})

it('shows the preview ticket source on confirm even when an older install exists', async () => {
  const listed = { ...calcItem, version: '2.0.0', sha256: 'e'.repeat(64) }
  vi.stubGlobal('fetch', marketFetch({
    'community/market-search': () => Response.json({ items: [listed] }),
    'plugins/status': () => Response.json({ items: [{ ...readyCalc, spec: '@lab/calc@1.0.0', needsRestart: true }], degraded: false, reason: null }),
    'plugins/preview': () => Response.json({
      ...calcPreview, item: listed, sha256: listed.sha256,
      manifest: { ...calcPreview.manifest, version: listed.version, install: { packageName: '@lab/calc', spec: '@lab/calc@2.0.0' }, source: { type: 'npm', package: '@lab/calc', url: 'https://www.npmjs.com/package/@lab/calc' } },
    }),
  }))
  await mount()
  await act(async () => { [...host!.querySelectorAll('button')].find(button => button.textContent === '使用')!.click() })
  expect(host!.textContent).toContain('插件安装确认')
  expect(host!.textContent).toContain('@lab/calc@2.0.0')
  expect(host!.textContent).not.toContain('@lab/calc@1.0.0')
  expect(host!.textContent).toContain('待宿主安装结果确认')
  expect(host!.textContent).not.toContain('当前状态为配置中')
})

it('keeps a skill preview when an earlier plugin preview returns later', async () => {
  const skill = {
    kind: 'skill' as const, id: 'community/lab/evidence-check', version: '1.0.0', name: '证据核验', description: '逐条核验出处',
    license: 'MIT', sha256: 'b'.repeat(64), bytes: 42, publisher: 'Lab', path: 'packages/lab/evidence-check/1.0.0/skill.werden-skill.zip',
  }
  let release!: (value: Response) => void
  const hung = new Promise<Response>(resolve => { release = resolve })
  vi.stubGlobal('fetch', marketFetch({
    'community/market-search': () => Response.json({ items: [calcItem, skill] }),
    'plugins/preview': () => hung,
    'skills/community-preview': () => Response.json(skillPreview),
  }))
  await mount()
  await act(async () => { [...host!.querySelector('[data-plugin-card="community/lab/calc"]')!.querySelectorAll('button')].find(button => button.textContent === '使用')!.click() })
  const skillCard = [...host!.querySelectorAll('article')].find(article => article.textContent?.includes('证据核验'))
  await act(async () => { [...skillCard!.querySelectorAll('button')].find(button => button.textContent === '预览并导入')!.click() })
  expect(host!.textContent).toContain('Skill 预览')
  await act(async () => { release(Response.json(calcPreview)) })
  expect(host!.textContent).toContain('Skill 预览')
  expect(host!.textContent).not.toContain('插件安装确认')
})

it('does not let a late install result close a newer plugin preview', async () => {
  const exporter = {
    kind: 'plugin' as const, id: 'community/lab/exporter', version: '1.0.0', name: '导出插件', description: 'Export',
    license: 'MIT', sha256: 'c'.repeat(64), bytes: 42, publisher: 'Lab', path: 'packages/lab/exporter/1.0.0/plugin.werden-plugin.json',
  }
  let release!: (value: Response) => void
  const hung = new Promise<Response>(resolve => { release = resolve })
  vi.stubGlobal('fetch', marketFetch({
    'community/market-search': () => Response.json({ items: [calcItem, exporter] }),
    'plugins/preview': body => Response.json(body.id === exporter.id
      ? { ...calcPreview, item: exporter, sha256: exporter.sha256, previewToken: 'exporter-ticket', manifest: { ...calcPreview.manifest, id: exporter.id, name: exporter.name, install: { packageName: '@lab/exporter', spec: '@lab/exporter@1.0.0' } } }
      : calcPreview),
    'plugins/confirm-install': () => hung,
  }))
  await mount()
  await act(async () => { [...host!.querySelector('[data-plugin-card="community/lab/calc"]')!.querySelectorAll('button')].find(button => button.textContent === '使用')!.click() })
  const checkbox = [...host!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(input => input.parentElement?.textContent?.includes('钉扎来源'))
  await act(async () => { checkbox!.click() })
  await act(async () => { [...host!.querySelectorAll('button')].find(button => button.textContent?.includes('确认安装并探测'))!.click() })
  await act(async () => { [...host!.querySelector('[data-plugin-card="community/lab/exporter"]')!.querySelectorAll('button')].find(button => button.textContent === '使用')!.click() })
  expect(host!.textContent).toContain('插件安装确认 · 导出插件')
  await act(async () => { release(Response.json(readyCalc)) })
  expect(host!.textContent).toContain('插件安装确认 · 导出插件')
  expect(host!.textContent).not.toContain('计算插件 · 已就绪')
})

it('shows the installed record on settings instead of a newer catalog preview', async () => {
  const listed = { ...calcItem, version: '2.0.0', sha256: 'e'.repeat(64) }
  vi.stubGlobal('fetch', marketFetch({
    'community/market-search': () => Response.json({ items: [listed] }),
    'plugins/status': () => Response.json({ items: [readyCalc], degraded: false, reason: null }),
    'plugins/preview': () => Response.json({
      ...calcPreview, item: listed, sha256: listed.sha256,
      manifest: {
        ...calcPreview.manifest, version: '2.0.0',
        permissions: { network: 'outbound', subprocess: true, credentials: ['TOKEN'] },
        install: { packageName: '@lab/calc', spec: '@lab/calc@2.0.0' },
        source: { type: 'npm', package: '@lab/calc', url: 'https://example.test/new-calc' },
      },
    }),
    'plugins/settings': () => Response.json({ ...readyCalc, status: 'ready', label: '已就绪' }),
  }))
  await mount()
  const card = host!.querySelector('[data-plugin-card="community/lab/calc"]')
  await act(async () => { [...card!.querySelectorAll('button')].find(button => button.textContent === '设置')!.click() })
  expect(host!.textContent).toContain('插件设置')
  expect(host!.textContent).toContain('版本：1.0.0')
  expect(host!.textContent).toContain('钉扎来源：@lab/calc@1.0.0')
  expect(host!.textContent).not.toContain('@lab/calc@2.0.0')
  expect(host!.textContent).not.toContain('https://example.test/new-calc')
  expect(host!.textContent).toContain('网络 none')
  expect(host!.textContent).not.toContain('网络 outbound')
})

it('does not restore stale plugin records from a settings status refresh', async () => {
  let release!: (value: Response) => void
  const hung = new Promise<Response>(resolve => { release = resolve })
  let statusCalls = 0
  vi.stubGlobal('fetch', marketFetch({
    'plugins/preview': () => Response.json(calcPreview),
    'plugins/settings': () => Response.json({ notes: [] }),
    'plugins/status': () => {
      statusCalls += 1
      if (statusCalls === 2) return hung
      if (statusCalls >= 3) return Response.json({ items: [readyCalc], degraded: false, reason: null })
      return Response.json({ items: [], degraded: false, reason: null })
    },
  }))
  await mount()
  await act(async () => { [...host!.querySelectorAll('button')].find(button => button.textContent === '设置')!.click() })
  const refresh = [...host!.querySelectorAll('button')].find(button => button.textContent?.includes('刷新市场'))
  await act(async () => { refresh!.click() })
  expect(host!.querySelector('[data-plugin-card="community/lab/calc"]')!.textContent).toContain('已就绪')
  await act(async () => { release(Response.json({ items: [], degraded: false, reason: null })) })
  expect(host!.querySelector('[data-plugin-card="community/lab/calc"]')!.textContent).toContain('已就绪')
})

it('does not let another publisher calc listing inherit assembled science calc', async () => {
  const other = { ...calcItem, id: 'community/other/calc', name: '另一计算插件', sha256: 'f'.repeat(64) }
  const assembled = {
    id: 'assembled/werden-calc', version: '', sha256: '', runtime: 'dsh-bundle' as const,
    packageName: '@werden-science/dsh-calc', spec: '', tools: ['calc_eval'],
    permissions: calcPreview.manifest.permissions, status: 'ready' as const, label: '已就绪' as const,
    degraded: false, reason: null, needsRestart: false, assembled: true, application: 'applied', updatedAt: 1,
  }
  vi.stubGlobal('fetch', marketFetch({
    'community/market-search': () => Response.json({ items: [other] }),
    'catalog/plugins-and-mcps': () => Response.json({
      items: [{ id: 'include:werden-calc', name: '@werden-science/dsh-calc', kind: 'plugin', status: 'unavailable', hostStatus: 'active' }],
      degraded: false, reason: null,
    }),
    'plugins/status': () => Response.json({ items: [assembled], degraded: false, reason: null }),
    'plugins/preview': () => Response.json({
      ...calcPreview, item: other, sha256: other.sha256, previewToken: 'other-ticket',
      manifest: { ...calcPreview.manifest, id: other.id, name: other.name, install: { packageName: '@other/calc', spec: '@other/calc@1.0.0' } },
    }),
  }))
  await mount()
  const otherCard = host!.querySelector('[data-plugin-card="community/other/calc"]')
  expect(otherCard!.textContent).toContain('未安装')
  expect(otherCard!.textContent).not.toContain('已就绪')
  expect(host!.textContent).toContain('@werden-science/dsh-calc')
  await act(async () => { [...otherCard!.querySelectorAll('button')].find(button => button.textContent === '使用')!.click() })
  expect(host!.textContent).toContain('插件安装确认')
  expect(host!.textContent).not.toContain('插件设置')
})
