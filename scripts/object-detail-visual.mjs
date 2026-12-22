// Same instrument and desktop viewport for both the previous and current builds.
// Use visible settings and resize controls only; no CSS, storage or server overrides.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const slot = (parent, name) => parent.locator(`[data-slot="${name}"]`)
const button = (parent, name) => parent.getByRole('button', { name, exact: true })

export async function captureViewport(page, name) {
  const directory = process.env.WERDEN_SMOKE_SCREENSHOTS
  if (!directory) return
  assert.match(name, /^[a-z0-9-]+$/)
  await page.mouse.move(1, 1)
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  const bytes = await page.screenshot({ fullPage: false, type: 'png' })
  const { width, height } = page.viewportSize()
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [width, height])
  await writeFile(join(directory, `${name}.png`), bytes, { flag: 'wx' })
}

async function appearance(ui, skin, mode) {
  await button(ui, '打开用户菜单').click()
  await slot(ui, 'research-user-menu-settings').click()
  const settings = ui.getByRole('dialog', { name: '科研工作台设置' })
  await button(settings, '外观与阅读').click()
  const preferences = slot(settings, 'research-settings-appearance')
  await preferences.getByRole('button', { name: new RegExp(skin, 'i') }).click()
  await preferences.getByRole('radiogroup', { name: '明暗外观' }).getByRole('radio', { name: mode === 'dark' ? '深色' : '浅色' }).click()
  const motion = preferences.getByRole('switch', { name: '减少动效' })
  if (await motion.getAttribute('aria-checked') === 'false') await motion.click()
  await button(settings, '关闭设置窗').click()
  await settings.waitFor({ state: 'hidden' })
}

// Read geometry only inside the selected workbench. Distinguish horizontal
// table scroll from scrollbars on the outer pane or on two short stage tabs.
export function measureReading(node) {
  const panel = node.closest('[data-slot="research-detail"]')
  const frame = panel.closest('[data-slot="research-workbench"]')
  const detail = panel.querySelector('[data-slot="object-detail"]')
  const stages = detail.querySelector('[data-slot="research-stage-tabs"]')
  const rect = element => {
    const { x, y, width, height } = element.getBoundingClientRect()
    return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }
  }
  const pane = rect(panel)
  const tabs = stages ? [...stages.querySelectorAll('[role="tab"]')] : []
  const inside = (el, container) => {
    const r = rect(el), c = rect(container)
    return r.width > 0 && r.height > 0 && r.x >= c.x - 1 && r.y >= c.y - 1 &&
      r.x + r.width <= c.x + c.width + 1 && r.y + r.height <= c.y + c.height + 1
  }
  const scrolling = []
  for (let parent = node.parentElement; parent && parent !== panel; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY) && parent.scrollHeight > parent.clientHeight + 1) {
      scrolling.push(parent.dataset.slot ?? parent.tagName)
    }
  }
  const focus = panel.querySelector(':focus')
  const hitAtCenter = el => {
    const { x, y, width, height } = el.getBoundingClientRect()
    return el.ownerDocument.elementFromPoint(x + width / 2, y + height / 2)
  }
  const visibleAtCenter = el => {
    const hit = hitAtCenter(el)
    return !!hit && el.contains(hit) && inside(el, panel)
  }
  const controls = [...panel.querySelectorAll('button[aria-label="围绕此对象提问"],button[aria-label="版本与操作"],[aria-label="对象版本"],[role="tab"]')]
  const text = [...detail.querySelectorAll('*')].filter(el => el.childElementCount === 0 && el.textContent.trim() && inside(el, panel))
  const region = detail.querySelector('[role="tabpanel"]')
  const start = region && text.find(el => region.contains(el))
  const heading = detail.querySelector('h2,[role="heading"][aria-level="2"]')
  return {
    skin: frame.dataset.theme, mode: getComputedStyle(frame).colorScheme,
    reducedMotion: frame.hasAttribute('data-reduced-motion'), background: getComputedStyle(panel).backgroundColor,
    pane, layout: panel.dataset.mode, contentTop: rect(node).y - pane.y, fontPx: parseFloat(getComputedStyle(node).fontSize),
    externalOverflow: Math.max(...[panel, detail.parentElement, detail].map(n => n.scrollWidth - n.clientWidth)),
    firstBodyTextTop: start ? rect(start).y - pane.y : null,
    titleHeight: heading ? rect(heading).height : null,
    titleRowHeight: detail.querySelector('[data-slot="research-record-title"]')?.clientHeight ?? null,
    headerHeight: rect(panel.querySelector('[data-slot="research-detail-header"]')).height,
    minimumFont: Math.min(...text.map(el => parseFloat(getComputedStyle(el).fontSize))),
    obscured: controls.filter(el => !visibleAtCenter(el)).map(el => ({ control: el.ariaLabel || el.textContent.trim(),
      hit: hitAtCenter(el)?.closest('[data-slot]')?.dataset.slot ?? null })),
    scrolling, focusVisible: focus ? visibleAtCenter(focus) : null,
    tablist: stages ? {
      client: [stages.clientWidth, stages.clientHeight], scroll: [stages.scrollWidth, stages.scrollHeight],
      firstVisible: inside(tabs[0], stages), lastVisible: inside(tabs.at(-1), stages),
    } : null,
    returnToCanvas: !!panel.querySelector('[aria-label="返回画布"]') || panel.querySelector('[data-slot="research-detail-return"]')?.textContent.includes('返回画布') === true,
    docks: frame.querySelectorAll('[data-slot="research-dock"]').length,
  }
}

