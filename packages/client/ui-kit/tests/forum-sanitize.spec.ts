// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  forumHtmlToText,
  isAllowedForumImageUrl,
  sanitizeForumHtml,
} from '../src/client/forum/forum-sanitize.ts'

function rootOf(html: string): HTMLElement {
  const host = document.createElement('div')
  host.innerHTML = html
  return host
}

describe('forum contentHtml sanitizer (DESIGN §3)', () => {
  it('strips the real s9e highlight <script> pair while keeping the code block text', () => {
    const input = [
      '<p>公告</p>',
      '<pre><code class="language-bash">echo "hello forum"</code></pre>',
      '<script async crossorigin data-hljs-style="github" integrity="sha384-x" src="https://cdn.jsdelivr.net/gh/s9e/hljs-loader@1.0.36/loader.min.js"></script>',
      '<script>window.hljsLoader.highlightBlocks([43],[1],["bash"],"github")</script>',
    ].join('')
    const result = sanitizeForumHtml(input)
    expect(result.tooLarge).toBe(false)
    expect(result.html).not.toBeNull()
    const html = result.html ?? ''
    expect(html).not.toContain('<script')
    expect(html).not.toContain('hljs-loader')
    expect(html).not.toContain('onerror')
    const root = rootOf(html)
    expect(root.querySelectorAll('script')).toHaveLength(0)
    const code = root.querySelector('pre > code')
    expect(code?.classList.contains('language-bash')).toBe(true)
    expect(code?.classList.contains('hljs')).toBe(true)
    expect(code?.getAttribute('data-highlighted')).toBe('yes')
    expect(code?.textContent).toBe('echo "hello forum"')
    // D4: locally highlighted with the hljs span structure (post 24 no longer gets a mask).
    expect(code?.querySelector('span.hljs-built_in, span.hljs-keyword, span.hljs-string') ?? null).not.toBeNull()
    expect(html).toContain('hljs-built_in')
  })

  it('highlights code locally with highlight.js and leaves unknown/long/injected blocks plain', () => {
    const python = sanitizeForumHtml('<pre><code class="language-python">def greet(name):\n    return f"hi {name}"</code></pre>').html ?? ''
    expect(python).toContain('hljs-keyword')
    expect(python).toContain('data-highlighted="yes"')

    const alias = sanitizeForumHtml('<pre><code class="language-js">const x = 1</code></pre>').html ?? ''
    expect(alias).toContain('hljs-keyword')
    expect(alias).toContain('hljs-number')

    const unknown = sanitizeForumHtml('<pre><code class="language-unknownlang">x = 1</code></pre>').html ?? ''
    expect(unknown).toContain('data-highlighted="no"')
    expect(unknown).not.toContain('hljs-keyword')
    expect(unknown).not.toContain('class="language-unknownlang hljs"')

    const injected = sanitizeForumHtml('<pre><code class="language-&quot;&gt;&lt;img src=x onerror=alert(1)&gt;">x = 1</code></pre>').html ?? ''
    expect(injected).not.toContain('<img')
    expect(injected).not.toContain('onerror')
    expect(injected).toContain('data-highlighted="no"')

    const longCode = sanitizeForumHtml(`<pre><code class="language-python">${'x = 1\n'.repeat(4000)}</code></pre>`).html ?? ''
    expect(longCode).toContain('data-highlighted="no"')
    expect(longCode).not.toContain('span class="hljs-')

    // Inline code is never highlighted.
    const inline = sanitizeForumHtml('<p><code>const x = 1</code></p>').html ?? ''
    expect(inline).not.toContain('data-highlighted')
    expect(inline).not.toContain('hljs-keyword')

    // Script text inside the code block stays escaped literal text, never executed markup.
    const attack = sanitizeForumHtml('<pre><code class="language-html">&lt;script&gt;alert(1)&lt;/script&gt;</code></pre>').html ?? ''
    expect(attack).toContain('hljs-tag')
    expect(attack).not.toContain('<script>alert(1)</script>')
  })

  it('de-links javascript:/data:/vbscript: URLs but keeps the anchor text', () => {
    for (const href of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'java&#x09;script:alert(1)', 'data:text/html;base64,PHNjcmlwdD4=', 'vbscript:msgbox(1)', 'file:///etc/passwd', 'blob:https://community.werdenai.com/abc']) {
      const result = sanitizeForumHtml(`<p><a href="${href}">点我</a></p>`)
      const anchor = rootOf(result.html ?? '').querySelector('a')
      expect(anchor?.getAttribute('href'), href).toBeNull()
      expect(anchor?.getAttribute('target'), href).toBeNull()
      expect(anchor?.textContent).toBe('点我')
    }
  })

  it('normalizes internal and external links', () => {
    const result = sanitizeForumHtml([
      '<a href="https://community.werdenai.com/d/24">站内</a>',
      '<a href="https://example.org/page">站外</a>',
      '<a href="/t/docs">相对</a>',
      '<a href="mailto:hello@werdenai.com">邮件</a>',
      '<a href="//evil.example/x">协议相对</a>',
    ].join(''))
    const anchors = Array.from(rootOf(result.html ?? '').querySelectorAll('a'))
    expect(anchors).toHaveLength(5)
    const internal = anchors[0]!
    expect(internal.getAttribute('href')).toBe('https://community.werdenai.com/d/24')
    expect(internal.getAttribute('target')).toBeNull()
    expect(internal.getAttribute('rel')).toBeNull()

    const external = anchors[1]!
    expect(external.getAttribute('href')).toBe('https://example.org/page')
    expect(external.getAttribute('target')).toBe('_blank')
    expect(external.getAttribute('rel')).toBe('noopener noreferrer nofollow ugc')

    const relative = anchors[2]!
    expect(relative.getAttribute('href')).toBe('https://community.werdenai.com/t/docs')

    const mail = anchors[3]!
    expect(mail.getAttribute('href')).toBe('mailto:hello@werdenai.com')
    expect(mail.getAttribute('target')).toBeNull()

    // Policy for protocol-relative URLs (DESIGN §3.4): resolve to https and treat as external with safe rel.
    const protocolRelative = anchors[4]!
    expect(protocolRelative.getAttribute('href')).toBe('https://evil.example/x')
    expect(protocolRelative.getAttribute('target')).toBe('_blank')
    expect(protocolRelative.getAttribute('rel')).toBe('noopener noreferrer nofollow ugc')
  })

  it('keeps whitelisted images (twemoji, forum assets) and replaces everything else with a link', () => {
    const result = sanitizeForumHtml([
      '<img class="emoji" alt="😀" src="https://cdn.jsdelivr.net/gh/jdecked/twemoji@16.0.1/assets/svg/1f600.svg">',
      '<img src="https://community.werdenai.com/assets/extensions/werden-science-theme/avatars/v1/256/student.png" alt="头像">',
      '<img src="https://evil.example/a.png" alt="t" onerror="alert(1)">',
      '<img src="https://cdn.jsdelivr.net/npm/evil/x.png">',
      '<img src="https://cdn.jsdelivr.net/gh/jdecked/twemoji@16.0.1/../../x.svg">',
      '<img src="data:image/png;base64,iVBORw0KGgo=">',
    ].join(''))
    expect(result.blockedImages).toBe(4)
    const root = rootOf(result.html ?? '')
    const images = Array.from(root.querySelectorAll('img'))
    expect(images).toHaveLength(2)
    expect(images[0]!.getAttribute('src')).toBe('https://cdn.jsdelivr.net/gh/jdecked/twemoji@16.0.1/assets/svg/1f600.svg')
    expect(images[0]!.getAttribute('loading')).toBe('lazy')
    expect(images[0]!.getAttribute('decoding')).toBe('async')
    expect(images[0]!.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(images[0]!.getAttribute('class')).toBe('emoji')
    expect(images[0]!.getAttribute('onerror')).toBeNull()
    expect(images[1]!.getAttribute('src')).toBe('https://community.werdenai.com/assets/extensions/werden-science-theme/avatars/v1/256/student.png')
    // Blocked images never stay as <img>; they become a plain link labelled with the host.
    expect(result.html).not.toContain('<img src="https://evil.example')
    expect(result.html).not.toContain('<img src="https://cdn.jsdelivr.net/npm')
    const blocked = Array.from(root.querySelectorAll('.forum-image-blocked'))
    expect(blocked).toHaveLength(4)
    expect(blocked[0]!.textContent).toBe('原图链接：evil.example')
    expect(blocked[0]!.querySelector('a')?.getAttribute('rel')).toBe('noopener noreferrer nofollow ugc')
    expect(blocked[1]!.textContent).toBe('原图链接：cdn.jsdelivr.net')
    expect(blocked[2]!.textContent).toBe('原图链接：cdn.jsdelivr.net')
    expect(blocked[3]!.textContent).toBe('（图片已阻止加载）')
  })

  it('accepts only the two whitelisted image hosts', () => {
    expect(isAllowedForumImageUrl('https://community.werdenai.com/assets/x.webp')).toBe(true)
    expect(isAllowedForumImageUrl('https://community.werdenai.com/assets/x.svg')).toBe(false)
    expect(isAllowedForumImageUrl('https://cdn.jsdelivr.net/gh/jdecked/twemoji@16.0.1/assets/svg/1f600.svg')).toBe(true)
    expect(isAllowedForumImageUrl('https://cdn.jsdelivr.net/gh/jdecked/twemoji@16.0.1/assets/svg/../evil.svg')).toBe(false)
    expect(isAllowedForumImageUrl('https://cdn.jsdelivr.net/gh/jdecked/twemoji@16.0.1/assets/svg/x.png?x=1')).toBe(true)
    expect(isAllowedForumImageUrl('http://community.werdenai.com/a.png')).toBe(false)
    expect(isAllowedForumImageUrl('https://cdn.jsdelivr.net/gh/other/repo@1/a.png')).toBe(false)
    expect(isAllowedForumImageUrl('not a url')).toBe(false)
  })

  it('removes dangerous elements, event handlers and inline styles', () => {
    const result = sanitizeForumHtml([
      '<svg onload="alert(1)"><circle/></svg>',
      '<svg><a xlink:href="javascript:alert(1)">x</a></svg>',
      '<math><mtext><table><mglyph><style><!--</style></mglyph></table></mtext></math>',
      '<form action="https://evil.example"><input name="x"><button formaction="javascript:1">提交</button></form>',
      '<iframe src="https://evil.example" srcdoc="<script>alert(1)</script>"></iframe>',
      '<object data="javascript:alert(1)"></object><embed src="https://evil.example/x.swf">',
      '<link rel="stylesheet" href="https://evil.example/x.css"><style>@import url(https://evil.example/x.css);</style>',
      '<meta http-equiv="refresh" content="0;url=javascript:alert(1)"><base href="https://evil.example/">',
      '<div style="background:url(javascript:alert(1))" id="x" data-evil="1">文本</div>',
      '<template><img src="x" onerror="alert(1)"></template>',
      '<!--<img src="x" onerror="alert(1)">-->',
      '<p onclick="alert(1)" class="language-js mention evil">段落</p>',
      '<details open ontoggle="alert(1)"><summary>更多</summary><p>内容</p></details>',
    ].join(''))
    const html = result.html ?? ''
    for (const forbidden of ['<svg', '<math', '<form', '<iframe', '<object', '<embed', '<link', '<style', '<meta', '<base', '<template', 'onerror', 'onclick', 'ontoggle', 'javascript:', 'style=', 'data-evil', 'id="x"']) {
      expect(html, forbidden).not.toContain(forbidden)
    }
    const root = rootOf(html)
    const paragraph = root.querySelector('p')
    expect(paragraph?.getAttribute('class')).toBe('language-js')
    expect(paragraph?.textContent).toBe('段落')
    const details = root.querySelector('details')
    expect(details?.hasAttribute('open')).toBe(true)
    expect(details?.textContent).toContain('内容')
  })

  it('keeps mention classes, language classes and hljs classes only', () => {
    const result = sanitizeForumHtml('<p class="lead mention"><a class="post-mention evil" href="https://community.werdenai.com/u/linxi">@linxi</a><code class="language-python hljs x">x</code><span class="hljs-keyword">def</span></p>')
    const root = rootOf(result.html ?? '')
    expect(root.querySelector('a')?.getAttribute('class')).toBe('post-mention')
    expect(root.querySelector('code')?.getAttribute('class')).toBe('language-python hljs')
    expect(root.querySelector('span')?.getAttribute('class')).toBe('hljs-keyword')
    expect(root.querySelector('p')?.getAttribute('class')).toBeNull()
  })

  it('keeps escaped code text harmless and preserves tables', () => {
    const result = sanitizeForumHtml('<pre><code class="language-html">&lt;script&gt;alert(1)&lt;/script&gt;</code></pre><table><thead><tr><th>a</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>')
    const root = rootOf(result.html ?? '')
    expect(root.querySelectorAll('script')).toHaveLength(0)
    expect(root.querySelector('pre > code')?.textContent).toBe('<script>alert(1)</script>')
    expect(root.querySelector('table th')?.textContent).toBe('a')
    expect(root.querySelector('table td')?.textContent).toBe('1')
  })

  it('is idempotent and handles empty or oversized input', () => {
    const input = '<p>hello <a href="https://example.org">x</a><img src="https://evil.example/a.png"></p>'
    const once = sanitizeForumHtml(input).html ?? ''
    const twice = sanitizeForumHtml(once).html ?? ''
    expect(twice).toBe(once)
    expect(sanitizeForumHtml('')).toEqual({ html: '', tooLarge: false, blockedImages: 0 })
    expect(sanitizeForumHtml(null)).toEqual({ html: '', tooLarge: false, blockedImages: 0 })
    const huge = sanitizeForumHtml(`<p>${'a'.repeat(200_001)}</p>`)
    expect(huge).toEqual({ html: null, tooLarge: true, blockedImages: 0 })
    expect(forumHtmlToText('<p>a <strong>b</strong></p>')).toBe('a b')
  })
})
