import { linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { decorate } from '../src/decorate.ts'
import type { Orchestrator } from '../src/orchestrator.ts'
import { workspaceSkillProvider } from '../src/user-skills.ts'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'werden-user-skill-')) })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const markdown = (name: string, content = 'Check the source anchors.', fields = '') =>
  `---\r\nname: ${name}\r\ndescription: Evidence checking\r\n${fields}---\r\n${content}\r\n`

function skillFile(name: string, content = markdown(name), base = join(root, 'skills')) {
  const path = join(base, name, 'SKILL.md')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
  return path
}

function provider(skillsRoot = join(root, 'skills')) {
  const controller = new AbortController()
  const instance = workspaceSkillProvider({ dataRoot: root, pathFor: () => skillsRoot }, () => true)({
    signal: controller.signal,
    invalidate: () => {},
  })
  const list = async () => {
    const out = await instance.list({})
    return 'candidates' in out ? out.candidates : out
  }
  return { instance, list, close: () => controller.abort() }
}

it('admits just bounded, matching, well-formed workspace skill files', async () => {
  const valid = skillFile('working', markdown('working', 'Body', 'disable-model-invocation: true\r\n'))
  skillFile('wrong-name', markdown('working'))
  skillFile('duplicate', markdown('duplicate', 'Body', 'description: Duplicate\r\n'))
  skillFile('bad-policy', markdown('bad-policy', 'Body', 'user-invocable: unknown\r\n'))
  skillFile('invalid-binary', markdown('invalid-binary', 'No\0'))
  skillFile('over-limit', markdown('over-limit', 'a'.repeat(64 * 1024)))
  skillFile('no-body', markdown('no-body', ' '))
  skillFile('bad-encoding')
  writeFileSync(join(root, 'skills', 'bad-encoding', 'SKILL.md'), Buffer.from([0xff]))
  skillFile('outside', markdown('outside'), join(root, '.agents', 'skills'))
  writeFileSync(join(root, 'skills', 'flat.md'), markdown('flat'))
  mkdirSync(join(root, 'skills', 'hardlinked'))
  const outside = skillFile('hardlinked', markdown('hardlinked'), join(root, 'other'))
  linkSync(outside, join(root, 'skills', 'hardlinked', 'SKILL.md'))
  const outsideDir = dirname(skillFile('junction', markdown('junction'), join(root, 'other')))
  symlinkSync(outsideDir, join(root, 'skills', 'junction'), 'junction')
  const p = provider()
  try {
    const candidates = await p.list()
    expect(candidates).toHaveLength(1)
    const candidate = candidates[0]!
    expect(candidate).toMatchObject({ name: 'working', provider: 'werden-user-skills',
      invocation: { modelInvocable: false, userInvocable: true }, resourceBase: { kind: 'directory', path: dirname(valid) } })
    expect(candidate).not.toHaveProperty('content')
    expect(await p.instance.get(candidate, {})).toMatchObject({ content: 'Body' })
    expect(await p.instance.get({ ...candidate, name: '../other/hardlinked', locator: '../other/hardlinked' }, {})).toBeUndefined()
    await expect(p.instance.get(candidate, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
    rmSync(valid)
    expect(await p.instance.get(candidate, {})).toBeUndefined()
  } finally { p.close() }
})

it('rejects a redirected skill root or a layout outside the research workspace', async () => {
  const outside = join(root, 'other')
  skillFile('redirected', markdown('redirected'), outside)
  symlinkSync(outside, join(root, 'skills'), 'junction')
  const redirected = provider()
  const escaped = provider(dirname(root))
  try {
    expect(await redirected.list()).toEqual([])
    expect(await escaped.list()).toEqual([])
  } finally { redirected.close(); escaped.close() }
})

it('uses the real rc.5 registry for scoped winners, live discovery, and unload', async () => {
  // Resolve using the existing dsh-skills dependency to exercise the very same
  // pinned host package instances, including the registry's private scope symbol.
  const skillDepends = createRequire(new URL('../../skills/package.json', import.meta.url))
  const registryPath = skillDepends.resolve('@deepseek-ai/dsh-skill')
  const hostDepends = createRequire(registryPath)
  const hostImport = (path: string) => import(/* @vite-ignore */ pathToFileURL(path).href)
  const { Context: HostContext } = await hostImport(hostDepends.resolve('@deepseek-ai/cordis'))
  const { SkillRegistry, BUNDLED_SKILL_RANK } = await hostImport(registryPath)
  const { createScope } = await hostImport(hostDepends.resolve('@deepseek-ai/dsh-scope'))
  const ctx: Context = new HostContext()
  const noop = () => () => {}
  ctx.provide('tools', { register: noop, guard: noop, get: () => undefined })
  ctx.provide('systemPrompt', { section: noop, context: noop })
  const registryFiber = ctx.plugin(SkillRegistry)
  await registryFiber.await()
  const agents: Array<{ id: string; ctx: Context }> = []
  const bindings = new Map([['managed', 'active'], ['released', 'active']])
  const scoping = ctx.plugin({ inject: ['tools', 'systemPrompt'], apply(loop: Context) {
    for (const id of ['managed', 'released', 'plain']) {
      const agent = { id } as (typeof agents)[number]
      agent.ctx = createScope(loop, agent).ctx
      agents.push(agent)
    }
    agents[0]!.ctx.get('skills').register({ name: 'runtime-tie', description: 'Runtime winner', source: 'runtime', content: 'Runtime body' })
    agents[0]!.ctx.get('skills').registerProvider(() => ({
      name: 'same-scope-bundle',
      async list() {
        return [{ name: 'bundled-tie', description: 'Bundle', rank: BUNDLED_SKILL_RANK,
          provider: 'same-scope-bundle', source: 'bundled', locator: 'bundled-tie',
          invocation: { modelInvocable: true, userInvocable: true } }]
      },
      async get() { return undefined },
    }))
  } })
  ctx.provide('agents', { list: () => agents })
  const fiber = ctx.plugin((pluginCtx: Context) => decorate(pluginCtx, {
    ws: {
      dataRoot: root,
      pathFor: (key: string) => { expect(key).toBe('skillsRoot'); return join(root, 'skills') },
      getBinding: (id: string) => bindings.has(id) ? { sessionId: id, presetId: 'managed-preset', state: bindings.get(id) } : undefined,
    },
    pinned: () => ({ id: 'managed-preset', runtime: 'dsh-native', systemPrompt: '', tone: 2, skills: [] }),
    domainFor: () => ({ tools: [] }),
    canCoordinate: () => false,
    onDomainsChanged: noop,
  } as unknown as Orchestrator))
  try {
    await Promise.all([registryFiber.await(), scoping.await(), fiber.await()])
    const [managed, released, plain] = agents
    const scoped = { scope: managed!, cwd: join(root, 'unrelated-cwd') }
    const registry = ctx.get('skills')
    expect(await registry.list(scoped)).toHaveLength(2)
    registry.register({ name: 'global-tie', description: 'Global winner', source: 'runtime', content: 'Global body' })
    const local = skillFile('live')
    skillFile('runtime-tie')
    skillFile('bundled-tie')
    skillFile('global-tie')
    await expect.poll(async () => (await registry.snapshot(scoped))).toMatchObject({
      complete: true, skills: expect.arrayContaining([expect.objectContaining({ name: 'live' })]),
    })
    expect((await registry.get('runtime-tie', scoped))?.content).toBe('Runtime body')
    expect((await registry.get('bundled-tie', scoped))?.provider).toBe('werden-user-skills')
    expect((await registry.get('global-tie', scoped))?.provider).toBe('werden-user-skills')
    expect((await registry.get('global-tie', { scope: plain! }))?.content).toBe('Global body')
    expect(await registry.get('live', { scope: plain!, cwd: root })).toBeUndefined()
    expect(await registry.get('live', { cwd: root })).toBeUndefined()
    expect((await registry.get('live', { scope: released! }))?.provider).toBe('werden-user-skills')
    ctx.emit('agent/disposed', { agent: released! })
    expect(await registry.get('live', { scope: released! })).toBeUndefined()

    const replacement = `${local}.tmp`
    writeFileSync(replacement, markdown('live', 'Latest reviewed body.'))
    renameSync(replacement, local)
    expect((await registry.get('live', scoped))?.content).toBe('Latest reviewed body.')
    rmSync(local)
    await expect.poll(async () => (await registry.list(scoped)).some(row => row.name === 'live')).toBe(false)
    expect((await registry.get('global-tie', scoped))?.provider).toBe('werden-user-skills')
    await fiber.dispose()
    expect((await registry.get('global-tie', scoped))?.content).toBe('Global body')
    expect((await registry.get('runtime-tie', scoped))?.content).toBe('Runtime body')
  } finally { await ctx.fiber.dispose() }
})