async function resize(panel, target) {
  const handle = panel.getByRole('separator', { name: '调整详情栏宽度' })
  const width = async () => (await panel.boundingBox()).width
  const steps = Math.round((target - await width()) / 24)
  for (let i = 0; i < Math.abs(steps); i++) await handle.press(steps < 0 ? 'ArrowRight' : 'ArrowLeft')
  assert(Math.abs(await width() - target) <= 12, `Could not reach ${target}px via the detail separator`)
}

// Only measure a stable overlay. rc.5 dsh-client-ui-layout/src/client/columns.ts
// uses a 56px rail below 1024 and a drawer below 768; the frame adds 9px on
// each side. An intermediate frame can have the old desktop width for either.
async function stableOverlay(page, width, shown) {
  const target = width - 18 - (width < 768 ? 0 : 56)
  // Playwright 1.57 waitForFunction treats even Promise<false> as truthy.
  // Await the frame sequence itself and retain the actual transitions in the receipt.
  const trace = await page.evaluate(async ({ width, target, shown }) => {
    const start = performance.now(), changes = []
    let consecutive = 0, previous
    do {
      await new Promise(resolve => requestAnimationFrame(resolve))
      const stage = document.querySelector('[data-werden-ui][data-slot="research-workbench"]')
      const pane = stage?.querySelector('[data-slot="research-detail"]')
      const tabs = [...(pane?.querySelectorAll('[data-slot="research-stage-tabs"] [role="tab"]') ?? [])]
      const controls = [...tabs, pane?.querySelector('[aria-label="返回画布"]'), pane?.querySelector('[aria-label="围绕此对象提问"]')]
      const hits = controls.map(el => {
        if (!el) return false
        const r = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      })
      const state = { viewport: window.innerWidth, stage: stage?.clientWidth, pane: pane?.clientWidth,
        layout: pane?.dataset.layout, selected: tabs.find(tab => tab.ariaSelected === 'true')?.textContent.trim(), hits }
      const key = JSON.stringify(state)
      if (key !== previous) changes.push({ atMs: Math.round(performance.now() - start), ...state })
      const ready = state.viewport === width && state.pane === target && state.layout === 'overlay' &&
        state.selected === shown && tabs.length === 2 && hits.every(Boolean)
      consecutive = ready ? (key === previous ? consecutive + 1 : 1) : 0
      previous = key
    } while (consecutive < 3 && performance.now() - start < 15000)
    return { changes, consecutive }
  }, { width, target, shown })
  assert.equal(trace.consecutive, 3, `${width}px: unstable or obscured ${shown}: ${JSON.stringify(trace.changes.slice(-8))}`)
  return trace
}

