#!/usr/bin/env node
/**
 * Werden Science 科研工作台「全界面遍历 + 覆盖率核验」脚本（只读、无副作用）。
 *
 * 用法（建议用 DSH 自带 Node v24 执行）：
 *   node scripts/ui-coverage-tour.mjs
 *   node scripts/ui-coverage-tour.mjs --profile werden-dev --out .tmp/ui-tour
 *   node scripts/ui-coverage-tour.mjs --url "http://127.0.0.1:3188/?token=..." --playwright "<playwright-core 路径>"
 *
 * 覆盖检查口径：
 *  1. 清单检查点 100% 执行并通过（不允许静默跳过：找不到目标元素即判该点 FAIL）；
 *  2. 左栏全局入口与次级入口按 DOM 实测枚举比对，访问集合 = 发现集合（100%）；
 *  3. 素材库页签按清单逐一点击核对选中态与内容（4/4）；
 *  4. 设置弹窗左侧页签按 DOM 动态枚举全部逐一访问并截图（100%）；
 *  5. 全程未捕获异常（pageerror）必须为 0；报告所有 /werden/api 5xx 响应供复核。
 *
 * 安全保护：
 *  - 拦截 /werden/api/preferences 的写请求并本地回显，绝不污染服务端偏好；
 *  - 不点击发送消息、导出落盘、删除、解除关联、确认导入/安装、退出登录、OIDC 登录/注册等副作用按钮；
 *  - 所有弹窗、菜单均通过 Escape 或取消/关闭按钮收起。
 */
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildContactSheets, classifyContactSheetGroup } from './ui-contact-sheet.mjs'

const require = createRequire(import.meta.url)
process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'

function argValue(name, fallback = undefined) {
  const idx = process.argv.indexOf(name)
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1]
  return fallback
}

const profile = argValue('--profile', process.env.WERDEN_PROFILE || 'werden-dev')
const dshHome = argValue('--dsh-home', process.env.DSH_HOME || path.join(os.homedir(), '.dsh'))
const outDir = path.resolve(argValue('--out', path.join('.tmp', 'ui-tour')))
const explicitUrl = argValue('--url', process.env.WERDEN_TOUR_URL)
const viewportWidth = Number(argValue('--width', '1440'))
const viewportHeight = Number(argValue('--height', '820'))
fs.mkdirSync(outDir, { recursive: true })
// 清理旧次运行残留截图，避免总览大图混入历史失败/旧命名截图
for (const entry of fs.readdirSync(outDir)) {
  if (/\.(jpe?g|png)$/i.test(entry)) fs.rmSync(path.join(outDir, entry), { force: true })
}

function resolvePlaywright() {
  const explicit = argValue('--playwright', process.env.PLAYWRIGHT_MODULE_PATH)
  if (explicit) return require(explicit)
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
  throw new Error('未找到 playwright-core。请执行 npm i -D playwright-core，或用 --playwright <模块路径> 指定。')
}

function resolveChrome() {
  const explicit = argValue('--chrome', process.env.CHROME_PATH)
  if (explicit && fs.existsSync(explicit)) return explicit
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

function resolveLoginUrl() {
  if (explicitUrl) return explicitUrl
  const logPath = path.join(dshHome, 'profiles', profile, 'web.out.log')
  if (!fs.existsSync(logPath)) throw new Error(`找不到实例日志：${logPath}（请先启动实例，或用 --url 指定登录地址）`)
  const lines = fs.readFileSync(logPath, 'utf8').trim().split(/\r?\n/).reverse()
  const line = lines.find(l => l.includes('dsh web:') && l.includes('?token='))
  if (!line) throw new Error(`日志中未找到带 token 的地址：${logPath}`)
  return line.split('dsh web:')[1].trim()
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const { chromium } = resolvePlaywright()
const executablePath = resolveChrome()
const loginUrl = resolveLoginUrl()

const results = []
const visitedSidebarScreens = new Set()
const visitedSettingsTabs = []
let discoveredSettingsTabIds = []
const visitedLibraryPills = []
const visitedDialogs = []
const capturedShots = []
const firstRunVisited = []
const pageErrors = []
const api5xx = []
let currentStepLabel = ''
let currentStepGroup = '对话与顶栏'

function groupForStepId(id) {
  const n = Number(String(id || '').slice(0, 2))
  if (!Number.isFinite(n) || n <= 0) return ''
  if (n === 38) return '宿主重入'
  if (n >= 34) return '首启引导'
  if (n >= 31) return '设置与换肤'
  if (n >= 27) return '社区论坛'
  if (n === 26) return '创造工坊'
  if (n >= 23) return '科研能力库'
  if (n >= 16) return '会话库与素材库'
  if (n >= 13) return '智能体'
  if (n >= 11) return '画布与骨架'
  return '对话与顶栏'
}

async function shot(page, name, label = undefined) {
  const file = path.join(outDir, `${name}.jpg`)
  await page.screenshot({ path: file, type: 'jpeg', quality: 86, timeout: 20000 })
  const base = path.basename(file)
  const entry = { file: base, code: name, label: label ?? currentStepLabel ?? name, group: currentStepGroup || classifyContactSheetGroup({ file: base, code: name, label: label ?? currentStepLabel ?? name }) }
  const existing = capturedShots.find(item => item.file === base)
  if (existing) Object.assign(existing, entry)
  else capturedShots.push(entry)
  return base
}

function recordDialog(id, title, selector = '') {
  if (!visitedDialogs.some(d => d.id === id)) {
    visitedDialogs.push({ id, title, selector })
  }
}

async function mustVisible(locator, label, timeout = 8000) {
  try {
    await locator.first().waitFor({ state: 'visible', timeout })
  } catch {
    const count = await locator.count().catch(() => 0)
    if (count === 0) throw new Error(`未找到目标元素：${label}`)
    throw new Error(`元素存在但不可见：${label}`)
  }
  return locator.first()
}

async function pressEsc(page, times = 2) {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press('Escape').catch(() => {})
    await sleep(160)
  }
}

async function closeVisibleRoleDialog(page, preferredSelector = undefined) {
  if (preferredSelector) {
    const preferred = page.locator(preferredSelector).first()
    if (await preferred.count() && await preferred.isVisible().catch(() => false)) {
      await preferred.click({ force: true }).catch(() => {})
      await sleep(350)
      if (await page.locator('[role="dialog"]:visible, [role="menu"]:visible').count() === 0) return
    }
  }
  const dialogs = page.locator('[role="dialog"]:visible')
  const n = await dialogs.count()
  if (n > 0) {
    const top = dialogs.last()
    const btn = top.locator('button').filter({ hasText: /^(取消|关闭|关闭预览|关闭确认|关闭设置|知道了吗|稍后继续|返回|完成)$/ }).first()
    if (await btn.count()) {
      await btn.click({ force: true }).catch(() => {})
      await sleep(350)
    }
  }
  if (await page.locator('[role="dialog"]:visible').count() > 0) await pressEsc(page, 2)
}

const WORKBENCH_READY_SELECTOR = '[data-slot="research-sidebar"], [data-slot="research-topbar-sidebar-toggle"], [data-slot="research-titlebar-sidebar-toggle"], [data-slot="research-workbench"]'

async function waitWorkbenchOrTopicList(page, timeout = 15000) {
  await page.locator(`${WORKBENCH_READY_SELECTOR}, [data-slot="topic-list"]`).first()
    .waitFor({ state: 'visible', timeout }).catch(() => {})
  await sleep(700)
}

async function ensureWorkbench(page) {
  const sidebar = page.locator('[data-slot="research-sidebar"]')
  const inTopicPicker = await page.locator('text=选择课题进入对话').count()
  if (inTopicPicker > 0) {
    const topicEntry = page.locator('[data-slot="topic-list"] .wi-topic-open, [data-slot="topic-list"] button').filter({ hasText: /中医知识图谱|科研/ }).first()
    if (await topicEntry.count()) await topicEntry.click()
    else await page.locator('button', { hasText: /个科研会话|继续整理/ }).first().click()
    await waitWorkbenchOrTopicList(page, 15000)
    if (await page.locator(`${WORKBENCH_READY_SELECTOR}`).count() > 0) {
      await ensureSidebarExpanded(page)
    }
    return
  }
  if (await sidebar.count() === 0) {
    const entry = page.locator('[data-werden-entry]').first()
    await mustVisible(entry, '宿主入口 科研工作台', 15000)
    await entry.click()
    await waitWorkbenchOrTopicList(page, 15000)
    for (let attempt = 0; attempt < 3; attempt++) {
      if (await page.locator('[data-slot="research-sidebar"]').count() > 0) break
      const topicEntry = page.locator('[data-slot="topic-list"] .wi-topic-open, [data-slot="topic-list"] button').filter({ hasText: /中医知识图谱|科研/ }).first()
      if (await page.locator('[data-slot="topic-list"]').count() && await topicEntry.count()) {
        await topicEntry.click()
        await waitWorkbenchOrTopicList(page, 15000)
      } else if (await page.locator('text=选择课题进入对话').count()) {
        const altTopic = page.locator('button', { hasText: /中医知识图谱|继续整理/ }).first()
        if (await altTopic.count()) { await altTopic.click(); await waitWorkbenchOrTopicList(page, 15000) }
      } else {
        await sleep(1500)
      }
    }
  }
  await ensureSidebarExpanded(page)
}

async function ensureSidebarExpanded(page) {
  if (await page.locator('[data-slot="research-sidebar"]').count() > 0) return
  const toggle = page.locator('[data-slot="research-topbar-sidebar-toggle"], [data-slot="research-titlebar-sidebar-toggle"]').first()
  try {
    await toggle.waitFor({ state: 'visible', timeout: 12000 })
  } catch {
    const wb = await page.locator('[data-slot="research-workbench"]').count()
    const tl = await page.locator('[data-slot="topic-list"]').count()
    throw new Error(`未找到目标元素：顶栏展开左栏按钮（工作台=${wb}，课题列表=${tl}）`)
  }
  await toggle.click()
  await page.locator('[data-slot="research-sidebar"]').first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => {})
  await sleep(400)
  if (await page.locator('[data-slot="research-sidebar"]').count() === 0) {
    throw new Error('点击展开后左栏仍未显示')
  }
}

async function clickSidebarScreen(page, screen, label) {
  await ensureSidebarExpanded(page)
  if (screen === 'session-library') {
    const btn = page.locator('[data-slot="research-sidebar-topic-session-library"]').first()
    await mustVisible(btn, '左栏入口 会话库')
    await btn.click()
    visitedSidebarScreens.add('session-library')
    await sleep(2000)
    return
  }
  const btn = page.locator(`[data-slot="research-sidebar-item"][data-screen="${screen}"]`).first()
  await mustVisible(btn, `左栏入口 ${label}`)
  await btn.click()
  visitedSidebarScreens.add(screen)
  await sleep(1600)
}

async function clickViewPill(page, label) {
  const btn = page.locator('[data-slot="research-view-pill"] button[role="radio"]').filter({ hasText: label }).first()
  await mustVisible(btn, `顶栏分段页签 ${label}`)
  await btn.click()
  await sleep(1400)
}

