/**
 * Standalone Three-Library (Figure + Text + Experiment) preview server for Werden-Science.
 *
 * Usage:
 *   pnpm run build
 *   pnpm run preview:libraries
 *   pnpm run preview:libraries -- --corpus "./path/to/pdf-folder" --port 8860
 *   pnpm run preview:libraries:fixture
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { lookupSentenceTranslation, seedBuiltin3dgsFixture, seedLocalPdfCorpus } from './preview-corpus-seeder.mjs'

const REPO_ROOT = resolve(import.meta.dirname, '..')
const DEFAULT_LOCAL_CORPUS_CANDIDATES = process.env.WERDEN_PREVIEW_CORPUS
  ? [process.env.WERDEN_PREVIEW_CORPUS]
  : []

function parseCliArgs(argv) {
  const out = { builtinOnly: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--builtin-only') out.builtinOnly = true
    else if (a === '--corpus' && argv[i + 1]) out.corpusDir = argv[++i]
    else if (a === '--data-root' && argv[i + 1]) out.dataRoot = argv[++i]
    else if (a === '--python' && argv[i + 1]) out.pythonCommand = argv[++i]
    else if (a === '--port' && argv[i + 1]) out.port = Number(argv[++i])
  }
  return out
}

export async function startScienceLibrariesPreview(options = {}) {
  const repoRoot = options.repoRoot ? resolve(options.repoRoot) : REPO_ROOT
  const importRepo = (builtRel, srcRel = builtRel) => {
    const target = existsSync(join(repoRoot, builtRel)) ? builtRel : srcRel
    return import(pathToFileURL(join(repoRoot, target)).href)
  }

  const workspacePlugin =
    options.modules?.workspacePlugin ??
    (await importRepo('packages/core/workspace/lib/index.js', 'packages/core/workspace/src/index.ts'))
  const agentsPlugin =
    options.modules?.agentsPlugin ??
    (await importRepo('packages/core/agents/lib/index.js', 'packages/core/agents/src/index.ts'))
  const literaturePlugin =
    options.modules?.literaturePlugin ??
    (await importRepo('packages/literature/core/lib/index.js', 'packages/literature/core/src/index.ts'))
  const scansciPlugin =
    options.modules?.scansciPlugin ??
    (await importRepo('packages/literature/scansci/lib/index.js', 'packages/literature/scansci/src/index.ts'))
  const bridgePlugin =
    options.modules?.bridgePlugin ??
    (await importRepo('packages/core/bridge/lib/index.js', 'packages/core/bridge/src/index.ts'))
  const { surfaceDataFromSnapshot } =
    options.modules ?? (await importRepo('packages/client/workbench/src/client/research-source.ts'))

  const ownsTempRoot = !options.dataRoot
  const dataRoot = options.dataRoot
    ? resolve(options.dataRoot)
    : mkdtempSync(join(tmpdir(), 'werden-libraries-preview-'))
  mkdirSync(dataRoot, { recursive: true })

  const ctx = new Context()
  let bridgeHandler = null

  ctx.provide('workspaceRegistry', { create: async () => ({ id: 'werden-preview-ws' }) })
  ctx.provide('webServer', {
    register(spec) {
      bridgeHandler = spec.handler
      return () => {
        bridgeHandler = null
      }
    },
  })
  ctx.provide('connection', {
    fetch: { register: () => async () => {} },
    admit: () => ({ peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }),
  })
  // Let the shared literature resolver select provider-specific endpoints and model defaults.
  const envApiKey = process.env.WERDEN_LLM_API_KEY?.trim() || process.env.VISION_API_KEY?.trim() ||
    process.env.DEEPSEEK_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim()
  const envVisionEndpoint = process.env.WERDEN_LLM_BASE_URL?.trim() || process.env.VISION_API_BASE?.trim()
  const envVisionModel = process.env.VISION_MODEL?.trim()

  ctx.provide('mcpManager', { list: () => [] })
  ctx.provide('credentials', {
    describe: async () => ({ configured: Boolean(envApiKey) }),
    resolve: async ref => {
      const keyName = JSON.stringify(ref ?? '')
      if (keyName.includes('MINERU')) {
        const tok = process.env.MINERU_API_TOKEN?.trim()
        return tok ? { value: tok } : undefined
      }
      if (keyName.includes('DEEPSEEK')) {
        const tok = process.env.DEEPSEEK_API_KEY?.trim()
        return tok ? { value: tok } : undefined
      }
      if (keyName.includes('OPENAI')) {
        const tok = process.env.OPENAI_API_KEY?.trim()
        return tok ? { value: tok } : undefined
      }
      const vis = keyName.includes('VISION_API_KEY') ? process.env.WERDEN_LLM_API_KEY?.trim() || process.env.VISION_API_KEY?.trim() : undefined
      return vis ? { value: vis } : undefined
    },
  })
  ctx.provide('sessionController', {
    create: async r => r,
    state: async () => ({ running: false }),
    prompt: async () => ({ opId: 'op-preview' }),
    cancel: async () => ({ ok: true }),
    events: async () => ({ records: [], hasMore: false }),
    modelCatalog: async () => ({
      groups: [{ id: 'deepseek', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek V4.1' }] }],
      routableProviders: ['deepseek'],
      default: { provider: 'deepseek', model: 'deepseek-chat' },
      failures: [],
    }),
    projections: async () => null,
  })

  await ctx.plugin(workspacePlugin, { dataRoot }).await()
  await ctx.plugin(agentsPlugin).await()
  const ws = ctx.werdenWorkspace

  ws.upsertTopic({
    id: 'topic-3dgs',
    slug: '3dgs-slam',
    title: '3DGS-SLAM 三维视觉重建',
    summary: '面向实时稠密重建的三维高斯泼溅 SLAM 演进脉络、跟踪精度与渲染基准调研',
    phase: 'surveying',
    updatedAt: Date.now(),
  })
  ws.upsertNode({
    id: 'node-survey-1',
    topicId: 'topic-3dgs',
    kind: 'survey',
    title: '三维高斯泼溅三库基准与句级溯源调研',
    status: 'completed',
    position: { x: 180, y: 140 },
    artifactPaths: [],
    updatedAt: Date.now(),
  })

  for (const g of [
    { canonicalTerm: '3DGS', aliases: ['3D Gaussian Splatting'], zhShortTitle: '三维高斯泼溅', zhExplanation: '以显式各向异性三维高斯基元表达场景并通过可微瓦片光栅化实现实时新视角合成的表征方法。', sourceType: 'baidu_baike' },
    { canonicalTerm: 'SLAM', zhShortTitle: '同步定位与建图', zhExplanation: '移动传感器在未知环境中实时估计自身位姿并增量构建三维环境地图的算法框架。', sourceType: 'baidu_baike' },
    { canonicalTerm: 'PSNR', zhShortTitle: '峰值信噪比', zhExplanation: '衡量渲染图像与真实图像像素级保真度的对数指标（单位 dB，越高越清晰 ↑）。', sourceType: 'baidu_baike' },
    { canonicalTerm: 'ATE', aliases: ['ATE RMSE'], zhShortTitle: '绝对轨迹误差', zhExplanation: '估计相机轨迹与真实轨迹对齐后的均方根位置误差（单位 cm，越低定位越准 ↓）。', sourceType: 'paper_context' },
    { canonicalTerm: 'F2M', aliases: ['Frame-to-Model'], zhShortTitle: '帧到模型位姿跟踪', zhExplanation: '将当前观测帧直接与全局三维高斯地图对齐优化位姿，相比逐帧跟踪显著抑制累积漂移。', sourceType: 'table_notes' },
    { canonicalTerm: 'Replica', aliases: ['R'], zhShortTitle: 'Replica 室内三维基准', zhExplanation: '包含高精度室内网格序列，是神经与高斯稠密 SLAM 最核心的定量评测数据集。', sourceType: 'table_notes' },
  ]) {
    ws.glossary.upsert(g)
  }

  const explicitCorpus = options.corpusDir ?? process.env.WERDEN_PREVIEW_CORPUS_DIR
  const resolvedCorpus = options.builtinOnly
    ? null
    : explicitCorpus && existsSync(explicitCorpus)
      ? explicitCorpus
      : DEFAULT_LOCAL_CORPUS_CANDIDATES.find(c => existsSync(c)) ?? null

  const { segmentParseSentences } = literaturePlugin
  const seeded = resolvedCorpus
    ? await seedLocalPdfCorpus(ws, resolvedCorpus, segmentParseSentences,
        await literaturePlugin.resolvePythonCommand({ pythonCommand: options.pythonCommand }))
    : seedBuiltin3dgsFixture(ws, segmentParseSentences)

  await ctx
    .plugin(literaturePlugin, {
      importDirectory: dataRoot,
      allowCloudUpload: false,
      ...(options.pythonCommand || process.env.WERDEN_PYTHON
        ? { pythonCommand: options.pythonCommand ?? process.env.WERDEN_PYTHON }
        : {}),
      ...(envVisionEndpoint ? { visionEndpoint: envVisionEndpoint } : {}),
      ...(envVisionModel ? { visionModel: envVisionModel } : {}),
      autoOrganize: true,
      autoOrganizeDelayMs: 50,
      autoOrganizePollMs: options.pollMs ?? 15000,
    })
    .await()

  await ctx
    .plugin(scansciPlugin, {
      pythonCommand: options.pythonCommand ?? process.env.WERDEN_PYTHON ?? 'python',
      unpaywallEmail: '',
      timeoutMs: 90000,
      importDirectory: dataRoot,
      institutionMethod: 'carsi',
      institutionEntry: '',
      allowInteractive: false,
    })
    .await()

  await ctx.plugin(bridgePlugin).await()

  ctx.werdenLiterature.autoOrganizer.setTranslationLookup?.(lookupSentenceTranslation)
  const autoOrganizeReady = (async () => {
    await ctx.werdenLiterature.autoOrganizer.triggerScan()
    const status = await ctx.werdenLiterature.autoOrganizer.waitForIdle()
    const sampleDraft = [
      'Unlike implicit neural radiance fields that rely on costly per-ray volume marching, 3D Gaussian Splatting enables real-time differentiable tile rasterization.',
      'However, naive Gaussian densification under rapid camera motion or dynamic objects often introduces floating artifacts and pose drift.',
      'To suppress outlier Gaussians during online tracking, recent SLAM systems combine frame-to-model pose optimization with isotropic or covariance regularization.',
      'On Replica and TUM-RGBD benchmarks, Gaussian-based SLAM methods achieve superior PSNR rendering fidelity and sub-centimeter ATE RMSE trajectory accuracy.',
    ].join(' ')
    const prov = literaturePlugin.analyzeDraftProvenance(ws, sampleDraft, { topicId: 'topic-3dgs', limit: 4 })
    for (const draftId of ['default-draft', 'draft-topic-3dgs']) {
      ws.textLibrary.saveDraft({
        draftId,
        topicId: 'topic-3dgs',
        title: '3DGS-SLAM 方法与实验对比初稿',
        content: sampleDraft,
        sentenceProvenance: prov,
      })
    }
    return status
  })()

  const uiKitJsPath = join(repoRoot, 'packages/client/ui-kit/lib/client.js')
  const uiKitCssPath = join(repoRoot, 'packages/client/ui-kit/lib/werden.css')
  if (!options.allowUnbuiltClient && (!existsSync(uiKitJsPath) || !existsSync(uiKitCssPath))) {
    throw new Error('Missing built UI bundle (packages/client/ui-kit/lib/client.js). Run `pnpm run build` first.')
  }
  const uiKitJs = existsSync(uiKitJsPath) ? readFileSync(uiKitJsPath, 'utf8') : '/* unbuilt ui-kit stub */'
  const uiKitCss = existsSync(uiKitCssPath) ? readFileSync(uiKitCssPath, 'utf8') : '/* unbuilt werden.css stub */'

  const htmlShell = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Werden-Science · 科研三库工作台预览</title>
  <link rel="stylesheet" href="/assets/werden.css" />
  <style>
    html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    #dsh-shell { display: flex; width: 100vw; height: 100vh; overflow: hidden; background: var(--dsw-alias-bg-base, oklch(0.932 0.004 260)); }
    #host-sidebar { width: 244px; flex-shrink: 0; height: 100%; transition: width 180ms ease; }
    #host-sidebar[data-collapsed="true"] { width: 52px; }
    #host-stage { flex: 1; min-width: 0; height: 100%; position: relative; }
    #host-overlay { position: fixed; inset: 0; pointer-events: none; z-index: 50; }
  </style>
