// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { ResearchAgentHub, type HubAgent } from '../src/client/registry/blocks/agent-ui/research-workbench/research-agent-hub.tsx'

const agent = (patch: Partial<HubAgent> & Pick<HubAgent, 'id' | 'name' | 'role'>): HubAgent => ({
  kind: 'builtin',
  runtime: 'dsh-native',
  prompt: '职责',
  skills: [],
  plugins: [],
  permissions: {},
  revision: 1,
  ...patch,
})

it('draws a parent and its children as one roster card and leaves supervisor children top-level', async () => {
  const previousAct = globalThis.IS_REACT_ACT_ENVIRONMENT
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const surface = document.createElement('div')
  document.body.append(surface)
  const root = createRoot(surface)
  const selected: string[] = []
  try {
    await act(async () => {
      root.render(createElement(ResearchAgentHub, {
        agents: [
          agent({ id: 'werden-supervisor', name: '小准 · 课题总控', role: '课题统筹' }),
          agent({ id: 'werden-literature', name: '文献情报分身', role: '文献检索', parentId: 'werden-supervisor' }),
          agent({ id: 'werden-math', name: '数学研究分身', role: '数学推演、反例构造与形式化证明总控', parentId: 'werden-supervisor' }),
          agent({ id: 'werden-math-explorer', name: '数学证明探索者', role: '开放方向探索、白板沉淀与草图构造', parentId: 'werden-math' }),
          agent({ id: 'werden-math-referee', name: '数学独立审稿人', role: '逐行逻辑复核与两轮淘汰裁决', parentId: 'werden-math' }),
        ],
        selectedId: 'werden-math',
        onSelect: id => { selected.push(id) },
        runtimes: [],
        skills: [],
        plugins: [],
        onChange: () => undefined,
        onSave: () => undefined,
        hideHeader: true,
      }))
    })
    const family = surface.querySelector('[data-slot="agent-family"]')
    expect(family).toBeTruthy()
    const header = family?.querySelector(':scope > button')
    expect(header?.textContent).toContain('数学研究分身')
    expect(header?.closest('[data-slot="agent-family-branch"]')).toBeNull()
    const branches = [...family!.querySelectorAll('[data-slot="agent-family-branch"]')]
    expect(branches.map(branch => branch.textContent)).toEqual([
      expect.stringContaining('数学证明探索者'),
      expect.stringContaining('数学独立审稿人'),
    ])
    expect(branches.every(branch => branch.querySelector('path'))).toBe(true)
    expect(family?.textContent).not.toContain('文献情报分身')
    expect(surface.textContent).toContain('文献情报分身')
    const child = [...family!.querySelectorAll('button')].find(button => button.textContent?.includes('数学证明探索者'))
    expect(child).toBeTruthy()
    await act(async () => child!.click())
    expect(selected).toEqual(['werden-math-explorer'])
  } finally {
    await act(async () => root.unmount())
    surface.remove()
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousAct
  }
})
