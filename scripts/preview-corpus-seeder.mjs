import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'

const TRANSLATIONS_PATH = join(import.meta.dirname, 'preview-3dgs-translations.json')
const OCR_CACHE_PATH = join(import.meta.dirname, 'preview-3dgs-ocr-cache.json')

export function normTranslationKey(text) {
  return createHash('sha1')
    .update(String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase(), 'utf8')
    .digest('hex')
    .slice(0, 16)
}

const BUILTIN_SENTENCE_ZH = new Map()
let cachedCorpusDict = null
let cachedOcrDict = null

function getCorpusDict() {
  if (cachedCorpusDict) return cachedCorpusDict
  if (!existsSync(TRANSLATIONS_PATH)) return { captions: {}, sentences: {} }
  cachedCorpusDict = JSON.parse(readFileSync(TRANSLATIONS_PATH, 'utf8'))
  return cachedCorpusDict
}

function getOcrDict() {
  if (cachedOcrDict) return cachedOcrDict
  if (!existsSync(OCR_CACHE_PATH)) return {}
  cachedOcrDict = JSON.parse(readFileSync(OCR_CACHE_PATH, 'utf8'))
  return cachedOcrDict
}

export function lookupImageOcrBlocks(imgFile) {
  if (!imgFile) return []
  const hit = getOcrDict()[imgFile]
  return Array.isArray(hit) ? hit : []
}

export function resolveMediaOcrBlocks(item) {
  return item?.imgFile ? lookupImageOcrBlocks(item.imgFile) : []
}

// Sidecars lack page coordinates. Match their cells against the PDF before publishing anchors.
function locatePreviewMedia(pdfPath, outputDir, media, blocks, python) {
  const tables = media.flatMap((item, i) => item.kind === 'table' && item.tableHtml
    ? [{ id: 'table_' + (i + 1), caption: item.caption, tableHtml: item.tableHtml }] : [])
  const figures = media.flatMap((item, index) => item.kind === 'figure' ? [{ index, caption: item.caption }] : [])
  if (!tables.length && !figures.length) return
  if (!python) {
    console.warn('[preview] PyMuPDF unavailable; table screenshots omitted')
    return
  }
  const result = spawnSync(python, ['-B', join(import.meta.dirname, 'preview-table-crops.py')], {
    input: JSON.stringify({ pdfPath, outputDir, tables, figures }), encoding: 'utf8', windowsHide: true,
    timeout: 60000, maxBuffer: 8 * 1024 * 1024,
  })
  if (result.status !== 0) {
    console.warn('[preview] PDF table crop failed:', result.error?.message ?? result.stderr.slice(-300))
    return
  }
  // PDF libraries can write diagnostic lines before the worker's JSON result.
  let response
  try {
    response = JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1))
  } catch (error) {
    console.warn('[preview] Invalid PDF crop response:', error.message)
    return
  }
  if (!Array.isArray(response?.items)) return
  const crops = new Map(response.items.map(crop => [crop.id, crop]))
  const mediaBlocks = blocks.filter(b => b.kind === 'image' || b.kind === 'table')
  for (const [i, item] of media.entries()) {
    if (item.kind === 'figure') {
      const page = response.figurePages?.[i]
      if (!Number.isInteger(page) || page < 1 || mediaBlocks[i]?.kind !== 'image') continue
      mediaBlocks[i].page = item.page = page
      const crop = crops.get('figure_' + i)
      if (crop?.imageName === 'figure_' + i + '.png' && existsSync(join(outputDir, crop.imageName))) {
        item.crop = crop
        mediaBlocks[i].bbox = crop.bbox
      }
      continue
    }
    const block = mediaBlocks[i]
    const id = 'table_' + (i + 1)
    const crop = crops.get(id)
    if (!crop || block?.kind !== 'table' || crop.imageName !== id + '.png' || !existsSync(join(outputDir, crop.imageName))) {
      console.warn('[preview] No reliable PDF crop:', item.caption.slice(0, 70))
      continue
    }
    item.crop = crop
    block.page = item.page = crop.page
    block.bbox = crop.bbox
  }
}

