// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { useLibrarySearch, projectNewMaterial, buildLibrarySearchParams } from '../src/client/use-library-search.ts'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
it('debounces queries, preserves semantic order and cannot overwrite a new view with a stale response', async () => {
  vi.useFakeTimers()
  const pending: Array<{ url: URL; signal: AbortSignal; resolve: (value: Response) => void }> = []
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => new Promise<Response>(resolve => pending.push({ url: new URL(url, 'http://localhost'), signal: init.signal!, resolve })))
  const root = createRoot(document.createElement('div'))
  let hook!: ReturnType<typeof useLibrarySearch>
  const data = { papers: [{ id: 'p1', title: 'Quantum physics', authors: 'Zhang', venue: 'Nature', year: 2023 }], materials: [{ id: 'known', title: 'English caption', manualTags: ['existing-rich-tag'] }] }
  function Harness() { hook = useLibrarySearch({ real: true, data: data as never }); return null }
  const tick = () => act(async () => vi.advanceTimersByTimeAsync(210).then(() => undefined))
  try {
    act(() => root.render(createElement(Harness)))
    act(() => hook.onSearch('materials', '物理'))
    act(() => hook.onSearch('materials', '流体 & gas'))
    await tick()
    expect(pending).toHaveLength(1)
    expect(pending[0]!.url.searchParams.get('q')).toBe('流体 & gas')
    await act(async () => pending[0]!.resolve(Response.json({ materials: [{ materialId: 'new', title: 'Aerodynamic flow', kind: 'figure' }, { materialId: 'known' }], tier: 'R2', mode: 'image', degraded: false })))
    expect(hook.rows.materials?.map(m => m.id)).toEqual(['new','known'])
    expect(hook.rows.materials?.[1]?.manualTags).toEqual(['existing-rich-tag'])
    expect(hook.tier).toBe('R2')
    act(() => hook.onSearch('sentences', '磁通量'))
    await tick()
    expect(pending[1]!.url.pathname).toBe('/werden/api/text-materials/recall')
    act(() => hook.onSearch('experiments', 'Accuracy'))
    expect(pending[1]!.signal.aborted).toBe(true)
    await tick()
    expect(pending[2]!.url.pathname).toBe('/werden/api/experiments')
    await act(async () => pending[2]!.resolve(Response.json({ entries: [{ entryId: 'exp' }] })))
    await act(async () => pending[1]!.resolve(Response.json({ entries: [{ entryId: 'stale' }] })))
    expect(hook.rows.experiments?.[0]?.entryId).toBe('exp')
    expect(hook.rows.textMaterials).toBeUndefined()
    act(() => hook.onSearch('papers', 'ZHANG'))
    expect(hook.rows.papers?.[0]?.id).toBe('p1')
    act(() => hook.onSearch('papers', ' '))
    expect(hook.rows).toEqual({})
    expect(hook.loading).toBe(false)
    act(() => hook.onSearch('sentences', '热流'))
    await tick()
    await act(async () => pending[3]!.resolve(Response.json({ message: 'unexpected backend diagnostic' }, { status: 503 })))
    expect(hook.rows.textMaterials).toEqual([])
    expect(hook.error).toBe('检索服务暂不可用，请重试。')
  } finally { act(() => root.unmount()) }
})