</head>
<body>
  <div id="dsh-shell">
    <aside id="host-sidebar"></aside>
    <main id="host-stage"></main>
    <div id="host-overlay"></div>
  </div>
  <script>
    const registry = new Map();
    window.__ModuleLoader__ = {
      load({ id, factory }) {
        registry.set(id, factory(dep => dep === '@deepseek-ai/cordis' ? { Service: class {} } : registry.get(dep)));
      }
    };
  </script>
  <script src="/assets/ui-kit.js"></script>
  <script type="module">
    const kit = registry.get('@werden-science/dsh-ui-kit');
    const sidebar = document.getElementById('host-sidebar');
    const stage = document.getElementById('host-stage');
    const overlay = document.getElementById('host-overlay');
    const shell = document.getElementById('dsh-shell');
    const fetchSurface = async () => (await fetch('/werden/preview-surface-data')).json();
    let data = await fetchSurface();
    let collapsed = false, colorMode = 'light';
    const surface = kit.mountResearchSurface({
      sidebar, stage, overlay, colorMode, collapsed, data,
      onToggleSidebar() { collapsed = !collapsed; sidebar.setAttribute('data-collapsed', String(collapsed)); surface.setCollapsed(collapsed); },
      onThemePreferenceChange(next) { if (next === 'light' || next === 'dark') { colorMode = next; surface.setColorMode(colorMode); } },
      onFrameTokensChange(tokens) { for (const [k, pair] of Object.entries(tokens)) shell.style.setProperty(k, pair[colorMode]); },
      onExit() {}
    });
    let prevDone = data?.autoOrganize?.completedPapers ?? 0;
    let wasRunning = Boolean(data?.autoOrganize?.running || (data?.autoOrganize?.queuedPapers ?? 0) > 0);
    setInterval(async () => {
      try {
        const st = (await (await fetch('/werden/api/auto-organize/status')).json())?.status;
        if (!st) return;
        const nowRunning = Boolean(st.running || st.queuedPapers > 0);
        if (st.completedPapers !== prevDone || (wasRunning && !nowRunning)) {
          prevDone = st.completedPapers; wasRunning = nowRunning;
          surface.setData?.(await fetchSurface());
        } else { wasRunning = nowRunning; }
      } catch (_ignore) {}
    }, 2500);
  </script>