export function lookupCaptionTranslation(enText) {
  const hit = getCorpusDict().captions?.[normTranslationKey(enText)]
  return hit && typeof hit.zh === 'string' && hit.zh.trim() ? hit : undefined
}

export function lookupSentenceTranslation(enText) {
  const key = normTranslationKey(enText)
  return BUILTIN_SENTENCE_ZH.get(key) ?? getCorpusDict().sentences?.[key] ?? getCorpusDict().captions?.[key]?.zh
}

const cleanTex = s =>
  String(s ?? '')
    .replace(/\{\{?|\}?\}/g, '')
    .replace(/\\emph\s*/g, '')
    .replace(/\$\^\{3\}\$/g, '³')
    .replace(/\s+/g, ' ')
    .trim()

function parseSimpleBib(bibRaw) {
  const map = new Map()
  for (const raw of bibRaw.split(/(?=@\w+\s*\{)/g).filter(b => b.trim().startsWith('@'))) {
    const getField = name => {
      const m = new RegExp(`\\b${name}\\s*=\\s*(?:\\{([\\s\\S]*?)\\}|"([^"]*)"|(\\d{4}))\\s*(?:,|\\n|\\})`, 'i').exec(raw)
      return cleanTex(m?.[1] ?? m?.[2] ?? m?.[3] ?? '')
    }
    const title = getField('title')
    if (!title) continue
    const fileField = getField('file')
    const stem = fileField ? basename(fileField.replace(/\\/g, '/'), '.pdf').toLowerCase() : ''
    const rec = {
      title,
      authors: getField('author').split(/\s+and\s+/i).map(cleanTex).filter(Boolean),
      year: Number(getField('year')) || 2024,
      arxiv: getField('eprint') || null,
      doi: getField('doi') || null,
    }
    if (stem) map.set(stem, rec)
    map.set(`t:${title.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 28)}`, rec)
  }
  return map
}

function parseFilenameMeta(stem) {
  const m = stem.match(/^(.+?)\s*-\s*(\d{4})\s*-\s*(.+)$/)
  if (!m) return { title: stem, authors: ['Research Team'], year: 2024 }
  return { authors: [m[1].replace(/等$/, ' et al.').trim()], year: Number(m[2]), title: m[3].trim() }
}

function copyOrLink(src, dst) {
  if (existsSync(dst)) return
  try {
    linkSync(src, dst)
  } catch (_crossVolume) {
    copyFileSync(src, dst)
  }
}

export function makeVectorPdf(label = '3DGS SLAM Preview Fixture') {
  const safe = label.replace(/[^a-zA-Z0-9 .:-]/g, ' ').slice(0, 60)
  const stream = [
    `BT /F1 14 Tf 80 820 Td (${safe}) Tj ET`,
    'BT /F1 12 Tf 120 760 Td (Encoder) Tj ET',
    'BT /F1 12 Tf 320 760 Td (Gaussian) Tj ET',
    'BT /F1 12 Tf 520 760 Td (Decoder) Tj ET',
    'BT /F1 12 Tf 720 760 Td (Rasterizer) Tj ET',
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
    offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body)
}

// Only resolve known sidecar folders under the selected corpus, never an absolute Markdown path.
const sidecarFigure = /^!\[\]\((?:\/Assets\/papers\/(?:[\w.-]+\/)*_markdown_sources\/)?(images|figures)\/([\w-]+\.(?:jpg|jpeg|png))\)/i

export function parseMarkdownBlocksAndMedia(mdRaw) {
  const lines = mdRaw.split(/\r?\n/)
  const blocks = []
  const media = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line || line.startsWith('$$')) continue
    const imgM = sidecarFigure.exec(line)
    if (imgM) {
      let cap = ''
      let capIdx = -1
      let lastImg = imgM
      for (let k = i + 1; k <= Math.min(lines.length - 1, i + 8); k++) {
        const t = (lines[k] ?? '').trim()
        if (!t || /^\(?[a-z0-9]{1,2}\)?$/i.test(t)) continue
        const subImg = sidecarFigure.exec(t)
        if (subImg) { lastImg = subImg; continue }
        if (/^(?:Fig(?:ure|\.)?|FIG(?:URE|\.)?)\s*[0-9IVX]+/i.test(t)) {
          cap = t.replace(/\s+/g, ' ')
          capIdx = k
          break
        }
        if (/^\([a-z]\)\s/i.test(t)) continue
        break
      }
      if (cap && media.filter(m => m.kind === 'figure').length < 4) {
        media.push({ kind: 'figure', imgDir: lastImg[1], imgFile: lastImg[2], caption: cap, page: null })
        blocks.push({ kind: 'image', text: cap, page: null, bbox: null })
      }
      if (capIdx > i) i = capIdx
      continue
    }
    if (line.startsWith('<table')) {
      let cap = ''
      for (let k = i - 1; k >= Math.max(0, i - 4); k--) {
        const t = (lines[k] ?? '').trim()
        if (!t) continue
        if (/^(?:Table|TABLE|Tab\.)\s*[0-9IVX]+/i.test(t)) { cap = t.replace(/\s+/g, ' '); break }
        break
      }
      if (!cap) {
        for (let k = i + 1; k <= Math.min(lines.length - 1, i + 4); k++) {
          const t = (lines[k] ?? '').trim()
          if (!t) continue
          if (/^(?:Table|TABLE|Tab\.)\s*[0-9IVX]+/i.test(t)) { cap = t.replace(/\s+/g, ' '); break }
          break
        }
      }
      if (cap && media.filter(m => m.kind === 'table').length < 2) {
        media.push({ kind: 'table', imgFile: null, tableHtml: line, caption: cap, page: null })
        blocks.push({ kind: 'table', text: `${cap}\n${line.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 500)}`, page: null, bbox: null })
      }
      continue
    }
    if (!line.startsWith('#') && !line.startsWith('!') && !line.startsWith('<') && line.length >= 40) {
      const clean = line.replace(/\s+/g, ' ')
      blocks.push({ kind: 'text', text: clean, page: null, bbox: null })
    }
  }
  return { blocks, media }
}

