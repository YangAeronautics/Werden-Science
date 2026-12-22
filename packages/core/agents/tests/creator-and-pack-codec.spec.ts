import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import * as workspace from '@werden-science/dsh-workspace'
import * as agentsPlugin from '../src/index.ts'
import {
  CREATOR_GUIDE_SKILL_NAME,
  attachLibraryDatasetToTopic,
  buildSanitizedPackZip,
  extractPackZipToDir,
  installValidatedPack,
  listWorkshopPacks,
  managedGuard,
  previewPackInstall,
  validateWorkshopPack,
} from '../src/index.ts'
import { rolePermitsTool } from '../src/role-tools.ts'
import { isSafeReviewerVerificationShell, revisionPolicy } from '../src/decorate.ts'

function writeSampleMedicalWorkshopPack(packDir: string) {
  mkdirSync(join(packDir, 'datasets', 'medical-aging-sample', 'files'), { recursive: true })
  mkdirSync(join(packDir, 'datasets', 'medical-aging-sample', 'cli'), { recursive: true })
  mkdirSync(join(packDir, 'skills', 'medical-sample-skill', 'scripts'), { recursive: true })
  mkdirSync(join(packDir, 'agents'), { recursive: true })

  writeFileSync(
    join(packDir, 'pack.json'),
    JSON.stringify({
      schemaVersion: 1,
      id: 'medical-aging-sample-pack',
      name: '医学队列测试包',
      version: '1.0.0',
      author: 'Test Lab',
      license: 'MIT',
      category: '医学·公共卫生',
      summary: '用于验证多层级团队、只读审计官与数据库项目收编的标准工坊包。',
      tags: ['medical', 'cohort'],
    }, null, 2),
  )

  writeFileSync(
    join(packDir, 'datasets', 'medical-aging-sample', 'dataset.json'),
    JSON.stringify({
      id: 'medical-aging-sample',
      name: '老年队列示例字典库',
      category: '医学·公共卫生',
      sizeLabel: '2 个字典文件',
      license: 'MIT',
      containsHumanOrPrivateData: true,
      summary: '含变量字典与脱敏控制 CLI。',
    }, null, 2),
  )
  writeFileSync(
    join(packDir, 'datasets', 'medical-aging-sample', 'README.md'),
    '# 老年队列示例字典库\n\n## 概述\n包含波次字典。\n\n## CLI 安装与使用\n```bash\npython cli/query.py --help\n```\n',
  )
  writeFileSync(join(packDir, 'datasets', 'medical-aging-sample', 'files', 'codebook.csv'), 'var,label\ndb010,穿衣困难\n')
  writeFileSync(join(packDir, 'datasets', 'medical-aging-sample', 'cli', 'query.py'), 'print("ok")\n')

  writeFileSync(
    join(packDir, 'skills', 'medical-sample-skill', 'SKILL.md'),
    [
      '---',
      'name: medical-sample-skill',
      'description: 医学队列分层试跑与核验技能示例。',
      'license: MIT',
      'version: 1.0.0',
      '---',
      '',
      '# 医学队列分层试跑',
      '先锁死保留验证集，再跑 T0-T3。',
      '',
    ].join('\n'),
  )
  writeFileSync(join(packDir, 'skills', 'medical-sample-skill', 'scripts', 'pilot.py'), 'print("pilot")\n')

  writeFileSync(
    join(packDir, 'agents', 'med-sample-lead.md'),
    [
      '---',
      'id: "med-sample-lead"',
      'name: "医学示例总控"',
      'role: "统筹医学探索与独立审计"',
      'kind: "custom"',
      'baseBuiltinId: "werden-experiment"',
      'runtime: "dsh-native"',
      'mode: "all"',
      'visibility: "topbar"',
      'model: "auto"',
      'tone: 2',
      'skills: ["medical-sample-skill"]',
      'plugins: []',
      'mcpServers: []',
      'permissions: {"default":"allow","write_werden_dir":"deny","mcp":"ask","overrides":{}}',
      'hierarchy: {"parentAgentId":"werden-supervisor","delegatableAgentIds":["med-sample-explorer","med-sample-auditor"]}',
      '---',
      '',
      '你是医学示例总控。',
    ].join('\n'),
  )

  writeFileSync(
    join(packDir, 'agents', 'med-sample-explorer.md'),
    [
      '---',
      'id: "med-sample-explorer"',
      'name: "医学试跑员"',
      'role: "执行 T0-T3 试跑与模型分析"',
      'kind: "custom"',
      'baseBuiltinId: "werden-ideation"',
      'runtime: "dsh-native"',
      'mode: "subagent"',
      'visibility: "roster-only"',
      'model: "auto"',
      'tone: 2',
      'skills: ["medical-sample-skill"]',
      'plugins: []',
      'mcpServers: []',
      'permissions: {"default":"allow","write_werden_dir":"deny","mcp":"ask","overrides":{}}',
      'hierarchy: {"parentAgentId":"med-sample-lead"}',
      '---',
      '',
      '你是医学试跑探索员。',
    ].join('\n'),
  )

  writeFileSync(
    join(packDir, 'agents', 'med-sample-auditor.md'),
    [
      '---',
      'id: "med-sample-auditor"',
      'name: "医学独立审计官"',
      'role: "只读复算核查关键统计量"',
      'kind: "custom"',
      'baseBuiltinId: "werden-audit-referee"',
      'runtime: "dsh-native"',
      'mode: "subagent"',
      'visibility: "roster-only"',
      'model: "auto"',
      'tone: 1',
      'skills: ["medical-sample-skill"]',
      'plugins: []',
      'mcpServers: []',
      'permissions: {"default":"restrict","write_werden_dir":"deny","mcp":"restrict","overrides":{}}',
      'hierarchy: {"parentAgentId":"med-sample-lead"}',
      '---',
      '',
      '你是独立只读质量审计官。',
    ].join('\n'),
  )
}

