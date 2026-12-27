import { describe, expect, it } from 'vitest'
import {
  createWerdenApiClient,
  formatSessionUpdatedLabel,
  loadSurfaceData,
  SNAPSHOT_ROUTE,
  surfaceDataFromSnapshot,
  watchLibraryUpdates,
} from '../src/client/research-source.ts'

const snapshot = {
  topics: [
    { id: 'topic-a', title: '前缘钝化', summary: '热防护与升阻比', phase: 'survey', updatedAt: 1 },
    { id: 'topic-b', title: '空课题', phase: 'idea', updatedAt: 2 },
  ],
  nodes: [
    { id: 'node-1', topicId: 'topic-a', kind: 'literature', title: '调研', status: 'completed', position: { x: 12, y: 34 } },
    { id: 'node-2', topicId: 'topic-a', kind: 'manuscript', title: '结论', status: 'needs-review', position: { x: 0, y: 0 } },
    { id: 'node-3', topicId: 'topic-a', kind: 'mystery', title: '未知', status: 'unknown', position: {} },
  ],
  edges: [
    { id: 'edge-1', fromNodeId: 'node-1', toNodeId: 'node-2', relation: 'derives' },
    { id: 'edge-2', fromNodeId: 'node-1', toNodeId: 'missing', relation: 'cites' },
    { id: 'edge-3', fromNodeId: 'node-1', toNodeId: 'node-2', relation: 'unknown' },
  ],
  bindings: [
    { sessionId: 's1', topicId: 'topic-a', nodeId: 'node-1', role: 'node', presetId: 'werden-literature', title: '文献会话' },
    { sessionId: 's2', topicId: 'topic-a', nodeId: null, role: 'topic', presetId: 'werden-supervisor', title: '课题主会话' },
  ],
  presets: [
    { id: 'werden-supervisor', enabled: true, title: '小准 · 课题总控' },
    { id: 'custom-1', enabled: true, title: '自定义分身' },
    { id: 'archived', enabled: false, title: '已归档' },
  ],
  cursor: 7,
}

