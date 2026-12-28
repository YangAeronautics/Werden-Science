// pnpm run smoke:science-host --object-detail. Only run in the isolated worker.
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { seedObjectDetail } from './object-detail-fixture.mjs'
import { hostAuthenticatedUrl } from './host-web-auth.mjs'

const button = (parent, name) => parent.getByRole('button', { name, exact: true })
const slot = (parent, name) => parent.locator(`[data-slot="${name}"]`)
const noActions = async (parent, name) => assert.equal(await parent.getByRole('button', { name }).count(), 0, `Unexpected control matching ${name}`)
const viewport = { width: 1440, height: 960 }

async function enter(page, url, topicTitle) {
  await page.goto(url)
  const entry = page.locator('[data-werden-entry]')
  await entry.waitFor()
  // Only the rc.5 first-launch information and optional API-key setup. Never
  // grant permissions, answer approvals, seed cookies or alter host storage.
  for (const [message, action, optional] of [
    [/预览版|preview/i, /继续|continue/i, false],
    [/添加 API Key|add api key/i, /关闭|close/i, true],
  ]) {
    const dialog = page.getByRole('dialog').filter({ hasText: message }).first()
    if (optional) {
      if (await dialog.waitFor({ state: 'visible', timeout: 2500 }).then(() => true, () => false)) {
        await dialog.getByRole('button', { name: action }).click()
        await dialog.waitFor({ state: 'hidden' })
      }
    } else {
      await dialog.getByRole('button', { name: action }).click()
      await dialog.waitFor({ state: 'hidden' })
    }
  }
  const remnants = page.locator('[data-werden-ui],[data-werden-host],[data-werden-style]')
  assert.equal(await remnants.count(), 0)
  await entry.click()
  const ui = page.locator('[data-werden-ui]')
  const topicList = ui.locator('[data-slot="topic-list"]')
  if (await topicList.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)) {
    const openBtn = topicTitle ? topicList.locator('.wi-topic-open').filter({ hasText: topicTitle }) : topicList.locator('.wi-topic-open')
    await openBtn.first().click()
    await topicList.waitFor({ state: 'detached' })
  }
  await ui.getByRole('radio', { name: '画布', exact: true }).click()
  return { entry, ui, remnants }
}

async function checkLayout(ui, panel, detail, selectedTab) {
  const handle = panel.getByRole('separator', { name: '调整详情栏宽度' })
  await handle.waitFor()
  const side = (await panel.boundingBox()).width
  for (let count = 0; count < 30 && (await panel.boundingBox()).width > 304; count++) {
    await handle.press('ArrowRight')
  }
  const narrow = (await panel.boundingBox()).width
  assert(narrow >= 280 && narrow <= 304 && narrow < side, 'Details pane did not shrink to one column')
  const overflow = await detail.evaluate(el => Math.max(el.scrollWidth - el.clientWidth, el.parentElement.scrollWidth - el.parentElement.clientWidth))
  assert(overflow <= 1, `Outer detail overflowed by ${overflow}px`)
  await button(panel, '占满舞台').click()
  await button(panel, '恢复一半宽度').waitFor()
  assert.equal(await panel.getAttribute('data-mode'), 'full')
  const full = (await panel.boundingBox()).width
  assert(full > side)
  await slot(ui, 'research-dock-composer').waitFor()
  await detail.getByText('FirstDeckFixture', { exact: true }).waitFor()
  await button(panel, '恢复一半宽度').click()
  await handle.waitFor()
  assert.equal(await panel.getAttribute('data-mode'), 'side')
  assert.equal(await panel.getByRole('tablist', { name: '详情页签' }).getByRole('tab', { selected: true }).getAttribute('id'), selectedTab)
  await detail.getByText('FirstDeckFixture', { exact: true }).waitFor()
  return { side, narrow, full, overflow }
}

