/**
 * Werden Science — UI/UX 审查增强库（参考 nextlevelbuilder/ui-ux-pro-max-skill 的 10 类优先级检查）。
 *
 * 覆盖可自动化的高优先级条目：
 *  - Accessibility: WCAG AA 文本对比度（4.5:1 / 大号文字 3:1）、图标按钮可访问名称、表单标签、图片 alt、模态焦点（由脚本按键探测）
 *  - Touch & Interaction: Web 24×24 CSS px 指针目标（含 WCAG 2.5.8 间距例外）
 *  - Style: 禁止把 Emoji 当作结构性图标
 *  - Typography: 正文最小字号与行高基线
 *
 * 说明：`auditA11yInPage` 会被 Playwright 序列化后在浏览器上下文执行，因此保持自包含、不引用外部模块变量。
 */

export function parseCssColor(input) {
  if (!input) return null
  const s = String(input).trim().toLowerCase()
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
  let m = s.match(/^rgba?\(\s*([\d.]+)(?:\s*,\s*|\s+)([\d.]+)(?:\s*,\s*|\s+)([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/)
  if (m) {
    const a = m[4] ? (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])) : 1
    return { r: +m[1] / 255, g: +m[2] / 255, b: +m[3] / 255, a }
  }
  m = s.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\)$/)
  if (m) {
    const a = m[4] ? (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])) : 1
    return { r: +m[1], g: +m[2], b: +m[3], a }
  }
  m = s.match(/^oklch\(\s*([\d.]+%?)\s+([\d.]+%?)\s+([\d.]+)(?:deg|rad|turn)?(?:\s*\/\s*([\d.]+%?))?\s*\)$/)
  if (m) {
    const L = m[1].endsWith('%') ? parseFloat(m[1]) / 100 : parseFloat(m[1])
    const C = m[2].endsWith('%') ? parseFloat(m[2]) / 100 : parseFloat(m[2])
    const H = parseFloat(m[3]) * Math.PI / 180
    const a = m[4] ? (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])) : 1
    const ca = C * Math.cos(H), cb = C * Math.sin(H)
    const l_ = L + 0.3963377774 * ca + 0.2158037573 * cb
    const m_ = L - 0.1055613458 * ca - 0.0638541728 * cb
    const s_ = L - 0.0894841775 * ca - 1.291485548 * cb
    const l = l_ ** 3, mm = m_ ** 3, ss = s_ ** 3
    const lin = [
      4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * ss,
      -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * ss,
      -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * ss,
    ]
    const gamma = v => {
      const x = Math.max(0, Math.min(1, v))
      return x <= 0.0031308 ? 12.92 * x : 1.055 * (x ** (1 / 2.4)) - 0.055
    }
    const [r, g, b] = lin.map(gamma)
    return { r, g, b, a }
  }
  m = s.match(/^oklab\(\s*([-+]?[\d.]+%?)\s+([-+]?[\d.]+%?)\s+([-+]?[\d.]+%?)(?:\s*\/\s*([\d.]+%?))?\s*\)$/)
  if (m) {
    const L = m[1].endsWith('%') ? parseFloat(m[1]) / 100 : parseFloat(m[1])
    const ca = m[2].endsWith('%') ? (parseFloat(m[2]) / 100) * 0.4 : parseFloat(m[2])
    const cb = m[3].endsWith('%') ? (parseFloat(m[3]) / 100) * 0.4 : parseFloat(m[3])
    const a = m[4] ? (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])) : 1
    const l_ = L + 0.3963377774 * ca + 0.2158037573 * cb
    const m_ = L - 0.1055613458 * ca - 0.0638541728 * cb
    const s_ = L - 0.0894841775 * ca - 1.291485548 * cb
    const l = l_ ** 3, mm = m_ ** 3, ss = s_ ** 3
    const lin = [
      4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * ss,
      -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * ss,
      -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * ss,
    ]
    const gamma = v => {
      const x = Math.max(0, Math.min(1, v))
      return x <= 0.0031308 ? 12.92 * x : 1.055 * (x ** (1 / 2.4)) - 0.055
    }
    const [r, g, b] = lin.map(gamma)
    return { r, g, b, a }
  }
  return null
}

export function blendSrgb(fg, bg) {
  const a = Math.max(0, Math.min(1, fg.a ?? 1))
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  }
}

