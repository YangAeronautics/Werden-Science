#!/usr/bin/env node
/**
 * Real in-app update acceptance on a running Web or Desktop host.
 * Opens the workbench, clicks the bell notice for the target version, clicks 更新到 <version>,
 * and waits for the updater journal to finish. The workbench unloads during an in-place update,
 * so completion is read from <DSH_HOME>/werden-updater/journal.json.
 *
 * Usage:
 *   node scripts/update-acceptance.mjs (--url URL --browser FILE | --endpoint CDP_URL)
 *     --playwright DIR --dsh-home DIR --profile NAME --topic TEXT --version X.Y.Z --out-dir DIR
 *     [--mode update|verify] [--timeout-ms 600000]
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const SCIENCE = '@werden-science/dsh-science'
const TERMINAL_PHASES = new Set(['completed', 'failed', 'repair-failed'])

export function parseUpdateAcceptanceArgs(argv, env = process.env) {
  const options = {
    mode: 'update',
    timeoutMs: 600000,
    browser: env.WERDEN_ACCEPT_BROWSER,
    playwright: env.WERDEN_ACCEPT_PLAYWRIGHT,
  }
  const map = {
    '--url': 'url',
    '--endpoint': 'endpoint',
    '--browser': 'browser',
    '--playwright': 'playwright',
    '--dsh-home': 'dshHome',
    '--profile': 'profile',
    '--topic': 'topic',
    '--version': 'version',
    '--out-dir': 'outDir',
    '--mode': 'mode',
    '--timeout-ms': 'timeoutMs',
  }
  let separatorSeen = false
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--' && !separatorSeen) {
      separatorSeen = true
      continue
    }
    const key = map[arg]
    if (!key) throw new Error(`Unknown argument "${arg}"`)
    const next = argv[index + 1]
    if (!next || next.startsWith('--')) throw new Error(`${arg} requires a value`)
    options[key] = next
    index += 1
  }
  const missing = ['playwright', 'dshHome', 'profile', 'topic', 'version', 'outDir'].filter(key => !options[key])
  if (missing.length > 0) throw new Error(`missing required arguments: ${missing.join(', ')}`)
  if (Boolean(options.url) === Boolean(options.endpoint)) throw new Error('pass exactly one of --url or --endpoint')
  if (options.url && !options.browser) throw new Error('--browser FILE or WERDEN_ACCEPT_BROWSER is required with --url')
  if (options.mode !== 'update' && options.mode !== 'verify') throw new Error('--mode must be update or verify')
  options.timeoutMs = Number(options.timeoutMs)
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) throw new Error('--timeout-ms must be positive')
  return options
}

function readJson(path) {
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    // The updater rewrites these files while it runs; the next poll reads them again.
    return null
  }
}

export function readInstalledState(dshHome, profile) {
  const profileDir = join(dshHome, 'profiles', profile)
  const manifest = readJson(join(profileDir, 'package.json'))
  const installed = readJson(join(profileDir, 'node_modules', '@werden-science', 'dsh-science', 'package.json'))
  return {
    spec: manifest?.dependencies?.[SCIENCE] ?? null,
    version: installed?.version ?? null,
    journal: readJson(join(dshHome, 'werden-updater', 'journal.json')),
  }
}

export function isUpdatableSpec(spec, version) {
  if (typeof spec !== 'string') return false
  return spec === `https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v${version}.tar.gz`
    || spec === `github:YangAeronautics/Werden-Science#v${version}`
    || spec === version
    || spec === `https://werden-download.obs.cn-east-3.myhuaweicloud.com/werden-science/installer/plugins/${version}/werden-science-bundle-${version}.tgz`
}

export function journalOutcome(journal, version, previousId) {
  if (!journal || journal.toVersion !== version || journal.id === previousId) return null
  if (!TERMINAL_PHASES.has(journal.phase)) return null
  return journal.phase
}

export function evaluateUpdateAcceptance(result) {
  const installed = result.installedVersion === result.version && isUpdatableSpec(result.spec, result.version)
  if (result.mode === 'verify') return Boolean(installed && result.aboutShowsVersion)
  return Boolean(installed && result.sawNotice && result.clickedUpdate && result.outcome === 'completed')
}

async function openDesktopPage(browser) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const pages = browser.contexts()[0]?.pages() ?? []
    const welcome = pages.find(page => page.url().includes('welcome'))
    if (welcome) {
      const later = welcome.getByRole('button', { name: 'Set up later' })
      if (!(await later.isVisible().catch(() => false))) {
        await welcome.getByRole('button', { name: 'Add API Key' }).first().click({ timeout: 5000 }).catch(() => {})
      }
      await later.click({ timeout: 8000 }).catch(() => {})
    }
    const app = pages.find(page => page.url().startsWith('dsh-app'))
    if (app && await app.getByText('科研工作台').first().isVisible().catch(() => false)) return app
    await new Promise(done => setTimeout(done, 1500))
  }
  throw new Error('Desktop did not show the 科研工作台 entry')
}

async function openWorkbench(page, topic) {
  await page.waitForTimeout(4000)
  const next = page.getByRole('button', { name: 'Continue' })
  if (await next.count()) await next.click()
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (!(await page.getByRole('dialog').first().isVisible().catch(() => false)) && !(await page.getByText('Get started').count())) break
    await page.keyboard.press('Escape')
    await page.waitForTimeout(800)
  }
  const bell = page.getByRole('button', { name: /公告与版本更新/ })
  if (!(await bell.isVisible().catch(() => false))) {
    await page.getByText('科研工作台').first().click({ timeout: 60000 })
    await page.waitForTimeout(3000)
    const later = page.getByText('稍后继续')
    if (await later.count()) await later.first().click().catch(() => {})
    await page.waitForTimeout(1000)
    if (!(await bell.isVisible().catch(() => false))) await page.getByText(topic).first().click({ timeout: 30000 })
  }
  await bell.waitFor({ timeout: 60000 })
  await page.waitForTimeout(3000)
  return bell
}

export async function runUpdateAcceptance(options) {
  const outDir = resolve(options.outDir)
  mkdirSync(outDir, { recursive: true })
  const require = createRequire(resolve(options.playwright, 'package.json'))
  const { chromium } = require(resolve(options.playwright))
  const browser = options.url
    ? await chromium.launch({ executablePath: options.browser, headless: true })
    : await chromium.connectOverCDP(options.endpoint)
  const before = readInstalledState(options.dshHome, options.profile)
  const result = {
    schemaVersion: 1,
    kind: 'werden-update-acceptance',
    host: options.url ? 'web' : 'desktop',
    mode: options.mode,
    version: options.version,
    fromVersion: before.version,
    fromSpec: before.spec,
  }
  let page
  const shot = name => page.screenshot({ path: join(outDir, `${name}.png`) }).catch(() => {})
  try {
    if (options.url) {
      page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
      await page.goto(options.url)
    } else {
      page = await openDesktopPage(browser)
    }
    const bell = await openWorkbench(page, options.topic)
    if (options.mode === 'verify') {
      await page.getByText('研究者', { exact: true }).first().click()
      await page.getByText('设置', { exact: true }).click({ timeout: 8000 })
      await page.getByText('关于与更新').first().click()
      await page.waitForTimeout(3000)
      await shot('about')
      const text = await page.innerText('body')
      const start = text.indexOf('当前版本')
      result.aboutShowsVersion = start >= 0 && text.slice(start, start + 200).split(/\s+/).includes(options.version)
    } else {
      await bell.click()
      const notice = page.getByText(new RegExp(`^Werden Science v${options.version.replaceAll('.', '\\.')}(?![\\d.])`)).first()
      await notice.waitFor({ timeout: 60000 })
      result.sawNotice = true
      await shot('01-bell')
      await notice.click()
      await page.waitForTimeout(3000)
      const button = page.getByRole('button', { name: `更新到 ${options.version}` })
      await button.waitFor({ timeout: 60000 })
      await button.scrollIntoViewIfNeeded().catch(() => {})
      await page.waitForTimeout(800)
      await shot('02-candidate')
      await button.click()
      result.clickedUpdate = true
      const deadline = Date.now() + options.timeoutMs
      while (Date.now() < deadline) {
        await page.waitForTimeout(3000)
        const outcome = journalOutcome(readInstalledState(options.dshHome, options.profile).journal, options.version, before.journal?.id)
        if (outcome) {
          result.outcome = outcome
          break
        }
      }
      result.outcome ??= 'timeout'
      await page.waitForTimeout(3000)
      await shot('03-end')
    }
  } catch (error) {
    result.error = error instanceof Error ? error.message.split('\n')[0] : String(error)
    if (page) await shot('error')
  } finally {
    await browser.close()
  }
  const after = readInstalledState(options.dshHome, options.profile)
  result.installedVersion = after.version
  result.spec = after.spec
  result.pass = !result.error && evaluateUpdateAcceptance(result)
  writeFileSync(join(outDir, 'receipt.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8')
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runUpdateAcceptance(parseUpdateAcceptanceArgs(process.argv.slice(2))).then(result => {
    console.log(JSON.stringify(result, null, 2))
    process.exitCode = result.pass ? 0 : 1
  }, error => {
    console.error(`[FAIL] update-acceptance: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}
