// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import type { ExperimentReportView, ObjectDecisionReceipt, ObjectDetail, ReportEvidenceView, ReportGroupInput } from '@werden-science/dsh-contracts'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ObjectDetailViews } from '../src/client/object-detail-views.tsx'
import { currentGroup, groupInput, moveGroup } from '../src/client/object-detail-views/report-layout.ts'
import type { SaveReport } from '../src/client/object-detail-views/report-editor.tsx'

const hash = 'a'.repeat(64), newHash = 'b'.repeat(64), tableHash = 'e'.repeat(64)
const na = { status: 'na', note: '' } as const
const run = { runId: 'RUN1', label: '现版运行', source: 'external_import', role: 'main', status: 'completed',
  executedAt: '2026', parameters: {}, environment: { summary: '现版工况' }, rawArtifacts: [], headlineMetrics: { delta: 0 } } as const
const table = { tableId: 'T1', title: '对照表', kind: 'summary_table', filePath: 'draft/results/t.csv', format: 'csv',
  rowCount: 1, columns: [], sourceRunIds: ['RUN1'], l1InputHash: tableHash, sha256: tableHash } as const
const ref: ReportEvidenceView = { kind: 'resultTable', objectId: 'exp', itemId: 'T1', title: '原登记表', sha256: hash,
  revision: 3, changed: true, currentSha256: newHash, changeSummary: '原始文件与表有变动', available: true,
  runs: [{ ...run, label: '归档工况', environment: { summary: '冻结环境' } }], table, sameRunIds: [],
  file: { name: 't.csv', size: 24, text: 'value,tag\n1,ARCHIVED', format: 'csv', sha256: tableHash,
    address: `werden:experiment/exp/report/${hash}/file/t.csv` } }
const second: ReportEvidenceView = { kind: 'figure', objectId: 'fig', itemId: 'fig', title: '图稿', sha256: 'c'.repeat(64),
  revision: 3, changed: false, available: true, caption: '源图图注', reason: '同版来源已保留，超过本次预览上限' }
const view: ExperimentReportView = { editable: true, layoutHash: 'd'.repeat(64),
  groups: [{ id: 'G1', heading: '偏差', refs: [ref], changed: true, interpretation: '第一条解读' },
    { id: 'G2', heading: '趋势', refs: [second], changed: false, captionOverride: '本报告覆盖' }],
  candidates: [{ kind: ref.kind, objectId: ref.objectId, itemId: ref.itemId, title: '现版表', sha256: newHash }, second] }
const detail: ObjectDetail<'experiment'> = {
  kind: 'experiment', address: 'werden:experiment/exp', objectId: 'exp', topicId: 'topic', title: '测试',
  role: 'primary', sharedTopicCount: 1, source: 'draft', draftRevision: 5, snapshotKey: 'snapshot-a',
  versions: [1], version: 0, currentVersion: 1, capabilities: { freeze: true, rollback: false }, degraded: false,
  anchors: [], files: [{ name: 'results/t.csv', format: 'csv', size: 21, text: 'value,tag\n2,CURRENT',
    address: 'werden:file/object-preview/exp/draft-5/results/t.csv', sha256: newHash }], report: view,
  document: { schemaVersion: 1, protocol: { kind: 'exploratory', objective: '测量', variables: { independent: [], dependent: [], controlled: [] },
    baselines: [], successAndKillCriteria: { primaryMetric: '偏差', expectedDirection: 'lower', killThreshold: '未下降' },
    lock: { locked: false, postLockAmendments: [] } }, runs: [run], resultTables: [{ ...table, sha256: newHash }], repoRefs: [],
    evidenceChain: { evalIntegrityAudit: { overallStatus: 'pending', auditorAgentId: 'review', checks: { dataLeakage: na,
      metricSemantics: na, alignmentAndEdgeCases: na, formulaVsCode: na, conversionPenaltyChecks: [] } },
      finalVerdict: { status: 'pending', summary: '' }, claims: [] } },
}

