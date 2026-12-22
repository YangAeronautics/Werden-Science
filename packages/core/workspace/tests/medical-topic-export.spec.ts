import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import * as workspace from '../src/index.ts'

describe('medical 01-08 submission pack topic export', () => {
  it('routes objects into 01-08 medical folders while stripping restricted .dta/.sav microdata and disposing cleanly', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'werden-med-export-'))
    const ctx = new Context()
    const wsFiber = ctx.plugin(workspace, { dataRoot })
    await wsFiber.await()

    try {
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({
        id: 't-med-pack',
        title: '童年逆境与失能回测课题',
        slug: 'elsa-share-study',
        phase: 'writing',
        updatedAt: 1,
      })

      const ds = await ws.createObject('dataset', 't-med-pack', { title: 'ELSA队列变量字典', position: { x: 0, y: 0 } })
      await ws.objects.writeGeneric(ds.id, 't-med-pack', 'draft', 'codebook_summary.md', '# Codebook Summary\n', 0, undefined, () => {})
      // Simulate both an accidental .dta file and an internal working/ log inside draft to verify hard stripping
      await ws.objects.writeGeneric(ds.id, 't-med-pack', 'draft', 'restricted_patient.dta', 'RAW_STATA', 1, undefined, () => {})
      await ws.objects.writeGeneric(ds.id, 't-med-pack', 'draft', 'working/internal_trial.md', 'scratch notes', 2, undefined, () => {})

      const exp = await ws.createObject('experiment', 't-med-pack', { title: '离散时间风险模型', position: { x: 80, y: 0 } })
      await ws.objects.writeGeneric(exp.id, 't-med-pack', 'draft', 'discrete_hazard_model.py', 'print("HR=1.42")\n', 0, undefined, () => {})
      await ws.objects.writeGeneric(exp.id, 't-med-pack', 'draft', 'independent_audit_report.md', '# 审计通过\n', 1, undefined, () => {})

      const exported = await ws.exportTopicDeliverables('t-med-pack', { layout: 'medical-01-08' })
      expect(exported.layout).toBe('medical-01-08')
      expect(exported.files.some(f => f.startsWith('01-研究方案/'))).toBe(true)
      expect(exported.files.some(f => f.startsWith('02-变量字典与纳排记录/') && f.includes('codebook_summary.md'))).toBe(true)
      expect(exported.files.some(f => f.startsWith('03-统计分析代码/') && f.includes('discrete_hazard_model.py'))).toBe(true)
      expect(exported.files.some(f => f.startsWith('04-审计与质量核查报告/') && f.includes('independent_audit_report.md'))).toBe(true)
      expect(exported.files.some(f => f.startsWith('08-投稿材料/00-交付物合规与脱敏清单.md'))).toBe(true)

      // Zero .dta raw microdata files or internal working/ logs allowed in exported pack!
      expect(exported.files.some(f => f.endsWith('.dta'))).toBe(false)
      expect(exported.files.some(f => f.includes('internal_trial.md'))).toBe(false)
      expect(exported.filteredOut ?? []).toContain('working/internal_trial.md')
      expect(existsSync(join(exported.directory, '08-投稿材料', '00-交付物合规与脱敏清单.md'))).toBe(true)
    } finally {
      await wsFiber.dispose()
      await ctx.fiber.dispose()
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })
})
