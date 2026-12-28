#!/usr/bin/env node
/**
 * Werden Science — 界面截图分册拼图板（paged contact sheets）与单图总览生成器。
 *
 * 参考 github.com/feitangyuan/onetake 的 scripts/stills.py / scripts/gallery.py：
 * 把小图拼成带编号与说明的深色拼图板，减少逐张翻图时间；同时默认按分组拆成
 * 多张「分册板」（每板 ≤6 屏、单板最长边 ≤1568px），避免整张巨图过长导致
 * 人眼与视觉模型都难以看清细节、无法定位问题。
 *
 * 用法：
 *   node scripts/ui-contact-sheet.mjs --dir .tmp/ui-tour
 *   node scripts/ui-contact-sheet.mjs --report .tmp/ui-audit/report.json
 *   node scripts/ui-contact-sheet.mjs --report .tmp/ui-audit/report.json --out-dir .tmp/ui-audit/contact-sheets
 *   node scripts/ui-contact-sheet.mjs --dir .tmp/ui-tour --single --out .tmp/ui-tour/contact-sheet.jpg
 *
 * 被 scripts/ui-coverage-tour.mjs 与 scripts/ui-aesthetic-audit.mjs 直接 import 复用。
 */
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const SCRIPT_PATH = fileURLToPath(import.meta.url)
process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'

const IMAGE_RE = /\.(jpe?g|png)$/i
export const DEFAULT_BOARD_COLS = 2
export const DEFAULT_BOARD_TILE_WIDTH = 640
export const DEFAULT_TILES_PER_BOARD = 6
export const DEFAULT_MAX_BOARD_DIMENSION = 1568

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function planContactSheetLayout({ count, cols = 4, tileWidth = 440, maxHeight = 14500, maxWidth = 0 } = {}) {
  const safeCount = Math.max(1, Number(count) || 1)
  const safeCols = Math.max(1, Math.min(8, Math.round(Number(cols) || 4)))
  let width = Math.max(240, Math.round(Number(tileWidth) || 440))
  const gap = 16
  const padding = 28
  const headerHeight = 126
  const captionHeight = 60
  const limitHeight = Math.max(400, Number(maxHeight) || 14500)
  const limitWidth = Math.max(0, Number(maxWidth) || 0)

  const build = () => {
    const rows = Math.max(1, Math.ceil(safeCount / safeCols))
    const imageHeight = Math.round(width * 820 / 1440)
    const sheetWidth = padding * 2 + safeCols * width + (safeCols - 1) * gap
    const estimatedHeight = headerHeight + rows * imageHeight + Math.max(0, rows - 1) * gap + rows * captionHeight + padding
    return { cols: safeCols, tileWidth: width, rows, gap, padding, imageHeight, captionHeight, headerHeight, width: sheetWidth, estimatedHeight }
  }

  let layout = build()
  while ((layout.estimatedHeight > limitHeight || (limitWidth > 0 && layout.width > limitWidth)) && layout.tileWidth > 240) {
    width = Math.max(240, Math.round(layout.tileWidth * 0.9))
    layout = build()
  }
  return layout
}

