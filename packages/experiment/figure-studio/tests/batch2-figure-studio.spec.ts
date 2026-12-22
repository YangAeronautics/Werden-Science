import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it } from 'vitest'
import { Orchestrator } from '@werden-science/dsh-agents'
import * as workspacePlugin from '@werden-science/dsh-workspace'
import * as figureStudioPlugin from '../src/index.ts'
import {
  FIGURE_RENDER_MODES,
  FIGURE_SOURCE_KINDS,
  FigureStudioError,
  JOURNAL_LAYOUT_PRESETS,
  PINNED_TAVOTTO_SPEC,
  PLOT_PALETTES,
  PLOT_RHETORICAL_ROLES,
  PLOT_TEMPLATES,
  assessFigureDocumentReadiness,
  getFigurePlottingCatalog,
} from '../src/index.ts'
import { createFigureStudioTools } from '../src/tools.ts'

const SAMPLE_PNG_BYTES = Buffer.concat([
  Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde,
  ]),
  Buffer.alloc(64, 0x41),
])

const VALID_PREFLIGHT_JSON = JSON.stringify({
  journal: 'nature',
  pass: true,
  geometry: { width_mm: 89, height_mm: 62, pass: true },
  fonts: { min_pt: 6.5, max_pt: 8.0, fonttype: 42, pass: true },
  lines: { min_pt: 0.8, max_pt: 1.35, pass: true },
  color: { palette: 'okabe_ito', cvd_status: 'pass_all', pass: true },
  warnings: [],
  errors: [],
})