async function ensureDetailClosed(page) {
  if (await page.locator('[data-slot="research-detail"]').count() === 0) return
  // Close all open tabs if possible, then collapse
  for (let i = 0; i < 4; i++) {
    const closeTab = page.locator('[data-slot="research-detail"] button[aria-label^="关闭页签"]:visible').first()
    if (await closeTab.count()) {
      await closeTab.click({ force: true }).catch(() => {})
      await sleep(250)
    } else break
  }
  const collapse = page.locator('[data-slot="research-detail-collapse"]:visible').first()
  if (await collapse.count()) {
    await collapse.click({ force: true }).catch(() => {})
    await sleep(400)
  }
  if (await page.locator('[data-slot="research-detail"]').count() > 0) {
    await pressEsc(page, 1)
    await sleep(300)
  }
}

async function openUserMenu(page) {
  await ensureSidebarExpanded(page)
  if (await page.locator('[data-slot="research-user-menu"]').count() === 0) {
    const trigger = page.locator('[data-slot="research-sidebar-user-trigger"]').first()
    await mustVisible(trigger, '左下角用户菜单触发器')
    await trigger.click()
    await sleep(500)
  }
  return await mustVisible(page.locator('[data-slot="research-user-menu"]').first(), '用户菜单弹层')
}

async function openSettings(page, tabId = undefined) {
  if (await page.locator('[data-slot="research-settings"]').count() === 0) {
    await openUserMenu(page)
    const settingsItem = page.locator('[data-slot="research-user-menu-settings"]').last()
    await mustVisible(settingsItem, '用户菜单设置项')
    await settingsItem.click()
    await sleep(1100)
    await mustVisible(page.locator('[data-slot="research-settings"]'), '设置弹窗')
  }
  if (tabId) {
    const tab = page.locator(`[data-slot="research-settings-tab"][data-tab="${tabId}"]:visible`).first()
    await mustVisible(tab, `设置页签 ${tabId}`)
    await tab.click()
    await sleep(700)
  }
}

async function closeSettings(page) {
  if (await page.locator('[data-slot="research-settings"]').count() === 0) return
  const closeBtn = page.locator('[data-slot="research-settings-close"]:visible, [data-slot="research-settings"] button[aria-label="关闭设置窗"]:visible').first()
  if (await closeBtn.count()) await closeBtn.click({ force: true }).catch(() => {})
  else await pressEsc(page, 2)
  await sleep(500)
  if (await page.locator('[data-slot="research-settings"]').count() > 0) {
    await pressEsc(page, 2)
    await sleep(300)
  }
}

async function readFirstRunState(page) {
  return page.evaluate(() => {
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
      heading,
      subheading,
      counter,
      index: m ? Number(m[1]) : 0,
      total: m ? Number(m[2]) : 0,
      thumbs: panel ? panel.querySelectorAll('button[aria-current]').length : 0,
      zoom: panel ? panel.querySelectorAll('button[aria-label^="放大预览"]').length : 0,
      panelText: panelText.slice(0, 400),
    }
  })
}

async function closeFirstRun(page) {
  if (await page.locator('[data-slot="research-first-run-stage"]').count() === 0) return
  const defer = page.locator('button:visible').filter({ hasText: /^稍后继续$/ }).first()
  if (await defer.count()) {
    await defer.click().catch(() => {})
    await sleep(450)
  }
  if (await page.locator('[data-slot="research-first-run-stage"]').count() > 0) {
    await pressEsc(page, 2)
    await sleep(250)
  }
}

async function openFirstRun(page) {
  if (await page.locator('[data-slot="research-first-run-panel"]').count() > 0) return
  if (await page.locator('[data-slot="research-first-run-stage"]').count() > 0) await closeFirstRun(page)
  await openUserMenu(page)
  const firstRun = page.locator('[data-slot="research-user-menu-first-run"]').first()
  await mustVisible(firstRun, '首启引导菜单项')
  await firstRun.click()
  await mustVisible(page.locator('[data-slot="research-first-run-overlay"], [data-slot="research-first-run-modal"]').first(), '首启引导弹层')
  await mustVisible(page.locator('[data-slot="research-first-run-panel"]').first(), '首启引导面板')
  await sleep(700)
}

async function clickFirstRunStage(page, stageText) {
  const btn = page.locator('[data-slot="stage-stepper"] button').filter({ hasText: stageText }).first()
  await mustVisible(btn, `首启引导阶段 ${stageText}`)
  await btn.click()
  await sleep(500)
}

async function clickFirstRunArrow(page, dir) {
  const label = dir === 'prev' ? '上一步' : '下一步'
  const btn = page.locator(`[data-slot="research-first-run-panel"] button[aria-label="${label}"]`).first()
  await mustVisible(btn, `首启引导${label}按钮`)
  if (await btn.isDisabled()) return false
  await btn.click()
  await sleep(420)
  return true
}

