import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { findMathRanges } from '../src/client/registry/lib/markdown-source.ts'
import { MarkdownView } from '../src/client/registry/ui/markdown-view.tsx'

describe('markdown math delimiters', () => {
  it('keeps dollar math and also recognizes \\( \\) and \\[ \\]', () => {
    const view = (source: string) => findMathRanges(source).map(({ tex, display }) => ({ tex, display }))
    expect(view('能量 $E=mc^2$ 守恒')).toEqual([{ tex: 'E=mc^2', display: false }])
    expect(view('$$\nE=mc^2\n$$')).toEqual([{ tex: '\nE=mc^2\n', display: true }])
    expect(view('偏角 \\(\\theta_0\\) 后')).toEqual([{ tex: '\\theta_0', display: false }])
    expect(view('\\[\n\\frac{1}{2}\n\\]')).toEqual([{ tex: '\n\\frac{1}{2}\n', display: true }])
    expect(view('行内 \\(a_b\\) 与 $$c_d$$')).toEqual([
      { tex: 'a_b', display: false },
      { tex: 'c_d', display: true },
    ])
    expect(view('\\\\(not math\\\\)')).toEqual([])
    expect(view('未闭合 \\(x')).toEqual([])
  })

  it('renders LaTeX delimiters as math instead of letting Markdown eat the backslashes', () => {
    const html = renderToStaticMarkup(createElement(MarkdownView, {
      source: [
        '从竖直方向偏开 \\(30^\\circ\\) 后释放。',
        '',
        '\\[T=2\\pi\\sqrt{L/g}\\]',
        '',
        '相对偏差 $g_{\\mathrm{est}}$。',
        '',
        '```',
        '\\(not a formula\\)',
        '```',
      ].join('\n'),
    }))
    expect(html).toContain('aria-label="行内公式 30^\\circ"')
    expect(html).toContain('aria-label="块级公式 T=2\\pi\\sqrt{L/g}"')
    expect(html).toContain('data-math-display="1"')
    expect(html).toContain('aria-label="行内公式 g_{\\mathrm{est}}"')
    expect(html).not.toContain('<em>')
    expect(html).toContain('\\(not a formula\\)')
    const code = html.slice(html.lastIndexOf('<code>'))
    expect(code).not.toContain('data-slot="math-tex"')
  })
})
