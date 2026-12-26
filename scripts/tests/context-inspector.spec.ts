import { describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collectWorkspaceContext, readRepoTextFile } from '../context-inspector/collector.mjs'
import { createContextInspectorServer, exportStaticHtml } from '../context-inspector/server.mjs'
import { listenFetchSafeServer } from '../test-support/fetch-safe-ports.ts'

describe('context-inspector collector & server', () => {
  it('collects presets, skills, domains, pipeline layers, and diagnostics directly from source files', () => {
    const data = collectWorkspaceContext()

    expect(data.counts.presets).toBeGreaterThanOrEqual(14)
    expect(data.counts.bundledSkills).toBeGreaterThanOrEqual(36)
    expect(data.counts.runtimeSkills).toBeGreaterThanOrEqual(2)
    expect(data.counts.diagnosticsErrors).toBe(0)
    expect(data.counts.domains).toBeGreaterThanOrEqual(10)
    expect(data.counts.pipelineLayers).toBeGreaterThanOrEqual(10)

    const supervisor = data.presets.find(p => p.id === 'werden-supervisor')
    expect(supervisor).toBeDefined()
    expect(supervisor?.tier).toBe('L0')
    expect(supervisor?.patchPersona).toContain('小准 · 课题总控')
    expect(supervisor?.mountedSkillIds).toContain('supervisor/delegation')

    const literature = data.presets.find(p => p.id === 'werden-literature')
    expect(literature).toBeDefined()
    expect(literature?.domains.some(d => d.presetId === 'werden-literature')).toBe(true)
    expect(literature?.domains.some(d => d.presetId === 'werden-scansci' && d.extendsPreset === 'werden-literature')).toBe(true)

    const math = data.presets.find(p => p.id === 'werden-math')
    expect(math?.mountedSkillIds).toContain('runtime:math-proof-protocol')
    expect(math?.mountedSkillIds).toContain('runtime:lean-anti-gaming')

    const paperWhale = data.skills.find(s => s.name === 'paper-whale')
    expect(paperWhale?.body).toContain('Paper Whale')
    expect(paperWhale?.supportFiles.length).toBeGreaterThan(0)
  })

  it('rejects path traversal in readRepoTextFile and reads valid files', () => {
    const ok = readRepoTextFile(process.cwd(), 'packages/core/contracts/src/personas.ts')
    expect(ok.content).toContain('WERDEN_TEAM_ETHOS')
    expect(() => readRepoTextFile(process.cwd(), '../outside.txt')).toThrow()
    expect(() => readRepoTextFile(process.cwd(), 'packages/../../outside.txt')).toThrow()
  })

  it('reflects live filesystem changes to SKILL.md without restart or hardcoding', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'werden-ctx-live-'))
    try {
      const skillDir = join(tmp, 'packages/core/skills/skills/shared/demo-skill')
      mkdirSync(skillDir, { recursive: true })
      const skillFile = join(skillDir, 'SKILL.md')
      writeFileSync(skillFile, '---\nname: demo-skill\ndescription: v1 desc\n---\n\n# Body v1\n', 'utf8')

      const first = collectWorkspaceContext(tmp)
      expect(first.skills).toHaveLength(1)
      expect(first.skills[0]?.description).toBe('v1 desc')
      expect(first.skills[0]?.body).toBe('# Body v1')

      // Modify file on disk and re-collect immediately
      writeFileSync(skillFile, '---\nname: demo-skill\ndescription: v2 updated\n---\n\n# Body v2 updated\n', 'utf8')
      const second = collectWorkspaceContext(tmp)
      expect(second.skills[0]?.description).toBe('v2 updated')
      expect(second.skills[0]?.body).toBe('# Body v2 updated')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('serves live HTML, /api/data, /api/file and exports static snapshot cleanly', async () => {
    const { server, close } = createContextInspectorServer({ watch: false })
    await listenFetchSafeServer(server)
    const addr = server.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    const base = `http://127.0.0.1:${port}`

    try {
      const htmlRes = await fetch(`${base}/`)
      expect(htmlRes.status).toBe(200)
      const html = await htmlRes.text()
      expect(html).toContain('Werden Context')

      const dataRes = await fetch(`${base}/api/data`)
      expect(dataRes.status).toBe(200)
      const data = await dataRes.json()
      expect(data.counts.presets).toBeGreaterThanOrEqual(14)
      expect(data.counts.totalSkills).toBeGreaterThanOrEqual(36)

      const fileRes = await fetch(`${base}/api/file?path=${encodeURIComponent('packages/core/contracts/src/personas.ts')}`)
      expect(fileRes.status).toBe(200)
      const fileJson = await fileRes.json()
      expect(fileJson.content).toContain('WERDEN_TEAM_ETHOS')

      const badRes = await fetch(`${base}/api/file?path=${encodeURIComponent('../../etc/passwd')}`)
      expect(badRes.status).toBe(400)

      const tmp = mkdtempSync(join(tmpdir(), 'werden-ctx-export-'))
      try {
        const outHtml = join(tmp, 'snapshot.html')
        const exported = exportStaticHtml(outHtml)
        expect(exported.counts.presets).toBeGreaterThanOrEqual(14)
      } finally {
        rmSync(tmp, { recursive: true, force: true })
      }
    } finally {
      await close()
    }
  }, 15_000)
})