</body>
</html>`

  let boundPort = options.port ?? Number(process.env.PORT || 8860)
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${boundPort}`)
    if (url.pathname.startsWith('/werden/api/') && bridgeHandler) {
      await bridgeHandler(req, res)
      return
    }
    if (url.pathname === '/werden/preview-surface-data') {
      const snapJson = await (await fetch(`http://127.0.0.1:${boundPort}/werden/api/snapshot`)).json()
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(surfaceDataFromSnapshot(snapJson)))
      return
    }
    if (url.pathname === '/assets/ui-kit.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' }).end(uiKitJs)
      return
    }
    if (url.pathname === '/assets/werden.css') {
      res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' }).end(uiKitCss)
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(htmlShell)
  })

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(boundPort, '127.0.0.1', () => resolveListen())
  })
  const addr = server.address()
  boundPort = typeof addr === 'object' && addr ? addr.port : boundPort
  const origin = `http://127.0.0.1:${boundPort}`

  return {
    origin,
    port: boundPort,
    dataRoot,
    seeded,
    waitForAutoOrganize: () => autoOrganizeReady,
    async close() {
      await ctx.fiber.dispose()
      server.closeAllConnections()
      await new Promise(resolveClose => server.close(() => resolveClose()))
      if (ownsTempRoot) rmSync(dataRoot, { recursive: true, force: true })
    },
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const cli = parseCliArgs(process.argv.slice(2))
  if (
    !existsSync(join(REPO_ROOT, 'packages/client/ui-kit/lib/client.js')) ||
    !existsSync(join(REPO_ROOT, 'packages/core/bridge/lib/index.js'))
  ) {
    console.log('[werden-preview] Built artifacts missing; running `pnpm run build` first...')
    const buildRes = spawnSync('pnpm', ['run', 'build'], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    })
    if (buildRes.status !== 0) process.exit(buildRes.status ?? 1)
  }
  const handle = await startScienceLibrariesPreview({
    ...(cli.corpusDir ? { corpusDir: cli.corpusDir } : {}),
    ...(cli.dataRoot ? { dataRoot: cli.dataRoot } : {}),
    ...(cli.pythonCommand ? { pythonCommand: cli.pythonCommand } : {}),
    ...(cli.port !== undefined ? { port: cli.port } : {}),
    builtinOnly: cli.builtinOnly,
  })
  console.log(`[werden-preview] Mode=${handle.seeded.mode}; papers=${handle.seeded.importedPapers}; figures=${handle.seeded.importedFigures}; url=${handle.origin}`)
  const finalStatus = await handle.waitForAutoOrganize()
  console.log(`[werden-preview] AutoOrganizer ready: ${finalStatus.completedPapers}/${finalStatus.totalPdfPapers} PDFs organized`)
}
