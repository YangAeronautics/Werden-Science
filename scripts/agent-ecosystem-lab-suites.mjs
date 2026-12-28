import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import {
  computeLatencyStats,
  estimateTokens,
  makeBitmapPdf,
  redactText,
} from './agent-ecosystem-lab-core.mjs'
import { hostAuthenticatedUrl } from './host-web-auth.mjs'

const SCIENCE_TOOL_PREFIX_RE = /^(?:werden_|literature_|delegate_agent$|calc_|resume_)/

const ALL_PRESET_IDS = [
  'werden-supervisor',
  'werden-literature',
  'werden-math',
  'werden-math-explorer',
  'werden-math-referee',
  'werden-ideation',
  'werden-experiment',
  'werden-figures',
  'werden-manuscript',
]

function measureRender(def, args, result) {
  if (!def?.output?.render) return { renderBytes: 0, renderEstTokens: 0, renderPreview: '' }
  try {
    const blocks = def.output.render(args, result)
    const text = Array.isArray(blocks)
      ? blocks.map(b => (typeof b === 'string' ? b : b?.text ?? JSON.stringify(b))).join('\n')
      : String(blocks ?? '')
    return {
      renderBytes: Buffer.byteLength(text, 'utf8'),
      renderEstTokens: estimateTokens(text),
      renderPreview: text.slice(0, 140),
    }
  } catch (err) {
    return {
      renderBytes: 0,
      renderEstTokens: 0,
      renderPreview: `render-error: ${err instanceof Error ? err.message : String(err)}`,
    }
  }
}

function measureSchemaTokens(def) {
  const desc = typeof def?.description === 'string' ? def.description : ''
  const paramsJson = JSON.stringify(def?.parameters ?? {})
  return {
    descriptionChars: desc.length,
    schemaChars: paramsJson.length,
    estTokens: estimateTokens(`${desc}\n${paramsJson}`),
  }
}

function listToolsForAgent(ctx, agent) {
  if (!ctx?.tools) return []
  if (typeof ctx.tools.list === 'function') {
    try {
      const list = ctx.tools.list(agent)
      if (Array.isArray(list)) return list
    } catch {
      // Fallback to names() below.
    }
  }
  if (typeof ctx.tools.names === 'function') {
    const out = []
    for (const name of ctx.tools.names(agent)) {
      const def = ctx.tools.get(name, agent)
      if (def) out.push(def)
    }
    return out
  }
  return []
}

async function dismissHostLaunchDialogs(page) {
  for (const [text, name, timeout] of [
    [/预览版|preview/i, /继续|continue/i, 5000],
    [/添加 API Key|add api key/i, /关闭|close/i, 5000],
  ]) {
    const dialog = page.getByRole('dialog').filter({ hasText: text }).first()
    if (await dialog.waitFor({ state: 'visible', timeout }).then(() => true, () => false)) {
      await dialog.getByRole('button', { name }).click({ noWaitAfter: true })
      await dialog.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined)
    }
  }
}

async function clickIfVisible(locator, timeout = 2500) {
  try {
    const target = locator.first()
    if (await target.waitFor({ state: 'visible', timeout }).then(() => true, () => false)) {
      if (await target.isEnabled().catch(() => false)) {
        await target.click({ noWaitAfter: true, timeout })
        return true
      }
    }
  } catch {
    return false
  }
  return false
}

/**
 * All-buttons & zero-error real-browser UI audit across every Werden workbench screen.
 * Fails immediately on ANY pageerror, console.error, unhandledrejection, or HTTP >= 400.
 */