it('preserves V3 material fields in projectNewMaterial and forwards active filters on materials and text recall', async () => {
  const projected = projectNewMaterial({
    materialId: 'mat-v3-1',
    paperId: 'paper-42',
    kind: 'table',
    title: 'Table 1',
    summaryTitleZh: '主流方法在 Replica 上的定量对比',
    captionEn: 'Table 1: Quantitative comparison on Replica.',
    captionZh: '表 1：Replica 数据集上的定量对比。',
    figureType: 'result_table',
    venueAbbr: 'CVPR',
    venueFull: 'IEEE/CVF Conference on Computer Vision and Pattern Recognition',
    publishedYm: '2025-06',
    publishedPrecision: 'month',
    effectiveDomains: ['3D Vision', 'SLAM'],
    purposePrimary: { l1: 'results_comparison', l2: '主实验结果对比' },
    purposeSecondary: [{ l1: 'validation_analysis', l2: '消融分析' }],
    purposeStatus: 'confirmed',
    imageName: 'table1.png',
    page: 6,
    ocrBlocks: [{ id: 'ocr-1', text: 'PSNR 34.5 dB', bbox: [0.1, 0.2, 0.4, 0.3] }],
    tableNotes: {
      notesOriginal: 'Bold indicates best result.',
      notesZh: '加粗表示最优结果。',
      abbreviations: [{ abbr: 'PSNR', expansionEn: 'Peak Signal-to-Noise Ratio', expansionZh: '峰值信噪比' }],
    },
    deepExplanation: {
      summaryZh: '本表展示所提方法在渲染质量与速度上的综合优势。',
      keyTakeaways: ['PSNR 提升 1.2 dB', '帧率达到 90 FPS'],
      metricDirections: [{ metric: 'PSNR', direction: 'higher_better', symbol: '↑', noteZh: '越高越优' }],
    },
    qaInsights: [{ id: 'qa-1', questionSummary: '为何更快？', distilledZh: '引入剪枝策略减少冗余高斯。', createdAt: '2025-07-01' }],
  })
  expect(projected).toBeDefined()
  expect(projected?.summaryTitleZh).toBe('主流方法在 Replica 上的定量对比')
  expect(projected?.caption).toBe('Table 1: Quantitative comparison on Replica.')
  expect(projected?.captionZh).toBe('表 1：Replica 数据集上的定量对比。')
  expect(projected?.figureTaxonomy).toBe('result_table')
  expect(projected?.venueAbbr).toBe('CVPR')
  expect(projected?.effectiveDomains).toEqual(['3D Vision', 'SLAM'])
  expect(projected?.purposePrimary).toEqual({ l1: 'results_comparison', l2: '主实验结果对比' })
  expect(projected?.ocrBlocks).toEqual([{ id: 'ocr-1', text: 'PSNR 34.5 dB', bbox: [0.1, 0.2, 0.4, 0.3] }])
  expect(projected?.tableNotes).toEqual({
    notesOriginal: 'Bold indicates best result.',
    notesZh: '加粗表示最优结果。',
    abbreviations: [{ abbr: 'PSNR', expansionEn: 'Peak Signal-to-Noise Ratio', expansionZh: '峰值信噪比' }],
  })
  expect(projected?.deepExplanation).toEqual({
    summaryZh: '本表展示所提方法在渲染质量与速度上的综合优势。',
    keyTakeaways: ['PSNR 提升 1.2 dB', '帧率达到 90 FPS'],
    metricDirections: [{ metric: 'PSNR', direction: 'higher_better', symbol: '↑', noteZh: '越高越优' }],
  })
  expect(projected?.qaInsights).toEqual([
    { id: 'qa-1', questionSummary: '为何更快？', distilledZh: '引入剪枝策略减少冗余高斯。', createdAt: '2025-07-01' },
  ])

  const flatPurposeProjected = projectNewMaterial({
    materialId: 'mat-flat-purpose',
    title: 'Fig 2',
    purposeL1: 'method_system',
    purposeL2: '模块架构',
  })
  expect(flatPurposeProjected?.purposePrimary).toEqual({ l1: 'method_system', l2: '模块架构' })

  const matParams = buildLibrarySearchParams('materials', '3DGS', {
    kind: 'figure',
    purposeL1: 'method_system',
    domains: ['3D Vision', 'SLAM'],
    venues: ['CVPR'],
    starred: true,
    paperType: 'all',
  })
  expect(matParams.get('q')).toBe('3DGS')
  expect(matParams.get('kind')).toBe('figure')
  expect(matParams.get('purposeL1')).toBe('method_system')
  expect(matParams.get('domains')).toBe('3D Vision,SLAM')
  expect(matParams.get('venues')).toBe('CVPR')
  expect(matParams.get('starred')).toBe('true')
  expect(matParams.has('paperType')).toBe(false)

  vi.useFakeTimers()
  const requests: URL[] = []
  vi.stubGlobal('fetch', (url: string) => {
    requests.push(new URL(url, 'http://localhost'))
    return Promise.resolve(
      url.includes('text-materials/recall')
        ? Response.json({ entries: [] })
        : Response.json({
            materials: [{
              materialId: 'mat-live-v3',
              title: 'Fig 3',
              ocrBlocks: [{ id: 'b1', text: 'Encoder', bbox: [0, 0, 1, 1] }],
              deepExplanation: { summaryZh: '编码器结构解读' },
              purposePrimary: { l1: 'method_system', l2: '网络结构' },
            }],
          }),
    )
  })
  const root = createRoot(document.createElement('div'))
  let hook!: ReturnType<typeof useLibrarySearch>
  function Harness() {
    hook = useLibrarySearch({
      real: true,
      filters: {
        materials: { kind: 'figure', purposeL1: 'method_system', domains: ['SLAM'] },
        sentences: { sectionTag: 'Method', intentTag: '机理解释', topicTags: ['3DGS', 'SLAM'] },
      },
    })
    return null
  }
  const tick = () => act(async () => vi.advanceTimersByTimeAsync(210).then(() => undefined))
  try {
    act(() => root.render(createElement(Harness)))
    act(() => hook.onSearch('materials', 'encoder'))
    await tick()
    expect(requests[0]!.pathname).toBe('/werden/api/materials')
    expect(requests[0]!.searchParams.get('q')).toBe('encoder')
    expect(requests[0]!.searchParams.get('kind')).toBe('figure')
    expect(requests[0]!.searchParams.get('purposeL1')).toBe('method_system')
    expect(requests[0]!.searchParams.get('domains')).toBe('SLAM')
    expect(hook.rows.materials?.[0]?.ocrBlocks).toEqual([{ id: 'b1', text: 'Encoder', bbox: [0, 0, 1, 1] }])
    expect(hook.rows.materials?.[0]?.deepExplanation?.summaryZh).toBe('编码器结构解读')
    expect(hook.rows.materials?.[0]?.purposePrimary).toEqual({ l1: 'method_system', l2: '网络结构' })

    act(() => hook.onSearch('sentences', 'covariance'))
    await tick()
    expect(requests[1]!.pathname).toBe('/werden/api/text-materials/recall')
    expect(requests[1]!.searchParams.get('q')).toBe('covariance')
    expect(requests[1]!.searchParams.get('sectionTag')).toBe('Method')
    expect(requests[1]!.searchParams.get('intentTag')).toBe('机理解释')
    expect(requests[1]!.searchParams.get('topicTags')).toBe('3DGS,SLAM')
  } finally { act(() => root.unmount()) }
})