const steps = [
  {
    id: '01-home', title: '对话首页',
    async run(page) {
      await clickSidebarScreen(page, 'home', '对话')
      await clickViewPill(page, '对话').catch(() => {})
      await mustVisible(page.locator('[data-slot="research-home"]'), '对话首页容器')
      await shot(page, '01-home')
    },
  },
  {
    id: '02-home-quick-actions', title: '首页快捷能力胶囊填入草稿并清空（不发送）',
    async run(page) {
      await clickSidebarScreen(page, 'home', '对话')
      const pills = page.locator('[data-slot="research-home-quick-action"]')
      const count = await pills.count()
      if (count < 1) throw new Error('对话首页未找到快捷能力胶囊')
      await pills.first().click()
      await sleep(700)
      const filled = await page.evaluate(() => {
        const ta = document.querySelector('[data-slot="research-home"] textarea')
        return ta instanceof HTMLTextAreaElement ? ta.value.trim() : ''
      })
      if (!filled) throw new Error('点击快捷能力后输入框未填入草稿')
      await shot(page, '02-home-quick-action-draft')
      await page.locator('[data-slot="research-home"] textarea').first().fill('')
      await sleep(250)
    },
  },
  {
    id: '03-home-agent-select', title: '顶栏分身选择下拉',
    async run(page) {
      const trigger = page.locator('[data-slot="research-agent-select-trigger"]').first()
      await mustVisible(trigger, '分身下拉触发器')
      await trigger.click()
      await sleep(600)
      const list = await mustVisible(page.locator('[data-slot="research-agent-select-list"]'), '分身下拉列表')
      const items = await list.locator('[data-slot="research-agent-preset"]').count()
      if (items < 1) throw new Error('分身下拉列表为空')
      recordDialog('agent-select-popover', '顶栏分身选择下拉', '[data-slot="research-agent-select-list"]')
      await shot(page, '03-agent-dropdown')
      await pressEsc(page)
    },
  },
  {
    id: '04-home-model-panel', title: '模型与推理档位面板',
    async run(page) {
      const trigger = page.locator('[data-slot="composer-model-trigger"]').first()
      await mustVisible(trigger, '模型选择触发器')
      await trigger.click()
      await sleep(700)
      await mustVisible(page.locator('[data-slot="composer-model-panel"]').first(), '模型选择面板')
      recordDialog('composer-model-panel', '模型与推理档位面板', '[data-slot="composer-model-panel"]')
      await shot(page, '04-model-panel')
      await pressEsc(page)
    },
  },
  {
    id: '05-home-composer-menus', title: '输入舱附加菜单 / 访问模式 / 领域知识弹层',
    async run(page) {
      // 添加与指令菜单
      const addBtn = page.locator('button[aria-label="添加与指令"]').first()
      await mustVisible(addBtn, '输入舱 添加与指令 按钮')
      await addBtn.click()
      await sleep(500)
      await mustVisible(page.locator('[role="listbox"][aria-label="触发候选建议"]').first(), '添加与指令候选列表')
      recordDialog('composer-add-menu', '输入舱添加与指令菜单', '[role="listbox"][aria-label="触发候选建议"]')
      await shot(page, '05a-composer-add-menu')
      await pressEsc(page)

      // 访问模式权限菜单
      const permBtn = page.locator('[data-slot="composer-permission-trigger"]').first()
      await mustVisible(permBtn, '输入舱访问模式触发器')
      await permBtn.click()
      await sleep(500)
      await mustVisible(page.locator('[role="listbox"][aria-label="权限预设"]').first(), '权限预设列表')
      recordDialog('composer-permission-menu', '输入舱访问模式权限菜单', '[role="listbox"][aria-label="权限预设"]')
      await shot(page, '05b-composer-permission-menu')
      await pressEsc(page)

      // 领域知识面板
      const knowledgeBtn = page.locator('[data-slot="composer-knowledge-trigger"]').first()
      await mustVisible(knowledgeBtn, '领域知识触发器')
      await knowledgeBtn.click()
      await sleep(500)
      await mustVisible(page.locator('[aria-label="领域知识"]').first(), '领域知识面板')
      recordDialog('composer-knowledge-panel', '领域知识面板', '[aria-label="领域知识"]')
      await shot(page, '05c-composer-knowledge-panel')
      await pressEsc(page)
    },
  },
  {
    id: '06-home-session-history', title: '顶栏会话历史菜单',
    async run(page) {
      const btn = page.locator('[data-slot="research-session-history"]').first()
      await mustVisible(btn, '会话历史按钮')
      await btn.click()
      await sleep(650)
      recordDialog('session-history-menu', '顶栏会话历史菜单', '[data-slot="research-session-history"]')
      await shot(page, '06-session-history')
      await pressEsc(page)
    },
  },
  {
    id: '07-home-announcements', title: '公告与版本更新弹层',
    async run(page) {
      const bell = page.locator('[data-slot="announcement-trigger"]').first()
      await mustVisible(bell, '公告铃铛')
      await bell.click()
      await sleep(700)
      await mustVisible(page.locator('[data-slot="announcement-panel"], [role="dialog"]').first(), '公告面板')
      recordDialog('announcement-panel', '公告与版本更新弹层', '[data-slot="announcement-panel"]')
      await shot(page, '07-announcements')
      await pressEsc(page)
    },
  },
  {
    id: '08-sidebar-collapse-expand', title: '左栏收起至 0 宽与展开恢复',
    async run(page) {
      await ensureSidebarExpanded(page)
      const before = await page.evaluate(() => {
        const host = document.querySelector('[data-werden-host="sidebar"]')
        const nav = document.querySelector('[data-slot="research-sidebar"]')
        return {
          hostW: host ? host.getBoundingClientRect().width : null,
          navW: nav ? nav.getBoundingClientRect().width : null,
        }
      })
      const toggle = page.locator('[data-slot="research-topbar-sidebar-toggle"], [data-slot="research-titlebar-sidebar-toggle"]').first()
      await mustVisible(toggle, '收起左栏按钮')
      await toggle.click()
      await sleep(900)
      const collapsed = await page.evaluate(() => {
        const host = document.querySelector('[data-werden-host="sidebar"]')
        const nav = document.querySelector('[data-slot="research-sidebar"]')
        return {
          hostW: host ? host.getBoundingClientRect().width : null,
          navCount: nav ? 1 : 0,
        }
      })
      if (collapsed.hostW !== null && collapsed.hostW > 1) {
        throw new Error(`左栏收起后宿主列仍有宽度：${collapsed.hostW}px`)
      }
      if (collapsed.navCount !== 0) throw new Error('左栏收起后侧栏节点仍残留')
      await shot(page, '08a-sidebar-collapsed')
      await ensureSidebarExpanded(page)
      await sleep(600)
      const expanded = await page.evaluate(() => {
        const host = document.querySelector('[data-werden-host="sidebar"]')
        const nav = document.querySelector('[data-slot="research-sidebar"]')
        const item = document.querySelector('[data-slot="research-sidebar-item"]')
        return {
          hostW: host ? host.getBoundingClientRect().width : null,
          navW: nav ? nav.getBoundingClientRect().width : null,
          itemW: item ? item.getBoundingClientRect().width : null,
        }
      })
      if (before.hostW !== null && expanded.hostW !== null && Math.abs(expanded.hostW - before.hostW) > 3) {
        throw new Error(`左栏展开恢复宽度不一致：before=${before.hostW}px, after=${expanded.hostW}px`)
      }
      await shot(page, '08b-sidebar-expanded')
    },
  },
  {
    id: '09-user-menu-and-account-dialog', title: '左下角用户菜单弹层与科研账号弹窗',
    async run(page) {
      const menu = await openUserMenu(page)
      for (const slot of ['research-user-menu-account', 'research-user-menu-account-settings', 'research-user-menu-profile', 'research-user-menu-settings', 'research-user-menu-environment', 'research-user-menu-exit']) {
        await mustVisible(menu.locator(`[data-slot="${slot}"]`).first(), `用户菜单项 ${slot}`)
      }
      recordDialog('user-menu', '左下角用户菜单', '[data-slot="research-user-menu"]')
      await shot(page, '09a-user-menu')

      const loginBtn = menu.locator('[data-slot="research-user-menu-login"]').first()
      await mustVisible(loginBtn, '用户菜单 登录/注册科研账号入口')
      await loginBtn.click()
      await sleep(600)
      const dialog = await mustVisible(page.locator('[data-slot="research-account-dialog"]').first(), '科研账号弹窗')
      await mustVisible(dialog.locator('[data-slot="oidc-login-button"], [data-slot="oidc-register-button"]').first(), '科研账号弹窗 OIDC 动作按钮')
      recordDialog('account-dialog', '科研账号弹窗', '[data-slot="research-account-dialog"]')
      await shot(page, '09b-account-dialog')
      const closeBtn = page.locator('[data-slot="research-account-dialog-close"]:visible').first()
      await mustVisible(closeBtn, '关闭账号弹窗按钮')
      await closeBtn.click()
      await sleep(400)
      if (await page.locator('[data-slot="research-account-dialog"]').count() > 0) {
        throw new Error('科研账号弹窗关闭后仍存在')
      }
    },
  },
  {
    id: '10-topic-switcher-and-all-topics', title: '课题切换弹层、全部课题与管理、新建课题弹窗',
    async run(page) {
      await ensureSidebarExpanded(page)
      const trigger = page.locator('[data-slot="sidebar-topic-trigger"]').first()
      await mustVisible(trigger, '当前课题切换触发器')
      await trigger.click()
      await sleep(500)
      const popover = await mustVisible(page.locator('[aria-label="切换课题"]').first(), '切换课题弹层')
      await mustVisible(popover.locator('[data-slot="sidebar-topic-option"]').first(), '课题选项列表')
      await mustVisible(popover.locator('input[type="search"]').first(), '课题搜索框')
      recordDialog('topic-switcher', '切换课题弹层', '[aria-label="切换课题"]')
      await shot(page, '10a-topic-switcher')

      const allBtn = popover.locator('button', { hasText: /全部课题与管理/ }).first()
      await mustVisible(allBtn, '全部课题与管理按钮')
      await allBtn.click()
      await sleep(1500)
      await mustVisible(page.locator('[data-slot="topic-list"]').first(), '全部课题列表页')
      await shot(page, '10b-all-topics')

      const createBtn = page.locator('[data-slot="topic-list"] button').filter({ hasText: /^新建课题$/ }).first()
      await mustVisible(createBtn, '新建课题按钮')
      await createBtn.click()
      await sleep(900)
      const createDialog = await mustVisible(page.locator('[role="dialog"]:visible').last(), '新建课题弹窗')
      recordDialog('new-topic-dialog', '新建课题弹窗', '[role="dialog"]')
      await shot(page, '10c-new-topic-dialog')
      const cancelBtn = createDialog.locator('button', { hasText: /^(取消|关闭)$/ }).first()
      await mustVisible(cancelBtn, '新建课题弹窗取消按钮')
      await cancelBtn.click()
      await sleep(500)

      const reopenBtn = page.locator('[data-slot="topic-list"] button.wi-topic-open').first()
      await mustVisible(reopenBtn, '回到课题按钮')
      await reopenBtn.click()
      await sleep(2200)
      await mustVisible(page.locator('[data-slot="research-sidebar"]').first(), '工作台左栏')
    },
  },
  {
    id: '11-canvas', title: '研究画布（视图切换、图例开关、课题铁律）',
    async run(page) {
      await clickSidebarScreen(page, 'home', '对话')
      await clickViewPill(page, '画布')
      const canvas = page.locator('[data-slot="question-evolution-canvas"], [data-slot="research-canvas-view"]').first()
      await mustVisible(canvas, '画布视图')
      await shot(page, '11a-canvas')
      const legendToggle = page.locator('[data-slot="qc-toggle-legend"]').first()
      await mustVisible(legendToggle, '图例开关')
      const legend = page.locator('[data-slot="qc-relation-legend"]').first()
      if (await legend.isVisible().catch(() => false)) {
        await legendToggle.click()
        await sleep(350)
        await shot(page, '11b-canvas-legend-off')
        await legendToggle.click()
        await sleep(350)
      }
      const rulesBtn = page.locator('[data-slot="qc-toggle-rules"]').first()
      await mustVisible(rulesBtn, '课题铁律按钮')
      await rulesBtn.click()
      await sleep(550)
      await mustVisible(page.locator('[data-slot="qc-rules-wing"]').first(), '课题铁律面板')
      recordDialog('canvas-rules', '课题铁律面板', '[data-slot="qc-rules-wing"]')
      await shot(page, '11c-canvas-rules')
      const closeRules = page.locator('button[aria-label="收起课题铁律"]').first()
      await mustVisible(closeRules, '收起课题铁律按钮')
      await closeRules.click()
      await sleep(300)
    },
  },
  {
    id: '12-canvas-node-detail', title: '点击画布节点打开右侧详情栏、引导页与收起',
    async run(page) {
      const node = page.locator('[data-slot="qc-object-node"], [data-slot="qc-question-node"]').first()
      await mustVisible(node, '画布节点')
      await node.click()
      await sleep(1800)
      const detail = await mustVisible(page.locator('[data-slot="research-detail"]').first(), '右侧详情栏')
      await mustVisible(detail.locator('[data-slot="research-detail-body"]').first(), '详情正文')
      await shot(page, '12a-canvas-node-detail')

      const addTab = detail.locator('[data-slot="research-detail-add"]').first()
      await mustVisible(addTab, '详情栏新页签按钮')
      await addTab.click()
      await sleep(700)
      await mustVisible(page.locator('[data-slot="research-detail-guide"]').first(), '详情引导页')
      recordDialog('detail-guide', '右侧详情栏引导页', '[data-slot="research-detail-guide"]')
      await shot(page, '12b-detail-guide')
      await ensureDetailClosed(page)
      await clickViewPill(page, '对话')
      await sleep(500)
    },
  },
  {
    id: '13-agents-team-interactions', title: '智能体 · 团队配置成员切换、底座、拼装预览、技能目录与成员菜单',
    async run(page) {
      await clickSidebarScreen(page, 'capabilities', '智能体')
      await clickViewPill(page, '团队配置').catch(() => {})
      await mustVisible(page.locator('[data-slot="research-agent-hub"]').first(), '智能体团队配置页')
      await shot(page, '13a-agents-team')

      // 切换第 2 位成员
      const members = page.locator('nav[aria-label="团队成员"] button').filter({ hasText: /文献情报分身|科研构想|实验设计|小准/ })
      if (await members.count() > 1) {
        await members.nth(1).click()
        await sleep(500)
      }

      // 运行底座弹层
      const runtimeBtn = page.locator('button[aria-label="运行底座"]:visible').first()
      if (await runtimeBtn.count()) {
        await runtimeBtn.click()
        await sleep(450)
        await mustVisible(page.locator('[aria-label="切换运行底座"]:visible').first(), '切换运行底座弹层')
        recordDialog('agent-runtime-popover', '运行底座切换弹层', '[aria-label="切换运行底座"]')
        await shot(page, '13b-agent-runtime-popover')
        await pressEsc(page)
      }

      // 完整提示词预览 / 拼装预览
      const previewBtn = page.locator('button', { hasText: /^(完整提示词预览|拼装预览)$/ }).first()
      await mustVisible(previewBtn, '完整提示词预览按钮')
      await previewBtn.click()
      await sleep(550)
      await mustVisible(page.locator('[role="dialog"][aria-label="拼装后的提示词"]').first(), '拼装后的提示词弹层')
      recordDialog('agent-assembled-prompt', '拼装后的提示词弹层', '[aria-label="拼装后的提示词"]')
      await shot(page, '13c-agent-assembled-prompt')
      await pressEsc(page)

      // 添一项技能 / 技能目录
      const addSkillBtn = page.locator('button', { hasText: /添一项技能|技能目录/ }).first()
      await mustVisible(addSkillBtn, '添一项技能按钮')
      await addSkillBtn.click()
      await sleep(500)
      await mustVisible(page.locator('[role="dialog"][aria-label="技能目录"]').first(), '技能目录弹层')
      recordDialog('agent-skill-picker', '智能体技能目录弹层', '[aria-label="技能目录"]')
      await shot(page, '13d-agent-skill-picker')
      await pressEsc(page)

      // 更多操作菜单
      const moreBtn = page.locator('button[aria-label="更多操作"]:visible').first()
      await mustVisible(moreBtn, '智能体更多操作按钮')
      await moreBtn.click()
      await sleep(450)
      await mustVisible(page.locator('[aria-label="成员操作"]:visible').first(), '成员操作菜单')
      recordDialog('agent-more-menu', '智能体成员操作菜单', '[aria-label="成员操作"]')
      await shot(page, '13e-agent-more-menu')
      await pressEsc(page)
    },
  },
  {
    id: '14-agents-team-dialogs', title: '团队配置弹窗全套（导入文件 / 社区智能体 / 已归档 / 修订历史 / 分享智能体包）',
    async run(page) {
      await clickSidebarScreen(page, 'capabilities', '智能体')
      await clickViewPill(page, '团队配置').catch(() => {})
      const entries = [
        { label: /^导入文件$/, id: 'agent-import-dialog', shotName: '14a-agent-import-dialog' },
        { label: /^社区智能体$/, id: 'agent-community-dialog', shotName: '14b-agent-community-dialog' },
        { label: /^已归档$/, id: 'agent-archive-dialog', shotName: '14c-agent-archive-dialog' },
        { label: /^修订历史$/, id: 'agent-history-dialog', shotName: '14d-agent-history-dialog' },
      ]
      for (const entry of entries) {
        const btn = page.locator('button:visible').filter({ hasText: entry.label }).first()
        await mustVisible(btn, `团队配置按钮 ${entry.id}`)
        await btn.click()
        await sleep(650)
        const dialog = page.locator('[role="dialog"]:visible').last()
        await mustVisible(dialog, `弹窗 ${entry.id}`)
        recordDialog(entry.id, entry.id, '[role="dialog"]')
        await shot(page, entry.shotName)
        const cancel = dialog.locator('button', { hasText: /^(取消|关闭|完成)$/ }).first()
        if (await cancel.count()) {
          await cancel.click({ force: true }).catch(() => {})
          await sleep(350)
        } else {
          await pressEsc(page, 2)
        }
        if (await page.locator('[role="dialog"]:visible').count() > 0) await pressEsc(page, 2)
      }

      // 分享智能体包仅在选中可导出的 DSH 原生自定义主智能体时渲染，逐一切换成员定位该入口
      const exportLocator = page.locator('button:visible').filter({ hasText: /^分享智能体包$/ }).first()
      const memberBtns = page.locator('nav[aria-label="团队成员"] button[title]')
      const memberCount = await memberBtns.count()
      for (let i = 0; i < memberCount; i++) {
        await memberBtns.nth(i).click()
        await sleep(450)
        if (await exportLocator.isVisible().catch(() => false)) break
      }
      await mustVisible(exportLocator, '团队配置按钮 agent-export-dialog')
      await exportLocator.click()
      await sleep(650)
      const exportDialog = page.locator('[role="dialog"]:visible').last()
      await mustVisible(exportDialog, '弹窗 agent-export-dialog')
      recordDialog('agent-export-dialog', 'agent-export-dialog', '[role="dialog"]')
      await shot(page, '14e-agent-export-dialog')
      const exportCancel = exportDialog.locator('button', { hasText: /^(取消|关闭|完成)$/ }).first()
      if (await exportCancel.count()) {
        await exportCancel.click({ force: true }).catch(() => {})
        await sleep(350)
      } else {
        await pressEsc(page, 2)
      }
      if (await page.locator('[role="dialog"]:visible').count() > 0) await pressEsc(page, 2)
    },
  },
  {
    id: '15-agents-office', title: '智能体 · 科研办公室与工位浮卡',
    async run(page) {
      await clickSidebarScreen(page, 'capabilities', '智能体')
      await clickViewPill(page, '科研办公室')
      await mustVisible(page.locator('[data-slot="research-office"]').first(), '科研办公室面板')
      await shot(page, '15a-agents-office')
      const station = page.locator('[data-slot="research-office"] button[aria-label*="·"]').first()
      await mustVisible(station, '科研办公室工位按钮')
      await station.click()
      await sleep(600)
      await mustVisible(page.locator('[data-slot="office-popover"]').first(), '工位浮卡')
      recordDialog('office-popover', '科研办公室工位浮卡', '[data-slot="office-popover"]')
      await shot(page, '15b-agents-office-popover')
      const closePop = page.locator('[aria-label="关闭浮卡"]').first()
      if (await closePop.count()) { await closePop.click(); await sleep(300) }
      await clickViewPill(page, '团队配置')
    },
  },
  {
    id: '16-session-library', title: '会话库（已关联 / 源文件夹 / 时间筛选 / 客户端弹层 / 只读预览 / 添加已有会话）',
    async run(page) {
      await clickSidebarScreen(page, 'session-library', '会话库')
      await mustVisible(page.locator('section[aria-label="本课题会话库"]').first(), '会话库容器')
      await shot(page, '16a-session-library-linked')

      const firstRow = page.locator('.wi-history-open').first()
      await mustVisible(firstRow, '会话库列表项')
      await firstRow.click()
      await sleep(800)
      await mustVisible(page.locator('[aria-label="只读预览"]').first(), '会话只读预览')
      await shot(page, '16b-session-library-preview')

      // 时间筛选切换
      const timeGroup = page.locator('[role="group"][aria-label="时间筛选"]').first()
      await mustVisible(timeGroup, '时间筛选组')
      await timeGroup.locator('button').filter({ hasText: /^最近 7 天$/ }).first().click()
      await sleep(600)
      await timeGroup.locator('button').filter({ hasText: /^全部时间$/ }).first().click()
      await sleep(500)

      // 来源筛选弹层
      const sourceBtn = page.locator('button[aria-label="来源筛选"]:visible').first()
      await mustVisible(sourceBtn, '来源筛选按钮')
      await sourceBtn.click()
      await sleep(500)
      await mustVisible(page.locator('[role="listbox"][aria-label="按客户端筛选"]').first(), '按客户端筛选列表')
      recordDialog('session-library-client-popover', '会话库来源筛选弹层', '[aria-label="按客户端筛选"]')
      await shot(page, '16c-session-library-client-popover')
      await pressEsc(page)

      // 源文件夹 / 已关联
      const srcTab = page.locator('button', { hasText: /^源文件夹$/ }).first()
      await mustVisible(srcTab, '源文件夹页签')
      await srcTab.click()
      await sleep(700)
      await shot(page, '16d-session-library-source-folders')
      const linkedTab = page.locator('button', { hasText: /^已关联$/ }).first()
      await mustVisible(linkedTab, '已关联页签')
      await linkedTab.click()
      await sleep(600)

      // 添加已有会话目录（只读打开后取消）
      const addSessionBtn = page.locator('button', { hasText: /^添加已有会话$/ }).first()
      await mustVisible(addSessionBtn, '添加已有会话按钮')
      await addSessionBtn.click()
      await sleep(900)
      await mustVisible(page.locator('[aria-label*="关联到"]').first(), '添加已有会话视图')
      await shot(page, '16e-session-library-add-view')
      const cancelAdd = page.locator('button', { hasText: /^取消$/ }).first()
      if (await cancelAdd.count()) { await cancelAdd.click(); await sleep(500) }

      const backBtn = page.locator('section[aria-label="本课题会话库"] button[aria-label="返回"], section[aria-label="本课题会话库"] button.wi-library-back').first()
      if (await backBtn.count()) { await backBtn.click(); await sleep(900) }
    },
  },
  {
    id: '17-library-papers', title: '素材库 · 论文库（状态筛选 / 搜索清空 / 导入文献弹窗）',
    async run(page) {
      await clickSidebarScreen(page, 'library', '素材库')
      await clickViewPill(page, '论文库')
      visitedLibraryPills.push('论文库')
      await mustVisible(page.locator('table').first(), '论文表格')
      await shot(page, '17a-library-papers')

      const readyTab = page.locator('[aria-label="论文状态"] button').filter({ hasText: /已就绪/ }).first()
      await mustVisible(readyTab, '论文状态 已就绪 筛选')
      await readyTab.click()
      await sleep(500)
      await page.locator('[aria-label="论文状态"] button').filter({ hasText: /全部/ }).first().click()
      await sleep(400)

      const importBtn = page.locator('[data-slot="research-library-import"]').first()
      await mustVisible(importBtn, '导入文献按钮')
      await importBtn.click()
      await sleep(600)
      await mustVisible(page.locator('[data-slot="paper-import-modal"]').first(), '导入文献弹窗')
      recordDialog('paper-import-modal', '导入文献弹窗', '[data-slot="paper-import-modal"]')
      await shot(page, '17b-paper-import-modal')
      await page.locator('button[aria-label="关闭导入弹窗"]').first().click()
      await sleep(400)
    },
  },
  {
    id: '18-library-figures', title: '素材库 · 图表素材（视图模式 / 高级筛选 / 图表灯箱）',
    async run(page) {
      await clickSidebarScreen(page, 'library', '素材库')
      await clickViewPill(page, '图表素材')
      visitedLibraryPills.push('图表素材')
      await shot(page, '18a-library-figures')

      const customMode = page.locator('[data-slot="figure-view-modes"] button').filter({ hasText: /自定义扫图/ }).first()
      await mustVisible(customMode, '自定义扫图模式按钮')
      await customMode.click()
      await sleep(550)
      await mustVisible(page.locator('[data-slot="custom-scan-filters"]').first(), '自定义扫图筛选区')
      const advToggle = page.locator('[data-slot="custom-scan-advanced-toggle"]').first()
      if (await advToggle.count()) { await advToggle.click(); await sleep(450) }
      await shot(page, '18b-library-figures-custom-scan')
      const overviewMode = page.locator('[data-slot="figure-view-modes"] button').filter({ hasText: /扫主图|概览主图/ }).first()
      await mustVisible(overviewMode, '扫主图模式按钮')
      await overviewMode.click()
      await sleep(600)

      const card = page.locator('[data-slot="research-library-card"]').first()
      await mustVisible(card, '图表素材卡片')
      await card.click()
      await sleep(1100)
      const lightbox = await mustVisible(page.locator('[data-slot="figure-lightbox"]').first(), '图表灯箱')
      await mustVisible(lightbox.locator('[data-slot="figure-reader-sidebar"]').first(), '图表阅读侧栏')
      const actionsTrigger = lightbox.locator('[data-slot="figure-actions-trigger"]').first()
      if (await actionsTrigger.count()) {
        await actionsTrigger.click()
        await sleep(400)
        await mustVisible(lightbox.locator('[data-slot="figure-actions-menu"]').first(), '图表操作菜单')
        recordDialog('figure-lightbox-actions-menu', '图表灯箱操作菜单', '[data-slot="figure-actions-menu"]')
      }
      recordDialog('figure-lightbox', '图表素材灯箱', '[data-slot="figure-lightbox"]')
      await shot(page, '18c-figure-lightbox')
      const closeLightbox = lightbox.locator('[data-slot="figure-lightbox-close"]').first()
      await mustVisible(closeLightbox, '关闭图表灯箱按钮')
      await closeLightbox.click()
      await sleep(500)
    },
  },
  {
    id: '19-library-figures-compare', title: '素材库 · 图表素材对比看图',
    async run(page) {
      await clickSidebarScreen(page, 'library', '素材库')
      await clickViewPill(page, '图表素材')
      visitedLibraryPills.push('图表素材')
      const compareModeBtn = page.locator('[data-slot="figure-view-modes"] button').filter({ hasText: /对比看图/ }).first()
      await mustVisible(compareModeBtn, '对比看图按钮')
      await compareModeBtn.click()
      await sleep(900)
      const compareChecks = page.locator('[data-compare-check]')
      if (await compareChecks.count() >= 2) {
        await compareChecks.nth(0).click()
        await sleep(350)
        await compareChecks.nth(1).click()
        await sleep(700)
      }
      recordDialog('figure-compare-view', '图表对比看图视图', '[data-slot="figure-compare-view"]')
      await shot(page, '19-library-figures-compare')
      const clearBtn = page.locator('[data-slot="figure-compare-clear"]').first()
      if (await clearBtn.count()) { await clearBtn.click(); await sleep(350) }
      const overviewBtn = page.locator('[data-slot="figure-view-modes"] button').filter({ hasText: /扫主图|概览主图/ }).first()
      if (await overviewBtn.count()) { await overviewBtn.click(); await sleep(500) }
    },
  },
  {
    id: '20-library-sentences', title: '素材库 · 文字原句与原文定位详情',
    async run(page) {
      await clickSidebarScreen(page, 'library', '素材库')
      await clickViewPill(page, '文字原句')
      visitedLibraryPills.push('文字原句')
      await mustVisible(page.locator('[data-slot="sentence-library"]').first(), '文字原句库')
      await shot(page, '20a-library-sentences')
      const locateBtn = page.locator('[data-slot="sentence-library"] button').filter({ hasText: /^定位原文$/ }).first()
      await mustVisible(locateBtn, '定位原文按钮')
      await locateBtn.click()
      await sleep(1200)
      await mustVisible(page.locator('[data-slot="research-detail"]').first(), '原文定位右侧详情栏')
      await shot(page, '20b-sentence-detail')
      await ensureDetailClosed(page)
    },
  },
  {
    id: '21-library-metrics', title: '素材库 · 实验指标（方法配方 / 快速录入 / 加入我的结果 / 指标单元格抽屉）',
    async run(page) {
      await clickSidebarScreen(page, 'library', '素材库')
      await clickViewPill(page, '实验指标')
      visitedLibraryPills.push('实验指标')
      await mustVisible(page.locator('[data-slot="experiment-library-panel"]').first(), '实验指标面板')
      await shot(page, '21a-library-metrics')

      const recipeTab = page.locator('[data-slot="experiment-subview-tabs"] button').filter({ hasText: /方法配方/ }).first()
      await mustVisible(recipeTab, '方法配方页签')
      await recipeTab.click()
      await sleep(600)
      await mustVisible(page.locator('[data-slot="experiment-recipes-view"]').first(), '方法配方视图')
      await shot(page, '21b-library-metrics-recipes')
      const compareTab = page.locator('[data-slot="experiment-subview-tabs"] button').filter({ hasText: /跨论文对比/ }).first()
      await mustVisible(compareTab, '跨论文对比页签')
      await compareTab.click()
      await sleep(600)

      const quickToggle = page.locator('[data-slot="experiment-quick-add-toggle"]').first()
      await mustVisible(quickToggle, '快速录入按钮')
      await quickToggle.click()
      await sleep(500)
      await mustVisible(page.locator('[data-slot="experiment-quick-add-drawer"]').first(), '快速录入抽屉')
      recordDialog('experiment-quick-add-drawer', '实验指标快速录入抽屉', '[data-slot="experiment-quick-add-drawer"]')
      await shot(page, '21c-library-metrics-quick-add')
      await page.locator('[data-slot="experiment-quick-add-drawer"] button').filter({ hasText: /^取消$/ }).first().click()
      await sleep(350)

      const oursToggle = page.locator('[data-slot="experiment-ours-toggle"]').first()
      await mustVisible(oursToggle, '加入我的结果按钮')
      await oursToggle.click()
      await sleep(450)
      await mustVisible(page.locator('[data-slot="experiment-ours-bar"]').first(), '加入我的结果条')
      await shot(page, '21d-library-metrics-ours-bar')
      await oursToggle.click()
      await sleep(300)

      const firstCell = page.locator('[data-slot="experiment-metric-cell"]').first()
      await mustVisible(firstCell, '实验指标单元格')
      await firstCell.click()
      await sleep(550)
      await mustVisible(page.locator('[data-slot="experiment-cell-drawer"]').first(), '指标单元格详情抽屉')
      recordDialog('experiment-cell-drawer', '指标单元格详情抽屉', '[data-slot="experiment-cell-drawer"]')
      await shot(page, '21e-library-metrics-cell-drawer')
      await page.locator('button[aria-label="关闭指标详情"]').first().click()
      await sleep(350)
    },
  },
  {
    id: '22-library-writing', title: '素材库 · 论文写作与句级溯源侧栏面板',
    async run(page) {
      await clickSidebarScreen(page, 'library', '素材库')
      const openWriting = page.locator('[data-slot="library-open-writing"]').first()
      await mustVisible(openWriting, '论文写作入口')
      await openWriting.click()
      await sleep(1300)
      await mustVisible(page.locator('[data-slot="writing-provenance-panel"]').first(), '论文写作与句级溯源面板')
      await shot(page, '22-library-writing')
      await ensureDetailClosed(page)
    },
  },
  {
    id: '23-skills-catalog', title: '科研能力库 · 能力目录（分类筛选、搜索与技能详情弹窗）',
    async run(page) {
      await clickSidebarScreen(page, 'skills', '科研能力库')
      await clickViewPill(page, '能力目录')
      await mustVisible(page.locator('[data-slot="research-skill-hub"]').first(), '能力目录面板')
      await shot(page, '23a-skills-catalog')

      const categoryBtn = page.locator('[aria-label="能力分类"] button').filter({ hasText: /证据审计/ }).first()
      await mustVisible(categoryBtn, '能力分类 证据审计')
      await categoryBtn.click()
      await sleep(450)
      const allBtn = page.locator('[aria-label="能力分类"] button').filter({ hasText: /^全部/ }).first()
      if (await allBtn.count()) { await allBtn.click(); await sleep(350) }

      const card = page.locator('[data-slot="research-skill-card"]').first()
      await mustVisible(card, '能力目录卡片')
      await card.click()
      await sleep(700)
      const detail = page.locator('[data-slot="skill-detail-dialog"]:visible').first()
      if (await detail.count()) {
        recordDialog('skill-detail-dialog', '科研能力详情弹窗', '[data-slot="skill-detail-dialog"]')
        await shot(page, '23b-skill-detail-dialog')
        const closeIcon = detail.locator('button[aria-label="关闭技能详情"]:visible').first()
        const closeText = detail.locator('button:visible').filter({ hasText: /^(关闭|取消)$/ }).first()
        if (await closeIcon.count()) await closeIcon.click({ force: true }).catch(() => {})
        else if (await closeText.count()) await closeText.click({ force: true }).catch(() => {})
        else await pressEsc(page, 2)
        await sleep(400)
      } else {
        await pressEsc(page, 1)
      }
    },
  },
  {
    id: '24-skills-market-community', title: '能力市场 · 社区与插件（分区/类型切换 + 上传展开）',
    async run(page) {
      await clickSidebarScreen(page, 'skills', '科研能力库')
      await clickViewPill(page, '能力市场')
      await mustVisible(page.locator('[data-slot="unified-skill-market"]:visible').first(), '能力市场容器')
      await sleep(600)
      const communityTab = page.locator('[aria-label="能力市场分区"] button:visible').filter({ hasText: /社区与插件/ }).first()
      await mustVisible(communityTab, '社区与插件页签')
      if ((await communityTab.getAttribute('aria-selected')) !== 'true') {
        await communityTab.click()
        await sleep(700)
      }
      await mustVisible(page.locator('[data-slot="capability-market"]:visible').first(), '社区与插件面板', 12000)

      const kindTabs = ['Skill', '智能体', '插件', '全部']
      for (const kindLabel of kindTabs) {
        const kindRe = new RegExp(`^${kindLabel}$`)
        let clicked = false
        let lastErr = ''
        for (let attempt = 0; attempt < 3 && !clicked; attempt++) {
          const list = page.locator('[aria-label="科研能力类型"]:visible').first()
          const listVisible = await list.waitFor({ state: 'visible', timeout: 4000 }).then(() => true).catch(() => false)
          if (!listVisible) {
            lastErr = '能力类型切换栏不可见'
            await sleep(700)
            continue
          }
          const btn = list.locator('button:visible').filter({ hasText: kindRe }).first()
          const btnVisible = await btn.waitFor({ state: 'visible', timeout: 4000 }).then(() => true).catch(() => false)
          if (!btnVisible) {
            lastErr = `能力类型 ${kindLabel} 不可见`
            await sleep(700)
            continue
          }
          await btn.scrollIntoViewIfNeeded().catch(() => {})
          await btn.click()
          await sleep(450)
          clicked = true
        }
        if (!clicked) {
          const diag = await page.evaluate(() => [...document.querySelectorAll('[aria-label="科研能力类型"]')].map(el => {
            const r = el.getBoundingClientRect()
            const s = getComputedStyle(el)
            return {
              rect: `${Math.round(r.width)}x${Math.round(r.height)}`,
              style: `${s.display}/${s.visibility}`,
              buttons: [...el.querySelectorAll('button')].map(b => {
                const br = b.getBoundingClientRect()
                const bs = getComputedStyle(b)
                return `${(b.textContent || '').trim()}:${Math.round(br.width)}x${Math.round(br.height)}:${bs.display}/${bs.visibility}`
              }),
            }
          })).catch(() => [])
          throw new Error(`${lastErr || `能力类型 ${kindLabel}`}（${JSON.stringify(diag)}）`)
        }
        const selected = page.locator('[aria-label="科研能力类型"]:visible button').filter({ hasText: kindRe }).first()
        const isSelected = (await selected.getAttribute('aria-selected').catch(() => null)) === 'true'
        if (!isSelected) throw new Error(`能力类型 ${kindLabel} 未进入选中态`)
      }
      await shot(page, '24a-market-community')

      const uploadBtn = page.locator('button:visible', { hasText: /上传 \/ 投稿/ }).first()
      await mustVisible(uploadBtn, '上传/投稿按钮')
      await uploadBtn.click()
      await sleep(550)
      await mustVisible(page.locator('[aria-label="上传与投稿"]:visible').first(), '上传与投稿面板')
      recordDialog('market-upload-panel', '能力市场上传与投稿面板', '[aria-label="上传与投稿"]')
      await shot(page, '24b-market-upload-panel')
      await uploadBtn.click()
      await sleep(350)
    },
  },
  {
    id: '25-skills-market-packs', title: '能力市场 · 科研包与数据集（含详情 3 页签）',
    async run(page) {
      await clickSidebarScreen(page, 'skills', '科研能力库')
      await clickViewPill(page, '能力市场')
      await sleep(700)
      const packsTab = page.locator('[aria-label="能力市场分区"] button').filter({ hasText: /科研包与数据集/ }).first()
      await mustVisible(packsTab, '科研包与数据集页签')
      await packsTab.click()
      await sleep(1800)
      await shot(page, '25a-market-packs')

      const detailBtn = page.locator('button', { hasText: /查看数据集详情|查看概述/ }).first()
      await mustVisible(detailBtn, '查看数据集详情按钮')
      await detailBtn.click()
      await sleep(1200)
      await mustVisible(page.locator('[data-slot="market-dataset-detail"]').first(), '数据集详情页')
      await mustVisible(page.locator('[data-slot="dataset-detail-tab-overview"]').first(), '概述页签')
      await shot(page, '25b-market-dataset-overview')

      const filesTab = page.locator('[data-slot="dataset-detail-tab-files"]').first()
      await mustVisible(filesTab, '文件页签')
      await filesTab.click()
      await sleep(700)
      await shot(page, '25c-market-dataset-files')

      const cliTab = page.locator('[data-slot="dataset-detail-tab-cli"]').first()
      await mustVisible(cliTab, 'CLI 页签')
      await cliTab.click()
      await sleep(700)
      await mustVisible(page.locator('[data-slot="dataset-cli-view"]').first(), 'CLI 用法区')
      await shot(page, '25d-market-dataset-cli')

      const backBtn = page.locator('[data-slot="market-dataset-detail"] button').filter({ hasText: /返回|返回市场|返回列表/ }).first()
      await mustVisible(backBtn, '数据集详情返回按钮')
      await backBtn.click()
      await sleep(600)
    },
  },
  {
    id: '26-workshop', title: '创造工坊（检查并安装复核弹窗 / 去对话里制作预填草稿）',
    async run(page) {
      await clickSidebarScreen(page, 'workshop', '工坊')
      await mustVisible(page.locator('[data-slot="werden-workshop-header"]').first(), '工坊头部')
      await shot(page, '26a-workshop')

      const packCheck = page.locator('[data-slot="workshop-pack-card"] button').filter({ hasText: /检查并安装/ }).first()
      if (await packCheck.count()) {
        const reviewDialog = page.locator('[data-slot="market-install-review-dialog"]:visible').first()
        let reviewOpen = false
        for (let attempt = 0; attempt < 2 && !reviewOpen; attempt++) {
          const checkBtn = page.locator('[data-slot="workshop-pack-card"] button').filter({ hasText: /检查并安装/ }).first()
          if (await checkBtn.count()) await checkBtn.click({ force: attempt > 0 }).catch(() => {})
          reviewOpen = await reviewDialog.waitFor({ state: 'visible', timeout: 14000 }).then(() => true).catch(() => false)
        }
        if (!reviewOpen) throw new Error('工坊安装复核弹窗')
        recordDialog('workshop-install-review-dialog', '工坊安装复核弹窗', '[data-slot="market-install-review-dialog"]')
        await shot(page, '26b-workshop-install-review')
        const cancel = page.locator('[data-slot="market-install-review-dialog"] button').filter({ hasText: /^(取消|关闭)$/ }).first()
        await mustVisible(cancel, '工坊安装复核弹窗取消按钮')
        await cancel.click()
        await sleep(450)
      } else {
        throw new Error('工坊内未找到可复核检查的本地草稿包按钮（检查并安装）')
      }

      const goDraft = page.locator('[data-slot="werden-workshop-header"] button, [data-slot="research-workshop-view"] button').filter({ hasText: /去对话里制作/ }).first()
      await mustVisible(goDraft, '去对话里制作按钮')
      await goDraft.click()
      await sleep(1200)
      await mustVisible(page.locator('[data-slot="research-home"]').first(), '工坊跳转后的对话首页')
      const draft = await page.evaluate(() => {
        const ta = document.querySelector('[data-slot="research-home"] textarea')
        return ta instanceof HTMLTextAreaElement ? ta.value.trim() : ''
      })
      if (!draft) throw new Error('点击「去对话里制作」后未预填制作需求草稿')
      await shot(page, '26c-workshop-draft-prefilled')
      await page.locator('[data-slot="research-home"] textarea').first().fill('')
      await sleep(250)
    },
  },
  {
    id: '27-forum-list', title: '社区论坛 · 讨论列表（排序 / 标签筛选 / 搜索）',
    async run(page) {
      await clickSidebarScreen(page, 'forum', '论坛')
      await sleep(3600)
      await mustVisible(page.locator('[data-slot="forum-shell"]').first(), '论坛壳')
      if (await page.locator('[data-slot="forum-unavailable"]').count() > 0) {
        throw new Error('论坛处于不可用兜底状态')
      }
      await shot(page, '27a-forum-list')

      // 排序切换
      for (const sortLabel of ['最多回复', '最新回复']) {
        const sortBtn = page.locator('[data-slot="forum-sort"] button').filter({ hasText: sortLabel }).first()
        await mustVisible(sortBtn, `论坛排序 ${sortLabel}`)
        await sortBtn.click()
        await sleep(900)
      }

      // 标签筛选与回到全部
      const tagBtn = page.locator('[data-slot="forum-tag-nav-item"]').nth(1)
      await mustVisible(tagBtn, '论坛标签筛选项')
      await tagBtn.click()
      await sleep(1400)
      await mustVisible(page.locator('[data-slot="forum-tag-hero"]').first(), '论坛标签筛选头')
      await shot(page, '27b-forum-tag-filter')
      const allTag = page.locator('[data-slot="forum-tag-nav-item"][data-tag-id="all"]').first()
      await mustVisible(allTag, '论坛全部标签')
      await allTag.click()
      await sleep(1200)

      // 搜索：桌面端直接使用顶栏可见搜索框；仅在折叠态时点击移动端「展开搜索」按钮
      let searchInput = page.locator('[data-slot="forum-header-search"] input:visible').first()
      if (!(await searchInput.count())) {
        const searchToggle = page.locator('button[aria-label="展开搜索"]:visible').first()
        if (await searchToggle.count()) {
          await searchToggle.click()
          await sleep(350)
        }
        searchInput = page.locator('.forum-mobile-search.is-open input:visible').first()
      }
      await mustVisible(searchInput, '论坛搜索输入框')
      await searchInput.fill('Werden')
      await searchInput.press('Enter')
      await sleep(1500)
      await mustVisible(page.locator('[data-slot="forum-tag-hero"]').first(), '论坛搜索结果头')
      await shot(page, '27c-forum-search')
      const brand = page.locator('[data-slot="forum-header-brand"]').first()
      await mustVisible(brand, '论坛品牌首页按钮')
      await brand.click()
      await sleep(1200)
    },
  },
  {
    id: '28-forum-guest-guide', title: '社区论坛 · 游客登录引导弹窗',
    async run(page) {
      await clickSidebarScreen(page, 'forum', '论坛')
      await sleep(3200)
      const newBtn = page.locator('[data-slot="forum-new-discussion"]').first()
      await mustVisible(newBtn, '发起讨论按钮')
      await newBtn.click()
      await sleep(500)
      const guide = await mustVisible(page.locator('[data-slot="forum-login-guide"]').first(), '论坛登录引导弹窗')
      await mustVisible(guide.locator('[data-slot="forum-login-guide-confirm"]').first(), '登录科研账号按钮')
      await mustVisible(guide.locator('[data-slot="forum-login-guide-register"]').first(), '注册科研账号按钮')
      recordDialog('forum-login-guide', '论坛游客登录引导弹窗', '[data-slot="forum-login-guide"]')
      await shot(page, '28-forum-guest-guide')
      const closeGuide = guide.locator('button').filter({ hasText: /^关闭$/ }).first()
      await mustVisible(closeGuide, '关闭引导按钮')
      await closeGuide.click()
      await sleep(400)
    },
  },
  {
    id: '29-forum-detail', title: '社区论坛 · 帖子详情与返回列表',
    async run(page) {
      await clickSidebarScreen(page, 'forum', '论坛')
      await sleep(3200)
      const card = page.locator('[data-slot="forum-discussion-card"]').first()
      await mustVisible(card, '论坛讨论卡片')
      await card.click()
      await sleep(2600)
      await mustVisible(page.locator('[data-slot="forum-discussion-hero"]').first(), '讨论详情头')
      await mustVisible(page.locator('[data-slot="forum-post"]').first(), '讨论帖子内容')
      await shot(page, '29-forum-detail')
      const backBtn = page.locator('button', { hasText: /^返回列表$/ }).first()
      await mustVisible(backBtn, '论坛返回列表按钮')
      await backBtn.click()
      await sleep(1200)
    },
  },
  {
    id: '30-forum-tags', title: '社区论坛 · 标签列表与标签筛选',
    async run(page) {
      await clickSidebarScreen(page, 'forum', '论坛')
      await sleep(3200)
      const tagsLink = page.locator('[data-slot="forum-tags-link"]:visible').first()
      await mustVisible(tagsLink, '标签列表入口')
      let tagsVisible = false
      for (let attempt = 0; attempt < 2 && !tagsVisible; attempt++) {
        const linkNow = page.locator('[data-slot="forum-tags-link"]:visible').first()
        if (await linkNow.count()) await linkNow.click({ force: attempt > 0 }).catch(() => {})
        tagsVisible = await page.locator('[data-slot="forum-tags-page"]:visible').first().waitFor({ state: 'visible', timeout: 12000 }).then(() => true).catch(() => false)
        if (!tagsVisible) await sleep(800)
      }
      if (!tagsVisible) throw new Error('标签列表页')
      await shot(page, '30a-forum-tags')
      const tile = page.locator('[data-slot="forum-tag-tile"] button:visible').first()
      await mustVisible(tile, '标签卡片按钮')
      await tile.click()
      await sleep(1600)
      await mustVisible(page.locator('[data-slot="forum-tag-hero"]:visible').first(), '标签筛选结果页')
      await shot(page, '30b-forum-tag-filtered')
    },
  },
  {
    id: '31-settings-all-tabs', title: '设置弹窗全部页签（动态枚举 100% 覆盖）',
    async run(page) {
      await openSettings(page)
      const tabIds = await page.evaluate(() => {
        const out = []
        for (const el of document.querySelectorAll('[data-slot="research-settings-tab"][data-tab]')) {
          if (el.getBoundingClientRect().width > 0 && !out.includes(el.getAttribute('data-tab'))) out.push(el.getAttribute('data-tab'))
        }
        return out
      })
      if (tabIds.length === 0) throw new Error('设置弹窗未发现任何可见页签')
      discoveredSettingsTabIds = tabIds
      for (let i = 0; i < tabIds.length; i++) {
        const id = tabIds[i]
        const tab = page.locator(`[data-slot="research-settings-tab"][data-tab="${id}"]:visible`).first()
        const label = ((await tab.innerText().catch(() => '')) || id).trim().split(/\s+/)[0]
        await tab.click()
        await sleep(800)
        visitedSettingsTabs.push({ id, label })
        const slug = String(i + 1).padStart(2, '0') + '-' + String(id).replace(/[^a-zA-Z0-9-]/g, '')
        await shot(page, `31-settings-${slug}`, `设置 · ${label}`)
      }
      await closeSettings(page)
    },
  },
  {
    id: '32-settings-appearance-interactions', title: '设置 · 外观与阅读（9 套皮肤色板、浅色/深色切换与恢复默认）',
    async run(page) {
      await openSettings(page, 'appearance')
      const skins = await page.locator('[data-slot="research-skin-tile"]').count()
      if (skins < 9) throw new Error(`外观设置皮肤卡片数量不足 9：实际 ${skins}`)
      if (await page.locator('[role="radiogroup"][aria-label="框架模式"]').count()) throw new Error('外观设置仍出现已下线的「框架模式」控件')
      const group = page.locator('[role="radiogroup"][aria-label="明暗外观"]').first()
      await mustVisible(group, '明暗外观分段控件')
      // 切到深色（preferences 写请求被本地拦截回显，不污染服务端），确认整个工作台真的变暗
      const darkBtn = group.locator('button[role="radio"]').filter({ hasText: /^深色$/ }).first()
      await mustVisible(darkBtn, '深色选项')
      await darkBtn.click()
      await sleep(600)
      const isDark = await page.locator('[data-slot="research-workbench"]').first().evaluate(el => el.classList.contains('dark'))
      if (!isDark) throw new Error('选择「深色」后工作台根节点没有 dark class')
      await shot(page, '32a-settings-appearance-dark')
      // 切到浅色再恢复默认
      const lightBtn = group.locator('button[role="radio"]').filter({ hasText: /^浅色$/ }).first()
      if (await lightBtn.count()) { await lightBtn.click(); await sleep(500); await shot(page, '32b-settings-appearance-light') }
      const reset = page.locator('[data-slot="research-settings-reset-appearance"]').first()
      await mustVisible(reset, '恢复默认外观按钮')
      await reset.click()
      await sleep(500)
      await shot(page, '32c-settings-appearance-reset')
      await closeSettings(page)
    },
  },
  {
    id: '33-settings-profile-editor', title: '设置 · 研究者档案（编辑画像展开与取消）',
    async run(page) {
      await openSettings(page, 'profile')
      const editBtn = page.locator('[data-slot="research-profile-edit"]').first()
      await mustVisible(editBtn, '编辑研究者画像按钮')
      await editBtn.click()
      await sleep(500)
      await mustVisible(page.locator('[data-slot="research-profile-editor"]').first(), '研究者画像编辑区')
      await shot(page, '33-profile-editor')
      const cancel = page.locator('[data-slot="research-profile-editor"] button').filter({ hasText: /^取消$/ }).first()
      await mustVisible(cancel, '取消编辑画像按钮')
      await cancel.click()
      await sleep(350)
      await closeSettings(page)
    },
  },
  {
    id: '34-first-run-showcase', title: '首启引导 · 认识工作台（7 页展示与素材灯箱）',
    async run(page) {
      await openFirstRun(page)
      await clickFirstRunStage(page, '认识工作台')
      recordDialog('first-run-overlay', '首启引导弹层', '[data-slot="research-first-run-modal"]')
      let st = await readFirstRunState(page)
      let guard = 0
      while (st.index > 1 && guard++ < 10) {
        if (!(await clickFirstRunArrow(page, 'prev'))) break
        st = await readFirstRunState(page)
      }
      const total = st.total || 7
      const slides = []
      for (let n = 1; n <= total; n++) {
        st = await readFirstRunState(page)
        if (!st.activeStage.includes('认识工作台')) throw new Error(`首启展示意外离开认识工作台阶段：${st.activeStage}`)
        slides.push({ index: st.index, heading: st.heading, thumbs: st.thumbs })
        await shot(page, `34-first-run-showcase-${String(st.index).padStart(2, '0')}`, `首启 · 认识工作台 ${st.index}/${st.total} · ${st.heading}`)
        if (n === 1) {
          const zoomBtn = page.locator('[data-slot="research-first-run-panel"] button[aria-label^="放大预览"]').first()
          if (await zoomBtn.count()) {
            await zoomBtn.click()
            const closeLb = page.locator('button[aria-label="关闭放大预览"]:visible').first()
            await mustVisible(closeLb, '首启素材灯箱关闭按钮')
            await sleep(350)
            recordDialog('first-run-lightbox', '首启展示素材灯箱', 'button[aria-label="关闭放大预览"]')
            await shot(page, '34-first-run-showcase-lightbox', '首启 · 认识工作台 · 素材放大预览')
            await closeLb.click()
            await sleep(320)
          }
        }
        if (st.index >= st.total) break
        await clickFirstRunArrow(page, 'next')
      }
      if (slides.length < 7) throw new Error(`首启展示页覆盖不足 7 页：实际 ${slides.length}`)
      firstRunVisited.push({ stage: 'showcase', count: slides.length, items: slides })
    },
  },
  {
    id: '35-first-run-setup', title: '首启引导 · 账号与环境配置（全部 10 个配置项）',
    async run(page) {
      await openFirstRun(page)
      await clickFirstRunStage(page, '账号与环境配置')
      let st = await readFirstRunState(page)
      let guard = 0
      while (st.index > 1 && guard++ < 12) {
        if (!(await clickFirstRunArrow(page, 'prev'))) break
        st = await readFirstRunState(page)
      }
      const total = st.total || 10
      const items = []
      for (let n = 1; n <= total; n++) {
        st = await readFirstRunState(page)
        if (!st.activeStage.includes('账号与环境配置')) throw new Error(`首启配置意外离开账号与环境配置阶段：${st.activeStage}`)
        const titleText = st.heading || st.panelText.split('\n').map(x => x.trim()).find(Boolean) || `配置项 ${st.index}`
        items.push({ index: st.index, title: titleText })
        await shot(page, `35-first-run-setup-${String(st.index).padStart(2, '0')}`, `首启 · 账号与环境配置 ${st.index}/${st.total} · ${titleText.slice(0, 26)}`)
        if (st.index >= st.total) break
        await clickFirstRunArrow(page, 'next')
        const after = await readFirstRunState(page)
        if (!after.activeStage.includes('账号与环境配置')) throw new Error(`首启配置项下一步意外跳转至：${after.activeStage}`)
      }
      if (items.length < 10) throw new Error(`首启配置项覆盖不足 10 项：实际 ${items.length}`)
      firstRunVisited.push({ stage: 'setup', count: items.length, items })
    },
  },
  {
    id: '36-first-run-profile', title: '首启引导 · 研究者画像（8 张画像卡与复核页）',
    async run(page) {
      await openFirstRun(page)
      await clickFirstRunStage(page, '研究者画像')
      let st = await readFirstRunState(page)
      let guard = 0
      while (st.index > 1 && guard++ < 12) {
        if (!(await clickFirstRunArrow(page, 'prev'))) break
        st = await readFirstRunState(page)
      }
      const total = st.total || 9
      const items = []
      for (let n = 1; n <= total; n++) {
        st = await readFirstRunState(page)
        if (!st.activeStage.includes('研究者画像')) throw new Error(`首启画像意外离开研究者画像阶段：${st.activeStage}`)
        const titleText = [st.heading, st.subheading].filter(Boolean).join(' · ') || `画像步骤 ${st.index}`
        items.push({ index: st.index, title: titleText })
        await shot(page, `36-first-run-profile-${String(st.index).padStart(2, '0')}`, `首启 · 研究者画像 ${st.index}/${st.total} · ${titleText}`)
        if (st.index >= st.total) break
        await clickFirstRunArrow(page, 'next')
        const after = await readFirstRunState(page)
        if (!after.activeStage.includes('研究者画像')) throw new Error(`首启画像下一步意外跳转至：${after.activeStage}`)
      }
      if (items.length < 9) throw new Error(`首启画像步骤覆盖不足 9 步：实际 ${items.length}`)
      firstRunVisited.push({ stage: 'profile', count: items.length, items })
    },
  },
  {
    id: '37-first-run-topic', title: '首启引导 · 新建第一个课题（课题信息 / 关联资料 / 核对创建，不提交）',
    async run(page) {
      await openFirstRun(page)
      await clickFirstRunStage(page, '新建第一个课题')
      let st = await readFirstRunState(page)
      let guard = 0
      while (st.index > 1 && guard++ < 8) {
        if (!(await clickFirstRunArrow(page, 'prev'))) break
        st = await readFirstRunState(page)
      }
      const total = st.total || 3
      const items = []
      for (let n = 1; n <= total; n++) {
        st = await readFirstRunState(page)
        if (!st.activeStage.includes('新建第一个课题')) throw new Error(`首启建题意外离开新建第一个课题阶段：${st.activeStage}`)
        items.push({ index: st.index, title: st.heading })
        await shot(page, `37-first-run-topic-${String(st.index).padStart(2, '0')}`, `首启 · 新建第一个课题 ${st.index}/${st.total} · ${st.heading}`)
        if (st.index >= st.total) {
          const finalBtn = page.locator('[data-slot="research-first-run-panel"] button').filter({ hasText: /^创建课题$/ }).first()
          await mustVisible(finalBtn, '首启最终创建课题按钮（仅核验不点击）')
          break
        }
        await clickFirstRunArrow(page, 'next')
      }
      if (items.length < 3) throw new Error(`首启建题步骤覆盖不足 3 步：实际 ${items.length}`)
      firstRunVisited.push({ stage: 'topic', count: items.length, items })
      await closeFirstRun(page)
      if (await page.locator('[data-slot="research-first-run-stage"]').count() > 0) throw new Error('首启引导关闭后仍残留')
    },
  },
  {
    id: '38-exit-reenter-host', title: '返回 DSH 对话并重入科研工作台（可逆卸载与恢复）',
    async run(page) {
      await openUserMenu(page)
      const exitItem = page.locator('[data-slot="research-user-menu-exit"]').first()
      await mustVisible(exitItem, '返回 DSH 对话菜单项')
      await exitItem.click()
      await sleep(2200)
      const remnants = await page.locator('[data-werden-ui], [data-werden-style], [data-werden-host]').count()
      if (remnants !== 0) throw new Error(`退出工作台后仍残留 ${remnants} 个工作台节点/样式`)
      const entry = await mustVisible(page.locator('[data-werden-entry]').first(), '退出后的宿主科研工作台入口')
      await shot(page, '38a-exited-to-dsh')
      await entry.click()
      await waitWorkbenchOrTopicList(page, 15000)
      for (let k = 0; k < 3; k++) {
        const hostContinue = page.locator('[role="dialog"] button:visible').filter({ hasText: /^(继续|知道了|下一步|开始使用|完成|进入)/ }).last()
        if (await hostContinue.count()) {
          await hostContinue.click({ force: true, timeout: 1500 }).catch(() => {})
          await sleep(320)
        }
      }
      await closeFirstRun(page)
      for (let attempt = 0; attempt < 5; attempt++) {
        if (await page.locator('[data-slot="research-sidebar"]').count() > 0) break
        const overlayPanel = page.locator('.wi-panel').first()
        if (await overlayPanel.count()) {
          const dismiss = overlayPanel.locator('button').filter({ hasText: /^(取消|关闭|返回全部课题)$/ }).first()
          if (await dismiss.count()) await dismiss.click({ force: true }).catch(() => {})
          else await pressEsc(page, 1)
          await sleep(500)
          continue
        }
        const topicEntry = page.locator('[data-slot="topic-list"] .wi-topic-open').first()
        try {
          await topicEntry.waitFor({ state: 'visible', timeout: 3500 })
          await topicEntry.click({ timeout: 6000 })
          await sleep(2200)
        } catch {
          await closeVisibleRoleDialog(page)
          await sleep(900)
        }
      }
      await ensureSidebarExpanded(page)
      await mustVisible(page.locator('[data-slot="research-sidebar"]').first(), '重入后的科研工作台左栏')
      await shot(page, '38b-reentered-workbench')
    },
  },
]