export function inferFigMeta(kind, caption, paperTitle, explicitZh) {
  const c = caption.toLowerCase()
  const paperType = /\b(survey|review|era|advances)\b/i.test(paperTitle) ? 'survey' : 'method'
  const lookedUp = lookupCaptionTranslation(caption)
  const captionZh = explicitZh?.trim() || lookedUp?.zh?.trim() || undefined
  const figureNumber = /^(?:fig(?:ure)?[.]?) +([0-9]+)/i.exec(caption.trim())?.[1]
  const shortPaper = paperTitle.split(':')[0].trim()
  // A translated caption is not a model analysis. Never seed fabricated findings or metrics.
  const deepExplanation = {
    summaryZh: '',
    degraded: true,
    reason: 'PREVIEW_NOT_ANALYZED',
  }
  if (kind === 'table') {
    const figureTaxonomy = /categor|taxonomy|feature|summary|method characteristics/i.test(c) && !/accuracy|performance|metric|quantitative|tracking|ablation/i.test(c) ? 'method_table' : 'result_table'
    const summaryTagZh = lookedUp?.tagZh?.trim() || `${shortPaper} · ${figureTaxonomy === 'method_table' ? '方法特性对比表' : '定量指标对比表'}`
    return {
      paperType,
      figureTaxonomy,
      summaryTagZh,
      ...(captionZh ? { captionZh } : {}),
      deepExplanation,
    }
  }
  const figureTaxonomy = /ablation|curve/i.test(c)
    ? 'ablation_curve'
    : /qualitative|visual comparison|comparison|render performance/i.test(c)
      ? 'qualitative'
      : /taxonomy|tree|structure/i.test(c)
        ? 'taxonomy_tree'
        : /evolution|timeline/i.test(c)
          ? 'evolution_timeline'
          : 'architecture'
  const taxZh = figureTaxonomy === 'qualitative' ? '渲染定性对比图' : figureTaxonomy === 'ablation_curve' ? '模块消融分析图' : figureTaxonomy === 'taxonomy_tree' ? '分类体系架构图' : '核心方法示意图'
  const topic = figureTaxonomy === 'architecture' && /overview of .*framework|main components/i.test(c)
    ? '方法框架与模块'
    : figureTaxonomy === 'architecture' && /we present|we introduce/i.test(c)
      ? '任务与方法概览'
      : taxZh
  const label = lookedUp?.tagZh?.trim() || [shortPaper, topic].join(' · ')
  const summaryTagZh = figureNumber ? ['图 ' + figureNumber, label].join(' · ') : label
  return {
    paperType,
    figureTaxonomy,
    summaryTagZh,
    ...(captionZh ? { captionZh } : {}),
    deepExplanation,
  }
}

