/**
 * Local code highlighting for post HTML (DESIGN §3.4b / D4).
 *
 * Bundles highlight.js core + an explicit language set (no CDN, no eval).
 * Input is always the `textContent` of a `pre > code` node after DOMPurify;
 * highlight.js escapes its output and only emits `span.hljs-*`.
 */
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import cpp from 'highlight.js/lib/languages/cpp'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import go from 'highlight.js/lib/languages/go'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import latex from 'highlight.js/lib/languages/latex'
import markdown from 'highlight.js/lib/languages/markdown'
import plaintext from 'highlight.js/lib/languages/plaintext'
import python from 'highlight.js/lib/languages/python'
import r from 'highlight.js/lib/languages/r'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

/** Feature flag: set to false to fall back to plain code blocks without touching sanitizing. */
export const FORUM_HIGHLIGHT = true
export const FORUM_HIGHLIGHT_MAX_CHARS = 20_000

const LANGUAGES = {
  bash, cpp, css, diff, go, java, javascript, json, latex, markdown, plaintext, python, r, rust, sql, typescript, xml, yaml,
} as const

let registered = false
function registerLanguages(): void {
  if (registered) return
  for (const [name, language] of Object.entries(LANGUAGES)) hljs.registerLanguage(name, language)
  registered = true
}

const LANGUAGE_ALIASES: Readonly<Record<string, string>> = {
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  yml: 'yaml',
  md: 'markdown',
  html: 'xml',
  svg: 'xml',
  tex: 'latex',
  c: 'cpp',
  'c++': 'cpp',
  hpp: 'cpp',
  rs: 'rust',
  golang: 'go',
  text: 'plaintext',
  txt: 'plaintext',
}

/** Registered language id for a `language-*` class token, or null when unsupported. */
export function resolveForumLanguage(className: string): string | null {
  const match = /^language-([a-z0-9+#.-]+)$/i.exec(className)
  if (match === null) return null
  registerLanguages()
  const raw = (match[1] ?? '').toLowerCase()
  const candidate = LANGUAGE_ALIASES[raw] ?? raw
  return hljs.getLanguage(candidate) === undefined ? null : candidate
}

/**
 * Highlight every `pre > code` inside an inert document fragment. Safe to call
 * repeatedly: already highlighted or too-long blocks are skipped.
 */
export function highlightForumCodeBlocks(root: ParentNode): void {
  if (!FORUM_HIGHLIGHT) return
  registerLanguages()
  for (const code of Array.from(root.querySelectorAll('pre > code'))) {
    if (code.classList.contains('hljs')) {
      // Re-sanitizing already highlighted HTML keeps the spans; restore the marker only.
      if (code.getAttribute('data-highlighted') === null) code.setAttribute('data-highlighted', 'yes')
      continue
    }
    if (code.getAttribute('data-highlighted') !== null) continue
    const text = code.textContent ?? ''
    const languageClass = Array.from(code.classList).find(token => /^language-/i.test(token)) ?? ''
    const language = resolveForumLanguage(languageClass)
    if (language === null || text.trim() === '' || text.length > FORUM_HIGHLIGHT_MAX_CHARS) {
      code.setAttribute('data-highlighted', 'no')
      continue
    }
    try {
      const { value } = hljs.highlight(text, { language, ignoreIllegals: true })
      code.innerHTML = value
      code.classList.add('hljs')
      code.setAttribute('data-highlighted', 'yes')
    } catch {
      // Never let a malformed block break rendering: fall back to plain text.
      code.setAttribute('data-highlighted', 'no')
    }
  }
}