/** 根据文件名/标签/显式 group 归入评审分组（用于分册拼图板）。 */
export function classifyContactSheetGroup(item = {}) {
  const explicit = String(item.group || '').trim()
  if (explicit) return explicit
  const stem = path.basename(String(item.code || item.file || '')).replace(IMAGE_RE, '')
  const label = String(item.label || '')
  const hay = `${stem} ${label}`
  const rules = [
    [/^(?:firstrun-|3[4-7]-first-run)/i, '首启引导'],
    [/^(?:settings|theme-|3[123]-settings)/i, '设置与换肤'],
    [/^narrow-/i, '1024 窄屏复测'],
    [/^38/i, '宿主重入'],
    [/^(?:home|account|session|agent-dropdown|0[1-9]-|10-|16-)/i, '对话与顶栏'],
    [/^(?:canvas|p1-|1[12]-)/i, '画布与骨架'],
    [/^(?:agents-|1[345]-)/i, '智能体'],
    [/^(?:library-|1[789]-|2[0-2][a-z]?-library)/i, '素材库'],
    [/^(?:skills|market-|2[3-5][a-z]?-skills|24b-market)/i, '科研能力库'],
    [/^(?:workshop|26-)/i, '创造工坊'],
    [/^(?:forum|2[7-9]-|30-)/i, '社区论坛'],
  ]
  for (const [re, group] of rules) {
    if (re.test(stem)) return group
  }
  if (/首启/.test(hay)) return '首启引导'
  if (/窄屏/.test(hay)) return '1024 窄屏复测'
  if (/宿主|重入|返回 DSH/.test(hay)) return '宿主重入'
  if (/设置|外观|换肤/.test(hay)) return '设置与换肤'
  if (/画布|骨架/.test(hay)) return '画布与骨架'
  if (/智能体|办公室/.test(hay)) return '智能体'
  if (/素材库/.test(hay)) return '素材库'
  if (/科研能力库|能力市场|能力目录/.test(hay)) return '科研能力库'
  if (/创造工坊|工坊/.test(hay)) return '创造工坊'
  if (/社区论坛|论坛/.test(hay)) return '社区论坛'
  if (/对话|首页|用户菜单|科研账号|会话|分身|顶栏/.test(hay)) return '对话与顶栏'
  return '其他界面'
}

/**
 * 按分组与每板上限规划分册拼图板。返回数组，每项含全局连续编号（globalIndex 从 1 起）。
 */
export function planContactSheetBoards({
  items = [],
  cols = DEFAULT_BOARD_COLS,
  tileWidth = DEFAULT_BOARD_TILE_WIDTH,
  tilesPerBoard = DEFAULT_TILES_PER_BOARD,
  maxBoardDimension = DEFAULT_MAX_BOARD_DIMENSION,
} = {}) {
  const safeCols = Math.max(1, Math.min(6, Math.round(Number(cols) || DEFAULT_BOARD_COLS)))
  const safePerBoard = Math.max(safeCols, Math.round(Number(tilesPerBoard) || DEFAULT_TILES_PER_BOARD))
  const maxDim = Math.max(600, Number(maxBoardDimension) || DEFAULT_MAX_BOARD_DIMENSION)
  const buckets = new Map()
  for (const item of items) {
    if (!item) continue
    const group = classifyContactSheetGroup(item)
    if (!buckets.has(group)) buckets.set(group, [])
    buckets.get(group).push(item)
  }
  const chunks = []
  for (const [group, list] of buckets) {
    for (let i = 0; i < list.length; i += safePerBoard) {
      chunks.push({ group, items: list.slice(i, i + safePerBoard) })
    }
  }
  let globalIndex = 0
  return chunks.map((chunk, idx) => {
    const numbered = chunk.items.map(item => ({ ...item, globalIndex: ++globalIndex }))
    const layout = planContactSheetLayout({
      count: numbered.length,
      cols: safeCols,
      tileWidth: Number(tileWidth) || DEFAULT_BOARD_TILE_WIDTH,
      maxHeight: maxDim,
      maxWidth: maxDim,
    })
    return { boardNumber: idx + 1, group: chunk.group, items: numbered, layout }
  })
}