export function relativeLuminance(c) {
  const f = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b)
}

export function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg)
  const l2 = relativeLuminance(bg)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

/**
 * WCAG 2.5.8 Target Size (Minimum) spacing exception:
 * a target smaller than 24×24 passes when a 24px-diameter circle centered on
 * its bounding box does not intersect any other pointer target.
 */
export function rectPassesSpacingException(rect, otherRects) {
  if (rect.width >= 24 && rect.height >= 24) return true
  const cx = rect.left + rect.width / 2
  const cy = rect.top + rect.height / 2
  const radius = 12
  for (const other of otherRects) {
    if (other === rect) continue
    const nx = Math.max(other.left, Math.min(cx, other.left + other.width))
    const ny = Math.max(other.top, Math.min(cy, other.top + other.height))
    const dx = cx - nx
    const dy = cy - ny
    if (dx * dx + dy * dy < radius * radius) return false
  }
  return true
}

/**
 * Browser-side DOM audit (self-contained for Playwright serialization).
 * Returns contrast, naming, label, alt, emoji, target-size and typography metrics.
 */
export function auditA11yInPage(rootSelector) {
  const root = rootSelector
    ? document.querySelector(rootSelector)
    : (document.querySelector('[data-slot="research-workbench"]') || document.body)
  if (!root) return null
  const vis = el => {
    if (!(el instanceof Element)) return false
    const closed = el.closest('details:not([open])')
    if (closed && !el.closest('summary')) return false
    const r = el.getBoundingClientRect()
    const s = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0'
  }
  const parseColor = str => {
    if (!str) return null
    const s = String(str).trim().toLowerCase()
    if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
    let m = s.match(/^rgba?\(\s*([\d.]+)(?:\s*,\s*|\s+)([\d.]+)(?:\s*,\s*|\s+)([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/)
    if (m) {
      const a = m[4] ? (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])) : 1
      return { r: +m[1] / 255, g: +m[2] / 255, b: +m[3] / 255, a }
    }
    m = s.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\)$/)
    if (m) {
      const a = m[4] ? (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])) : 1
      return { r: +m[1], g: +m[2], b: +m[3], a }
    }
    m = s.match(/^oklch\(\s*([\d.]+%?)\s+([\d.]+%?)\s+([\d.]+)(?:deg|rad|turn)?(?:\s*\/\s*([\d.]+%?))?\s*\)$/)
    if (m) {
      const L = m[1].endsWith('%') ? parseFloat(m[1]) / 100 : parseFloat(m[1])
      const C = m[2].endsWith('%') ? parseFloat(m[2]) / 100 : parseFloat(m[2])
      const H = parseFloat(m[3]) * Math.PI / 180
      const a = m[4] ? (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])) : 1
      const ca = C * Math.cos(H), cb = C * Math.sin(H)
      const l_ = L + 0.3963377774 * ca + 0.2158037573 * cb
      const m_ = L - 0.1055613458 * ca - 0.0638541728 * cb
      const s_ = L - 0.0894841775 * ca - 1.291485548 * cb
      const l = l_ ** 3, mm = m_ ** 3, ss = s_ ** 3
      const lin = [
        4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * ss,
        -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * ss,
        -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * ss,
      ]
      const gamma = v => {
        const x = Math.max(0, Math.min(1, v))
        return x <= 0.0031308 ? 12.92 * x : 1.055 * (x ** (1 / 2.4)) - 0.055
      }
      const [r, g, b] = lin.map(gamma)
      return { r, g, b, a }
    }
    m = s.match(/^oklab\(\s*([-+]?[\d.]+%?)\s+([-+]?[\d.]+%?)\s+([-+]?[\d.]+%?)(?:\s*\/\s*([\d.]+%?))?\s*\)$/)
    if (m) {
      const L = m[1].endsWith('%') ? parseFloat(m[1]) / 100 : parseFloat(m[1])
      const ca = m[2].endsWith('%') ? (parseFloat(m[2]) / 100) * 0.4 : parseFloat(m[2])
      const cb = m[3].endsWith('%') ? (parseFloat(m[3]) / 100) * 0.4 : parseFloat(m[3])
      const a = m[4] ? (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])) : 1
      const l_ = L + 0.3963377774 * ca + 0.2158037573 * cb
      const m_ = L - 0.1055613458 * ca - 0.0638541728 * cb
      const s_ = L - 0.0894841775 * ca - 1.291485548 * cb
      const l = l_ ** 3, mm = m_ ** 3, ss = s_ ** 3
      const lin = [
        4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * ss,
        -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * ss,
        -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * ss,
      ]
      const gamma = v => {
        const x = Math.max(0, Math.min(1, v))
        return x <= 0.0031308 ? 12.92 * x : 1.055 * (x ** (1 / 2.4)) - 0.055
      }
      const [r, g, b] = lin.map(gamma)
      return { r, g, b, a }
    }
    return null
  }
  const blend = (fg, bg) => {
    const a = Math.max(0, Math.min(1, fg.a ?? 1))
    return {
      r: fg.r * a + bg.r * (1 - a),
      g: fg.g * a + bg.g * (1 - a),
      b: fg.b * a + bg.b * (1 - a),
      a: 1,
    }
  }
  const luminance = c => {
    const f = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b)
  }
  const ratio = (a, b) => {
    const l1 = luminance(a), l2 = luminance(b)
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
  }
  const chainOf = el => {
    const list = []
    let p = el
    while (p && p !== document.documentElement) { list.unshift(p); p = p.parentElement }
    list.unshift(document.documentElement)
    return list
  }
  const circleOverlapsOther = (el, rect, allInteractive) => {
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2
    const radius = 12
    const vw = window.innerWidth || 1440
    const vh = window.innerHeight || 900
    for (const other of allInteractive) {
      if (other === el) continue
      const r = other.getBoundingClientRect()
      if (r.width <= 0 || r.height <= 0) continue
      if (r.width >= vw * 0.8 && r.height >= vh * 0.8) continue
      const nx = Math.max(r.left, Math.min(cx, r.left + r.width))
      const ny = Math.max(r.top, Math.min(cy, r.top + r.height))
      const dx = cx - nx, dy = cy - ny
      if (dx * dx + dy * dy < radius * radius) return true
    }
    return false
  }

  // ---- Contrast (WCAG AA) ----
  const contrastViolations = []
  let contrastChecked = 0
  const elements = [root, ...root.querySelectorAll('*')]
  for (const el of elements) {
    if (!vis(el)) continue
    if (el.closest('[aria-hidden="true"]')) continue
    if (el.closest('button:disabled, [aria-disabled="true"]')) continue
    const tag = el.tagName
    if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'OPTION', 'SVG', 'PATH'].includes(tag)) continue
    let hasText = false
    for (const n of el.childNodes) {
      if (n.nodeType === 3 && (n.textContent || '').trim()) { hasText = true; break }
    }
    if (!hasText) continue
    const cs = getComputedStyle(el)
    const fg = parseColor(cs.color)
    if (!fg || cs.color === 'rgba(0, 0, 0, 0)') continue
    const chain = chainOf(el)
    let hasBgImage = false
    let bg = { r: 1, g: 1, b: 1, a: 1 }
    let effectiveOpacity = 1
    for (const a of chain) {
      const as = getComputedStyle(a)
      if (as.backgroundImage && as.backgroundImage !== 'none') hasBgImage = true
      const c = parseColor(as.backgroundColor)
      if (c && c.a > 0) bg = blend(c, bg)
      effectiveOpacity *= parseFloat(as.opacity || '1') || 0
    }
    if (hasBgImage) continue
    const effFg = { r: fg.r, g: fg.g, b: fg.b, a: Math.max(0, Math.min(1, fg.a * effectiveOpacity)) }
    const ratioVal = ratio(blend(effFg, bg), bg)
    const fontSize = parseFloat(cs.fontSize) || 14
    const weight = parseInt(cs.fontWeight || '400', 10) || 400
    const large = fontSize >= 24 || (fontSize >= 18.66 && weight >= 700)
    const required = large ? 3 : 4.5
    contrastChecked += 1
    if (ratioVal < required - 0.02) {
      const txt = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join(' ').slice(0, 48)
      contrastViolations.push({
        tag,
        slot: el.getAttribute('data-slot') || '',
        cls: String(el.className || '').slice(0, 60),
        text: txt,
        ratio: Math.round(ratioVal * 100) / 100,
        required,
        fontSize,
        fontWeight: weight,
        color: cs.color,
        bgColor: cs.backgroundColor,
        effectiveBg: `rgb(${Math.round(bg.r * 255)}, ${Math.round(bg.g * 255)}, ${Math.round(bg.b * 255)})`,
      })
    }
  }
  const seenContrast = new Set()
  const uniqContrast = []
  for (const v of contrastViolations) {
    const k = `${v.cls}|${v.ratio}|${v.required}|${v.effectiveBg}`
    if (seenContrast.has(k)) continue
    seenContrast.add(k)
    uniqContrast.push(v)
  }
  uniqContrast.sort((a, b) => a.ratio - b.ratio)

  // ---- Interactive semantics / target size ----
  const interactive = [...root.querySelectorAll('button, [role="button"], a[href], summary, input, select, textarea')].filter(el => {
    if (!vis(el)) return false
    if (el.closest('[aria-hidden="true"]')) return false
    if (el.getAttribute('aria-disabled') === 'true') return false
    return true
  })
  const iconButtonsWithoutLabel = interactive.filter(el => {
    if (el.tagName !== 'BUTTON' && el.getAttribute('role') !== 'button') return false
    const text = (el.innerText || '').trim()
    const aria = (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('title') || '').trim()
    return !text && !aria
  }).map(el => ({ cls: String(el.className || '').slice(0, 80), slot: el.getAttribute('data-slot') || '' }))

  const targetCandidates = interactive.filter(el => {
    if (el.getAttribute('disabled') !== null) return false
    if (el.tagName === 'A' && (getComputedStyle(el).display === 'inline')) return false
    return true
  })
  const smallTargets = []
  let exemptSmallTargets = 0
  for (const el of targetCandidates) {
    if (!['BUTTON', 'SELECT', 'SUMMARY'].includes(el.tagName) && !(el.tagName === 'INPUT' && ['checkbox', 'radio'].includes(el.getAttribute('type') || ''))) continue
    const r = el.getBoundingClientRect()
    if (r.width >= 24 && r.height >= 24) continue
    if (!circleOverlapsOther(el, r, targetCandidates)) {
      exemptSmallTargets += 1
      continue
    }
    smallTargets.push({
      text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 24),
      slot: el.getAttribute('data-slot') || '',
      w: Math.round(r.width),
      h: Math.round(r.height),
      cls: String(el.className || '').slice(0, 60),
    })
  }

  const controls = interactive.filter(el => ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
  const unlabeledControls = controls.filter(el => {
    if (el.tagName === 'INPUT' && ['hidden', 'button', 'submit', 'reset'].includes(el.getAttribute('type') || '')) return false
    if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('title')) return false
    if (el.labels && el.labels.length > 0) return false
    if (el.closest('label')) return false
    return true
  }).map(el => ({
    tag: el.tagName,
    type: el.getAttribute('type') || '',
    placeholder: el.getAttribute('placeholder') || '',
    slot: el.getAttribute('data-slot') || '',
    cls: String(el.className || '').slice(0, 60),
  }))

  const imagesNoAlt = [...root.querySelectorAll('img')]
    .filter(el => vis(el) && !el.hasAttribute('alt'))
    .map(el => ({ src: (el.getAttribute('src') || '').slice(0, 80), cls: String(el.className || '').slice(0, 60) }))

  const emojiRe = /\p{Extended_Pictographic}/u
  const emojiControls = [...root.querySelectorAll('button, [role="button"], h1, h2, h3, nav a')]
    .filter(el => vis(el) && emojiRe.test(el.innerText || ''))
    .map(el => ({ tag: el.tagName, text: (el.innerText || '').trim().slice(0, 30), slot: el.getAttribute('data-slot') || '' }))

  // ---- Typography baseline (body text >=12px, line-height >=1.3) ----
  const smallTexts = []
  const lineHeightIssues = []
  for (const el of root.querySelectorAll('p, li, td')) {
    if (!vis(el) || el.closest('[aria-hidden="true"]')) continue
    const txt = (el.innerText || '').trim()
    if (txt.length < 16) continue
    const cs = getComputedStyle(el)
    const fontSize = parseFloat(cs.fontSize) || 14
    if (fontSize < 12) {
      smallTexts.push({ text: txt.slice(0, 40), fontSize, slot: el.getAttribute('data-slot') || '', cls: String(el.className || '').slice(0, 50) })
      continue
    }
    if (txt.length >= 24 && el.tagName !== 'TD') {
      const lhRaw = cs.lineHeight
      const lh = lhRaw === 'normal' ? fontSize * 1.2 : parseFloat(lhRaw)
      if (lh && lh / fontSize < 1.3) {
        lineHeightIssues.push({ text: txt.slice(0, 40), fontSize, lineHeight: Math.round(lh * 10) / 10, ratio: Math.round((lh / fontSize) * 100) / 100, slot: el.getAttribute('data-slot') || '' })
      }
    }
  }

  return {
    root: root.getAttribute('data-slot') || root.tagName,
    contrast: {
      checked: contrastChecked,
      violationCount: uniqContrast.length,
      violations: uniqContrast.slice(0, 10),
    },
    iconButtonsWithoutLabel: { count: iconButtonsWithoutLabel.length, samples: iconButtonsWithoutLabel.slice(0, 6) },
    smallTargets: { count: smallTargets.length, exemptBySpacing: exemptSmallTargets, samples: smallTargets.slice(0, 8) },
    unlabeledControls: { count: unlabeledControls.length, samples: unlabeledControls.slice(0, 6) },
    imagesNoAlt: { count: imagesNoAlt.length, samples: imagesNoAlt.slice(0, 6) },
    emojiControls: { count: emojiControls.length, samples: emojiControls.slice(0, 6) },
    smallTexts: { count: smallTexts.length, samples: smallTexts.slice(0, 6) },
    lineHeightIssues: { count: lineHeightIssues.length, samples: lineHeightIssues.slice(0, 6) },
  }
}

