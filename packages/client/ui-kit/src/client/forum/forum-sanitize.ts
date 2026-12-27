/**
 * The single sanitizing exit for Flarum `contentHtml` (DESIGN §3).
 *
 * Flow: DOMPurify whitelist -> inert DOM post-processing (links, images,
 * class names) -> a second DOMPurify pass as defence in depth. No script is
 * executed, no remote script/style is loaded, and no external image outside
 * the two whitelisted hosts is fetched.
 */
import createDOMPurify from 'dompurify'
import { highlightForumCodeBlocks } from './forum-highlight.ts'

const MAX_HTML_LENGTH = 200_000
const FORUM_ORIGIN = 'https://community.werdenai.com'
const TWEMOJI_PATH = /^\/gh\/jdecked\/twemoji@[^/]+\/assets\/[a-z0-9/_.-]+\.(svg|png)$/i
const LOCAL_IMAGE_PATH = /\.(png|jpe?g|webp|gif|avif)$/i

export const FORUM_ALLOWED_TAGS: readonly string[] = [
  'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins', 'mark', 'small', 'sub', 'sup',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'a', 'code', 'pre', 'kbd', 'samp',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'details', 'summary', 'figure', 'figcaption', 'img', 'span',
]

export const FORUM_ALLOWED_ATTR: readonly string[] = [
  'href', 'title', 'target', 'rel',
  'src', 'alt', 'width', 'height', 'loading', 'decoding', 'referrerpolicy',
  'class',
  'colspan', 'rowspan', 'scope', 'start', 'open', 'datetime', 'cite',
]

const FORUM_PURIFY_CONFIG = {
  ALLOWED_TAGS: [...FORUM_ALLOWED_TAGS],
  ALLOWED_ATTR: [...FORUM_ALLOWED_ATTR],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  ALLOW_UNKNOWN_PROTOCOLS: false,
  RETURN_TRUSTED_TYPE: false,
  // No custom ALLOWED_URI_REGEXP: DOMPurify also runs it against plain attribute
  // VALUES (target="_blank", loading="lazy", rel=...), so a URL-only regex would
  // drop them. The default already rejects javascript:/vbscript:; cleanAnchors and
  // cleanImages below then enforce the exact http(s)/mailto/two-host policy.
}

export interface ForumSanitizeResult {
  readonly html: string | null
  readonly tooLarge: boolean
  readonly blockedImages: number
}

type Purifier = { sanitize: (input: string, config: unknown) => string }

let purifier: Purifier | null = null
function getPurifier(): Purifier | null {
  if (typeof window === 'undefined') return null
  if (purifier === null) {
    const factory = createDOMPurify as unknown as (root: Window) => Purifier
    purifier = typeof factory === 'function' ? factory(window) : (createDOMPurify as unknown as Purifier)
  }
  return purifier
}

function parseHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value, FORUM_ORIGIN)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

/** Twemoji assets are the only jsDelivr path we ever fetch. */
export function isAllowedForumImageUrl(raw: string): boolean {
  // Reject path traversal before URL parsing normalizes it away.
  let rawPath = raw
  try {
    rawPath = decodeURIComponent(raw)
  } catch {
    return false
  }
  if (rawPath.includes('..') || rawPath.includes('\\')) return false
  const url = parseHttpUrl(raw)
  if (url === null || url.protocol !== 'https:') return false
  if (url.hostname === 'community.werdenai.com') {
    return LOCAL_IMAGE_PATH.test(url.pathname)
  }
  if (url.hostname === 'cdn.jsdelivr.net') {
    let pathname = url.pathname
    try {
      pathname = decodeURIComponent(url.pathname)
    } catch {
      return false
    }
    if (pathname.includes('..') || pathname.includes('\\')) return false
    return TWEMOJI_PATH.test(pathname)
  }
  return false
}

