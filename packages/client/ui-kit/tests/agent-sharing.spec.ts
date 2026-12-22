// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentSharing, AgentSharingBar, canExportMember, type SharingTask } from '../src/client/agent-sharing.tsx'
import { PortalContainerProvider } from '../src/client/registry/ui/portal-container.tsx'
import type { Member } from '../src/client/team-model.ts'

const member: Member = {
  id: 'reviewer', name: '证据助手', role: '核查证据', kind: 'custom', runtime: 'dsh-native', mode: 'all',
  model: 'auto', tone: 2, systemPrompt: '核对证据', revision: 2, isModified: true,
  permissions: { default: 'ask', mcp: 'deny', write_werden_dir: 'deny', overrides: { edit: 'restrict' } },
  skills: ['review'], plugins: [], mcpServers: [],
}
const sha256 = 'a'.repeat(64)
const item = {
  id: 'community/lab/reviewer', name: member.name, publisher: 'lab', version: '1.0.0', license: 'MIT', description: member.role,
  path: 'packages/lab/reviewer/1.0.0/agent.werden-agent.zip', bytes: 420, sha256,
}
const manifest = {
  schemaVersion: 'werden-agent-bundle.v1', kind: 'agent', id: item.id, name: item.name, description: item.description,
  publisher: { id: item.publisher, displayName: 'Lab' }, version: item.version, license: item.license,
  entryAgentId: member.id, compatibility: { runtimes: [member.runtime] }, provenance: { source: 'local' },
  artifacts: [{ path: 'agents/reviewer.json', bytes: 200, sha256: 'b'.repeat(64) }],
  dependencies: { skills: member.skills, plugins: [], mcp: [] },
  permissions: { dataScopes: ['werden-session'], write: 'ask', network: 'none', subprocess: false, credentials: [] },
}
const preview = {
  manifest, agents: [member], skills: [{ id: 'review', content: '# 审稿\n核对证据', bytes: 23, sha256 }],
  findings: [], canConfirm: true, previewToken: 'one-use', conflicts: [], sha256,
}
const result = { agents: [member], entryAgentId: member.id }
const previousAct = globalThis.IS_REACT_ACT_ENVIRONMENT
let dispose: (() => Promise<void>) | undefined

