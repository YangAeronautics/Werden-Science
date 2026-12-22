import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import * as workspace from '@werden-science/dsh-workspace'
import * as agents from '@werden-science/dsh-agents'
import { renderAgentMarkdown } from '@werden-science/dsh-agents'
import { hubOperation } from '../src/hub-operations.ts'
import { marketOperation } from '../src/market-routes.ts'

describe('market and workshop bridge routes', () => {
  it('handles offline degraded catalog, README/files/CLI details, permission-gated install, dataset Object attach, and sanitized ZIP export', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'werden-market-routes-'))
    const ctx = new Context()
    ctx.provide('sessionController', { create: async () => ({ sessionId: 's' }), prompt: async () => ({}), events: async () => ({ records: [] }), cancel: () => {} } as never)
    ctx.provide('workspaceRegistry', { resolveByPath: () => undefined } as never)
    ctx.provide('agents', { list: () => [], get: () => undefined } as never)

    const wsFiber = ctx.plugin(workspace, { dataRoot })
    await wsFiber.await()
    const agentsFiber = ctx.plugin(agents)
    await agentsFiber.await()

    try {
      const ws = ctx.werdenWorkspace
      const engine = ctx.werdenAgents
      const signal = new AbortController().signal

      // Author a clean workshop pack in <UserScienceRoot>/workshop/tcm-sample-pack
      const packDir = join(ws.pathFor('workshopRoot'), 'tcm-sample-pack')
      mkdirSync(join(packDir, 'datasets', 'tcm-syndrome-sample', 'files'), { recursive: true })
      mkdirSync(join(packDir, 'datasets', 'tcm-syndrome-sample', 'cli'), { recursive: true })
      mkdirSync(join(packDir, 'skills', 'tcm-audit-skill'), { recursive: true })
      mkdirSync(join(packDir, 'agents'), { recursive: true })

      writeFileSync(
        join(packDir, 'pack.json'),
        JSON.stringify({
          schemaVersion: 1,
          id: 'tcm-sample-pack',
          name: '中医临床辨证示例包',
          version: '0.1.0',
          author: 'Werden Test',
          license: 'MIT',
          category: '中医学',
          summary: '跨学科通用市场通道验证样板',
          tags: ['tcm', 'clinical'],
        }),
      )
      writeFileSync(
        join(packDir, 'datasets', 'tcm-syndrome-sample', 'dataset.json'),
        JSON.stringify({
          id: 'tcm-syndrome-sample',
          name: '中医证候字典示例库',
          category: '中医学',
          sizeLabel: '12 KB',
          license: 'CC-BY-4.0',
          containsHumanOrPrivateData: false,
          summary: '标准证候编码表与控制 CLI',
        }),
      )
      writeFileSync(
        join(packDir, 'datasets', 'tcm-syndrome-sample', 'README.md'),
        '# 中医证候字典示例库\n\n提供标准证候字典。\n\n## CLI 使用\n\n```bash\n# 1. 检索证候词条（代码块内注释不得截断 CLI 说明）\npython cli/tcm_cli.py --search 气阴两虚\n```\n\n## 许可证\n\nCC-BY-4.0\n',
      )
      writeFileSync(join(packDir, 'datasets', 'tcm-syndrome-sample', 'files', 'syndromes.csv'), 'code,name\nS01,气阴两虚\n')
      writeFileSync(join(packDir, 'datasets', 'tcm-syndrome-sample', 'cli', 'tcm_cli.py'), 'print("ok")\n')
      writeFileSync(
        join(packDir, 'skills', 'tcm-audit-skill', 'SKILL.md'),
        '---\nname: tcm-audit-skill\ndescription: 中医证候统计复算核查规程\n---\n\n# 规程\n',
      )
      writeFileSync(
        join(packDir, 'agents', 'tcm-lead.md'),
        renderAgentMarkdown({
          id: 'tcm-lead',
          name: '中医研究队长',
          role: 'L1 总控',
          kind: 'custom',
          baseBuiltinId: 'werden-experiment',
          runtime: 'dsh-native',
          mode: 'all',
          model: 'auto',
          tone: 2,
          skills: ['tcm-audit-skill'],
          plugins: [],
          mcpServers: [],
          permissions: { default: 'allow', write_werden_dir: 'deny', mcp: 'ask', overrides: {} },
          hierarchy: { parentAgentId: 'werden-supervisor' },
          systemPrompt: '你是中医研究队长。',
        }),
      )
      writeFileSync(
        join(packDir, 'agents', 'tcm-explorer.md'),
        renderAgentMarkdown({
          id: 'tcm-explorer',
          name: '中医统计员',
          role: 'L2 实验',
          kind: 'custom',
          baseBuiltinId: 'werden-experiment',
          runtime: 'dsh-native',
          mode: 'subagent',
          model: 'auto',
          tone: 2,
          skills: ['tcm-audit-skill'],
          plugins: [],
          mcpServers: [],
          permissions: { default: 'allow', write_werden_dir: 'deny', mcp: 'ask', overrides: {} },
          hierarchy: { parentAgentId: 'tcm-lead' },
          systemPrompt: '你是中医统计员。',
        }),
      )
      writeFileSync(
        join(packDir, 'agents', 'tcm-auditor.md'),
        renderAgentMarkdown({
          id: 'tcm-auditor',
          name: '中医独立审计员',
          role: 'L2 只读审计',
          kind: 'custom',
          baseBuiltinId: 'werden-audit-referee',
          runtime: 'dsh-native',
          mode: 'subagent',
          model: 'auto',
          tone: 1,
          skills: ['tcm-audit-skill'],
          plugins: [],
          mcpServers: [],
          permissions: { default: 'restrict', write_werden_dir: 'deny', mcp: 'restrict', overrides: {} },
          hierarchy: { parentAgentId: 'tcm-lead' },
          systemPrompt: '你是只读审计员。',
        }),
      )

      // 1. Offline remote failure returns explicit degraded: true + local workshopPacks
      const offlineFetch: typeof fetch = async () => new Response('not found', { status: 404 })
      const catalog = (await marketOperation(ctx, ws, engine, 'catalog', {}, signal, { fetchImpl: offlineFetch })) as {
        degraded: boolean
        reason: string
        workshopPacks: Array<{ slug: string; valid: boolean }>
      }
      expect(catalog.degraded).toBe(true)
      expect(catalog.reason).toContain('HTTP 404')
      expect(catalog.workshopPacks).toContainEqual(expect.objectContaining({ slug: 'tcm-sample-pack', valid: true }))

      // 2. Item detail returns README + files + CLI usage section
      const detail = (await hubOperation(
        ctx,
        'market/item-detail',
        { source: 'workshop', id: 'tcm-sample-pack', datasetId: 'tcm-syndrome-sample' },
        signal,
      )) as { readme: string; cliUsage: string; files: Array<{ path: string }> }
      expect(detail.readme).toContain('中医证候字典示例库')
      expect(detail.cliUsage).toContain('tcm_cli.py')
      expect(detail.files.some(f => f.path === 'files/syndromes.csv')).toBe(true)

      // 3. Confirm install MUST reject if reviewedPermissions !== true
      await expect(
        hubOperation(ctx, 'market/confirm-install', { source: 'workshop', packId: 'tcm-sample-pack', reviewedPermissions: false }, signal),
      ).rejects.toMatchObject({ code: 'REVIEW_REQUIRED' })

      // 4. Confirm install succeeds once reviewedPermissions === true
      const installed = (await hubOperation(
        ctx,
        'market/confirm-install',
        { source: 'workshop', packId: 'tcm-sample-pack', reviewedPermissions: true },
        signal,
      )) as { installedAgents: string[]; installedDatasets: string[]; installedSkills: string[] }
      expect(installed.installedDatasets).toEqual(['tcm-syndrome-sample'])
      expect(installed.installedSkills).toEqual(['tcm-audit-skill'])
      expect(installed.installedAgents).toContain('tcm-auditor')
      expect(ws.agents.get('tcm-auditor')?.permissions.default).toBe('restrict')

      // 5. Attach dataset into a topic creates a real `dataset` Object
      ws.upsertTopic({ id: 't-tcm', title: '中医课题', slug: 'tcm-topic', phase: 'ideating', updatedAt: 1 })
      const attached = (await hubOperation(
        ctx,
        'market/attach-dataset',
        { datasetId: 'tcm-syndrome-sample', topicId: 't-tcm' },
        signal,
      )) as { objectId: string; datasetPath: string }
      expect(attached.datasetPath).toBe('library/datasets/tcm-syndrome-sample')
      expect(ws.topicObjectSnapshot('t-tcm').objects.some(o => o.objectId === attached.objectId && o.kind === 'dataset')).toBe(true)

      // 6. Export pack writes sanitized .zip and reports honest credentials_missing when GITHUB_TOKEN is unset
      const exported = (await hubOperation(
        ctx,
        'market/export-pack',
        { packId: 'tcm-sample-pack', createGithubPr: true },
        signal,
      )) as { zipPath: string; pr: { status: string; degraded: boolean } }
      expect(existsSync(exported.zipPath)).toBe(true)
      expect(exported.pr.status).toBe('credentials_missing')
      expect(exported.pr.degraded).toBe(true)
    } finally {
      await agentsFiber.dispose()
      await wsFiber.dispose()
      await ctx.fiber.dispose()
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })
})