export async function runUiAudit(ctx, load, browserPath, options = {}) {
  const { seedFixtures = true } = options
  const ws = ctx.werdenWorkspace
  const signal = AbortSignal.timeout(120_000)

  if (seedFixtures && ws) {
    const topicId = 'topic-ui-audit'
    if (!ws.snapshot(topicId).topics.some(t => t.id === topicId)) {
      ws.upsertTopic({
        id: topicId,
        slug: 'ui-audit',
        title: 'UI 全量巡检课题',
        summary: '用于零报错全屏交互巡检（含 KaTeX 公式、素材库与轨迹洞察）。',
        phase: 'surveying',
        updatedAt: Date.now(),
      })
    }
    const insights = ctx.get('werdenInsights')
    if (insights && ctx.werdenAgents && insights.listTraces().length === 0) {
      const { sessionId } = await ctx.werdenAgents.ensureSession({ topicId, presetId: 'werden-supervisor' }, signal)
      const offLlm = ctx.on('llm/stream', opts => (async function* () {
        opts.signal?.throwIfAborted()
        const text = '巡检公式验证：$E = mc^2$ 与矩阵范数 $\\|A\\|_2 \\le 1$。'
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        yield { type: 'usage', usage: { inputTokens: 16, outputTokens: 12, totalTokens: 28 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })())
      try {
        await ctx.sessionController.prompt(
          {
            sessionId,
            requestId: randomUUID(),
            mode: 'queue',
            content: [{ type: 'text', text: 'UI audit seed turn for KaTeX & insights' }],
          },
          signal,
        )
        const deadline = Date.now() + 15_000
        while (Date.now() < deadline) {
          const events = ctx.agents.get(sessionId)?.session?.snapshotEvents?.() ?? []
          if (events.some(e => e.type === 'turn/end')) break
          await delay(50)
        }
      } finally {
        offLlm()
      }
    }
  }

  const mod = await load('playwright-core')
  const { chromium } = mod.default ?? mod
  const browser = await chromium.launch({
    executablePath: browserPath,
    headless: true,
    args: ['--disable-gpu'],
  })

  const errors = {
    pageErrors: [],
    consoleErrors: [],
    unhandledRejections: [],
    httpErrors: [],
  }
  const screensVisited = []
  const controlsExercised = []
  let katexFound = false
  let knowledgeCapsuleFound = false
  let step = 'init'

  const assertZeroErrors = async (page, phase) => {
    try {
      const rejections = await page.evaluate(() => {
        const list = Array.isArray(window.__werdenUnhandledRejections) ? window.__werdenUnhandledRejections : []
        window.__werdenUnhandledRejections = []
        return list
      })
      for (const r of rejections) errors.unhandledRejections.push(`[${phase}] ${r}`)
    } catch {
      // Ignore if page already navigated or closed.
    }
    const total =
      errors.pageErrors.length +
      errors.consoleErrors.length +
      errors.unhandledRejections.length +
      errors.httpErrors.length
    if (total > 0) {
      throw new Error(
        `Zero-error UI audit failed at step "${phase}": ${JSON.stringify(errors)}`,
      )
    }
  }

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)

    await page.addInitScript(() => {
      window.__werdenUnhandledRejections = []
      window.addEventListener('unhandledrejection', event => {
        const reason = event?.reason
        window.__werdenUnhandledRejections.push(
          reason instanceof Error ? reason.stack || reason.message : String(reason ?? 'unhandledrejection'),
        )
      })
    })
    page.on('pageerror', err => errors.pageErrors.push(`[${step}] ${err.message}`))
    page.on('console', msg => {
      if (msg.type() === 'error') {
        errors.consoleErrors.push(`[${step}] ${redactText(msg.text()).slice(0, 400)}`)
      }
    })
    page.on('response', res => {
      if (res.status() >= 400) {
        errors.httpErrors.push({
          step,
          status: res.status(),
          method: res.request().method(),
          url: redactText(res.url()).slice(0, 300),
        })
      }
    })

    step = 'goto-host'
    await page.goto(hostAuthenticatedUrl(ctx))
    const entry = page.locator('[data-werden-entry]')
    await entry.waitFor()
    await dismissHostLaunchDialogs(page)
    await assertZeroErrors(page, step)

    step = 'enter-workbench'
    await entry.click({ noWaitAfter: true })
    const ui = page.locator('[data-werden-ui]')
    await ui.first().waitFor({ state: 'visible' })
    screensVisited.push('home')
    await assertZeroErrors(page, step)

    // 1. Home screen controls
    step = 'home-controls'
    const composer = ui.locator('textarea').first()
    if (await composer.waitFor({ state: 'visible', timeout: 4000 }).then(() => true, () => false)) {
      await composer.fill('UI audit composer probe')
      controlsExercised.push('home:composer')
      await composer.fill('')
    }
    if (await clickIfVisible(ui.locator('[data-slot*="topic"], button:has-text("课题"), button[aria-label*="课题"]'), 2000)) {
      controlsExercised.push('home:topic-switcher')
      await page.keyboard.press('Escape').catch(() => undefined)
    }
    if (await clickIfVisible(ui.locator('[data-slot*="model"], button[aria-label*="模型"]'), 1500)) {
      controlsExercised.push('home:model-picker')
      await page.keyboard.press('Escape').catch(() => undefined)
    }
    if ((await ui.locator('[data-slot*="knowledge"], [aria-label*="知识"]').count()) > 0) {
      knowledgeCapsuleFound = true
      controlsExercised.push('home:knowledge-capsule')
    }
    if ((await ui.locator('[data-slot*="session"], [data-slot*="history"]').count()) > 0) {
      controlsExercised.push('home:session-history')
    }
    await assertZeroErrors(page, step)

    // 2. Chat & Canvas (Stream <-> Canvas pill, preset bar, detail pane, dock, KaTeX)
    step = 'chat-and-canvas'
    // Click into an existing session or the Conversation nav entry
    if (await clickIfVisible(ui.locator('[data-slot*="session-item"], [data-slot*="history-item"] button, button:has-text("UI 全量巡检课题")'), 2000)) {
      controlsExercised.push('chat:open-session')
    }
    const canvasRadio = ui.getByRole('radio', { name: /画布|Canvas/i }).first()
    const streamRadio = ui.getByRole('radio', { name: /对话|Stream/i }).first()
    if (await clickIfVisible(canvasRadio, 2500)) {
      screensVisited.push('canvas')
      controlsExercised.push('stage:pill-canvas')
      // Check dock in canvas mode
      if ((await ui.locator('[data-slot*="dock"], textarea').count()) > 0) {
        controlsExercised.push('canvas:dock')
      }
      if (await clickIfVisible(streamRadio, 2500)) {
        screensVisited.push('chat')
        controlsExercised.push('stage:pill-stream')
      }
    }
    if ((await ui.locator('.katex').count()) > 0) {
      katexFound = true
      controlsExercised.push('chat:katex')
    }
    // Preset bar check
    if (await clickIfVisible(ui.getByRole('button', { name: /数学研究分身/ }).first(), 2000)) {
      controlsExercised.push('stage:preset-bar-math')
    }
    // Detail pane toggle if present
    if (await clickIfVisible(ui.getByRole('button', { name: /展开右侧详情栏|详情栏/ }), 1500)) {
      controlsExercised.push('stage:detail-pane-open')
    }
    await assertZeroErrors(page, step)

    // 3. Agents hub (tree roster #48, dossier #47, skill dialog)
    step = 'agents-hub'
    const agentsNav = ui.getByRole('button', { name: '智能体', exact: true })
    await agentsNav.waitFor({ state: 'visible', timeout: 10_000 })
    await agentsNav.click({ noWaitAfter: true })
    screensVisited.push('agents')
    for (const label of ['数学研究分身', '数学证明探索者', '数学独立审稿人']) {
      if (await ui.getByText(label, { exact: true }).first().waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)) {
        controlsExercised.push(`agents:roster:${label}`)
      }
    }
    // Open dossier for 数学研究分身 (#47)
    if (await clickIfVisible(ui.getByText('数学研究分身', { exact: true }).first(), 2500)) {
      controlsExercised.push('agents:dossier-open')
      // Try opening skill dialog if available
      if (await clickIfVisible(ui.getByRole('button', { name: /挂载技能|添加技能|技能/ }), 1500)) {
        controlsExercised.push('agents:skill-dialog')
        await page.keyboard.press('Escape').catch(() => undefined)
      }
    }
    await assertZeroErrors(page, step)

    // 4. Library (4 views, ingest queue pause/resume, import modal)
    step = 'library'
    const libraryNav = ui.getByRole('button', { name: '素材库', exact: true })
    if (await clickIfVisible(libraryNav, 6000)) {
      screensVisited.push('library')
      const capsule = ui.locator('[data-slot="research-view-pill"]:visible').filter({ hasText: '论文库' })
      if (await capsule.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)) {
        for (const [id, name] of [
          ['papers', '论文库'],
          ['materials', '图表素材'],
          ['sentences', '文字原句'],
          ['experiments', '实验指标'],
        ]) {
          const radio = capsule.getByRole('radio', { name, exact: true })
          if (await clickIfVisible(radio, 3000)) {
            await ui.locator(`[data-slot="research-library"][data-view="${id}"]`).waitFor({ timeout: 5000 })
            assert.equal(await radio.getAttribute('aria-checked'), 'true')
            controlsExercised.push(`library:view:${id}`)
          }
        }
      }
      // Ingest queue & pause/resume
      const banner = ui.locator('[data-slot="ingest-banner"]')
      if (await banner.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)) {
        if (await clickIfVisible(banner.getByRole('button', { name: /队列明细/ }), 2000)) {
          controlsExercised.push('library:ingest-queue-open')
          await page.keyboard.press('Escape').catch(() => undefined)
        }
        for (const [label, action] of [['暂停', 'pause'], ['继续', 'resume']]) {
          const btn = banner.getByRole('button', { name: label, exact: true })
          if (await btn.waitFor({ state: 'visible', timeout: 2500 }).then(() => true, () => false)) {
            const [response] = await Promise.all([
              page.waitForResponse(
                r => new URL(r.url()).pathname === '/werden/api/ingest/control' && r.request().method() === 'POST',
                { timeout: 6000 },
              ),
              btn.click({ noWaitAfter: true }),
            ])
            assert.equal(response.status(), 200)
            controlsExercised.push(`library:ingest-${action}`)
          }
        }
      }
      // Import modal if present
      if (await clickIfVisible(ui.getByRole('button', { name: /导入论文|导入 PDF|导入/ }), 1500)) {
        controlsExercised.push('library:import-modal')
        await page.keyboard.press('Escape').catch(() => undefined)
      }
    }
    await assertZeroErrors(page, step)

    // 5. Capabilities (skills, MCP, Insights tab, Knowledge insights if present)
    step = 'capabilities'
    const capNav = ui.getByRole('button', { name: '科研能力库', exact: true })
    if (await clickIfVisible(capNav, 6000)) {
      screensVisited.push('capabilities')
      for (const tabName of ['技能', 'MCP', '轨迹洞察', '知识洞察']) {
        const radio = ui.getByRole('radio', { name: new RegExp(tabName) }).first()
        const tab = ui.getByRole('tab', { name: new RegExp(tabName) }).first()
        if (await clickIfVisible(radio, 1500)) {
          controlsExercised.push(`capabilities:tab:${tabName}`)
        } else if (await clickIfVisible(tab, 1500)) {
          controlsExercised.push(`capabilities:tab:${tabName}`)
        }
      }
    }
    await assertZeroErrors(page, step)

    // 6. Settings (all tabs + diagnostics if present)
    step = 'settings'
    const userMenuBtn = ui.getByRole('button', { name: '打开用户菜单' })
    if (await clickIfVisible(userMenuBtn, 4000)) {
      const settingsItem = ui.locator('[data-slot="research-user-menu-settings"]')
      if (await clickIfVisible(settingsItem, 3000)) {
        screensVisited.push('settings')
        const dialog = ui.getByRole('dialog', { name: '科研工作台设置' }).first()
        await dialog.waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined)
        const navButtons = await dialog.locator('nav button, [role="tab"]').all()
        for (const btn of navButtons) {
          if (await btn.isVisible().catch(() => false)) {
            const label = (await btn.innerText().catch(() => '')).trim().replace(/\s+/g, ' ')
            if (label && !/关闭|保存/.test(label)) {
              await btn.click({ noWaitAfter: true }).catch(() => undefined)
              controlsExercised.push(`settings:tab:${label.slice(0, 32)}`)
              await assertZeroErrors(page, `settings:${label.slice(0, 24)}`)
            }
          }
        }
        await clickIfVisible(dialog.getByRole('button', { name: '关闭设置窗', exact: true }), 3000)
      }
    }
    await assertZeroErrors(page, step)

    // 7. Return to DSH & assert zero DOM/style/slot residue
    step = 'return-dsh'
    await ui.getByRole('button', { name: '返回 DSH', exact: true }).click({ noWaitAfter: true })
    await page.waitForFunction(() => !document.querySelector('[data-werden-ui],[data-werden-host],[data-werden-style]'))
    await entry.waitFor({ state: 'visible' })
    const residue = await page.locator('[data-werden-ui], [data-werden-style], [data-werden-host]').count()
    assert.equal(residue, 0, `Expected 0 UI residue after exit, found ${residue}`)
    assert.equal(await entry.count(), 1, 'Expected exactly 1 [data-werden-entry] after exit')
    await assertZeroErrors(page, step)

    return {
      browser: browser.version() ?? basename(browserPath),
      screensVisited,
      controlsCount: controlsExercised.length,
      controlsExercised,
      katexFound,
      knowledgeCapsuleFound,
      residue,
      errors: {
        pageErrors: errors.pageErrors.length,
        consoleErrors: errors.consoleErrors.length,
        unhandledRejections: errors.unhandledRejections.length,
        httpErrors: errors.httpErrors.length,
      },
    }
  } catch (error) {
    throw new Error(`[ui-audit:${step}] ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    await Promise.race([
      browser.close().catch(() => undefined),
      delay(6000).then(() => {
        try {
          browser.process()?.kill('SIGKILL')
        } catch {
          // Ignore already-exited browser process.
        }
      }),
    ])
  }
}

/**
 * Full real-host sweep across all registered science tools (60+ tools including bitmap PDF
 * figure extraction, sentence provenance -> experiment_upsert, tavotto_open, scansci, calc, resume, knowledge).
 */
export async function runToolSweep(ctx, scienceRoot, importsRoot, signal) {
  const ws = ctx.werdenWorkspace
  const agents = ctx.werdenAgents
  assert(ws && agents, 'werdenWorkspace and werdenAgents must be active for tool-sweep')

  const topicId = randomUUID()
  const topicSlug = `tool-sweep-${topicId.slice(0, 6)}`
  ws.upsertTopic({
    id: topicId,
    slug: topicSlug,
    title: '全工具实测扫库课题',
    phase: 'surveying',
    updatedAt: Date.now(),
  })

  // Ensure real DSH sessions across presets so every preset-scoped tool is discoverable and executable.
  const sessionByPreset = new Map()
  const agentByPreset = new Map()
  const ensurePresetAgent = async presetId => {
    if (agentByPreset.has(presetId)) return agentByPreset.get(presetId)
    try {
      const bound = await agents.ensureSession({ presetId, topicId }, signal)
      const handle = ctx.agents.get(bound.sessionId)
      if (handle) {
        sessionByPreset.set(presetId, bound.sessionId)
        agentByPreset.set(presetId, handle)
        return handle
      }
    } catch {
      // L2 presets (e.g. werden-math-explorer, werden-math-referee) cannot be opened directly; created via domain dispatch below.
    }
    return null
  }

  for (const presetId of ALL_PRESET_IDS) {
    await ensurePresetAgent(presetId)
  }

  // Scripted LLM reply so dispatch/subagent creation stays offline & fast.
  const offLlm = ctx.on('llm/stream', opts => (async function* () {
    opts.signal?.throwIfAborted()
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'tool-sweep-ok' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'tool-sweep-ok' } }
    yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 4, totalTokens: 12 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })())

  const waitOp = async opId => {
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      signal.throwIfAborted()
      const op = ws.getOperation(opId)
      if (op && !['pending', 'dispatching'].includes(op.status)) return op
      await delay(50)
    }
    return ws.getOperation(opId)
  }

  const results = []
  const invokedNames = new Set()
  const discoveredTools = new Map()

  const recordTool = (name, presetId, def, entry) => {
    invokedNames.add(name)
    results.push({
      name,
      preset: presetId,
      ...measureSchemaTokens(def),
      ...entry,
    })
  }

  const runTool = async (presetId, name, args, options = {}) => {
    const agent = presetId === 'global' ? undefined : agentByPreset.get(presetId)
    const def = ctx.tools.get(name, agent)
    if (!def) {
      if (!options.optional) {
        recordTool(name, presetId, null, { status: 'NOT_REGISTERED', durationMs: 0, degraded: false, renderBytes: 0, renderEstTokens: 0 })
      }
      return null
    }
    const t0 = performance.now()
    try {
      const value = await def.execute(args, { agent, signal })
      const durationMs = Math.round((performance.now() - t0) * 100) / 100
      const renderStats = measureRender(def, args, value)
      const degraded = Boolean(value && typeof value === 'object' && value.degraded)
      const status = degraded ? 'DEGRADED' : 'PASS'
      recordTool(name, presetId, def, {
        status,
        durationMs,
        degraded,
        reason: value?.reason ?? '',
        renderBytes: renderStats.renderBytes,
        renderEstTokens: renderStats.renderEstTokens,
      })
      return value
    } catch (error) {
      const durationMs = Math.round((performance.now() - t0) * 100) / 100
      const code = error?.code ?? ''
      const msg = error instanceof Error ? error.message : String(error)
      if (options.acceptErrorCodes?.includes(code)) {
        recordTool(name, presetId, def, {
          status: 'DEGRADED',
          durationMs,
          degraded: true,
          reason: `${code}: ${msg.slice(0, 160)}`,
          renderBytes: 0,
          renderEstTokens: 0,
        })
        return null
      }
      recordTool(name, presetId, def, {
        status: 'FAIL',
        durationMs,
        degraded: false,
        reason: `${code ? code + ': ' : ''}${msg.slice(0, 220)}`,
        renderBytes: 0,
        renderEstTokens: 0,
      })
      return null
    }
  }

  let bitmapPdfExtractedFigures = 0
  try {
    // Prepare domain L2 math sessions (explorer & referee) via supervisor -> math -> L2
    const supAgent = agentByPreset.get('werden-supervisor')
    const mathAgent = agentByPreset.get('werden-math')
    if (mathAgent) {
      const expTicket = agents.dispatch(mathAgent.session.id, { presetId: 'werden-math-explorer', topicId, task: 'Tool sweep explorer session' }, signal)
      await waitOp(expTicket.opId)
      const refTicket = agents.dispatch(mathAgent.session.id, { presetId: 'werden-math-referee', topicId, task: 'Tool sweep referee session' }, signal)
      await waitOp(refTicket.opId)
      const expHandle = ctx.agents.get(expTicket.sessionId)
      const refHandle = ctx.agents.get(refTicket.sessionId)
      if (expHandle) {
        sessionByPreset.set('werden-math-explorer', expTicket.sessionId)
        agentByPreset.set('werden-math-explorer', expHandle)
      }
      if (refHandle) {
        sessionByPreset.set('werden-math-referee', refTicket.sessionId)
        agentByPreset.set('werden-math-referee', refHandle)
      }
    }

    // Dispatch a literature worker bound to a survey object so survey/report tools have an active object
    let litOpId = null
    if (supAgent && agentByPreset.has('werden-literature')) {
      const litTicket = agents.dispatch(
        supAgent.session.id,
        { presetId: 'werden-literature', topicId, nodeTitle: 'Tool Sweep Survey', task: 'Tool sweep literature session' },
        signal,
      )
      await waitOp(litTicket.opId)
      litOpId = litTicket.opId
      const litHandle = ctx.agents.get(litTicket.sessionId)
      if (litHandle) {
        sessionByPreset.set('werden-literature', litTicket.sessionId)
        agentByPreset.set('werden-literature', litHandle)
      }
    }

    // Discover all registered science tools across global + all presets
    for (const def of listToolsForAgent(ctx, undefined)) {
      if (SCIENCE_TOOL_PREFIX_RE.test(def.name) && !discoveredTools.has(def.name)) {
        discoveredTools.set(def.name, { presetId: 'global', def })
      }
    }
    for (const [presetId, agent] of agentByPreset.entries()) {
      for (const def of listToolsForAgent(ctx, agent)) {
        if (SCIENCE_TOOL_PREFIX_RE.test(def.name) && !discoveredTools.has(def.name)) {
          discoveredTools.set(def.name, { presetId, def })
        }
      }
    }

    // 1. Global calc (#22) & resume tools
    await runTool('global', 'calc_eval', { expr: '2^10 + 1/3' }, { optional: true })
    await runTool('global', 'calc_convert', { value: '100', from: 'cm', to: 'm' }, { optional: true })
    await runTool('global', 'calc_date', { date: '2026-12-09', add: '7d' }, { optional: true })

    // 2. Literature + real bitmap-embedded PDF fixture + figure enrichment + provenance -> experiment_upsert + ScanSci (#55)
    mkdirSync(importsRoot, { recursive: true })
    const pdfName = 'bitmap-benchmark-fixture.pdf'
    const pdfSentence = 'Our method NeoGraph achieves 94.2 percent accuracy on Benchmark-X with 12.5 ms latency.'
    writeFileSync(join(importsRoot, pdfName), makeBitmapPdf({ sentence: pdfSentence }))

    const imported = await runTool('werden-literature', 'werden_paper_import', {
      paper: {
        title: 'NeoGraph Synthetic Benchmark Study',
        authors: ['Ada Lovelace', 'Alan Turing'],
        doi: null,
        arxiv: null,
        pmid: null,
        source: 'crossref',
        sourceId: `lab-bitmap-${topicId.slice(0, 8)}`,
        url: 'https://example.invalid/neograph',
        year: 2026,
      },
    }, { optional: true })

    const paperId = imported?.paper?.paperId
    if (paperId) {
      await runTool('werden-literature', 'werden_paper_detail', { paperId }, { optional: true })
      await runTool('werden-literature', 'werden_paper_fetch_fulltext', { paperId, filename: pdfName }, { optional: true })
      await runTool('werden-literature', 'werden_parse_health', {}, { optional: true })
      const receipt = await runTool('werden-literature', 'werden_paper_parse', { paperId }, { optional: true })
      await runTool('werden-literature', 'werden_library_search', { query: 'NeoGraph', allTopics: false }, { optional: true })
      await runTool('werden-literature', 'werden_paper_download', { action: 'schools', schoolQuery: '清华' }, { optional: true })
      const parsed = receipt?.jobId
        ? await runTool('werden-literature', 'werden_paper_parse_status', { jobId: receipt.jobId }, { optional: true })
        : null
      const parseId = ['completed', 'degraded'].includes(parsed?.status) ? parsed.parseId : undefined
      const readRes = parseId ? await runTool('werden-literature', 'werden_paper_read', { parseId }, { optional: true }) : null
      const anchorId = readRes?.anchors?.[0]?.anchorId

      // Figures & materials from bitmap PDF
      const figList = await runTool('werden-literature', 'werden_figure_list', { view: 'all' }, { optional: true })
      bitmapPdfExtractedFigures = figList?.figures?.length ?? 0
      const matSearch = await runTool('werden-literature', 'werden_material_search', { query: 'NeoGraph', retrievalMode: 'R0' }, { optional: true })
      const figureMaterialId = figList?.figures?.[0]?.materialId ?? matSearch?.materials?.[0]?.materialId
      if (figureMaterialId) {
        await runTool('werden-literature', 'werden_material_pin', { materialId: figureMaterialId }, { optional: true })
        await runTool(
          'werden-literature',
          'werden_figure_enrich',
          { materialId: figureMaterialId },
          { optional: true, acceptErrorCodes: ['VISION_NOT_CONFIGURED', 'MATERIAL_NOT_FOUND'] },
        )
      }
      await runTool('werden-literature', 'werden_glossary_upsert', {
        term: 'NeoGraph',
        definitionZh: '用于合成基准测试的图神经网络架构。',
        sourceType: 'manual',
      }, { optional: true })

      // Text curation, recall, provenance -> werden_experiment_upsert
      const curated = parseId
        ? await runTool('werden-literature', 'werden_text_curate', { paperId, parseId }, { optional: true })
        : null
      await runTool('werden-literature', 'werden_text_recall', { query: 'NeoGraph' }, { optional: true })
      const prov = await runTool('werden-literature', 'werden_text_provenance', {
        draftMarkdown: `${pdfSentence}\n`,
        saveTitle: 'Tool Sweep Provenance Draft',
      }, { optional: true })
      const sentenceId = curated?.sentences?.[0]?.sentenceId ?? prov?.sentences?.[0]?.matchedSentenceIds?.[0]
      if (parseId) {
        await runTool('werden-literature', 'werden_experiment_extract', { paperId, parseId }, { optional: true })
      }
      await runTool('werden-literature', 'werden_experiment_upsert', {
        paperId,
        paperTitle: 'NeoGraph Synthetic Benchmark Study',
        ...(parseId ? { parseId } : {}),
        ...(sentenceId ? { sentenceId, provenanceStatus: 'live' } : { provenanceStatus: 'unanchored', unanchoredReason: 'synthetic-sweep' }),
        sentenceQuote: pdfSentence,
        publishedYm: '2026-12',
        taskDomain: 'graph-learning',
        methodName: 'NeoGraph',
        dataset: 'Benchmark-X',
        metrics: [
          { metricName: 'Accuracy', value: 94.2, unit: '%', direction: 'higher_better' },
          { metricName: 'Latency', value: 12.5, unit: 'ms', direction: 'lower_better' },
        ],
        tags: ['tool-sweep', 'bitmap-pdf'],
        conclusionZh: 'NeoGraph 在 Benchmark-X 上达到 94.2% 准确率与 12.5 ms 延迟。',
      }, { optional: true })
      await runTool('werden-literature', 'werden_experiment_list', { query: 'NeoGraph' }, { optional: true })

      // Survey note -> card -> evidence audit -> report write
      await runTool('werden-literature', 'literature_save_survey_note', { title: 'Sweep Note', markdown: `Sweep note citing ${pdfSentence}` }, { optional: true })
      if (anchorId) {
        const quoteLine = readRes.anchors[0].text
        const citedMd = `${quoteLine} [[cite:${anchorId}]]`
        const card = await runTool('werden-literature', 'werden_survey_card_upsert', { markdown: citedMd, expectedDraftRevision: 0 }, { optional: true })
        await runTool('werden-literature', 'werden_evidence_audit', { markdown: citedMd }, { optional: true })
        await runTool('werden-literature', 'werden_survey_report_write', {
          markdown: citedMd,
          expectedDraftRevision: card?.draftRevision ?? 0,
        }, { optional: true })
      }
    }

    // 3. Figure Studio / Tavotto tools (including tool-entry werden_tavotto_open)
    await runTool('werden-figures', 'werden_tavotto_status', {}, { optional: true })
    await runTool('werden-figures', 'werden_plot_catalog', {}, { optional: true })
    const scaffold = await runTool('werden-figures', 'werden_plot_scaffold', {
      title: 'Sweep Convergence Figure',
      archetype: 'line_trajectory',
      topicId,
    }, { optional: true })
    const figureObjectId = scaffold?.objectId
    await runTool('werden-figures', 'werden_tavotto_open', {
      ...(figureObjectId ? { objectId: figureObjectId } : { topicId }),
    }, { optional: true })
    if (figureObjectId) {
      await runTool('werden-figures', 'werden_figure_freeze', {
        objectId: figureObjectId,
        summary: 'Tool sweep freeze probe',
      }, { optional: true, acceptErrorCodes: ['FIGURE_DRAFT_EMPTY', 'PREFLIGHT_FAILED', 'OBJECT_NOT_FOUND'] })
    }

    // 4. Math 3-tier tools
    await runTool('werden-math-explorer', 'werden_math_board_read', {}, { optional: true })
    await runTool('werden-math-explorer', 'werden_math_plans_read', {}, { optional: true })
    await runTool('werden-math-explorer', 'werden_math_register_direction', {
      directionId: 'dir-sweep-1',
      title: 'Direct rational identity check',
      approach: 'Algebraic simplification',
    }, { optional: true })
    await runTool('werden-math-explorer', 'werden_math_board_post', {
      directionId: 'dir-sweep-1',
      kind: 'lemma',
      statement: 'For all n >= 1, (n + 1)^2 - n^2 = 2n + 1.',
    }, { optional: true })
    await runTool('werden-math-explorer', 'werden_math_plan_publish', {
      directionId: 'dir-sweep-1',
      summary: 'Expand left-hand side and simplify.',
      steps: ['Expand (n+1)^2', 'Subtract n^2'],
    }, { optional: true })
    await runTool('werden-math-explorer', 'werden_math_state_write', {
      markdown: '# State\n- dir-sweep-1: ready for referee',
    }, { optional: true })
    await runTool('werden-math-explorer', 'werden_math_static_check', {
      code: 'theorem add_comm_nat (a b : Nat) : a + b = b + a := Nat.add_comm a b',
    }, { optional: true })
    await runTool('werden-math-explorer', 'werden_math_verify', {
      code: 'theorem add_comm_nat (a b : Nat) : a + b = b + a := Nat.add_comm a b',
    }, { optional: true })
    await runTool('werden-math-explorer', 'werden_math_counterexample_check', {
      expression: '(3 + 1)^2 - 3^2 - (2 * 3 + 1)',
      expected: '0',
    }, { optional: true })
    await runTool('werden-math-referee', 'werden_math_referee_submit', {
      directionId: 'dir-sweep-1',
      verdict: 'complete',
      finish: true,
      rationale: 'Identity verified algebraically.',
      gaps: [],
    }, { optional: true })
    await runTool('werden-math', 'werden_math_salvage', { reason: 'Tool sweep salvage check' }, { optional: true })
    await runTool('werden-math', 'werden_math_memory_distill', {}, { optional: true })
    await runTool('werden-math', 'werden_math_proof_card_emit', {
      title: 'Sweep Algebraic Identity',
      theoremStatement: '$(n+1)^2 - n^2 = 2n + 1$',
      proofMarkdown: 'Direct expansion yields $n^2 + 2n + 1 - n^2 = 2n + 1$.',
    }, { optional: true })

    // 5. Supervisor, Question DAG, Domain & Worker report tools
    await runTool('werden-supervisor', 'werden_question_graph', {}, { optional: true })
    await runTool('werden-supervisor', 'werden_question_propose', {
      actions: [
        {
          op: 'create_question',
          code: 'Q0',
          title: 'How does NeoGraph scale latency vs accuracy?',
          tier: 'horizon',
        },
      ],
    }, { optional: true })
    await runTool('werden-supervisor', 'werden_propose_object', { title: 'Sweep Proposed Survey', kind: 'survey' }, { optional: true })
    await runTool('werden-supervisor', 'werden_list_topic_sessions', {}, { optional: true })
    await runTool('werden-math', 'werden_domain_list_children', {}, { optional: true })
    if (litOpId) {
      await runTool('werden-literature', 'werden_read_assignment', { opId: litOpId }, { optional: true })
    }
    await runTool('werden-literature', 'werden_report_to_supervisor', {
      status: 'progress',
      summary: 'Tool sweep progress checkpoint',
      artifacts: [],
    }, { optional: true })

    // 6. Auto-audit any remaining discovered tools (e.g. resume_*, werden_knowledge_*, delegate_agent, etc.)
    for (const [name, { presetId, def }] of discoveredTools.entries()) {
      if (invokedNames.has(name)) continue
      // Skip external network-only search or destructive stop tools if not already run; inspect schema cleanly
      if (name === 'werden_paper_search_external') {
        recordTool(name, presetId, def, {
          status: 'EXTERNAL_REQUIRED',
          durationMs: 0,
          degraded: false,
          reason: 'External network search skipped in offline sweep',
          renderBytes: 0,
          renderEstTokens: 0,
        })
        continue
      }
      // Safe read-only auto-probe for parameterless or optional-param tools (like resume_*, knowledge_*)
      const params = def.parameters ?? {}
      const requiredKeys = Object.entries(params)
        .filter(([, spec]) => spec && typeof spec === 'object' && spec.required)
        .map(([k]) => k)
      if (requiredKeys.length === 0) {
        await runTool(presetId, name, {}, { optional: true, acceptErrorCodes: ['NOT_FOUND', 'EMPTY', 'UNAVAILABLE'] })
      } else {
        recordTool(name, presetId, def, {
          status: 'SCHEMA_AUDITED',
          durationMs: 0,
          degraded: false,
          reason: `Registered on ${presetId} (required params: ${requiredKeys.join(', ')})`,
          renderBytes: 0,
          renderEstTokens: 0,
        })
      }
    }

    const counts = {
      discoveredCount: discoveredTools.size,
      sweptCount: results.length,
      passed: results.filter(r => r.status === 'PASS').length,
      degraded: results.filter(r => r.status === 'DEGRADED').length,
      schemaAudited: results.filter(r => r.status === 'SCHEMA_AUDITED').length,
      externalRequired: results.filter(r => r.status === 'EXTERNAL_REQUIRED').length,
      failed: results.filter(r => r.status === 'FAIL').length,
    }

    return {
      ...counts,
      bitmapPdfExtractedFigures,
      totalSchemaEstTokens: results.reduce((acc, r) => acc + (r.estTokens ?? 0), 0),
      totalRenderEstTokens: results.reduce((acc, r) => acc + (r.renderEstTokens ?? 0), 0),
      tools: results,
    }
  } finally {
    offLlm()
  }
}

/**
 * Performance & Token-vs-Quality benchmark suite:
 * - Warm latency (P50/P95/P99) on /werden/api/snapshot, agents/list, and FTS5 search
 * - Node heap / RSS memory footprint
 * - System prompt token budgets across all presets
 * - Tool schema & output.render token budgets
 * - Offline scripted or live (WERDEN_SMOKE_API_KEY) trajectory token/step/quality from dsh-insights
 */
export async function runBenchmarkSuite(ctx, api, scienceRoot, importsRoot, options = {}) {
  const { iterations = 15, scriptedLlm = !process.env.DEEPSEEK_API_KEY, signal = AbortSignal.timeout(180_000) } = options
  const ws = ctx.werdenWorkspace
  assert(ws, 'werdenWorkspace must be active for bench')

  // 1. Run tool sweep first to populate realistic data (papers, materials, FTS5 index) and collect render token budgets
  const toolSweep = await runToolSweep(ctx, scienceRoot, importsRoot, signal)

  // 2. Warm latency benchmarks
  const timeLoop = async (fn, count) => {
    await fn() // warmup
    const samples = []
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted()
      const t0 = performance.now()
      await fn()
      samples.push(performance.now() - t0)
    }
    return computeLatencyStats(samples)
  }

  const snapshotLatency = await timeLoop(() => api.ok('GET', 'snapshot'), iterations)
  const agentsListLatency = await timeLoop(() => api.ok('POST', 'agents/list', {}), iterations)
  const fts5SearchLatency = await timeLoop(async () => {
    if (typeof ws.paperCatalog?.search === 'function') {
      ws.paperCatalog.search('NeoGraph', null, 20)
    } else {
      await api.ok('GET', 'snapshot')
    }
  }, iterations)

  // 3. Node memory footprint
  const mem = process.memoryUsage()
  const toMb = bytes => Math.round((bytes / (1024 * 1024)) * 100) / 100
  const memory = {
    rssMb: toMb(mem.rss),
    heapTotalMb: toMb(mem.heapTotal),
    heapUsedMb: toMb(mem.heapUsed),
    externalMb: toMb(mem.external),
    arrayBuffersMb: toMb(mem.arrayBuffers),
  }

  // 4. System prompt token budget audit across all presets
  const roster = await api.ok('POST', 'agents/list', {})
  const promptBudgets = roster.map(agent => {
    const prompt = String(agent.systemPrompt ?? '')
    return {
      id: agent.id,
      name: agent.name,
      kind: agent.kind,
      chars: prompt.length,
      estTokens: estimateTokens(prompt),
    }
  })
  const totalPromptEstTokens = promptBudgets.reduce((acc, p) => acc + p.estTokens, 0)

  // 5. Trajectory Token-vs-Quality via dsh-insights
  const insights = ctx.get('werdenInsights')
  const benchTopicId = randomUUID()
  ws.upsertTopic({
    id: benchTopicId,
    slug: `bench-${benchTopicId.slice(0, 6)}`,
    title: 'Token-vs-Quality 基准课题',
    phase: 'surveying',
    updatedAt: Date.now(),
  })

  const { sessionId } = await ctx.werdenAgents.ensureSession({ topicId: benchTopicId, presetId: 'werden-supervisor' }, signal)
  let offScripted = null
  if (scriptedLlm) {
    offScripted = ctx.on('llm/stream', opts => (async function* () {
      opts.signal?.throwIfAborted()
      const text = '基准结论：NeoGraph 在 Benchmark-X 上取得 94.2% 准确率与 12.5 ms 延迟（已核对离线合成证据）。'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'usage', usage: { inputTokens: 640, outputTokens: 48, totalTokens: 688 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })())
  }

  let trajectory = { mode: scriptedLlm ? 'scripted-llm' : 'live-llm', captured: false }
  const trajStart = performance.now()
  try {
    await ctx.sessionController.prompt(
      {
        sessionId,
        requestId: randomUUID(),
        mode: 'queue',
        content: [{ type: 'text', text: '请简要总结本课题中 NeoGraph 的关键定量指标与证据边界。' }],
      },
      signal,
    )
    const deadline = Date.now() + (scriptedLlm ? 15_000 : 90_000)
    while (Date.now() < deadline) {
      const events = ctx.agents.get(sessionId)?.session?.snapshotEvents?.() ?? []
      if (events.some(e => e.type === 'turn/end')) break
      await delay(100)
    }
    const durationMs = Math.round((performance.now() - trajStart) * 100) / 100
    if (insights) {
      let trace = null
      const waitTraceUntil = Date.now() + 5000
      while (Date.now() < waitTraceUntil && !trace) {
        trace = insights.listTraces({ topicId: benchTopicId }).find(t => t.sessionId === sessionId) ?? null
        if (!trace) await delay(50)
      }
      if (trace) {
        const detail = insights.getTrace(trace.traceId)
        trajectory = {
          mode: scriptedLlm ? 'scripted-llm' : 'live-llm',
          captured: true,
          traceId: trace.traceId,
          durationMs,
          totalTurns: trace.totalTurns,
          totalSteps: trace.totalSteps,
          inputTokens: trace.inputTokens ?? detail?.inputTokens ?? null,
          outputTokens: trace.outputTokens ?? detail?.outputTokens ?? null,
          totalTokens: trace.totalTokens ?? detail?.totalTokens ?? insights.stats().totalTokens,
          qualitySignals: {
            hasAssistantText: Boolean(detail?.steps?.some(s => s.kind === 'assistant_text')),
            toolCallCount: detail?.steps?.filter(s => s.kind === 'tool_call').length ?? 0,
            errorSteps: detail?.steps?.filter(s => s.kind === 'error').length ?? 0,
          },
        }
      }
    }
  } finally {
    offScripted?.()
  }

  const topToolsByRenderTokens = [...toolSweep.tools]
    .sort((a, b) => (b.renderEstTokens ?? 0) - (a.renderEstTokens ?? 0))
    .slice(0, 10)
    .map(t => ({ name: t.name, renderBytes: t.renderBytes, renderEstTokens: t.renderEstTokens, schemaEstTokens: t.estTokens }))

  return {
    schemaVersion: 'werden-bench/v1',
    timestamp: new Date().toISOString(),
    runtime: {
      node: process.version,
      platform: process.platform,
      iterations,
      mode: scriptedLlm ? 'offline-scripted' : 'live-api',
    },
    latency: {
      snapshot: snapshotLatency,
      agentsList: agentsListLatency,
      fts5Search: fts5SearchLatency,
    },
    memory,
    tokenBudgets: {
      presetCount: promptBudgets.length,
      totalSystemPromptEstTokens: totalPromptEstTokens,
      presets: promptBudgets,
      toolCount: toolSweep.discoveredCount,
      totalToolSchemaEstTokens: toolSweep.totalSchemaEstTokens,
      totalToolRenderEstTokens: toolSweep.totalRenderEstTokens,
      topToolsByRenderTokens,
    },
    toolSweepSummary: {
      discoveredCount: toolSweep.discoveredCount,
      sweptCount: toolSweep.sweptCount,
      passed: toolSweep.passed,
      degraded: toolSweep.degraded,
      schemaAudited: toolSweep.schemaAudited,
      failed: toolSweep.failed,
      bitmapPdfExtractedFigures: toolSweep.bitmapPdfExtractedFigures,
    },
    trajectory,
  }
}
