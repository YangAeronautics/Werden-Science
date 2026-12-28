#!/usr/bin/env node
/**
 * Werden Science 科研工作台「UI 审美审查机制」脚本。
 *
 * 将 docs/design/workbench-ui-design-and-review-guide.md 的 8 条设计原则转化为可复现、
 * 可量化、带截图定位与改法建议的自动审查报告（report.json + summary.md + 截图）。
 *
 * 用法：
 *   node scripts/ui-aesthetic-audit.mjs --profile werden-dev --out .tmp/ui-audit
 *   node scripts/ui-aesthetic-audit.mjs --url "http://127.0.0.1:3188/?token=..." --out .tmp/ui-audit
 *   node scripts/ui-aesthetic-audit.mjs --static-only          # 仅跑源码/样式/文案静态规则（无需运行实例）
 *   node scripts/ui-aesthetic-audit.mjs --strict               # 存在 P0/P1 发现时退出码 1
 *
 * 原则编号：
 *   P1 布局骨架与空间归属唯一
 *   P2 配色统一、换肤不串色（OKLCH 语义令牌 / Portal 归属 / 无嵌套 data-werden-ui）
 *   P3 容器层级收敛，拒绝多层套壳
 *   P4 图标线宽与头像清晰度统一
 *   P5 行高对齐稳定、窄屏不破版
 *   P6 控件名实相符，交互闭环（零假控件）
 *   P7 文案说人话、同屏不重复、四张负面清单
 *   P8 四态完备、公共数据可读、审查结果可复现
 */
import { createRequire } from 'node:module'
import { existsSync, globSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { inspectSourceFile, inspectScopedCss } from './dsh-gate.mjs'
import { buildContactSheets, classifyContactSheetGroup } from './ui-contact-sheet.mjs'
import { accumulateA11yTotals, analyzeA11yFindings, auditA11yInPage, emptyA11yTotals } from './ui-a11y-audit.mjs'

const require = createRequire(import.meta.url)
process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const REPO_ROOT = path.resolve(path.dirname(SCRIPT_PATH), '..')

const DESIGN_RULES = {
  P1: '布局骨架与空间归属唯一',
  P2: '配色统一、换肤不串色',
  P3: '容器层级收敛，拒绝多层套壳',
  P4: '图标线宽与头像清晰度统一',
  P5: '行高对齐稳定、窄屏不破版',
  P6: '控件名实相符，交互闭环（零假控件）',
  P7: '文案说人话、同屏不重复、四张负面清单',
  P8: '四态完备、公共数据可读、审查结果可复现',
}

// ---------------------------------------------------------------------------
// Pure static & copy analysis helpers (exported for unit tests)
// ---------------------------------------------------------------------------

/** Patterns that should never appear directly in primary UI copy (outside `<details>`). */
export const RAW_TECH_COPY_RULES = [
  { id: 'raw-degraded', severity: 'P1', re: /\bdegraded\b/gi, label: '直出内部状态词 degraded（应收进</details>技术详情或翻译为人话）' },
  { id: 'raw-unanchored', severity: 'P1', re: /\bunanchored\b/gi, label: '直出内部状态词 unanchored' },
  { id: 'raw-oidc', severity: 'P2', re: /\bOIDC\b/g, label: '正文直出 OIDC 术语（应改为“统一科研账号”/放技术详情）' },
  { id: 'raw-sha256', severity: 'P1', re: /\bSHA-256\b/gi, label: '正文直出 SHA-256 哈希值/术语' },
  { id: 'raw-preset-cordis', severity: 'P1', re: /preset:\s*cordis/gi, label: '正文直出内部 preset: cordis' },
  { id: 'raw-bundled', severity: 'P2', re: /\bbundled\b/gi, label: '正文直出 bundled 内部代号' },
  { id: 'raw-workshop-path', severity: 'P2', re: /\bworkshop\/[<a-z]*/g, label: '正文直出内部目录路径 workshop/…' },
  { id: 'raw-error-code', severity: 'P1', re: /\b(?:COMMUNITY_TIMEOUT|FORUM_[A-Z_]{3,}|OIDC_[A-Z_]{3,}|STORAGE_[A-Z_]{3,}|DIGUP_[A-Z_]{3,})\b/g, label: '正文直出大写错误码（应翻译为中文说明、代码放技术详情）' },
  { id: 'raw-http-status', severity: 'P2', re: /\bHTTP\s+(?:40[0-9]|41[0-9]|42[0-9]|43[0-9]|44[0-9]|50[0-9])\b/g, label: '正文直出原始 HTTP 状态码' },
  { id: 'raw-metric-key', severity: 'P2', re: /\b(?:bleu|nodecount|question_count|score|open ended question count|multiple choice question count|total question count|specification)\b/g, label: '表格/正文直出未翻译英文指标键名' },
  { id: 'unit-kib', severity: 'P2', re: /\b\d+(?:\.\d+)?\s*KiB\b/g, label: '单位写成 KiB（应统一为 KB）' },
  { id: 'unit-minute-abbr', severity: 'P2', re: /平均\s*\d+(?:\.\d+)?\s*分(?![析钟组类数布享层子])/g, label: '耗时单位缩写为“分”（应写“分钟”）' },
]

/** Strings intentionally locked by existing unit tests / product contracts. */
export const LOCKED_COPY_ALLOWLIST = [
  '不自行解压、执行或静默安装',
  '声明兼容范围',
  '立即扫描',
  '扫主图',
  '扫结果基准图',
  '自定义扫图',
  '去官网申请 Key',
]

export function stripCommentsKeepLines(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, (_, prefix) => `${prefix} `)
}

/**
 * Scan `packages/client/<pkg>` source files for UI design purity violations (Principle 2 & static hygiene):
 * - no bare `:root {` in client code
 * - no hardcoded #hex / rgb() / rgba() colors
 * - no Tailwind fixed palette classes (bg-white, text-gray-500, ...)
 * - no `!important`
 * - no un-scoped compiled CSS in `packages/client/<pkg>/lib/werden.css`
 */
export function scanClientStaticSources(rootDir = REPO_ROOT) {
  const findings = []
  const files = globSync('packages/client/*/src/**/*.{ts,tsx,css}', { cwd: rootDir }).sort()
  let hasReducedMotion = false
  for (const rel of files) {
    const posix = rel.replaceAll('\\', '/')
    const abs = path.join(rootDir, posix)
    const content = readFileSync(abs, 'utf8')
    if (/\.css$/i.test(posix) && /prefers-reduced-motion\s*:\s*reduce/i.test(content)) hasReducedMotion = true
    const codeNoComments = stripCommentsKeepLines(content)

    // Reuse dsh-gate's authoritative color/palette/root checks
    const gateErrors = inspectSourceFile(posix, content, { group: 'client' })
    for (const msg of gateErrors) {
      if (/hardcoded hex\/rgb|Tailwind fixed-palette|:root\s*\{/.test(msg)) {
        findings.push({
          ruleId: 'P2',
          severity: 'P1',
          title: '客户端样式纯净度违规',
          page: '源码静态检查',
          location: posix,
          screenshot: null,
          measured: msg,
          expected: '仅使用 [data-werden-ui] 作用域内的 OKLCH 语义令牌，禁 hex/rgb/固定色板/全局 :root',
          fix: '改用语义令牌（bg-background / text-foreground / var(--*)），并将样式包裹在 [data-werden-ui] 内。',
        })
      }
    }

    // `!important` check (source only, skip comments and CSS variable declarations that don't use !important)
    const importantMatches = []
    for (const [index, line] of codeNoComments.split(/\r?\n/).entries()) {
      if (/!important\b/.test(line)) importantMatches.push(`${index + 1}: ${line.trim().slice(0, 120)}`)
    }
    if (importantMatches.length > 0) {
      findings.push({
        ruleId: 'P2',
        severity: 'P1',
        title: '源码中出现 !important 覆盖',
        page: '源码静态检查',
        location: posix,
        screenshot: null,
        measured: importantMatches.slice(0, 5),
        expected: '不使用 !important 覆盖样式或宿主布局',
        fix: '提高选择器语义层级或改用更具体的数据属性选择器（如 svg.lucide 规则）替代 !important。',
      })
    }
  }

  // Compiled client CSS scope verification
  const compiledCss = globSync('packages/client/*/lib/werden.css', { cwd: rootDir }).sort()
  for (const rel of compiledCss) {
    const posix = rel.replaceAll('\\', '/')
    const abs = path.join(rootDir, posix)
    const compiledContent = readFileSync(abs, 'utf8')
    if (/prefers-reduced-motion\s*:\s*reduce/i.test(compiledContent)) hasReducedMotion = true
    const errors = inspectScopedCss(posix, compiledContent)
    for (const msg of errors) {
      findings.push({
        ruleId: 'P2',
        severity: 'P1',
        title: '编译后客户端 CSS 作用域泄漏',
        page: '源码静态检查',
        location: posix,
        screenshot: null,
        measured: msg,
        expected: '每条普通选择器都以 [data-werden-ui] 开头，@keyframes 以 werden- 为前缀',
        fix: '通过 scripts/scope-client-css.mjs 重新编译并作用域化样式。',
      })
    }
  }

  if (!hasReducedMotion) {
    findings.push({
      ruleId: 'P8',
      severity: 'P2',
      title: '未声明 prefers-reduced-motion 动效降级规则',
      page: '源码静态检查',
      location: 'packages/client/**/*.css',
      screenshot: null,
      measured: false,
      expected: '至少存在 @media (prefers-reduced-motion: reduce) 规则以尊重系统无障碍偏好',
      fix: '在动效样式中添加 @media (prefers-reduced-motion: reduce) { ... } 关闭或弱化过渡。',
    })
  }

  return {
    scannedFiles: files.length,
    compiledCssFiles: compiledCss.length,
    hasReducedMotion,
    findings,
  }
}

/**
 * Scan client TSX/TS source for raw technical jargon leaking into user-visible Chinese copy
 * outside `<details>` technical blocks (catches dialogs/empty states not always visible during a single tour run).
 */
export function scanClientVisibleCopy(rootDir = REPO_ROOT) {
  const findings = []
  const files = globSync('packages/client/*/src/**/*.{ts,tsx}', { cwd: rootDir }).sort()
  // Line-based extraction avoids quote/backtick desync across multiline JSX or nested template expressions.
  const literalRe = /'((?:[^'\\\r\n]|\\.)*)'|"((?:[^"\\\r\n>]|\\.)*)"|`((?:[^`\\\r\n]|\\.)*)`/g
  const jsxTextRe = />([^<>'"`=\r\n]+?)(?=<|\{)/g
  // JSX 文本段也可能出现在表达式 `}` 之后（如 `{license} · SHA-256：{hash}`），单独提取以覆盖行内混排文案。
  const jsxFragmentRe = /[}>]([^<>{}'"`=\r\n]+?)(?=<|\{|$)/g

  for (const rel of files) {
    const posix = rel.replaceAll('\\', '/')
    const abs = path.join(rootDir, posix)
    const raw = readFileSync(abs, 'utf8')
    // Remove `<details>...</details>` technical blocks while preserving line numbers
    const noComments = stripCommentsKeepLines(raw).replace(/<details\b[\s\S]*?<\/details>/gi, m => m.replace(/[^\n]/g, ' '))
    const lines = noComments.split(/\r?\n/)
    const seen = new Set()
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i]
      if (/^\s*(?:import|export\s+type)\b/.test(lineText)) continue
      if (/^\s*(?:throw\b|console\.)/.test(lineText)) continue
      const candidates = []
      for (const m of lineText.matchAll(literalRe)) {
        candidates.push((m[1] ?? m[2] ?? m[3] ?? '').replace(/\$\{[^}]*\}/g, ' '))
      }
      for (const m of lineText.matchAll(jsxTextRe)) {
        if (m[1]) candidates.push(m[1])
      }
      for (const m of lineText.matchAll(jsxFragmentRe)) {
        if (m[1] && m[1].trim().length > 0) candidates.push(m[1])
      }
      for (const text of candidates) {
        if (!/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(text)) continue
        for (const rule of RAW_TECH_COPY_RULES) {
          if (rule.id === 'raw-metric-key') continue
          rule.re.lastIndex = 0
          if (!rule.re.test(text)) continue
          const key = `${i + 1}:${rule.id}`
          if (seen.has(key)) continue
          seen.add(key)
          findings.push({
            ruleId: 'P7',
            severity: rule.severity,
            title: `源码可见文案黑话/内部实现直出：${rule.id}`,
            page: '源码文案静态检查',
            location: `${posix}:${i + 1}`,
            screenshot: null,
            measured: text.trim().slice(0, 140),
            expected: rule.label,
            fix: '面向入门科研人员改写为中文人话；原始路径、校验指纹、错误码统一收进 `<details>`「技术详情」折叠区或 title 提示。',
          })
        }
      }
    }
  }
  return { scannedFiles: files.length, findings }
}

/**
 * Pure copy audit over collected UI text samples (`{ page, text }`).
 * `text` must contain only visible copy outside `<details>` blocks.
 */
export function analyzeCopySamples(samples) {
  const findings = []
  for (const sample of samples) {
    const page = sample.page || '未知页面'
    const text = String(sample.text || '')
    if (!text.trim()) continue
    // Strip explicitly locked allowlist phrases so they never trigger raw jargon rules
    let cleaned = text
    for (const allowed of LOCKED_COPY_ALLOWLIST) cleaned = cleaned.replaceAll(allowed, ' ')

    for (const rule of RAW_TECH_COPY_RULES) {
      const hits = []
      for (const m of cleaned.matchAll(rule.re)) {
        const idx = m.index ?? 0
        const snippet = cleaned.slice(Math.max(0, idx - 24), Math.min(cleaned.length, idx + 48)).replace(/\s+/g, ' ')
        if (!hits.includes(snippet)) hits.push(snippet)
      }
      if (hits.length > 0) {
        findings.push({
          ruleId: 'P7',
          severity: rule.severity,
          title: `文案黑话/内部实现直出：${rule.id}`,
          page,
          location: sample.screenshot ? `见截图 ${sample.screenshot}` : `页面可见正文`,
          screenshot: sample.screenshot || null,
          measured: hits.slice(0, 3),
          expected: rule.label,
          fix: '面向入门科研人员改写为中文人话；原始错误码/技术细节统一收进 <details>「技术详情」或 tooltip。',
        })
      }
    }
  }
  return findings
}

/** Parse OKLCH lightness from computed color string `oklch(L C H)` or fallback rgb contrast ratio. */
export function parseLightness(color) {
  if (!color || typeof color !== 'string') return null
  const m = color.match(/oklch\(\s*([0-9.]+)/i)
  if (m) return Number(m[1])
  const rgb = color.match(/rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)/i)
  if (rgb) {
    const [r, g, b] = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])].map(v => {
      const c = v / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    return y <= 0.008856 ? 9.033 * y : 1.16 * Math.cbrt(y) - 0.16
  }
  return null
}

