// Real owner-browser reading after the seven test objects have been registered.
import assert from 'node:assert/strict'
import { captureViewport } from './object-detail-visual.mjs'
import { caption, digest, diff, iteration, mean, question, resultCsv, runId, tableId } from './object-detail-content-fixture.mjs'
export { seedContent } from './object-detail-content-turns.mjs'

const slot = (root, name) => root.locator(`[data-slot="${name}"]`)
const button = (root, name) => root.getByRole('button', { name, exact: true })

export async function checkContent(page, ui, fixture) {
  const { objects, topicId, sessions, anchorId, paperTitle } = fixture
  const origin = new URL(page.url()).origin
  const panel = slot(ui, 'research-detail')
  const detail = slot(panel, 'object-detail')
  const tabs = slot(detail, 'research-stage-tabs')
  const reads = []
  const submitted = []
  const session = sessions['werden-experiment'].sessionId
  page.on('request', req => {
    const { pathname } = new URL(req.url())
    if (req.method() !== 'GET' && /^\/werden\/api\/(?:objects\/|sessions\/[^/]+\/(?:prompt|object-decisions|permissions)|runs\/approve)/.test(pathname)) {
      submitted.push(`${req.method()} ${pathname}`)
    }
  })
  const waitRead = path => page.waitForResponse(res => {
    const url = new URL(res.url())
    return url.origin === origin && url.pathname === `/werden/api/${path}` && res.request().method() === 'GET'
  })
  async function open(kind, label) {
    const { id, title } = objects[kind]
    const target = ui.locator(`[data-slot="qc-object-node"][data-object-kind="${kind}"]`).filter({ hasText: title })
    await target.waitFor()
    const [response] = await Promise.all([waitRead(`objects/${id}/detail`), target.click()])
    assert.equal(response.status(), 200, `Failed detail request for ${kind}`)
    const row = await response.json()
    const version = kind === 'survey' ? 1 : 0
    assert.deepEqual([row.kind, row.objectId, row.topicId, row.source, row.version], [kind, id, topicId, version ? 'version' : 'draft', version])
    assert(row.document && row.snapshotKey, `No structured ${kind} in the returned snapshot`)
    await panel.locator(`[data-slot="object-detail"][data-object-id="${id}"][data-version="${version}"]`).waitFor()
    if (kind === 'manuscript') {
      await detail.getByRole('menubar', { name: '论文手稿菜单' }).waitFor()
    } else {
      await tabs.getByRole('tab', { selected: true }).waitFor()
      assert.equal(await tabs.getByRole('tab', { selected: true }).innerText(), label, `Unexpected first stage: ${kind}`)
    }
    reads.push(`${kind}:${label}`)
    return row
  }
  const select = name => tabs.getByRole('tab', { name, exact: true }).click()
  async function close(kind) {
    await button(panel, `关闭页签 ${objects[kind].title}`).click()
    await detail.waitFor({ state: 'detached' })
  }

  // Re-open the actual experiment session. The browser requests its own queue;
  // do not create or answer a decision, or manipulate permissions to get here.
  await button(ui, '会话历史').click()
  const sessionButton = ui.getByRole('list', { name: '历史会话' }).locator(`[data-session-id="${session}"]`)
  await sessionButton.waitFor()
  const [snapshot, queue] = await Promise.all([
    waitRead(`sessions/${session}`), waitRead(`sessions/${session}/object-decisions`), sessionButton.click(),
  ])
  assert.equal(snapshot.status(), 200)
  const live = await snapshot.json()
  assert.equal(live.binding.topicId, topicId)
  assert.equal(live.binding.sessionId, session)
  assert.equal(live.capabilities.objectDecisions, true)
  assert.equal(queue.status(), 200)
  const decisions = await queue.json()
  assert.deepEqual([decisions.sessionId, decisions.topicId, decisions.pending], [session, topicId, []])
  await ui.locator(`[data-slot="research-session-history"][data-active-session="${session}"]`).waitFor()
  await ui.getByRole('radio', { name: '画布', exact: true }).click()

  const exp = await open('experiment', '结果与证据')
  const [table] = exp.document.resultTables
  assert.deepEqual([table.tableId, table.sha256, table.sourceRunIds], [tableId, digest(resultCsv), [runId]])
  assert.equal(table.tableObjectId, objects.table.id)
  assert.deepEqual(exp.report.groups, [])
  assert(exp.report.candidates.some(c => c.kind === 'figure' && c.objectId === objects.figure.id))
  assert(exp.report.candidates.some(c => c.kind === 'resultTable' && c.itemId === tableId))
  await slot(detail, 'experiment-results-overview').waitFor()
  await slot(detail, 'result-carousel').getByText('已核对同版内容').waitFor()
  await slot(detail, 'document-sheet').getByRole('cell', { name: String(mean), exact: true }).waitFor()
  const evidenceBtn = detail.getByRole('button', { name: /^查看证据/ })
  if (await evidenceBtn.count()) {
    await evidenceBtn.first().click()
    const jump = button(detail, `查看运行 ${runId}`)
    await jump.waitFor()
    await captureViewport(page, 'content-experiment')
    await jump.click()
    await detail.getByText('测试脚本内计算，非外部实验').waitFor()
    await button(detail, '返回证据').click()
    await jump.waitFor()
    assert(await jump.evaluate(el => el.matches(':focus')), 'Did not restore evidence position')
  } else {
    await captureViewport(page, 'content-experiment')
    await select('运行记录')
    await slot(detail, 'experiment-runs-summary').waitFor()
    await slot(detail, 'run-ledger-row').filter({ hasText: runId }).getByRole('button').first().click()
    await detail.getByText('测试脚本内计算，非外部实验').waitFor()
    await select('结果与证据')
  }
  const edit = detail.getByRole('button', { name: '调整编排', exact: true }).last()
  const editable = exp.report.editable && ['workspace-write', 'danger-full-access'].includes(live.permission)
  if (editable) {
    await edit.click()
    for (const title of ['测试序列周期均值', '合成周期分布']) {
      await detail.getByRole('combobox', { name: '新增发现组' }).click()
      await ui.getByRole('option').filter({ hasText: title }).click()
    }
    await button(detail, '上移 合成周期分布').press('Enter')
    const inputs = detail.getByRole('textbox', { name: '发现标题' })
    assert.equal(await inputs.first().inputValue(), '合成周期分布')
    await detail.getByRole('textbox', { name: '本报告图注' }).first().fill('仅供测试：未提交的实验报告图注')
    await button(detail, '提交编排建议').waitFor()
    await button(detail, '取消编排').click()
    await edit.waitFor()
  }
  await close('experiment')

  const tableDetail = await open('table', '数据与交付')
  assert.equal(tableDetail.document.sourceMode, 'script_generated')
  assert.deepEqual(
    await slot(detail, 'breadcrumb').locator('[data-slot="breadcrumb-item"], [data-slot="breadcrumb-page"]').allTextContents(),
    ['表格数据', objects.table.title],
  )
  const tableData = slot(detail, 'batch2-table-data')
  await tableData.getByText('脚本生成 · 只读').waitFor()
  await tableData.getByText('Tab.1').waitFor()
  await tableData.getByText(String(mean)).first().waitFor()
  await tableData.getByRole('radio', { name: '三线表', exact: true }).click()
  await slot(tableData, 'code-block-content').filter({ hasText: '\\toprule' }).waitFor()
  await select('溯源与引用')
  await slot(detail, 'batch2-table-lineage').getByRole('button', { name: `@${runId}` }).waitFor()
  await close('table')

  const figure = await open('figure', '图面与预检')
  const figPreview = slot(detail, 'batch2-figure-preview')
  const image = figPreview.getByRole('img').first()
  await image.waitFor()
  await image.evaluate(el => el.decode())
  assert.equal(figure.document.dataBindings[0].boundInputHash, table.l1InputHash)
  await button(figPreview, '展开图注草稿').click()
  await figPreview.getByText(caption).first().waitFor()
  await figPreview.getByText(tableId).first().waitFor()
  assert.equal(await tabs.getByRole('tab', { name: '质量检查' }).count(), 0)
  await captureViewport(page, 'content-figure')
  const originalWidth = (await panel.boundingBox()).width
  await button(figPreview, 'Tavotto 精修').click()
  const studioPane = slot(detail, 'tavotto-detail-pane')
  await studioPane.waitFor()
  await button(studioPane, '返回图面预检').click()
  await figPreview.waitFor()
  await image.waitFor()
  assert.equal((await panel.boundingBox()).width, originalWidth)
  await select('子板与溯源')
  await slot(detail, 'batch2-figure-spec').getByText(/binding-1/).waitFor()
  await close('figure')

  const sample = await open('dataset', '概览')
  assert.equal(sample.document.splitManifest.scan.rowCount, 4)
  assert.deepEqual(await tabs.getByRole('tab').allTextContents(), ['概览', '文件'])
  await detail.getByText('Agent 构建').waitFor()
  await detail.getByText('仓内托管').waitFor()
  await detail.getByText('用于界面测试的周期样本').waitFor()
  await detail.getByText('文件数').waitFor()
  await detail.getByText('总大小').waitFor()
  await detail.getByText('主要格式').waitFor()
  assert.doesNotMatch(await detail.innerText(), /每行代表|训练集|验证集|测试集|未发现重叠|零泄漏/)
  await captureViewport(page, 'content-dataset')
  await select('文件')
  await slot(detail, 'file-tree').waitFor()
  await slot(detail, 'file-tree').getByText('period.csv').waitFor()
  await detail.getByText(/原材料文件（只读，不展开正文）/).waitFor()
  await close('dataset')

  const idea = await open('idea', '候选对比')
  assert.equal(idea.document.selected.length, 0)
  await detail.getByText('C1 · 滑动均值').waitFor()
  assert.equal(await tabs.getByRole('tab', { name: '构想与假设' }).count(), 0)
  await captureViewport(page, 'content-idea')
  // Verify the hybrid 2/3-level Breadcrumb Finder Popover opens cleanly from the current object title
  await slot(detail, 'breadcrumb').getByRole('button', { name: objects.idea.title }).click()
  const finder = slot(detail, 'object-finder-popover')
  await finder.waitFor()
  assert.equal(await finder.getByRole('listbox').count(), 3)
  await captureViewport(page, 'content-finder')
  await finder.getByRole('listbox', { name: '第 1 级对象列表' }).getByRole('option', { name: /表格数据/ }).click()
  assert.equal(await finder.getByRole('listbox').count(), 2)
  await page.keyboard.press('Escape')
  await finder.waitFor({ state: 'detached' })
  await select('全部与淘汰')
  await detail.getByText(iteration.attacks[0].critique).waitFor()
  await close('idea')

  const survey = await open('survey', '问题与回答')
  assert.equal(survey.document.citationAudit.unverifiedCiteCount, 0)
  assert.equal(survey.document.questionEvidence[0].support[0].parseId, fixture.parseId)
  assert.equal(survey.anchors[0].id, anchorId)
  const positions = survey.paperRefs.find(row => row.title === paperTitle).occurrences
  assert.equal(positions.length, 2)
  assert(positions[0].start < positions[1].start && positions.every(row => row.anchorId === anchorId))
  await detail.getByText(question).waitFor()
  await select('综述正文')
  const cites = slot(slot(detail, 'markdown-view-body'), 'citation-badge')
  await cites.nth(1).waitFor()
  assert.equal(await cites.count(), 2)
  const inline = slot(detail, 'markdown-citation-detail')
  for (const index of [0, 1]) {
    await cites.nth(index).click()
    await inline.filter({ hasText: fixture.parseId }).waitFor()
    assert.equal(await inline.getAttribute('data-occurrence'), String(index))
    assert.equal(await cites.nth(index).getAttribute('aria-expanded'), 'true')
    assert.equal(await cites.nth(1 - index).getAttribute('aria-expanded'), 'false')
    await inline.getByText(paperTitle).waitFor()
    await inline.getByText(survey.anchors[0].quote).waitFor()
  }
  const surveyTab = panel.getByRole('tablist', { name: '详情页签' }).getByRole('tab', { name: objects.survey.title, exact: true })
  const originalTab = await surveyTab.getAttribute('id')
  await captureViewport(page, 'content-survey')
  await button(inline, '打开论文原文').click()
  await button(panel, '返回调研').click()
  await inline.filter({ hasText: fixture.parseId }).waitFor()
  assert.equal(await inline.getAttribute('data-occurrence'), '1')
  assert.equal(await surveyTab.getAttribute('id'), originalTab)
  assert.equal(await surveyTab.getAttribute('aria-selected'), 'true')
  await select('引用文献')
  await detail.getByText(paperTitle).waitFor()
  await slot(detail, 'paper-table-row').filter({ hasText: paperTitle }).click()
  await detail.getByText(`第 ${positions[1].line} 行 · 偏移`).waitFor()
  await close('survey')
  await button(panel, '收起详情栏').click()

  const manuscript = await open('manuscript', '正文')
  assert.equal(manuscript.document.meaningRiskDiffs[0].decision, 'pending')
  await slot(detail, 'block-tex-visual').waitFor()
  const menuBar = detail.getByRole('menubar', { name: '论文手稿菜单' })
  const openManuscriptMenu = async (label, itemPattern) => {
    await menuBar.locator('[data-slot="underline-menu-trigger"]').filter({ hasText: label }).click()
    await ui.locator('[data-slot="underline-menu-content"]').getByRole('menuitem', { name: itemPattern }).click()
  }
  await openManuscriptMenu('正文', /润色建议/)
  await detail.getByText(diff.before, { exact: true }).waitFor()
  await detail.getByText(diff.after, { exact: true }).waitFor()
  await openManuscriptMenu('正文', /LaTeX 源码/)
  const deferred = manuscript.fileIndex.filter(file => file.state === 'available')
  assert.equal(deferred.length, 1)
  assert.equal(deferred[0].name, 'note-8.txt')
  assert(!manuscript.files.some(f => f.name === deferred[0].name))
  const [requested] = await Promise.all([
    waitRead(`objects/${objects.manuscript.id}/preview`),
    detail.getByRole('button', { name: new RegExp(deferred[0].name) }).click(),
  ])
  assert.equal(requested.status(), 200)
  const params = new URL(requested.url()).searchParams
  assert.deepEqual([params.get('topicId'), params.get('snapshotKey'), params.get('fileId')], [topicId, manuscript.snapshotKey, deferred[0].fileId])
  const extra = await requested.json()
  assert.equal(extra.text, '只读补充记录 8')
  assert.equal(extra.sha256, digest(extra.text))
  await slot(detail, 'code-block-content').filter({ hasText: extra.text }).waitFor()
  await detail.getByRole('button', { name: /^main\.md/ }).click()
  await captureViewport(page, 'content-manuscript')
  assert.equal(live.capabilities.manuscriptSelection, true)
  await button(detail, '@ 提问').click()
  const chip = slot(ui, 'block-composer-panel').getByRole('button', { name: new RegExp(`移除引用 ${objects.manuscript.title}`) })
  await chip.waitFor()
  await captureViewport(page, 'content-selection')
  await chip.click()
  assert.deepEqual(submitted, [], 'A read-only action initiated a write, approval or prompt')
  return { reads, model: 'scripted; real DSH tool receipts; synthetic inputs only', sessions,
    ownerSessionQueue: { sessionId: session, topicId, pending: 0 }, approvalsAnswered: 0, editorCancellation: editable,
    survey: { anchorId, occurrences: positions.length, parseId: fixture.parseId },
    measuredRows: sample.document.splitManifest.scan.rowCount, manuscript: 'pending, unchanged',
    deferredPreview: extra.name, manuscriptAskReference: 'reference only', figureReturn: 'same width, no sidecar started', inlineOccurrences: [0, 1] }
}