afterEach(async () => {
  await dispose?.()
  dispose = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  globalThis.IS_REACT_ACT_ENVIRONMENT = previousAct
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

async function mount(task: SharingTask, replies: Record<string, unknown> = {}, members = [member]) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const requests: { route: string; body: unknown }[] = []
  const onRefresh = vi.fn(async (_id: string, _signal: AbortSignal) => {})
  const onChat = vi.fn(async (_id: string) => {})
  const onCreate = vi.fn(async () => {})
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const route = url.replace('/werden/api/agents/', '')
    requests.push({ route, body: JSON.parse(String(init.body)) })
    if (init.method !== 'POST' || !Object.hasOwn(replies, route)) throw new Error(`Unexpected request: ${url}`)
    const reply = replies[route]
    return reply instanceof Response ? reply : Response.json(reply)
  }))
  const surface = document.body.appendChild(document.createElement('div'))
  surface.setAttribute('data-werden-ui', '')
  const portal = surface.appendChild(document.createElement('div'))
  const root = createRoot(surface.appendChild(document.createElement('div')))
  dispose = async () => {
    await act(async () => root.unmount())
    expect(portal.childElementCount).toBe(0)
    surface.remove()
  }
  const props = {
    task, members, runtimes: [{ id: 'dsh-native' as const, label: 'DSH', available: true }],
    onClose: vi.fn(), onRefresh, onChat, onCreate,
  }
  await act(async () => root.render(createElement(PortalContainerProvider, { container: portal }, createElement(AgentSharing, props))))
  const dialog = portal.querySelector<HTMLElement>('[role="dialog"]')!
  expect(dialog).toBeTruthy()
  const button = (text: string) => {
    const found = [...dialog.querySelectorAll('button')].find(b => b.textContent?.trim() === text)
    expect(found, `${text}: ${dialog.textContent}`).toBeDefined()
    return found!
  }
  const click = (text: string) => act(async () => button(text).click())
  const check = (index = 0) => act(async () => dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[index]!.click())
  const fill = (index: number, value: string) => act(async () => {
    const input = dialog.querySelectorAll('input')[index]!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  return { dialog, requests, button, click, check, fill, ...props }
}

it('only exposes package export for a native custom entry and disables sharing while saving', async () => {
  expect(canExportMember(member)).toBe(true)
  expect(canExportMember({ ...member, hierarchy: { parentAgentId: 'werden-supervisor' } })).toBe(true)
  expect(canExportMember(undefined)).toBe(false)
  const ineligible: Member[] = [
    { ...member, kind: 'builtin' }, { ...member, runtime: 'codex' }, { ...member, mode: 'subagent' }, { ...member, mcpServers: ['external'] },
    { ...member, id: 'werden-supervisor' }, { ...member, baseBuiltinId: 'werden-supervisor' },
    { ...member, hierarchy: { parentAgentId: 'other' } }, { ...member, provenance: { permissionsMapped: false } },
  ]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const surface = document.createElement('div')
  const root = createRoot(surface)
  const open = vi.fn()
  dispose = async () => act(async () => root.unmount())
  for (const selected of ineligible) {
    await act(async () => root.render(createElement(AgentSharingBar, { selected, pending: false, open })))
    expect(surface.textContent).not.toContain('分享智能体包')
  }
  await act(async () => root.render(createElement(AgentSharingBar, { selected: member, pending: true, open })))
  expect(surface.textContent).toContain('分享智能体包')
  expect([...surface.querySelectorAll('button')].every(b => b.disabled)).toBe(true)
  expect(open).not.toHaveBeenCalled()
})

it('searches the community and requires explicit conflict and permission decisions without resending reviewed data', async () => {
  const ui = await mount({ kind: 'community' }, {
    'community-search': { items: [item] }, 'community-preview': { ...preview, conflicts: [member.id] },
    'import-confirm': { agents: [{ ...member, id: 'renamed' }], entryAgentId: 'renamed' },
  })
  expect(ui.requests).toEqual([])
  await ui.fill(0, '  证据  ')
  await ui.click('搜索社区')
  await ui.click(`预览 ${item.name}`)
  expect(ui.requests).toEqual([
    { route: 'community-search', body: { query: '证据' } },
    { route: 'community-preview', body: { id: item.id, version: item.version, sha256 } },
  ])
  for (const text of ['werden-session', '不限制宿主工具', '继承的 DSH 工具', 'agents/reviewer.json', '200 B', 'b'.repeat(64), '# 审稿', 'restrict']) {
    expect(ui.dialog.textContent).toContain(text)
  }
  expect(ui.button('确认导入').disabled).toBe(true)
  await ui.check(1)
  expect(ui.button('确认导入').disabled).toBe(true)
  await ui.check(0)
  expect(ui.requests).toHaveLength(2)
  await ui.click('确认导入')
  expect(ui.requests.slice(2)).toEqual([{ route: 'import-confirm', body: { previewToken: 'one-use', reviewed: true, conflict: 'rename' } }])
  expect(ui.onRefresh).toHaveBeenCalledWith('renamed', expect.any(AbortSignal))
  expect(ui.onChat).not.toHaveBeenCalled()
  await ui.click('开始对话')
  expect(ui.onChat).toHaveBeenCalledWith('renamed', undefined, true)
})

it('previews a local file, resumes a failed list refresh without repeating the install, and gates unmapped permissions', async () => {
  const ui = await mount({ kind: 'file' }, {
    'import-preview': preview, 'import-confirm': { ...result, agents: [{ ...member, provenance: { permissionsMapped: false } }] },
  })
  const input = ui.dialog.querySelector('input[type="file"]')!
  const read = FileReader.prototype.readAsDataURL
  await act(async () => {
    const loaded = new Promise<void>(resolve => {
      vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementationOnce(function (this: FileReader, file) {
        this.addEventListener('loadend', () => resolve(), { once: true })
        read.call(this, file)
      })
    })
    Object.defineProperty(input, 'files', { value: [new File(['PK'], 'example.werden-agent.zip')] })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await loaded
  })
  expect(ui.requests).toEqual([{ route: 'import-preview', body: { archiveBase64: btoa('PK') } }])
  expect(ui.button('确认导入').disabled).toBe(true)
  ui.onRefresh.mockRejectedValueOnce(new Error('刷新失败'))
  await ui.check()
  await ui.click('确认导入')
  expect(ui.dialog.textContent).toContain('团队列表尚未刷新')
  await ui.click('重新刷新团队')
  expect(ui.requests.slice(1)).toEqual([{ route: 'import-confirm', body: { previewToken: 'one-use', reviewed: true, conflict: 'reject' } }])
  expect(ui.onRefresh).toHaveBeenCalledTimes(2)
  expect(ui.dialog.textContent).not.toContain('开始对话')
  expect(ui.dialog.textContent).toContain('检查运行时、权限与成员模式')
})

it.each([
  ['preview not confirmable', { canConfirm: false }],
  ['missing token', { previewToken: '' }],
  ['secret finding', { findings: [{ severity: 'error', code: 'SECRET_FOUND', message: '疑似凭据' }] }],
  ['uncapped permissions', { agents: [{ ...member, permissions: { ...member.permissions, overrides: { edit: 'allow' } } }] }],
  ['external MCP', { agents: [{ ...member, mcpServers: ['external'] }] }],
  ['missing license', { manifest: { ...manifest, license: '' } }],
  ['executable file', { manifest: { ...manifest, artifacts: [{ path: 'tools/run.js', bytes: 2, sha256 }] } }],
  ['unrecognized scope', { manifest: { ...manifest, permissions: { ...manifest.permissions, dataScopes: ['unrestricted'] } } }],
  ['subprocess requested', { manifest: { ...manifest, permissions: { ...manifest.permissions, subprocess: true } } }],
] as const)('blocks unsafe community confirmations: %s', async (_case, patch) => {
  const ui = await mount({ kind: 'community' }, { 'community-search': { items: [item] }, 'community-preview': { ...preview, ...patch } })
  await ui.click('搜索社区')
  await ui.click(`预览 ${item.name}`)
  expect(ui.button('确认导入').disabled).toBe(true)
  expect(ui.dialog.querySelector('input[type="checkbox"]')).toBeNull()
  expect(ui.dialog.textContent).toContain('无法导入')
  expect(ui.requests).toHaveLength(2)
})

it('does not replay a stale confirmation token', async () => {
  const ui = await mount({ kind: 'community' }, {
    'community-search': { items: [item] }, 'community-preview': preview,
    'import-confirm': Response.json({ code: 'IMPORT_PREVIEW_EXPIRED', message: '请重新预览' }, { status: 410 }),
  })
  await ui.click('搜索社区')
  await ui.click(`预览 ${item.name}`)
  await ui.check()
  await ui.click('确认导入')
  expect(ui.dialog.textContent).toContain('IMPORT_PREVIEW_EXPIRED')
  expect(ui.button('确认导入').disabled).toBe(true)
  expect(ui.requests).toHaveLength(3)
  expect(ui.onRefresh).not.toHaveBeenCalled()
  await ui.click('返回修改')
  await ui.click(`预览 ${item.name}`)
  expect(ui.button('确认导入').disabled).toBe(true)
  expect(ui.dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false)
  expect(ui.dialog.textContent).not.toContain('IMPORT_PREVIEW_EXPIRED')
})

it('requires export metadata and privacy review; downloads locally without publishing', async () => {
  const ui = await mount({ kind: 'export', member }, { 'export-bundle': { ...preview, archiveBase64: btoa('PK') } })
  const create = vi.fn(() => 'blob:local')
  const revoke = vi.fn()
  vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = revoke })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  await ui.fill(0, 'lab')
  await ui.fill(1, 'Lab')
  expect(ui.button('预览并检查密钥').disabled).toBe(true)
  await ui.fill(2, '1.0.0')
  expect(ui.button('预览并检查密钥').disabled).toBe(true)
  await ui.fill(3, 'MIT')
  await ui.click('预览并检查密钥')
  expect(ui.button('确认下载').disabled).toBe(true)
  expect(ui.dialog.textContent).toContain('不会自动上传')
  expect(ui.dialog.querySelector('code')?.textContent).toBe(item.path)
  expect(ui.dialog.querySelector('a')?.href).toBe('https://github.com/YangAeronautics/werden-science-community/blob/main/CONTRIBUTING.md')
  await ui.check()
  expect(click).not.toHaveBeenCalled()
  await ui.click('确认下载')
  expect(click).toHaveBeenCalledTimes(1)
  expect(create).toHaveBeenCalledTimes(1)
  expect(ui.requests).toEqual([{ route: 'export-bundle', body: {
    ids: [member.id], publisherId: 'lab', publisherName: 'Lab', version: '1.0.0', license: 'MIT',
  } }])
})

