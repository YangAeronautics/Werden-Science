import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { awaitParsedPaper } from '../../../literature/core/tests/parse-fixtures.ts'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as agents from '@werden-science/dsh-agents'
import * as bridge from '@werden-science/dsh-bridge'
import * as literature from '@werden-science/dsh-literature'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

function buildStoredZip(files: Readonly<Record<string, Buffer>>): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  for (const [name, data] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(data) >>> 0
    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    nameBuf.copy(local, 30)
    localParts.push(local, data)

    const central = Buffer.alloc(46 + nameBuf.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    nameBuf.copy(central, 46)
    centralParts.push(central)
    offset += local.length + data.length
  }
  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(Object.keys(files).length, 8)
  eocd.writeUInt16LE(Object.keys(files).length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...localParts, centralBuf, eocd])
}

function vectorPaperPdf(): Buffer {
  const stream = [
    'BT /F1 14 Tf 120 800 Td (Encoder) Tj ET',
    'BT /F1 14 Tf 320 800 Td (Gaussian) Tj ET',
    'BT /F1 14 Tf 520 800 Td (Decoder) Tj ET',
    'BT /F1 14 Tf 720 800 Td (Rasterizer) Tj ET',
  ].join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1000 1000] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let body = '%PDF-1.4\n'
  const offsets = [0]
  for (const [i, obj] of objects.entries()) {
    offsets.push(body.length)
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`
  }
  const xref = body.length
  body +=
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets
      .slice(1)
      .map(n => `${String(n).padStart(10, '0')} 00000 n \n`)
      .join('') +
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body)
}

const SURVIVING_METHOD_SENTENCE =
  'We propose a motion-aware covariance regularizer to suppress outlier Gaussians during tracking.'
const REMOVED_INTRO_SENTENCE =
  'Early dense SLAM pipelines suffer from severe catastrophic drift under dynamic occlusion.'
const REPLICA_QUANT_SENTENCE =
  'On Replica, MotionGS achieves 36.42 dB PSNR and 0.42 cm ATE RMSE at 45 fps.'

function buildMineruZip(version: 1 | 2): Buffer {
  const sentencesV1 = [
    REMOVED_INTRO_SENTENCE,
    'Real-time neural scene reconstruction requires compact geometric primitives and stable gradients.',
    'Prior NeRF-based systems struggle with per-ray volume integration bottlenecks in high-resolution rooms.',
    'Unlike implicit MLPs, explicit 3D Gaussians allow fast differentiable tile rasterization.',
    'However, naive Gaussian densification produces floating artifacts when camera motion is rapid.',
    SURVIVING_METHOD_SENTENCE,
    'Our keyframe pool balances photometric residual minimization with isotropic scale regularization.',
    'Because anisotropic Gaussians elongate along viewing rays, depth supervision prevents geometric collapse.',
    'We design a dual-thread architecture separating frontend tracking from backend map refinement.',
    'During frontend tracking, frame-to-model alignment optimizes camera poses using Huber-weighted residuals.',
    'During backend mapping, adaptive pruning removes transparent primitives whose opacity falls below threshold.',
    'In Experiment Setup, we evaluate on Replica and ScanNet++ using standard RGB-D protocols.',
    'All models are trained on a single RTX 4090 GPU with Adam optimizer and cosine learning rate decay.',
    REPLICA_QUANT_SENTENCE,
    'On ScanNet++, MotionGS obtains 28.90 dB PSNR and 0.88 SSIM with 1.15 cm ATE.',
    'Ablation studies demonstrate that covariance regularization improves PSNR by 1.35 dB on dynamic scenes.',
    'A key limitation is increased VRAM consumption when scene extent exceeds indoor room scale.',
    'Future work will investigate hierarchical octree pruning to mitigate memory overhead.',
  ]
  const sentencesV2 = [
    'Revised introduction highlights real-time Gaussian splatting stability across indoor sequences.',
    ...sentencesV1.slice(1),
  ]
  const textBlocks = (version === 1 ? sentencesV1 : sentencesV2).map((text, idx) => ({
    type: 'text',
    page_idx: 0,
    bbox: [40, 40 + idx * 45, 920, 75 + idx * 45],
    text,
  }))
  const mediaBlocks = [
    {
      type: 'image',
      page_idx: 0,
      bbox: [50, 50, 900, 450],
      img_path: 'images/fig1.png',
      image_caption: ['Fig. 1. Dual-thread MotionGS architecture with covariance regularization.'],
    },
    {
      type: 'table',
      page_idx: 0,
      bbox: [50, 520, 900, 820],
      table_caption: ['Table 1. Quantitative PSNR and ATE RMSE comparison on Replica.'],
      table_body: '<table><tr><th>Method</th><th>PSNR</th><th>ATE RMSE</th></tr><tr><td>MotionGS</td><td>36.42</td><td>0.42</td></tr></table>',
      table_footnote: ['Notes: R=Replica; F2M=Frame-to-Model; CovReg=Covariance Regularization.'],
    },
  ]
  const contentList = [...textBlocks, ...mediaBlocks]
  const pngStub = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  return buildStoredZip({
    'doc/full.md': Buffer.from(contentList.map(b => ('text' in b ? b.text : '')).filter(Boolean).join('\n\n'), 'utf8'),
    'doc/paper_content_list.json': Buffer.from(JSON.stringify(contentList), 'utf8'),
    'doc/images/fig1.png': pngStub,
  })
}

async function mountIntegratedHost(opts: { visionKey?: string; visionModel?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'werden-bundle-e2e-'))
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
  await listenFetchSafeServer(server)
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`

  let visionKey: string | undefined = opts.visionKey
  const effectiveVisionModel = opts.visionModel ?? 'deepseek-vl'
  let mineruVersion: 1 | 2 = 1
  const visionEndpointsCalled: string[] = []
  const visionRequests: { model?: string; hasImageUrl: boolean; userContentTypes: string[] }[] = []

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input)
    if (url.includes('vision.e2e.local')) {
      visionEndpointsCalled.push(url)
      const bodyObj = JSON.parse(String(init?.body ?? '{}')) as {
        model?: string
        messages?: { role: string; content: unknown }[]
      }
      const systemContent = bodyObj.messages?.find(m => m.role === 'system')?.content
      const sysText = typeof systemContent === 'string' ? systemContent : ''
      const userContent = bodyObj.messages?.find(m => m.role === 'user')?.content
      const promptText = typeof userContent === 'string' ? userContent : JSON.stringify(userContent ?? '')
      const userParts = Array.isArray(userContent) ? userContent as { type?: unknown }[] : []
      visionRequests.push({
        model: bodyObj.model,
        hasImageUrl: userParts.some(part => part.type === 'image_url'),
        userContentTypes: Array.isArray(userContent) ? userParts.map(part => String(part.type ?? '')) : ['string'],
      })
      if (sysText.includes('科研术语') || promptText.includes('englishFullName')) {
        return Response.json({
          choices: [{
            message: {
              content: JSON.stringify({
                zhShortTitle: '峰值信噪比',
                englishFullName: 'Peak Signal-to-Noise Ratio',
                zhExplanation: '衡量重建图像与真实图像像素级误差的对数比值，常用于画质评测。',
                formula: '10 * log10(MAX^2 / MSE)',
                sourceLabel: '通用图像处理定义',
              }),
            },
          }],
        })
      }
      if (promptText.includes('tableIndex') && promptText.includes('numericCoords')) {
        return Response.json({
          choices: [{
            message: {
              content: JSON.stringify({
                tables: [{
                  tableIndex: 0,
                  conditions: { split: '8-scene', modality: 'RGB-D', hardware: '1x RTX 4090' },
                  columns: [
                    { c: 1, dataset: 'Replica', metricKey: 'psnr', unit: 'dB' },
                    { c: 2, dataset: 'Replica', metricKey: 'ate_rmse', unit: 'cm' },
                  ],
                  rows: [{ r: 1, methodName: 'MotionGS', isProposed: true, runKind: 'main' }],
                }],
              }),
            },
          }],
        })
      }
      if (promptText.includes('metricDerivations')) {
        return Response.json({
          choices: [{
            message: {
              content: JSON.stringify({
                methodName: 'MotionGS',
                archSummaryZh: '运动感知协方差正则化的三维高斯建图框架',
                components: [{ role: 'regularizer', name: 'Motion-Aware Covariance Regularizer', src: 'explicit' }],
                hyperparams: [],
                methodSentenceIds: [],
                conditions: { split: '8-scene', modality: 'RGB-D', hardware: '1x RTX 4090' },
                metricDerivations: [],
              }),
            },
          }],
        })
      }
      if (promptText.includes('提问') || promptText.includes('追问') || promptText.includes('question') || promptText.includes('关注')) {
        return Response.json({
          choices: [
            {
              message: {
                content: '多模态问答：该架构通过协方差正则抑制动态高斯基元异常值，并用双线程维护跟踪精度。',
              },
            },
          ],
        })
      }
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                summaryTagZh: 'MotionGS 双线程协方差正则架构',
                captionZh: '图 1：结合协方差正则化的双线程 MotionGS 架构。',
                notesZh: '注：R=Replica；F2M=帧到模型跟踪；CovReg=协方差正则。',
                abbreviationZhMap: { CovReg: '协方差正则化' },
                structuredTranslation: {
                  hasDenseText: true,
                  titleZh: 'MotionGS 系统架构分区翻译',
                  sections: [
                    { label: '前端模块', sourceText: 'Encoder', zhText: '编码器模块' },
                    { label: '后端模块', sourceText: 'Decoder', zhText: '解码器模块' },
                  ],
                },
                deepExplanation: {
                  summaryZh: '多模态解析确认前端优化相机位姿，后端动态修剪透明高斯基元。',
                  keyTakeaways: ['协方差正则抑制异常点', '帧到模型维持实时跟踪'],
                },
              }),
            },
          },
        ],
      })
    }
    if (init?.method === 'POST') {
      return Response.json({
        code: 0,
        data: { batch_id: `batch-v${mineruVersion}`, file_urls: ['https://oss.aliyuncs.com/upload'] },
      })
    }
    if (init?.method === 'PUT') return new Response(null)
    if (url.includes('/batch-v')) {
      return Response.json({
        code: 0,
        data: {
          extract_result: [
            {
              state: 'done',
              full_zip_url: `https://oss.aliyuncs.com/result-v${mineruVersion}.zip`,
              markdown_url: `https://oss.aliyuncs.com/result-v${mineruVersion}.zip`,
            },
          ],
        },
      })
    }
    if (url.includes('oss.aliyuncs.com/result-v')) {
      return new Response(Uint8Array.from(buildMineruZip(mineruVersion)))
    }
    return new Response('not found', { status: 404 })
  }

  ctx.provide('workspaceRegistry', { create: async () => ({ id: 'science-e2e' }) } as never)
  ctx.provide('sessionController', {
    create: async (r: { sessionId: string; agentPreset: string }) => r,
    state: async () => ({ running: false }),
    prompt: async () => ({ opId: 'op-e2e' }),
    cancel: async () => ({ ok: true }),
    events: async () => ({ records: [], hasMore: false }),
  } as never)
  ctx.provide('webServer' as never, {
    register: (r: { path: string; handler: typeof handler }) => {
      handler = r.handler
      return () => {
        handler = undefined
      }
    },
  } as never)
  ctx.provide('connection' as never, {
    fetch: { register: () => async () => {} },
    admit: (req: IncomingMessage) =>
      req.headers.cookie === 'owner'
        ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }
        : { rejection: 401 },
  } as never)
  ctx.provide('credentials', {
    describe: async () => ({ configured: true }),
    resolve: async (ref: unknown) => {
      const serialized = JSON.stringify(ref)
      if (serialized.includes('MINERU')) return { value: 'mineru-e2e-token' }
      if (serialized.includes('VISION') && visionKey) return { value: visionKey }
      return undefined
    },
  } as never)

  await ctx.plugin(workspace, { dataRoot: root }).await()
  await ctx.plugin(agents).await()
  const litFiber = ctx.plugin(literature, {
    importDirectory: root,
    // This e2e drives explicit parse/enrich paths and asserts stable material IDs.
    // The default background auto-organizer can publish a second parse while an explicit
    // parse is still running, and its newer material rows replace the first parse's IDs
    // in materialGallery.listForRetrieval (latest parse per paper only). Keep it off here.
    autoOrganize: false,
    allowCloudUpload: true,
    fetch: mockFetch,
    fetchImpl: mockFetch,
    visionEndpoint: 'https://vision.e2e.local/v1',
    visionModel: effectiveVisionModel,
  })
  await litFiber.await()
  const bridgeFiber = ctx.plugin(bridge, { fetchImpl: mockFetch })
  await bridgeFiber.await()

  const ws = ctx.werdenWorkspace
  ws.upsertTopic({ id: 't1', slug: 'slam', title: '3DGS SLAM', phase: 'surveying', updatedAt: 1 })
  ws.upsertTopic({ id: 't2', slug: 'embodied', title: 'Embodied AI', phase: 'writing', updatedAt: 2 })
  ws.bindSession({
    sessionId: 'sess-e2e',
    topicId: 't1',
    presetId: 'werden-literature',
    title: 'E2E Literature Session',
  })

  const runLitTool = async (name: string, args: Record<string, unknown>) => {
    const domain = ctx.werdenAgents.listDomains().find(d => d.presetId === 'werden-literature')
    const def = domain?.tools.find(t => t.name === name)
    if (!def) throw new Error(`Missing literature tool: ${name}`)
    const execCtx: ToolRunContext = { agent: { id: 'sess-e2e' }, signal: new AbortController().signal }
    return def.execute(args as never, execCtx)
  }

  const get = (p: string) => fetch(base + p, { headers: { cookie: 'owner' } })
  const sendJson = (method: string, p: string, body: unknown) =>
    fetch(base + p, {
      method,
      headers: { cookie: 'owner', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })

  return {
    root,
    ctx,
    ws,
    base,
    litFiber,
    bridgeFiber,
    runLitTool,
    get,
    sendJson,
    setVisionKey: (k: string | undefined) => {
      visionKey = k
    },
    setMineruVersion: (v: 1 | 2) => {
      mineruVersion = v
    },
    visionEndpointsCalled,
    visionRequests,
    dispose: async () => {
      await ctx.fiber.dispose()
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
      rmSync(root, { recursive: true, force: true })
    },
  }
}

