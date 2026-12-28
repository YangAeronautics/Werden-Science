// Run after building: node scripts/smoke-science-host.mjs --library
// Reuse WERDEN_SMOKE_INSTALL and WERDEN_SMOKE_BROWSER from docs/agents/science-host-smoke.md.
import assert from 'node:assert/strict'
import { hostAuthenticatedUrl } from './host-web-auth.mjs'

export async function checkLibraryPage(ctx, load, executablePath) {
  const mod = await load('playwright-core')
  const { chromium } = mod.default ?? mod
  const browser = await chromium.launch({ executablePath, headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
    page.setDefaultTimeout(18000)
    await page.goto(hostAuthenticatedUrl(ctx))
    const entry = page.locator('[data-werden-entry]')
    await entry.waitFor()
    const notice = page.getByRole('dialog').filter({ hasText: /预览版|preview/i })
    // A fresh host can mount its first-launch notice after the plugin entry appears.
    await notice.waitFor({ state: 'visible' })
    await notice.getByRole('button', { name: /继续|continue/i }).click()
    await notice.waitFor({ state: 'hidden' })
    const welcome = page.getByRole('dialog').filter({ hasText: /添加 API Key|add api key/i })
    await welcome.waitFor({ state: 'visible' })
    await welcome.getByRole('button', { name: /关闭|close/i }).click()
    await welcome.waitFor({ state: 'hidden' })
    const remnants = page.locator('[data-werden-ui],[data-werden-host],[data-werden-style]')
    assert.equal(await remnants.count(), 0)
    try {
      await entry.click({ timeout: 3000 })
    } catch (error) {
      const dialogs = await page.getByRole('dialog').all()
      const visible = []
      for (const dialog of dialogs) if (await dialog.isVisible()) visible.push({ text: (await dialog.innerText()).slice(0, 400), buttons: await dialog.getByRole('button').allTextContents() })
      throw new Error(`Cannot enter science workbench; visible dialogs: ${JSON.stringify(visible)}; ${error.message}`)
    }
    const ui = page.locator('[data-werden-ui]')
    await ui.getByRole('button', { name: '素材库', exact: true }).click()
    const capsule = ui.locator('[data-slot="research-view-pill"]:visible').filter({ hasText: '论文库' })
    const views = { papers: '论文库', materials: '图表素材', sentences: '文字原句', experiments: '实验指标' }
    assert.deepEqual(await capsule.getByRole('radio').allTextContents(), Object.values(views))
    for (const [id, name] of Object.entries(views)) {
      const radio = capsule.getByRole('radio', { name, exact: true })
      await radio.click()
      await ui.locator(`[data-slot="research-library"][data-view="${id}"]`).waitFor()
      assert.equal(await radio.getAttribute('aria-checked'), 'true')
    }
    const banner = ui.locator('[data-slot="ingest-banner"]')
    await banner.getByRole('button', { name: /队列明细\s*\(0\)/ }).click()
    const queue = page.locator('[aria-label="解析队列"]')
    await queue.getByText('暂无入库任务', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await queue.waitFor({ state: 'hidden' })
    for (const [label, action] of [['暂停', 'pause'], ['继续', 'resume']]) {
      const [response] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname === '/werden/api/ingest/control' && r.request().method() === 'POST'),
        banner.getByRole('button', { name: label, exact: true }).click(),
      ])
      assert.equal(response.request().postDataJSON().action, action)
      assert.equal(response.status(), 200)
    }
    await banner.getByRole('button', { name: '暂停', exact: true }).waitFor()
    await banner.getByRole('button', { name: /R0 关键词/ }).click()
    const dialog = ui.getByRole('dialog', { name: '科研工作台设置', exact: true })
    await dialog.getByRole('button', { name: '文献解析与检索', exact: true }).click()
    const settings = ui.locator('[data-slot="research-engine-settings"]')
    const sections = ['本地多模态语义检索（DigUp）', '文献版面解析（MinerU）']
    for (const name of sections) await settings.getByText(name, { exact: true }).waitFor()
    await ui.getByRole('dialog', { name: '科研工作台设置', exact: true })
      .getByRole('button', { name: '关闭设置窗', exact: true }).click()
    await settings.waitFor({ state: 'hidden' })
    await ui.getByRole('button', { name: '返回 DSH', exact: true }).click()
    await page.waitForFunction(() => !document.querySelector('[data-werden-ui],[data-werden-host],[data-werden-style]'))
    await entry.waitFor()
    assert.equal(await entry.count(), 1)
    return { chromium: browser.version(), views: Object.values(views), queue: 'empty', queueControls: ['pause', 'resume'], settings: sections, remainingRootsStylesAndSlots: await remnants.count(), entries: 1 }
  } finally { await browser.close() }
}
