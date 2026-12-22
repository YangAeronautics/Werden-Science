// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DocumentPreview } from '../src/client/registry/blocks/agent-ui/research-workbench/document-preview.tsx'
import { fileAddress } from '../src/client/registry/blocks/agent-ui/research-workbench/document-source.ts'

let mount: HTMLElement
let root: ReturnType<typeof createRoot>
const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
beforeEach(() => {
  env.IS_REACT_ACT_ENVIRONMENT = true
  mount = document.createElement('div')
  document.body.append(mount)
  root = createRoot(mount)
})
afterEach(async () => {
  await act(async () => root.unmount())
  mount.remove()
  delete env.IS_REACT_ACT_ENVIRONMENT
  vi.unstubAllGlobals()
})

it('renders only local raster assets and safe table markup from an opened document', async () => {
  const doc = fileAddress('library/derived/paper/parse/revision/full.md')
  const text = [
    '# Test PDF',
    '![Figure](figures/fig.jpg)',
    '![External](https://example.com/hidden.png)',
    '![Private](%2e%2e/private.png)',
    '![Active](figures/active.svg)',
    '',
    '<table onclick="alert(1)"><tr><th colspan="2">Result</th></tr><tr><td>12.3</td><td><img src="figures/cell.png" alt="Cell"><script>run()</script></td></tr></table>',
  ].join('\n')
  const aborted: AbortSignal[] = []
  const reader = {
    stat: vi.fn(async () => ({ kind: 'file' as const, path: 'full.md' })),
    readText: vi.fn(async (_address: string, offset: number) => ({
      offset,
      text: offset === 1 ? text.split('\n').slice(0, 5).join('\n') : text.split('\n').slice(5).join('\n'),
      version: 'v1', eof: offset !== 1,
    })),
    readBytes: vi.fn(async (_address: string, signal: AbortSignal) => {
      aborted.push(signal)
      return { version: 'v1', data: new Uint8Array([1]) }
    }),
  }
  const makeUrl = vi.fn(() => 'blob:preview')
  const releaseUrl = vi.fn()
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = makeUrl
    static override revokeObjectURL = releaseUrl
  })
  await act(async () => root.render(createElement(DocumentPreview, { address: doc, reader })))
  expect(mount.querySelector('table')).toBeNull()
  const loadMore = Array.from(mount.querySelectorAll('button')).find(button => button.textContent === '加载更多')
  expect(loadMore).toBeDefined()
  await act(async () => loadMore?.click())
  expect(reader.readText.mock.calls.map(([, offset]) => offset)).toEqual([1, 6])
  expect(mount.querySelector('th')?.textContent).toBe('Result')
  expect(mount.querySelector('th')?.getAttribute('colspan')).toBe('2')
  expect(mount.querySelector('tr:nth-child(2) td')?.textContent).toBe('12.3')
  expect(mount.querySelector('[onclick], script, iframe')).toBeNull()
  const images = Array.from(mount.querySelectorAll('img'))
  expect(images.map(image => image.alt)).toEqual(['Figure', 'Cell'])
  expect(images.map(image => image.getAttribute('src'))).toEqual(['blob:preview', 'blob:preview'])
  expect(reader.readBytes.mock.calls.map(([address]) => address)).toEqual([
    fileAddress('library/derived/paper/parse/revision/figures/fig.jpg'),
    fileAddress('library/derived/paper/parse/revision/figures/cell.png'),
  ])
  await act(async () => root.render(null))
  expect(releaseUrl).toHaveBeenCalledTimes(2)
  expect(aborted.every(signal => signal.aborted)).toBe(true)
})