describe('Science bundle end-to-end acceptance (R1 Figure, R2 Text, R3 Experiment)', () => {
  beforeEach(() => {
    for (const key of [
      'WERDEN_LLM_API_KEY', 'VISION_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY', 'MINERU_API_KEY',
      'WERDEN_LLM_BASE_URL', 'VISION_API_BASE', 'DEEPSEEK_API_BASE', 'OPENAI_BASE_URL', 'VISION_MODEL',
    ]) vi.stubEnv(key, undefined)
  })
  afterEach(() => vi.unstubAllEnvs())

  it('R1: wires werdenMaterialEnrich live from dsh-literature to dsh-bridge, preserves locks/insights, validates PATCH, and integrates Python OCR with clean degradation', async () => {
    const host = await mountIntegratedHost()
    try {
      expect(host.ctx.get('werdenMaterialEnrich')).toBeDefined()

      const paper = host.ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2502.00011',
          title: 'MotionGS: Covariance Regularized 3DGS SLAM',
          doi: null,
          pmid: null,
          arxiv: '2502.00011',
          authors: ['Peng Z.', 'Chen Y.'],
          year: 2025,
          url: 'https://arxiv.org/abs/2502.00011',
        },
        't1',
      )
      writeFileSync(join(host.root, 'motiongs.pdf'), vectorPaperPdf())
      await host.runLitTool('werden_paper_fetch_fulltext', { paperId: paper.paperId, filename: 'motiongs.pdf' })
      const parsed = (await awaitParsedPaper(host.runLitTool, paper.paperId)) as {
        parseId: string
        quality: string
      }
      expect(parsed.quality).toBe('layout')

      const matsRes = (await (await host.get('materials?viewMode=overview')).json()) as {
        materials: { materialId: string; paperId: string; structuredTranslation?: { hasDenseText: boolean; sections: { zhText: string }[] } }[]
      }
      expect(matsRes.materials).toHaveLength(1)
      const figId = matsRes.materials[0]!.materialId
      expect(matsRes.materials[0]!.structuredTranslation?.hasDenseText).toBe(true)
      expect(matsRes.materials[0]!.structuredTranslation?.sections.every(s => s.zhText === '')).toBe(true)

      // Image streaming for MinerU figure PNG
      const imgRes = await host.get(`materials/${figId}/image`)
      expect(imgRes.status).toBe(200)
      expect(imgRes.headers.get('content-type')).toBe('image/png')

      // Answer-only /qa without VISION_API_KEY: honest 503 error (never parroting section 02) + ZERO DB write
      const qaUnconfiguredRes = await host.sendJson('POST', `materials/${figId}/qa`, { question: '图1的正则策略是什么？' })
      expect(qaUnconfiguredRes.status).toBe(503)
      expect((await qaUnconfiguredRes.json()) as { code: string }).toMatchObject({ code: 'MATERIAL_LLM_UNAVAILABLE' })
      const beforeDistill = (await (await host.get(`materials/${figId}`)).json()) as { qaInsights: unknown[] }
      expect(beforeDistill.qaInsights).toHaveLength(0)

      // Sole idempotent /qa-distill path with requestKey
      const d1 = (await (
        await host.sendJson('POST', `materials/${figId}/qa-distill`, {
          requestKey: 'e2e-qa-key-1',
          questionSummary: '正则策略是什么？',
          distilledZh: '利用协方差正则化抑制动态高斯基元异常值。',
        })
      ).json()) as { deduplicated: boolean; material: { qaInsights: { requestKey: string }[] } }
      expect(d1.deduplicated).toBe(false)
      expect(d1.material.qaInsights).toHaveLength(1)

      const d2 = (await (
        await host.sendJson('POST', `materials/${figId}/qa-distill`, {
          requestKey: 'e2e-qa-key-1',
          questionSummary: '正则策略是什么？',
          distilledZh: '利用协方差正则化抑制动态高斯基元异常值。',
        })
      ).json()) as { deduplicated: boolean; material: { qaInsights: unknown[] } }
      expect(d2.deduplicated).toBe(true)
      expect(d2.material.qaInsights).toHaveLength(1)

      // PATCH 400 validation + manual taxonomy lock + cross-topic linkTopic
      const badType = await host.sendJson('PATCH', `materials/${figId}`, { paperType: 'not_a_category' })
      expect(badType.status).toBe(400)
      expect((await badType.json()) as { code: string }).toMatchObject({ code: 'MATERIAL_PAPER_TYPE_INVALID' })

      const badTax = await host.sendJson('PATCH', `materials/${figId}`, { figureTaxonomy: 'not_a_taxonomy' })
      expect(badTax.status).toBe(400)
      expect((await badTax.json()) as { code: string }).toMatchObject({ code: 'MATERIAL_TAXONOMY_INVALID' })

      const patchedRes = await host.sendJson('PATCH', `materials/${figId}`, {
        topicId: 't2',
        starred: true,
        manualTags: ['核心架构', '跨课题收藏'],
        figureTaxonomy: 'qualitative',
      })
      expect(patchedRes.status).toBe(200)
      const patched = (await patchedRes.json()) as {
        starred: boolean
        manualTags: string[]
        manualTaxonomyLocked?: boolean
        figureTaxonomy: string
        topicIds?: string[]
      }
      expect(patched).toMatchObject({
        starred: true,
        manualTags: ['核心架构', '跨课题收藏'],
        manualTaxonomyLocked: true,
        figureTaxonomy: 'qualitative',
      })
      expect(patched.topicIds).toEqual(expect.arrayContaining(['t1', 't2']))
      const t2List = (await (await host.get('materials?topicId=t2')).json()) as { materials: { materialId: string }[] }
      expect(t2List.materials.some(m => m.materialId === figId)).toBe(true)

      // Live /enrich with VISION_API_KEY preserves manualTags, manualTaxonomyLocked, figureTaxonomy, qaInsights and populates StructuredTranslation
      host.setVisionKey('sk-e2e-vision')
      const enrichRes = await host.sendJson('POST', `materials/${figId}/enrich`, {})
      expect(enrichRes.status).toBe(200)
      const enriched = (await enrichRes.json()) as {
        manualTags: string[]
        manualTaxonomyLocked?: boolean
        figureTaxonomy: string
        qaInsights: unknown[]
        structuredTranslation?: { hasDenseText: boolean; titleZh?: string; sections: { zhText: string }[] }
        deepExplanation?: { summaryZh: string; degraded?: boolean }
      }
      expect(enriched.manualTags).toEqual(['核心架构', '跨课题收藏'])
      expect(enriched.manualTaxonomyLocked).toBe(true)
      expect(enriched.figureTaxonomy).toBe('qualitative')
      expect(enriched.qaInsights).toHaveLength(1)
      expect(enriched.structuredTranslation?.titleZh).toBe('MotionGS 系统架构分区翻译')
      expect(enriched.structuredTranslation?.sections[0]?.zhText).toBe('编码器模块')
      expect(enriched.deepExplanation?.summaryZh).toContain('动态修剪透明高斯基元')

      // Answer-only /qa with live provider still does NOT write qaInsights
      const qaLive = (await (
        await host.sendJson('POST', `materials/${figId}/qa`, { question: '请说明双线程协同机制' })
      ).json()) as { answer: string }
      expect(qaLive.answer).toContain('协方差正则')
      const afterLiveQa = (await (await host.get(`materials/${figId}`)).json()) as { qaInsights: unknown[] }
      expect(afterLiveQa.qaInsights).toHaveLength(1)

      // Python OCR/crop worker integration + clean degradation when unavailable
      literature.clearPythonCommandCacheForTests()
      const missingHealth = await literature.checkPythonOcrHealth({ candidates: ['__nonexistent_python_e2e__'] })
      expect(missingHealth.available).toBe(false)
      expect(missingHealth.ocrWarning).toBeTruthy()
      const health = await literature.checkPythonOcrHealth()
      if (process.env.WERDEN_PYTHON) {
        expect(health.available).toBe(true)
        expect(health.pymupdf).toBe(true)
        const benchList = (await (await host.get('materials?viewMode=benchmark')).json()) as {
          materials: { materialId: string; kind: string; imageName?: string }[]
        }
        const tblMat = benchList.materials.find(m => m.kind === 'table')!
        expect(tblMat).toBeDefined()
        expect(tblMat.imageName).toMatch(/^[\w-]+\.png$/i)
        const tblImgRes = await host.get(`materials/${tblMat.materialId}/image`)
        expect(tblImgRes.status).toBe(200)
        expect(tblImgRes.headers.get('content-type')).toBe('image/png')
      }

      // Disposing literature service unwires werdenMaterialEnrich cleanly -> 503 ENRICHMENT_UNAVAILABLE
      await host.litFiber.dispose()
      expect(host.ctx.get('werdenMaterialEnrich')).toBeUndefined()
      const enrichAfterDispose = await host.sendJson('POST', `materials/${figId}/enrich`, {})
      expect(enrichAfterDispose.status).toBe(503)
      expect((await enrichAfterDispose.json()) as { code: string }).toMatchObject({ code: 'ENRICHMENT_UNAVAILABLE' })
    } finally {
      await host.dispose()
    }
  }, 45000)

  it('R2: supports reader degradation, 15-35 verbatim text curation, recall, writing draft provenance, and re-parse reanchorAfterParse', async () => {
    const host = await mountIntegratedHost()
    try {
      const noPdfPaper = host.ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2503.10001',
          title: 'Unfetched Fulltext Survey',
          doi: null,
          pmid: null,
          arxiv: '2503.10001',
          authors: ['A'],
          year: 2025,
          url: '',
        },
        't1',
      )
      const pendingParsePaper = host.ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2503.10002',
          title: 'Fetched Pending Parse Paper',
          doi: null,
          pmid: null,
          arxiv: '2503.10002',
          authors: ['B'],
          year: 2025,
          url: '',
        },
        't1',
      )
      writeFileSync(join(host.root, 'pending.pdf'), vectorPaperPdf())
      await host.runLitTool('werden_paper_fetch_fulltext', { paperId: pendingParsePaper.paperId, filename: 'pending.pdf' })

      const noPdfReader = (await (await host.get(`papers/${noPdfPaper.paperId}/reader`)).json()) as {
        stage: string
        sentences: unknown[]
      }
      expect(noPdfReader).toMatchObject({ stage: 'needs-fulltext', sentences: [] })

      const pendingReader = (await (await host.get(`papers/${pendingParsePaper.paperId}/reader`)).json()) as {
        stage: string
        sentences: unknown[]
      }
      expect(pendingReader).toMatchObject({ stage: 'needs-parse', sentences: [] })

      // Parse full multi-sentence paper via real werden_paper_parse
      const paper = host.ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2503.10003',
          title: 'MotionGS: Covariance Regularized 3DGS SLAM',
          doi: null,
          pmid: null,
          arxiv: '2503.10003',
          authors: ['Peng Z.'],
          year: 2025,
          url: 'https://arxiv.org/abs/2503.10003',
        },
        't1',
      )
      writeFileSync(join(host.root, 'motiongs-r2.pdf'), vectorPaperPdf())
      await host.runLitTool('werden_paper_fetch_fulltext', { paperId: paper.paperId, filename: 'motiongs-r2.pdf' })
      const parse1 = (await awaitParsedPaper(host.runLitTool, paper.paperId)) as { parseId: string }

      const reader1 = (await (await host.get(`papers/${paper.paperId}/reader`)).json()) as {
        stage: string
        parseId: string
        documentChecksum: string
        sentences: { sentenceId: string; originalText: string }[]
      }
      expect(reader1.stage).toBe('ready')
      expect(reader1.parseId).toBe(parse1.parseId)
      expect(reader1.documentChecksum).toMatch(/^[0-9a-f]{64}$/)
      expect(reader1.sentences.length).toBeGreaterThanOrEqual(15)
      const anchorById = new Map(reader1.sentences.map(s => [s.sentenceId, s]))

      // Curate 15-35 verbatim entries with 3-layer tags
      const curateRes = await host.sendJson('POST', `papers/${paper.paperId}/text-materials/curate`, {})
      expect(curateRes.status).toBe(200)
      const curated = (await curateRes.json()) as {
        entries: {
          entryId: string
          sentenceId: string
          originalText: string
          sectionTag: string
          intentTag: string
          topicTags: string[]
          provenanceStatus: string
        }[]
      }
      expect(curated.entries.length).toBeGreaterThanOrEqual(15)
      expect(curated.entries.length).toBeLessThanOrEqual(35)
      for (const entry of curated.entries) {
        expect(entry.originalText).toBe(anchorById.get(entry.sentenceId)?.originalText)
        expect(entry.topicTags.length).toBeGreaterThanOrEqual(2)
        expect(entry.topicTags.length).toBeLessThanOrEqual(4)
        expect(entry.provenanceStatus).toBe('live')
      }

      // Customize one surviving entry to verify reanchorAfterParse preserves user edits
      const survivingAnchor = reader1.sentences.find(s => s.originalText === SURVIVING_METHOD_SENTENCE)!
      const removedAnchor = reader1.sentences.find(s => s.originalText === REMOVED_INTRO_SENTENCE)!
      expect(survivingAnchor).toBeDefined()
      expect(removedAnchor).toBeDefined()

      const customCurateRes = await host.sendJson('POST', `papers/${paper.paperId}/text-materials/curate`, {
        entries: [
          {
            sentenceId: survivingAnchor.sentenceId,
            originalText: survivingAnchor.originalText,
            zhTranslation: '人工精修：提出运动感知协方差正则器以抑制动态异常值。',
            sectionTag: 'Method',
            intentTag: '机理解释',
            topicTags: ['协方差正则', '高斯建图'],
          },
        ],
      })
      expect(customCurateRes.status).toBe(200)

      // 3-layer recall
      const recallRes = (await (
        await host.get('text-materials/recall?sectionTag=Method&intentTag=%E6%9C%BA%E7%90%86%E8%A7%A3%E9%87%8A&q=covariance')
      ).json()) as { entries: { sentenceId: string; originalText: string }[] }
      expect(recallRes.entries.some(e => e.originalText === SURVIVING_METHOD_SENTENCE)).toBe(true)

      // Draft save + writing recall provenance
      const putDraft = await host.sendJson('PUT', 'writing/drafts/draft-r2', {
        topicId: 't1',
        title: 'Method Section Draft',
        content: 'To suppress outlier Gaussians during tracking, we introduce a motion-aware covariance regularizer.',
      })
      expect(putDraft.status).toBe(200)
      const getDraft = (await (await host.get('writing/drafts/draft-r2')).json()) as { draftId: string; content: string }
      expect(getDraft.draftId).toBe('draft-r2')

      const writingRecall = (await (
        await host.sendJson('POST', 'writing/recall', {
          draftText: getDraft.content,
          sectionTag: 'Method',
        })
      ).json()) as {
        sentenceProvenance: { draftSentence: string; matchedEntries: { originalText: string; provenanceStatus: string }[] }[]
      }
      expect(writingRecall.sentenceProvenance).toHaveLength(1)
      expect(writingRecall.sentenceProvenance[0]!.matchedEntries[0]).toMatchObject({
        originalText: SURVIVING_METHOD_SENTENCE,
        provenanceStatus: 'live',
      })

      // Re-parse with revised MinerU v2: surviving sentence rebinds cleanly, removed sentence turns stale
      host.setMineruVersion(2)
      const parse2 = (await awaitParsedPaper(host.runLitTool, paper.paperId)) as { parseId: string }
      expect(parse2.parseId).not.toBe(parse1.parseId)

      const reader2 = (await (await host.get(`papers/${paper.paperId}/reader`)).json()) as {
        parseId: string
        textMaterials: {
          parseId: string
          originalText: string
          zhTranslation: string
          sectionTag: string
          intentTag: string
          topicTags: string[]
          provenanceStatus: string
        }[]
      }
      expect(reader2.parseId).toBe(parse2.parseId)
      const reboundSurviving = reader2.textMaterials.find(e => e.originalText === SURVIVING_METHOD_SENTENCE)!
      expect(reboundSurviving).toMatchObject({
        parseId: parse2.parseId,
        provenanceStatus: 'live',
        sectionTag: 'Method',
        intentTag: '机理解释',
        topicTags: ['协方差正则', '高斯建图'],
        zhTranslation: '人工精修：提出运动感知协方差正则器以抑制动态异常值。',
      })
      const staleRemoved = reader2.textMaterials.find(e => e.originalText === REMOVED_INTRO_SENTENCE)!
      expect(staleRemoved.provenanceStatus).toBe('stale')
    } finally {
      await host.dispose()
    }
  }, 45000)

  it('R3: extracts structured experiments, enforces 400 EXPERIMENT_INVALID on fake live/invalid payloads, updates tags/timeliness, compares baselines, and projects snapshot', async () => {
    const host = await mountIntegratedHost()
    try {
      const paper = host.ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2504.00022',
          title: 'MotionGS: Covariance Regularized 3DGS SLAM',
          doi: null,
          pmid: null,
          arxiv: '2504.00022',
          authors: ['Peng Z.'],
          year: 2025,
          url: 'https://arxiv.org/abs/2504.00022',
        },
        't1',
      )
      writeFileSync(join(host.root, 'motiongs-r3.pdf'), vectorPaperPdf())
      await host.runLitTool('werden_paper_fetch_fulltext', { paperId: paper.paperId, filename: 'motiongs-r3.pdf' })
      const parsed = (await awaitParsedPaper(host.runLitTool, paper.paperId)) as { parseId: string }

      // Curate text materials so snapshot projects both textMaterials and experiments
      const curateRes = await host.sendJson('POST', `papers/${paper.paperId}/text-materials/curate`, {})
      expect(curateRes.status).toBe(200)

      // Structured extraction route (idempotent/explicit extraction with taskDomain & publishedYm)
      const extractRes = await host.sendJson('POST', `experiments/extract/${paper.paperId}`, {
        parseId: parsed.parseId,
        taskDomain: '3DGS SLAM',
        publishedYm: '2025-02',
        tags: ['RGB-D', '高帧率'],
      })
      expect(extractRes.status).toBe(200)
      const extracted = (await extractRes.json()) as {
        extractedCount: number
        entries: {
          entryId: string
          parseId: string
          sentenceId: string
          sentenceQuote: string
          provenanceStatus: string
          dataset: string
          metrics: { metricName: string; value: number; direction: string }[]
        }[]
      }
      expect(extracted.extractedCount).toBeGreaterThanOrEqual(2)
      const replicaEntry = extracted.entries.find(e => e.dataset === 'Replica')!
      expect(replicaEntry).toBeDefined()
      expect(replicaEntry.provenanceStatus).toBe('live')
      expect(replicaEntry.sentenceQuote).toBe(REPLICA_QUANT_SENTENCE)
      expect(replicaEntry.metrics.map(m => m.metricName)).toEqual(expect.arrayContaining(['PSNR', 'ATE RMSE']))

      // GET /experiments returns landscape + entries
      const listRes = (await (await host.get('experiments?dataset=Replica')).json()) as {
        entries: { entryId: string; methodName: string }[]
        landscape: { totalEntries: number; domains: { taskDomain: string; datasets: { dataset: string }[] }[] }
      }
      expect(listRes.entries.length).toBeGreaterThanOrEqual(1)
      expect(listRes.landscape.totalEntries).toBeGreaterThanOrEqual(2)
      expect(listRes.landscape.domains.some(d => d.datasets.some(ds => ds.dataset === 'Replica'))).toBe(true)

      // 400 EXPERIMENT_INVALID on bad payload & fake 'live' quote
      const badYm = await host.sendJson('POST', 'experiments', {
        methodName: 'FastPreprintGS',
        dataset: 'Replica',
        publishedYm: '2025/05',
        sentenceQuote: 'FastPreprintGS achieves 37.2 dB PSNR.',
        provenanceStatus: 'unanchored',
        unanchoredReason: 'arXiv pre-print without local PDF',
        sourceUrl: 'https://arxiv.org/abs/2505.88888',
        metrics: [{ metricName: 'PSNR', value: 37.2, unit: 'dB', direction: 'higher_better' }],
      })
      expect(badYm.status).toBe(400)
      expect((await badYm.json()) as { code: string }).toMatchObject({ code: 'EXPERIMENT_INVALID' })

      const fakeLive = await host.sendJson('POST', 'experiments', {
        paperId: paper.paperId,
        parseId: parsed.parseId,
        sentenceId: replicaEntry.sentenceId,
        sentenceQuote: 'Fabricated quote claiming 99.9 dB PSNR on Replica.',
        provenanceStatus: 'live',
        publishedYm: '2025-05',
        methodName: 'FakeGS',
        dataset: 'Replica',
        metrics: [{ metricName: 'PSNR', value: 99.9, unit: 'dB', direction: 'higher_better' }],
      })
      expect(fakeLive.status).toBe(400)
      expect((await fakeLive.json()) as { code: string }).toMatchObject({ code: 'EXPERIMENT_INVALID' })

      // Fast external pre-print unanchored entry
      const preprintRes = await host.sendJson('POST', 'experiments', {
        entryId: 'exp-e2e-preprint',
        methodName: 'FastPreprintGS',
        dataset: 'Replica',
        taskDomain: '3DGS SLAM',
        setting: 'RGB-D',
        publishedYm: '2025-04',
        sentenceQuote: 'FastPreprintGS achieves 37.10 dB PSNR and 0.39 cm ATE RMSE on Replica.',
        provenanceStatus: 'unanchored',
        unanchoredReason: '最新预印本尚无本地 PDF',
        sourceCitation: 'FastPreprintGS (arXiv 2025-04)',
        sourceUrl: 'https://arxiv.org/abs/2504.88888',
        metrics: [
          { metricName: 'PSNR', value: 37.1, unit: 'dB', direction: 'higher_better' },
          { metricName: 'ATE RMSE', value: 0.39, unit: 'cm', direction: 'lower_better' },
        ],
        tags: ['最新预印本'],
      })
      expect(preprintRes.status).toBe(200)
      const preprint = (await preprintRes.json()) as { provenanceStatus: string; sourceUrl: string; unanchoredReason: string }
      expect(preprint).toMatchObject({
        provenanceStatus: 'unanchored',
        sourceUrl: 'https://arxiv.org/abs/2504.88888',
        unanchoredReason: '最新预印本尚无本地 PDF',
      })

      // PATCH tags and timeliness
      const patchTagsRes = await host.sendJson('PATCH', 'experiments/exp-e2e-preprint', {
        tags: ['最新预印本', '重点基线'],
      })
      expect(patchTagsRes.status).toBe(200)
      const patchYmRes = await host.sendJson('PATCH', 'experiments/exp-e2e-preprint', {
        publishedYm: '2025-05',
      })
      expect(patchYmRes.status).toBe(200)
      expect((await patchYmRes.json()) as { publishedYm: string; tags: string[] }).toMatchObject({
        publishedYm: '2025-05',
        tags: ['最新预印本', '重点基线'],
      })

      // Compare baselines
      const compareRes = await host.sendJson('POST', 'experiments/compare', {
        myMethodName: 'OurDynamicGS',
        dataset: 'Replica',
        myMetrics: [
          { metricName: 'PSNR', value: 37.85, unit: 'dB', direction: 'higher_better' },
          { metricName: 'ATE RMSE', value: 0.35, unit: 'cm', direction: 'lower_better' },
        ],
      })
      expect(compareRes.status).toBe(200)
      const compared = (await compareRes.json()) as {
        rows: {
          entryId: string
          methodName: string
          deltas: { metricName: string; delta: number; formattedDelta: string; outcome: string; badge: string }[]
        }[]
      }
      const preprintRow = compared.rows.find(r => r.entryId === 'exp-e2e-preprint')!
      expect(preprintRow).toBeDefined()
      expect(preprintRow.deltas.find(d => d.metricName === 'PSNR')).toMatchObject({
        outcome: 'win',
        formattedDelta: '+0.75',
        badge: '↑',
      })
      expect(preprintRow.deltas.find(d => d.metricName === 'ATE RMSE')).toMatchObject({
        outcome: 'win',
        formattedDelta: '-0.04',
        badge: '↓',
      })

      // Snapshot projects experiments, experimentLandscape, and textMaterials
      const snap = (await (await host.get('snapshot')).json()) as {
        experiments: unknown[]
        experimentLandscape: { totalEntries: number; domains: unknown[] }
        textMaterials: unknown[]
        materials: unknown[]
        papers: { paperId: string; stage: string }[]
      }
      expect(snap.experiments.length).toBeGreaterThanOrEqual(2)
      expect(snap.experimentLandscape.totalEntries).toBeGreaterThanOrEqual(2)
      expect(snap.textMaterials.length).toBeGreaterThanOrEqual(15)
      expect(snap.materials.length).toBeGreaterThanOrEqual(2)
      expect(snap.papers.find(p => p.paperId === paper.paperId)?.stage).toBe('ready')
    } finally {
      await host.dispose()
    }
  }, 45000)

  it('V3/V2+: wires werdenExperimentExtractor, V2 compare/methods/migration-status, custom purpose tags, AI glossary definition, and paper-wide figure dialogue end-to-end', async () => {
    const host = await mountIntegratedHost({ visionKey: 'live-e2e-v3-key', visionModel: 'gpt-4o-mini' })
    try {
      const paper = host.ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2505.20001',
          title: 'MotionGS: Fullstack V3 E2E Paper',
          doi: null,
          pmid: null,
          arxiv: '2505.20001',
          authors: ['Lin'],
          year: 2025,
          url: 'https://arxiv.org/abs/2505.20001',
        },
        't1',
      )
      writeFileSync(join(host.root, 'motiongs-v3.pdf'), vectorPaperPdf())
      await host.runLitTool('werden_paper_fetch_fulltext', { paperId: paper.paperId, filename: 'motiongs-v3.pdf' })
      await awaitParsedPaper(host.runLitTool, paper.paperId)

      // 1. P0 closure: POST /werden/api/experiments/extract/:paperId goes through ctx.get('werdenExperimentExtractor') and returns a real entries array
      const extractRes = await host.sendJson('POST', `experiments/extract/${paper.paperId}`, {})
      expect(extractRes.status).toBe(200)
      const extracted = (await extractRes.json()) as {
        paperId: string
        parseId: string
        extractedCount: number
        entries: { entryId: string; methodName: string }[]
      }
      expect(Array.isArray(extracted.entries)).toBe(true)
      expect(extracted.extractedCount).toBe(extracted.entries.length)
      expect(extracted.extractedCount).toBeGreaterThanOrEqual(1)

      // 2. V2+ compare, methods & migration-status over HTTP bridge
      const v2CmpRes = await host.sendJson('POST', 'experiments/v2/compare', {
        dataset: 'Replica',
        ours: {
          methodName: 'Ours',
          dataset: 'Replica',
          split: '8-scene',
          modality: 'RGB-D',
          hardware: '1x RTX 4090',
          metrics: [{ metricKey: 'psnr', value: 37.5, unit: 'dB' }],
        },
      })
      expect(v2CmpRes.status).toBe(200)
      const v2Cmp = (await v2CmpRes.json()) as { rows: unknown[]; registry: unknown[] }
      expect(v2Cmp.rows.length).toBeGreaterThanOrEqual(1)
      expect(v2Cmp.registry.length).toBeGreaterThanOrEqual(13)

      const methodsRes = await host.get(`experiments/v2/methods?paperId=${encodeURIComponent(paper.paperId)}`)
      expect(methodsRes.status).toBe(200)
      expect(((await methodsRes.json()) as { count: number }).count).toBeGreaterThanOrEqual(1)

      const migRes = await host.get('experiments/v2/migration-status')
      expect(migRes.status).toBe(200)
      expect((await migRes.json()) as { v2ReadyPaperIds: string[] }).toMatchObject({
        v2ReadyPaperIds: expect.arrayContaining([paper.paperId]),
      })

      // 3. V3 custom purpose tag CRUD
      const createTagRes = await host.sendJson('POST', 'materials/purpose-tags', {
        l1: 'validation_analysis',
        l2: '跨域漂移诊断',
      })
      expect(createTagRes.status).toBe(200)
      const tagsList = (await (await host.get('materials/purpose-tags')).json()) as {
        groups: unknown[]
        customTags: { l1: string; l2: string }[]
      }
      expect(tagsList.groups).toHaveLength(6)
      expect(tagsList.customTags.some(t => t.l2 === '跨域漂移诊断')).toBe(true)

      // 4. V3 AI glossary definition via werdenMaterialEnrich (no boilerplate)
      const glossaryRes = await host.sendJson('POST', 'materials/glossary/define', { term: 'PSNR' })
      expect(glossaryRes.status).toBe(200)
      const glossaryBody = (await glossaryRes.json()) as {
        degraded: boolean
        term: { zhShortTitle: string; englishFullName?: string; formula?: string; zhExplanation: string }
      }
      expect(glossaryBody.degraded).toBe(false)
      expect(glossaryBody.term.englishFullName).toBe('Peak Signal-to-Noise Ratio')
      expect(glossaryBody.term.formula).toContain('log10')
      expect(glossaryBody.term.zhExplanation).not.toContain('该术语用于指代文中对应的核心模块')

      // 5. V3 paper-wide cross-figure dialogue persisted across turns
      const mats = (await (await host.get(`materials?paperId=${encodeURIComponent(paper.paperId)}`)).json()) as {
        materials: { materialId: string; kind: string; paperId: string; parseId: string; caption?: string; imageName?: string }[]
      }
      // The list is ordered by updated_at DESC (here the table can be newer than the figure).
      // Select this paper's and parse's target figure explicitly instead of assuming row 0.
      const targetFigure = mats.materials.find(material =>
        material.paperId === paper.paperId && material.parseId === extracted.parseId &&
        material.kind === 'figure' && material.caption?.includes('Fig. 1'))
      expect(targetFigure).toBeDefined()
      expect(targetFigure?.imageName).toBeTruthy()
      const targetFigureId = targetFigure!.materialId
      const figureImageRes = await host.get(`materials/${targetFigureId}/image`)
      expect(figureImageRes.status).toBe(200)
      expect(figureImageRes.headers.get('content-type')).toBe('image/png')
      expect(Buffer.from(await figureImageRes.arrayBuffer()).byteLength).toBeGreaterThan(0)

      host.visionRequests.length = 0
      const dlgRes = await host.sendJson('POST', `materials/papers/${paper.paperId}/dialogue`, {
        materialId: targetFigureId,
        figureLabel: 'Fig. 1',
        question: '请说明图 1 的双线程协方差正则机制',
      })
      expect(dlgRes.status).toBe(200)
      const dlgPost = (await dlgRes.json()) as { answer: string; degraded: boolean }
      expect(dlgPost.degraded).toBe(false)
      expect(dlgPost.answer).toContain('协方差正则')
      expect(host.visionRequests).toHaveLength(1)
      expect(host.visionRequests[0]).toMatchObject({ hasImageUrl: true })

      const dlgHistRes = await host.get(`materials/papers/${paper.paperId}/dialogue`)
      expect(dlgHistRes.status).toBe(200)
      const dlgHist = (await dlgHistRes.json()) as { turns: { role: string }[] }
      expect(dlgHist.turns.length).toBeGreaterThanOrEqual(2)

      // A table has no image bytes: the same endpoint must degrade explicitly without image_url.
      const table = mats.materials.find(material =>
        material.paperId === paper.paperId && material.parseId === extracted.parseId && material.kind === 'table')
      expect(table).toBeDefined()
      host.visionRequests.length = 0
      const textOnlyRes = await host.sendJson('POST', `materials/papers/${paper.paperId}/dialogue`, {
        materialId: table!.materialId,
        figureLabel: 'Table 1',
        question: '请说明表 1 的结果',
      })
      expect(textOnlyRes.status).toBe(200)
      const textOnly = (await textOnlyRes.json()) as { answer: string; degraded: boolean; reason?: string }
      expect(textOnly.degraded).toBe(true)
      expect(textOnly.reason).toBe('TEXT_ONLY_QA')
      expect(textOnly.answer.length).toBeGreaterThan(0)
      expect(host.visionRequests).toHaveLength(1)
      expect(host.visionRequests[0]?.hasImageUrl).toBe(false)
    } finally {
      await host.dispose()
    }
  }, 45000)
})