describe('DSH cordis creator guide, microdata privacy guard, and workshop pack codec', () => {
  it('blocks direct raw .dta/.sav reads via managedGuard while allowing ordinary files', () => {
    expect(managedGuard(false, 'read_file', { path: 'data/charls_2015.dta' })).toMatch(/PRIVACY_MICRODATA_GUARD/)
    expect(managedGuard(false, 'grep', { path: 'cohort/elsa_wave3.sav' })).toMatch(/PRIVACY_MICRODATA_GUARD/)
    expect(managedGuard(false, 'read', { file_path: 'library/datasets/medical-aging-sample/README.md' })).toBeUndefined()
  })

  it('injects werden-creator-guide exclusively into cordis sessions and cleans up on preset switch and disposal', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'werden-creator-'))
    const ctx = new Context()
    const registeredSkills = new Map<string, unknown>()
    const mockAgent = {
      id: 'creator-sess-1',
      session: { header: { agentPreset: 'standard' } },
      ctx: {
        skills: {
          register(skill: { name: string }) {
            registeredSkills.set(skill.name, skill)
            return () => { registeredSkills.delete(skill.name) }
          },
        },
        tools: { register: () => () => {}, guard: () => () => {} },
        systemPrompt: { section: () => () => {}, context: () => () => {} },
        on: () => () => {},
      },
    }
    let currentPreset = 'standard'
    ctx.provide('sessionController', { create: async () => ({ sessionId: 's' }), prompt: async () => ({}), events: async () => ({ records: [] }), cancel: () => {} } as never)
    ctx.provide('workspaceRegistry', { resolveByPath: () => undefined } as never)
    ctx.provide('agents', { list: () => [mockAgent], get: (id: string) => (id === mockAgent.id ? mockAgent : undefined) } as never)
    ctx.provide('agentPresets', {
      register: vi.fn(async () => async () => {}),
      resolve: async () => ({}),
      select: async () => '',
      presetForSession: () => currentPreset,
    } as never)

    const wsFiber = ctx.plugin(workspace, { dataRoot })
    await wsFiber.await()
    const agentsFiber = ctx.plugin(agentsPlugin)
    await agentsFiber.await()

    try {
      // Standard mode session must NOT receive werden-creator-guide.
      expect(registeredSkills.has(CREATOR_GUIDE_SKILL_NAME)).toBe(false)

      // Switching the empty session to `cordis` ("创造模式") injects werden-creator-guide.
      currentPreset = 'cordis'
      ;(ctx as unknown as { emit(name: string, id: string, preset: string): void }).emit('agent-preset/selected', mockAgent.id, 'cordis')
      expect(registeredSkills.has(CREATOR_GUIDE_SKILL_NAME)).toBe(true)
      const guideContent = String((registeredSkills.get(CREATOR_GUIDE_SKILL_NAME) as { content?: string })?.content ?? '')
      expect(guideContent).toContain('skills: []')
      expect(guideContent).toContain('OBJECT_DOMAIN_TOOL_REQUIRED')
      expect(guideContent).toContain('CLI 子命令与参数速查表')
      expect(guideContent).toContain('能力市场')
      expect(guideContent).not.toContain('外部收编')

      // Switching back to `standard` removes werden-creator-guide with zero residue.
      currentPreset = 'standard'
      ;(ctx as unknown as { emit(name: string, id: string, preset: string): void }).emit('agent-preset/selected', mockAgent.id, 'standard')
      expect(registeredSkills.has(CREATOR_GUIDE_SKILL_NAME)).toBe(false)

      // Re-selecting `cordis` and disposing the plugin cleans up all registrations.
      currentPreset = 'cordis'
      ;(ctx as unknown as { emit(name: string, id: string, preset: string): void }).emit('agent-preset/selected', mockAgent.id, 'cordis')
      expect(registeredSkills.has(CREATOR_GUIDE_SKILL_NAME)).toBe(true)
    } finally {
      await agentsFiber.dispose()
      expect(registeredSkills.size).toBe(0)
      await wsFiber.dispose()
      await ctx.fiber.dispose()
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })

  it('validates, ZIPs, extracts, installs workshop packs, enforces paired auditor & raw microdata blocks, and attaches dataset Objects', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'werden-pack-'))
    const zipTmp = mkdtempSync(join(tmpdir(), 'werden-pack-zip-'))
    const ctx = new Context()
    ctx.provide('sessionController', { create: async () => ({ sessionId: 's' }), prompt: async () => ({}), events: async () => ({ records: [] }), cancel: () => {} } as never)
    ctx.provide('workspaceRegistry', { resolveByPath: () => undefined } as never)
    ctx.provide('agents', { list: () => [], get: () => undefined } as never)
    const presetRegistrations: Array<{ id: string; plugins: Array<{ id: string; config?: Record<string, unknown> }> }> = []
    ctx.provide('agentPresets', {
      register: vi.fn(async (def: { id: string; plugins: Array<{ id: string; config?: Record<string, unknown> }> }) => {
        presetRegistrations.push(def)
        return async () => {}
      }),
      resolve: async () => ({}),
      select: async () => '',
    } as never)

    const wsFiber = ctx.plugin(workspace, { dataRoot })
    await wsFiber.await()
    const agentsFiber = ctx.plugin(agentsPlugin)
    await agentsFiber.await()

    try {
      const ws = ctx.werdenWorkspace
      const packDir = join(ws.pathFor('workshopRoot'), 'medical-aging-sample-pack')
      writeSampleMedicalWorkshopPack(packDir)

      const discovered = listWorkshopPacks(ws)
      expect(discovered).toHaveLength(1)
      expect(discovered[0]?.valid).toBe(true)

      // Round-trip deterministic ZIP build & extraction
      const { zipBytes, sha256 } = buildSanitizedPackZip(packDir)
      expect(zipBytes.byteLength).toBeGreaterThan(100)
      expect(sha256).toMatch(/^[a-f0-9]{64}$/)
      const extracted = extractPackZipToDir(zipBytes, join(zipTmp, 'unpacked'))
      expect(extracted.meta.id).toBe('medical-aging-sample-pack')

      // External preview downgrades explorer 'allow' -> 'ask', while keeping auditor locked to 'restrict'
      const preview = previewPackInstall(extracted, true)
      expect(preview.agents.find(a => a.id === 'med-sample-explorer')?.effectiveDefaultPermission).toBe('ask')
      expect(preview.agents.find(a => a.id === 'med-sample-auditor')?.effectiveDefaultPermission).toBe('restrict')

      // Unreviewed install must be rejected
      await expect(
        installValidatedPack(ws, ctx.werdenAgents, extracted, { reviewedPermissions: false }),
      ).rejects.toMatchObject({ code: 'REVIEW_REQUIRED' })

      // Confirmed install registers skills, datasets, L1+L2 agents, and native custom presets
      const installed = await installValidatedPack(ws, ctx.werdenAgents, extracted, {
        reviewedPermissions: true,
        externalSource: true,
        sourceRepo: 'YangAeronautics/werden-science-agents',
      })
      expect(installed.installedDatasets).toEqual(['medical-aging-sample'])
      expect(installed.installedSkills).toEqual(['medical-sample-skill'])
      expect(installed.installedAgents).toEqual(['med-sample-lead', 'med-sample-auditor', 'med-sample-explorer'])

      // Verify custom auditor preset mounted read-only tool-fs (`write: false, edit: false`) and exclusive team audit permission
      const auditorPreset = presetRegistrations.find(p => p.id.includes('med-sample-auditor') || p.id.startsWith('werden-hub-id-'))
      expect(auditorPreset).toBeDefined()
      const savedAuditor = ws.agents.get('med-sample-auditor')!
      expect(savedAuditor.permissions.default).toBe('restrict')
      expect(rolePermitsTool(savedAuditor, 'werden_team_audit_submit')).toBe(true)
      expect(rolePermitsTool(savedAuditor, 'werden_audit_submit_report')).toBe(false)
      expect(rolePermitsTool(savedAuditor, 'werden_object_write_file')).toBe(false)

      // Attach dataset into a topic as a real `dataset` Object and auto-mount onto Q0
      ws.upsertTopic({ id: 'topic-med', title: '老年队列课题', slug: 'aging-study', phase: 'ideating', updatedAt: Date.now() })
      const q0 = ws.questionCanvas.upsertQuestion({ topicId: 'topic-med', code: 'Q0', title: '北极星问题', focusTier: 'horizon', what: 'goal', why: '', how: '', progress: '' })
      const attached = await attachLibraryDatasetToTopic(ws, 'medical-aging-sample', 'topic-med')
      expect(attached.datasetPath).toBe('library/datasets/medical-aging-sample')
      const snapshot = ws.topicObjectSnapshot('topic-med')
      expect(snapshot.objects.some(o => o.objectId === attached.objectId && o.kind === 'dataset')).toBe(true)
      const qSnap = ws.questionCanvas.snapshot('topic-med')
      expect(qSnap.objectLinks.some(l => l.objectId === attached.objectId && l.questionId === q0.id)).toBe(true)

      // Auditor read-only verification shell & blocking approval policies
      expect(isSafeReviewerVerificationShell('pwsh', { command: 'python skills/medical-independent-audit/scripts/medical_audit_cli.py --raw-csv a.csv' }, dataRoot)).toBe(true)
      expect(isSafeReviewerVerificationShell('pwsh', { command: 'rm -rf topics/aging-study' }, dataRoot)).toBe(false)
      expect(isSafeReviewerVerificationShell('pwsh', { command: 'python skills/medical-independent-audit/scripts/medical_audit_cli.py --out .werden/hack.json' }, dataRoot)).toBe(false)
      const leadRev = ws.agents.get('med-sample-lead')!
      expect(revisionPolicy({ ...leadRev, permissions: { ...leadRev.permissions, default: 'allow' } }, 'werden_object_create', { kind: 'idea', title: 'x' })).toBe('allow')
      expect(revisionPolicy({ ...leadRev, permissions: { ...leadRev.permissions, default: 'allow' } }, 'werden_object_link', { action: 'unlink' })).toBe('ask')
      expect(revisionPolicy({ ...leadRev, permissions: { ...leadRev.permissions, default: 'allow' } }, 'werden_question_propose', { kind: 'revise_question' })).toBe('ask')
      expect(revisionPolicy({ ...leadRev, permissions: { ...leadRev.permissions, default: 'allow' } }, 'werden_question_propose', { kind: 'shelve_question' })).toBe('ask')

      // Negative Gate 1: Raw .dta microdata inside dataset folder must be blocked
      writeFileSync(join(packDir, 'datasets', 'medical-aging-sample', 'files', 'patient_raw.dta'), 'raw')
      let rawErr: unknown
      try {
        validateWorkshopPack(packDir)
      } catch (err) {
        rawErr = err
      }
      expect(rawErr).toMatchObject({ code: 'PACK_RAW_MICRODATA_FORBIDDEN' })
      rmSync(join(packDir, 'datasets', 'medical-aging-sample', 'files', 'patient_raw.dta'))

      // Negative Gate 2: Team with explorer but NO paired read-only auditor must be blocked
      rmSync(join(packDir, 'agents', 'med-sample-auditor.md'))
      let audErr: unknown
      try {
        validateWorkshopPack(packDir)
      } catch (err) {
        audErr = err
      }
      expect(audErr).toMatchObject({ code: 'AUDITOR_REQUIRED' })
    } finally {
      await agentsFiber.dispose()
      await wsFiber.dispose()
      await ctx.fiber.dispose()
      rmSync(dataRoot, { recursive: true, force: true })
      rmSync(zipTmp, { recursive: true, force: true })
    }
  })
})