function allowedClassTokens(raw: string): string[] {
  return raw.split(/\s+/).filter((token) => (
    token === 'emoji'
    || token === 'post-mention'
    || token === 'forum-image-blocked'
    || /^language-[a-z0-9+#.-]+$/i.test(token)
    || /^hljs(?:-[a-z0-9_-]+)?$/i.test(token)
  ))
}

function cleanClasses(root: Element): void {
  for (const element of Array.from(root.querySelectorAll('[class]'))) {
    const kept = allowedClassTokens(element.getAttribute('class') ?? '')
    if (kept.length === 0) element.removeAttribute('class')
    else element.setAttribute('class', kept.join(' '))
  }
}

function cleanAnchors(root: Element): void {
  for (const anchor of Array.from(root.querySelectorAll('a'))) {
    const href = anchor.getAttribute('href')
    if (href === null || href.trim() === '') {
      anchor.removeAttribute('href')
      anchor.removeAttribute('target')
      anchor.removeAttribute('rel')
      continue
    }
    const trimmed = href.trim()
    if (/^mailto:/i.test(trimmed)) {
      anchor.setAttribute('href', trimmed)
      anchor.removeAttribute('target')
      anchor.removeAttribute('rel')
      continue
    }
    const url = parseHttpUrl(trimmed)
    if (url === null) {
      // De-link dangerous schemes (javascript:, data:, vbscript:, file:, blob:) but keep the text.
      anchor.removeAttribute('href')
      anchor.removeAttribute('target')
      anchor.removeAttribute('rel')
      continue
    }
    anchor.setAttribute('href', url.toString())
    if (url.hostname === 'community.werdenai.com') {
      anchor.removeAttribute('target')
      anchor.removeAttribute('rel')
    } else {
      anchor.setAttribute('target', '_blank')
      anchor.setAttribute('rel', 'noopener noreferrer nofollow ugc')
    }
    anchor.removeAttribute('download')
  }
}

function cleanImages(root: Element, doc: Document): number {
  let blocked = 0
  for (const image of Array.from(root.querySelectorAll('img'))) {
    const src = image.getAttribute('src')
    const parsed = src === null ? null : parseHttpUrl(src)
    if (parsed !== null && isAllowedForumImageUrl(src as string)) {
      image.setAttribute('src', parsed.toString())
      image.setAttribute('loading', 'lazy')
      image.setAttribute('decoding', 'async')
      image.setAttribute('referrerpolicy', 'no-referrer')
      image.removeAttribute('srcset')
      image.removeAttribute('sizes')
      continue
    }
    blocked += 1
    const replacement = doc.createElement('span')
    replacement.setAttribute('class', 'forum-image-blocked')
    const url = src === null ? null : parseHttpUrl(src)
    if (url === null) {
      replacement.textContent = '（图片已阻止加载）'
    } else {
      const link = doc.createElement('a')
      link.setAttribute('href', url.toString())
      link.setAttribute('target', '_blank')
      link.setAttribute('rel', 'noopener noreferrer nofollow ugc')
      link.textContent = `原图链接：${url.hostname}`
      replacement.appendChild(link)
    }
    image.replaceWith(replacement)
  }
  return blocked
}

/**
 * Sanitize one post's `contentHtml`. Returns `html: null` with `tooLarge: true`
 * when the payload is beyond the render budget (the UI shows a link hint).
 */
export function sanitizeForumHtml(input: string | null | undefined): ForumSanitizeResult {
  if (typeof input !== 'string' || input.trim() === '') return { html: '', tooLarge: false, blockedImages: 0 }
  if (input.length > MAX_HTML_LENGTH) return { html: null, tooLarge: true, blockedImages: 0 }
  const purify = getPurifier()
  if (purify === null || typeof DOMParser === 'undefined') return { html: null, tooLarge: false, blockedImages: 0 }

  const first = purify.sanitize(input, FORUM_PURIFY_CONFIG)
  const doc = new DOMParser().parseFromString(`<div id="forum-root">${first}</div>`, 'text/html')
  const root = doc.getElementById('forum-root')
  if (root === null) return { html: '', tooLarge: false, blockedImages: 0 }
  cleanClasses(root)
  cleanAnchors(root)
  const blockedImages = cleanImages(root, doc)
  // D4: after sanitizing, colour `pre > code` with the locally bundled highlight.js.
  // highlight.js only reads textContent and emits escaped `span.hljs-*`.
  highlightForumCodeBlocks(root)
  // Defence in depth: `data-highlighted` is the only data attribute added after the first pass.
  const second = purify.sanitize(root.innerHTML, { ...FORUM_PURIFY_CONFIG, ADD_ATTR: ['data-highlighted'] })
  return { html: second, tooLarge: false, blockedImages }
}

/** Plain-text summary of sanitized HTML (for tests / accessible labels). */
export function forumHtmlToText(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}
