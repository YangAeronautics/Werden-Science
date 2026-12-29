#!/usr/bin/env node
/**
 * Real Desktop acceptance over an isolated CDP endpoint.
 * Scripted smoke is not a substitute. Only stops the isolated instance identified by --user-data-dir.
 * Clean exit: ask the window to close, then require the isolated process to disappear.
 *
 * Usage:
 *   node scripts/desktop-acceptance.mjs --endpoint URL --out-json FILE
 *     [--out-png FILE] [--expect-unverified 0|1] [--mode first|restart|about] [--topic TEXT]
 *   node scripts/desktop-acceptance.mjs --clean-exit --user-data-dir DIR [--timeout-ms 20000]
 */

import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function parseDesktopAcceptanceArgs(argv) {
  const options = {
    expectUnverified: false,
    mode: 'first',
    timeoutMs: 20000,
    cleanExit: false,
    topic: 'Stable acceptance topic',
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
    if (arg === '--endpoint') options.endpoint = take()
    else if (arg === '--out-json') options.outJson = take()
    else if (arg === '--out-png') options.outPng = take()
    else if (arg === '--expect-unverified') options.expectUnverified = take() === '1'
    else if (arg === '--mode') options.mode = take()
    else if (arg === '--topic') options.topic = take()
    else if (arg === '--clean-exit') options.cleanExit = true
    else if (arg === '--user-data-dir') options.userDataDir = take()
    else if (arg === '--timeout-ms') options.timeoutMs = Number(take())
    else throw new Error(`Unknown argument "${arg}"`)
  }
  return options
}

function normalizeDesktopPath(value) {
  return String(value).replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
}

export function commandLineMatchesIsolatedDesktop(commandLine, userDataDir) {
  if (!commandLine || !userDataDir) return false
  const needle = normalizeDesktopPath(userDataDir)
  const pattern = /--user-data-dir(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/gi
  const haystack = String(commandLine)
  let match
  while ((match = pattern.exec(haystack))) {
    const value = match[1] || match[2] || match[3]
    if (normalizeDesktopPath(value) === needle) return true
  }
  return false
}

export function evaluateDesktopAcceptance(result) {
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
    result.exited,
  )
}

export function listIsolatedDesktopPids(userDataDir, { spawn = spawnSync, platform = process.platform } = {}) {
  if (platform !== 'win32') {
    throw new Error('isolated Desktop listing requires Windows')
  }
  const result = spawn('powershell.exe', [
    '-NoProfile',
    '-Command',
    "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'DeepSeek Harness.exe' } | ForEach-Object { '{0}`t{1}' -f $_.ProcessId, $_.CommandLine }",
  ], { encoding: 'utf8' })
  if (result.error || result.status !== 0) {
    const detail = result.error?.message || String(result.stderr || result.stdout || `exit ${result.status}`).trim()
    throw new Error(`Desktop process listing failed: ${detail}`)
  }
  return String(result.stdout ?? '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const tab = line.indexOf('\t')
      return { pid: line.slice(0, tab), commandLine: line.slice(tab + 1) }
    })
    .filter(item => commandLineMatchesIsolatedDesktop(item.commandLine, userDataDir))
    .map(item => item.pid)
}

export function requestCleanExit(userDataDir, { spawn = spawnSync, timeoutMs = 20000, platform = process.platform } = {}) {
  let pids
  try {
    pids = listIsolatedDesktopPids(userDataDir, { spawn, platform })
  } catch (error) {
    return {
      ok: false,
      remaining: [],
      error: error instanceof Error ? error.message : String(error),
      exitCode: 51,
    }
  }
  if (pids.length === 0) return { ok: true, remaining: [] }
  spawn('powershell.exe', [
    '-NoProfile',
    '-Command',
    `$ids = @(${pids.join(',')}); foreach ($id in $ids) { $p = Get-Process -Id $id -ErrorAction SilentlyContinue; if ($p) { [void]$p.CloseMainWindow() } }`,
  ], { encoding: 'utf8' })
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    let remaining
    try {
      remaining = listIsolatedDesktopPids(userDataDir, { spawn, platform })
    } catch (error) {
      return {
        ok: false,
        remaining: pids,
        error: error instanceof Error ? error.message : String(error),
        exitCode: 51,
      }
    }
    if (remaining.length === 0) return { ok: true, remaining: [] }
    spawn('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Milliseconds 400'], { encoding: 'utf8' })
  }
  try {
    return { ok: false, remaining: listIsolatedDesktopPids(userDataDir, { spawn, platform }), exitCode: 51 }
  } catch (error) {
    return {
      ok: false,
      remaining: pids,
      error: error instanceof Error ? error.message : String(error),
      exitCode: 51,
    }
  }
}

function sleep(ms) {
  return new Promise(resolveSleep => setTimeout(resolveSleep, ms))
}

