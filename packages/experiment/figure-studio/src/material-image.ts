import { lstat, readFile, realpath } from 'node:fs/promises'
import { extname, join, relative, sep } from 'node:path'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { FigureStudioError } from './errors.ts'

const IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

export interface ResolvedMaterialImage {
  readonly materialId: string
  readonly anchorId: string
  readonly title: string
  readonly figureTaxonomy: string
  readonly summaryTagZh: string
  readonly caption: string
  readonly paperTitle: string
  readonly paperId: string
  readonly imageName: string
  readonly imagePath: string
  readonly relativePath: string
  readonly mimeType: string
  readonly sizeBytes: number
  readonly bytes: Buffer
}

/** Resolve an existing library figure crop by materialId; read-only and path-confined. */
export async function resolveMaterialReferenceImage(
  ws: WerdenWorkspaceService,
  materialId: string,
  signal?: AbortSignal,
): Promise<ResolvedMaterialImage> {
  signal?.throwIfAborted()
  const id = materialId.trim()
  if (!id || !/^[\w.-]{1,128}$/.test(id)) {
    throw new FigureStudioError(`无效的图表素材编号：${materialId}`, 'INVALID_MATERIAL_ID')
  }
  const item = ws.materialGallery.get(id)
  if (!item) {
    throw new FigureStudioError(`未在素材库中找到参考图表素材：${id}`, 'INSPIRATION_MATERIAL_NOT_FOUND')
  }
  if (!item.imageName) {
    throw new FigureStudioError(`图表素材 ${id} 缺少切图文件`, 'MATERIAL_IMAGE_MISSING')
  }
  if (
    !/^[\w-]+\.(?:png|jpe?g|webp)$/i.test(item.imageName) ||
    !/^[\w-]+$/.test(item.paperId) ||
    !/^[\w-]+$/.test(item.parseId)
  ) {
    throw new FigureStudioError(`图表素材 ${id} 的切图路径格式不合法`, 'INVALID_MATERIAL_IMAGE_PATH')
  }
  const mimeType = IMAGE_MIME_BY_EXT[extname(item.imageName).toLowerCase()]
  if (!mimeType) {
    throw new FigureStudioError(`不支持的素材切图格式：${item.imageName}`, 'UNSUPPORTED_IMAGE_TYPE')
  }

  const root = await realpath(ws.dataRoot)
  let target = join(ws.pathFor('libraryDerived'), item.paperId, 'parse', item.parseId, 'figures', item.imageName)
  try {
    await lstat(target)
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
    if (code !== 'ENOENT') {
      throw new FigureStudioError(`读取素材切图元信息失败：${id}`, 'MATERIAL_IMAGE_READ_FAILED', { cause: error })
    }
    target = join(ws.pathFor('libraryPapers'), item.paperId, 'parse', item.parseId, 'images', item.imageName)
    try {
      await lstat(target)
    } catch (fallbackError) {
      throw new FigureStudioError(`素材库切图文件不存在：${id} (${item.imageName})`, 'MATERIAL_IMAGE_MISSING', { cause: fallbackError })
    }
  }

  const realTarget = await realpath(target)
  const relFromRoot = relative(root, realTarget)
  if (!relFromRoot || relFromRoot.startsWith('..') || relative(target, realTarget) !== '') {
    throw new FigureStudioError(`素材切图路径越界或包含符号链接：${id}`, 'INVALID_MATERIAL_IMAGE_PATH')
  }
  signal?.throwIfAborted()
  const bytes = await readFile(realTarget, signal ? { signal } : undefined)
  return {
    materialId: item.materialId,
    anchorId: item.anchorId,
    title: item.title,
    figureTaxonomy: item.figureTaxonomy,
    summaryTagZh: item.summaryTagZh,
    caption: item.captionZh || item.caption || '',
    paperTitle: item.paperTitle ?? '',
    paperId: item.paperId,
    imageName: item.imageName,
    imagePath: realTarget,
    relativePath: relFromRoot.split(sep).join('/'),
    mimeType,
    sizeBytes: bytes.byteLength,
    bytes,
  }
}