export function parseChroma(color) {
  if (!color || typeof color !== 'string') return null
  const m = color.match(/oklch\(\s*[0-9.]+\s+([0-9.]+)/i)
  return m ? Number(m[1]) : null
}

/** Compute helpful design score per principle (100 - weighted deductions). */
export function computePrincipleScores(findings) {
  const byPrinciple = {}
  for (const id of Object.keys(DESIGN_RULES)) {
    const items = findings.filter(f => f.ruleId === id)
    const p0 = items.filter(f => f.severity === 'P0').length
    const p1 = items.filter(f => f.severity === 'P1').length
    const p2 = items.filter(f => f.severity === 'P2').length
    const score = Math.max(0, 100 - p0 * 30 - p1 * 12 - p2 * 4)
    byPrinciple[id] = { rule: DESIGN_RULES[id], score, counts: { p0, p1, p2, total: items.length } }
  }
  return byPrinciple
}

/**
 * Classify findings into the four principle-7 negative lists:
 * redundant copy, ineffective controls, extra controls, and unclear technical notes.
 */
export function classifyNegativeLists(findings) {
  const buckets = {
    redundantCopy: [],
    ineffectiveControls: [],
    extraControls: [],
    unclearNotes: [],
  }
  for (const f of findings) {
    const label = `${f.title || ''} ${f.expected || ''}`
    if (/重复印顶栏同名大标题|重复渲染品牌|重复出现/.test(label)) {
      buckets.redundantCopy.push(f)
    } else if (/置灰按钮|假开关|未出现在视口|超出视口/.test(label)) {
      buckets.ineffectiveControls.push(f)
    } else if (/重复的「关闭设置窗」|同名可交互按钮/.test(label)) {
      buckets.extraControls.push(f)
    } else if (f.ruleId === 'P7' && /文案|黑话|表头|单位/.test(label)) {
      buckets.unclearNotes.push(f)
    } else if (/重复/.test(label)) {
      buckets.redundantCopy.push(f)
    }
  }
  return buckets
}

// ---------------------------------------------------------------------------
// CLI / Browser runtime
// ---------------------------------------------------------------------------

function argValue(name, fallback = undefined) {
  const idx = process.argv.indexOf(name)
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1]
  return fallback
}

function hasFlag(name) {
  return process.argv.includes(name)
}

function resolvePlaywright() {
  const explicit = argValue('--playwright', process.env.PLAYWRIGHT_MODULE_PATH)
  if (explicit) return require(explicit)
  for (const name of ['playwright-core', 'playwright']) {
    try { return require(name) } catch {}
  }
  const cacheRoot = path.join(os.homedir(), '.config', 'magpie', 'mcp-npm')
  if (existsSync(cacheRoot)) {
    for (const entry of fsReaddir(cacheRoot).sort().reverse()) {
      const candidate = path.join(cacheRoot, entry, 'node_modules', 'playwright-core')
      if (existsSync(candidate)) return require(candidate)
    }
  }
  throw new Error('未找到 playwright-core。请执行 npm i -D playwright-core，或用 --playwright <模块路径> 指定。')
}

function fsReaddir(dir) {
  return globSync('*', { cwd: dir })
}

function resolveChrome() {
  const explicit = argValue('--chrome', process.env.CHROME_PATH)
  if (explicit && existsSync(explicit)) return explicit
  const cacheDir = process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, 'ms-playwright')
    : path.join(os.homedir(), '.cache', 'ms-playwright')
  if (existsSync(cacheDir)) {
    const dirs = fsReaddir(cacheDir).filter(d => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    for (const dir of dirs) {
      for (const rel of ['chrome-win64/chrome.exe', 'chrome-linux/chrome', 'chrome-linux64/chrome']) {
        const p = path.join(cacheDir, dir, ...rel.split('/'))
        if (existsSync(p)) return p
      }
    }
  }
  return undefined
}