async function hashPdf(filePath) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(filePath)) hash.update(bytes)
  return hash.digest('hex')
}

function savePreviewParse(ws, parse, markdown, segmentParseSentences) {
  const { paperId, parseId, sourceSha256, extractor, quality, blocks } = parse
  const parseDir = join(ws.pathFor('libraryDerived'), paperId, 'parse', parseId)
  mkdirSync(join(parseDir, 'figures'), { recursive: true })
  writeFileSync(join(parseDir, 'full.md'), markdown)
  writeFileSync(join(parseDir, 'blocks.json'), JSON.stringify(blocks))
  writeFileSync(join(parseDir, 'manifest.json'), JSON.stringify({ paperId, parseId, sourceSha256, extractor, quality }))
  ws.evidence.saveParse(parse)
  const result = segmentParseSentences(paperId, parseId, ws.evidence.anchors(parseId))
  if (result.sentences.length) ws.textLibrary.saveSentences(parseId, result.documentChecksum, result.sentences)
  return join(parseDir, 'figures')
}

export async function seedLocalPdfCorpus(ws, corpusDir, segmentParseSentences, python) {
  const root = resolve(corpusDir)
  const pdfFiles = []
  const bibFiles = []
  const mdDirs = new Set()

  const walk = dir => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name)
      if (ent.isDirectory()) {
        if (ent.name === '_markdown_sources') mdDirs.add(full)
        if (ent.name.startsWith('_') || ent.name.startsWith('.')) continue
        walk(full)
      } else if (ent.isFile()) {
        if (ent.name.toLowerCase().endsWith('.pdf')) pdfFiles.push(full)
        else if (ent.name.toLowerCase().endsWith('.bib')) bibFiles.push(full)
      }
    }
  }
  walk(root)

  const bibMap = new Map()
  for (const bf of bibFiles) {
    for (const [k, v] of parseSimpleBib(readFileSync(bf, 'utf8'))) bibMap.set(k, v)
  }

  const seenStems = new Set()
  const papersRoot = ws.pathFor('libraryPapers')
  let importedPapers = 0
  let importedFigures = 0

  for (const [idx, pdfPath] of pdfFiles.sort().entries()) {
    const stem = basename(pdfPath, '.pdf')
    if (seenStems.has(stem.toLowerCase())) continue
    seenStems.add(stem.toLowerCase())
    const fallback = parseFilenameMeta(stem)
    const bib = bibMap.get(stem.toLowerCase()) ?? bibMap.get(`t:${fallback.title.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 28)}`)
    const title = bib?.title || fallback.title
    const paper = ws.paperCatalog.import(
      {
        source: bib?.arxiv ? 'arxiv' : 'crossref',
        sourceId: bib?.arxiv || `local-corpus-${String(idx + 1).padStart(3, '0')}`,
        title,
        authors: bib?.authors?.length ? bib.authors : fallback.authors,
        year: bib?.year || fallback.year,
        doi: bib?.doi || null,
        arxiv: bib?.arxiv || null,
        pmid: null,
        url: bib?.arxiv ? `https://arxiv.org/abs/${bib.arxiv}` : `https://scholar.google.com/scholar?q=${encodeURIComponent(title)}`,
      },
      'topic-3dgs',
    )
    importedPapers += 1
    const pDir = join(papersRoot, paper.paperId)
    mkdirSync(pDir, { recursive: true })
    const sourcePdf = join(pDir, 'source.pdf')
    copyOrLink(pdfPath, sourcePdf)

    const mdDir = [...mdDirs].find(d => existsSync(join(d, `${stem}.md`))) ?? (existsSync(join(dirname(pdfPath), `${stem}.md`)) ? dirname(pdfPath) : null)
    if (!mdDir) continue
    const markdown = readFileSync(join(mdDir, `${stem}.md`), 'utf8')
    const { blocks, media } = parseMarkdownBlocksAndMedia(markdown)
    if (blocks.length === 0) continue

    const parseId = `parse-local-${String(idx + 1).padStart(3, '0')}`
    locatePreviewMedia(sourcePdf, join(ws.pathFor('libraryDerived'), paper.paperId, 'parse', parseId, 'figures'), media, blocks, python)
    const imgOut = savePreviewParse(ws, {
      paperId: paper.paperId,
      parseId,
      sourceSha256: await hashPdf(sourcePdf),
      extractor: 'preview-markdown-sidecar',
      quality: media.length ? 'layout' : 'text-only',
      blocks,
    }, markdown, segmentParseSentences)
    const mediaMats = ws.evidence.materialsForParse(parseId).filter(m => m.kind === 'image' || m.kind === 'table')
    for (let m = 0; m < Math.min(media.length, mediaMats.length); m++) {
      const item = media[m]
      const mat = mediaMats[m]
      if (mat.kind !== (item.kind === 'table' ? 'table' : 'image') || mat.page !== item.page ||
          (mat.text !== item.caption && !mat.text.startsWith(`${item.caption}\n`))) continue
      let imageName = item.crop?.imageName
      if (!imageName && item.imgFile && existsSync(join(mdDir, item.imgDir, item.imgFile))) {
        imageName = `fig_${m + 1}${extname(item.imgFile).toLowerCase()}`
        copyFileSync(join(mdDir, item.imgDir, item.imgFile), join(imgOut, imageName))
      }
      const inf = inferFigMeta(item.kind, item.caption, title)
      const ocrBlocks = item.crop?.ocrBlocks ?? resolveMediaOcrBlocks(item)
      ws.materialGallery.upsertParsedFigure({
        materialId: mat.materialId,
        anchorId: mat.anchorId,
        paperId: paper.paperId,
        parseId,
        kind: item.kind,
        title: inf.summaryTagZh,
        caption: item.caption,
        ...(inf.captionZh ? { captionZh: inf.captionZh } : {}),
        summaryTagZh: inf.summaryTagZh,
        paperType: inf.paperType,
        figureTaxonomy: inf.figureTaxonomy,
        page: item.page,
        bbox: item.crop?.bbox ?? null,
        ...(imageName ? { imageName } : {}),
        ...(ocrBlocks.length > 0 ? { ocrBlocks } : {}),
        deepExplanation: inf.deepExplanation,
      })
      importedFigures += 1
    }
  }
  return { mode: 'local-corpus', corpusDir: root, importedPapers, importedFigures }
}

