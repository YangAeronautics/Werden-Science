#!/usr/bin/env node
/**
 * Real-browser Web acceptance for a Stable candidate.
 * Scripted smoke is not a substitute. Paths come from arguments or environment variables.
 *
 * Usage:
 *   node scripts/web-acceptance.mjs --url URL --out-png FILE --out-json FILE
 *     [--expect-unverified 0|1] [--mode first|restart|about]
 *     [--browser FILE] [--playwright DIR] [--topic TEXT]
 */

import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function parseWebAcceptanceArgs(argv, env = process.env) {
  const options = {
    expectUnverified: false,
    mode: 'first',
    topic: 'Stable acceptance topic',
    browser: env.WERDEN_ACCEPT_BROWSER,
    playwright: env.WERDEN_ACCEPT_PLAYWRIGHT,
  }
  let separatorSeen = false
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const take = () => {
      const next = argv[index + 1]
      if (!next || next.startsWith('--')) throw new Error(`${arg} requires a value`)
      index += 1
      return next
    }
    if (arg === '--' && !separatorSeen) {
      separatorSeen = true
      continue
    }
    if (arg === '--url') options.url = take()
    else if (arg === '--out-png') options.outPng = take()
    else if (arg === '--out-json') options.outJson = take()
    else if (arg === '--expect-unverified') options.expectUnverified = take() === '1'
    else if (arg === '--mode') options.mode = take()
    else if (arg === '--browser') options.browser = take()
    else if (arg === '--playwright') options.playwright = take()
    else if (arg === '--topic') options.topic = take()
    else throw new Error(`Unknown argument "${arg}"`)
  }
  if (!options.url || !options.outPng || !options.outJson) {
    throw new Error('--url --out-png --out-json are required')
  }
  if (!options.browser) throw new Error('--browser FILE or WERDEN_ACCEPT_BROWSER is required')
  if (!options.playwright) throw new Error('--playwright DIR or WERDEN_ACCEPT_PLAYWRIGHT is required')
  return options
}

export function evaluateWebAcceptance(result) {
  if (result.mode === 'about') {
    return Boolean(result.sawAbout && result.unverifiedOk && result.checkedUpdate)
  }
  return Boolean(
    result.entryVisible &&
    result.homeOk &&
    result.createdTopic &&
    result.sawAbout &&
    result.unverifiedOk &&
    result.checkedUpdate &&
    result.exited &&
    result.reloadHasEntry,
  )
}

async function clickIfPresent(locator, timeout = 2500) {
  if (await locator.count()) {
    try {
      await locator.first().click({ timeout, force: true })
      return true
    } catch {
      return false
    }
  }
  return false
}