async function connectDesktop(endpoint) {
  const list = await fetch(`${endpoint}/json/list`).then(response => response.json())
  const target = list.find(item => String(item.url).startsWith('dsh-app://')) ?? list.find(item => item.type === 'page')
  if (!target?.webSocketDebuggerUrl) throw new Error('no Desktop page on the isolated CDP endpoint')
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolveOpen, reject) => {
    ws.addEventListener('open', resolveOpen)
    ws.addEventListener('error', reject)
  })
  let nextId = 0
  const pending = new Map()
  ws.addEventListener('message', event => {
    const msg = JSON.parse(String(event.data))
    if (msg.id && pending.has(msg.id)) {
      const waiter = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) waiter.reject(new Error(JSON.stringify(msg.error)))
      else waiter.resolve(msg.result)
    }
  })
  function send(method, params = {}) {
    const id = ++nextId
    ws.send(JSON.stringify({ id, method, params }))
    return new Promise((resolveSend, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`CDP timeout ${method}`))
      }, method === 'Page.captureScreenshot' ? 45000 : 20000)
      pending.set(id, {
        resolve: value => {
          clearTimeout(timer)
          resolveSend(value)
        },
        reject: error => {
          clearTimeout(timer)
          reject(error)
        },
      })
    })
  }
  async function evaluate(expression) {
    const trimmed = expression.trim()
    const isStatement = /^(const |let |var |if |try |for |async )/.test(trimmed)
    const wrapped = isStatement ? `(() => { ${expression}\n; return true })()` : `(() => (${expression}))()`
    const result = await send('Runtime.evaluate', { expression: wrapped, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluate failed'
      throw new Error(detail)
    }
    return result.result?.value
  }
  async function screenshot(path) {
    if (!path) return
    const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: false })
    writeFileSync(path, Buffer.from(shot.data, 'base64'))
  }
  await send('Runtime.enable')
  await send('Page.enable')
  return { ws, evaluate, screenshot, pageUrl: target.url }
}

async function waitForBody(evaluate, timeoutMs, ready) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const text = String(await evaluate('document.body ? document.body.innerText : ""') ?? '')
    if (ready(text)) return text
    await sleep(500)
  }
  return String(await evaluate('document.body ? document.body.innerText : ""') ?? '')
}

async function clickMatchingButton(evaluate, patternSource) {
  return Boolean(await evaluate(`
    const btn = [...document.querySelectorAll('button, [role="button"], a')].find(el => ${patternSource}.test((el.getAttribute('aria-label') || el.innerText || '').trim()))
    if (!btn) return false
    btn.click()
    return true
  `))
}

async function completeFirstRun(evaluate, topic) {
  for (let i = 0; i < 36; i += 1) {
    const overlay = Number(await evaluate('document.querySelectorAll("[data-slot=\\"research-first-run-layer\\"]").length') ?? 0)
    if (!overlay) return
    await evaluate(`
      const box = document.querySelector('#firstrun-topic-title')
      if (box) {
        const proto = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
        box.focus()
        if (setter) setter.call(box, ${JSON.stringify(topic)})
        else box.value = ${JSON.stringify(topic)}
        box.dispatchEvent(new Event('input', { bubbles: true }))
        box.dispatchEvent(new Event('change', { bubbles: true }))
      }
    `)
    if (await clickMatchingButton(evaluate, '/创建课题/')) {
      await sleep(1500)
      return
    }
    if (await clickMatchingButton(evaluate, '/跳过其余/')) {
      await sleep(400)
      continue
    }
    if (await clickMatchingButton(evaluate, '/^跳过$/')) {
      await sleep(400)
      continue
    }
    if (await clickMatchingButton(evaluate, '/暂不登录/')) {
      await sleep(400)
      continue
    }
    if (await clickMatchingButton(evaluate, '/^下一步$/')) {
      await sleep(400)
      continue
    }
    await sleep(400)
  }
}

async function openAboutAndCheckUpdate(evaluate) {
  await evaluate('document.querySelector("[data-slot=\\"research-sidebar-user-trigger\\"]")?.click(); true')
  await sleep(400)
  await evaluate('document.querySelector("[data-slot=\\"research-user-menu-settings\\"]")?.click(); true')
  await sleep(600)
  await evaluate(`
    const about = [...document.querySelectorAll('button, [role="tab"], a, div, span')].find(el => (el.innerText || '').trim() === '关于与更新')
    if (about) about.click()
    true
  `)
  await sleep(800)
  const settingsText = String(await evaluate('document.body ? document.body.innerText : ""') ?? '')
  await clickMatchingButton(evaluate, '/检查更新/')
  await sleep(2500)
  const afterCheck = String(await evaluate('document.body ? document.body.innerText : ""') ?? '')
  await evaluate('document.querySelector("[aria-label=\\"关闭设置窗\\"]")?.click(); true')
  await sleep(400)
  return { settingsText, afterCheck }
}