const BUILTIN_FIXTURES = [
  {
    arxiv: '2312.06741',
    year: 2024,
    title: 'Gaussian Splatting SLAM',
    authors: ['Hidenobu Matsuki', 'Riku Murai', 'Paul H. J. Kelly', 'Andrew J. Davison'],
    paperType: 'method',
    sentences: [
      ['We present the first online visual SLAM system based solely on the 3D Gaussian Splatting representation.', '本文提出了首个完全基于三维高斯泼溅（3DGS）场景表征的在线视觉 SLAM 系统。'],
      ['Unlike implicit neural fields that require expensive per-pixel ray marching, explicit 3D Gaussians enable fast differentiable tile rasterization up to 200 fps.', '不同于需要高昂逐像素光线步进开销的隐式神经辐射场，显式三维高斯能够支持高达 200 帧/秒的快速可微瓦片光栅化。'],
      ['However, naive incremental Gaussian insertion causes elongated anisotropic artifacts along viewing rays.', '然而，朴素的增量式高斯基元插入会沿观测视线方向产生细长的各向异性伪影。'],
      ['We derive the analytical Jacobian on the SE(3) Lie group for direct frame-to-model camera pose optimization against 3D Gaussians.', '我们推导了 SE(3) 李群上的解析雅可比矩阵，直接将当前观测帧与全局三维高斯地图进行帧到模型（Frame-to-Model）相机位姿优化。'],
      ['To preserve geometric consistency, we introduce isotropic scale regularization and keyframe covisibility pruning.', '为保持三维几何一致性，我们引入了各向同性尺度正则化约束与基于关键帧共视关系的基元剪枝策略。'],
      ['On Replica, MonoGS achieves 37.50 dB PSNR and 0.58 cm ATE RMSE in RGB-D mode.', '在 Replica 基准测试上，MonoGS 在 RGB-D 模式下取得了 37.50 dB 的峰值信噪比（PSNR）与 0.58 cm 的绝对轨迹均方根误差（ATE RMSE）。'],
      ['On TUM-RGBD, MonoGS reaches 1.47 cm ATE RMSE at 3 fps live reconstruction.', '在 TUM-RGBD 数据集上，MonoGS 在 3 帧/秒在线稠密重建速率下达到 1.47 cm 的 ATE RMSE 轨迹精度。'],
      ['A limitation is sensitivity to severe motion blur when shutter exposure is long.', '该方法的一项局限在于长快门曝光引起剧烈运动模糊时位姿跟踪精度容易受影响。'],
    ],
    figCaption: 'Fig. 1. Unified 3DGS-SLAM pipeline performing SE(3) Jacobian tracking and isotropic regularized mapping.',
    figCaptionZh: '图 1. 统一的三维高斯泼溅 SLAM 整体架构：基于 SE(3) 解析雅可比的前端位姿跟踪与各向同性正则化后端建图。',
    tblCaption: 'Table 1. Quantitative PSNR and ATE RMSE comparison on Replica and TUM-RGBD.',
    tblCaptionZh: '表 1. 在 Replica 与 TUM-RGBD 室内基准数据集上的 PSNR 渲染保真度与 ATE RMSE 轨迹误差定量对比。',
  },
  {
    arxiv: '2410.12345',
    year: 2024,
    title: 'MotionGS: Compact Gaussian Splatting SLAM by Motion Filter',
    authors: ['Ruijie Guo', 'Linning Xu', 'Bo Dai'],
    paperType: 'method',
    sentences: [
      ['Dynamic foreground objects and redundant keyframes severely degrade dense Gaussian SLAM tracking accuracy and memory efficiency.', '动态前景物体与冗余关键帧会显著降低稠密三维高斯 SLAM 系统的相机跟踪精度与显存效率。'],
      ['Existing dynamic SLAM pipelines rely on heavy multi-stage segmentation networks that bottleneck real-time operation.', '现有的动态 SLAM 流程往往依赖沉重的多阶段语义分割网络，成为实时运行的计算瓶颈。'],
      ['We propose MotionGS, coupling a lightweight optical-flow motion filter with covariance-regularized Gaussian pruning.', '本文提出 MotionGS，将轻量级光流运动滤波器与协方差正则化高斯基元剪枝紧密耦合。'],
      ['By masking non-rigid motion residuals before frame-to-model alignment, camera pose drift is substantially suppressed.', '通过在帧到模型对齐前掩膜剔除非刚性运动残差，相机位姿累积漂移得到了大幅抑制。'],
      ['On Replica, MotionGS achieves 36.42 dB PSNR and 0.42 cm ATE RMSE at 45 fps.', '在 Replica 数据集上，MotionGS 以 45 帧/秒的运行帧率取得了 36.42 dB 的 PSNR 与 0.42 cm 的 ATE RMSE。'],
      ['On BONN dynamic sequences, MotionGS reduces ATE RMSE to 2.15 cm while cutting memory footprint by 48%.', '在 BONN 动态场景序列中，MotionGS 将 ATE RMSE 降低至 2.15 cm，同时将显存占用削减了 48%。'],
    ],
    figCaption: 'Fig. 2. MotionGS dual-branch motion filter and compact Gaussian map maintenance.',
    figCaptionZh: '图 2. MotionGS 双分支动态运动滤波与紧凑三维高斯地图维护流程示意图。',
    tblCaption: 'Table 2. Dynamic SLAM benchmark results on Replica and BONN.',
    tblCaptionZh: '表 2. 在 Replica 静态场景与 BONN 动态场景上的 SLAM 定位与重建定量基准对比。',
  },
  {
    arxiv: '2501.00352',
    year: 2025,
    title: 'PanoSLAM: Panoptic 3D Scene Reconstruction via Gaussian SLAM',
    authors: ['Runnan Chen', 'Zhaoqing Wang', 'Wenping Wang'],
    paperType: 'method',
    sentences: [
      ['Simultaneously recovering photorealistic geometry, semantic categories, and 3D instance boundaries remains challenging for online SLAM.', '在在线 SLAM 过程中同时恢复逼真几何外观、语义类别与三维实例边界仍具高度挑战。'],
      ['We introduce PanoSLAM to unify panoptic feature distillation and differentiable Gaussian splatting in a single online loop.', '我们提出 PanoSLAM，将全景特征蒸馏与可微三维高斯泼溅统一在单个在线闭环框架中。'],
      ['Hierarchical panoptic embeddings are anchored directly to 3D Gaussian primitives and supervised via multi-view consistency.', '层次化全景语义嵌入直接锚定在三维高斯基元上，并通过多视角一致性损失加以监督。'],
      ['On Replica, PanoSLAM achieves 35.80 dB PSNR and 84.6% mIoU at 18 fps.', '在 Replica 数据集上，PanoSLAM 在 18 帧/秒速率下同时实现了 35.80 dB 的 PSNR 与 84.6% 的全景分割 mIoU。'],
    ],
    figCaption: 'Fig. 3. PanoSLAM joint geometric-semantic-instance Gaussian field optimization.',
    figCaptionZh: '图 3. PanoSLAM 几何—语义—实例联合三维高斯场在线优化架构图。',
    tblCaption: 'Table 3. Panoptic reconstruction mIoU and PSNR on Replica.',
    tblCaptionZh: '表 3. 在 Replica 数据集上的全景三维重建 mIoU 分割精度与 PSNR 渲染质量对比表。',
  },
  {
    arxiv: '2601.00888',
    year: 2026,
    title: 'Towards Next-Generation SLAM: A Survey on 3DGS-SLAM Focusing on Performance and Robustness',
    authors: ['Wang et al.'],
    paperType: 'survey',
    sentences: [
      ['This survey provides a systematic taxonomy of 3D Gaussian Splatting SLAM across rendering quality, tracking accuracy, speed, and memory compression.', '本综述围绕渲染质量、跟踪精度、实时帧率与显存压缩四个维度，对三维高斯泼溅 SLAM 进行了系统化分类梳理。'],
      ['While frame-to-model tracking dominates indoor RGB-D benchmarks, handling severe motion blur and large-scale outdoor drift remains open.', '尽管帧到模型跟踪在室内 RGB-D 基准上占据主导地位，应对剧烈运动模糊与大尺度室外位姿漂移仍是开放难题。'],
      ['Future research will increasingly integrate event cameras, physical priors, and foundation vision models with compact Gaussian maps.', '未来研究将进一步把事件相机、物理先验及视觉基础模型与紧凑三维高斯地图深度融合。'],
    ],
    figCaption: 'Fig. 2. Overall taxonomy tree of 3DGS-SLAM performance optimization and robustness enhancements.',
    figCaptionZh: '图 2. 面向性能优化与鲁棒性增强的 3DGS-SLAM 方法整体分类体系树。',
    tblCaption: 'TABLE I. Summary of Performance Optimization Techniques in 3DGS-SLAM.',
    tblCaptionZh: '表 I. 3DGS-SLAM 代表性方法在渲染、跟踪、提速与显存优化上的技术特性总览对比表。',
    notesOriginal: 'Notes: R=Replica; T=TUM-RGBD; S=ScanNet; RQ=Rendering Quality; TA=Tracking Accuracy; F2M=Frame-to-Model.',
  },
]