const browser = await chromium.launch({ executablePath, headless: true })
const startedAt = new Date().toISOString()
let discoveredSidebarScreens = []
let prefsTrapped = 0
let auxWritesTrapped = 0
let firstRunWritesTrapped = 0
let contactSheets = null
let contactSheetError = null

try {
  const context = await browser.newContext({ viewport: { width: viewportWidth, height: viewportHeight } })
  // 防止任何界面偏好写入污染服务端配置
  await context.route('**/werden/api/preferences*', async route => {
    const req = route.request()
    if (req.method() === 'GET') return route.continue()
    prefsTrapped += 1
    let echo = {}
    try { echo = JSON.parse(req.postData() || '{}') } catch {}
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(echo) })
  })
  // 首启进度与引擎配置写入同样本地拦截，保证遍历只读不污染开发数据根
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
    if (res.url().includes('/werden/api/') && res.status() >= 500) api5xx.push(`${res.status()} ${res.url()}`)
  })

  await page.goto(loginUrl, { waitUntil: 'domcontentloaded' })
  await page.locator('[data-werden-entry], [data-werden-ui], [role="dialog"]').first()
    .waitFor({ state: 'visible', timeout: 20000 }).catch(() => {})
  await sleep(1500)
  // 关闭 DSH 预览版说明等首屏宿主模态
  for (let k = 0; k < 4; k++) {
    await page.locator('[role="dialog"] button:visible').filter({ hasText: /^(继续|知道了|下一步|开始使用|完成|进入)/ }).last()
      .click({ timeout: 2000 }).catch(() => {})
    await sleep(280)
  }
  await pressEsc(page, 1)
  await ensureWorkbench(page)

  // 在遍历前记录左栏入口基线集合
  await ensureSidebarExpanded(page)
  discoveredSidebarScreens = await page.evaluate(() => {
    const entries = [...document.querySelectorAll('[data-slot="research-sidebar-item"][data-screen]')].map(el => el.getAttribute('data-screen'))
    if (document.querySelector('[data-slot="research-sidebar-topic-session-library"]') || [...document.querySelectorAll('button')].some(el => el.textContent?.trim() === '会话库')) entries.push('session-library')
    return [...new Set(entries)]
  })

  for (const step of steps) {
    const t0 = Date.now()
    currentStepLabel = `${step.id} · ${step.title}`
    currentStepGroup = groupForStepId(step.id)
    try {
      await step.run(page)
      results.push({ id: step.id, title: step.title, status: 'pass', ms: Date.now() - t0 })
      console.log(`[PASS] ${step.id} ${step.title} (${Date.now() - t0}ms)`)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      results.push({ id: step.id, title: step.title, status: 'fail', ms: Date.now() - t0, error: message })
      console.log(`[FAIL] ${step.id} ${step.title} -> ${message}`)
      try { await shot(page, `fail-${step.id}`) } catch {}
      await pressEsc(page, 2)
      await closeVisibleRoleDialog(page)
      if (await page.locator('[data-slot="research-first-run-stage"]').count() > 0) await closeFirstRun(page)
      if (step.id !== '31-settings-all-tabs' && step.id !== '32-settings-appearance-interactions' && step.id !== '33-settings-profile-editor') {
        await closeSettings(page)
      }
      // 若失败后停留在全屏浮层（如全部课题），尝试回到工作台
      if (await page.locator('[data-slot="topic-list"]').count()) {
        const reopen = page.locator('[data-slot="topic-list"] button.wi-topic-open, [data-slot="topic-list"] button').first()
        if (await reopen.count()) { await reopen.click().catch(() => {}); await sleep(1600) }
      }
      if (await page.locator('[data-werden-entry]').count() && await page.locator('[data-slot="research-workbench"]').count() === 0) {
        await ensureWorkbench(page).catch(() => {})
      }
    }
  }

  // 把本次运行的全部截图拼成分册拼图板（每板 ≤6 屏、最长边 ≤1568px，先定位编号再看单图）
  try {
    const passedNow = results.filter(r => r.status === 'pass').length
    contactSheets = await buildContactSheets({
      browser,
      outDir,
      outputDir: path.join(outDir, 'contact-sheets'),
      indexBasePath: path.join(outDir, 'contact-sheet-index'),
      items: capturedShots,
      title: 'Werden Science 科研工作台 · 全界面巡览拼图板',
      subtitle: `每板约 6 屏、单板最长边 ≤ 1568px · 全界面遍历 ${passedNow}/${results.length} 检查点 · 共 ${capturedShots.length} 张截图（先按编号定位，再打开单张原图复核）`,
      meta: [
        `检查点 ${passedNow}/${results.length}`,
        `截图 ${capturedShots.length} 张`,
        `左栏 ${discoveredSidebarScreens.length}/${discoveredSidebarScreens.length}`,
        `设置 ${visitedSettingsTabs.length} 页签`,
        `首启 ${firstRunVisited.length} 阶段`,
        `视口 ${viewportWidth}×${viewportHeight}`,
      ],
      cols: Number(argValue('--sheet-cols', '2')),
      tileWidth: Number(argValue('--sheet-width', '640')),
      tilesPerBoard: Number(argValue('--sheet-tiles', '6')),
      maxBoardDimension: Number(argValue('--sheet-max-dim', '1568')),
      quality: 86,
      executablePath,
    })
  } catch (err) {
    contactSheetError = err instanceof Error ? err.message : String(err)
  }
} finally {
  await browser.close()
}

