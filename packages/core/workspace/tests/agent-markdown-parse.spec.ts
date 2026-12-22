import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import * as workspace from '../src/index.ts'
import { parseAgentMarkdown, renderAgentMarkdown } from '../src/index.ts'

describe('Agent Markdown round-trip and custom auditor read-only invariant', () => {
  it('parses rendered Agent Markdown, locks custom -auditor default permission to restrict, and disposes cleanly', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'werden-ws-md-'))
    const ctx = new Context()
    const fiber = ctx.plugin(workspace, { dataRoot })
    try {
      await fiber.await()
      const ws = ctx.werdenWorkspace
      expect(ws.pathFor('libraryDatasets')).toBe(join(dataRoot, 'library', 'datasets'))
      expect(ws.pathFor('workshopRoot')).toBe(join(dataRoot, 'workshop'))

      const lead = ws.agents.save({
        id: 'med-lead',
        name: '医学总控',
        role: '统筹医学队列研究',
        kind: 'custom',
        baseBuiltinId: 'werden-experiment',
        runtime: 'dsh-native',
        mode: 'all',
        visibility: 'topbar',
        model: 'auto',
        tone: 2,
        skills: ['medical-ideation'],
        plugins: [],
        mcpServers: [],
        permissions: { default: 'allow', write_werden_dir: 'deny', mcp: 'ask', overrides: {} },
        hierarchy: { parentAgentId: 'werden-supervisor' },
        systemPrompt: '你是医学队列研究总控。',
      }, 0)

      // Attempt to save a custom -auditor with 'allow' default permission: constrainAgentSpec must downgrade to 'restrict'.
      const auditor = ws.agents.save({
        id: 'med-auditor',
        name: '医学独立审计官',
        role: '只读复算核查',
        kind: 'custom',
        baseBuiltinId: 'werden-audit-referee',
        runtime: 'dsh-native',
        mode: 'subagent',
        visibility: 'roster-only',
        model: 'auto',
        tone: 1,
        skills: ['medical-audit'],
        plugins: [],
        mcpServers: [],
        permissions: { default: 'allow', write_werden_dir: 'deny', mcp: 'allow', overrides: {} },
        hierarchy: { parentAgentId: lead.id },
        systemPrompt: '你是只读审计官。',
      }, 0)
      expect(auditor.permissions.default).toBe('restrict')

      const md = renderAgentMarkdown(auditor)
      const parsed = parseAgentMarkdown(md)
      expect(parsed.id).toBe('med-auditor')
      expect(parsed.permissions.default).toBe('restrict')
      expect(parsed.systemPrompt).toBe('你是只读审计官。')

      expect(() => parseAgentMarkdown('not frontmatter')).toThrow(/frontmatter/)
    } finally {
      await fiber.dispose()
      expect(ctx.get('werdenWorkspace')).toBeUndefined()
      await ctx.fiber.dispose()
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })
})