function firstDesc(samples = [], fallback = '') {
  const s = samples[0]
  if (!s) return fallback
  return [s.slot, s.cls, s.text, s.tag, s.src].filter(Boolean).join(' ')
}

/**
 * Map an `auditA11yInPage` result into audit findings using the workbench's
 * 8-principle IDs (P2 color/contrast, P4 icons/emoji, P6 controls/targets,
 * P7 copy/alt/typography).
 */
export function analyzeA11yFindings(a11y, pageName, screenshot = null) {
  if (!a11y) return []
  const out = []
  const contrast = a11y.contrast || { checked: 0, violationCount: 0, violations: [] }
  for (const v of (contrast.violations || []).slice(0, 6)) {
    out.push({
      ruleId: 'P2',
      severity: v.ratio < 3 ? 'P1' : 'P2',
      title: `文本对比度不足（WCAG AA 要求 ${v.required}:1）`,
      page: pageName,
      location: `${v.tag}${v.slot ? `[data-slot="${v.slot}"]` : ''} 「${v.text}」`,
      screenshot,
      measured: v,
      expected: `正常文字对比度 ≥ 4.5:1，大号文字（≥24px 或 ≥18.66px 粗体）≥ 3:1`,
      fix: '调整文字色与底色语义令牌的明度差（浅色、深色分别验证），避免灰底灰字或低对比次要文字。',
    })
  }
  if (a11y.iconButtonsWithoutLabel?.count > 0) {
    out.push({
      ruleId: 'P6', severity: 'P1', title: '图标按钮缺少可访问名称',
      page: pageName, location: firstDesc(a11y.iconButtonsWithoutLabel.samples, 'button'), screenshot,
      measured: a11y.iconButtonsWithoutLabel,
      expected: '每个仅图标按钮都具备 aria-label / aria-labelledby / title 或可见文本',
      fix: '为纯图标按钮补充语义明确的 aria-label（如「关闭设置窗」「放大预览」）。',
    })
  }
  if (a11y.unlabeledControls?.count > 0) {
    out.push({
      ruleId: 'P6', severity: 'P1', title: '表单控件缺少可见标签或可访问名称（仅占位符不算标签）',
      page: pageName, location: firstDesc(a11y.unlabeledControls.samples, 'input'), screenshot,
      measured: a11y.unlabeledControls,
      expected: '输入框/下拉框关联 label（for 或包裹）或 aria-label/aria-labelledby，并保留可见标签',
      fix: '为缺少标签的控件补充可见 label 或 aria-label；不要把 placeholder 当作唯一标签。',
    })
  }
  if (a11y.imagesNoAlt?.count > 0) {
    out.push({
      ruleId: 'P7', severity: 'P2', title: '内容图片缺少 alt 文本（装饰图应显式 alt=""）',
      page: pageName, location: firstDesc(a11y.imagesNoAlt.samples, 'img'), screenshot,
      measured: a11y.imagesNoAlt,
      expected: '每个 <img> 都有 alt 属性：内容图写描述，装饰图写 alt=""',
      fix: '为图片补充简洁 alt 说明，装饰性图像显式设置空 alt。',
    })
  }
  if (a11y.emojiControls?.count > 0) {
    out.push({
      ruleId: 'P4', severity: 'P2', title: '使用 Emoji 作为结构性图标',
      page: pageName, location: firstDesc(a11y.emojiControls.samples, 'button'), screenshot,
      measured: a11y.emojiControls,
      expected: '导航、按钮、标题等结构性图标使用统一 SVG 图标库（Lucide），不使用 Emoji',
      fix: '用 Lucide SVG 图标替换结构性 Emoji，并保持 1.5px 线宽一致。',
    })
  }
  if (a11y.smallTargets?.count > 0) {
    out.push({
      ruleId: 'P6', severity: 'P2', title: '可点击目标小于 24×24 CSS px 且不满足间距例外（WCAG 2.5.8）',
      page: pageName, location: firstDesc(a11y.smallTargets.samples, 'button'), screenshot,
      measured: a11y.smallTargets.samples,
      expected: 'Web 指针目标 ≥24×24 CSS px，或 24px 居中圆不与相邻目标相交',
      fix: '扩大按钮命中区域（至少 24px）或增大与相邻可点击控件的间距。',
    })
  }
  if (a11y.smallTexts?.count > 0) {
    out.push({
      ruleId: 'P7', severity: 'P2', title: '正文字号小于 12px',
      page: pageName, location: firstDesc(a11y.smallTexts.samples, 'text'), screenshot,
      measured: a11y.smallTexts,
      expected: '正文/列表正文 ≥ 12px（11px 仅用于短元信息标签）',
      fix: '将主要正文提升到至少 12px，避免长句使用 10–11px 小字。',
    })
  }
  if (a11y.lineHeightIssues?.count > 0) {
    out.push({
      ruleId: 'P7', severity: 'P2', title: '正文行高不足（< 1.3）',
      page: pageName, location: firstDesc(a11y.lineHeightIssues.samples, 'text'), screenshot,
      measured: a11y.lineHeightIssues,
      expected: '长段落正文行高建议 1.5 左右（至少 ≥ 1.3；12px 配 16px 行高≈1.33 属于紧凑可读下限）',
      fix: '为正文段落补充 leading-relaxed / leading-6 等行高令牌。',
    })
  }
  return out
}