describe('research snapshot mapping', () => {
  it('keeps placements separate while projecting external references and topic aggregate edges', () => {
    const data = surfaceDataFromSnapshot({ ...snapshot,
      nodes: [{ id: 'shared', topicId: 'topic-a', kind: 'dataset', position: { x: 12, y: 34 } },
        { id: 'shared', topicId: 'topic-b', kind: 'dataset', position: { x: 56, y: 78 }, placementRevision: 2 }],
      topicCanvases: [{ topicId: 'topic-b', ghostObjects: [{ objectId: 'external', kind: 'figure', title: 'Figure', originTopicId: 'topic-a', originTopicTitle: '源课题' }],
        edges: [{ id: 'reference', fromNodeId: 'external', toNodeId: 'shared', relation: 'inspires', crossTopic: true }] }],
      topicEdges: [{ id: 'pair', fromTopicId: 'topic-a', toTopicId: 'topic-b', sharedObjectIds: ['shared'], crossEdgeIds: ['reference'], crossObjectIds: ['external'] }],
    })
    expect(data?.graphNodes).toMatchObject([
      { id: 'shared', topicId: 'topic-a', x: 12, y: 34 },
      { id: 'shared', topicId: 'topic-b', x: 56, y: 78, placementRevision: 2 },
      { id: 'external', kind: 'figure', topicId: 'topic-b', ghost: { topicId: 'topic-a', topicTitle: '源课题' } },
    ])
    expect(data?.edges).toMatchObject([{ id: 'reference', topicId: 'topic-b', crossTopic: true }, { id: 'pair', objectIds: ['shared', 'external'] }])
    expect(data?.topics?.find(t => t.id === 'topic-b')?.nodes.map(n => n.id)).toEqual(['shared'])
  })
  it('maps OIDC account state from snapshot refreshes without leaking token fields', () => {
    const consoleUrl = 'https://accounts.werdenai.com/realms/werden/account/'
    const auth = surfaceDataFromSnapshot({
      ...snapshot,
      account: {
        status: 'authenticated',
        apiConfigured: false,
        user: { id: 'oidc-researcher', email: 'lin@lab.edu.cn', username: '林夏', emailVerified: true },
        oidc: {
          phase: 'authenticated',
          user: { displayName: '林夏', email: 'lin@lab.edu.cn', emailVerified: true, username: 'linxia' },
          registrationEnabled: true,
          phoneVerificationEnabled: false,
          accountConsoleUrl: consoleUrl,
          issuer: 'https://accounts.werdenai.com/realms/werden',
          expiresAt: '2026-12-25T07:05:00.000Z',
          // Malformed/legacy payloads must never carry secrets into renderer state.
          accessToken: 'secret-access-token',
          refreshToken: 'secret-refresh-token',
          idToken: 'secret-id-token',
          codeVerifier: 'secret-verifier',
        },
      },
    })
    expect(auth?.account?.oidc).toEqual({
      phase: 'authenticated',
      user: { displayName: '林夏', email: 'lin@lab.edu.cn', emailVerified: true, username: 'linxia' },
      registrationEnabled: true,
      phoneVerificationEnabled: false,
      accountConsoleUrl: consoleUrl,
      issuer: 'https://accounts.werdenai.com/realms/werden',
      expiresAt: '2026-12-25T07:05:00.000Z',
    })
    expect(JSON.stringify(auth?.account)).not.toMatch(/secret-|accessToken|refreshToken|idToken|codeVerifier/)
    expect(auth?.account?.user).toEqual({
      id: 'oidc-researcher',
      email: 'lin@lab.edu.cn',
      username: '林夏',
      emailVerified: true,
    })
    // No plugin-side default provider is invented when the host snapshot omits one.
    expect(auth?.account).not.toHaveProperty('providerId')

    // Cancelled state survives the snapshot mapping as an error/cancelled OIDC state, not as plain unauthenticated.
    const cancelled = surfaceDataFromSnapshot({
      ...snapshot,
      account: {
        status: 'unauthenticated',
        apiConfigured: false,
        oidc: {
          phase: 'error',
          error: { code: 'OIDC_CANCELLED', message: '登录已取消，可随时重新登录。', cancelled: true },
          registrationEnabled: false,
          // Registration is a host PKCE flow now; any static URL field from an older host must never reach the renderer.
          registrationUrl: 'https://accounts.werdenai.com/realms/werden/protocol/openid-connect/registrations',
          phoneVerificationEnabled: true,
          accountConsoleUrl: consoleUrl,
        },
      },
    })
    expect(cancelled?.account?.oidc).toEqual({
      phase: 'error',
      error: { code: 'OIDC_CANCELLED', message: '登录已取消，可随时重新登录。', cancelled: true },
      registrationEnabled: false,
      phoneVerificationEnabled: true,
      accountConsoleUrl: consoleUrl,
    })
    expect(cancelled?.account?.oidc).not.toHaveProperty('registrationUrl')

    // First-screen registration capability and pending authorization URL are preserved.
    const pending = surfaceDataFromSnapshot({
      ...snapshot,
      account: {
        status: 'unauthenticated',
        apiConfigured: false,
        oidc: {
          phase: 'pending',
          authorizationUrl: 'https://accounts.werdenai.com/realms/werden/protocol/openid-connect/auth?state=s1',
          registrationEnabled: true,
          accountConsoleUrl: consoleUrl,
        },
      },
    })
    expect(pending?.account?.oidc).toMatchObject({
      phase: 'pending',
      registrationEnabled: true,
      authorizationUrl: 'https://accounts.werdenai.com/realms/werden/protocol/openid-connect/auth?state=s1',
    })
  })

  it('maps topics, nodes, edges, bindings and enabled presets into the workbench seam', () => {
    const data = surfaceDataFromSnapshot(snapshot)
    expect(data).toBeDefined()
    expect(data?.topics?.map(topic => topic.title)).toEqual(['前缘钝化', '空课题'])

    const survey = data?.topics?.[0]?.nodes.find(node => node.id === 'node-1')
    expect(survey).toMatchObject({ kind: 'survey', state: 'done' })
    expect(survey).not.toHaveProperty('sessions')
    expect(data?.topics?.[0]?.sessions).toEqual([
      { id: 's1', title: '文献会话', updatedLabel: '暂无活动', agentId: 'werden-literature' },
      { id: 's2', title: '课题主会话', updatedLabel: '暂无活动', agentId: 'werden-supervisor' },
    ])
    expect(data?.topics?.[0]?.nodes.map(node => node.kind)).toEqual(['survey', 'manuscript'])

    expect(data?.graphNodes?.[0]).toMatchObject({ id: 'node-1', x: 12, y: 34 })
    // Edges to unknown nodes and unknown relations are dropped, never invented.
    expect(data?.edges).toEqual([{ id: 'edge-1', source: 'node-1', target: 'node-2', kind: 'derives' }])

    expect(data?.agents).toEqual([
      { id: 'werden-supervisor', name: '小准 · 课题总控', role: 'Auto', kind: 'auto', description: '统筹派活。不确定找谁时，先跟小准说。' },
      { id: 'custom-1', name: '自定义分身', role: '', kind: 'custom', description: '' },
    ])
    // Demo inspirations point at demo topic ids and must not survive real topics.
    expect(data?.inspirations).toEqual([])
    const running = surfaceDataFromSnapshot({ ...snapshot, runningSessionIds: ['s2', 'missing'] })
    expect(running?.topics?.[0]?.sessions?.[0]).not.toHaveProperty('running')
    expect(running?.topics?.[0]?.sessions?.[1]).toMatchObject({ id: 's2', running: true })
  })

  it('renders host last-activity time instead of the empty placeholder dash', () => {
    const now = Date.now()
    const data = surfaceDataFromSnapshot({ ...snapshot, sessionUpdatedAt: { s1: now - 30_000, s2: now } })
    expect(data?.topics?.[0]?.sessions?.map(session => session.updatedLabel)).toEqual(['刚刚', '刚刚'])
  })

  it('prefers the binding activity stamp and lists newer sessions first', () => {
    const now = Date.now()
    const recent = now - 20_000
    const older = now - 90_000
    const data = surfaceDataFromSnapshot({
      ...snapshot,
      bindings: [
        { ...snapshot.bindings[0], sessionId: 'old', updatedAt: older },
        { ...snapshot.bindings[1], sessionId: 'new', updatedAt: recent },
        { ...snapshot.bindings[0], sessionId: 'plain' },
      ],
      sessionUpdatedAt: { old: now },
    })
    expect(data?.topics?.[0]?.sessions).toEqual([
      { id: 'new', title: '课题主会话', updatedAt: recent, updatedLabel: '刚刚', agentId: 'werden-supervisor' },
      { id: 'old', title: '文献会话', updatedAt: older, updatedLabel: '1 分钟前', agentId: 'werden-literature' },
      { id: 'plain', title: '文献会话', updatedLabel: '暂无活动', agentId: 'werden-literature' },
    ])
  })

  it('formats recent, same-day, yesterday, same-year and older activity, and says so when the host has none', () => {
    const now = new Date(2026, 11, 10, 9, 30, 0).getTime()
    const at = (hour: number, minute: number, day = 10, month = 11, year = 2026) => new Date(year, month, day, hour, minute).getTime()
    expect(formatSessionUpdatedLabel(at(9, 25), now)).toBe('5 分钟前')
    expect(formatSessionUpdatedLabel(at(8, 5), now)).toBe('今天 08:05')
    expect(formatSessionUpdatedLabel(at(22, 10, 9), now)).toBe('昨天 22:10')
    expect(formatSessionUpdatedLabel(at(7, 3, 3), now)).toBe('12-03')
    expect(formatSessionUpdatedLabel(at(23, 59, 31, 11, 2025), now)).toBe('2025-12-31')
    expect(formatSessionUpdatedLabel(undefined)).toBe('暂无活动')
    expect(formatSessionUpdatedLabel(0)).toBe('暂无活动')
  })

  it('shows a figure as its own Object kind and retains the topic session preset', () => {
    const data = surfaceDataFromSnapshot({ ...snapshot,
      nodes: [{ ...snapshot.nodes[0], kind: 'figure' }],
      bindings: [{ ...snapshot.bindings[0], presetId: 'werden-figures' }],
      presets: [{ id: 'werden-figures', title: '科研图表' }],
    })
    expect(data?.graphNodes?.[0]).toMatchObject({ id: 'node-1', kind: 'figure' })
    expect(data?.sessionPresets?.s1).toBe('werden-figures')
    expect(data?.agents?.[0]?.role).toBe('科研图表')
  })
  it('maps real figure materials, image URLs, glossary terms, papers, and honest degradation from snapshot', () => {
    const rich = surfaceDataFromSnapshot({
      ...snapshot,
      materials: [
        {
          materialId: 'mat-fig-1',
          paperId: 'p-1',
          parseId: 'parse-1',
          kind: 'figure',
          title: 'Raw Title',
          caption: 'Fig. 1. Architecture with PSNR tracking.',
          captionZh: '图 1：具备 PSNR 跟踪的系统架构。',
          summaryTagZh: '3DGS-SLAM 双线程总架构',
          paperType: 'method',
          figureTaxonomy: 'architecture',
          page: 2,
          paperTitle: 'RTG-SLAM',
          imageName: 'fig1.png',
          starred: true,
          manualTags: ['核心主图'],
          topicIds: ['topic-a'],
          ocrBlocks: [{ id: 'ocr-1', text: 'Tracking', bbox: [100, 120, 280, 160] }],
          structuredTranslation: {
            hasDenseText: true,
            titleZh: '双线程结构',
            sections: [{ label: '前端', sourceText: 'Pose Tracking', zhText: '位姿跟踪' }],
          },
          tableNotes: {
            notesOriginal: 'Notes: F2M=Frame-to-Model.',
            abbreviations: [{ abbr: 'F2M', expansionEn: 'Frame-to-Model', expansionZh: '帧到模型' }],
          },
          deepExplanation: {
            summaryZh: '',
            degraded: true,
            reason: 'VISION_LLM_NOT_CONFIGURED',
            metricDirections: [{ metric: 'PSNR', direction: 'higher_better', symbol: '↑' }],
          },
          qaInsights: [
            { id: 'qa-1', questionSummary: 'PSNR 怎么看？', distilledZh: '数值越高越清晰。', createdAt: 1733500000000 },
          ],
        },
      ],
      glossaryTerms: [
        {
          termKey: 'slam',
          canonicalTerm: 'SLAM',
          zhShortTitle: '同步定位与建图',
          zhExplanation: '边估计位姿边建图。',
          sourceType: 'baidu_baike',
          baiduUrl: 'https://baike.baidu.com/item/SLAM',
        },
      ],
      papers: [
        {
          paperId: 'p-1',
          title: 'RTG-SLAM',
          authors: ['Peng Z.', 'Li H.'],
          venue: 'CVPR',
          venueAbbr: 'CVPR',
          publicationKind: 'conference',
          publishedYm: '2024-06',
          publishedPrecision: 'month',
          domains: ['3D Vision', 'SLAM'],
          migrationStatus: 'v3_ready',
          year: 2024,
          stage: 'ready',
          hasPdf: true,
          topicIds: ['topic-a'],
          paperType: 'method',
        },
        {
          paperId: 'p-no-year',
          title: 'Undated Preprint',
          authors: ['Unknown'],
          venue: null,
          publicationKind: 'preprint',
          preprintYm: '2025-03',
          migrationStatus: 'legacy_pending',
          year: null,
          stage: 'needs-parse',
          hasPdf: false,
          topicIds: ['topic-a'],
        },
      ],
      retrieval: { mode: 'keyword', degraded: true, reason: '本地 FTS5 关键词检索' },
    })

    expect(rich?.materials).toHaveLength(1)
    expect(rich?.materials?.[0]).toMatchObject({
      id: 'mat-fig-1',
      title: '3DGS-SLAM 双线程总架构',
      imageSrc: '/werden/api/materials/mat-fig-1/image',
      starred: true,
      manualTags: ['核心主图'],
      ocrBlocks: [{ id: 'ocr-1', text: 'Tracking', bbox: [100, 120, 280, 160] }],
    })
    expect(rich?.materials?.[0]?.deepExplanation?.summaryZh).toContain('VISION_LLM_NOT_CONFIGURED')
    expect(rich?.materials?.[0]?.structuredTranslation).toMatchObject({
      hasDenseText: true,
      titleZh: '双线程结构',
      sections: [{ label: '前端', sourceText: 'Pose Tracking', zhText: '位姿跟踪' }],
    })
    expect(rich?.glossaryTerms?.[0]).toMatchObject({ termKey: 'slam', sourceType: 'baidu_baike' })
    expect(rich?.papers?.[0]).toMatchObject({
      id: 'p-1',
      authors: 'Peng Z., Li H.',
      venueAbbr: 'CVPR',
      publishedYm: '2024-06',
      domains: ['3D Vision', 'SLAM'],
      migrationStatus: 'v3_ready',
      stage: 'ready',
      hasPdf: true,
    })
    expect(rich?.papers?.[1]).toMatchObject({
      id: 'p-no-year',
      venue: '',
      publicationKind: 'preprint',
      preprintYm: '2025-03',
      migrationStatus: 'legacy_pending',
    })
    expect(rich?.papers?.[1]?.year).toBeUndefined()
    expect(rich?.retrieval).toEqual({ mode: 'keyword', degraded: true, reason: '本地 FTS5 关键词检索' })
  })

  it('maps experiments, experimentLandscape and textMaterials from snapshot and calls M3 bridge endpoints via createWerdenApiClient', async () => {
    const rich = surfaceDataFromSnapshot({
      ...snapshot,
      experiments: [{
        entryId: 'exp-1',
        paperId: 'p-1',
        paperTitle: 'RTG-SLAM',
        parseId: 'parse-1',
        sentenceId: 'sent-1',
        sentenceQuote: 'RTG-SLAM achieves 31.2 dB PSNR.',
        page: 5,
        documentChecksum: 'chk-1',
        provenanceStatus: 'live',
        publishedYm: '2024-06',
        updatedAt: 100,
        taskDomain: '3DGS SLAM',
        methodName: 'RTG-SLAM',
        dataset: 'Replica',
        setting: 'Room-0',
        metrics: [{ metricName: 'PSNR', value: 31.2, unit: 'dB', direction: 'higher_better' }],
        tags: ['实时重建'],
        conclusionZh: 'RTG-SLAM 在 Replica 上取得 31.2 dB PSNR。',
      }],
      experimentLandscape: { totalEntries: 1, domains: [] },
      textMaterials: [{
        entryId: 'tm-1',
        paperId: 'p-1',
        parseId: 'parse-1',
        sentenceId: 'sent-1',
        documentChecksum: 'chk-1',
        originalText: 'RTG-SLAM achieves 31.2 dB PSNR.',
        zhTranslation: 'RTG-SLAM 取得 31.2 dB PSNR。',
        sectionTag: 'Results',
        intentTag: '实验涨点归因',
        topicTags: ['3DGS', 'SLAM'],
        page: 5,
        rects: null,
        provenanceStatus: 'live',
        createdAt: 100,
        updatedAt: 100,
      }],
      autoOrganize: {
        enabled: true,
        running: true,
        stage: 'texts',
        totalPdfPapers: 4,
        completedPapers: 2,
        queuedPapers: 2,
        failedPapers: 0,
        currentPaperId: 'p-1',
        currentPaperTitle: 'RTG-SLAM',
        lastError: null,
        updatedAt: 200,
      },
    })
    expect(rich?.experiments?.[0]).toMatchObject({ entryId: 'exp-1', methodName: 'RTG-SLAM', publishedYm: '2024-06' })
    expect(rich?.experimentLandscape).toEqual({ totalEntries: 1, domains: [] })
    expect(rich?.textMaterials?.[0]).toMatchObject({ entryId: 'tm-1', intentTag: '实验涨点归因' })
    expect(rich?.autoOrganize).toMatchObject({ running: true, stage: 'texts', totalPdfPapers: 4, completedPapers: 2, currentPaperTitle: 'RTG-SLAM' })

    const calls: Array<{ url: string; method: string; body?: unknown }> = []
    const client = createWerdenApiClient((async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(url),
        method: init?.method ?? 'GET',
        ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}),
      })
      return new Response(JSON.stringify({ ok: true, entries: [], rows: [] }), { status: 200 })
    }) as typeof fetch)

    await client.enrichMaterial('m1')
    await client.askMaterialQuestion('m1', 'why?')
    await client.distillMaterialQa('m1', { requestKey: 'k1', questionSummary: 'why', distilledZh: 'because' })
    await client.patchMaterial('m1', { starred: true, topicId: 'topic-a' })
    await client.fetchPaperReader('p1')
    await client.curatePaperText('p1')
    await client.recallTextMaterials({ sectionTag: 'Results', q: 'PSNR' })
    await client.saveWritingDraft('d1', { content: 'test' })
    await client.recallWriting({ draftText: 'test' })
    await client.listExperiments({ dataset: 'Replica' })
    await client.createExperiment({ methodName: 'Ours' })
    await client.updateExperimentTags('exp-1', ['tag1'])
    await client.compareExperiments({ myMethodName: 'Ours', dataset: 'Replica', myMetrics: [] })
    await client.fetchAutoOrganizeStatus()
    await client.triggerAutoOrganizeScan('p-1')
    await client.fetchQuestionCanvas('t-1')
    await client.acceptQuestionProposal('prop-1', { focusTier: 'spark' })
    await client.rejectQuestionProposal('prop-2')
    await client.setQuestionFocusTier('q-1', 'active')

    expect(calls.map(c => `${c.method} ${c.url}`)).toEqual([
      'POST /werden/api/materials/m1/enrich',
      'POST /werden/api/materials/m1/qa',
      'POST /werden/api/materials/m1/qa-distill',
      'PATCH /werden/api/materials/m1',
      'GET /werden/api/papers/p1/reader',
      'POST /werden/api/papers/p1/text-materials/curate',
      'GET /werden/api/text-materials/recall?sectionTag=Results&q=PSNR',
      'PUT /werden/api/writing/drafts/d1',
      'POST /werden/api/writing/recall',
      'GET /werden/api/experiments?dataset=Replica',
      'POST /werden/api/experiments',
      'PATCH /werden/api/experiments/exp-1',
      'POST /werden/api/experiments/compare',
      'GET /werden/api/auto-organize/status',
      'POST /werden/api/auto-organize/scan',
      'GET /werden/api/question-canvas?topicId=t-1',
      'POST /werden/api/question-canvas/proposals/prop-1/accept',
      'POST /werden/api/question-canvas/proposals/prop-2/reject',
      'PATCH /werden/api/question-canvas/questions/q-1/focus',
    ])
  })

  it('projects questionCanvas from bridge snapshots when present', () => {
    const qcSnapshot = {
      ...snapshot,
      questionCanvas: {
        rules: [],
        questions: [],
        questionEdges: [],
        objects: [],
        objectLinks: [],
        proposals: [],
      },
    }
    const data = surfaceDataFromSnapshot(qcSnapshot)
    expect(data?.questionCanvas).toEqual(qcSnapshot.questionCanvas)
  })

  it('triggers live snapshot refresh when question-canvas-updated events arrive', async () => {
    const ac = new AbortController()
    let refreshed = 0
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({ cursor: 2, events: [{ seq: 2, type: 'question-canvas-updated', payload: {} }] }),
        { status: 200 },
      )) as typeof fetch

    await watchLibraryUpdates(
      1,
      ac.signal,
      async () => {
        refreshed += 1
        ac.abort()
      },
      fetchImpl,
    )
    expect(refreshed).toBe(1)
  })

  it('returns no seam data when the snapshot has no topics', () => {
    expect(surfaceDataFromSnapshot({})).toBeUndefined()
    expect(surfaceDataFromSnapshot({ topics: [] })).toBeUndefined()
    expect(surfaceDataFromSnapshot(null)).toBeUndefined()
  })
})