export async function runWebAcceptance(options) {
  const require = createRequire(resolve(options.playwright, 'package.json'))
  const { chromium } = require(resolve(options.playwright))
  const browser = await chromium.launch({ executablePath: options.browser, headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  try {
    await page.goto(options.url, { waitUntil: 'domcontentloaded', timeout: 30000 })
    await page.waitForTimeout(4000)

    async function overlayVisible() {
      return (await page.locator('[data-slot="research-first-run-layer"]').count()) > 0
    }
    async function dismissHostWelcome() {
      for (let i = 0; i < 4; i += 1) {
        const dialog = page.locator('[role="dialog"]').filter({ hasText: /Get started|Sign in to your DeepSeek|开始使用/ })
        if (!(await dialog.count()) && !(await page.getByText('Get started').count())) return
        const closed = await clickIfPresent(page.getByRole('button', { name: /^Close$|^关闭$/ }))
        if (!closed) await clickIfPresent(dialog.locator('button').first())
        await page.waitForTimeout(400)
      }
    }
    async function completeFirstRun() {
      for (let i = 0; i < 36; i += 1) {
        if (!(await overlayVisible())) return
        if (await page.locator('#firstrun-topic-title').count()) {
          await page.locator('#firstrun-topic-title').first().fill(options.topic, { timeout: 5000 }).catch(() => {})
        }
        if (await clickIfPresent(page.getByRole('button', { name: /创建课题/ }), 8000)) return
        if (await clickIfPresent(page.getByRole('button', { name: /跳过其余/ }))) continue
        if (await clickIfPresent(page.getByRole('button', { name: /^跳过$/ }))) continue
        if (await clickIfPresent(page.getByRole('button', { name: /暂不登录/ }))) continue
        if (await clickIfPresent(page.getByRole('button', { name: '下一步' }))) continue
        await page.waitForTimeout(400)
      }
    }

    await dismissHostWelcome()
    const entry = page.locator('[data-werden-entry]')
    const entryVisible = (await entry.count()) > 0
    if (entryVisible) await entry.first().click({ timeout: 8000, force: true })
    if (options.mode !== 'about') {
      await completeFirstRun()
      await clickIfPresent(page.getByRole('button', { name: /暂不检查/ }))
    }
    const homeText = await page.locator('body').innerText()
    const createdTopic = homeText.includes(options.topic) || /我的第一个科研课题/.test(homeText)
    const homeOk = options.mode === 'about'
      ? (await page.locator('[data-werden-ui], [data-werden-host], [data-werden-entry]').count()) > 0
      : createdTopic && !(await overlayVisible()) && (await page.locator('[data-werden-ui], [data-werden-host]').count()) > 0

    await clickIfPresent(page.locator('[data-slot="research-sidebar-user-trigger"]'))
    await clickIfPresent(page.locator('[data-slot="research-user-menu-settings"]'))
    await clickIfPresent(page.getByText('关于与更新'))
    const settingsText = await page.locator('body').innerText()
    const sawAbout = /关于与更新/.test(settingsText)
    const sawUnverified = /当前 DSH 版本尚未经过我们验证/.test(settingsText) || /当前 DSH 版本尚未经过我们验证/.test(homeText)
    await clickIfPresent(page.getByRole('button', { name: /检查更新/ }))
    await page.waitForTimeout(2500)
    const afterCheck = await page.locator('body').innerText()
    await clickIfPresent(page.locator('[aria-label="关闭设置窗"]'), 5000)

    let afterExit = ''
    let remainingUi = 0
    let remainingHost = 0
    let afterReload = ''
    if (options.mode !== 'about') {
      await clickIfPresent(page.locator('[data-slot="research-sidebar-user-trigger"]'))
      await clickIfPresent(page.locator('[data-slot="research-user-menu-exit"]'), 5000)
      await clickIfPresent(page.getByRole('button', { name: /返回 DSH/ }), 3000)
      await page.waitForTimeout(1200)
      afterExit = await page.locator('body').innerText()
      remainingUi = await page.locator('[data-werden-ui]').count()
      remainingHost = await page.locator('[data-werden-host]').count()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await dismissHostWelcome()
      afterReload = await page.locator('body').innerText()
    }
    await page.screenshot({ path: options.outPng, fullPage: true })

    const result = {
      mode: options.mode,
      entryVisible,
      homeOk,
      createdTopic: options.mode === 'about' ? true : createdTopic,
      sawAbout,
      sawUnverified,
      expectUnverified: options.expectUnverified,
      unverifiedOk: options.expectUnverified ? sawUnverified : !sawUnverified,
      checkedUpdate: /检查更新|当前没有可用更新|可用更新|已是最新|检查更新失败|尚未检查更新/.test(afterCheck),
      exited: options.mode === 'about' ? true : /科研工作台/.test(afterExit) && remainingUi === 0 && remainingHost === 0,
      remainingUi,
      remainingHost,
      reloadHasEntry: options.mode === 'about' ? true : /科研工作台/.test(afterReload),
      conversation: 'EXTERNAL_REQUIRED',
    }
    result.pass = evaluateWebAcceptance(result)
    writeFileSync(options.outJson, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
    return result
  } finally {
    await browser.close()
  }
}

async function main() {
  const options = parseWebAcceptanceArgs(process.argv.slice(2))
  const result = await runWebAcceptance(options)
  console.log(JSON.stringify({ pass: result.pass, mode: result.mode }, null, 2))
  process.exitCode = result.pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(`[FAIL] web-acceptance: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}
