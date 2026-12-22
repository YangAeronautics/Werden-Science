import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { SkillRegistry, type SkillProvider } from '@deepseek-ai/dsh-skill'
import { JSON_SCHEMA, load as loadYaml } from 'js-yaml'
import { describe, it, expect } from 'vitest'
import * as plugin from '../src/index.ts'

const required: Record<string, string> = {
  shared: 'evidence-discipline acceptance-checks research-methodology',
  supervisor: 'delegation project-manager research-playbook',
  audit: 'idea-referee paper-and-eval-check pre-submission-review',
  literature: 'literature-review research-lookup compare citations paper-whale survey-report',
  ideation: 'brainstorming hypotheses',
  experiment: 'dataset-hygiene evidence-chain experimental-design statistical-rigor execution-hygiene reproduce autoresearch',
  figures: 'werden-plotting concept-illustration publication-vector-figure',
  manuscript: 'paper-story-and-venue paper-drafting academic-polish rebuttal-strategy',
  patent: 'patent-mining market-research-reports',
  presentation: 'scientific-slides academic-posters',
  disciplines: 'bayesian-inference spectral-analysis',
}

describe('installed research skill assets', () => {
  it('keeps light workflows distinct and carries calibration and evidence checks across handoffs', () => {
    const playbook = plugin.readBundledSkill('research-playbook')
    for (const phrase of ['Empty-Topic Fast Start', '≤8', 'Fast Scoping', '5–8', 'Targeted Ideation', '3–5', '1–2', '10–20']) {
      expect(playbook).toContain(phrase)
    }
    for (const name of ['research-playbook', 'hypotheses', 'experimental-design']) {
      const content = plugin.readBundledSkill(name)
      for (const phrase of ['Pre-Pilot Difficulty Calibration Gate', 'A0', '2–4', 'Holdout', 'CALIBRATION_INCONCLUSIVE', 'injectedEntryIds']) {
        expect(content, name).toContain(phrase)
      }
    }
    const design = plugin.readBundledSkill('experimental-design')
    for (const rule of ['非零退出', 'max_tokens >= 3000', '4096', "finish_reason === 'length'", 'generation_truncated',
      'Calibration 只选难度', 'Dev 才可诊断和编译记忆', 'Holdout 只用于最终评分', 'sanity_check', '绝不调用 `werden_experiment_lock_protocol`']) {
      expect(design).toContain(rule)
    }
    expect(playbook).toContain('sync_evidence → verify_claim → audit/verdict → freeze')
  })

  it('indexes every named workflow once and keeps opt-in extensions separate', () => {
    const rows = plugin.listBundledSkills()
    for (const [group, names] of Object.entries(required)) {
      expect(rows.filter(row => row.group === group).map(row => row.name).sort()).toEqual(names.split(' ').sort())
    }
    expect(rows).toHaveLength(37)
    expect(new Set(rows.map(row => row.group)).size).toBe(11)
    expect(new Set(rows.map(row => row.name)).size).toBe(rows.length)
    for (const row of rows) {
      expect(isAbsolute(row.path)).toBe(true)
      expect(row.description.length).toBeLessThanOrEqual(1200)
      const skill = plugin.loadBundledSkill(row.name)!
      expect(skill.resourceBase).toEqual({kind: 'directory', path: dirname(row.path)})
      expect(skill.content).toBe(plugin.readBundledSkill(row.name))
      expect(skill.content).not.toMatch(/^---/)
      expect(skill.content.trim().length).toBeGreaterThan(80)
    }
    rows[0]!.path = 'tampered'
    expect(plugin.listBundledSkills()[0]?.path).not.toBe('tampered')
    for (const name of ['not-installed', '../shared/sources', '__proto__']) {
      expect(plugin.loadBundledSkill(name)).toBeUndefined()
      expect(() => plugin.readBundledSkill(name)).toThrow(/Unknown bundled skill/)
    }
  })

  it('loads the publication vector workflow with three editable layouts, tokens, icons and the audit CLI', () => {
    const name = 'publication-vector-figure'
    const skill = plugin.loadBundledSkill(name)!
    expect(skill.description.length).toBeLessThanOrEqual(180)
    const templates = ['contrast-teaser', 'multitier-architecture', 'telemetry-triptych']
      .map(layout => `references/archetype-${layout}.html`)
    const assets = [...templates, 'references/design-system.md', 'references/svg-icons.md', 'scripts/render_vector_figure.py']
    expect(plugin.listSkillFiles(name).map(file => file.path).sort()).toEqual(['SKILL.md', ...assets].sort())
    for (const path of assets) {
      expect(skill.content).toContain(`(${path})`)
      const text = plugin.readSkillFile(name, path)
      expect(text.trim().length, path).toBeGreaterThan(80)
      if (templates.includes(path)) {
        expect(text).toContain('class="figure-root"')
        expect(text).toContain('<!-- SLOT:')
        expect(text).toContain('<svg')
      }
    }
    const icons = plugin.readSkillFile(name, 'references/svg-icons.md')
    expect([...icons.matchAll(/^## (\w+)/gm)].map(match => match[1])).toEqual(
      'snowflake shield code film search crosshair archive alert check x cycle file chart layers cpu clock'.split(' '),
    )
    expect(icons.match(/<svg\b/g)).toHaveLength(16)
    expect(icons.match(/stroke="currentColor"/g)).toHaveLength(16)
    expect(icons.match(/stroke-width="1\.75"/g)).toHaveLength(16)
    expect(icons.match(/viewBox="0 0 16 16"/g)).toHaveLength(16)
    const renderer = plugin.readSkillFile(name, 'scripts/render_vector_figure.py')
    for (const gate of ['no_overflow', 'no_text_overlap', 'min_font_pt', 'valid_media', 'vector_pdf', 'aspect_and_density', 'honest_audit_receipt']) {
      expect(renderer).toContain(gate)
      expect(skill.content).toContain(gate)
    }
  })

  it('uses native discovery, restricts roots to requested groups, and unregisters on disposal', async () => {
    const ctx = new Context()
    const registry = ctx.plugin(SkillRegistry)
    await registry.await()
    const fiber = ctx.plugin(plugin, {providerName: 'test-figures', groups: ['figures','shared'], skills: [...required.figures!.split(' '), ...required.shared!.split(' ')]})
    try {
      await fiber.await()
      const listed = await ctx.skills.list({cwd: process.cwd()})
      expect(listed.map(row => row.name).sort()).toEqual([...required.figures!.split(' '), 'acceptance-checks', 'evidence-discipline', 'research-methodology'].sort())
      const result = await ctx.skills.get('werden-plotting')
      expect(result?.content).toBe(plugin.readBundledSkill('werden-plotting'))
      expect(result?.provider).toBe('test-figures')
      expect(await ctx.skills.get('hypotheses')).toBeUndefined()
      expect(() => plugin.apply(ctx, {providerName: 'bad', groups: ['../../']})).toThrow(/configuration/)
    } finally {
      await fiber.dispose()
      expect(await ctx.skills.list()).toEqual([])
      await registry.dispose()
    }
  })

  it('keeps an omitted whitelist undefined through the real config schema and loads the whole group', async () => {
    const parsed = plugin.Config({providerName: 'supervisor-by-group', groups: ['supervisor', 'shared']} as never)
    expect(parsed).not.toHaveProperty('skills')
    const ctx = new Context()
    const registry = ctx.plugin(SkillRegistry)
    await registry.await()
    const fiber = ctx.plugin(plugin, parsed)
    try {
      await fiber.await()
      const expected = ['delegation', 'project-manager', 'research-playbook', 'evidence-discipline', 'acceptance-checks', 'research-methodology'].sort()
      expect((await ctx.skills.list({cwd: process.cwd()})).map(row => row.name).sort()).toEqual(expected)
      for (const name of expected) expect((await ctx.skills.get(name))?.content).toBe(plugin.readBundledSkill(name))
      for (const name of ['literature-review', 'brainstorming', 'werden-plotting', 'idea-referee']) {
        expect(await ctx.skills.get(name)).toBeUndefined()
      }
    } finally {
      await fiber.dispose()
      expect(await ctx.skills.list()).toEqual([])
      await registry.dispose()
    }
  })

  it('keeps an explicit empty whitelist as a zero-skill selection', async () => {
    const parsed = plugin.Config({providerName: 'empty-selection', groups: ['supervisor', 'shared'], skills: []} as never)
    expect(parsed.skills).toEqual([])
    const ctx = new Context()
    const registry = ctx.plugin(SkillRegistry)
    await registry.await()
    const fiber = ctx.plugin(plugin, parsed)
    try {
      await fiber.await()
      expect(await ctx.skills.list()).toEqual([])
      expect(await ctx.skills.get('research-playbook')).toBeUndefined()
    } finally {
      await fiber.dispose()
      await registry.dispose()
    }
  })

  it('still narrows a group selection to an explicit whitelist and rejects unknown or out-of-group names', async () => {
    const parsed = plugin.Config({providerName: 'named-selection', groups: ['supervisor', 'shared'], skills: ['delegation', 'acceptance-checks']} as never)
    const ctx = new Context()
    const registry = ctx.plugin(SkillRegistry)
    await registry.await()
    const fiber = ctx.plugin(plugin, parsed)
    try {
      await fiber.await()
      expect((await ctx.skills.list()).map(row => row.name).sort()).toEqual(['acceptance-checks', 'delegation'])
      expect((await ctx.skills.get('delegation'))?.content).toBe(plugin.readBundledSkill('delegation'))
      expect(await ctx.skills.get('research-playbook')).toBeUndefined()
      const reject = (skills: string[]) => expect(() => plugin.apply(
        {skills: {registerProvider: () => () => {}}, effect() {}} as unknown as Context,
        plugin.Config({providerName: 'rejected', groups: ['shared'], skills} as never),
      )).toThrow(/configuration/)
      reject(['not-a-skill'])
      reject(['literature-review'])
      reject(['audit/idea-referee'])
      expect(() => plugin.Config({providerName: 'rejected', groups: ['shared'], skills: ['']} as never)).toThrow()
    } finally {
      await fiber.dispose()
      await registry.dispose()
    }
  })

  it('resolves every shipped preset config with the same group selection rules', async () => {
    const patch = readFileSync(new URL('../../../bundle/science/cordis.patch.yml', import.meta.url), 'utf8')
    const entries = [...patch.matchAll(/- id: werden-skills\n\s+name: '@werden-science\/dsh-skills'\n\s+config: (\{[^\n]*\})/g)]
      .map(match => match[1]!)
    expect(entries.length).toBeGreaterThanOrEqual(11)
    const providers = new Set<string>()
    for (const text of entries) {
      const raw = loadYaml(text, {schema: JSON_SCHEMA}) as {providerName: string; groups: string[]; skills?: string[]}
      const parsed = plugin.Config(raw as never)
      if (raw.skills === undefined) expect(parsed).not.toHaveProperty('skills')
      else expect(parsed.skills).toEqual(raw.skills)
      providers.add(parsed.providerName)
      const expected = raw.skills ?? plugin.listBundledSkills()
        .filter(row => parsed.groups.includes(row.group)).map(row => row.name)
      if (parsed.providerName === 'werden-supervisor-skills') {
        expect([...expected].sort()).toEqual(['delegation', 'project-manager', 'research-playbook', 'paper-whale', 'evidence-discipline', 'acceptance-checks', 'research-methodology'].sort())
      }
      const ctx = new Context()
      const registry = ctx.plugin(SkillRegistry)
      await registry.await()
      const fiber = ctx.plugin(plugin, parsed)
      try {
        await fiber.await()
        const listing = await ctx.skills.list()
        expect(listing.map(row => row.name).sort(), parsed.providerName).toEqual([...expected].sort())
        const entry = listing.find(row => row.name === 'project-manager')
        const loaded = await ctx.skills.get('project-manager')
        if (parsed.providerName === 'werden-supervisor-skills') {
          expect(entry?.description.length).toBeLessThan(80)
          expect(JSON.stringify(entry)).not.toContain('werden_continuity_')
          for (const tool of ['read', 'dismiss', 'propose']) expect(loaded?.content).toContain(`werden_continuity_${tool}`)
          expect(loaded?.content).not.toContain('werden_continuity_approve')
        } else {
          expect(entry).toBeUndefined()
          expect(loaded).toBeUndefined()
        }
        for (const name of expected.slice(0, 2)) {
          expect((await ctx.skills.get(name))?.content, name).toBe(plugin.readBundledSkill(name))
        }
      } finally {
        await fiber.dispose()
        expect(await ctx.skills.list()).toEqual([])
        await registry.dispose()
      }
    }
    expect(providers.has('werden-supervisor-skills')).toBe(true)
  })

  it.each([['idea-referee'], ['paper-and-eval-check', 'pre-submission-review']])('isolates referee selections including %s', async (...names: string[]) => {
    const ctx = new Context()
    const registry = ctx.plugin(SkillRegistry)
    await registry.await()
    const fiber = ctx.plugin(plugin, {providerName: 'referee', groups: ['audit','shared'], skills: [...names, names[0]!, 'acceptance-checks']})
    expect(plugin.listBundledSkills().filter(row => row.group === 'shared' && row.name === 'evidence-discipline')).toHaveLength(1)
    try {
      await fiber.await()
      const allowed = [...names, 'acceptance-checks'].sort()
      expect((await ctx.skills.list()).map(row => row.name).sort()).toEqual(allowed)
      for (const {name} of plugin.listBundledSkills()) {
        expect((await ctx.skills.get(name))?.content).toBe(allowed.includes(name) ? plugin.readBundledSkill(name) : undefined)
      }
      for (const name of ['audit/idea-referee', '../idea-referee', '__proto__', 'unknown']) {
        expect(() => plugin.apply(ctx, {providerName:'bad', groups:['shared'], skills:[name]})).toThrow(/configuration/)
      }
    } finally {
      await fiber.dispose()
      await registry.dispose()
    }
  })

  it('rejects out-of-scope and mismatched candidates even on direct provider lookup', async () => {
    let scoped!: SkillProvider
    plugin.apply({skills:{registerProvider(create: () => SkillProvider) {
      scoped = create(); return () => {}
    }}, effect() {}} as unknown as Context, {providerName:'single', groups:['audit'], skills:['idea-referee']})
    const listing = await scoped.list({})
    if ('candidates' in listing) throw new Error('expected a synchronous catalog snapshot')
    expect(listing.map(row => row.name)).toEqual(['idea-referee'])
    expect(() => plugin.apply({skills:{registerProvider:() => () => {}},effect(){}} as unknown as Context, {providerName:'bad-scope',groups:['shared'],skills:['idea-referee']})).toThrow(/configuration/)
    expect(() => plugin.apply({skills:{registerProvider:() => () => {}},effect(){}} as unknown as Context, {providerName:'bad-group',groups:[],skills:['idea-referee']})).toThrow(/configuration/)
    const candidate = listing[0]!
    expect(await scoped.get({...candidate, name:'paper-and-eval-check', locator:'paper-and-eval-check'}, {})).toBeUndefined()
    expect(await scoped.get({...candidate, locator:'pre-submission-review'}, {})).toBeUndefined()
    const signal = AbortSignal.abort()
    await expect(scoped.list({signal})).rejects.toThrow()
    await expect(scoped.get(candidate, {signal})).rejects.toThrow()
  })

  it('locks the exact shipped asset inventory and normalized contents', () => {
    const manifest = JSON.parse(readFileSync(new URL('../scripts/reviewed-files.json', import.meta.url), 'utf8')) as {
      schema: number
      commit: string
      files: Array<{ path: string; sha256: string }>
    }
    expect(manifest.schema).toBe(1)
    expect(manifest.commit).toBe('c3aacb5da3befeea370d89b2dbde8aadab60128c')
    const root = fileURLToPath(new URL('../', import.meta.url))
    const normalize = (buffer: Buffer) => Buffer.from(buffer.toString('utf8').replace(/\r\n/g, '\n'), 'utf8')
    const inventory = (prefix: string): string[] => readdirSync(join(root, prefix), { withFileTypes: true })
      .flatMap(entry => {
        const path = `${prefix}/${entry.name}`
        return entry.isDirectory() ? inventory(path) : [path]
      })
    expect(manifest.files.map(entry => entry.path).sort()).toEqual(inventory('skills').sort())
    for (const entry of manifest.files) {
      const path = join(root, entry.path)
      expect(createHash('sha256').update(normalize(readFileSync(path))).digest('hex'), path).toBe(entry.sha256)
    }
  })

  it('lists bounded text files and rejects traversal or binaries', () => {
    const files = plugin.listSkillFiles('werden-plotting')
    expect(files.some(file => file.path === 'SKILL.md')).toBe(true)
    expect(files.some(file => file.path === 'references/figures/references/curves.md')).toBe(true)
    expect(files.every(file => file.size > 0 && !file.path.includes('..'))).toBe(true)
    expect(plugin.readSkillFile('werden-plotting', 'references/figures/guide.md')).toContain('A figure in a paper is an argument')
    expect(plugin.skillMetadata('citations')).toMatchObject({license:'MIT', author:'Synthetic Sciences'})
    expect(() => plugin.readSkillFile('werden-plotting', '../package.json')).toThrow(/path/i)
    expect(() => plugin.readSkillFile('werden-plotting', '/etc/passwd')).toThrow(/path/i)
    // A syntactically safe-looking alternate data stream is not a listed asset.
    expect(() => plugin.readSkillFile('werden-plotting', 'SKILL.md::$DATA')).toThrow(/listed|path|unavailable/i)
    expect(() => plugin.readSkillFile('werden-plotting', 'SKILL.md:review')).toThrow(/listed|path|unavailable/i)
    expect(() => plugin.listSkillFiles('not-installed')).toThrow(/Unknown bundled skill/)
  })

  it('scans every shipped resource, including scripts, examples and relative Markdown links', () => {
    const root = fileURLToPath(new URL('../skills/', import.meta.url))
    // Private OpenScience tool names must not reach model-facing text. Scripts may
    // legitimately keep identifiers such as generate_image.py, so the token check
    // applies to Markdown/plain text and leaves script names alone.
    const privateTools = /\b(?:experiments\s+(?:series|compare)|subagent_type|generate_image(?![\w/.-]*\.py)|compute_job|ace_gateway|literature\s+(?:search|read)\s+--)\b/i
    const privatePaths = /(?:backend\/cli\/skills\/|python(?:3)?\s+skills\/|[A-Z]:\\(?:Users|Documents)\\)/i
    const secrets = /(?:sk-[A-Za-z0-9_-]{24,}|ghp_[A-Za-z0-9]{36}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----)/
    function visit(dir: string) {
      for (const entry of readdirSync(dir, {withFileTypes: true})) {
        const path = join(dir, entry.name)
        expect(entry.isSymbolicLink(), path).toBe(false)
        expect(entry.name, path).not.toMatch(/^\.env(?:\.|$)|\.pyc$|^__pycache__$/)
        if (entry.isDirectory()) { visit(path); continue }
        expect(statSync(path).size, path).toBeLessThan(2 * 1024 * 1024)
        const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path))
        expect(text, path).not.toContain('\0')
        expect(text, path).not.toMatch(privatePaths)
        if (/\.(?:md|txt)$/i.test(entry.name)) expect(text, path).not.toMatch(privateTools)
        expect(text, path).not.toMatch(secrets)
        if (entry.name.endsWith('.md')) {
          const links = [...text.matchAll(/\[[^\]\n]*\]\(<?((?:(?:\.\.?\/)*[\w.-]+\/)*(?:assets|scripts|references|templates|resources)\/[^)>#\s]+)>?(?:#[^)]*)?\)/g)]
          if (entry.name === 'SKILL.md') links.push(...text.matchAll(/`((?:assets|scripts|references|templates|resources)\/[\w./-]+\.(?:md|py|tex|html|sh|json))`/g))
          for (const [, rel] of links) {
            let target = join(dir, rel!)
            if (!existsSync(target)) target = join(dir, '..', rel!)
            expect(existsSync(target) && statSync(target).isFile(), `${path} -> ${rel}`).toBe(true)
          }
        }
      }
    }
    visit(root)
  })
})