export function emptyA11yTotals() {
  return {
    screensAudited: 0,
    contrastChecked: 0,
    contrastViolationCount: 0,
    iconButtonsMissing: 0,
    unlabeledControls: 0,
    imagesNoAlt: 0,
    emojiControls: 0,
    smallTargetsFlagged: 0,
    smallTargetsExemptBySpacing: 0,
    smallTexts: 0,
    lineHeightIssues: 0,
  }
}

export function accumulateA11yTotals(totals, a11y) {
  if (!a11y) return totals
  totals.screensAudited += 1
  totals.contrastChecked += a11y.contrast?.checked || 0
  totals.contrastViolationCount += a11y.contrast?.violationCount || 0
  totals.iconButtonsMissing += a11y.iconButtonsWithoutLabel?.count || 0
  totals.unlabeledControls += a11y.unlabeledControls?.count || 0
  totals.imagesNoAlt += a11y.imagesNoAlt?.count || 0
  totals.emojiControls += a11y.emojiControls?.count || 0
  totals.smallTargetsFlagged += a11y.smallTargets?.count || 0
  totals.smallTargetsExemptBySpacing += a11y.smallTargets?.exemptBySpacing || 0
  totals.smallTexts += a11y.smallTexts?.count || 0
  totals.lineHeightIssues += a11y.lineHeightIssues?.count || 0
  return totals
}