export async function checkVisual(page, ui, { objects }) {
  const desktop = page.viewportSize()
  const submitted = []
  page.on('request', request => {
    if (request.method() === 'POST' && /\/werden\/api\/sessions(?:\/[^/]+\/prompt)?$/.test(new URL(request.url()).pathname)) submitted.push(request.method())
  })
  const panel = slot(ui, 'research-detail')
  const measurements = []
  await ui.locator('[data-slot="qc-object-node"][data-object-kind="idea"]').filter({ hasText: objects.idea.title }).waitFor()
  async function show(key) {
    const { id, kind, title } = objects[key]
    await ui.locator(`[data-slot="qc-object-node"][data-object-kind="${kind}"]`).filter({ hasText: title }).click()
    const detail = panel.locator(`[data-slot="object-detail"][data-object-id="${id}"]`)
    const marker = key === 'experiment' ? detail.getByText('测试方案 ProtocolCurrent')
      : key === 'figure' ? detail.getByText('此版本暂无成图')
        : key === 'figureRich' ? slot(detail, 'batch2-figure-preview').getByText('对照组显微图').first()
          : key === 'table' ? slot(detail, 'batch2-table-data').getByText('Proposed ★')
            : key === 'datasetRich' ? detail.getByText('Agent 构建')
              : key === 'manuscriptRich' ? detail.getByText('NeurIPS · 投稿前检查')
                : slot(detail, 'document-sheet').getByRole('cell', { name: 'SyntheticRow' })
    await marker.waitFor()
    return marker
  }
  async function close(kind) {
    await button(panel, `关闭页签 ${objects[kind].title}`).click()
    await panel.waitFor({ state: 'detached' })
  }
  async function sample(marker, skin, mode, label, capture = false) {
    await marker.waitFor()
    const layout = await marker.evaluate(measureReading)
    assert.deepEqual([layout.skin, layout.mode, layout.reducedMotion], [skin, mode, true])
    const name = `${skin}-${mode}-${label}`
    measurements.push({ name, ...layout })
    if (capture) await captureViewport(page, name)
  }
  for (const skin of ['studio', 'caffeine', 'mono']) {
    for (const mode of ['light', 'dark']) {
      await appearance(ui, skin, mode)
      const marker = await show('experiment')
      const stages = slot(panel, 'research-stage-tabs')
      const tabs = stages.getByRole('tab')
      assert.equal(await tabs.count(), 2, 'Planned run produced a results tab')
      await tabs.first().press('End')
      assert.equal(await tabs.last().getAttribute('aria-selected'), 'true')
      const keyboardEnd = await tabs.last().evaluate(measureReading)
      measurements.push({ name: `${skin}-${mode}-last-tab`, ...keyboardEnd })
      await tabs.last().press('Home')
      assert.equal(await tabs.first().getAttribute('aria-selected'), 'true')
      await sample(marker, skin, mode, 'experiment', skin === 'studio')
      await resize(panel, 400)
      await sample(marker, skin, mode, 'experiment-medium')
      await resize(panel, 287)
      await sample(marker, skin, mode, 'experiment-narrow', skin === 'studio')
      await resize(panel, 575)
      if (skin === 'studio') {
        await page.setViewportSize({ width: 796, height: 805 })
        await stableOverlay(page, 796, '方案')
        await ui.locator('[data-slot="research-detail"][data-mode="full"]').waitFor()
        await sample(marker, skin, mode, 'experiment-single', true)
        await page.setViewportSize(desktop)
        await ui.locator('[data-slot="research-detail"][data-mode="side"]').waitFor()
      }
      await close('experiment')
      if (skin !== 'studio') continue
      for (const kind of ['figure', 'dataset', 'figureRich', 'table', 'datasetRich', 'manuscriptRich']) {
        const first = await show(kind)
        await sample(first, skin, mode, kind, true)
        await close(kind)
      }
    }
  }
  const directory = process.env.WERDEN_SMOKE_SCREENSHOTS
  // Keep the desktop measurements even if a later keyboard/overlay check fails.
  if (directory) await writeFile(join(directory, 'layout.json'), JSON.stringify(measurements, null, 2), { flag: 'wx' })
  const overlays = []
  const frame = page.locator('[data-werden-ui][data-slot="research-workbench"]')
  const desktopStage = await frame.evaluate(el => el.clientWidth)
  // Re-check actual widths after every action: these are fixed browser viewports,
  // not an iframe/gallery width that can silently reset on navigation.
  for (const width of [796, 560, 375]) {
    const marker = await show('experiment')
    await page.setViewportSize({ width, height: 805 })
    const back = button(panel, '返回画布')
    const tabs = slot(panel, 'research-stage-tabs')
    const timeline = []
    const mode = async shown => {
      timeline.push(await stableOverlay(page, width, shown))
      await back.waitFor()
      const layout = await panel.evaluate(el => ({ viewport: el.ownerDocument.defaultView.innerWidth,
        width: el.clientWidth, layout: el.dataset.layout, docks: el.closest('[data-slot="research-workbench"]').querySelectorAll('[data-slot="research-dock"]').length }))
      assert.equal(layout.viewport, width)
      assert.equal(layout.width, width - 18 - (width < 768 ? 0 : 56), `${width}px: expected the final ${shown} overlay width`)
      assert.equal(layout.layout, 'overlay')
      assert.equal(layout.docks, 1)
      assert.equal(await tabs.getByRole('tab', { selected: true }).innerText(), shown)
      assert.equal(await button(panel, '占满舞台').count(), 0)
      return layout.width
    }
    const pane = await mode('方案')
    await tabs.getByRole('tab', { name: '运行记录' }).click()
    assert.equal(await mode('运行记录'), pane, `${width}px: changed width while entering runs`)
    await tabs.getByRole('tab', { name: '方案' }).click()
    await marker.waitFor()
    assert.equal(await mode('方案'), pane, `${width}px: changed width while returning to the protocol`)
    const ask = width === 375
    if (ask) {
      await button(panel, '围绕此对象提问').click()
      const reference = button(slot(ui, 'block-composer-panel'), `移除引用 ${objects.experiment.title}`)
      await reference.waitFor()
      assert.equal(await reference.count(), 1)
      await reference.click()
    } else {
      await back.click()
      await ui.locator('[data-slot="qc-object-node"][data-object-kind="experiment"]').waitFor()
    }
    await panel.waitFor({ state: 'detached' })
    const actual = await frame.evaluate(el => el.ownerDocument.defaultView.innerWidth)
    assert.equal(actual, width)
    assert.equal(await slot(ui, 'research-dock').count(), ask ? 0 : 1)
    overlays.push({ viewport: width, pane, timeline, action: ask ? 'reference only' : 'back to canvas' })
    await page.setViewportSize(desktop)
    await page.waitForFunction(expected => document.querySelector('[data-werden-ui][data-slot="research-workbench"]')?.clientWidth === expected, desktopStage)
  }
  assert.deepEqual(submitted, [], 'Selecting a reference must not open or prompt a session')
  const issues = checkReadability(measurements)
  return { measurements, overlays, issues, ...(directory ? { directory } : {}) }
}