const total = results.length
const passed = results.filter(r => r.status === 'pass').length
const failed = total - passed
const unvisitedSidebar = discoveredSidebarScreens.filter(s => !visitedSidebarScreens.has(s))
const sidebarCoverage = discoveredSidebarScreens.length === 0 ? 0 : Math.round((discoveredSidebarScreens.length - unvisitedSidebar.length) * 1000 / discoveredSidebarScreens.length) / 10
const visitedSettingsIds = new Set(visitedSettingsTabs.map(t => t.id))
const unvisitedSettings = discoveredSettingsTabIds.filter(id => !visitedSettingsIds.has(id))
const settingsCoverage = discoveredSettingsTabIds.length === 0 ? 0 : Math.round((discoveredSettingsTabIds.length - unvisitedSettings.length) * 1000 / discoveredSettingsTabIds.length) / 10
const libraryExpected = ['论文库', '图表素材', '文字原句', '实验指标']
const unvisitedLibrary = libraryExpected.filter(t => !visitedLibraryPills.includes(t))
const libraryCoverage = Math.round((libraryExpected.length - unvisitedLibrary.length) * 1000 / libraryExpected.length) / 10
const firstRunShowcase = firstRunVisited.find(s => s.stage === 'showcase')?.count ?? 0
const firstRunSetup = firstRunVisited.find(s => s.stage === 'setup')?.count ?? 0
const firstRunProfile = firstRunVisited.find(s => s.stage === 'profile')?.count ?? 0
const firstRunTopic = firstRunVisited.find(s => s.stage === 'topic')?.count ?? 0