async function verifyPage(page, origin, authenticatedUrl, fixture, topicTitle) {
  const { objects, entry: metric } = fixture
  const writes = []
  const errors = []
  page.on('pageerror', error => errors.push(error.message.slice(0, 120)))
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.origin === origin && /^\/werden\/api\/(objects|experiments|sessions|figure-studio)(\/|$)/.test(url.pathname) &&
        !['GET', 'HEAD'].includes(request.method())) writes.push(`${request.method()} ${url.pathname}`)
  })
  const { ui, entry, remnants } = await enter(page, authenticatedUrl, topicTitle)
  const panel = slot(ui, 'research-detail')
  const tabs = panel.getByRole('tablist', { name: '详情页签' })
  const body = panel.locator('[data-slot="research-detail-body"][data-kind="object-detail"]')
  const detail = slot(body, 'object-detail')
  const stages = slot(detail, 'research-stage-tabs')
  const files = detail.getByRole('combobox', { name: '预览文件' })
  const versions = ui.getByRole('combobox', { name: '对象版本' })
  const menu = button(detail, '版本与操作')
  const ask = button(body, '围绕此对象提问')
  const receipts = []

  // Observe the actual request caused by the click. Do not issue a parallel
  // probe or use a successful API read to stand in for visible content.
  async function read(path, activate, step = path) {
    const state = { step, requested: 0, failed: 0, activated: false }
    const matches = request => {
      const url = new URL(request.url())
      return request.method() === 'GET' && url.origin === origin && url.pathname === `/werden/api/${path}`
    }
    const start = request => { if (matches(request)) state.requested++ }
    const fail = request => { if (matches(request)) state.failed++ }
    page.on('request', start)
    page.on('requestfailed', fail)
    try {
      const [response] = await Promise.all([
        page.waitForResponse(r => matches(r.request())),
        activate().then(() => { state.activated = true }),
      ])
      assert.equal(response.status(), 200, `${path} returned HTTP ${response.status()}`)
      return { params: new URL(response.url()).searchParams, value: await response.json() }
    } catch (error) {
      const checked = receipts.join(', ') || 'none'
      const current = {
        nodes: await slot(ui, 'qc-object-node').evaluateAll(nodes => nodes.map(n => n.dataset.objectKind)),
        tabs: await tabs.getByRole('tab').allTextContents(),
        options: await ui.getByRole('option').allTextContents(),
        detail: await detail.evaluateAll(nodes => nodes.map(n => [n.dataset.objectKind, n.dataset.version])),
      }
      throw new Error(`Verified: ${checked}. Next: ${path}. ${JSON.stringify({ state, current, errors: errors.slice(-2) })}. ${error.message}`, { cause: error })
    } finally {
      page.off('request', start)
      page.off('requestfailed', fail)
    }
  }
  async function show(key, via = 'canvas') {
    const { id, kind, title, topicId, role } = objects[key]
    const version = typeof via === 'number' ? via : 0
    const source = version ? 'version' : ['figure', 'patent', 'survey'].includes(key) ? 'empty' : 'draft'
    const { value, params } = await read(`objects/${id}/detail`, async () => {
      if (via === 'question') await slot(panel, 'qc-question-detail-pane').getByRole('button').filter({ hasText: title }).click()
      else if (typeof via === 'function') await via()
      else if (typeof via === 'number') {
        if (kind !== 'deck') {
          await menu.click()
          const popover = ui.getByRole('dialog', { name: '版本与操作' })
          await popover.getByRole('combobox', { name: '对象版本' }).waitFor()
          if (version) await button(popover, '冻结当前稿').waitFor()
        }
        await versions.click()
        await ui.getByRole('option', { name: version ? `v${version}` : '默认预览', exact: true }).click()
      } else await ui.locator(`[data-slot="qc-object-node"][data-object-kind="${kind}"]`).filter({ hasText: title }).click()
    }, `${key}:${typeof via === 'function' ? 'finder' : via}`)
    assert.equal(params.get('topicId'), topicId)
    assert.equal(params.get('kind'), kind)
    assert.equal(params.get('version'), version ? String(version) : null)
    assert.deepEqual([value.objectId, value.kind, value.topicId, value.role, value.source, value.version], [id, kind, topicId, role, source, version])
    await body.locator(`[data-slot="object-detail"][data-object-kind="${kind}"][data-object-id="${id}"][data-source="${source}"][data-version="${version}"][data-role="${role}"]`).waitFor()
    if (['deck', 'patent'].includes(kind)) await detail.getByRole('heading', { level: 2 }).filter({ hasText: title }).waitFor()
    else await slot(detail, 'breadcrumb').getByText(title, { exact: true }).waitFor()
    const active = tabs.getByRole('tab', { name: title, exact: true })
    assert.equal(await active.count(), 1, 'One object must have exactly one resource tab')
    assert.equal(await active.getAttribute('aria-selected'), 'true')
    assert.equal(await slot(body, 'experiment-library-panel').count(), 0)
    if (version) assert.equal(await ask.count(), 0, 'History cannot be sent as a current-object reference')
    if (!value.versions.length) assert.equal(await versions.count(), 0)
    if (source === 'empty' || role === 'shared') {
      if (!value.versions.length) assert.equal(await menu.count(), 0, 'Read-only or empty records without history cannot offer version actions')
      assert.equal(value.capabilities.freeze || value.capabilities.rollback, false)
      await noActions(body, /冻结当前稿|恢复为新版本/)
    }
    receipts.push(`${key}:${version ? `v${version}` : source}`)
    return { value, tab: await active.getAttribute('id') }
  }
  async function close(key) {
    await button(tabs, `关闭页签 ${objects[key].title}`).click()
    await detail.waitFor({ state: 'detached' })
  }

  await ui.locator('[data-slot="qc-object-node"][data-object-kind="idea"]').filter({ hasText: objects.idea.title }).waitFor()
  let experimentTab
  for (const via of ['canvas', 1, 0]) {
    const { value, tab } = await show('experiment', via)
    const { version } = value
    experimentTab ??= tab
    assert.equal(tab, experimentTab)
    const expected = version ? 'Frozen' : 'Current'
    const other = version ? 'Current' : 'Frozen'
    assert(!JSON.stringify(value).includes(other), 'Experiment mixed current and frozen evidence')
    assert.deepEqual(await stages.getByRole('tab').allTextContents(), ['方案', '运行记录'])
    if (via === 'canvas') assert.equal(await stages.getByRole('tab', { selected: true }).innerText(), '方案')
    await stages.getByRole('tab', { name: '方案' }).click()
    await detail.getByText(`测试方案 Protocol${expected}`).waitFor()
    await stages.getByRole('tab', { name: '运行记录' }).click()
    const run = detail.getByRole('button', { name: new RegExp(`测试记录 Run${expected}`) })
    await run.click()
    await detail.getByText('Synthetic fixture; no experiment executed.').waitFor()
    assert.equal(await run.getAttribute('aria-expanded'), 'true')
    await run.click()
    assert(!(await body.innerText()).includes(other))
    await noActions(body, /启动实验|重跑|同步裁决/)
  }
  await close('experiment')

  const initial = await show('deck')
  await slot(detail, 'markdown-view-body').filter({ hasText: 'CurrentDeckFixture' }).waitFor()
  await files.click()
  await ui.getByRole('option', { name: /extra\.md/ }).click()
  await slot(detail, 'markdown-view-body').filter({ hasText: 'DraftExtraFixture' }).waitFor()
  let layout
  for (const version of [2, 1, 0, 1]) {
    const { value, tab } = await show('deck', version)
    assert.equal(tab, initial.tab)
    const markers = ['CurrentDeckFixture', 'FirstDeckFixture', 'SecondDeckFixture']
    const expected = markers[version]
    await slot(detail, 'markdown-view-body').filter({ hasText: expected }).waitFor()
    for (const marker of markers.filter(text => text !== expected)) {
      assert(!(await body.innerText()).includes(marker) && !JSON.stringify(value.files).includes(marker), 'Deck crossed versions')
    }
    if (version) {
      assert.deepEqual(value.files.map(file => file.name), ['deck.md'])
      assert.equal(await files.count(), 0, 'Draft attachment list leaked into history')
      await button(detail, '恢复为新版本').waitFor()
      if (version === 1 && !layout) layout = await checkLayout(ui, panel, detail, tab)
    } else {
      assert.equal(await ask.count(), 1)
      const [dialogText] = await Promise.all([
        page.waitForEvent('dialog').then(async dialog => {
          assert.equal(dialog.type(), 'confirm')
          assert(dialog.message().includes(objects.deck.title) && dialog.message().includes('冻结为新的不可变版本'))
          await dialog.dismiss()
          return dialog.message()
        }),
        button(detail, '冻结当前稿').click(),
      ])
      assert(dialogText.includes(`修订 ${value.draftRevision}`))
    }
  }
  await close('deck')

  for (const [kind, text] of [['survey', '尚无已发布报告'], ['patent', '暂无交底文件']]) {
    const { value } = await show(kind)
    assert.equal(value.files.length, 0)
    await slot(detail, 'empty-title').filter({ hasText: text }).waitFor()
    assert.equal(await stages.count() + await files.count(), 0)
    await noActions(body, /确认空白|派生|提交|审查|冻结|恢复|查看源文件/)
    await close(kind)
  }
  // Batch 1 empty figure (now rendered via ObjectDetailViews reading path by default).
  const { value: catalog } = await read('figure-studio/catalog', () => show('figure'))
  assert.equal(typeof catalog.available, 'boolean')
  await slot(detail, 'empty-title').filter({ hasText: '此版本暂无成图' }).waitFor()
  assert.equal(await detail.locator('img').count(), 0)
  assert.equal(await stages.count(), 0)
  assert.equal(await slot(detail, 'figure-preflight-section').count(), 0)
  await noActions(detail, /冻结|恢复|导出|精修|Tavotto 精修/)
  await close('figure')
  await show('dataset')
  await slot(detail, 'document-sheet').getByRole('cell', { name: 'SyntheticRow' }).waitFor()
  assert.equal(await stages.count(), 0, 'A standalone CSV needs no inner tabs')
  assert.doesNotMatch(await body.innerText(), /零泄漏|无泄漏|已通过泄漏检查/)
  await close('dataset')
  await show('manuscript')
  await slot(detail, 'code-block-content').filter({ hasText: '\\section{SyntheticManuscript}' }).waitFor()
  assert.doesNotMatch(await body.innerText(), /可投稿|已通过审计/)
  await close('manuscript')
  await show('idea')
  await detail.getByText('共享只读', { exact: true }).waitFor()
  await slot(detail, 'markdown-view-body').filter({ hasText: 'SharedIdeaFixture' }).waitFor()
  await noActions(body, /拍板|派生实验|冻结|恢复/)
  await close('idea')

  // Batch 2 checks: Figure (Carousel + Tavotto studio toggle + placeholder_skeleton),
  // hybrid 2/3-level ObjectFinderPopover, Table ([结构表 | 三线表]), Dataset (2 tabs + FileTree),
  // and Manuscript (UnderlineMenuBar + TexVisualEditor + CodeBlock + LATEX_ENV_UNCONFIGURED).
  await read('figure-studio/catalog', () => show('figureRich'))
  const figureBreadcrumb = slot(detail, 'breadcrumb')
  assert.deepEqual(
    await figureBreadcrumb.locator('[data-slot="breadcrumb-item"], [data-slot="breadcrumb-page"]').allTextContents(),
    ['图表', '实拍图像拼版', objects.figureRich.title],
  )
  assert.deepEqual(await stages.getByRole('tab').allTextContents(), ['图面与预检', '子板与溯源'])
  const figPreview = slot(detail, 'batch2-figure-preview')
  const carousel = slot(figPreview, 'carousel')
  await carousel.waitFor()
  await carousel.getByText('对照组显微图').first().waitFor()
  await button(carousel, 'Next slide').click()
  await carousel.getByText('实验组显微图').first().waitFor()
  await figPreview.getByText('图像合规检查').waitFor()
  await figPreview.getByText('比例尺与标定完整').waitFor()
  await stages.getByRole('tab', { name: '子板与溯源' }).click()
  await slot(detail, 'batch2-figure-spec').getByText('对照组显微图').waitFor()
  await slot(detail, 'batch2-figure-spec').getByText('实验组显微图').waitFor()
  await stages.getByRole('tab', { name: '图面与预检' }).click()
  await button(figPreview, 'Tavotto 精修').click()
  const studioPane = slot(detail, 'tavotto-detail-pane')
  await studioPane.waitFor()
  await button(studioPane, '返回图面预检').click()
  await figPreview.waitFor()

  // Hybrid 2/3-level ObjectFinderPopover navigation across kinds:
  // 1) 3-level figure: Kind -> Subtype -> Leaf
  await figureBreadcrumb.getByRole('button', { name: objects.figureRich.title }).click()
  const finder = slot(detail, 'object-finder-popover')
  await finder.waitFor()
  assert.equal(await finder.getByRole('listbox').count(), 3, '3-level figure must show 3 columns')
  const col1 = finder.getByRole('listbox', { name: '第 1 级对象列表' })
  for (const kindLabel of ['文献调研', '科研构想', '实验记录', '数据集', '图表', '表格数据', '论文手稿']) {
    await col1.getByRole('option', { name: new RegExp(kindLabel) }).waitFor()
  }
  await finder.getByRole('listbox', { name: '第 2 级对象列表' }).getByRole('option', { name: /定量数据图/ }).click()
  await show('figureSkeleton', () =>
    finder.getByRole('listbox', { name: '第 3 级对象列表' }).getByRole('option', { name: new RegExp(objects.figureSkeleton.title) }).click(),
  )
  await slot(detail, 'batch2-figure-preview').getByText('未出图 · 占位骨架').waitFor()
  await button(detail, '绑定数据源').waitFor()
  await button(detail, '概念/拼版起步').waitFor()

  // 2) Switch from 3-level figureSkeleton to 2-level table via Finder
  await slot(detail, 'breadcrumb').getByRole('button', { name: objects.figureSkeleton.title }).click()
  await finder.waitFor()
  await finder.getByRole('listbox', { name: '第 1 级对象列表' }).getByRole('option', { name: /表格数据/ }).click()
  assert.equal(await finder.getByRole('listbox').count(), 2, '2-level table must show exactly 2 columns')
  await show('table', () =>
    finder.getByRole('listbox', { name: '第 2 级对象列表' }).getByRole('option', { name: new RegExp(objects.table.title) }).click(),
  )

  // Verify Table detail (2-level breadcrumb + [结构表 | 三线表] + 溯源与引用)
  assert.deepEqual(
    await slot(detail, 'breadcrumb').locator('[data-slot="breadcrumb-item"], [data-slot="breadcrumb-page"]').allTextContents(),
    ['表格数据', objects.table.title],
  )
  assert.deepEqual(await stages.getByRole('tab').allTextContents(), ['数据与交付', '溯源与引用'])
  const tableData = slot(detail, 'batch2-table-data')
  await tableData.getByText('脚本生成 · 只读').waitFor()
  await tableData.getByText('Proposed ★').waitFor()
  await tableData.getByRole('radio', { name: '三线表', exact: true }).click()
  await tableData.getByText('LaTeX 三线表预览').waitFor()
  await slot(tableData, 'code-block-content').filter({ hasText: '\\toprule' }).waitFor()
  await stages.getByRole('tab', { name: '溯源与引用' }).click()
  await slot(detail, 'batch2-table-lineage').getByText('脚本聚合 · draft/aggregate.py').waitFor()
  await slot(detail, 'batch2-table-lineage').getByRole('button', { name: '@test-Current' }).waitFor()
  await close('table')
  await close('figureSkeleton')
  await close('figureRich')

  // Verify Dataset Rich (strictly 2 tabs: 概览 / 文件 + FileTree + raw read-only footer)
  await show('datasetRich')
  assert.deepEqual(
    await slot(detail, 'breadcrumb').locator('[data-slot="breadcrumb-item"], [data-slot="breadcrumb-page"]').allTextContents(),
    ['数据集', objects.datasetRich.title],
  )
  assert.deepEqual(await stages.getByRole('tab').allTextContents(), ['概览', '文件'])
  await detail.getByText('Agent 构建').waitFor()
  await detail.getByText('仓内托管').waitFor()
  await detail.getByText('文件数').waitFor()
  await detail.getByText('总大小').waitFor()
  await detail.getByText('主要格式').waitFor()
  assert.doesNotMatch(await body.innerText(), /训练集|验证集|测试集|零泄漏|无泄漏|已通过泄漏检查/)
  await stages.getByRole('tab', { name: '文件' }).click()
  await slot(detail, 'file-tree').waitFor()
  await slot(detail, 'file-tree').getByText('cohort.csv').waitFor()
  await detail.getByText(/原材料文件（只读，不展开正文）/).waitFor()
  await close('datasetRich')

  // Verify Manuscript Rich (2-level breadcrumb + UnderlineMenuBar + TexVisualEditor + CodeBlock + LATEX_ENV_UNCONFIGURED)
  const { value: manuscriptRichDetail } = await show('manuscriptRich')
  assert.deepEqual(
    await slot(detail, 'breadcrumb').locator('[data-slot="breadcrumb-item"], [data-slot="breadcrumb-page"]').allTextContents(),
    ['论文手稿', objects.manuscriptRich.title],
  )
  assert.equal(await stages.count(), 0, 'Manuscript uses UnderlineMenuBar rather than StageTabs')
  const menuBar = detail.getByRole('menubar', { name: '论文手稿菜单' })
  await menuBar.waitFor()
  // Default view is check-audit (auditing + unresolved CRITICAL finding)
  await detail.getByText('NeurIPS · 投稿前检查').waitFor()
  await detail.getByText('正文数字与实验表格一致').waitFor()
  assert.equal(await button(detail, '导出投稿包 (.zip)').isDisabled(), true)
  const openManuscriptMenu = async (label, itemPattern) => {
    await menuBar.locator('[data-slot="underline-menu-trigger"]').filter({ hasText: label }).click()
    await ui.locator('[data-slot="underline-menu-content"]').getByRole('menuitem', { name: itemPattern }).click()
  }
  await openManuscriptMenu('规划', /图表清单/)
  await detail.getByText('显微拼版对照').waitFor()
  await openManuscriptMenu('正文', /LaTeX 源码/)
  await button(detail, 'references.bib').click()
  await slot(detail, 'code-block-content').filter({ hasText: 'synthetic2026fixture' }).waitFor()
  await openManuscriptMenu('正文', /阅读预览/)
  await slot(detail, 'block-tex-visual').waitFor()
  await openManuscriptMenu('正文', /PDF 成稿（匿名版）/)
  await detail.getByText('未配置 LaTeX 环境').waitFor()
  await detail.getByText('未检测到本地 LaTeX 环境，无法编译 PDF').waitFor()
  await button(detail, '前往设置配置 LaTeX').waitFor()
  await menuBar.locator('[data-slot="underline-menu-trigger"]').filter({ hasText: '导出' }).click()
  const exportMenu = ui.locator('[data-slot="underline-menu-content"]')
  assert.equal(await exportMenu.getByRole('menuitem', { name: /导出投稿包/ }).getAttribute('aria-disabled'), 'true')
  assert.equal(await exportMenu.getByRole('menuitem', { name: /下载 PDF/ }).getAttribute('aria-disabled'), 'true')
  await page.keyboard.press('Escape')
  await close('manuscriptRich')

  // Exercise the second canvas entry, and carry one reference to ComposerPanel
  // without sending a prompt or invoking an external model.
  await button(slot(ui, 'qc-question-node'), '测试 · 方案与记录').click()
  await show('experiment', 'question')
  await ask.click()
  await button(slot(ui, 'block-composer-panel'), `移除引用 ${objects.experiment.title}`).click()
  await close('experiment')
  await button(panel, '收起详情栏').click()
  await button(ui, '素材库').click()
  await ui.getByRole('radio', { name: '实验指标', exact: true }).click()
  const experiments = ui.locator('[data-slot="research-library"][data-view="experiments"]')
  // The default experiments view is the library dashboard. Its search results
  // expose the actual experiment-entry link, not the similarly named Object.
  const search = slot(experiments, 'research-library-search').getByRole('searchbox')
  const results = await read('experiments', () => search.fill(metric.methodName))
  assert.equal(results.params.get('q'), metric.methodName)
  assert.deepEqual(results.value.entries.map(row => row.entryId), [metric.entryId])
  const article = slot(experiments, 'experiment-library').getByRole('article').filter({ hasText: metric.methodName })
  await button(article, '查看出处').waitFor()
  const { value } = await read(`experiments/${metric.entryId}`, () => button(article, '查看出处').click())
  assert.equal(value.entryId, metric.entryId)
  const library = slot(panel, 'experiment-library-panel')
  await library.getByRole('tab', { name: '查指标' }).click()
  await slot(library, 'experiment-metric-row').filter({ hasText: metric.methodName }).waitFor()
  assert.equal(await detail.count(), 0)
  assert.deepEqual(writes, [], 'A preview, cancellation or reference caused an unexpected write')

  // Batch 2 backend guard & honest degradation probes (after read-only writes assertion).
  const tableReadonlyProbe = await page.evaluate(async ({ id, topicId }) => {
    const detailRes = await fetch(`/werden/api/objects/${id}/detail?topicId=${encodeURIComponent(topicId)}&kind=table`)
    const current = await detailRes.json()
    const res = await fetch(`/werden/api/objects/${id}/table`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        topicId,
        expectedRevision: current.draftRevision,
        rows: [{ id: 'baseline', label: 'Tampered', values: { period_ms: '999', delta_pct: '0', p_value: '1' } }],
      }),
    })
    return { status: res.status, body: await res.json() }
  }, { id: objects.table.id, topicId: objects.table.topicId })
  assert.equal(tableReadonlyProbe.status, 403)
  assert.equal(tableReadonlyProbe.body.code, 'TABLE_VALUES_READONLY')

  const latexProbe = await page.evaluate(async ({ id, topicId, expectedRevision }) => {
    const res = await fetch(`/werden/api/objects/${id}/manuscript/compile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topicId, expectedRevision, mode: 'blind' }),
    })
    return { status: res.status, body: await res.json() }
  }, { id: objects.manuscriptRich.id, topicId: objects.manuscriptRich.topicId, expectedRevision: manuscriptRichDetail.draftRevision })
  assert.equal(latexProbe.status, 200)
  assert.deepEqual([latexProbe.body.ok, latexProbe.body.degraded, latexProbe.body.code], [false, true, 'LATEX_ENV_UNCONFIGURED'])

  const treeProbe = await page.evaluate(async ({ id, topicId }) => {
    const res = await fetch(`/werden/api/objects/${id}/dataset/tree?topicId=${encodeURIComponent(topicId)}`)
    return { status: res.status, body: await res.json() }
  }, { id: objects.datasetRich.id, topicId: objects.datasetRich.topicId })
  assert.equal(treeProbe.status, 200)
  assert(treeProbe.body.fileTreeIndex?.totalFiles >= 3)

  await button(ui, '返回 DSH').click()
  await remnants.first().waitFor({ state: 'detached' })
  await entry.waitFor()
  assert.equal(await remnants.count(), 0)
  assert.equal(await entry.count(), 1)
  return { reads: receipts, layout, sharedReadOnly: true, cancelledFreeze: true, referenceOnly: true,
    batch2Verified: ['figureRich', 'figureSkeleton', 'table', 'datasetRich', 'manuscriptRich', 'finder2And3Level', 'TABLE_VALUES_READONLY', 'LATEX_ENV_UNCONFIGURED'],
    distinctExperimentTargets: metric.entryId, remainingRootsStylesAndSlots: 0, entries: 1 }
}

export async function checkObjectDetailPage(ctx, load, executablePath, mode = '--object-detail', makePdf) {
  const root = realpathSync(process.cwd())
  assert.equal(realpathSync(ctx.profileContext.home), join(root, 'dsh'))
  assert.equal(realpathSync(ctx.profileContext.dir), join(root, 'dsh', 'profiles', 'science-smoke'))
  assert(!process.env.DEEPSEEK_API_KEY && !process.env.MINERU_API_KEY)
  const origin = ctx.webServer.getOrigin()
  assert.equal(new URL(origin).hostname, '127.0.0.1')
  const rich = mode === '--object-detail-content'
  const fixture = rich
    ? await (await import('./object-detail-content.mjs')).seedContent(ctx, root, makePdf)
    : await seedObjectDetail(ctx.werdenWorkspace, root)
  if (fixture.status === 'EXTERNAL_REQUIRED') return fixture
  const topicId = fixture.topicId ?? fixture.objects?.survey?.topicId
  const topicTitle = ctx.werdenWorkspace.snapshot(undefined, true).topics.find(t => t.id === topicId)?.title
  const url = hostAuthenticatedUrl(ctx, origin)
  assert.equal(new URL(url).origin, origin)
  const mod = await load('playwright-core')
  const browser = await (mod.default ?? mod).chromium.launch({ executablePath, headless: true })
  try {
    const page = await browser.newPage({ viewport, colorScheme: 'light' })
    page.setDefaultTimeout(18000)
    let result
    if (mode === '--object-detail') result = await verifyPage(page, origin, url, fixture, topicTitle)
    else {
      const { entry, ui, remnants } = await enter(page, url, topicTitle)
      const scenario = rich ? (await import('./object-detail-content.mjs')).checkContent : (await import('./object-detail-visual.mjs')).checkVisual
      result = await scenario(page, ui, fixture)
      await button(ui, '返回 DSH').click()
      await remnants.first().waitFor({ state: 'detached' })
      await entry.waitFor()
      assert.equal(await remnants.count(), 0)
      assert.equal(await entry.count(), 1)
      Object.assign(result, { remainingRootsStylesAndSlots: 0, entries: 1 })
    }
    return { chromium: browser.version(), viewport, ...result }
  } catch (error) {
    // Playwright navigation errors can quote the authenticated first-load URL.
    throw new Error(error.message.replace(/https?:\/\/[^\s"']+/g, '[url]').slice(0, 1200), { cause: error })
  } finally {
    await browser.close()
  }
}