// Taking the measurements is an independent receipt, not a blanket visual PASS.
export function checkReadability(measurements) {
  const issues = []
  for (const m of measurements) {
    const add = (code, evidence) => issues.push({ name: m.name, code, evidence })
    if (m.externalOverflow > 1) add('OUTER_OVERFLOW', m.externalOverflow)
    if (m.scrolling.length > 1) add('NESTED_SCROLL', m.scrolling)
    if (m.obscured.length) add('OBSCURED', m.obscured)
    if (m.docks !== 1) add('DOCK_COUNT', m.docks)
    if (m.minimumFont < 12) add('SMALL_TEXT', m.minimumFont)
    if (m.name.endsWith('experiment-single') && !m.returnToCanvas) add('NO_CANVAS_RETURN', m.layout)
    if (m.name.endsWith('last-tab') && !m.focusVisible) add('LAST_FOCUS', false)
    if (m.name.endsWith('-experiment') && (m.firstBodyTextTop ?? m.contentTop) > 160) add('FIRST_CONTENT', m.firstBodyTextTop ?? m.contentTop)
    const t = m.tablist
    if (t && (!t.firstVisible || !t.lastVisible || t.scroll.some((size, i) => size > t.client[i]))) add('SHORT_TABS_OVERFLOW', t.scroll)
  }
  return issues
}
