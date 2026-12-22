// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { PortalContainerProvider } from '../src/client/registry/ui/portal-container.tsx'
import { TeamEditor } from '../src/client/team-editor.tsx'
import type { Member } from '../src/client/team-model.ts'

it('opens a mounted skill directly in the scoped overlay, browses its file, and leaves no dialog on unmount', async () => {
  const previousAct = globalThis.IS_REACT_ACT_ENVIRONMENT
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const member: Member = {
    id: 'test-member', name: '测试分身', role: '测试', runtime: 'dsh', kind: 'custom', revision: 1,
    skills: ['test-skill'], plugins: [], mcpServers: [], tone: 1, systemPrompt: '测试', isModified: false,
    mode: 'all', model: 'auto', permissions: { default: 'ask', mcp: 'ask', write_werden_dir: 'deny', overrides: {} },
  }
  const catalogRow = { id: 'test-skill', name: '测试技能', description: '技能简介', tags: ['shared'] }
  const payloads: Record<string, unknown> = {
    'agents/list': [member], 'runtimes/probe': [], 'runs/list': [], 'catalog/skills': [catalogRow],
    'catalog/plugins-and-mcps': { items: [] },
    'catalog/skill-files': { ...catalogRow, group: 'shared', files: [{ path: 'SKILL.md', size: 20 }] },
    'catalog/skill-file': { text: '# 测试技能正文' },
  }
  const request = vi.fn(async (url: string) => {
    const route = url.replace('/werden/api/', '')
    if (!(route in payloads)) throw new Error(`Unexpected request: ${route}`)
    return Response.json(payloads[route])
  })
  vi.stubGlobal('fetch', request)
  const surface = document.createElement('div')
  const overlay = document.createElement('div')
  overlay.setAttribute('data-werden-ui', '')
  const portal = overlay.appendChild(document.createElement('div'))
  document.body.append(surface, overlay)
  const root = createRoot(surface)
  try {
    await act(async () => root.render(createElement(PortalContainerProvider, { container: portal },
      createElement(TeamEditor, { onChat: async () => undefined, onMembers: () => undefined }),
    )))
    const chip = [...surface.querySelectorAll('button, span')].find(item => item.textContent?.trim() === '测试技能')
    expect(chip).toBeDefined()
    await act(async () => (chip as HTMLElement).click())
    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog?.parentElement).toBe(portal)
    expect(dialog?.closest('[data-werden-ui]')).toBe(overlay)
    expect(dialog?.textContent).toContain('技能简介')
    expect(surface.textContent).not.toContain('查看完整 SKILL.md')
    const skillFile = [...dialog!.querySelectorAll('button')].find(item => item.textContent?.includes('SKILL.md'))
    expect(skillFile).toBeDefined()
    await act(async () => skillFile!.click())
    expect(dialog?.textContent).toContain('# 测试技能正文')
    expect(request).toHaveBeenCalledWith('/werden/api/catalog/skill-file', expect.objectContaining({
      body: JSON.stringify({ id: 'test-skill', path: 'SKILL.md' }),
    }))
  } finally {
    await act(async () => root.unmount())
    overlay.remove()
    surface.remove()
    vi.unstubAllGlobals()
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousAct
  }
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

it('supports Position Dossier prompt edits, serial auto-save with undo, failure retry, and blank custom agent creation', async () => {
  const previousAct = globalThis.IS_REACT_ACT_ENVIRONMENT
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  const ethos = '# 我们的身份与共同准则\n共同守则\n只有当前可见的工具与技能才可调用；缺少所需能力时说明未完成的检查，不猜测工具名称，不用其他通道绕过权限。'
  let storedBuiltin: Member = {
    id: 'werden-literature',
    name: '文献情报分身',
    role: '文献检索与出处审计',
    runtime: 'dsh-native',
    kind: 'builtin',
    revision: 1,
    skills: [],
    plugins: ['werden-literature'],
    mcpServers: [],
    tone: 2,
    systemPrompt: `${ethos}\n\n## 工作方式\n1. 先写清检索范围。`,
    isModified: false,
    mode: 'all',
    model: 'auto',
    permissions: { default: 'allow', mcp: 'ask', write_werden_dir: 'deny', overrides: {} },
  }
  const membersList: Member[] = [storedBuiltin]
  let failNextSave = false
  const request = vi.fn(async (url: string, init?: RequestInit) => {
    const route = url.replace('/werden/api/', '')
    const body = init?.body ? JSON.parse(String(init.body)) : {}
    if (route === 'agents/list') return Response.json([...membersList])
    if (route === 'runtimes/probe') return Response.json([{ id: 'dsh-native', available: true }])
    if (route === 'runs/list') return Response.json([])
    if (route === 'catalog/skills') return Response.json([])
    if (route === 'catalog/plugins-and-mcps') {
      return Response.json({
        items: [{ id: 'werden-literature', name: '文献检索与解析', kind: 'plugin', status: 'available', hostStatus: 'active' }],
      })
    }
    if (route === 'agents/save') {
      if (failNextSave) {
        failNextSave = false
        return new Response(JSON.stringify({ message: '磁盘忙碌' }), { status: 500 })
      }
      const next: Member = {
        ...body.spec,
        revision: Number(body.expectedRevision) + 1,
        isModified: true,
      }
      const idx = membersList.findIndex(m => m.id === next.id)
      if (idx >= 0) membersList[idx] = next
      else membersList.push(next)
      if (next.id === 'werden-literature') storedBuiltin = next
      return Response.json(next)
    }
    if (route === 'agents/reset-builtin') {
      storedBuiltin = { ...storedBuiltin, revision: Number(body.expectedRevision) + 1, isModified: false, systemPrompt: `${ethos}\n\n## 工作方式\n1. 先写清检索范围。` }
      membersList[0] = storedBuiltin
      return Response.json(storedBuiltin)
    }
    throw new Error(`Unexpected route: ${route}`)
  })
  vi.stubGlobal('fetch', request)
  const surface = document.createElement('div')
  const overlay = document.createElement('div')
  overlay.setAttribute('data-werden-ui', '')
  const portal = overlay.appendChild(document.createElement('div'))
  document.body.append(surface, overlay)
  const root = createRoot(surface)
  try {
    await act(async () => {
      root.render(
        createElement(
          PortalContainerProvider,
          { container: portal },
          createElement(TeamEditor, { onChat: async () => undefined, onMembers: () => undefined }),
        ),
      )
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })

    // Paper shows specialist role clauses without leaking WERDEN_TEAM_ETHOS header onto the sheet
    expect(surface.textContent).toContain('文献情报分身')
    expect(surface.textContent).toContain('先写清检索范围。')
    expect(surface.textContent).not.toContain('我们的身份与共同准则')
    expect(surface.textContent).toContain('文献检索与解析')
    expect(surface.textContent).toContain('插件 · 就绪')

    // The insertable-clause column is gone. Editing a clause still debounces a save and keeps the team ethos.
    expect(surface.textContent).not.toContain('可插入条款')
    expect(surface.textContent).not.toContain('出处铁律')
    const clause = surface.querySelector<HTMLElement>('[aria-label="第 1 条工作准则"]')
    expect(clause).toBeTruthy()
    await act(async () => clause!.click())
    const area = surface.querySelector<HTMLTextAreaElement>('textarea[aria-label="第 1 条工作准则"]')
    expect(area).toBeTruthy()
    const rewritten = '先写清检索范围，并记下日期。'
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(area, rewritten)
      area!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(650)
    })
    expect(storedBuiltin.systemPrompt).toContain('# 我们的身份与共同准则')
    expect(storedBuiltin.systemPrompt).toContain(rewritten)
    expect(storedBuiltin.systemPrompt).not.toContain('## 出处铁律')
    expect(surface.querySelector('footer')?.getAttribute('data-state')).toBe('saved')

    // Undo within 6.5s resets untouched builtin back to unmodified state
    const undoBtn = [...surface.querySelectorAll('footer button')].find(b => b.textContent?.trim() === '撤销')
    expect(undoBtn).toBeDefined()
    await act(async () => undoBtn!.click())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20)
    })
    expect(storedBuiltin.isModified).toBe(false)
    expect(surface.querySelector('footer')?.getAttribute('data-state')).toBe('undone')

    // Failed save keeps content on the page and recovers on retry
    failNextSave = true
    const restrictBtn = [...surface.querySelectorAll('button')].find(b => b.textContent?.trim() === '只读')
    expect(restrictBtn).toBeDefined()
    await act(async () => restrictBtn!.click())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    expect(surface.querySelector('footer')?.getAttribute('data-state')).toBe('failed')
    const retryBtn = [...surface.querySelectorAll('footer button')].find(b => b.textContent?.trim() === '重试')
    expect(retryBtn).toBeDefined()
    await act(async () => retryBtn!.click())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    expect(surface.querySelector('footer')?.getAttribute('data-state')).toBe('saved')
    expect(storedBuiltin.permissions.overrides['werden-literature']).toBe('restrict')

    // The creation form is a local draft; cancel must leave the roster unchanged.
    const createBtn = [...surface.querySelectorAll('button')].find(b => b.textContent?.includes('自建智能体'))
    expect(createBtn).toBeDefined()
    await act(async () => createBtn!.click())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20)
    })
    expect(document.querySelector('[role="dialog"]')).toBeTruthy()
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('系统指令')
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('确认创建')
    expect(membersList).toHaveLength(1)
    const cancel = [...document.querySelectorAll('[role="dialog"] button')].find(button => button.textContent?.trim() === '取消')
    expect(cancel).toBeDefined()
    await act(async () => (cancel as HTMLElement).click())
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(membersList).toHaveLength(1)
    expect(surface.textContent).not.toContain('分享智能体包')

    await act(async () => createBtn!.click())
    const createDialog = portal.querySelector('[role="dialog"]')!
    const confirm = [...createDialog.querySelectorAll('button')].find(button => button.textContent === '确认创建')!
    expect(confirm.disabled).toBe(true)
    const role = createDialog.querySelectorAll('input')[1]!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(role, '核查证据')
      role.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(confirm.disabled).toBe(false)
    await act(async () => confirm.click())
    expect(portal.querySelector('[role="dialog"]')).toBeNull()
    expect(membersList).toHaveLength(2)
    expect(membersList[1]).toMatchObject({
      name: '新智能体', role: '核查证据', kind: 'custom', runtime: 'dsh-native', revision: 1, systemPrompt: '',
      permissions: { default: 'ask', mcp: 'ask', write_werden_dir: 'deny', overrides: {} },
    })
    expect(surface.textContent).toContain('分享智能体包')
  } finally {
    await act(async () => root.unmount())
    overlay.remove()
    surface.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousAct
  }
})