describe('@werden-science/dsh-figure-studio Batch 2 capabilities', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()
      if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
    }
  })

  async function setupHarness() {
    const dataRoot = mkdtempSync(join(tmpdir(), 'werden-figstudio-b2-'))
    tempDirs.push(dataRoot)

    const ctx = new Context()
    const wsFiber = ctx.plugin(workspacePlugin, { dataRoot })
    await wsFiber.await()
    const ws = ctx.werdenWorkspace
    const objects = ctx.werdenObjects
    ws.upsertTopic({ id: 'topic-b2', slug: 'b2-imaging', title: '显微拼版与图库测试', phase: 'experimenting', updatedAt: 1 })

    const engine = new Orchestrator(ws, {
      async create(req) {
        return req
      },
      async admit() {
        return 'absent'
      },
      async prompt() {},
      cancel() {},
    })
    ctx.provide('werdenAgents' as never, engine as never)

    const fiber = ctx.plugin(figureStudioPlugin, {
      tavottoCommand: 'nonexistent-tavotto-binary-for-test',
      preferredPort: 0,
      startupTimeoutMs: 2_000,
      autoProvision: false,
      tavottoSpec: PINNED_TAVOTTO_SPEC,
    })
    await fiber.await()

    const studio = ctx.werdenFigureStudio
    const figuresSpec = ws.agents.get('werden-figures')!
    const tools = engine.domainFor(figuresSpec).tools
    const byName = new Map<string, ToolDefinition>(tools.map(t => [t.name, t]))
    const exec = { signal: new AbortController().signal } as Parameters<ToolDefinition['execute']>[1]

    return {
      dataRoot,
      ctx,
      ws,
      objects,
      engine,
      wsFiber,
      fiber,
      studio,
      byName,
      exec,
      async teardown() {
        await fiber.dispose()
        await engine.dispose()
        await wsFiber.dispose()
      },
    }
  }

  it('exposes full plotting catalog (8 roles, 32 palettes, 61 templates, 15 journal presets) and supports section="roles"', async () => {
    expect(PLOT_RHETORICAL_ROLES).toHaveLength(8)
    expect(PLOT_PALETTES).toHaveLength(32)
    expect(PLOT_TEMPLATES).toHaveLength(61)
    expect(JOURNAL_LAYOUT_PRESETS).toHaveLength(15)

    const catalog = getFigurePlottingCatalog()
    expect(catalog.counts).toMatchObject({
      rhetoricalRoles: 8,
      palettes: 32,
      templates: 61,
      journalLayouts: 15,
    })
    expect(catalog.rhetoricalRoles.map(r => r.id)).toEqual([
      'pipeline',
      'prior-vs-ours',
      'before-after',
      'teaser-result',
      'problem-setup',
      'concept',
      'overview-framework',
      'analysis-finding',
    ])
    for (const role of catalog.rhetoricalRoles) {
      expect(role.nameZh.trim().length).toBeGreaterThan(0)
      expect(role.argues.trim().length).toBeGreaterThan(0)
      expect(role.pairedTemplates.length).toBeGreaterThan(0)
    }
    expect(catalog.templates.every(t => t.previewUrl.startsWith('/werden/api/figure-studio/preview/'))).toBe(true)

    const filtered = getFigurePlottingCatalog('prior-vs-ours')
    expect(filtered.rhetoricalRoles.map(r => r.id)).toEqual(['prior-vs-ours'])

    const h = await setupHarness()
    try {
      expect(h.studio.getFigurePlottingCatalog().counts).toEqual(catalog.counts)
      const catalogTool = h.byName.get('werden_plot_catalog')!
      const rolesRes = (await catalogTool.execute({ section: 'roles' }, h.exec)) as {
        rhetoricalRoleCount: number
        templateCount: number
        paletteCount: number
        journalLayoutCount: number
        repoCount: number
        rhetoricalRoles: string[]
        templates: string[]
        palettes: string[]
        journalLayouts: string[]
        repos: string[]
        degraded: boolean
      }
      expect(rolesRes.rhetoricalRoleCount).toBe(8)
      expect(rolesRes.rhetoricalRoles).toHaveLength(8)
      expect(rolesRes.rhetoricalRoles.some(line => line.startsWith('before-after:'))).toBe(true)
      expect(rolesRes.templateCount).toBe(0)
      expect(rolesRes.paletteCount).toBe(0)
      expect(rolesRes.journalLayoutCount).toBe(0)
      expect(rolesRes.repoCount).toBe(0)
      expect(rolesRes.templates).toEqual([])
      expect(rolesRes.palettes).toEqual([])
      expect(rolesRes.journalLayouts).toEqual([])
      expect(rolesRes.repos).toEqual([])
      expect(rolesRes.degraded).toBe(false)

      const limitedRole = (await catalogTool.execute({ section: 'roles', query: 'before-after', limit: 1 }, h.exec)) as {
        rhetoricalRoleCount: number
        rhetoricalRoles: string[]
      }
      expect(limitedRole.rhetoricalRoleCount).toBe(1)
      expect(limitedRole.rhetoricalRoles[0]).toContain('before-after')

      const meta = catalogTool.output?.presentationMeta?.({}, rolesRes as never) as Record<string, unknown>
      expect(meta.deliverable).toBe(false)
      const rendered = catalogTool.output?.render?.({}, rolesRes as never) as Array<{ type: string; text: string }>
      expect(rendered[0]?.text).toContain('修辞角色 8')
    } finally {
      await h.teardown()
    }
  })

  it('supports microscopy_panel plus all 4 v1 renderModes and enforces safe rawImagePath validation (rejecting path escape and symlinks)', async () => {
    expect(FIGURE_RENDER_MODES).toEqual([
      'quantitative_py',
      'schematic_svg',
      'hybrid_panels',
      'ai_raster_to_svg',
      'microscopy_panel',
    ])

    const h = await setupHarness()
    try {
      const setupTool = h.byName.get('werden_figure_setup_panels')!
      expect(setupTool).toBeDefined()

      // Reject empty panels and unsupported renderMode
      await expect(setupTool.execute({ panels: [] }, h.exec)).rejects.toThrow()
      await expect(
        h.studio.setupFigurePanels({
          topicId: 'topic-b2',
          renderMode: 'nonexistent_mode' as never,
          panels: [{ panelId: 'a', label: 'A' }],
        }),
      ).rejects.toMatchObject({ code: 'INVALID_RENDER_MODE' })

      // Reject duplicate panelId
      await expect(
        h.studio.setupFigurePanels({
          topicId: 'topic-b2',
          panels: [
            { panelId: 'a', label: 'Panel A' },
            { panelId: 'a', label: 'Panel A dup' },
          ],
        }),
      ).rejects.toMatchObject({ code: 'INVALID_PANELS' })

      // Reject path escape / absolute / backslash / URI scheme rawImagePath
      for (const unsafePath of [
        '../outside.png',
        'assets/../../secret.png',
        '/etc/passwd',
        'C:\\temp\\panel.png',
        'assets\\panel_a.png',
        'file:///tmp/panel.png',
        './panel_a.png',
      ]) {
        await expect(
          h.studio.setupFigurePanels({
            topicId: 'topic-b2',
            renderMode: 'microscopy_panel',
            panels: [{ panelId: 'p1', label: 'Unsafe', rawImagePath: unsafePath }],
          }),
        ).rejects.toMatchObject({ code: 'INVALID_RAW_IMAGE_PATH' })
      }

      // Verify all 4 v1 renderModes + microscopy_panel can be persisted via scaffold / setupFigurePanels
      for (const mode of ['quantitative_py', 'schematic_svg', 'hybrid_panels', 'ai_raster_to_svg'] as const) {
        const res = await h.studio.scaffoldTemplate({
          templateId: 'line.ci_band',
          filename: `mode_${mode}.py`,
          renderMode: mode,
          topicId: 'topic-b2',
        })
        expect(res.renderMode).toBe(mode)
        expect(res.figureDocumentWritten).toBe(true)
        const inspected = await h.studio.inspectFigureObject(res.objectId!)
        expect(inspected.renderMode).toBe(mode)
      }

      // Create a figure object and attach a real safe raw PNG in assets/
      const fig = await h.objects.create('figure', 'topic-b2', null, { title: 'Confocal Microscopy' })
      await h.objects.writeAsset(fig.id, 'raw_dapi_gfp.png', SAMPLE_PNG_BYTES, fig.draftRevision)

      // Symlink test inside assets/: symlinked raw image must NOT pass safe file validation
      const assetsDir = join(h.ws.pathFor('objectsRoot'), fig.id, 'assets')
      const outsideTarget = join(h.dataRoot, 'outside-raw.png')
      writeFileSync(outsideTarget, SAMPLE_PNG_BYTES)
      const symlinkPath = join(assetsDir, 'symlink_raw.png')
      let symlinkCreated = false
      try {
        symlinkSync(outsideTarget, symlinkPath)
        symlinkCreated = true
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
        if (code !== 'EPERM' && code !== 'EACCES') throw error
      }

      if (symlinkCreated) {
        const symRes = await h.studio.setupFigurePanels({
          objectId: fig.id,
          renderMode: 'microscopy_panel',
          panels: [
            {
              panelId: 'sym',
              label: 'Symlink Attempt',
              scaleBarMicrons: 10,
              rawImagePath: 'assets/symlink_raw.png',
            },
          ],
        })
        expect(symRes.dataBindingMode).toBe('placeholder_skeleton')
        expect(symRes.degraded).toBe(true)
        expect(symRes.reason).toContain('原图文件不存在或不在安全路径内')
        rmSync(symlinkPath, { force: true })
      }

      // Configure valid microscopy_panel with safe relative rawImagePath + linked table panel
      const tbl = await h.objects.create('table', 'topic-b2', null, { title: 'Cell Area Stats' })
      const setupRes = (await setupTool.execute(
        {
          objectId: fig.id,
          renderMode: 'microscopy_panel',
          singleClaim: 'Treatment reduces nuclear fragmentation by 38%',
          previewAssetPath: 'assets/raw_dapi_gfp.png',
          panels: [
            {
              panelId: 'a',
              label: 'Control vs Treated Confocal',
              sourceKind: 'material_image',
              scaleBarMicrons: 20,
              channelLabels: ['DAPI', 'GFP'],
              rawImagePath: 'assets/raw_dapi_gfp.png',
            },
            {
              panelId: 'b',
              label: 'Quantification Summary',
              sourceKind: 'table',
              sourceObjectId: tbl.id,
              templateId: 'bar.grouped_sig',
            },
          ],
        },
        h.exec,
      )) as {
        objectId: string
        renderMode: string
        dataBindingMode: string
        panelCount: number
        figureDocumentWritten: boolean
        degraded: boolean
        reason: string
      }

      expect(setupRes).toMatchObject({
        objectId: fig.id,
        renderMode: 'microscopy_panel',
        dataBindingMode: 'live_bound',
        panelCount: 2,
        figureDocumentWritten: true,
        degraded: false,
        reason: '',
      })

      const figDoc = JSON.parse(await h.objects.read(fig.id, 'figure.json')) as {
        renderMode: string
        dataBindingMode: string
        panels: Array<{ panelId: string; scaleBarMicrons?: number; channelLabels?: string[]; rawImagePath?: string }>
        dataBindings: Array<{ sourceKind: string; boundInputHash: string }>
      }
      expect(figDoc.renderMode).toBe('microscopy_panel')
      expect(figDoc.dataBindingMode).toBe('live_bound')
      expect(figDoc.panels).toHaveLength(2)
      expect(figDoc.panels[0]).toMatchObject({
        panelId: 'a',
        scaleBarMicrons: 20,
        channelLabels: ['DAPI', 'GFP'],
        rawImagePath: 'assets/raw_dapi_gfp.png',
      })
      const expectedPngHash = createHash('sha256').update(SAMPLE_PNG_BYTES).digest('hex')
      expect(figDoc.dataBindings[0]?.boundInputHash).toBe(expectedPngHash)

      // Derives edge created for upstream table panel
      expect(h.ws.topicObjectSnapshot('topic-b2').objectEdges).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ fromObjectId: tbl.id, toObjectId: fig.id, relation: 'derives' }),
        ]),
      )
    } finally {
      await h.teardown()
    }
  })

  it('verifies on-disk raw attachments in recordFigureAudit imagingComplianceAudit before allowing rawUneditedAttached=true or status=pass', async () => {
    const h = await setupHarness()
    try {
      const auditTool = h.byName.get('werden_figure_record_audit')!

      // 1. Microscopy figure WITHOUT any raw image on disk -> must reject rawUneditedAttached=true & status='pass'
      const unbacked = await h.studio.setupFigurePanels({
        topicId: 'topic-b2',
        renderMode: 'microscopy_panel',
        panels: [{ panelId: 'a', label: 'Missing Raw', scaleBarMicrons: 25 }],
      })
      const unbackedRes = (await auditTool.execute(
        {
          objectId: unbacked.objectId!,
          imagingStatus: 'pass',
          minDpiOk: true,
          scaleBarPresent: true,
          noNonlinearContrast: true,
          rawUneditedAttached: true,
        },
        h.exec,
      )) as { imagingComplianceRecorded: boolean; degraded: boolean; reason: string }

      expect(unbackedRes.imagingComplianceRecorded).toBe(true)
      expect(unbackedRes.degraded).toBe(true)
      expect(unbackedRes.reason).toContain('原始未编辑图像附件')

      const unbackedDoc = JSON.parse(await h.objects.read(unbacked.objectId!, 'figure.json')) as {
        qualityAudit: { imagingComplianceAudit?: { status: string; rawUneditedAttached?: boolean; notes?: string } }
      }
      expect(unbackedDoc.qualityAudit.imagingComplianceAudit?.status).toBe('fail')
      expect(unbackedDoc.qualityAudit.imagingComplianceAudit?.rawUneditedAttached).toBe(false)

      // 2. Microscopy figure WITH raw image on disk, but missing scaleBarMicrons -> must fail scaleBarPresent=true
      const noScaleFig = await h.objects.create('figure', 'topic-b2', null)
      await h.objects.writeAsset(noScaleFig.id, 'em_raw.png', SAMPLE_PNG_BYTES, noScaleFig.draftRevision)
      await h.studio.setupFigurePanels({
        objectId: noScaleFig.id,
        renderMode: 'microscopy_panel',
        panels: [{ panelId: 'a', label: 'No Scale Bar', rawImagePath: 'assets/em_raw.png' }],
      })
      const noScaleAudit = await h.studio.recordFigureAudit(noScaleFig.id, {
        imagingCompliance: {
          status: 'pass',
          minDpiOk: true,
          scaleBarPresent: true,
          noNonlinearContrast: true,
          rawUneditedAttached: true,
        },
      })
      expect(noScaleAudit.imagingComplianceStatus).toBe('fail')
      expect(noScaleAudit.degraded).toBe(true)
      expect(noScaleAudit.reason).toContain('scaleBarMicrons')

      // 3. Tampered / mismatched raw attachment hash -> fails verification
      const tamperedFig = await h.objects.create('figure', 'topic-b2', null)
      await h.objects.writeAsset(tamperedFig.id, 'raw_check.png', SAMPLE_PNG_BYTES, tamperedFig.draftRevision)
      await h.studio.setupFigurePanels({
        objectId: tamperedFig.id,
        renderMode: 'microscopy_panel',
        panels: [
          {
            panelId: 'a',
            label: 'Tempered Raw',
            scaleBarMicrons: 50,
            rawImagePath: 'assets/raw_check.png',
          },
        ],
      })
      // Overwrite on-disk raw file so boundInputHash mismatches actual bytes
      const tamperedShell = await h.objects.inspect(tamperedFig.id)
      await h.objects.writeAsset(
        tamperedFig.id,
        'raw_check.png',
        Buffer.concat([SAMPLE_PNG_BYTES, Buffer.from('tampered')]),
        tamperedShell.draftRevision,
      )
      const tamperedAudit = await h.studio.recordFigureAudit(tamperedFig.id, {
        imagingCompliance: {
          status: 'pass',
          minDpiOk: true,
          scaleBarPresent: true,
          noNonlinearContrast: true,
          rawUneditedAttached: true,
        },
      })
      expect(tamperedAudit.imagingComplianceStatus).toBe('fail')
      expect(tamperedAudit.degraded).toBe(true)
      expect(tamperedAudit.reason).toContain('SHA-256')

      // 4. Symlink rawImagePath on disk -> rejected during audit
      const symFig = await h.objects.create('figure', 'topic-b2', null)
      await h.objects.writeAsset(symFig.id, 'placeholder.png', SAMPLE_PNG_BYTES, symFig.draftRevision)
      await h.studio.setupFigurePanels({
        objectId: symFig.id,
        renderMode: 'microscopy_panel',
        panels: [
          {
            panelId: 'a',
            label: 'To be symlinked',
            scaleBarMicrons: 10,
            rawImagePath: 'assets/placeholder.png',
          },
        ],
      })
      const symAssetPath = join(h.ws.pathFor('objectsRoot'), symFig.id, 'assets', 'placeholder.png')
      const outside = join(h.dataRoot, 'audit-outside.png')
      writeFileSync(outside, SAMPLE_PNG_BYTES)
      rmSync(symAssetPath, { force: true })
      let replacedWithSymlink = false
      try {
        symlinkSync(outside, symAssetPath)
        replacedWithSymlink = true
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
        if (code !== 'EPERM' && code !== 'EACCES') throw error
      }
      if (replacedWithSymlink) {
        const symAudit = await h.studio.recordFigureAudit(symFig.id, {
          imagingCompliance: {
            status: 'pass',
            minDpiOk: true,
            scaleBarPresent: true,
            noNonlinearContrast: true,
            rawUneditedAttached: true,
          },
        })
        expect(symAudit.imagingComplianceStatus).toBe('fail')
        expect(symAudit.degraded).toBe(true)
        rmSync(symAssetPath, { force: true })
      }

      // 5. Valid on-disk raw attachment + valid scaleBarMicrons -> passes honestly!
      const validFig = await h.objects.create('figure', 'topic-b2', null)
      await h.objects.writeAsset(validFig.id, 'valid_raw.png', SAMPLE_PNG_BYTES, validFig.draftRevision)
      await h.studio.setupFigurePanels({
        objectId: validFig.id,
        renderMode: 'microscopy_panel',
        previewAssetPath: 'assets/valid_raw.png',
        panels: [
          {
            panelId: 'a',
            label: 'Valid Microscopy',
            scaleBarMicrons: 15,
            channelLabels: ['Brightfield'],
            rawImagePath: 'assets/valid_raw.png',
          },
        ],
      })
      const validAudit = await h.studio.recordFigureAudit(validFig.id, {
        imagingCompliance: {
          status: 'pass',
          minDpiOk: true,
          scaleBarPresent: true,
          noNonlinearContrast: true,
          rawUneditedAttached: true,
          notes: 'Verified raw image and 15um scale bar',
        },
      })
      expect(validAudit.imagingComplianceRecorded).toBe(true)
      expect(validAudit.imagingComplianceStatus).toBe('pass')
      expect(validAudit.degraded).toBe(false)

      const inspectedValid = await h.studio.inspectFigureObject(validFig.id)
      expect(inspectedValid.readyForPublication).toBe(true)
      expect(inspectedValid.degraded).toBe(false)
      expect(inspectedValid.imagingComplianceAudit).toMatchObject({
        status: 'pass',
        rawUneditedAttached: true,
        scaleBarPresent: true,
      })
    } finally {
      await h.teardown()
    }
  })

  it('keeps placeholder_skeleton dual-lane empty state truthful, blocks fake preflight pass, and keeps freezeFigureObject honest', async () => {
    // Pure assessment unit assertions
    const noDoc = assessFigureDocumentReadiness({
      hasFigureDocument: false,
      renderMode: null,
      dataBindingMode: null,
      dataBindingCount: 0,
      panels: [],
      previewCount: 0,
      preflight: null,
      preflightError: null,
      imagingComplianceAudit: null,
    })
    expect(noDoc.isPlaceholderSkeleton).toBe(true)
    expect(noDoc.readyForPublication).toBe(false)
    expect(noDoc.degraded).toBe(true)
    expect(noDoc.lanes.bindDataSource.sourceKinds).toEqual(FIGURE_SOURCE_KINDS)
    expect(noDoc.lanes.conceptOrPanelStart.renderModes).toEqual(FIGURE_RENDER_MODES)

    const fakeQuantPass = assessFigureDocumentReadiness({
      hasFigureDocument: true,
      renderMode: 'quantitative_py',
      dataBindingMode: 'placeholder_skeleton',
      dataBindingCount: 0,
      panels: [],
      previewCount: 1,
      preflight: { journal: 'nature', pass: true },
      preflightError: null,
      imagingComplianceAudit: null,
    })
    expect(fakeQuantPass.isPlaceholderSkeleton).toBe(true)
    expect(fakeQuantPass.readyForPublication).toBe(false)
    expect(fakeQuantPass.degraded).toBe(true)
    expect(fakeQuantPass.reason).toContain('placeholder_skeleton')

    const missingBindingLive = assessFigureDocumentReadiness({
      hasFigureDocument: true,
      renderMode: 'quantitative_py',
      dataBindingMode: 'live_bound',
      dataBindingCount: 0,
      panels: [],
      previewCount: 1,
      preflight: { journal: 'nature', pass: true },
      preflightError: null,
      imagingComplianceAudit: null,
    })
    expect(missingBindingLive.isPlaceholderSkeleton).toBe(true)
    expect(missingBindingLive.readyForPublication).toBe(false)
    expect(missingBindingLive.degraded).toBe(true)

    const h = await setupHarness()
    try {
      // Empty figure object -> dual-lane empty state & freeze refusal
      const emptyFig = await h.objects.create('figure', 'topic-b2', null, { title: 'Empty Dual Lane' })
      const emptyLane = await h.studio.assessFigureDualLaneState(emptyFig.id)
      expect(emptyLane.isPlaceholderSkeleton).toBe(true)
      expect(emptyLane.readyForPublication).toBe(false)
      expect(emptyLane.degraded).toBe(true)
      expect(emptyLane.lanes.bindDataSource.available).toBe(true)
      expect(emptyLane.lanes.conceptOrPanelStart.available).toBe(true)
      await expect(
        h.studio.freezeFigureObject(emptyFig.id, { expectedDraftRevision: 0 }),
      ).rejects.toMatchObject({ code: 'EMPTY_FIGURE_DRAFT' })

      // Placeholder skeleton quantitative figure + fake preflight.json(pass:true)
      const skel = await h.studio.scaffoldTemplate({
        templateId: 'line.ci_band',
        filename: 'skeleton_plot.py',
        renderMode: 'quantitative_py',
        topicId: 'topic-b2',
      })
      expect(skel.dataBindingMode).toBe('placeholder_skeleton')

      const skelShell = await h.objects.inspect(skel.objectId!)
      await h.objects.writeDraft(skel.objectId!, 'preflight.json', VALID_PREFLIGHT_JSON, skelShell.draftRevision)

      // Dual-lane assessment and inspection MUST NOT report readyForPublication=true
      const laneAfterFakePreflight = await h.studio.assessFigureDualLaneState(skel.objectId!)
      expect(laneAfterFakePreflight.isPlaceholderSkeleton).toBe(true)
      expect(laneAfterFakePreflight.readyForPublication).toBe(false)
      expect(laneAfterFakePreflight.degraded).toBe(true)

      // recordFigureAudit MUST block preflight.status = 'pass' on placeholder_skeleton quantitative figure
      const auditRes = await h.studio.recordFigureAudit(skel.objectId!, {
        visualSelfCheck: { noTextOverlap: true, honestAxisRange: true, noChartjunk: true, notes: 'check' },
      })
      expect(auditRes.preflightStatus).toBe('warning')
      expect(auditRes.degraded).toBe(true)
      expect(auditRes.reason).toContain('placeholder_skeleton')

      const storedDoc = JSON.parse(await h.objects.read(skel.objectId!, 'figure.json')) as {
        qualityAudit: { preflight?: { status: string } }
      }
      expect(storedDoc.qualityAudit.preflight?.status).toBe('warning')

      // freezeFigureObject must NOT return preflightPass: true for placeholder_skeleton quantitative figures
      const freezeTool = h.byName.get('werden_figure_freeze')!
      const preFreezeShell = await h.objects.inspect(skel.objectId!)
      const frozenService = await h.studio.freezeFigureObject(skel.objectId!, {
        expectedDraftRevision: preFreezeShell.draftRevision,
        note: 'skeleton snapshot',
      })
      expect(frozenService.preflightPass).toBeNull()

      const frozenToolRes = (await freezeTool.execute(
        { objectId: skel.objectId!, expectedDraftRevision: frozenService.draftRevision, note: 'skeleton v2' },
        h.exec,
      )) as { preflightPass: string }
      expect(frozenToolRes.preflightPass).toBe('missing')
    } finally {
      await h.teardown()
    }
  })

  it('cleans up WerdenFigureStudioService domains, tools, and sidecar cleanly on fiber.dispose()', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'werden-figstudio-dispose-'))
    tempDirs.push(dataRoot)

    const ctx = new Context()
    const wsFiber = ctx.plugin(workspacePlugin, { dataRoot })
    await wsFiber.await()
    const ws = ctx.werdenWorkspace
    const engine = new Orchestrator(ws, {
      async create(req) {
        return req
      },
      async admit() {
        return 'absent'
      },
      async prompt() {},
      cancel() {},
    })
    ctx.provide('werdenAgents' as never, engine as never)

    const fiber = ctx.plugin(figureStudioPlugin, {
      tavottoCommand: 'nonexistent-tavotto-binary',
      preferredPort: 0,
      startupTimeoutMs: 2_000,
      autoProvision: false,
      tavottoSpec: PINNED_TAVOTTO_SPEC,
    })
    await fiber.await()

    const studio = ctx.werdenFigureStudio
    expect(studio).toBeDefined()
    const figuresSpec = ws.agents.get('werden-figures')!
    const experimentSpec = ws.agents.get('werden-experiment')!
    expect(engine.domainFor(figuresSpec).tools).toHaveLength(10)
    expect(engine.domainFor(experimentSpec).tools).toHaveLength(6)

    // Disposing the service fiber must clean up specialist domains, sidecar, and context property
    await fiber.dispose()
    expect(engine.domainFor(figuresSpec).tools).toEqual([])
    expect(engine.domainFor(experimentSpec).tools).toEqual([])
    expect(studio.sidecar.snapshot().state).not.toBe('running')
    expect((ctx as { werdenFigureStudio?: unknown }).werdenFigureStudio).toBeUndefined()

    // Ensure createFigureStudioTools still works without throwing on catalog lookup
    const tools = createFigureStudioTools(studio)
    expect(tools).toHaveLength(10)

    await engine.dispose()
    await wsFiber.dispose()
  })
})