describe('research snapshot loading', () => {
  it('reads the owner route with same-origin credentials', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = []
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init })
      return new Response(JSON.stringify(snapshot), { status: 200 })
    }) as typeof fetch

    const data = await loadSurfaceData(fetchImpl)
    expect(calls[0]?.url).toBe(SNAPSHOT_ROUTE)
    expect(calls[0]?.init?.credentials).toBe('same-origin')
    expect(data?.topics).toHaveLength(2)
  })

  it('cancels a pending probe when its surface exits', async () => {
    const controller = new AbortController()
    const pending = loadSurfaceData(async (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
    }), controller.signal)
    controller.abort()
    expect(await pending).toBeUndefined()
  })

  it('degrades to undefined on non-owner, offline and malformed answers', async () => {
    const forbidden = (async () => new Response('{"code":"FORBIDDEN"}', { status: 403 })) as typeof fetch
    expect(await loadSurfaceData(forbidden)).toBeUndefined()

    const offline = (async () => { throw new Error('bridge row disabled') }) as typeof fetch
    expect(await loadSurfaceData(offline)).toBeUndefined()

    const malformed = (async () => new Response('not json', { status: 200 })) as typeof fetch
    expect(await loadSurfaceData(malformed)).toBeUndefined()
  })

  it('maps runningAgentIds and coalesces object/figure/ingest events on the single cursor stream while ignoring session-delta', async () => {
    const mapped = surfaceDataFromSnapshot({ ...snapshot, runningAgentIds: ['werden-figures', 'werden-literature'] })
    expect(mapped?.runningAgentIds).toEqual(['werden-figures', 'werden-literature'])

    const ac = new AbortController()
    const refreshes: Array<unknown> = []
    let batchIdx = 0
    const batches = [
      { cursor: 8, events: [{ type: 'session-delta', payload: { text: 'streaming' } }] },
      { cursor: 10, events: [{ type: 'figure-version-frozen', payload: { objectId: 'f1', version: 1 } }] },
      {
        cursor: 12,
        events: [
          { type: 'object-created', payload: { objectId: 'o2' } },
          { type: 'digup-model-progress', payload: { name: 'mmproj-vision.gguf', bytes: 50, total: 100 } },
        ],
      },
    ]
    const fetchImpl = (async () => {
      const next = batches[batchIdx++]
      if (!next) {
        ac.abort()
        return new Response(JSON.stringify({ cursor: 12, events: [] }), { status: 200 })
      }
      return new Response(JSON.stringify(next), { status: 200 })
    }) as typeof fetch

    await watchLibraryUpdates(
      7,
      ac.signal,
      async progress => {
        refreshes.push(progress ?? null)
      },
      fetchImpl,
    )
    expect(refreshes).toEqual([null, { name: 'mmproj-vision.gguf', bytes: 50, total: 100 }])
  })

  it('maps the optional OIDC account summary cleanly and preserves null when the account plugin is disabled', () => {
    const disabled = surfaceDataFromSnapshot({ ...snapshot, account: null })
    expect(disabled?.account).toBeNull()

    const authed = surfaceDataFromSnapshot({
      ...snapshot,
      account: {
        status: 'authenticated',
        apiConfigured: true,
        degradedReason: null,
        providerId: 'host-compat-id',
        user: { id: 'u1', email: 'dr@lab.edu.cn', username: 'Dr', emailVerified: true },
        // Foreign payload fields must never reach renderer state: the projection whitelists keys.
        activeOrg: { id: 'org1', kind: 'lab', name: '气动课题组', role: 'member' },
        arbitraryExtra: { nested: true },
      },
    })
    // Exact equality proves the mapping only forwards the whitelisted OIDC summary fields.
    expect(authed?.account).toEqual({
      status: 'authenticated',
      apiConfigured: true,
      providerId: 'host-compat-id',
      user: { id: 'u1', email: 'dr@lab.edu.cn', username: 'Dr', emailVerified: true },
      degradedReason: null,
    })
  })

  it('projects external runtime as agentBrand and preserves binding model on topic sessions', () => {
    const projected = surfaceDataFromSnapshot({
      ...snapshot,
      topics: [{ id: 't-1', title: '多智能体联调', summary: '', phase: 'survey', updatedAt: 1 }],
      bindings: [
        { sessionId: 's-ext', topicId: 't-1', presetId: 'werden-lab-claude', title: 'Claude 检索', runtime: 'claude-code', model: 'claude-sonnet-4-5', state: 'active', updatedAt: 200 },
        { sessionId: 's-native', topicId: 't-1', presetId: 'werden-supervisor', title: '小准主线', runtime: 'dsh-native', model: 'deepseek-chat', state: 'active', updatedAt: 100 },
      ],
    })
    const sessions = projected?.topics?.[0]?.sessions ?? []
    expect(sessions).toHaveLength(2)
    expect(sessions[0]).toMatchObject({ id: 's-ext', agentId: 'werden-lab-claude', agentBrand: 'claude-code', model: 'claude-sonnet-4-5' })
    expect(sessions[1]).toMatchObject({ id: 's-native', agentId: 'werden-supervisor', model: 'deepseek-chat' })
    expect(sessions[1]?.agentBrand).toBeUndefined()
  })
})

it('refreshes on each terminal session or specialist signal', async () => {
  const ac = new AbortController()
  const events = [{ type: 'session-message', payload: { eventType: 'turn/end' } },
    { type: 'session-message', payload: { eventType: 'turn/error' } }, { type: 'specialist-report' }]
  let count = 0
  let index = 0
  await watchLibraryUpdates(0, ac.signal, async () => { count++ }, async () => {
    if (index === events.length) ac.abort()
    const event = events[index++]
    return Response.json({ cursor: index, events: event ? [event] : [] })
  })
  expect(count).toBe(3)
})
