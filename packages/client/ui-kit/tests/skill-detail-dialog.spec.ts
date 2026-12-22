// @vitest-environment jsdom
import { act, createElement } from 'react'
import type * as React from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { SkillDetailDialog } from '../src/client/registry/blocks/agent-ui/research-workbench/skill-detail-dialog.tsx'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const files = [
  { path: 'SKILL.md', size: 120 },
  { path: 'references/curves.md', size: 900 },
  { path: 'scripts/plot.py', size: 40 },
]

async function mount(props: Partial<React.ComponentProps<typeof SkillDetailDialog>> = {}) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const onActivePathChange = vi.fn()
  const onEnabledChange = vi.fn()
  await act(async () => {
    root.render(createElement(SkillDetailDialog, {
      open: true, onOpenChange: vi.fn(), name: 'figures', group: 'figures',
      description: '出版级科研图', meta: { license: 'MIT', author: 'Synthetic Sciences' },
      files, activePath: 'intro', onActivePathChange, content: null,
      enabled: false, onEnabledChange, ...props,
    }))
  })
  return { container: document.body, root, onActivePathChange, onEnabledChange }
}

it('shows the intro, browses the file tree and toggles mounting', async () => {
  const view = await mount()
  expect(view.container.textContent).toContain('简介')
  expect(view.container.textContent).toContain('出版级科研图')
  expect(view.container.textContent).toContain('Synthetic Sciences')
  expect(view.container.querySelector('[aria-label="关闭技能详情"]')).toBeTruthy()
  const button = [...view.container.querySelectorAll('button')].find(item => item.textContent?.includes('curves.md'))
  expect(button).toBeTruthy()
  await act(async () => { button!.click() })
  expect(view.onActivePathChange).toHaveBeenCalledWith('references/curves.md')
  const toggle = view.container.querySelector('[role="switch"]') as HTMLElement
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  await act(async () => { toggle.click() })
  expect(view.onEnabledChange).toHaveBeenCalledWith(true)
  await act(async () => { view.root.unmount() })
})

it('locks a preset-level default and renders file text when selected', async () => {
  const view = await mount({ defaultMounted: true, activePath: 'SKILL.md', content: '# Figures\nA figure is an argument.' })
  const toggle = view.container.querySelector('[role="switch"]') as HTMLElement
  expect(toggle.hasAttribute('disabled') || toggle.getAttribute('aria-disabled') === 'true').toBe(true)
  expect(view.container.textContent).toContain('A figure is an argument.')
  expect(view.container.textContent).toContain('预设默认随挂')
  await act(async () => { view.root.unmount() })
})

it('falls back gracefully when a skill has no description or metadata', async () => {
  const view = await mount({ description: undefined, meta: undefined })
  expect(view.container.textContent).toContain('这个技能没有写描述。')
  expect(view.container.textContent).toContain('简介')
  expect(view.container.textContent).not.toContain('作者')
  await act(async () => { view.root.unmount() })
})
