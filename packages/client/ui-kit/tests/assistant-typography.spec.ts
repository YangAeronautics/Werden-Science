import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'postcss'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { MarkdownView } from '../src/client/registry/ui/markdown-view.tsx'

const tokensCss = readFileSync(resolve(import.meta.dirname, '../src/client/werden-tokens.css'), 'utf8')

describe('assistant conversation typography', () => {
  it('prefers system fonts even when only a Black face of a local family is installed', () => {
    const fonts = new Map<string, string>()
    parse(tokensCss).walkRules('[data-werden-ui]', rule => {
      rule.walkDecls(/^--font-/, declaration => {
        fonts.set(declaration.prop, declaration.value)
      })
    })
    expect(fonts.get('--font-ui-sans')).toBe('var(--font-sans-cjk)')
    expect(fonts.get('--font-sans-cjk')).toMatch(/^system-ui,/)
    expect(fonts.get('--font-mono-cjk')).toMatch(/^ui-monospace,/)
    for (const name of ['--font-sans-cjk', '--font-mono-cjk']) {
      expect(fonts.get(name)).toContain('Microsoft YaHei UI')
      expect(fonts.get(name)).not.toContain('HarmonyOS Sans SC')
    }
  })

  it('resets conversation prose to regular weight while preserving semantic emphasis', () => {
    expect(tokensCss).toContain('[data-werden-ui] [data-slot="message-content"]')
    expect(tokensCss).toContain('[data-werden-ui] [data-slot="markdown-view-body"]')
    expect(tokensCss).toMatch(/data-slot="message-content"[\s\S]*?font-weight: 400;/)
    expect(tokensCss).toMatch(/data-slot="markdown-view-body"[\s\S]*?font-weight: 600;/)
  })

  it('keeps ordinary Markdown paragraphs regular and explicit emphasis semantic', () => {
    const html = renderToStaticMarkup(createElement(MarkdownView, {
      source: '# 标题\n\n普通正文与列表\n\n- 普通条目\n- **强调条目**',
    }))

    expect(html).toContain('<h1')
    expect(html).toContain('<p')
    expect(html).toContain('普通正文与列表')
    expect(html).toContain('<strong')
    expect(html).toContain('强调条目')
  })
})