export function renderContactSheetHtml({
  title = 'Werden Science · 界面审查拼图板',
  subtitle = '脚本自动拼合的分册拼图板（先定位编号，再打开单张原图复核细节）',
  meta = [],
  items = [],
  cols = 2,
  tileWidth = 640,
  boardNumber = null,
  boardTotal = null,
  group = '',
} = {}) {
  const colsArg = cols
  const tileWidthArg = tileWidth
  const maxDim = Number(boardNumber) ? DEFAULT_MAX_BOARD_DIMENSION : 14500
  const layout = planContactSheetLayout({
    count: items.length,
    cols: colsArg,
    tileWidth: tileWidthArg,
    maxHeight: maxDim,
    maxWidth: Number(boardNumber) ? maxDim : 0,
  })
  const metaHtml = meta.filter(Boolean).map(text => `<span class="meta-chip">${escapeHtml(text)}</span>`).join('')
  const tilesHtml = items.map((item, index) => {
    const num = Number.isFinite(Number(item.globalIndex)) ? Number(item.globalIndex) : index + 1
    const idx = String(num).padStart(2, '0')
    const code = escapeHtml(item.code || String(item.file || '').replace(IMAGE_RE, ''))
    const label = escapeHtml(item.label || item.file || '')
    return `<figure class="tile" data-sheet-tile="${num}" data-global-index="${num}">
  <div class="thumb"><img src="${escapeHtml(item.src)}" alt="${label}" loading="eager" decoding="sync"></div>
  <figcaption><span class="code"><span class="idx">#${idx}</span> ${code}</span><span class="label">${label}</span></figcaption>
</figure>`
  }).join('\n')
  const boardAttr = Number(boardNumber) ? ` data-board-number="${Number(boardNumber)}" data-board-total="${Number(boardTotal) || 1}"` : ''
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #0d0e10; color: #ececec; }
  body { width: ${layout.width}px; font-family: "Segoe UI", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif; }
  header { padding: ${layout.padding}px ${layout.padding}px 18px; display: flex; flex-direction: column; gap: 8px; border-bottom: 1px solid #202226; margin-bottom: ${layout.gap}px; }
  h1 { margin: 0; font-size: 24px; line-height: 1.25; font-weight: 700; letter-spacing: -0.01em; color: #f5f5f5; }
  .subtitle { margin: 0; font-size: 13px; color: #a6a8ad; line-height: 1.45; }
  .meta { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px; }
  .meta-chip { display: inline-flex; align-items: center; padding: 3px 9px; border-radius: 999px; border: 1px solid #34373d; background: #17191c; color: #d7d9dd; font-size: 12px; font-family: "Cascadia Mono", Consolas, ui-monospace, monospace; }
  .grid { display: grid; grid-template-columns: repeat(${layout.cols}, ${layout.tileWidth}px); gap: ${layout.gap}px; padding: 0 ${layout.padding}px ${layout.padding}px; align-items: start; }
  .tile { margin: 0; border: 1px solid #282b30; border-radius: 10px; overflow: hidden; background: #15171a; break-inside: avoid; }
  .thumb { width: 100%; aspect-ratio: 1440 / 820; background: #08090a; display: flex; align-items: center; justify-content: center; overflow: hidden; }
  .thumb img { width: 100%; height: 100%; object-fit: contain; display: block; }
  figcaption { padding: 8px 10px 9px; display: flex; flex-direction: column; gap: 3px; min-height: ${layout.captionHeight}px; }
  .code { font-family: "Cascadia Mono", Consolas, ui-monospace, monospace; font-size: 11.5px; line-height: 1.3; color: #ff6b6b; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .code .idx { color: #ffb4b4; opacity: 0.95; font-weight: 700; }
  .label { font-size: 12px; line-height: 1.35; color: #d7d9dd; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
</style>
</head>
<body${boardAttr}>
<header>
  <h1>${escapeHtml(title)}</h1>
  <p class="subtitle">${escapeHtml(subtitle)}</p>
  <div class="meta">${metaHtml}</div>
</header>
<main class="grid" data-sheet-cols="${layout.cols}" data-sheet-count="${items.length}"${group ? ` data-sheet-group="${escapeHtml(group)}"` : ''}>
${tilesHtml}
</main>
</body>
</html>`
}

function mdCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

/** 生成 markdown 索引：先按分册板浏览，再按全局编号定位到原始截图文件。 */
export function renderContactSheetIndexMarkdown({ title = 'Werden Science · 界面审查拼图板索引', itemsCount = 0, boards = [], meta = [] } = {}) {
  const lines = [
    `# ${title}`,
    '',
    `- 总屏数：${itemsCount}`,
    `- 分册板数：${boards.length}（每板约 6 屏、单板最长边 ≤ ${DEFAULT_MAX_BOARD_DIMENSION}px，避免一张巨图过长难以辨认和定位问题）`,
    '- 使用顺序：先浏览各分册板图，记下红色编号 `#01`–`#' + String(itemsCount).padStart(2, '0') + '`；需要核对小字或控件细节时，再按下方对照表打开对应单张截图或裁剪该区域。',
    ...meta.filter(Boolean).map(text => `- ${text}`),
    '',
    '## 分册板清单',
    '',
    '| 板号 | 拼图板 | 分组 | 尺寸 | 屏数 | 编号范围 | 大小 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...boards.map(board => `| ${String(board.boardNumber).padStart(2, '0')} | [${mdCell(board.relPath || board.file)}](${mdCell(board.relPath || board.file)}) | ${mdCell(board.group)} | ${board.width}×${board.height} | ${board.tileCount} | #${String(board.firstIndex).padStart(2, '0')}–#${String(board.lastIndex).padStart(2, '0')} | ${Math.round((board.bytes || 0) / 1024)} KB |`),
    '',
    '## 逐屏编号对照',
    '',
    '| 编号 | 所在拼图板 | 分组 | 截图文件 | 页面 / 检查点 |',
    '| --- | --- | --- | --- | --- |',
  ]
  for (const board of boards) {
    for (const item of board.items || []) {
      const idx = String(item.index ?? item.globalIndex ?? 0).padStart(2, '0')
      lines.push(`| #${idx} | ${mdCell(board.relPath || board.file)} | ${mdCell(board.group)} | ${mdCell(item.file)} | ${mdCell(item.label || item.code || item.file)} |`)
    }
  }
  return lines.join('\n') + '\n'
}

export function resolvePlaywrightModule(explicitPath) {
  if (explicitPath) return require(explicitPath)
  for (const name of ['playwright-core', 'playwright']) {
    try { return require(name) } catch {}
  }
  const cacheRoot = path.join(os.homedir(), '.config', 'magpie', 'mcp-npm')
  if (fs.existsSync(cacheRoot)) {
    for (const entry of fs.readdirSync(cacheRoot).sort().reverse()) {
      const candidate = path.join(cacheRoot, entry, 'node_modules', 'playwright-core')
      if (fs.existsSync(candidate)) return require(candidate)
    }
  }
  throw new Error('未找到 playwright-core。请先安装，或用 --playwright <模块路径> 指定。')
}

export function resolveChromeExecutable(explicitPath) {
  if (explicitPath && fs.existsSync(explicitPath)) return explicitPath
  const cacheDir = process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, 'ms-playwright')
    : path.join(os.homedir(), '.cache', 'ms-playwright')
  if (fs.existsSync(cacheDir)) {
    const dirs = fs.readdirSync(cacheDir).filter(d => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    for (const dir of dirs) {
      for (const rel of ['chrome-win64/chrome.exe', 'chrome-linux/chrome', 'chrome-linux64/chrome']) {
        const p = path.join(cacheDir, dir, ...rel.split('/'))
        if (fs.existsSync(p)) return p
      }
    }
  }
  return undefined
}

function collectValidItems(items, outDir) {
  const seen = new Set()
  const valid = []
  for (const item of items) {
    if (!item || !item.file) continue
    if (seen.has(item.file)) continue
    const abs = path.isAbsolute(item.file) ? item.file : path.join(outDir, item.file)
    if (!fs.existsSync(abs) || !IMAGE_RE.test(abs)) continue
    seen.add(item.file)
    valid.push({ ...item, abs })
  }
  return valid
}

async function renderSingleSheetPage({ activeBrowser, outputPath, html, width, quality }) {
  const page = await activeBrowser.newPage({ viewport: { width, height: 900 } })
  try {
    await page.setContent(html, { waitUntil: 'load', timeout: 30000 })
    await page.evaluate(async () => {
      if (document.fonts?.ready) await document.fonts.ready
      await Promise.all([...document.images].map(img => img.decode().catch(() => {})))
    })
    const dimensions = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      height: document.documentElement.scrollHeight,
    }))
    fs.mkdirSync(path.dirname(outputPath), { recursive: true })
    await page.screenshot({ path: outputPath, type: 'jpeg', quality, fullPage: true, timeout: 60000 })
    return { dimensions, bytes: fs.statSync(outputPath).size }
  } finally {
    await page.close().catch(() => {})
  }
}

/**
 * 兼容旧接口：把截图拼成单张大图（JPEG）。
 * 新流程默认使用 buildContactSheets 分册拼图板，避免单图过长难以定位问题。
 */
export async function buildContactSheet({
  items = [],
  outDir,
  outputPath,
  title = 'Werden Science · 界面总览大图',
  subtitle = '脚本自动拼合的全部界面截图（参考 onetake contact sheet 版式）',
  meta = [],
  cols = 4,
  tileWidth = 440,
  quality = 86,
  browser,
  chromium,
  executablePath,
} = {}) {
  if (!outDir || !outputPath) throw new Error('buildContactSheet 需要 outDir 与 outputPath')
  const valid = collectValidItems(items, outDir)
  if (valid.length === 0) {
    return { file: path.basename(outputPath), outputPath, width: 0, height: 0, tileCount: 0, bytes: 0 }
  }
  const withSrc = valid.map((item, idx) => ({ ...item, src: `http://sheet.local/img/${idx}` }))
  const pkg = chromium ? { chromium } : resolvePlaywrightModule()
  const ownBrowser = !browser
  const activeBrowser = browser || await pkg.chromium.launch({ executablePath: executablePath ?? resolveChromeExecutable(), headless: true })
  let page
  try {
    const layout = planContactSheetLayout({ count: withSrc.length, cols, tileWidth })
    const html = renderContactSheetHtml({ title, subtitle, meta, items: withSrc, cols: layout.cols, tileWidth: layout.tileWidth })
    page = await activeBrowser.newPage({ viewport: { width: layout.width, height: 900 } })
    await page.route('http://sheet.local/**', async route => {
      const url = new URL(route.request().url())
      const idx = Number(url.pathname.replace(/^\/img\//, ''))
      const item = withSrc[idx]
      if (!item) return route.fulfill({ status: 404, body: '' })
      const ext = path.extname(item.abs).toLowerCase()
      return route.fulfill({ status: 200, contentType: ext === '.png' ? 'image/png' : 'image/jpeg', body: fs.readFileSync(item.abs) })
    })
    await page.setContent(html, { waitUntil: 'load', timeout: 30000 })
    await page.evaluate(async () => {
      if (document.fonts?.ready) await document.fonts.ready
      await Promise.all([...document.images].map(img => img.decode().catch(() => {})))
    })
    const dimensions = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      height: document.documentElement.scrollHeight,
    }))
    fs.mkdirSync(path.dirname(outputPath), { recursive: true })
    await page.screenshot({ path: outputPath, type: 'jpeg', quality, fullPage: true, timeout: 60000 })
    const stat = fs.statSync(outputPath)
    return {
      file: path.basename(outputPath),
      outputPath,
      width: dimensions.width,
      height: dimensions.height,
      tileCount: withSrc.length,
      bytes: stat.size,
    }
  } finally {
    if (page) await page.close().catch(() => {})
    if (ownBrowser) await activeBrowser.close().catch(() => {})
  }
}

/**
 * 把截图拼成多张分册拼图板（每板默认 2 列 × 3 行 = 6 屏，单板最长边 ≤1568px），
 * 同时输出 contact-sheet-index.md / .json 便于按编号定位原始截图。
 */
export async function buildContactSheets({
  items = [],
  outDir,
  outputDir,
  indexBasePath,
  title = 'Werden Science · 界面审查拼图板',
  subtitle = '脚本自动拼合的分册拼图板（每板约 6 屏，先按编号定位，再打开单张原图复核细节）',
  meta = [],
  cols = DEFAULT_BOARD_COLS,
  tileWidth = DEFAULT_BOARD_TILE_WIDTH,
  tilesPerBoard = DEFAULT_TILES_PER_BOARD,
  maxBoardDimension = DEFAULT_MAX_BOARD_DIMENSION,
  quality = 86,
  browser,
  chromium,
  executablePath,
} = {}) {
  if (!outDir || !outputDir) throw new Error('buildContactSheets 需要 outDir 与 outputDir')
  const indexBase = indexBasePath || path.join(outDir, 'contact-sheet-index')
  const valid = collectValidItems(items, outDir)
  if (valid.length === 0) {
    return {
      dir: path.relative(outDir, outputDir).replace(/\\/g, '/') || path.basename(outputDir),
      indexFile: null,
      indexJsonFile: null,
      boardCount: 0,
      tileCount: 0,
      totalBytes: 0,
      maxBoardWidth: 0,
      maxBoardHeight: 0,
      boards: [],
    }
  }
  const planned = planContactSheetBoards({ items: valid, cols, tileWidth, tilesPerBoard, maxBoardDimension })
  const lookup = []
  for (const board of planned) {
    for (const item of board.items) {
      item.src = `http://sheet.local/img/${lookup.length}`
      lookup.push(item)
    }
  }
  const pkg = chromium ? { chromium } : resolvePlaywrightModule()
  const ownBrowser = !browser
  const activeBrowser = browser || await pkg.chromium.launch({ executablePath: executablePath ?? resolveChromeExecutable(), headless: true })
  fs.mkdirSync(outputDir, { recursive: true })
  for (const old of fs.readdirSync(outputDir)) {
    if (/^board-\d+\.jpg$/i.test(old)) fs.rmSync(path.join(outputDir, old), { force: true })
  }
  const records = []
  let page
  try {
    page = await activeBrowser.newPage({ viewport: { width: planned[0]?.layout.width || 1352, height: 900 } })
    await page.route('http://sheet.local/**', async route => {
      const url = new URL(route.request().url())
      const idx = Number(url.pathname.replace(/^\/img\//, ''))
      const item = lookup[idx]
      if (!item) return route.fulfill({ status: 404, body: '' })
      const ext = path.extname(item.abs).toLowerCase()
      return route.fulfill({ status: 200, contentType: ext === '.png' ? 'image/png' : 'image/jpeg', body: fs.readFileSync(item.abs) })
    })
    for (const board of planned) {
      const file = `board-${String(board.boardNumber).padStart(2, '0')}.jpg`
      const outPath = path.join(outputDir, file)
      const relPath = path.relative(outDir, outPath).replace(/\\/g, '/')
      const boardTitle = `${title} · 第 ${board.boardNumber}/${planned.length} 板（${board.group}）`
      const boardMeta = [...meta, `第 ${board.boardNumber}/${planned.length} 板`, board.group, `本板 ${board.items.length} 屏`]
      const html = renderContactSheetHtml({
        title: boardTitle,
        subtitle,
        meta: boardMeta,
        items: board.items,
        cols: board.layout.cols,
        tileWidth: board.layout.tileWidth,
        boardNumber: board.boardNumber,
        boardTotal: planned.length,
        group: board.group,
      })
      await page.setViewportSize({ width: board.layout.width, height: 900 })
      await page.setContent(html, { waitUntil: 'load', timeout: 30000 })
      await page.evaluate(async () => {
        if (document.fonts?.ready) await document.fonts.ready
        await Promise.all([...document.images].map(img => img.decode().catch(() => {})))
      })
      const dimensions = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        height: document.documentElement.scrollHeight,
      }))
      await page.screenshot({ path: outPath, type: 'jpeg', quality, fullPage: true, timeout: 60000 })
      const stat = fs.statSync(outPath)
      records.push({
        boardNumber: board.boardNumber,
        file,
        relPath,
        outputPath: outPath,
        group: board.group,
        width: dimensions.width,
        height: dimensions.height,
        tileCount: board.items.length,
        firstIndex: board.items[0]?.globalIndex ?? 0,
        lastIndex: board.items[board.items.length - 1]?.globalIndex ?? 0,
        bytes: stat.size,
        items: board.items.map(item => ({
          index: item.globalIndex,
          file: item.file,
          code: item.code || path.basename(item.file).replace(IMAGE_RE, ''),
          label: item.label || item.file,
        })),
      })
    }
  } finally {
    if (page) await page.close().catch(() => {})
    if (ownBrowser) await activeBrowser.close().catch(() => {})
  }
  const indexMd = renderContactSheetIndexMarkdown({ title: 'Werden Science · 界面审查拼图板索引', itemsCount: lookup.length, boards: records, meta })
  const indexFile = `${path.basename(indexBase)}.md`
  const indexJsonFile = `${path.basename(indexBase)}.json`
  const indexPath = `${indexBase}.md`
  const indexJsonPath = `${indexBase}.json`
  fs.mkdirSync(path.dirname(indexPath), { recursive: true })
  fs.writeFileSync(indexPath, indexMd, 'utf8')
  const payload = {
    generatedAt: new Date().toISOString(),
    title,
    dir: path.relative(outDir, outputDir).replace(/\\/g, '/') || path.basename(outputDir),
    indexFile,
    indexJsonFile,
    boardCount: records.length,
    tileCount: lookup.length,
    maxBoardDimension,
    maxBoardWidth: Math.max(...records.map(record => record.width)),
    maxBoardHeight: Math.max(...records.map(record => record.height)),
    totalBytes: records.reduce((sum, record) => sum + record.bytes, 0),
    boards: records.map(({ outputPath, ...rest }) => rest),
  }
  fs.writeFileSync(indexJsonPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  return payload
}

function argValue(name, fallback = undefined) {
  const idx = process.argv.indexOf(name)
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1]
  return fallback
}

async function main() {
  const reportPath = argValue('--report')
  const dirArg = argValue('--dir')
  const defaultOutDir = reportPath ? path.dirname(path.resolve(reportPath)) : (dirArg ? path.resolve(dirArg) : path.resolve('.tmp', 'ui-tour'))
  const outDir = dirArg ? path.resolve(dirArg) : defaultOutDir
  let items = []
  if (reportPath) {
    const report = JSON.parse(fs.readFileSync(path.resolve(reportPath), 'utf8'))
    const indexed = report.screenshotsIndex || report.runtime?.screenshotsIndex
    if (Array.isArray(indexed) && indexed.length) {
      items = indexed.map(x => typeof x === 'string' ? { file: x, label: x } : x)
    } else {
      const list = report.runtime?.screenshots || report.screenshots || []
      items = list.map(file => ({ file, label: file }))
    }
  } else {
    items = fs.readdirSync(outDir).filter(f => IMAGE_RE.test(f)).sort().map(file => ({ file, label: file.replace(IMAGE_RE, ''), code: file.replace(IMAGE_RE, '') }))
  }
  const outArg = argValue('--out')
  const single = process.argv.includes('--single') || (Boolean(outArg) && IMAGE_RE.test(outArg))
  if (single) {
    const outputPath = path.resolve(outArg || path.join(outDir, 'contact-sheet.jpg'))
    const result = await buildContactSheet({
      items,
      outDir,
      outputPath,
      title: argValue('--title', 'Werden Science · 界面总览大图'),
      subtitle: argValue('--subtitle', '脚本自动拼合的全部界面截图（参考 onetake contact sheet 版式）'),
      cols: Number(argValue('--cols', '4')),
      tileWidth: Number(argValue('--tile-width', '440')),
      quality: Number(argValue('--quality', '86')),
      executablePath: resolveChromeExecutable(argValue('--chrome', process.env.CHROME_PATH)),
    })
    console.log(`contact sheet (single): ${result.file} (${result.tileCount} tiles, ${result.width}x${result.height}, ${Math.round(result.bytes / 1024)} KB)`)
    return
  }
  const outputDir = path.resolve(argValue('--out-dir', argValue('--out', path.join(outDir, 'contact-sheets'))))
  const indexBasePath = path.resolve(argValue('--index-base', path.join(outDir, 'contact-sheet-index')))
  const result = await buildContactSheets({
    items,
    outDir,
    outputDir,
    indexBasePath,
    title: argValue('--title', 'Werden Science · 界面审查拼图板'),
    subtitle: argValue('--subtitle', '脚本自动拼合的分册拼图板（每板约 6 屏，先按编号定位，再打开单张原图复核细节）'),
    cols: Number(argValue('--cols', String(DEFAULT_BOARD_COLS))),
    tileWidth: Number(argValue('--tile-width', String(DEFAULT_BOARD_TILE_WIDTH))),
    tilesPerBoard: Number(argValue('--tiles-per-board', String(DEFAULT_TILES_PER_BOARD))),
    maxBoardDimension: Number(argValue('--max-board-dimension', String(DEFAULT_MAX_BOARD_DIMENSION))),
    quality: Number(argValue('--quality', '86')),
    executablePath: resolveChromeExecutable(argValue('--chrome', process.env.CHROME_PATH)),
  })
  console.log(`contact sheets: ${result.boardCount} boards / ${result.tileCount} tiles, max ${result.maxBoardWidth}x${result.maxBoardHeight}, ${Math.round(result.totalBytes / 1024)} KB total -> ${result.indexFile}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT_PATH) {
  await main()
}
