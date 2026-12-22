import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, describe, expect, it } from 'vitest'
import { figureTools } from '../src/figure-tools.ts'

describe('werden_figure_list metadata filters', () => {
  let root: string | undefined
  let ctx: Context | undefined

  afterEach(async () => {
    if (ctx) await ctx.fiber.dispose()
    if (root) rmSync(root, { recursive: true, force: true })
    ctx = undefined
    root = undefined
  })

  it('filters by venues, domains, venueQuery, and image presence before applying limit', { timeout: 20_000 }, async () => {
    root = mkdtempSync(join(tmpdir(), 'werden-figure-filters-'))
    ctx = new Context()
    ctx.provide('workspaceRegistry', { create: async () => ({ id: 'figure-filter-workspace' }) })
    await ctx.plugin(workspace, { dataRoot: root }).await()

    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 'topic-filter', slug: 'filter-test', title: '筛选测试', phase: 'surveying', updatedAt: 0 })
    ws.upsertTopic({ id: 'topic-other', slug: 'other-test', title: '另一课题', phase: 'surveying', updatedAt: 0 })
    const sessionId = 'session-filter'
    ws.bindSession({ sessionId, topicId: 'topic-filter', presetId: 'werden-literature', title: '筛选测试会话' })
    const addPaper = (id: string, topicId: string, venueAbbr: string, venueFull: string, domains: string[]) => {
      const paper = ws.paperCatalog.import({
        source: 'crossref', sourceId: id, title: id, authors: [], year: 2025,
        doi: null, arxiv: null, pmid: null, url: '',
      }, topicId)
      ws.paperCatalog.updateMetadataExt(paper.paperId, { venueAbbr, venueFull, domains })
      return paper
    }
    const cvpr = addPaper('paper-cvpr', 'topic-filter', 'CVPR', 'IEEE/CVF Conference on Computer Vision', ['SLAM'])
    const cvprw = addPaper('paper-cvprw', 'topic-filter', 'CVPRW', 'CVPR Workshops', ['Robotics'])
    const eccv = addPaper('paper-eccv', 'topic-filter', 'ECCV', 'European Conference on Computer Vision', ['SLAM'])
    const other = addPaper('paper-other', 'topic-other', 'CVPR', 'IEEE/CVF Conference on Computer Vision', ['SLAM'])
    const addMaterials = (paperId: string, count = 1) => {
      const parseId = `parse-${paperId}`
      ws.evidence.saveParse({ paperId, parseId, quality: 'layout', blocks: Array.from({ length: count }, (_, index) => ({
        kind: 'image' as const, page: index + 1, bbox: [10, 20, 100, 110] as [number, number, number, number], text: `Figure ${index + 1}`,
      })) })
      return ws.evidence.materialsForParse(parseId).map(({ materialId, anchorId }, index) => ws.materialGallery.upsertParsedFigure({
        materialId, anchorId, paperId, parseId, kind: 'figure', title: materialId, caption: materialId,
        summaryTagZh: materialId, paperType: 'method', figureTaxonomy: 'architecture', page: index + 1,
        ...(index === 0 ? { imageName: 'figure.png' } : {}),
      }).materialId)
    }
    const [cvprImage, cvprNoImage] = addMaterials(cvpr.paperId, 2)
    const [cvprwImage] = addMaterials(cvprw.paperId)
    const [eccvImage] = addMaterials(eccv.paperId)
    const [otherTopicImage] = addMaterials(other.paperId)

    const exec = { agent: { id: sessionId }, signal: new AbortController().signal } as ToolRunContext
    const list = figureTools(ctx).find(tool => tool.name === 'werden_figure_list')!
    const run = async (args: Record<string, unknown>) => {
      const result = await list.execute(args as never, exec) as { figures: { materialId: string }[] }
      return result.figures.map(figure => figure.materialId).sort()
    }

    await expect(run({ venues: ['CVPR'] })).resolves.toEqual([cvprImage, cvprNoImage].sort())
    await expect(run({ domains: ['SLAM'] })).resolves.toEqual([cvprImage, cvprNoImage, eccvImage].sort())
    await expect(run({ venueQuery: 'computer vision' })).resolves.toEqual([cvprImage, cvprNoImage, eccvImage].sort())
    await expect(run({ hasImage: false })).resolves.toEqual([cvprNoImage])
    const firstImage = await run({ hasImage: true, limit: 1 })
    expect(firstImage).toHaveLength(1)
    expect([cvprImage, cvprwImage, eccvImage]).toContain(firstImage[0])
    await expect(run({
      kind: 'figure', venues: [' cvpr '],
      domains: ['SLAM'],
      venueQuery: 'computer vision',
      hasImage: true,
      allTopics: true,
      limit: 2,
    })).resolves.toEqual([cvprImage, otherTopicImage].sort())
  })
})