const builtinSeg = new Intl.Segmenter('en', { granularity: 'sentence' })
for (const fx of BUILTIN_FIXTURES) {
  for (const [en, zh] of [
    ...fx.sentences,
    [fx.figCaption, fx.figCaptionZh],
    [fx.tblCaption, fx.tblCaptionZh],
  ]) {
    BUILTIN_SENTENCE_ZH.set(normTranslationKey(en), zh)
    for (const part of builtinSeg.segment(en)) {
      const t = part.segment.trim()
      if (!t) continue
      const labelM = /^(Fig\.|Table|TABLE)\s*([0-9IVX]+)\.$/i.exec(t)
      const partZh = labelM ? `${/^fig/i.test(labelM[1]) ? '图' : '表'} ${labelM[2]}。` : zh
      BUILTIN_SENTENCE_ZH.set(normTranslationKey(t), partZh)
    }
  }
}

export function seedBuiltin3dgsFixture(ws, segmentParseSentences) {
  const papersRoot = ws.pathFor('libraryPapers')
  let importedFigures = 0
  for (const [idx, fx] of BUILTIN_FIXTURES.entries()) {
    const paper = ws.paperCatalog.import(
      {
        source: 'arxiv',
        sourceId: fx.arxiv,
        title: fx.title,
        authors: fx.authors,
        year: fx.year,
        doi: null,
        arxiv: fx.arxiv,
        pmid: null,
        url: `https://arxiv.org/abs/${fx.arxiv}`,
      },
      'topic-3dgs',
    )
    const pDir = join(papersRoot, paper.paperId)
    mkdirSync(pDir, { recursive: true })
    const pdf = makeVectorPdf(fx.title)
    writeFileSync(join(pDir, 'source.pdf'), pdf)

    const parseId = `parse-fixture-${idx + 1}`
    const blocks = [
      ...fx.sentences.map(([text], sIdx) => ({ kind: 'text', text, page: Math.floor(sIdx / 3) + 1, bbox: [40, 60 + sIdx * 40, 920, 95 + sIdx * 40] })),
      { kind: 'image', text: fx.figCaption, page: null, bbox: null },
      { kind: 'table', text: fx.tblCaption, page: null, bbox: null },
    ]
    savePreviewParse(ws, {
      paperId: paper.paperId,
      parseId,
      sourceSha256: createHash('sha256').update(pdf).digest('hex'),
      extractor: 'preview-builtin-fixture',
      quality: 'layout',
      blocks,
    }, blocks.map(block => block.text).join('\n\n'), segmentParseSentences)
    const mediaMats = ws.evidence.materialsForParse(parseId).filter(m => m.kind === 'image' || m.kind === 'table')
    for (const [mIdx, mat] of mediaMats.entries()) {
      const isTable = mIdx === 1
      const cap = isTable ? fx.tblCaption : fx.figCaption
      const capZh = isTable ? fx.tblCaptionZh : fx.figCaptionZh
      const inf = inferFigMeta(isTable ? 'table' : 'figure', cap, fx.title, capZh)
      ws.materialGallery.upsertParsedFigure({
        materialId: mat.materialId,
        anchorId: mat.anchorId,
        paperId: paper.paperId,
        parseId,
        kind: isTable ? 'table' : 'figure',
        title: inf.summaryTagZh,
        caption: cap,
        ...(inf.captionZh ? { captionZh: inf.captionZh } : {}),
        summaryTagZh: inf.summaryTagZh,
        paperType: fx.paperType,
        figureTaxonomy: isTable ? (fx.paperType === 'survey' ? 'method_table' : 'result_table') : inf.figureTaxonomy,
        page: null,
        bbox: null,
        ...(isTable && fx.notesOriginal
          ? {
              tableNotes: {
                notesOriginal: fx.notesOriginal,
                notesZh: '注：R=Replica；T=TUM-RGBD；S=ScanNet；RQ=渲染质量；TA=跟踪精度；F2M=帧到模型跟踪。',
                abbreviations: [
                  { abbr: 'R', expansionEn: 'Replica', expansionZh: 'Replica 室内三维数据集' },
                  { abbr: 'F2M', expansionEn: 'Frame-to-Model', expansionZh: '帧到模型位姿跟踪' },
                ],
              },
            }
          : {}),
        deepExplanation: inf.deepExplanation,
      })
      importedFigures += 1
    }
  }
  return { mode: 'builtin-fixture', importedPapers: BUILTIN_FIXTURES.length, importedFigures }
}
