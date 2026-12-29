import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { CATALOG, SKILL_TEST_FILES } from '../../.agents/skills/werden-stable-release/scripts/catalog.mjs'
import {
  checkCatalog,
  findRepoRoot,
  listCatalog,
  resolveSpawn,
} from '../../.agents/skills/werden-stable-release/scripts/run-stable-release.mjs'

const repoRoot = findRepoRoot(dirname(fileURLToPath(import.meta.url)))
const skillRoot = join(repoRoot, '.agents/skills/werden-stable-release')
const runner = join(skillRoot, 'scripts/run-stable-release.mjs')

describe('werden-stable-release skill package', () => {
  it('keeps SKILL.md within the Agent Skills line budget and points at one-level references', () => {
    const skill = readFileSync(join(skillRoot, 'SKILL.md'), 'utf8')
    expect(skill.startsWith('---\nname: werden-stable-release\n')).toBe(true)
    expect(skill.split(/\r?\n/).length).toBeLessThanOrEqual(500)
    for (const rel of [
      'scripts/catalog.mjs',
      'scripts/run-stable-release.mjs',
      'references/scripts.md',
      'references/gates.md',
      'references/formal-release.md',
      'references/handoff.md',
      'references/pitfalls.md',
      'assets/handoff-prompt.template.md',
    ]) {
      expect(skill).toContain(rel)
      expect(existsSync(join(skillRoot, rel))).toBe(true)
    }
  })

  it('catalogues every listed gate, CLI, check, shared module, test, installer file, and workflow', () => {
    const result = checkCatalog(repoRoot)
    expect(result.missing).toEqual([])
    expect(result.duplicateIds).toEqual([])
    expect(result.ok).toBe(true)
    expect(new Set(CATALOG.map(entry => entry.id)).size).toBe(CATALOG.length)
    expect(listCatalog('gate').map(entry => entry.id)).toEqual(expect.arrayContaining(['gate', 'gate-preflight', 'gate-drift']))
    expect(listCatalog('cli').map(entry => entry.id)).toEqual(expect.arrayContaining(['release-pack-d', 'installer-build', 'hwc-oidc-sts']))
    expect(listCatalog('shared').map(entry => entry.id)).toEqual(expect.arrayContaining(['github-bundle-unpack', 'host-web-auth']))
    expect(listCatalog('installer').map(entry => entry.id)).toEqual(expect.arrayContaining(['installer-module', 'installer-qa-checklist']))
    expect(listCatalog('workflow').map(entry => entry.id)).toEqual(expect.arrayContaining(['workflow-release-tooling', 'workflow-windows-installer-publish']))
    expect(CATALOG.every(entry => entry.id && entry.path && entry.purpose && entry.kind)).toBe(true)
    for (const rel of SKILL_TEST_FILES) {
      expect(existsSync(join(repoRoot, rel))).toBe(true)
    }
    const scriptsDoc = readFileSync(join(skillRoot, 'references/scripts.md'), 'utf8')
    for (const entry of CATALOG) {
      expect(scriptsDoc).toContain(`\`${entry.id}\``)
    }
    const handoff = readFileSync(join(skillRoot, 'assets/handoff-prompt.template.md'), 'utf8')
    expect(handoff).toContain('沿用那次 QA')
    expect(handoff).toContain('不要重跑已经 PASS 的 Web、Desktop、四条安装路径和铃铛更新')
    expect(handoff).toContain('哈希与已 PASS 的 exe 相同时，整段跳过')
  })

  it('runs catalog commands without a shell wrapper', () => {
    expect(resolveSpawn('node', ['scripts/gate-preflight.mjs']).command).toBe(process.execPath)
    const listed = spawnSync(process.execPath, [runner, 'list', '--kind', 'gate'], {
      cwd: repoRoot,
      encoding: 'utf8',
    })
    expect(listed.status).toBe(0)
    expect(listed.stdout).toContain('gate-preflight')
    const checked = spawnSync(process.execPath, [runner, 'check-catalog'], {
      cwd: repoRoot,
      encoding: 'utf8',
    })
    expect(checked.status).toBe(0)
    expect(checked.stdout).toContain('[PASS] catalog')
  })

  it('keeps the weekly Stable automation code aligned with the prompt and Sunday schedule', () => {
    const terraform = readFileSync(join(repoRoot, '.cursor/automations/terraform/main.tf'), 'utf8')
    const versions = readFileSync(join(repoRoot, '.cursor/automations/terraform/versions.tf'), 'utf8')
    const prompt = readFileSync(join(repoRoot, '.cursor/automations/werden-stable-release.prompt.md'), 'utf8')
    expect(versions).toContain('version = "0.8.0"')
    expect(terraform).toContain('enabled     = true')
    expect(terraform).toContain('git_branch            = "main"')
    expect(terraform).toContain('git_repo              = "github.com/YangAeronautics/Werden-Science"')
    expect(terraform).toContain('schedule = "0 10 * * 0"')
    expect(terraform).toContain('file("${path.module}/../werden-stable-release.prompt.md")')
    expect(terraform).toContain('environment_public_id = "45120cbb-ff55-11f1-88af-d6c969ff3bb3"')
    expect(prompt).toContain('.agents/skills/werden-stable-release/SKILL.md')
    expect(prompt).toContain('定时启动本身不是授权')
  })

  it('keeps the docs skill copy aligned with the repo skill entry files', () => {
    const docsRoot = join(repoRoot, 'docs/agents/skills/werden-stable-release')
    for (const rel of [
      'scripts/catalog.mjs',
      'scripts/run-stable-release.mjs',
      'references/scripts.md',
      'references/gates.md',
      'references/formal-release.md',
      'references/handoff.md',
      'references/pitfalls.md',
      'assets/handoff-prompt.template.md',
    ]) {
      expect(readFileSync(join(docsRoot, rel), 'utf8')).toBe(readFileSync(join(skillRoot, rel), 'utf8'))
    }
  })
})