function resolveLoginUrl(profile, dshHome) {
  const explicit = argValue('--url', process.env.WERDEN_TOUR_URL)
  if (explicit) return explicit
  const logPath = path.join(dshHome, 'profiles', profile, 'web.out.log')
  if (!existsSync(logPath)) throw new Error(`找不到实例日志：${logPath}（请启动实例或用 --url 指定）`)
  const lines = readFileSync(logPath, 'utf8').trim().split(/\r?\n/).reverse()
  const line = lines.find(l => l.includes('dsh web:') && l.includes('?token='))
  if (!line) throw new Error(`日志中未找到带 token 的地址：${logPath}`)
  return line.split('dsh web:')[1].trim()
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// DOM evaluation shared by all screens
const MEASURE_SCREEN_FN = `(() => {
  const vis = el => {
    if (!(el instanceof Element)) return false;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 4 && r.height > 4 && s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0';
  };

  // Text excluding <details> technical blocks
  const visibleTextNoDetails = (root) => {
    if (!root) return '';
    const parts = [];
    const walk = (node) => {
      if (node.nodeType === 3) {
        const t = node.textContent || '';
        if (t.trim()) parts.push(t.trim());
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = node.tagName;
      if (tag === 'DETAILS' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return;
      const s = getComputedStyle(node);
      if (s.display === 'none' || s.visibility === 'hidden') return;
      for (const child of node.childNodes) walk(child);
    };
    walk(root);
    return parts.join(' ');
  };

  const stage = document.querySelector('[data-slot="research-stage-surface"]') || document.querySelector('[data-slot="research-main-column"]') || document.querySelector('[data-werden-ui]');
  const stageText = visibleTextNoDetails(stage);
  const detailsTexts = stage ? [...stage.querySelectorAll('details')].map(d => (d.innerText || '').trim()).filter(Boolean) : [];

  // Horizontal overflow in document
  const docOverflowX = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);

  // Right-edge overflow in visible stage elements (excluding elements inside horizontal scroll containers)
  const inHScroll = el => {
    let p = el.parentElement;
    while (p && p !== document.body) {
      const ox = getComputedStyle(p).overflowX;
      if (ox === 'auto' || ox === 'scroll') return true;
      p = p.parentElement;
    }
    return false;
  };
  const overRight = [...(stage ? stage.querySelectorAll('*') : [])]
    .filter(el => {
      if (!vis(el) || inHScroll(el)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 100 && r.height > 18 && r.right > window.innerWidth + 2 && r.left < window.innerWidth;
    })
    .slice(0, 8)
    .map(el => ({
      tag: el.tagName,
      slot: el.getAttribute('data-slot') || '',
      cls: String(el.className || '').slice(0, 80),
      right: Math.round(el.getBoundingClientRect().right),
      w: Math.round(el.getBoundingClientRect().width),
      text: (el.innerText || '').replace(/\\s+/g, ' ').slice(0, 60),
    }));

  // Card / container nesting depth (bordered rounded boxes) & gray-box nesting
  const isCardBox = el => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const radius = parseFloat(s.borderTopLeftRadius || '0');
    const bw = parseFloat(s.borderTopWidth || '0');
    return vis(el) && radius >= 6 && bw >= 0.5 && s.borderTopStyle !== 'none' && r.width > 120 && r.height > 40;
  };
  const isBgBox = el => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const radius = parseFloat(s.borderTopLeftRadius || '0');
    const bg = s.backgroundColor;
    const hasBg = bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent';
    return vis(el) && radius >= 6 && hasBg && r.width > 120 && r.height > 40;
  };
  const rootForNest = document.querySelector('[data-slot="research-workbench"]') || stage;
  const cardBoxes = rootForNest ? [...rootForNest.querySelectorAll('div, section, article, main, form, aside, nav')].filter(isCardBox) : [];
  const cardSet = new Set(cardBoxes);
  let maxCardNesting = 0;
  let worstCard = null;
  for (const b of cardBoxes) {
    let depth = 1, p = b.parentElement;
    while (p && p !== document.body) {
      if (cardSet.has(p)) depth += 1;
      p = p.parentElement;
    }
    if (depth > maxCardNesting) {
      maxCardNesting = depth;
      worstCard = { slot: b.getAttribute('data-slot') || '', cls: String(b.className || '').slice(0, 80), text: (b.innerText || '').replace(/\\s+/g, ' ').slice(0, 50) };
    }
  }
  const bgBoxes = rootForNest ? [...rootForNest.querySelectorAll('div, section, article')].filter(isBgBox) : [];
  const bgSet = new Set(bgBoxes);
  let maxBgNesting = 0;
  for (const b of bgBoxes) {
    let depth = 1, p = b.parentElement;
    while (p && p !== document.body) {
      if (bgSet.has(p)) depth += 1;
      p = p.parentElement;
    }
    if (depth > maxBgNesting) maxBgNesting = depth;
  }

  // Icon stroke widths
  const lucideSvgs = [...document.querySelectorAll('[data-werden-ui] svg.lucide')].filter(vis);
  const lucideStrokeWidths = {};
  for (const svg of lucideSvgs) {
    const sw = getComputedStyle(svg).strokeWidth || svg.getAttribute('stroke-width') || '';
    lucideStrokeWidths[sw] = (lucideStrokeWidths[sw] || 0) + 1;
  }

  // Avatar measurements
  const rectInfo = el => {
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  };
  const avatars = {
    agentSelectTrigger: (() => { const el = document.querySelector('[data-slot="research-agent-select-trigger"] [data-slot="research-agent-avatar"], [data-slot="research-agent-select-trigger"] img, [data-slot="research-agent-select-trigger"] [data-slot="agent-avatar"]'); return el ? rectInfo(el) : null; })(),
    agentPresetItems: [...document.querySelectorAll('[data-slot="research-agent-preset"]')].slice(0, 3).map(el => {
      const av = el.querySelector('[data-slot="research-agent-avatar"], [data-slot="agent-avatar"], img');
      return av ? { ...rectInfo(av), badgeCenterOffset: (() => {
        const badge = av.querySelector('svg, [data-slot*="star"], span.absolute');
        if (!badge) return null;
        const br = badge.getBoundingClientRect(), ar = av.getBoundingClientRect();
        const dx = (br.left + br.width / 2) - (ar.left + ar.width / 2);
        const dy = (br.top + br.height / 2) - (ar.top + ar.height / 2);
        return Math.round(Math.hypot(dx, dy) * 10) / 10;
      })() } : null;
    }).filter(Boolean),
    agentRoster: [...document.querySelectorAll('nav[aria-label="团队成员"] [data-slot="research-agent-avatar"], nav[aria-label="团队成员"] [data-slot="agent-avatar"], nav[aria-label="团队成员"] img')].slice(0, 3).map(rectInfo),
    forum: [...document.querySelectorAll('[data-slot="forum-card-avatar"], .forum-post-avatar, .forum-avatar')].slice(0, 3).map(rectInfo),
  };

  // Row heights uniformity
  const heightsOf = sel => [...document.querySelectorAll(sel)].filter(vis).map(el => Math.round(el.getBoundingClientRect().height * 10) / 10);
  const rowHeights = {
    sessionRows: heightsOf('[data-slot="block-session-list-row"]'),
    sidebarItems: heightsOf('[data-slot="research-sidebar-item"]'),
    sidebarTopicItems: heightsOf('[data-slot="research-sidebar-topic-item"]'),
    agentPresets: heightsOf('[data-slot="research-agent-preset"]'),
    settingsTabs: [...document.querySelectorAll('[data-slot="research-settings-tab"]')].filter(el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none';
    }).map(el => Math.round(el.getBoundingClientRect().height * 10) / 10),
  };

  // line-clamp + truncate conflict
  const lineClampConflicts = [...(stage ? stage.querySelectorAll('*') : [])].filter(el => {
    if (!vis(el)) return false;
    const s = getComputedStyle(el);
    const lc = s.webkitLineClamp || s.getPropertyValue('-webkit-line-clamp');
    return lc && lc !== 'none' && s.textOverflow === 'ellipsis';
  }).slice(0, 5).map(el => ({ tag: el.tagName, cls: String(el.className || '').slice(0, 80), text: (el.innerText || '').slice(0, 40) }));

  // Disabled buttons without explanatory title/aria-label
  const disabledButtonsNoHint = [...(stage ? stage.querySelectorAll('button[disabled]') : [])].filter(el => {
    if (!vis(el)) return false;
    const title = (el.getAttribute('title') || '').trim();
    const aria = (el.getAttribute('aria-label') || '').trim();
    return !title && !aria;
  }).slice(0, 8).map(el => ({ slot: el.getAttribute('data-slot') || '', text: (el.innerText || '').trim().slice(0, 40), cls: String(el.className || '').slice(0, 60) }));

  // Roles & switches
  const switches = [...document.querySelectorAll('[role="switch"]')].filter(vis).map(el => ({
    aria: el.getAttribute('aria-label') || '',
    checked: el.getAttribute('aria-checked') || el.getAttribute('data-state') || '',
    slot: el.closest('[data-slot]')?.getAttribute('data-slot') || '',
  }));

  // Segmented / tablist contrast check
  const parseL = c => {
    if (!c) return null;
    const m = c.match(/oklch\\(\\s*([0-9.]+)/i);
    if (m) return Number(m[1]);
    const rgb = c.match(/rgba?\\(\\s*([0-9.]+)[,\\s]+([0-9.]+)[,\\s]+([0-9.]+)/i);
    if (!rgb) return null;
    const [r, g, b] = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])].map(v => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return y <= 0.008856 ? 9.033 * y : 1.16 * Math.cbrt(y) - 0.16;
  };
  const segmentedLowContrast = [];
  for (const group of document.querySelectorAll('[role="radiogroup"], [role="tablist"]')) {
    if (!vis(group)) continue;
    const trackBg = getComputedStyle(group).backgroundColor;
    const trackL = parseL(trackBg);
    const selected = group.querySelector('button[aria-checked="true"], button[aria-selected="true"], button[data-active="true"], button[data-state="active"]');
    if (!selected || trackL === null) continue;
    const selL = parseL(getComputedStyle(selected).backgroundColor);
    if (selL !== null && Math.abs(selL - trackL) < 0.02) {
      segmentedLowContrast.push({
        aria: group.getAttribute('aria-label') || group.getAttribute('data-slot') || '',
        trackBg, selectedBg: getComputedStyle(selected).backgroundColor,
        deltaL: Math.round(Math.abs(selL - trackL) * 1000) / 1000,
      });
    }
  }

  // Nested data-werden-ui inside workbench root
  const wbRoot = document.querySelector('[data-slot="research-workbench"]');
  const nestedWerdenUiElements = wbRoot ? [...wbRoot.querySelectorAll('[data-werden-ui]')].slice(0, 5).map(el => ({
    tag: el.tagName,
    slot: el.getAttribute('data-slot') || '',
    cls: String(el.className || '').slice(0, 80),
  })) : [];
  const nestedWerdenUi = nestedWerdenUiElements.length;

  // Chrome brand count (visible brand blocks in topbar/sidebar headers)
  const chromeBrandCount = [...document.querySelectorAll('[data-slot="research-topbar-brand"], [data-slot="research-sidebar-brand"], [data-slot="research-topbar"] [data-slot*="brand"]')].filter(vis).length;

  // Duplicate aria-label buttons inside visible modal/dialog containers
  const duplicateDialogAriaLabels = [];
  for (const container of document.querySelectorAll('[role="dialog"], [data-slot="research-settings-backdrop"], [data-slot="paper-import-modal"]')) {
    if (!vis(container)) continue;
    const counts = {};
    for (const btn of container.querySelectorAll('button[aria-label]')) {
      if (!vis(btn)) continue;
      const label = (btn.getAttribute('aria-label') || '').trim();
      if (!label) continue;
      counts[label] = (counts[label] || 0) + 1;
    }
    for (const [label, count] of Object.entries(counts)) {
      if (count > 1) duplicateDialogAriaLabels.push({ container: container.getAttribute('data-slot') || container.getAttribute('role') || 'dialog', label, count });
    }
  }

  // Empty states actionability
  const emptyStates = [...document.querySelectorAll('[data-slot="forum-empty"], .forum-empty, [data-slot="forum-unavailable"], [data-slot="research-home-inspiration-empty"], [data-slot="research-detail-guide"], [data-slot="research-first-topic"]')]
    .filter(vis)
    .map(el => ({
      slot: el.getAttribute('data-slot') || el.className.toString().slice(0, 40),
      title: (el.querySelector('h1,h2,h3,p')?.textContent || '').trim().slice(0, 40),
      hasAction: Boolean(el.querySelector('button:not([disabled]), a[href]')),
    }));

  // Tables headers check
  const tableHeaders = [...(stage ? stage.querySelectorAll('th') : [])].filter(vis).map(th => (th.innerText || '').replace(/\\s+/g, ' ').trim()).filter(Boolean);

  // Topbar vs content duplicate title
  const topbarTitleEl = document.querySelector('[data-slot="research-topbar-page-title"]');
  const topbarTitle = topbarTitleEl ? (topbarTitleEl.textContent || '').trim() : '';
  const contentHeadings = [...(stage ? stage.querySelectorAll('h1, h2') : [])].filter(vis).map(h => (h.innerText || '').replace(/\\s+/g, ' ').trim()).filter(Boolean);

  return {
    docOverflowX,
    overRight,
    maxCardNesting,
    worstCard,
    maxBgNesting,
    lucideSvgCount: lucideSvgs.length,
    lucideStrokeWidths,
    avatars,
    rowHeights,
    lineClampConflicts,
    disabledButtonsNoHint,
    switches,
    segmentedLowContrast,
    nestedWerdenUi,
    nestedWerdenUiElements,
    chromeBrandCount,
    duplicateDialogAriaLabels,
    emptyStates,
    tableHeaders,
    topbarTitle,
    contentHeadings,
    visibleText: stageText.slice(0, 12000),
    detailsTextCharCount: detailsTexts.reduce((n, t) => n + t.length, 0),
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
  };
})()`

async function runAuditCli() {
  const profile = argValue('--profile', process.env.WERDEN_PROFILE || 'werden-dev')
  const dshHome = argValue('--dsh-home', process.env.DSH_HOME || path.join(os.homedir(), '.dsh'))
  const outDir = path.resolve(argValue('--out', path.join('.tmp', 'ui-audit')))
  const staticOnly = hasFlag('--static-only')
  const strict = hasFlag('--strict')
  const width = Number(argValue('--width', '1440'))
  const height = Number(argValue('--height', '820'))
  mkdirSync(outDir, { recursive: true })

  const startedAt = new Date().toISOString()
  const findings = []
  const screens = {}
  const copySamples = []
  const a11yTotals = emptyA11yTotals()
  const focusTraps = []
  const externalRequired = [
    { item: '真实 OIDC 登录/注册完成态（需系统浏览器 + 邮箱验证码）', ruleId: 'P8' },
    { item: '真实外部大模型推理回合与质量', ruleId: 'P8' },
    { item: '真实论坛登录态发帖/回复/点赞写操作（需科研账号登录态）', ruleId: 'P8' },
  ]
  const notRun = [
    { item: '慢网/断网下的加载、降级、错误四态动态故障注入（本轮验证就绪态与游客只读，降级组件由单测覆盖）', ruleId: 'P8' },
    { item: '桌面宿主系统窗口控制栏（最小化/最大化/关闭按钮）', ruleId: 'P5' },
  ]

  // 1. Static source purity scan
  const staticResult = scanClientStaticSources(REPO_ROOT)
  findings.push(...staticResult.findings)
  const staticCopyResult = scanClientVisibleCopy(REPO_ROOT)
  findings.push(...staticCopyResult.findings)
  staticResult.copyScannedFiles = staticCopyResult.scannedFiles
  staticResult.copyFindings = staticCopyResult.findings

  if (staticOnly) {
    const finishedAt = new Date().toISOString()
    const scores = computePrincipleScores(findings)
    writeReports(outDir, { startedAt, finishedAt, profile, url: null, staticOnly: true, staticResult, findings, scores, screens, copySamples, externalRequired, notRun })
    finishWithFindings(findings, outDir, strict)
    return
  }

  // 2. Live browser audit
  const loginUrl = resolveLoginUrl(profile, dshHome)
  const { chromium } = resolvePlaywright()
  const executablePath = resolveChrome()
  const browser = await chromium.launch({ executablePath, headless: true })
  const pageErrors = []
  const api5xx = []
  const api4xx = []
  let prefsTrapped = 0
  let auxWritesTrapped = 0
  let firstRunWritesTrapped = 0
  const screenshots = []
  const capturedShots = []
  let contactSheetsInfo = null
  let contactSheetsError = null
  let settingsTabsCoverage = null
  let firstRunCoverage = null

  async function shot(page, name, label = undefined) {
    const file = path.join(outDir, `${name}.jpg`)
    await page.screenshot({ path: file, type: 'jpeg', quality: 86, timeout: 20000 })
    const base = path.basename(file)
    if (!screenshots.includes(base)) screenshots.push(base)
    const entry = { file: base, code: name, label: label || name, group: classifyContactSheetGroup({ file: base, code: name, label: label || name }) }
    const existing = capturedShots.find(item => item.file === base)
    if (existing) Object.assign(existing, entry)
    else capturedShots.push(entry)
    return base
  }

  // 清理旧次运行残留截图，避免总览大图混入历史图片
  for (const entry of readdirSync(outDir)) {
    if (/\.(jpe?g|png)$/i.test(entry)) rmSync(path.join(outDir, entry), { force: true })
  }

  try {
    const context = await browser.newContext({ viewport: { width, height } })
    await context.route('**/werden/api/preferences*', async route => {
      const req = route.request()
      if (req.method() === 'GET') return route.continue()
      prefsTrapped += 1
      let echo = {}
      try { echo = JSON.parse(req.postData() || '{}') } catch {}
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(echo) })
    })
    // 首启进度与引擎配置写入同样本地拦截，保证审查只读不污染开发数据根
    await context.route(/\/werden\/api\/first-run(?:\/|\?|$)/, async route => {
      const req = route.request()
      if (req.method() === 'GET') return route.continue()
      auxWritesTrapped += 1
      firstRunWritesTrapped += 1
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ state: null }) })
    })
    await context.route(/\/werden\/api\/settings\/engines(?:\/|\?|$)/, async route => {
      const req = route.request()
      if (req.method() === 'GET') return route.continue()
      auxWritesTrapped += 1
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    })
    const page = await context.newPage()
    page.on('pageerror', err => pageErrors.push(err.message))
    page.on('response', res => {
      const u = res.url()
      if (u.includes('/werden/api/')) {
        if (res.status() >= 500) api5xx.push(`${res.status()} ${u}`)
        else if (res.status() >= 400 && !u.includes('/events')) api4xx.push(`${res.status()} ${u}`)
      }
    })

    await page.goto(loginUrl, { waitUntil: 'domcontentloaded' })
    await page.locator('[data-werden-entry], [data-werden-ui], [role="dialog"]').first()
      .waitFor({ state: 'visible', timeout: 20000 }).catch(() => {})
    await sleep(1000)
    for (let k = 0; k < 4; k++) {
      await page.locator('[role="dialog"] button:visible').filter({ hasText: /^(继续|知道了|下一步|开始使用|完成|进入)/ }).last().click({ timeout: 2000 }).catch(() => {})
      await sleep(280)
    }
    await page.keyboard.press('Escape').catch(() => {})
    await ensureWorkbench(page)

    async function ensureSidebar(page) {
      if (await page.locator('[data-slot="research-sidebar"]').count() > 0) return true
      const t = page.locator('[data-slot="research-topbar-sidebar-toggle"], [data-slot="research-titlebar-sidebar-toggle"]').first()
      if (await t.count()) {
        await t.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {})
        await t.click().catch(() => {})
        await page.locator('[data-slot="research-sidebar"]').first().waitFor({ state: 'visible', timeout: 4000 }).catch(() => {})
        await sleep(400)
      }
      return await page.locator('[data-slot="research-sidebar"]').count() > 0
    }
    const sidebarReady = await ensureSidebar(page)
    if (!sidebarReady) {
      throw new Error('审查启动失败：未能进入科研工作台或展开左栏（请检查开发实例状态与 token）')
    }

    async function openScreen(page, screen) {
      await ensureSidebar(page)
      if (screen === 'session-library') {
        const btn = page.locator('[data-slot="research-sidebar-topic-session-library"]').first()
        if (await btn.count()) { await btn.click(); await sleep(1700) }
        return
      }
      const btn = page.locator(`[data-slot="research-sidebar-item"][data-screen="${screen}"]`).first()
      if (await btn.count()) { await btn.click(); await sleep(1300) }
    }

    async function clickPill(page, label) {
      const btn = page.locator('[data-slot="research-view-pill"] button[role="radio"]').filter({ hasText: label }).first()
      if (await btn.count()) { await btn.click(); await sleep(1000) }
    }

    async function closeDetail(page) {
      const collapse = page.locator('[data-slot="research-detail-collapse"]:visible').first()
      if (await collapse.count()) { await collapse.click({ force: true }).catch(() => {}); await sleep(400) }
      const closeTab = page.locator('[data-slot="research-detail"] button[aria-label^="关闭页签"]:visible').first()
      for (let i = 0; i < 3; i++) {
        const c = page.locator('[data-slot="research-detail"] button[aria-label^="关闭页签"]:visible').first()
        if (await c.count()) { await c.click({ force: true }).catch(() => {}); await sleep(250) } else break
      }
      if (closeTab && await closeTab.count()) await closeTab.click({ force: true }).catch(() => {})
    }

    // ---- P1: Sidebar collapse / expand ----
    await ensureSidebar(page)
    const sbBefore = await page.evaluate(() => {
      const host = document.querySelector('[data-werden-host="sidebar"]')
      const nav = document.querySelector('[data-slot="research-sidebar"]')
      const topbar = document.querySelector('[data-slot="research-topbar"]')
      const item = document.querySelector('[data-slot="research-sidebar-item"]')
      return {
        hostW: host ? Math.round(host.getBoundingClientRect().width * 10) / 10 : null,
        navW: nav ? Math.round(nav.getBoundingClientRect().width * 10) / 10 : null,
        itemW: item ? Math.round(item.getBoundingClientRect().width * 10) / 10 : null,
        sidebarBg: nav ? getComputedStyle(nav).backgroundColor : null,
        topbarBg: topbar ? getComputedStyle(topbar).backgroundColor : null,
      }
    })
    const toggleBtn = page.locator('[data-slot="research-topbar-sidebar-toggle"], [data-slot="research-titlebar-sidebar-toggle"]').first()
    await toggleBtn.waitFor({ state: 'visible', timeout: 8000 })
    await toggleBtn.click()
    await sleep(900)
    const sbCollapsed = await page.evaluate(() => {
      const host = document.querySelector('[data-werden-host="sidebar"]')
      return {
        hostW: host ? Math.round(host.getBoundingClientRect().width * 10) / 10 : null,
        navCount: document.querySelectorAll('[data-slot="research-sidebar"]').length,
      }
    })
    await shot(page, 'p1-sidebar-collapsed', '全局左栏 · 收起 0 宽')
    if (sbCollapsed.hostW !== null && sbCollapsed.hostW > 1) {
      findings.push({
        ruleId: 'P1', severity: 'P1', title: '左栏收起后残留宽度',
        page: '全局左栏', location: '[data-werden-host="sidebar"]',
        screenshot: 'p1-sidebar-collapsed.jpg', measured: sbCollapsed.hostW, expected: '0px',
        fix: '收起时对宿主 grid 首列设置 0px 并折叠侧栏渲染。',
      })
    }
    if (sbCollapsed.navCount !== 0) {
      findings.push({
        ruleId: 'P1', severity: 'P1', title: '左栏收起后侧栏节点仍残留 DOM',
        page: '全局左栏', location: '[data-slot="research-sidebar"]',
        screenshot: 'p1-sidebar-collapsed.jpg', measured: sbCollapsed.navCount, expected: 0,
        fix: '折叠态直接返回 null，不渲染紧凑窄轨。',
      })
    }
    await ensureSidebar(page)
    await sleep(600)
    const sbAfter = await page.evaluate(() => {
      const host = document.querySelector('[data-werden-host="sidebar"]')
      const item = document.querySelector('[data-slot="research-sidebar-item"]')
      return {
        hostW: host ? Math.round(host.getBoundingClientRect().width * 10) / 10 : null,
        itemW: item ? Math.round(item.getBoundingClientRect().width * 10) / 10 : null,
      }
    })
    if (sbBefore.hostW !== null && sbAfter.hostW !== null && Math.abs(sbAfter.hostW - sbBefore.hostW) > 3) {
      findings.push({
        ruleId: 'P1', severity: 'P1', title: '左栏展开后宽度未恢复原值',
        page: '全局左栏', location: '[data-werden-host="sidebar"]',
        screenshot: null, measured: { before: sbBefore.hostW, after: sbAfter.hostW }, expected: `≈${sbBefore.hostW}px`,
        fix: '展开时恢复折叠前缓存的精确内联列宽。',
      })
    }
    if (sbBefore.sidebarBg && sbBefore.topbarBg && sbBefore.sidebarBg !== sbBefore.topbarBg) {
      findings.push({
        ruleId: 'P1', severity: 'P2', title: '顶栏与左栏 L 型框底色不一致',
        page: '全局骨架', location: '[data-slot="research-topbar"] vs [data-slot="research-sidebar"]',
        screenshot: null, measured: { topbar: sbBefore.topbarBg, sidebar: sbBefore.sidebarBg }, expected: '两者同用 --sidebar 底色连续一体',
        fix: '顶栏与侧栏统一使用 bg-sidebar / --sidebar 令牌。',
      })
    }
    screens['sidebar'] = { before: sbBefore, collapsed: sbCollapsed, after: sbAfter }

    async function runA11yOnPage(pageArg, rootSelector, pageName, shotFile) {
      const a11y = await pageArg.evaluate(auditA11yInPage, rootSelector ?? null)
      if (!a11y) return null
      accumulateA11yTotals(a11yTotals, a11y)
      findings.push(...analyzeA11yFindings(a11y, pageName, shotFile))
      return a11y
    }

    async function checkFocusTrap(pageArg, modalSelector, pageName, shotFile, presses = 40) {
      const info = await pageArg.evaluate(sel => {
        const modal = document.querySelector(sel)
        if (!modal) return { found: false, focusables: 0 }
        const nodes = [...modal.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])')]
          .filter(el => {
            const r = el.getBoundingClientRect()
            const s = getComputedStyle(el)
            return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'
          })
        if (nodes.length > 0) nodes[0].focus()
        return { found: true, focusables: nodes.length, first: nodes[0] ? (nodes[0].innerText || nodes[0].getAttribute('aria-label') || '').trim().slice(0, 30) : '' }
      }, modalSelector)
      if (!info.found) return { found: false, presses, escapes: presses }
      let escapes = 0
      for (let i = 0; i < presses; i++) {
        await pageArg.keyboard.press('Tab')
        const inside = await pageArg.evaluate(sel => Boolean(document.activeElement && document.activeElement.closest(sel)), modalSelector)
        if (!inside) escapes += 1
      }
      const result = { found: true, focusables: info.focusables, first: info.first, presses, escapes }
      focusTraps.push({ page: pageName, selector: modalSelector, ...result })
      if (escapes > 0) {
        findings.push({
          ruleId: 'P6', severity: 'P1', title: '模态弹窗未限制键盘焦点（Tab 逃逸到背景内容）',
          page: pageName, location: modalSelector, screenshot: shotFile,
          measured: result, expected: '打开弹窗后 Tab / Shift+Tab 焦点循环限制在最顶层弹窗内（WCAG 2.4.3 / ui-ux-pro-max Modal Focus）',
          fix: '在应用根节点挂载全局模态焦点陷阱（监听 Tab 并在最顶层 [role="dialog"][aria-modal="true"] 内循环焦点）。',
        })
      }
      return result
    }

    // ---- Screen measurements across all main screens ----
    const measureCurrent = async (pageName, name, extra = {}) => {
      await sleep(500)
      const m = await page.evaluate(MEASURE_SCREEN_FN)
      const file = await shot(page, name, pageName)
      screens[name] = { page: pageName, ...m, ...extra }
      copySamples.push({ page: pageName, text: m.visibleText, screenshot: file })
      analyzeScreenMetrics(pageName, name, m, file)
      const a11y = await runA11yOnPage(page, null, pageName, file)
      if (a11y) screens[name].a11y = a11y
      return { m, file }
    }

    function analyzeScreenMetrics(pageName, screenKey, m, shotFile) {
      // P1 duplicate page title
      if (m.topbarTitle && m.contentHeadings.some(h => h === m.topbarTitle || h.startsWith(`${m.topbarTitle} `) || h.startsWith(`${m.topbarTitle}·`))) {
        findings.push({
          ruleId: 'P1', severity: 'P1', title: '正文重复印顶栏同名大标题',
          page: pageName, location: `顶栏标题「${m.topbarTitle}」与正文 H1/H2`,
          screenshot: shotFile, measured: { topbarTitle: m.topbarTitle, contentHeadings: m.contentHeadings.slice(0, 3) },
          expected: '页面标题由顶栏统一承载，正文不再重复印同名大标题',
          fix: '去掉正文首行重复的 H1，仅保留上下文 chip/返回动作或改为局部小节标题。',
        })
      }
      // P2 nested data-werden-ui
      if (m.nestedWerdenUi > 0) {
        const firstNested = m.nestedWerdenUiElements?.[0]
        const desc = firstNested ? `${firstNested.tag}${firstNested.slot ? `[data-slot="${firstNested.slot}"]` : ''}` : '未知子节点'
        findings.push({
          ruleId: 'P2', severity: 'P1', title: '工作台内层重复挂 data-werden-ui 导致暗色重置',
          page: pageName, location: `[data-slot="research-workbench"] 后代 [data-werden-ui] × ${m.nestedWerdenUi}（${desc}）`,
          screenshot: shotFile, measured: m.nestedWerdenUiElements || m.nestedWerdenUi, expected: 0,
          fix: '移除子页面/嵌入页内层重复的 data-werden-ui 属性，使其继承工作台主题令牌。',
        })
      }
      // P5 duplicated chrome brand
      if (m.chromeBrandCount > 1) {
        findings.push({
          ruleId: 'P5', severity: 'P2', title: '顶栏/左栏同时重复渲染品牌标识',
          page: pageName, location: 'research-topbar-brand',
          screenshot: shotFile, measured: m.chromeBrandCount, expected: '顶部外框只保留 1 处品牌标识',
          fix: '在侧栏展开时隐藏顶栏重复品牌文字。',
        })
      }
      // P6 duplicate aria-label buttons in modal/dialog
      if ((m.duplicateDialogAriaLabels || []).length > 0) {
        const dup = m.duplicateDialogAriaLabels[0]
        findings.push({
          ruleId: 'P6', severity: 'P2', title: '弹窗内存在两个同名可交互按钮',
          page: pageName, location: `${dup.container} button[aria-label="${dup.label}"] × ${dup.count}`,
          screenshot: shotFile, measured: m.duplicateDialogAriaLabels, expected: '可交互按钮 aria-label 唯一且语义准确',
          fix: '为遮罩关闭按钮改用独立 aria-label（如「点击遮罩关闭设置」），避免与弹窗头部关闭按钮同名。',
        })
      }
      // P2 low-contrast segmented controls
      for (const seg of m.segmentedLowContrast) {
        findings.push({
          ruleId: 'P3', severity: 'P2', title: '分段控件轨道与选中态明度差不足',
          page: pageName, location: `segmented «${seg.aria}»`,
          screenshot: shotFile, measured: seg, expected: '轨道与选中浮块明度差 ≥ 0.02（建议 0.05+）',
          fix: '统一使用 --foreground/6% 轨道 + bg-card 选中块，深色下轨道背景取 --background。',
        })
      }
      // P3 container nesting
      if (m.maxCardNesting > 2) {
        findings.push({
          ruleId: 'P3', severity: 'P1', title: '带边框圆角容器嵌套过深（>2 层）',
          page: pageName, location: m.worstCard?.slot || m.worstCard?.cls || '主舞台容器',
          screenshot: shotFile, measured: { maxCardNesting: m.maxCardNesting, worstCard: m.worstCard }, expected: '常规页面 ≤ 2 层（目标 ≤ 1 层）',
          fix: '去掉外层无意义白壳/边框壳，卡片内改用留白与 1px 分割线分组。',
        })
      }
      // P4 icon stroke-width
      const badStrokes = Object.entries(m.lucideStrokeWidths).filter(([sw]) => sw && !/^1\.5(px)?$/.test(sw.trim()))
      if (badStrokes.length > 0) {
        findings.push({
          ruleId: 'P4', severity: 'P1', title: '线性图标线宽不统一（存在非 1.5px 图标）',
          page: pageName, location: `[data-werden-ui] svg.lucide`,
          screenshot: shotFile, measured: Object.fromEntries(badStrokes), expected: '全部可见 Lucide 图标计算 stroke-width = 1.5px',
          fix: '确保 [data-werden-ui] svg.lucide { stroke-width: 1.5 } 生效，组件同时传 strokeWidth={1.5}。',
        })
      }
      // P4 avatar sizes
      if (m.avatars.agentSelectTrigger && (m.avatars.agentSelectTrigger.w < 24 || m.avatars.agentSelectTrigger.h < 24)) {
        findings.push({
          ruleId: 'P4', severity: 'P2', title: '顶栏分身头像尺寸偏小',
          page: pageName, location: '[data-slot="research-agent-select-trigger"] 头像',
          screenshot: shotFile, measured: m.avatars.agentSelectTrigger, expected: '≥ 26px',
          fix: '将顶栏触发器头像尺寸提升至 26–28px。',
        })
      }
      for (const av of m.avatars.agentPresetItems) {
        if (av.w < 34 || av.h < 34) {
          findings.push({
            ruleId: 'P4', severity: 'P2', title: '分身下拉列表头像低于可读阈值',
            page: pageName, location: '[data-slot="research-agent-preset"] 头像',
            screenshot: shotFile, measured: av, expected: '≥ 34px（推荐 34–36px）',
            fix: '将下拉列表头像调整至 34–36px 并保持单层铺满。',
          })
        }
        if (av.badgeCenterOffset !== null && av.badgeCenterOffset < av.w * 0.42) {
          findings.push({
            ruleId: 'P4', severity: 'P2', title: '头像星标/徽标遮挡主体',
            page: pageName, location: '[data-slot="research-agent-preset"] 头像角标',
            screenshot: shotFile, measured: av, expected: '角标中心偏移 ≥ 0.42×头像宽，缩在右下角外角',
            fix: '缩小徽标为 size-3 并置于 -right-1.5 -bottom-1.5。',
          })
        }
      }
      // P5 row heights uniformity
      for (const [key, heights] of Object.entries(m.rowHeights)) {
        if (heights.length >= 2) {
          const min = Math.min(...heights), max = Math.max(...heights)
          if (max - min > 1.5) {
            findings.push({
              ruleId: 'P5', severity: 'P1', title: `同类列表行高不一致（${key}）`,
              page: pageName, location: key,
              screenshot: shotFile, measured: { min, max, heights: heights.slice(0, 12) }, expected: '同类列表行高完全一致（偏差 ≤ 1px）',
              fix: '统一行固定高度并给 flex 子项加 shrink-0，副标题单行 truncate。',
            })
          }
        }
      }
      if (m.lineClampConflicts.length > 0) {
        findings.push({
          ruleId: 'P5', severity: 'P2', title: '副标题/文本混用 line-clamp 与 ellipsis 截断',
          page: pageName, location: m.lineClampConflicts[0].cls || m.lineClampConflicts[0].tag,
          screenshot: shotFile, measured: m.lineClampConflicts, expected: '单行副标题统一 truncate，多行摘要统一 line-clamp-N，不混用冲突',
          fix: '单行改用 truncate；多行改用 line-clamp-N 去掉 text-overflow: ellipsis / nowrap。',
        })
      }
      if (m.docOverflowX > 1) {
        findings.push({
          ruleId: 'P5', severity: 'P1', title: `页面存在横向溢出（${m.docOverflowX}px）`,
          page: pageName, location: 'document.documentElement', screenshot: shotFile,
          measured: { docOverflowX: m.docOverflowX, overRight: m.overRight.slice(0, 3) }, expected: 'scrollWidth ≤ innerWidth',
          fix: '为溢出的网格/表/工具栏补齐 min-w-0、overflow-x-auto 或响应式折行。',
        })
      }
      if (m.overRight.length > 0) {
        findings.push({
          ruleId: 'P5', severity: 'P1', title: '主舞台元素超出右边界被裁切',
          page: pageName, location: m.overRight[0].slot || m.overRight[0].cls || 'stage',
          screenshot: shotFile, measured: m.overRight.slice(0, 4), expected: '主舞台内元素不超过视口右边界（横向滚动容器除外）',
          fix: '给容器加 min-w-0 与合理 max-w/overflow 约束。',
        })
      }
      // P6 disabled buttons without hint
      if (m.disabledButtonsNoHint.length > 0) {
        findings.push({
          ruleId: 'P6', severity: 'P2', title: '存在无说明的置灰按钮',
          page: pageName, location: m.disabledButtonsNoHint[0].slot || m.disabledButtonsNoHint[0].text || 'button[disabled]',
          screenshot: shotFile, measured: m.disabledButtonsNoHint, expected: '永久置灰按钮必须有 title/aria-label 说明原因，或改为可用动作',
          fix: '为禁用按钮补 title 原因说明，或替换为真实可用入口。',
        })
      }
      // P7 empty state without action
      for (const es of m.emptyStates) {
        if (!es.hasAction && /没有|暂无|尚未|未启用|为空|未配置|未开放/.test(es.title)) {
          findings.push({
            ruleId: 'P7', severity: 'P2', title: '空态缺少下一步可点按钮',
            page: pageName, location: es.slot, screenshot: shotFile,
            measured: es, expected: '空态需包含「为什么空 + 下一步可点动作按钮」',
            fix: '在 EmptyContent 中增加清空筛选/查看全部/新建/重试等真实按钮。',
          })
        }
      }
      // Tables raw english keys
      const rawHeaders = m.tableHeaders.filter(h => RAW_TECH_COPY_RULES.find(r => r.id === 'raw-metric-key')?.re.test(h))
      if (rawHeaders.length > 0) {
        findings.push({
          ruleId: '7'.replace('7', 'P7'), severity: 'P2', title: '表格表头直出未翻译英文指标键名',
          page: pageName, location: 'table th', screenshot: shotFile,
          measured: rawHeaders.slice(0, 8), expected: '表头使用中文全称/可读短名，原始键放 title 提示',
          fix: '在 METRIC_ZH 补齐映射并去掉方向符号的「—」占位。',
        })
      }
    }

    // Home
    await openScreen(page, 'home')
    await clickPill(page, '对话')
    await measureCurrent('对话首页', 'home')

    // Home popovers (portal check + row heights)
    const selectTrigger = page.locator('[data-slot="research-agent-select-trigger"]').first()
    if (await selectTrigger.count()) {
      await selectTrigger.click()
      await sleep(600)
      const portalInfo = await page.evaluate(() => {
        const list = document.querySelector('[data-slot="research-agent-select-list"]')
        const items = [...document.querySelectorAll('[data-slot="research-agent-select-list"] [data-slot="research-agent-preset"]')]
        return {
          found: Boolean(list),
          inPortal: Boolean(list?.closest('[data-werden-portal]')),
          inWerdenUi: Boolean(list?.closest('[data-werden-ui]')),
          itemHeights: items.map(el => Math.round(el.getBoundingClientRect().height * 10) / 10),
          itemCount: items.length,
        }
      })
      screens['agent-dropdown'] = portalInfo
      if (!portalInfo.inWerdenUi || !portalInfo.inPortal) {
        findings.push({
          ruleId: 'P2', severity: 'P1', title: '弹层未挂载在工作台 PortalContainer 内',
          page: '对话首页 / 顶栏分身下拉', location: '[data-slot="research-agent-select-list"]',
          screenshot: null, measured: portalInfo, expected: 'Popover 挂载于 [data-werden-portal] 且在 [data-werden-ui] 作用域内',
          fix: '为 PopoverContent 显式传入 container={usePortalContainer()}。',
        })
      }
      const heights = portalInfo.itemHeights
      if (heights.length >= 2 && Math.max(...heights) - Math.min(...heights) > 1.5) {
        findings.push({
          ruleId: 'P5', severity: 'P1', title: '分身下拉列表行高被 flex 压缩不一致',
          page: '对话首页 / 顶栏分身下拉', location: '[data-slot="research-agent-preset"]',
          screenshot: 'agent-dropdown.jpg', measured: heights, expected: '全部列表项等高（如 56px）且不被 max-h 容器压缩',
          fix: '给列表项加 shrink-0 与固定行高 h-14，副标题用 truncate。',
        })
      }
      await page.locator('[data-slot="research-agent-select-list"]').first().screenshot({ path: path.join(outDir, 'agent-dropdown.png') }).catch(() => {})
      screenshots.push('agent-dropdown.png')
      if (!capturedShots.some(item => item.file === 'agent-dropdown.png')) {
        capturedShots.push({ file: 'agent-dropdown.png', code: 'agent-dropdown', label: '顶栏分身选择下拉' })
      }
      await page.keyboard.press('Escape').catch(() => {})
      await sleep(300)
    }

    // Composer model panel portal check
    const modelTrigger = page.locator('[data-slot="composer-model-trigger"]').first()
    if (await modelTrigger.count()) {
      await modelTrigger.click()
      await sleep(600)
      const modelPortal = await page.evaluate(() => {
        const panel = document.querySelector('[data-slot="composer-model-panel"]')
        return { found: Boolean(panel), inPortal: Boolean(panel?.closest('[data-werden-portal]')), inWerdenUi: Boolean(panel?.closest('[data-werden-ui]')) }
      })
      if (!modelPortal.inPortal || !modelPortal.inWerdenUi) {
        findings.push({
          ruleId: 'P2', severity: 'P1', title: '模型面板未挂载在工作台 PortalContainer 内',
          page: '对话首页 / 输入舱', location: '[data-slot="composer-model-panel"]',
          screenshot: null, measured: modelPortal, expected: '挂载于 [data-werden-portal] 且在 [data-werden-ui] 内',
          fix: '传入 container={usePortalContainer()}。',
        })
      }
      await page.keyboard.press('Escape').catch(() => {})
      await sleep(250)
    }

    // Settings (open via user menu) — open modal, check duplicate close buttons, measure tabs, appearance & frame modes
    await openScreen(page, 'home')
    const userTrigger = page.locator('[data-slot="research-sidebar-user-trigger"]').first()
    await userTrigger.click()
    await sleep(450)
    const userMenuPortal = await page.evaluate(() => {
      const menu = document.querySelector('[data-slot="research-user-menu"]')
      return { found: Boolean(menu), inPortal: Boolean(menu?.closest('[data-werden-portal]')), inWerdenUi: Boolean(menu?.closest('[data-werden-ui]')) }
    })
    if (!userMenuPortal.inPortal || !userMenuPortal.inWerdenUi) {
      findings.push({
        ruleId: 'P2', severity: 'P1', title: '用户菜单未挂载在工作台 PortalContainer 内',
        page: '左下角用户菜单', location: '[data-slot="research-user-menu"]',
        screenshot: null, measured: userMenuPortal, expected: '在 [data-werden-portal] 与 [data-werden-ui] 内',
        fix: '传入 container={usePortalContainer()}。',
      })
    }
    async function collectVisibleText(pageArg, selector) {
      return pageArg.evaluate((sel) => {
        const root = sel ? document.querySelector(sel) : document.body
        if (!root) return ''
        const parts = []
        const walk = (node) => {
          if (node.nodeType === 3) { const t = node.textContent || ''; if (t.trim()) parts.push(t.trim()); return }
          if (node.nodeType !== 1) return
          const tag = node.tagName
          if (tag === 'DETAILS' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return
          const s = getComputedStyle(node)
          if (s.display === 'none' || s.visibility === 'hidden') return
          for (const c of node.childNodes) walk(c)
        }
        walk(root)
        return parts.join(' ')
      }, selector || null)
    }
    const loginMenuItem = page.locator('[data-slot="research-user-menu-login"]:visible').first()
    if (await loginMenuItem.count()) {
      await loginMenuItem.click().catch(() => {})
      await sleep(600)
      const accDlg = page.locator('[data-slot="research-account-dialog"]:visible').first()
      if (await accDlg.count()) {
        const accShot = await shot(page, 'account-dialog', '科研账号弹窗')
        copySamples.push({ page: '左下角用户菜单 / 科研账号弹窗', text: await collectVisibleText(page, '[data-slot="research-account-dialog"]'), screenshot: accShot })
        await runA11yOnPage(page, '[data-slot="research-account-dialog"]', '左下角用户菜单 / 科研账号弹窗', accShot)
        await page.locator('[data-slot="research-account-dialog-close"]:visible').first().click().catch(() => {})
        await sleep(350)
        await userTrigger.click().catch(() => {})
        await sleep(400)
      }
    }
    const settingsItem = page.locator('[data-slot="research-user-menu-settings"]').last()
    if (await settingsItem.count()) {
      await settingsItem.click()
      await sleep(1000)
    }

    // ---- All settings tabs (dynamic enumeration, 100% coverage) ----
    await page.locator('[data-slot="research-settings"]').first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {})
    const settingsTabsAudit = await page.evaluate(() => {
      const seen = new Set()
      const out = []
      for (const el of document.querySelectorAll('[data-slot="research-settings-tab"][data-tab]')) {
        const r = el.getBoundingClientRect()
        if (r.width <= 4 || r.height <= 4) continue
        const id = el.getAttribute('data-tab') || ''
        if (!id || seen.has(id)) continue
        seen.add(id)
        const firstLine = (el.innerText || '').split(/\r?\n/).map(s => s.trim()).find(Boolean) || el.getAttribute('title') || id
        out.push({ id, label: firstLine })
      }
      return out
    })
    const settingsTabsVisitedAudit = []
    for (const tab of settingsTabsAudit) {
      const tabLoc = page.locator(`[data-slot="research-settings-tab"][data-tab="${tab.id}"]:visible`).first()
      if (!(await tabLoc.count())) continue
      await tabLoc.click()
      await sleep(550)
      const shotFile = await shot(page, `settings-${tab.id}`, `设置 · ${tab.label}`)
      const tabText = await collectVisibleText(page, '[data-slot="research-settings-backdrop"]')
      copySamples.push({ page: `设置 / ${tab.label}`, text: tabText, screenshot: shotFile })
      const tabMetrics = await page.evaluate(() => {
        const section = document.querySelector('[data-slot="research-settings-section"]')
        const backdrop = document.querySelector('[data-slot="research-settings-backdrop"]')
        if (!section) return { found: false }
        const sr = section.getBoundingClientRect()
        const overflow = []
        for (const el of section.querySelectorAll('*')) {
          const r = el.getBoundingClientRect()
          if (r.width <= 4 || r.height <= 4) continue
          const s = getComputedStyle(el)
          if (s.display === 'none' || s.visibility === 'hidden') continue
          let clipped = false
          let p = el.parentElement
          while (p && p !== section) {
            const ox = getComputedStyle(p).overflowX
            if (ox && ox !== 'visible') { clipped = true; break }
            p = p.parentElement
          }
          if (!clipped && r.right > sr.right + 2 && r.left < sr.right) {
            overflow.push({ tag: el.tagName, slot: el.getAttribute('data-slot') || '', over: Math.round(r.right - sr.right), text: (el.innerText || '').replace(/\s+/g, ' ').slice(0, 40) })
          }
        }
        const dup = []
        if (backdrop) {
          const counts = {}
          for (const btn of backdrop.querySelectorAll('button[aria-label]')) {
            const r = btn.getBoundingClientRect()
            if (r.width <= 4 || r.height <= 4) continue
            const label = (btn.getAttribute('aria-label') || '').trim()
            if (label) counts[label] = (counts[label] || 0) + 1
          }
          for (const [label, count] of Object.entries(counts)) if (count > 1) dup.push({ label, count })
        }
        return {
          found: true,
          sectionOverflowX: Math.max(0, section.scrollWidth - section.clientWidth),
          overflow: overflow.slice(0, 6),
          nestedWerdenUi: backdrop ? backdrop.querySelectorAll('[data-werden-ui]').length : 0,
          duplicateLabels: dup,
          textLength: (section.innerText || '').length,
          heading: (section.querySelector('h2, h3')?.textContent || '').trim().slice(0, 80),
        }
      })
      screens[`settings-${tab.id}`] = { page: `设置 · ${tab.label}`, tabId: tab.id, label: tab.label, ...tabMetrics }
      const tabA11y = await runA11yOnPage(page, '[data-slot="research-settings-backdrop"]', `设置 · ${tab.label}`, shotFile)
      if (tabA11y) screens[`settings-${tab.id}`].a11y = tabA11y
      settingsTabsVisitedAudit.push({ id: tab.id, label: tab.label })
      if (tabMetrics.found && (tabMetrics.sectionOverflowX > 2 || tabMetrics.overflow.length > 0)) {
        findings.push({
          ruleId: 'P5', severity: 'P2', title: '设置页签内容向右溢出弹窗内容区',
          page: `设置 · ${tab.label}`, location: `[data-slot="research-settings-section"] (${tab.id})`,
          screenshot: shotFile, measured: { sectionOverflowX: tabMetrics.sectionOverflowX, overflow: tabMetrics.overflow },
          expected: '内容区不允许横向溢出（宽表格/代码块需放入横向滚动容器）',
          fix: '对宽表格或路径/代码块添加 min-w-0 与 overflow-x-auto 容器。',
        })
      }
      if (tabMetrics.found && tabMetrics.duplicateLabels.length > 0) {
        findings.push({
          ruleId: 'P6', severity: 'P2', title: '设置页签弹窗内存在同名可交互按钮',
          page: `设置 · ${tab.label}`, location: '[data-slot="research-settings-backdrop"]',
          screenshot: shotFile, measured: tabMetrics.duplicateLabels,
          expected: '弹窗与遮罩内 aria-label 不重名', fix: '为遮罩按钮使用独立 aria-label。',
        })
      }
    }
    settingsTabsCoverage = { discovered: settingsTabsAudit.length, visited: settingsTabsVisitedAudit }

    // P2 frame modes & tokens via Appearance tab
    const appearanceTab = page.locator('[data-slot="research-settings-tab"][data-tab="appearance"]:visible').first()
    if (await appearanceTab.count()) {
      await appearanceTab.click()
      await sleep(750)
      // Duplicate close buttons check inside settings modal + backdrop
      const closeBtns = await page.locator('[data-werden-ui] button[aria-label="关闭设置窗"]:visible').count()
      if (closeBtns > 1) {
        findings.push({
          ruleId: 'P6', severity: 'P2', title: '设置弹窗存在重复的「关闭设置窗」按钮',
          page: '设置弹窗', location: '[data-slot="research-settings-backdrop"] button[aria-label="关闭设置窗"] + 头部关闭按钮',
          screenshot: 'settings-appearance.jpg', measured: closeBtns, expected: 1,
          fix: '外层遮罩改用独立 aria-label（如「点击遮罩关闭设置」），避免两个同名可交互按钮与自动化歧义。',
        })
      }
      const settingsDupLabels = await page.evaluate(() => {
        const backdrop = document.querySelector('[data-slot="research-settings-backdrop"]')
        if (!backdrop) return []
        const counts = {}
        for (const btn of backdrop.querySelectorAll('button[aria-label]')) {
          const r = btn.getBoundingClientRect()
          if (r.width <= 4 || r.height <= 4) continue
          const label = (btn.getAttribute('aria-label') || '').trim()
          if (label) counts[label] = (counts[label] || 0) + 1
        }
        return Object.entries(counts).filter(([, n]) => n > 1).map(([label, n]) => ({ label, count: n }))
      })
      if (settingsDupLabels.length > 0 && closeBtns <= 1) {
        findings.push({
          ruleId: 'P6', severity: 'P2', title: '设置弹窗与遮罩内存在同名可交互按钮',
          page: '设置弹窗', location: '[data-slot="research-settings-backdrop"]',
          screenshot: 'settings-appearance.jpg', measured: settingsDupLabels, expected: '弹窗与遮罩内 aria-label 不重名',
          fix: '为遮罩按钮设置独立 aria-label。',
        })
      }
      const appearanceMeasure = async (modeLabel, shotName, shotLabel = undefined) => {
        await sleep(600)
        const tokens = await page.evaluate(() => {
          const wb = document.querySelector('[data-slot="research-workbench"]')
          const sb = document.querySelector('[data-slot="research-sidebar"]')
          const cs = wb ? getComputedStyle(wb) : null
          return {
            dark: wb?.classList.contains('dark') ?? false,
            skin: wb?.getAttribute('data-theme'),
            sidebar: cs?.getPropertyValue('--sidebar').trim(),
            background: cs?.getPropertyValue('--background').trim(),
            card: cs?.getPropertyValue('--card').trim(),
            primary: cs?.getPropertyValue('--primary').trim(),
            mutedForeground: cs?.getPropertyValue('--muted-foreground').trim(),
            forumPaper: cs?.getPropertyValue('--forum-paper').trim(),
            renderedSidebarBg: sb ? getComputedStyle(sb).backgroundColor : null,
          }
        })
        screens[`theme-${modeLabel}`] = tokens
        const themeShot = await shot(page, shotName, shotLabel || '设置 · 外观与阅读')
        const themeA11y = await runA11yOnPage(page, '[data-slot="research-settings-backdrop"]', `设置 · 外观与阅读（${modeLabel}）`, themeShot)
        if (themeA11y) screens[`theme-${modeLabel}`].a11y = themeA11y
        return tokens
      }
      await appearanceMeasure('default', 'settings-appearance', '设置 · 外观与阅读')
      copySamples.push({ page: '设置弹窗 / 外观与阅读', text: await collectVisibleText(page, '[data-slot="research-settings-backdrop"]'), screenshot: 'settings-appearance.jpg' })
      screens['settings-modal'] = await page.evaluate(MEASURE_SCREEN_FN)
      // Check skin tiles count
      const skinCount = await page.locator('[data-slot="research-skin-tile"]').count()
      if (skinCount < 9) {
        findings.push({
          ruleId: 'P2', severity: 'P1', title: '外观皮肤色板数量不足 9 套',
          page: '设置弹窗 / 外观与阅读', location: '[data-slot="research-skin-tile"]',
          screenshot: 'settings-appearance.jpg', measured: skinCount, expected: '≥ 9',
          fix: '补齐 9 套皮肤色板网格。',
        })
      }
      // Appearance is skin × light/dark. Walk both modes and check the depth ladder each skin promises:
      // light = near-white card on a light stage; dark = sidebar < stage < card, all well below mid-grey.
      const modeGroup = page.locator('[role="radiogroup"][aria-label="明暗外观"]').first()
      if (await modeGroup.count()) {
        for (const [label, key] of [['深色', 'dark'], ['浅色', 'light']]) {
          const btn = modeGroup.locator('button[role="radio"]').filter({ hasText: label }).first()
          if (!(await btn.count())) continue
          await btn.click()
          await sleep(550)
          const t = await appearanceMeasure(key, `theme-${key}-settings`, `设置 · 外观与阅读（${label}）`)
          const sbL = parseLightness(t.sidebar), bgL = parseLightness(t.background), cardL = parseLightness(t.card)
          if (t.dark !== (key === 'dark')) {
            findings.push({
              ruleId: 'P2', severity: 'P1', title: `明暗外观选「${label}」后工作台未切换`,
              page: `设置 / 明暗外观（${label}）`, location: '[data-slot="research-workbench"].dark', screenshot: `theme-${key}-settings.jpg`,
              measured: t, expected: key === 'dark' ? '根节点带 dark class' : '根节点无 dark class',
              fix: '检查 colorMode 偏好写入与 resolveColorMode，确保明暗只由用户选择或宿主决定。',
            })
          }
          if (key === 'light' && cardL !== null && cardL < 0.95) {
            findings.push({
              ruleId: 'P2', severity: 'P2', title: '浅色模式卡片表面不够浮起',
              page: '设置 / 浅色', location: '--card', screenshot: `theme-${key}-settings.jpg`,
              measured: { card: t.card, L: cardL }, expected: 'L ≥ 0.95', fix: '核对生成的 agent-ui-themes.css 浅色 --card。',
            })
          }
          if (key === 'dark' && [sbL, bgL, cardL].every(v => v !== null) && !(sbL < bgL && bgL < cardL && cardL < 0.4)) {
            findings.push({
              ruleId: 'P2', severity: 'P1', title: '深色模式层级倒置或过亮',
              page: '设置 / 深色', location: '--sidebar / --background / --card', screenshot: `theme-${key}-settings.jpg`,
              measured: { sidebar: sbL, background: bgL, card: cardL }, expected: 'sidebar < background < card < 0.4',
              fix: '核对生成的 agent-ui-themes.css 深色令牌，不要在跨壳样式里重写调色。',
            })
          }
        }
      }
      await page.locator('[data-slot="research-settings-reset-appearance"]').first().click().catch(() => {})
      await sleep(500)
    }
    // Close settings modal
    const settingsTrap = await checkFocusTrap(page, '[data-slot="research-settings"]', '设置弹窗', 'settings-appearance.jpg', 40)
    if (screens['settings-modal']) screens['settings-modal'].focusTrap = settingsTrap
    const settingsClose = page.locator('[data-slot="research-settings-close"]:visible').first()
    if (await settingsClose.count()) { await settingsClose.click({ force: true }).catch(() => {}); await sleep(450) }

    // ---- First-run onboarding: all 4 stages (read-only; first-run writes are trapped) ----
    await openScreen(page, 'home')
    await userTrigger.click().catch(() => {})
    await sleep(400)
    const firstRunMenuItem = page.locator('[data-slot="research-user-menu-first-run"]').first()
    if (await firstRunMenuItem.count()) {
      await firstRunMenuItem.click()
      await page.locator('[data-slot="research-first-run-modal"]').first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {})
      await sleep(700)
      const readFr = async () => page.evaluate(() => {
        const panel = document.querySelector('[data-slot="research-first-run-panel"]')
        const active = [...document.querySelectorAll('[data-slot="stage-stepper"] button')].find(b => b.getAttribute('aria-current') === 'step')
        const heading = panel?.querySelector('h3')?.textContent?.trim() || ''
        const subheading = panel?.querySelector('h2')?.textContent?.trim() || ''
        const counter = panel
          ? [...panel.querySelectorAll('span')].map(e => (e.textContent || '').trim()).find(t => /^\d+\s*\/\s*\d+$/.test(t)) || ''
          : ''
        const m = counter.match(/^(\d+)\s*\/\s*(\d+)$/)
        const panelText = (panel?.innerText || '').replace(/\r/g, '')
        return {
          activeStage: (active?.innerText || '').replace(/\s+/g, ' ').trim(),
          heading, subheading, counter,
          index: m ? Number(m[1]) : 0,
          total: m ? Number(m[2]) : 0,
          thumbs: panel ? panel.querySelectorAll('button[aria-current]').length : 0,
          panelText: panelText.slice(0, 400),
        }
      })
      const clickFrStage = async stageText => {
        const btn = page.locator('[data-slot="stage-stepper"] button').filter({ hasText: stageText }).first()
        await btn.waitFor({ state: 'visible', timeout: 8000 })
        await btn.click()
        await sleep(500)
      }
      const clickFrArrow = async dir => {
        const label = dir === 'prev' ? '上一步' : '下一步'
        const btn = page.locator(`[data-slot="research-first-run-panel"] button[aria-label="${label}"]`).first()
        if (!(await btn.count())) return false
        if (await btn.isDisabled().catch(() => false)) return false
        await btn.click()
        await sleep(420)
        return true
      }
      const measureFr = async (key, label) => {
        await sleep(260)
        const st = await readFr()
        const shotFile = await shot(page, `firstrun-${key}`, label)
        copySamples.push({ page: `首启引导 / ${label}`, text: await collectVisibleText(page, '[data-slot="research-first-run-modal"]'), screenshot: shotFile })
        const m = await page.evaluate(() => {
          const overlay = document.querySelector('[data-slot="research-first-run-stage"]')
          const modal = document.querySelector('[data-slot="research-first-run-modal"]')
          const panel = document.querySelector('[data-slot="research-first-run-panel"]')
          const mr = modal?.getBoundingClientRect()
          const pr = panel?.getBoundingClientRect()
          const overflow = []
          if (panel && pr) {
            for (const el of panel.querySelectorAll('*')) {
              const r = el.getBoundingClientRect()
              if (r.width <= 4 || r.height <= 4) continue
              const s = getComputedStyle(el)
              if (s.display === 'none' || s.visibility === 'hidden') continue
              let clipped = false
              let p = el.parentElement
              while (p && p !== panel) {
                const ox = getComputedStyle(p).overflowX
                if (ox && ox !== 'visible') { clipped = true; break }
                p = p.parentElement
              }
              if (!clipped && r.right > pr.right + 2 && r.left < pr.right) {
                overflow.push({ tag: el.tagName, slot: el.getAttribute('data-slot') || '', over: Math.round(r.right - pr.right), text: (el.innerText || '').replace(/\s+/g, ' ').slice(0, 40) })
              }
            }
          }
          const dup = []
          if (modal) {
            const counts = {}
            for (const btn of modal.querySelectorAll('button[aria-label]')) {
              const r = btn.getBoundingClientRect()
              if (r.width <= 4 || r.height <= 4) continue
              const label = (btn.getAttribute('aria-label') || '').trim()
              if (label) counts[label] = (counts[label] || 0) + 1
            }
            for (const [label, count] of Object.entries(counts)) if (count > 1) dup.push({ label, count })
          }
          const lucide = {}
          if (overlay) {
            for (const svg of overlay.querySelectorAll('svg.lucide')) {
              const r = svg.getBoundingClientRect()
              if (r.width <= 4 || r.height <= 4) continue
              const sw = getComputedStyle(svg).strokeWidth || svg.getAttribute('stroke-width') || ''
              lucide[sw] = (lucide[sw] || 0) + 1
            }
          }
          return {
            docOverflowX: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
            overflow: overflow.slice(0, 6),
            modalRect: mr ? { top: Math.round(mr.top), bottom: Math.round(mr.bottom), left: Math.round(mr.left), right: Math.round(mr.right), innerWidth: window.innerWidth, innerHeight: window.innerHeight } : null,
            duplicateLabels: dup,
            lucideStrokeWidths: lucide,
            nestedWerdenUi: document.querySelectorAll('[data-slot="research-workbench"] [data-werden-ui]').length,
            colorScheme: overlay ? getComputedStyle(overlay).colorScheme : null,
          }
        })
        screens[`firstrun-${key}`] = { page: `首启引导 · ${label}`, stage: st.activeStage, counter: st.counter, heading: st.heading, subheading: st.subheading, ...m }
        const frA11y = await runA11yOnPage(page, '[data-slot="research-first-run-modal"]', `首启引导 · ${label}`, shotFile)
        if (frA11y) screens[`firstrun-${key}`].a11y = frA11y
        if (m.overflow.length > 0 || m.docOverflowX > 0) {
          findings.push({
            ruleId: 'P5', severity: 'P2', title: '首启引导内容向右溢出视口/面板',
            page: `首启引导 · ${label}`, location: `[data-slot="research-first-run-panel"] (${key})`,
            screenshot: shotFile, measured: { docOverflowX: m.docOverflowX, overflow: m.overflow },
            expected: '弹窗与内部卡片不横向溢出视口和面板边界',
            fix: '给长标题/标签/按钮加 min-w-0 与 max-w-full 折行或滚动约束。',
          })
        }
        if (m.modalRect && (m.modalRect.top < -1 || m.modalRect.bottom > m.modalRect.innerHeight + 1 || m.modalRect.left < -1 || m.modalRect.right > m.modalRect.innerWidth + 1)) {
          findings.push({
            ruleId: 'P6', severity: 'P1', title: '首启引导弹窗超出视口可见范围',
            page: `首启引导 · ${label}`, location: '[data-slot="research-first-run-modal"]',
            screenshot: shotFile, measured: m.modalRect, expected: '首启引导模态框完整落在视口内',
            fix: '给弹窗最大宽高限制 min(672px,88dvh) / min(740px,92vw) 并保持居中。',
          })
        }
        const badStrokes = Object.entries(m.lucideStrokeWidths).filter(([sw]) => sw && !/^1\.5(px)?$/.test(sw.trim()))
        if (badStrokes.length > 0) {
          findings.push({
            ruleId: 'P4', severity: 'P1', title: '首启引导线性图标线宽不统一（存在非 1.5px 图标）',
            page: `首启引导 · ${label}`, location: '[data-slot="research-first-run-stage"] svg.lucide',
            screenshot: shotFile, measured: Object.fromEntries(badStrokes),
            expected: '首启引导内 Lucide 图标计算 stroke-width = 1.5px',
            fix: '确保 [data-werden-ui] svg.lucide { stroke-width: 1.5 } 在首启层生效。',
          })
        }
        if (m.duplicateLabels.length > 0) {
          findings.push({
            ruleId: 'P6', severity: 'P2', title: '首启引导弹窗内存在同名可交互按钮',
            page: `首启引导 · ${label}`, location: '[data-slot="research-first-run-modal"]',
            screenshot: shotFile, measured: m.duplicateLabels, expected: '弹窗内 aria-label 不重名',
            fix: '为不同按钮设置语义独立的 aria-label。',
          })
        }
        return { st, m, shotFile }
      }
      try {
        // Stage 1: 认识工作台（7 页）
        await clickFrStage('认识工作台')
        let st = await readFr()
        let guard = 0
        while (st.index > 1 && guard++ < 10) { if (!(await clickFrArrow('prev'))) break; st = await readFr() }
        let showcaseCount = 0
        const showcaseTotal = st.total || 7
        for (let n = 1; n <= showcaseTotal; n++) {
          st = await readFr()
          showcaseCount += 1
          await measureFr(`showcase-${String(st.index).padStart(2, '0')}`, `认识工作台 ${st.index}/${st.total} · ${st.heading.slice(0, 24)}`)
          if (n === 1) {
            const zoomBtn = page.locator('[data-slot="research-first-run-panel"] button[aria-label^="放大预览"]').first()
            if (await zoomBtn.count()) {
              await zoomBtn.click()
              const closeLb = page.locator('button[aria-label="关闭放大预览"]:visible').first()
              await closeLb.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {})
              await sleep(300)
              const lbShot = await shot(page, 'firstrun-showcase-lightbox', '首启 · 认识工作台 · 素材放大预览')
              copySamples.push({ page: '首启引导 / 素材放大预览', text: await collectVisibleText(page, '[role="dialog"][aria-label]:not([data-slot="research-first-run-modal"])'), screenshot: lbShot })
              await closeLb.click().catch(() => {})
              await sleep(280)
            }
          }
          if (st.index >= st.total) break
          await clickFrArrow('next')
        }
        // Stage 2: 账号与环境配置（10 项）
        await clickFrStage('账号与环境配置')
        st = await readFr(); guard = 0
        while (st.index > 1 && guard++ < 12) { if (!(await clickFrArrow('prev'))) break; st = await readFr() }
        let setupCount = 0
        const setupTotal = st.total || 10
        for (let n = 1; n <= setupTotal; n++) {
          st = await readFr()
          setupCount += 1
          const title = st.heading || st.panelText.split('\n').map(x => x.trim()).find(Boolean) || `配置项 ${st.index}`
          await measureFr(`setup-${String(st.index).padStart(2, '0')}`, `账号与环境配置 ${st.index}/${st.total} · ${title.slice(0, 22)}`)
          if (st.index >= st.total) break
          await clickFrArrow('next')
        }
        // Stage 3: 研究者画像（8 张画像卡 + 复核页）
        await clickFrStage('研究者画像')
        st = await readFr(); guard = 0
        while (st.index > 1 && guard++ < 12) { if (!(await clickFrArrow('prev'))) break; st = await readFr() }
        let profileCount = 0
        const profileTotal = st.total || 9
        for (let n = 1; n <= profileTotal; n++) {
          st = await readFr()
          profileCount += 1
          await measureFr(`profile-${String(st.index).padStart(2, '0')}`, `研究者画像 ${st.index}/${st.total} · ${st.heading}${st.subheading ? ' · ' + st.subheading : ''}`)
          if (st.index >= st.total) break
          await clickFrArrow('next')
        }
        // Stage 4: 新建第一个课题（3 步，不点击最终创建）
        await clickFrStage('新建第一个课题')
        st = await readFr(); guard = 0
        while (st.index > 1 && guard++ < 8) { if (!(await clickFrArrow('prev'))) break; st = await readFr() }
        let topicCount = 0
        const topicTotal = st.total || 3
        for (let n = 1; n <= topicTotal; n++) {
          st = await readFr()
          topicCount += 1
          await measureFr(`topic-${String(st.index).padStart(2, '0')}`, `新建第一个课题 ${st.index}/${st.total} · ${st.heading}`)
          if (st.index >= st.total) break
          await clickFrArrow('next')
        }
        firstRunCoverage = { stagesVisited: 4, showcase: showcaseCount, setup: setupCount, profile: profileCount, topic: topicCount }
        screens['first-run-summary'] = { page: '首启引导 · 覆盖汇总', ...firstRunCoverage }
        const frTrap = await checkFocusTrap(page, '[data-slot="research-first-run-modal"]', '首启引导弹窗', 'firstrun-topic-03.jpg', 40)
        screens['first-run-summary'].focusTrap = frTrap
      } finally {
        const defer = page.locator('button:visible').filter({ hasText: /^稍后继续$/ }).first()
        if (await defer.count()) { await defer.click().catch(() => {}); await sleep(450) }
        if (await page.locator('[data-slot="research-first-run-stage"]').count() > 0) {
          await page.keyboard.press('Escape').catch(() => {})
          await sleep(250)
        }
      }
    }

    // Other main screens at 1440
    await clickPill(page, '画布').catch(() => {})
    await measureCurrent('研究画布', 'canvas')
    await clickPill(page, '对话').catch(() => {})

    await openScreen(page, 'capabilities')
    await clickPill(page, '团队配置').catch(() => {})
    await measureCurrent('智能体 · 团队配置', 'agents-team')
    await clickPill(page, '科研办公室').catch(() => {})
    await measureCurrent('智能体 · 科研办公室', 'agents-office')
    await clickPill(page, '团队配置').catch(() => {})

    await openScreen(page, 'session-library')
    await measureCurrent('会话库', 'session-library')
    const slBack = page.locator('section[aria-label="本课题会话库"] button.wi-library-back, section[aria-label="本课题会话库"] button[aria-label="返回"]').first()
    if (await slBack.count()) { await slBack.click().catch(() => {}); await sleep(700) }

    await openScreen(page, 'library')
    for (const [label, key] of [['论文库', 'library-papers'], ['图表素材', 'library-figures'], ['文字原句', 'library-sentences'], ['实验指标', 'library-metrics']]) {
      await clickPill(page, label)
      await measureCurrent(`素材库 · ${label}`, key)
    }

    await openScreen(page, 'skills')
    await clickPill(page, '能力目录').catch(() => {})
    await measureCurrent('科研能力库 · 能力目录', 'skills-catalog')
    await clickPill(page, '能力市场').catch(() => {})
    await sleep(1200)
    const commTab = page.locator('[aria-label="能力市场分区"] button').filter({ hasText: /社区与插件/ }).first()
    if (await commTab.count()) { await commTab.click(); await sleep(600) }
    await measureCurrent('科研能力库 · 能力市场', 'skills-market')
    const packsTab = page.locator('[aria-label="能力市场分区"] button').filter({ hasText: /科研包与数据集/ }).first()
    if (await packsTab.count()) { await packsTab.click(); await sleep(1200) }
    await measureCurrent('科研能力库 · 科研包与数据集', 'skills-market-packs')

    await openScreen(page, 'workshop')
    await measureCurrent('创造工坊', 'workshop')

    // P6: workshop install dialog within viewport check
    const packCheck = page.locator('[data-slot="workshop-pack-card"] button').filter({ hasText: /检查并安装/ }).first()
    if (await packCheck.count()) {
      await packCheck.click()
      // 复核弹窗需等待预检接口返回后才会挂载，避免把正常网络延迟误判为弹窗缺失
      await page.locator('[data-slot="market-install-review-dialog"]').first()
        .waitFor({ state: 'visible', timeout: 8000 }).catch(() => {})
      await sleep(150)
      const dialogRect = await page.evaluate(() => {
        const dlg = document.querySelector('[data-slot="market-install-review-dialog"]')
        if (!dlg) return null
        const r = dlg.getBoundingClientRect()
        return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), innerWidth: window.innerWidth, innerHeight: window.innerHeight }
      })
      if (!dialogRect) {
        findings.push({
          ruleId: 'P6', severity: 'P1', title: '点击工坊卡片检查按钮后弹窗未出现在视口',
          page: '创造工坊', location: '[data-slot="market-install-review-dialog"]',
          screenshot: 'workshop-install-dialog.jpg', measured: null, expected: '模态弹窗在视口可见区域内居中显示',
          fix: '使用工作台 Portal 内居中模态弹层承载权限复核。',
        })
      } else if (dialogRect.top < 0 || dialogRect.bottom > dialogRect.innerHeight + 1) {
        findings.push({
          ruleId: 'P6', severity: 'P1', title: '工坊复核弹窗超出视口可见范围',
          page: '创造工坊', location: '[data-slot="market-install-review-dialog"]',
          screenshot: 'workshop-install-dialog.jpg', measured: dialogRect, expected: 'modal 完整落在视口内',
          fix: '限制弹窗 max-h-[85vh] 并居中固定定位。',
        })
      }
      if (await page.locator('[data-slot="market-install-review-dialog"]').count()) {
        await shot(page, 'workshop-install-dialog', '创造工坊 · 安装复核弹窗')
        copySamples.push({ page: '创造工坊 / 安装复核弹窗', text: await collectVisibleText(page, '[data-slot="market-install-review-dialog"]'), screenshot: 'workshop-install-dialog.jpg' })
        await runA11yOnPage(page, '[data-slot="market-install-review-dialog"]', '创造工坊 / 安装复核弹窗', 'workshop-install-dialog.jpg')
        await checkFocusTrap(page, '[data-slot="market-install-review-dialog"]', '创造工坊 / 安装复核弹窗', 'workshop-install-dialog.jpg', 30)
        const cancel = page.locator('[data-slot="market-install-review-dialog"] button').filter({ hasText: /^(取消|关闭)$/ }).first()
        if (await cancel.count()) { await cancel.click().catch(() => {}); await sleep(400) }
      }
    }

    // Forum (guest readable + dark-mode token leak check)
    await openScreen(page, 'forum')
    await page.locator('[data-slot="forum-shell"]:not([data-forum-state="loading"])').first()
      .waitFor({ state: 'visible', timeout: 12000 }).catch(() => {})
    await sleep(600)
    await measureCurrent('社区论坛', 'forum')
    const newDiscBtn = page.locator('[data-slot="forum-new-discussion"]:visible').first()
    if (await newDiscBtn.count()) {
      await newDiscBtn.click().catch(() => {})
      await sleep(450)
      const guide = page.locator('[data-slot="forum-login-guide"]:visible').first()
      if (await guide.count()) {
        const gShot = await shot(page, 'forum-login-guide', '社区论坛 · 游客登录引导弹窗')
        copySamples.push({ page: '社区论坛 / 游客登录引导弹窗', text: await collectVisibleText(page, '[data-slot="forum-login-guide"]'), screenshot: gShot })
        await runA11yOnPage(page, '[data-slot="forum-login-guide"]', '社区论坛 / 游客登录引导弹窗', gShot)
        await guide.locator('button').filter({ hasText: /^关闭$/ }).first().click().catch(() => {})
        await sleep(300)
      }
    }
    // Check the forum in dark mode too: it must follow the workbench skin, not a private paper palette
    await userTrigger.click().catch(() => {})
    await sleep(350)
    await page.locator('[data-slot="research-user-menu-settings"]').last().click().catch(() => {})
    await sleep(800)
    const appTab2 = page.locator('[data-slot="research-settings-tab"][data-tab="appearance"]:visible').first()
    if (await appTab2.count()) {
      await appTab2.click(); await sleep(500)
      const darkBtn = page.locator('[role="radiogroup"][aria-label="明暗外观"] button[role="radio"]').filter({ hasText: /^深色$/ }).first()
      if (await darkBtn.count()) { await darkBtn.click(); await sleep(500) }
      await page.locator('[data-slot="research-settings-close"]:visible').first().click({ force: true }).catch(() => {})
      await sleep(700)
      const forumDark = await page.evaluate(() => {
        const shell = document.querySelector('[data-slot="forum-shell"]')
        if (!shell) return null
        const cs = getComputedStyle(shell)
        return {
          dark: document.querySelector('[data-slot="research-workbench"]')?.classList.contains('dark') ?? false,
          workbenchBackground: (() => { const wb = document.querySelector('[data-slot="research-workbench"]'); return wb ? getComputedStyle(wb).getPropertyValue('--background').trim() : '' })(),
          forumPaper: cs.getPropertyValue('--forum-paper').trim(),
          background: cs.getPropertyValue('--background').trim(),
          card: cs.getPropertyValue('--card').trim(),
          shellBg: cs.backgroundColor,
          shellText: cs.color,
        }
      })
      screens['forum-dark'] = forumDark
      await shot(page, 'forum-dark', '社区论坛 · 深色')
      if (forumDark) {
        const paperL = parseLightness(forumDark.forumPaper || forumDark.shellBg)
        const bgL = parseLightness(forumDark.background || '')
        const cardL = parseLightness(forumDark.card || '')
        const anyLight = [paperL, bgL, cardL].some(l => l !== null && l > 0.5)
        if (anyLight && paperL !== null && paperL > 0.5) {
          findings.push({
            ruleId: 'P2', severity: 'P1', title: '深色模式下论坛背景串白',
            page: '社区论坛（深色）', location: '[data-slot="forum-shell"] --forum-paper',
            screenshot: 'forum-dark.jpg', measured: forumDark, expected: '深色模式下 --forum-paper 跟随 --background（明度 < 0.3）',
            fix: '论坛令牌应在 werden-tokens.css 中别名到工作台语义令牌（--forum-paper: var(--background)）。',
          })
        } else if (anyLight) {
          findings.push({
            ruleId: 'P2', severity: 'P1', title: '深色模式下论坛内层主题令牌被重置变浅',
            page: '社区论坛（深色）', location: '[data-slot="forum-shell"] --background / --card',
            screenshot: 'forum-dark.jpg', measured: forumDark, expected: '论坛壳继承工作台深色令牌（--background/--card 明度 < 0.4）',
            fix: '移除 ForumShell 内部的重复 data-werden-ui 根属性（embedded 模式不再附加），让论坛直接继承工作台暗色令牌。',
          })
        }
      }
      // restore default appearance
      await userTrigger.click().catch(() => {})
      await sleep(300)
      await page.locator('[data-slot="research-user-menu-settings"]').last().click().catch(() => {})
      await sleep(700)
      await page.locator('[data-slot="research-settings-tab"][data-tab="appearance"]:visible').first().click().catch(() => {})
      await sleep(500)
      await page.locator('[data-slot="research-settings-reset-appearance"]').first().click().catch(() => {})
      await sleep(400)
      await page.locator('[data-slot="research-settings-close"]:visible').first().click({ force: true }).catch(() => {})
      await sleep(500)
    }

    // P6: skills catalog fake switch check
    await openScreen(page, 'skills')
    await clickPill(page, '能力目录').catch(() => {})
    await sleep(600)
    const fakeSwitches = await page.locator('[data-slot="research-skill-card"] [role="switch"]').count()
    if (fakeSwitches > 0) {
      findings.push({
        ruleId: 'P6', severity: 'P0', title: '能力目录卡片上存在未绑定持久化的假开关',
        page: '科研能力库 · 能力目录', location: '[data-slot="research-skill-card"] [role="switch"]',
        screenshot: 'skills-catalog.jpg', measured: fakeSwitches, expected: 0,
        fix: '移除假开关，改用真实的「分配给智能体」入口跳转团队配置。',
      })
    }

    // P7: analyze all collected copy samples
    findings.push(...analyzeCopySamples(copySamples))

    // P8: runtime health & forum guest readability
    if (pageErrors.length > 0) {
      findings.push({
        ruleId: 'P8', severity: 'P0', title: '运行时存在未捕获异常 pageerror',
        page: '全局运行时', location: 'window error', screenshot: null,
        measured: pageErrors, expected: '0', fix: '修复引发未捕获异常的组件渲染或事件回调。',
      })
    }
    if (api5xx.length > 0) {
      findings.push({
        ruleId: 'P8', severity: 'P1', title: '接口返回 5xx 错误',
        page: '全局运行时', location: '/werden/api', screenshot: null,
        measured: [...new Set(api5xx)], expected: '0', fix: '排查后端路由与上游超时降级逻辑。',
      })
    }
    const forumGuestCheck = screens['forum']
    if (forumGuestCheck && /暂未开放|FORUM_UPSTREAM|401|未授权/.test(forumGuestCheck.visibleText)) {
      findings.push({
        ruleId: 'P8', severity: 'P1', title: '未登录浏览公开论坛出现错误提示或不可用',
        page: '社区论坛', location: '[data-slot="forum-shell"]', screenshot: 'forum.jpg',
        measured: forumGuestCheck.visibleText.slice(0, 160), expected: '游客可只读浏览公开列表与详情，无 401 报错块',
        fix: '公开只读 GET 走匿名 publicRead，写操作才引导登录科研账号。',
      })
    }
    const materialImg404 = [...new Set(api4xx)].filter(u => /^404\s+.*\/werden\/api\/materials\/[^/]+\/image/.test(u))
    if (materialImg404.length > 0) {
      findings.push({
        ruleId: 'P8', severity: 'P2', title: '图表素材原图接口返回 404（素材索引缺失文件）',
        page: '素材库 · 图表素材', location: '/werden/api/materials/*/image', screenshot: 'library-figures.jpg',
        measured: materialImg404, expected: '缺失素材不应以未处理 404 呈现，应给出可重试/清理失效索引的显式降级态',
        fix: '核对素材索引与磁盘文件一致性，清洗失效条目或提供一键重扫/重试图标。',
      })
    }

    // ---- Narrow viewport (1024x768) pass ----
    const narrowCtx = await browser.newContext({ viewport: { width: 1024, height: 768 } })
    await narrowCtx.route('**/werden/api/preferences*', async route => {
      const req = route.request()
      if (req.method() === 'GET') return route.continue()
      prefsTrapped += 1
      let echo = {}
      try { echo = JSON.parse(req.postData() || '{}') } catch {}
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(echo) })
    })
    const nPage = await narrowCtx.newPage()
    nPage.on('pageerror', err => pageErrors.push(`[1024] ${err.message}`))
    nPage.on('response', res => { if (res.url().includes('/werden/api/') && res.status() >= 500) api5xx.push(`[1024] ${res.status()} ${res.url()}`) })
    await nPage.goto(loginUrl, { waitUntil: 'domcontentloaded' })
    await sleep(3200)
    for (let k = 0; k < 4; k++) {
      await nPage.locator('[role="dialog"] button:visible').filter({ hasText: /^(继续|知道了|下一步|开始使用|完成|进入)/ }).last().click({ timeout: 2000 }).catch(() => {})
      await sleep(260)
    }
    await nPage.keyboard.press('Escape').catch(() => {})
    await ensureWorkbench(nPage)
    await ensureSidebar(nPage)
    await sleep(600)
    // At 1024, with sidebar open, check duplicate brand text & main screens overflow
    const narrowChecks = async (label, key) => {
      await sleep(450)
      const nm = await nPage.evaluate(MEASURE_SCREEN_FN)
      const f = await shot(nPage, `narrow-${key}`, `1024px · ${label}`)
      screens[`narrow-${key}`] = { page: label, docOverflowX: nm.docOverflowX, overRight: nm.overRight, cardNest: nm.maxCardNesting }
      analyzeScreenMetrics(`1024px · ${label}`, `narrow-${key}`, nm, f)
      // Button orphan wrap check: visible buttons taller than 44px or clipped text
      const oddButtons = await nPage.evaluate(() => {
        const stage = document.querySelector('[data-slot="research-stage-surface"]') || document.querySelector('[data-werden-ui]')
        if (!stage) return []
        return [...stage.querySelectorAll('button')].filter(el => {
          const r = el.getBoundingClientRect()
          const s = getComputedStyle(el)
          if (r.width < 4 || r.height < 4 || s.display === 'none') return false
          const txt = (el.innerText || '').trim()
          return txt.length > 0 && txt.length <= 12 && r.height > 46
        }).slice(0, 6).map(el => ({ txt: (el.innerText || '').trim(), h: Math.round(el.getBoundingClientRect().height), w: Math.round(el.getBoundingClientRect().width) }))
      })
      if (oddButtons.length > 0) {
        findings.push({
          ruleId: 'P5', severity: 'P2', title: '1024 窄屏按钮文案折行成孤字/过高',
          page: `1024px · ${label}`, location: oddButtons[0].txt, screenshot: f,
          measured: oddButtons, expected: '按钮文字不折出孤字，单行显示（h ≤ 44px）',
          fix: '对按钮加 whitespace-nowrap 或缩短标签/允许工具栏换行。',
        })
      }
    }
    await openScreen(nPage, 'home'); await clickPill(nPage, '对话'); await narrowChecks('对话首页', 'home')
    await openScreen(nPage, 'capabilities'); await clickPill(nPage, '团队配置'); await narrowChecks('智能体 · 团队配置', 'agents-team')
    await openScreen(nPage, 'library')
    await clickPill(nPage, '论文库'); await narrowChecks('素材库 · 论文库', 'library-papers')
    await clickPill(nPage, '图表素材'); await narrowChecks('素材库 · 图表素材', 'library-figures')
    await clickPill(nPage, '实验指标'); await narrowChecks('素材库 · 实验指标', 'library-metrics')
    await openScreen(nPage, 'skills'); await clickPill(nPage, '能力目录'); await narrowChecks('科研能力库 · 能力目录', 'skills-catalog')
    await clickPill(nPage, '能力市场'); await sleep(1000); await narrowChecks('科研能力库 · 能力市场', 'skills-market')
    await openScreen(nPage, 'workshop'); await narrowChecks('创造工坊', 'workshop')
    await openScreen(nPage, 'forum'); await sleep(3200); await narrowChecks('社区论坛', 'forum')
    await narrowCtx.close()

    // 把本次运行的全部截图拼成分册拼图板（每板 ≤6 屏、最长边 ≤1568px，先定位编号再看单图）
    try {
      contactSheetsInfo = await buildContactSheets({
        browser,
        outDir,
        outputDir: path.join(outDir, 'contact-sheets'),
        indexBasePath: path.join(outDir, 'contact-sheet-index'),
        items: capturedShots,
        title: 'Werden Science 科研工作台 · UI 审美审查拼图板',
        subtitle: `每板约 6 屏、单板最长边 ≤ 1568px · ${Object.keys(screens).length} 屏/状态 · ${copySamples.length} 份文案样本 · 共 ${capturedShots.length} 张截图（先按编号定位，再打开单张原图复核）`,
        meta: [
          `P0=${findings.filter(f => f.severity === 'P0').length}`,
          `P1=${findings.filter(f => f.severity === 'P1').length}`,
          `P2=${findings.filter(f => f.severity === 'P2').length}`,
          `设置页签 ${settingsTabsCoverage?.visited?.length ?? 0}/${settingsTabsCoverage?.discovered ?? 0}`,
          `首启 ${firstRunCoverage ? [firstRunCoverage.showcase, firstRunCoverage.setup, firstRunCoverage.profile, firstRunCoverage.topic].join('/') : '—'}`,
          `截图 ${capturedShots.length} 张`,
        ],
        cols: Number(argValue('--sheet-cols', '2')),
        tileWidth: Number(argValue('--sheet-width', '640')),
        tilesPerBoard: Number(argValue('--sheet-tiles', '6')),
        maxBoardDimension: Number(argValue('--sheet-max-dim', '1568')),
        quality: 86,
        executablePath,
      })
    } catch (err) {
      contactSheetsError = err instanceof Error ? err.message : String(err)
    }
  } finally {
    await browser.close()
  }

  const finishedAt = new Date().toISOString()
  const scores = computePrincipleScores(findings)
  writeReports(outDir, {
    startedAt, finishedAt, profile, url: loginUrl.split('?')[0], staticOnly: false,
    staticResult, findings, scores, screens, copySamples, externalRequired, notRun,
    settingsTabsCoverage, firstRunCoverage, contactSheets: contactSheetsInfo, contactSheetError: contactSheetsError,
    a11yAudit: a11yTotals, focusTraps,
    runtime: {
      pageErrors, api5xx: [...new Set(api5xx)], api4xx: [...new Set(api4xx)],
      prefsTrapped, auxWritesTrapped, firstRunWritesTrapped,
      screenshots, screenshotsIndex: capturedShots, contactSheets: contactSheetsInfo,
    },
  })
  finishWithFindings(findings, outDir, strict)
}