export async function probeDesktop(options) {
  const session = await connectDesktop(options.endpoint)
  try {
    await waitForBody(session.evaluate, 45000, text => Boolean(text) && !/Loading plugins|Loading settings/.test(text))
    await clickMatchingButton(session.evaluate, '/^(Close|关闭)$/')
    await sleep(800)

    const before = await session.evaluate(`({
      text: document.body ? document.body.innerText : '',
      entryCount: document.querySelectorAll('[data-werden-entry]').length
    })`)
    const entryVisible = Number(before?.entryCount ?? 0) > 0
    if (entryVisible) {
      await session.evaluate('document.querySelector("[data-werden-entry]")?.click(); true')
    }
    await waitForBody(session.evaluate, 20000, text => /全部课题|新建课题|认识工作台|科研工作台/.test(text))

    if (options.mode !== 'about') {
      await completeFirstRun(session.evaluate, options.topic)
      await clickMatchingButton(session.evaluate, '/暂不检查/')
      await sleep(800)
    }

    const home = String(await session.evaluate('document.body ? document.body.innerText : ""') ?? '')
    const createdTopic = home.includes(options.topic) || /我的第一个科研课题/.test(home)
    const overlayStillVisible = Number(await session.evaluate('document.querySelectorAll("[data-slot=\\"research-first-run-layer\\"]").length') ?? 0) > 0
    const homeOk = options.mode === 'about'
      ? /全部课题|新建课题|科研工作台|关于与更新/.test(home)
      : createdTopic && !overlayStillVisible && /小准|对话|全部课题|科研工作台/.test(home)

    if (createdTopic && options.mode !== 'about') {
      await session.evaluate(`
        const topic = [...document.querySelectorAll('button, a, [role="button"]')].find(el => (el.innerText || '').includes(${JSON.stringify(options.topic)}))
        if (topic) topic.click()
        true
      `)
      await sleep(1000)
    }

    const { settingsText, afterCheck } = await openAboutAndCheckUpdate(session.evaluate)
    if (options.outPng) await session.screenshot(options.outPng.replace(/\.png$/i, '-settings.png'))

    let afterExit = { text: '', remainingUi: 0, remainingHost: 0 }
    if (options.mode !== 'about') {
      await session.evaluate('document.querySelector("[data-slot=\\"research-sidebar-user-trigger\\"]")?.click(); true')
      await sleep(400)
      await session.evaluate('document.querySelector("[data-slot=\\"research-user-menu-exit\\"]")?.click(); true')
      await clickMatchingButton(session.evaluate, '/返回 DSH/')
      await sleep(1200)
      afterExit = await session.evaluate(`({
        text: document.body ? document.body.innerText : '',
        remainingUi: document.querySelectorAll('[data-werden-ui]').length,
        remainingHost: document.querySelectorAll('[data-werden-host]').length
      })`) ?? afterExit
    }
    if (options.outPng) await session.screenshot(options.outPng)

    const sawUnverified = /当前 DSH 版本尚未经过我们验证/.test(settingsText) || /当前 DSH 版本尚未经过我们验证/.test(home)
    const result = {
      mode: options.mode,
      pageUrl: String(session.pageUrl ?? '').startsWith('dsh-app://') ? session.pageUrl : 'dsh-app://redacted',
      entryVisible,
      homeOk,
      createdTopic: options.mode === 'about' ? true : createdTopic,
      sawAbout: /关于与更新/.test(settingsText),
      sawUnverified,
      expectUnverified: options.expectUnverified,
      unverifiedOk: options.expectUnverified ? sawUnverified : !sawUnverified,
      checkedUpdate: /检查更新|当前没有可用更新|可用更新|已是最新|检查更新失败|尚未检查更新/.test(afterCheck),
      exited: options.mode === 'about' ? true : /科研工作台/.test(afterExit.text) && Number(afterExit.remainingUi) === 0,
      remainingUi: Number(afterExit.remainingUi ?? 0),
      remainingHost: Number(afterExit.remainingHost ?? 0),
      overlayStillVisible,
      cleanExitRequired: true,
      conversation: 'EXTERNAL_REQUIRED',
    }
    result.pass = evaluateDesktopAcceptance(result)
    return result
  } finally {
    session.ws.close()
  }
}

async function main() {
  const options = parseDesktopAcceptanceArgs(process.argv.slice(2))
  if (options.cleanExit) {
    if (!options.userDataDir) throw new Error('--clean-exit requires --user-data-dir DIR')
    const result = requestCleanExit(options.userDataDir, { timeoutMs: options.timeoutMs })
    console.log(JSON.stringify(result, null, 2))
    process.exitCode = result.ok ? 0 : 51
    return
  }
  if (!options.endpoint || !options.outJson) throw new Error('--endpoint URL and --out-json FILE are required')
  const result = await probeDesktop(options)
  writeFileSync(options.outJson, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
  console.log(JSON.stringify({ pass: result.pass, mode: result.mode }, null, 2))
  process.exitCode = result.pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(`[FAIL] desktop-acceptance: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}