let root: Root, host: HTMLElement, ctx: Context
const reload = vi.fn()
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  host = document.createElement('div')
  host.dataset.werdenUi = ''
  document.body.append(host)
  root = createRoot(host)
  ctx = new Context()
  ctx.effect(() => () => root.unmount())
  reload.mockClear()
})
afterEach(async () => {
  await act(async () => { await ctx.fiber.dispose() })
  expect(host.childNodes).toHaveLength(0)
  expect(document.querySelector('[data-slot="select-content"]')).toBeNull()
  host.remove()
  vi.unstubAllGlobals()
})
const render = (onSaveReport?: SaveReport, data: ObjectDetail<'experiment'> = detail,
  reportDecisions: readonly ObjectDecisionReceipt[] = []) => act(async () => {
  root.render(createElement(ObjectDetailViews, { detail: data, onOpenAddress: vi.fn(), onReload: reload, reportDecisions,
    ...(onSaveReport && { onSaveReport }) }))
})
const find = (name: string) => [...host.querySelectorAll('button')].find(b =>
  b.textContent?.replace(/^[▸▾]/, '') === name || b.getAttribute('aria-label') === name)
const click = (name: string) => act(async () => {
  const target = find(name)
  if (!target) throw Error(`Missing action: ${name}`)
  target.click()
})
const write = (textarea: HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, value)
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
})