it.each(['history', 'archive'] as const)('requires a separate revision confirmation: %s', async kind => {
  const history = kind === 'history'
  const ui = await mount(history ? { kind, member } : { kind }, {
    revisions: [{ ...member, revision: 1 }, member], list: [member, { ...member, archived: true }],
    [history ? 'rollback' : 'restore']: { ...member, revision: 3 },
  })
  await ui.click(history ? '回滚到修订 1' : `恢复 ${member.name}`)
  expect(ui.dialog.textContent).toContain('生成修订 3')
  expect(ui.requests).toHaveLength(1)
  await ui.click(history ? '确认回滚' : '确认恢复')
  expect(ui.requests).toEqual(history ? [
    { route: 'revisions', body: { id: member.id } },
    { route: 'rollback', body: { id: member.id, expectedRevision: 2, revision: 1 } },
  ] : [
    { route: 'list', body: { includeArchived: true } },
    { route: 'restore', body: { id: member.id, expectedRevision: 2 } },
  ])
  expect(ui.onRefresh).toHaveBeenCalledOnce()
  await ui.click('开始对话')
  expect(ui.onChat).toHaveBeenCalledWith(member.id, undefined, true)
})

it('disallows rollback from a stale local revision', async () => {
  const ui = await mount({ kind: 'history', member }, { revisions: [member, { ...member, revision: 3 }] })
  expect(ui.dialog.textContent).toContain('请刷新团队')
  expect(ui.dialog.textContent).not.toContain('回滚到修订')
  expect(ui.requests).toHaveLength(1)
})

