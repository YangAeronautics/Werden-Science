// @vitest-environment jsdom
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { ModelPicker } from '../src/client/registry/blocks/agent-ui/research-workbench/model-settings.tsx'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: ReturnType<typeof createRoot>[] = []
afterEach(() => {
  act(() => roots.splice(0).forEach(root => root.unmount()))
  document.body.innerHTML = ''
})

it('returns the provider-scoped model key when two providers reuse the same model id', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  const selected = vi.fn()
  const models = [
    { id: 'deepseek-flash', selectionKey: JSON.stringify(['deepseek-account', 'deepseek-flash']), provider: 'deepseek-account', providerName: 'DeepSeek 账号', name: 'DeepSeek-Chat', label: 'DeepSeek 账号 · DeepSeek-Chat' },
    { id: 'deepseek-flash', selectionKey: JSON.stringify(['deepseek-official', 'deepseek-flash']), provider: 'deepseek-official', providerName: 'DeepSeek', name: 'DeepSeek-Chat', label: 'DeepSeek · DeepSeek-Chat' },
  ]
  await act(async () => root.render(createElement(ModelPicker, { models, value: '', onSelect: selected })))
  const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')
  expect(trigger).not.toBeNull()
  await act(async () => trigger?.click())
  const option = [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find(button => button.textContent?.includes('DeepSeek-Chat') && button.closest('[data-slot="model-picker"]'))
  expect(option).toBeDefined()
  await act(async () => option?.click())
  // First matching provider row is the account provider; its id must retain provider identity.
  expect(selected).toHaveBeenCalledWith(JSON.stringify(['deepseek-account', 'deepseek-flash']))
})

it('keeps the selected provider-scoped model as the visible value', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  const models = [{ id: 'deepseek-reasoner', selectionKey: JSON.stringify(['deepseek-official', 'deepseek-reasoner']), provider: 'deepseek-official', providerName: 'DeepSeek', name: 'DeepSeek-Reasoner', label: 'DeepSeek · DeepSeek-Reasoner' }]
  function Harness() {
    const [value, setValue] = useState('')
    return createElement(ModelPicker, { models, value, onSelect: setValue })
  }
  await act(async () => root.render(createElement(Harness)))
  await act(async () => host.querySelector<HTMLButtonElement>('[role="combobox"]')?.click())
  const option = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('DeepSeek-Reasoner'))
  await act(async () => option?.click())
  expect(host.querySelector('[role="combobox"]')?.textContent).toContain('DeepSeek · DeepSeek-Reasoner')
})