function writeReports(outDir, payload) {
  const { findings, scores, staticResult, screens, copySamples, externalRequired, notRun, runtime, ...meta } = payload
  const counts = {
    total: findings.length,
    p0: findings.filter(f => f.severity === 'P0').length,
    p1: findings.filter(f => f.severity === 'P1').length,
    p2: findings.filter(f => f.severity === 'P2').length,
  }
  const negativeLists = classifyNegativeLists(findings)
  const a11y = meta.a11yAudit || emptyA11yTotals()
  const traps = Array.isArray(meta.focusTraps) ? meta.focusTraps : []
  const trapsPassed = traps.filter(t => t && t.escapes === 0).length
  const overflowScreens = Object.values(screens).filter(s => s && ((Array.isArray(s.overRight) && s.overRight.length > 0) || (s.docOverflowX || 0) > 0)).length
  const rawMetricFindings = findings.filter(f => /未翻译英文指标键名/.test(f.title)).length
  const staticFindingsCount = staticResult.findings?.length ?? 0
  const copyFindingsCount = staticResult.copyFindings?.length ?? 0
  const uxProMaxRows = [
    `| 1 | Accessibility | WCAG AA 对比度（4.5:1 / 3:1）、图标按钮与表单标签、图片 alt、模态 Tab 焦点陷阱 | 对比度核查 ${a11y.contrastChecked} 文本 / 违规 ${a11y.contrastViolationCount}；图标钮缺名称 ${a11y.iconButtonsMissing}、表单缺标签 ${a11y.unlabeledControls}、图片缺 alt ${a11y.imagesNoAlt}；焦点陷阱 ${trapsPassed}/${traps.length} 通过 |`,
    `| 2 | Touch & Interaction | Web 24×24 目标（WCAG 2.5.8 间距例外）、禁用提示、加载/四态反馈 | 小目标违规 ${a11y.smallTargetsFlagged}（间距例外豁免 ${a11y.smallTargetsExemptBySpacing}）；四态由单测与真机降级采样覆盖 |`,
    `| 3 | Performance | 布局稳定与横向溢出、运行时异常/5xx、总览大图可复查 | 横向溢出屏 ${overflowScreens}；pageerror ${runtime?.pageErrors?.length ?? 0}、api5xx ${runtime?.api5xx?.length ?? 0} |`,
    `| 4 | Style Selection | OKLCH 语义令牌、Lucide 1.5px、禁 Emoji 结构性图标 | 静态色值/!important 发现 ${staticFindingsCount}、源码文案黑话 ${copyFindingsCount}；Emoji 控件 ${a11y.emojiControls} |`,
    `| 5 | Layout & Responsive | 1440/1024 响应式、左栏 0 宽收起、行高一致与窄屏折行 | 溢出屏 ${overflowScreens}；设置 ${meta.settingsTabsCoverage?.visited?.length ?? 0}/${meta.settingsTabsCoverage?.discovered ?? 0}、首启 4 阶段 |`,
    `| 6 | Typography & Color | 正文字号 ≥12px、行高 ≥1.3、浅/深两种明暗下的对比度与 9 皮肤令牌 | 小字 ${a11y.smallTexts}、行高不足 ${a11y.lineHeightIssues}；对比度违规 ${a11y.contrastViolationCount} |`,
    `| 7 | Animation | prefers-reduced-motion、无 !important 动效覆盖 | reduced-motion ${staticResult.hasReducedMotion ? '已声明' : '缺失'}；动效静态发现 ${staticFindingsCount} |`,
    `| 8 | Forms & Feedback | 输入控件可见标签/aria、置灰提示、空态动作与错误反馈 | 表单缺标签 ${a11y.unlabeledControls}；置灰无提示与空态动作由逐屏实测覆盖 |`,
    `| 9 | Navigation Patterns | 侧栏 7 入口、设置 11 页签、首启 4 阶段与弹窗焦点闭环 | 设置 ${meta.settingsTabsCoverage?.visited?.length ?? 0}/${meta.settingsTabsCoverage?.discovered ?? 0}；焦点陷阱 ${trapsPassed}/${traps.length} |`,
    `| 10 | Charts & Data | 指标表头中文映射、原始指标键扫描、表格溢出 | 未翻译指标键发现 ${rawMetricFindings}；表格/内容溢出屏 ${overflowScreens} |`,
  ]
  const report = {
    ...meta,
    summary: {
      findings: counts,
      byPrinciple: scores,
      negativeLists: Object.fromEntries(Object.entries(negativeLists).map(([k, v]) => [k, v.length])),
      screensMeasured: Object.keys(screens).length,
      copySamplesCount: copySamples.length,
      staticScannedFiles: staticResult.scannedFiles,
      settingsTabsCovered: meta.settingsTabsCoverage?.visited?.length ?? 0,
      settingsTabsDiscovered: meta.settingsTabsCoverage?.discovered ?? 0,
      firstRunCoverage: meta.firstRunCoverage ?? null,
      contactSheetFile: meta.contactSheets?.indexFile ?? null,
      contactSheetBoards: meta.contactSheets?.boardCount ?? 0,
      a11yAudit: meta.a11yAudit || null,
      focusTraps: traps,
      externalRequired,
      notRun,
      pass: counts.p0 === 0 && counts.p1 === 0,
    },
    negativeLists,
    findings,
    runtime: runtime || null,
    staticAudit: staticResult,
    screens,
  }
  writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8')

  const lines = [
    `# Werden Science 科研工作台 UI 审美审查报告`,
    ``,
    `- 时间：${report.finishedAt}`,
    `- 实例：${report.url || '（仅静态源码审查）'}（profile: ${report.profile}）`,
    `- 审查判定：**${counts.p0 === 0 && counts.p1 === 0 ? '通过（无 P0/P1 缺陷）' : `需整改（P0=${counts.p0} · P1=${counts.p1} · P2=${counts.p2}）`}**`,
    `- 静态扫描客户端文件：${staticResult.scannedFiles} 个，编译样式：${staticResult.compiledCssFiles} 个`,
    `- 页面采样：${Object.keys(screens).length} 屏/状态，文案样本：${copySamples.length} 份`,
    ...(meta.settingsTabsCoverage ? [`- 设置页签覆盖：${meta.settingsTabsCoverage.visited.length}/${meta.settingsTabsCoverage.discovered}（${meta.settingsTabsCoverage.visited.map(t => t.label).join('、')}）`] : []),
    ...(meta.firstRunCoverage ? [`- 首启引导覆盖：4 阶段（认识工作台 ${meta.firstRunCoverage.showcase}/7 页、账号与环境配置 ${meta.firstRunCoverage.setup}/10 项、研究者画像 ${meta.firstRunCoverage.profile}/9 步、新建第一个课题 ${meta.firstRunCoverage.topic}/3 步）`] : []),
    `- 偏好与写入保护：本地拦截 ${runtime?.prefsTrapped ?? 0} 次服务端偏好写入${runtime?.auxWritesTrapped ? `、${runtime.auxWritesTrapped} 次首启/引擎写入` : ''}`,
    ...(meta.contactSheets
      ? [`- 分册拼图板：${meta.contactSheets.indexFile}（${meta.contactSheets.boardCount} 板 / ${meta.contactSheets.tileCount} 张截图，单板最大 ${meta.contactSheets.maxBoardWidth}×${meta.contactSheets.maxBoardHeight}，目录 ${meta.contactSheets.dir}）`]
      : (meta.contactSheetError ? [`- 分册拼图板生成失败：${meta.contactSheetError}`] : [])),
    ``,
    `## 八条设计原则得分`,
    ``,
    `| 原则 | 名称 | 得分 | P0 | P1 | P2 |`,
    `| --- | --- | --- | --- | --- | --- |`,
    ...Object.entries(scores).map(([id, s]) => `| ${id} | ${s.rule} | ${s.score} | ${s.counts.p0} | ${s.counts.p1} | ${s.counts.p2} |`),
    ``,
    ...(meta.staticOnly ? [] : [
      `## 参考 ui-ux-pro-max 的自动化 UX 覆盖（10 类优先级）`,
      ``,
      `| 优先级 | 类别 | 自动化检查项 | 本轮结果 |`,
      `| --- | --- | --- | --- |`,
      ...uxProMaxRows,
    ]),
    ``,
  ]
  if (findings.length === 0) {
    lines.push(`## 发现清单`, ``, `本轮自动审查未发现违规项。`)
  } else {
    const sevOrder = { P0: 0, P1: 1, P2: 2 }
    const sorted = [...findings].sort((a, b) => (sevOrder[a.severity] ?? 2) - (sevOrder[b.severity] ?? 2) || a.ruleId.localeCompare(b.ruleId))
    lines.push(
      `## 发现清单（${sorted.length} 项）`,
      ``,
      `| 级别 | 原则 | 页面 | 位置 | 截图 | 实测 | 改法 |`,
      `| --- | --- | --- | --- | --- | --- | --- |`,
      ...sorted.map((f, i) => `| ${f.severity} | ${f.ruleId} | ${f.page} | ${String(f.location).replace(/\|/g, '\\|').slice(0, 80)} | ${f.screenshot || '—'} | ${String(JSON.stringify(f.measured)).replace(/\|/g, '\\|').slice(0, 120)} | ${String(f.fix).replace(/\|/g, '\\|').slice(0, 160)} |`),
      ``,
      `### 逐条详情与改法`,
      ``,
      ...sorted.map((f, i) => [
        `#### ${f.severity}-${String(i + 1).padStart(2, '0')} 【${f.ruleId}】${f.title}`,
        `- **页面/位置**：${f.page} · \`${f.location}\``,
        `- **截图**：${f.screenshot || '（源码静态项，无页面截图）'}`,
        `- **实测**：\`${JSON.stringify(f.measured).slice(0, 300)}\``,
        `- **期望**：${f.expected}`,
        `- **改法**：${f.fix}`,
        ``,
      ].join('\n')),
    )
  }
  lines.push(
    `## 四类负面清单专项排查`,
    ``,
    `- **冗余文案**：${negativeLists.redundantCopy.length} 项（检查顶栏/正文重复标题、重复品牌等）`,
    `- **无效按钮 / 假控件**：${negativeLists.ineffectiveControls.length} 项（检查无说明置灰按钮、假开关、视口外反馈等）`,
    `- **多余控件**：${negativeLists.extraControls.length} 项（检查弹窗/遮罩内同名重复按钮等）`,
    `- **不明所以的说明 / 黑话**：${negativeLists.unclearNotes.length} 项（检查英文原键、内部状态词、技术哈希、单位缩写等）`,
    ``,
    `## 外部依赖与未执行项`,
    ``,
    ...externalRequired.map(x => `- \`EXTERNAL_REQUIRED\`（${x.ruleId}）：${x.item}`),
    ...(notRun.length ? notRun.map(x => `- \`NOT_RUN\`（${x.ruleId}）：${x.item}`) : []),
  )
  writeFileSync(path.join(outDir, 'summary.md'), lines.join('\n') + '\n', 'utf8')
}