it('only offers eligible role templates and inherits the chosen prompt without silently creating an agent', async () => {
  const ui = await mount({ kind: 'create', draft: { name: '空白', role: '', runtime: 'dsh-native' } }, {}, [
    member, { ...member, id: 'werden-supervisor' }, { ...member, id: 'sub', mode: 'subagent' },
    { ...member, id: 'import', provenance: { permissionsMapped: false } },
  ])
  const select = ui.dialog.querySelector('select')!
  expect([...select.options].map(option => option.value)).toEqual(['', member.id])
  await act(async () => {
    select.value = member.id
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(ui.dialog.querySelector('textarea')?.value).toBe(member.systemPrompt)
  expect(ui.onCreate).not.toHaveBeenCalled()
  await ui.click('确认创建')
  expect(ui.onCreate).toHaveBeenCalledWith({
    templateId: member.id, name: `${member.name} 副本`, role: member.role, prompt: member.systemPrompt, runtime: member.runtime,
  }, expect.any(AbortSignal))
})

it('aborts an unfinished search on unmount without leaving a portal or issuing more requests', async () => {
  const ui = await mount({ kind: 'community' })
  let pending: AbortSignal | undefined
  const search = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
    pending = init.signal!
    pending.addEventListener('abort', () => reject(pending?.reason), { once: true })
  }))
  vi.stubGlobal('fetch', search)
  await ui.click('搜索社区')
  expect(ui.dialog.querySelector('fieldset')?.disabled).toBe(true)
  expect(pending?.aborted).toBe(false)
  await dispose!()
  dispose = undefined
  expect(pending?.aborted).toBe(true)
  expect(search).toHaveBeenCalledOnce()
})