const coverageOk =
  failed === 0 &&
  unvisitedSidebar.length === 0 &&
  discoveredSidebarScreens.length >= 7 &&
  unvisitedLibrary.length === 0 &&
  settingsCoverage === 100 &&
  discoveredSettingsTabIds.length >= 5 &&
  firstRunShowcase >= 7 &&
  firstRunSetup >= 10 &&
  firstRunProfile >= 9 &&
  firstRunTopic >= 3
const fullyCovered = coverageOk && pageErrors.length === 0

const report = {
  startedAt,
  finishedAt: new Date().toISOString(),
  profile,
  url: loginUrl.split('?')[0],
  viewport: { width: viewportWidth, height: viewportHeight },
  preferencesWritesTrapped: prefsTrapped,
  auxWritesTrapped,
  firstRunWritesTrapped,
  screenshotsIndex: capturedShots,
  contactSheets: contactSheets
    ? { indexFile: contactSheets.indexFile, indexJsonFile: contactSheets.indexJsonFile, dir: contactSheets.dir, boardCount: contactSheets.boardCount, tileCount: contactSheets.tileCount, maxBoardWidth: contactSheets.maxBoardWidth, maxBoardHeight: contactSheets.maxBoardHeight, totalBytes: contactSheets.totalBytes, boards: contactSheets.boards }
    : null,
  contactSheetError,
  summary: {
    totalCheckpoints: total,
    passed,
    failed,
    sidebarDiscovered: discoveredSidebarScreens.length,
    sidebarVisited: discoveredSidebarScreens.length - unvisitedSidebar.length,
    sidebarUnvisited: unvisitedSidebar,
    sidebarCoveragePct: sidebarCoverage,
    libraryCoveragePct: libraryCoverage,
    unvisitedLibraryTabs: unvisitedLibrary,
    settingsTabsVisited: visitedSettingsTabs,
    settingsTabsDiscovered: discoveredSettingsTabIds.length,
    settingsCoveragePct: settingsCoverage,
    unvisitedSettingsTabs: unvisitedSettings,
    firstRunCoverage: {
      stagesVisited: firstRunVisited.length,
      showcase: firstRunShowcase,
      setup: firstRunSetup,
      profile: firstRunProfile,
      topic: firstRunTopic,
    },
    dialogsVisitedCount: visitedDialogs.length,
    dialogsVisited: visitedDialogs,
    pageErrorCount: pageErrors.length,
    api5xxCount: api5xx.length,
    fullyCovered,
  },
  steps: results,
  pageErrors,
  api5xx: [...new Set(api5xx)],
}

fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8')
const lines = [
  `# 科研工作台全界面遍历与覆盖核验报告`,
  ``,
  `- 时间：${report.finishedAt}`,
  `- 实例：${report.url}（profile: ${profile}） · 视口：${viewportWidth}×${viewportHeight}`,
  `- 总判定：**${fullyCovered ? '全部覆盖且零未捕获异常（PASS）' : '未完全通过（NEEDS REVIEW）'}**`,
  `- 检查点：${passed}/${total} 通过`,
  `- 左栏入口覆盖：${sidebarCoverage}%（已访问 ${report.summary.sidebarVisited}/${discoveredSidebarScreens.length}，未访问：${unvisitedSidebar.join(', ') || '无'}）`,
  `- 素材库页签覆盖：${libraryCoverage}%`,
  `- 设置页签覆盖：${settingsCoverage}%（已访问 ${visitedSettingsTabs.length}/${discoveredSettingsTabIds.length} 个：${visitedSettingsTabs.map(t => t.label).join('、')}）`,
  `- 首启引导覆盖：4 阶段（认识工作台 ${firstRunShowcase}/7 页、账号与环境配置 ${firstRunSetup}/10 项、研究者画像 ${firstRunProfile}/9 步、新建第一个课题 ${firstRunTopic}/3 步，全部只读浏览不提交）`,
  `- 覆盖到的弹窗/菜单/浮层：${visitedDialogs.length} 个（${visitedDialogs.map(d => d.title).join('、')}）`,
  `- 偏好与写入保护：本地拦截 ${prefsTrapped} 次服务端偏好写入、${auxWritesTrapped} 次首启/引擎写入（未污染服务端配置）`,
  ...(contactSheets ? [`- 分册拼图板：${contactSheets.indexFile}（${contactSheets.boardCount} 板 / ${contactSheets.tileCount} 张截图，单板最大 ${contactSheets.maxBoardWidth}×${contactSheets.maxBoardHeight}，${Math.round(contactSheets.totalBytes / 1024)} KB，目录 ${contactSheets.dir}）`] : [`- 分册拼图板生成失败：${contactSheetError || '未知原因'}`]),
  `- 未捕获异常 pageerror：${pageErrors.length} 条；接口 5xx：${api5xx.length} 条`,
  ``,
  `| 状态 | 检查点 | 说明 | 耗时(ms) |`,
  `| --- | --- | --- | --- |`,
  ...results.map(r => `| ${r.status === 'pass' ? 'PASS' : 'FAIL'} | ${r.id} ${r.title} | ${r.error || ''} | ${r.ms} |`),
]
fs.writeFileSync(path.join(outDir, 'summary.md'), lines.join('\n') + '\n', 'utf8')
console.log(`\n=== 覆盖核验汇总 ===\n检查点 ${passed}/${total} | 侧栏 ${sidebarCoverage}% | 素材页签 ${libraryCoverage}% | 设置页签 ${settingsCoverage}% | 首启 ${firstRunShowcase}/${firstRunSetup}/${firstRunProfile}/${firstRunTopic} | 弹层 ${visitedDialogs.length} | prefsTrapped=${prefsTrapped} auxWrites=${auxWritesTrapped} | pageErrors=${pageErrors.length} | 拼图板=${contactSheets ? contactSheets.boardCount + '板/' + contactSheets.tileCount + '张' : 'FAIL'} | 全量覆盖=${fullyCovered ? '是' : '否'}\n截图与报告目录：${outDir}`)

process.exit(fullyCovered ? 0 : 1)