function finishWithFindings(findings, outDir, strict) {
  const p0 = findings.filter(f => f.severity === 'P0').length
  const p1 = findings.filter(f => f.severity === 'P1').length
  const p2 = findings.filter(f => f.severity === 'P2').length
  console.log(`\n=== UI 审美审查汇总 ===\n总计 ${findings.length} 项（P0=${p0} P1=${p1} P2=${p2}）\n报告目录：${outDir}`)
  if (strict && (p0 > 0 || p1 > 0)) process.exit(1)
}

async function ensureWorkbench(page) {
  const readySel = '[data-slot="research-sidebar"], [data-slot="research-topbar-sidebar-toggle"], [data-slot="research-titlebar-sidebar-toggle"], [data-slot="research-workbench"]'
  if (await page.locator(readySel).count() > 0) return
  const entry = page.locator('[data-werden-entry]').first()
  if (await entry.count()) {
    await entry.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {})
    await entry.click().catch(() => {})
  }
  await page.locator(`${readySel}, [data-slot="topic-list"]`).first()
    .waitFor({ state: 'visible', timeout: 15000 }).catch(() => {})
  await sleep(500)
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await page.locator(readySel).count() > 0) break
    const topic = page.locator('[data-slot="topic-list"] .wi-topic-open, [data-slot="topic-list"] button').filter({ hasText: /中医知识图谱|科研/ }).first()
    if (await page.locator('[data-slot="topic-list"]').count() && await topic.count()) {
      await topic.click().catch(() => {})
      await page.locator(readySel).first().waitFor({ state: 'visible', timeout: 12000 }).catch(() => {})
      await sleep(600)
    } else if (await page.locator('text=选择课题进入对话').count()) {
      const alt = page.locator('button', { hasText: /中医知识图谱|继续整理/ }).first()
      if (await alt.count()) { await alt.click().catch(() => {}); await sleep(2200) }
    } else {
      await sleep(1200)
    }
  }
}

// Run CLI only when invoked directly
if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT_PATH) {
  await runAuditCli()
}