describe('experiment finding groups', () => {
  it('retains the old record after changes and never follows a run merely because its ID was reused', async () => {
    await render()
    expect(host.textContent).toContain('ARCHIVED')
    expect(host.textContent).toContain('原始文件与表有变动')
    expect(host.textContent).toContain('本报告覆盖')
    expect(host.textContent).not.toMatch(/CURRENT|源图图注|调整编排/)
    await click('查看证据')
    expect(host.textContent).toContain('冻结环境')
    expect(host.textContent).not.toContain('现版工况')
    expect(find('查看运行 RUN1')).toBeUndefined()
  })

  it('keeps deferred archive bytes in their group, never in the ordinary file menu, and verifies hash, address and ID', async () => {
    const fileId = 'f'.repeat(64)
    const { file, ...other } = ref
    const retained = { ...file!, fileId }
    const deferred = { ...other, fileId, reason: '超出预览预算' }
    const snapshot = { ...detail, fileIndex: [{ fileId, name: retained.name, format: retained.format,
      sha256: retained.sha256, state: 'available', archive: true, size: retained.size }],
      report: { ...view, groups: [{ ...view.groups[0]!, refs: [deferred] }] } } as const
    const load = vi.fn().mockResolvedValueOnce({ ...retained, address: detail.files[0]!.address })
      .mockResolvedValueOnce({ ...retained, sha256: newHash }).mockResolvedValueOnce(retained)
    await act(async () => root.render(createElement(ObjectDetailViews, {
      detail: snapshot, onOpenAddress: vi.fn(), onLoadFile: load,
    })))
    expect(load).not.toHaveBeenCalled()
    expect(host.textContent).not.toMatch(/ARCHIVED|CURRENT|载入文件/)
    await click('载入归档图表')
    expect(host.textContent).toContain('归档来源与本版登记不匹配')
    await click('载入归档图表')
    expect(host.textContent).not.toContain('ARCHIVED')
    await click('载入归档图表')
    expect(host.textContent).toContain('ARCHIVED')
    expect(host.textContent).not.toContain('CURRENT')
    expect(load.mock.calls.every(([id]) => id === fileId)).toBe(true)
  })

  it('only jumps to a matching archived run, then returns to the exact expanded control', async () => {
    const matching = { ...ref, runs: [run], changed: false, sameRunIds: ['RUN1'] }
    await render(undefined, { ...detail, report: { ...view, groups: [{ ...view.groups[0]!, refs: [matching], changed: false }] } })
    await click('查看证据')
    await click('查看运行 RUN1')
    expect(host.textContent).toContain('现版工况')
    await click('返回证据')
    expect(document.activeElement).toBe(find('查看运行 RUN1'))
    expect(host.textContent).toContain('ARCHIVED')
  })

  it('limits unavailable, shared, historical and revoked snapshots to reading with no fallback preview', async () => {
    const save = vi.fn()
    const missing = { ...view, groups: [{ ...view.groups[0]!, refs: [{ ...ref, available: false, reason: '此版来源不可取回' }] }] }
    await render(save, { ...detail, report: missing })
    expect(host.textContent).toContain('此版来源不可取回')
    expect(host.textContent).not.toMatch(/CURRENT|ARCHIVED|调整编排/)
    await render(save, { ...detail, role: 'shared' })
    expect(find('调整编排')).toBeUndefined()
    await render(save, { ...detail, source: 'version', version: 1 })
    expect(find('调整编排')).toBeUndefined()
    expect(save).not.toHaveBeenCalled()
  })

  it('moves entire groups with no changes to source values; double activation produces one request', async () => {
    const save = vi.fn<SaveReport>().mockResolvedValue({ status: 'applied', draftRevision: 6 })
    await render(save)
    await click('调整编排')
    expect(find('保存顺序')).toBeUndefined()
    await click('上移 趋势')
    expect(host.querySelector<HTMLInputElement>('input')?.value).toBe('趋势')
    expect(document.activeElement).toBe(host.querySelector('input'))
    const action = find('保存顺序')!
    await act(async () => { action.click(); action.click() })
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0]![0]).toEqual([...view.groups].reverse().map(groupInput))
    expect(JSON.stringify(save.mock.calls[0]![0])).not.toMatch(/ARCHIVED|CURRENT|runs|metadata|revision|源图图注/)
    expect(view.groups[0]!.heading).toBe('偏差')
    expect(host.textContent).toContain('编排已保存')
  })

  it('proposes scoped changes to captions, interpretation and all source fingerprints without simulating approval', async () => {
    const save = vi.fn<SaveReport>().mockResolvedValue({ status: 'pending', draftRevision: 5, decisionId: 'proposal' })
    await render(save)
    await click('调整编排')
    await click('整组采用最新来源')
    const inputs = host.querySelectorAll<HTMLTextAreaElement>('textarea')
    await write(inputs[0]!, '仅本报告使用')
    await write(inputs[1]!, '拟议解读')
    expect(host.textContent).toContain('第一条解读')
    await click('提交编排建议')
    const proposed = save.mock.calls[0]![0][0]!
    expect(proposed).toMatchObject({ heading: '偏差', captionOverride: '仅本报告使用', interpretation: '拟议解读' })
    expect(proposed.refs[0]).toEqual({ kind: 'resultTable', objectId: 'exp', itemId: 'T1', sha256: newHash })
    expect(host.textContent).toContain('等待在对话中确认')
    expect(host.textContent).not.toMatch(/已保存|确认更新|接受修改|批准|拒绝/)
    expect(host.textContent).toContain('ARCHIVED')
    expect(second.caption).toBe('源图图注')
  })

  it('retains conflicting changes for comparison without automatic replay and rereads only after explicit discard', async () => {
    const save = vi.fn<SaveReport>().mockRejectedValue(Object.assign(Error('冲突'), { status: 409 }))
    await render(save)
    await click('调整编排')
    await write(host.querySelector('textarea')!, '本地未提交')
    await click('提交编排建议')
    expect(host.querySelector('textarea')!.value).toBe('本地未提交')
    expect(host.textContent).toContain('原稿：偏差')
    expect(host.textContent).toContain('未覆盖新稿')
    expect(find('提交编排建议')).toBeUndefined()
    expect(reload).not.toHaveBeenCalled()
    await click('放弃本地差异并重读')
    expect(reload).toHaveBeenCalledOnce()
    expect(save).toHaveBeenCalledOnce()
  })

  it.each(['declined', 'expired', 'failed', 'conflict', 'unknown'] as const)(
    'reconciles %s against the exact pending ID and permits a controlled reread', async status => {
      const save = vi.fn<SaveReport>().mockResolvedValue({ status: 'pending', draftRevision: 5, decisionId: 'me' })
      const receipt = { objectId: detail.objectId, topicId: detail.topicId, sessionId: 'session', id: 'me', status }
      await render(save, detail, [{ ...receipt, id: 'old', status: 'applied' }, { ...receipt, objectId: 'other', status: 'pending' }])
      await click('调整编排')
      await write(host.querySelector('textarea')!, '修订图注')
      await click('提交编排建议')
      await render(save, detail, [{ ...receipt, id: 'other', status: 'applied' }])
      expect(host.textContent).toContain('等待在对话中确认')
      await render(save, detail, [receipt])
      expect(host.textContent).not.toMatch(/等待在对话中确认|编排已保存/)
      expect(find('调整编排')).toBeUndefined()
      await click('重新读取报告')
      expect(reload).toHaveBeenCalledOnce()
      expect(save).toHaveBeenCalledOnce()
    })

  it('does not allow editing during a recovered same-object pending decision', async () => {
    const save = vi.fn()
    const pending = { objectId: detail.objectId, topicId: detail.topicId, sessionId: 'session', id: 'me', status: 'pending' } as const
    await render(save, detail, [pending])
    expect(find('调整编排')).toBeUndefined()
    expect(host.textContent).toContain('等待在对话中确认')
    await render(save, { ...detail, objectId: 'B', address: 'werden:experiment/B' }, [pending])
    expect(find('调整编排')).toBeDefined()
    expect(save).not.toHaveBeenCalled()
  })

  it('aborts pending submissions and loses transient changes when leaving the snapshot', async () => {
    let signal: AbortSignal | undefined
    const save: SaveReport = (_groups, token) => { signal = token; return new Promise(() => {}) }
    await render(save)
    await click('调整编排')
    await click('下移 偏差')
    await click('保存顺序')
    expect(signal?.aborted).toBe(false)
    await render(save, { ...detail, snapshotKey: 'other', role: 'shared' })
    expect(signal?.aborted).toBe(true)
    expect(host.querySelector('textarea')).toBeNull()
  })

  it('rejects a partial refresh, duplicate references and out-of-bounds moves', () => {
    const rows: readonly ReportGroupInput[] = view.groups.map(groupInput)
    expect(currentGroup([ref, second], [second])).toBeUndefined()
    expect(currentGroup([ref, ref], view.candidates)).toBeUndefined()
    expect(currentGroup([ref, second], view.candidates)?.map(r => r.sha256)).toEqual([newHash, second.sha256])
    expect(moveGroup(rows, 0, -1)).toBe(rows)
  })

  it('requires an archived figure file digest to match ref.fileSha256 before rendering', async () => {
    const createUrl = vi.fn(() => 'blob:archived-fig')
    const revokeUrl = vi.fn()
    const origCreate = URL.createObjectURL
    const origRevoke = URL.revokeObjectURL
    URL.createObjectURL = createUrl
    URL.revokeObjectURL = revokeUrl
    try {
      const svgHash = '7'.repeat(64)
      const figureRef: ReportEvidenceView = {
        ...second,
        fileSha256: svgHash,
        file: {
          name: 'plot.svg',
          format: 'svg',
          size: 30,
          text: '<svg><text>ARCHIVED_FIG</text></svg>',
          sha256: '8'.repeat(64),
          address: `werden:experiment/exp/report/${second.sha256}/file/plot.svg`,
        },
      }
      await render(undefined, { ...detail, report: { ...view, groups: [{ id: 'G2', heading: '趋势', refs: [figureRef], changed: false }] } })
      expect(host.querySelector('[data-slot="document-preview"]')).toBeNull()

      await render(undefined, {
        ...detail,
        report: { ...view, groups: [{ id: 'G2', heading: '趋势', refs: [{ ...figureRef, fileSha256: undefined }], changed: false }] },
      })
      expect(host.querySelector('[data-slot="document-preview"]')).toBeNull()

      await render(undefined, {
        ...detail,
        report: { ...view, groups: [{ id: 'G2', heading: '趋势', refs: [{ ...figureRef, file: { ...figureRef.file!, sha256: svgHash } }], changed: false }] },
      })
      expect(host.querySelector('[data-slot="document-preview"]')).not.toBeNull()
      await act(async () => { await ctx.fiber.dispose() })
    } finally {
      URL.createObjectURL = origCreate
      URL.revokeObjectURL = origRevoke
    }
  })
})
