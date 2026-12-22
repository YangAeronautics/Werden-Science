import { describe, expect, it } from 'vitest'
import { decorate } from '../src/decorate.ts'
import { FOREIGN_SKILL_MASK_PROVIDER, foreignSkillMaskProvider, maskForeignSkills } from '../src/skill-isolation.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { Orchestrator } from '../src/orchestrator.ts'

type Row = {
  name: string
  description: string
  invocation: { modelInvocable: boolean; userInvocable: boolean }
  source: string
  provider: string
  whenToUse?: string
}

const deckSkill: Row = {
  name: 'code-review',
  description: '按固定基线做双轴审查（Standards / Spec），两个子代理并行。',
  invocation: { modelInvocable: true, userInvocable: true },
  source: 'bundled',
  provider: 'matt-skills-deck',
}
const officeSkill: Row = {
  name: 'office',
  description: 'Office 文档总入口。',
  invocation: { modelInvocable: true, userInvocable: true },
  source: 'bundled',
  provider: 'skill-office',
  whenToUse: '创建或改写 Office 文档时',
}

const global = (skills: Row[]) => ({ snapshot: async () => ({ skills, complete: true }) })

describe('profile-level skill isolation', () => {
  it('lists every global skill as non-invocable so presets cannot see another plugin catalog', async () => {
    const provider = foreignSkillMaskProvider(global([deckSkill, officeSkill]) as unknown as Pick<Context['skills'], 'snapshot'>)
    expect(provider.name).toBe(FOREIGN_SKILL_MASK_PROVIDER)
    const rows = await provider.list({ cwd: '/science' })
    expect(rows.map(row => row.name)).toEqual(['code-review', 'office'])
    for (const row of rows) {
      expect(row.invocation).toEqual({ modelInvocable: false, userInvocable: false })
      expect(row.provider).toBe(FOREIGN_SKILL_MASK_PROVIDER)
      expect(row.rank).toBe(900)
      expect(row.locator).toBe(row.name)
    }
    expect(rows[1]!.whenToUse).toBe('创建或改写 Office 文档时')
    expect(rows[0]!.whenToUse).toBeUndefined()
    expect(await provider.get(rows[0]!)).toBeUndefined()
  })

  it('forwards the workspace view and cancellation to the global read and empties without global skills', async () => {
    const calls: unknown[] = []
    const signal = new AbortController().signal
    const provider = foreignSkillMaskProvider({
      snapshot: async options => { calls.push(options); return { skills: [], complete: true } },
    } as unknown as Pick<Context['skills'], 'snapshot'>)
    expect(await provider.list({ cwd: '/science', signal })).toEqual([])
    expect(calls).toEqual([{ cwd: '/science', signal }])
  })

  it('skips registration when the host has no registry to observe', () => {
    const register = () => () => {}
    expect(maskForeignSkills(undefined, register)).toBeUndefined()
    expect(maskForeignSkills({}, register)).toBeUndefined()
  })
})

it('installs the mask in the managed session layer and removes it on dispose', async () => {
  const providers = new Map<string, { name: string; list: (options: { cwd?: string; signal?: AbortSignal }) => Promise<unknown> }>()
  const disposers: Array<() => void> = []
  const agentCtx = {
    on: () => () => {},
    get: () => undefined,
    tools: { register: () => () => {}, guard: () => () => {}, get: () => undefined },
    skills: {
      register: () => () => {},
      registerProvider: (create: (control: { signal: AbortSignal; invalidate: () => void }) => { name: string; list: (options: { cwd?: string; signal?: AbortSignal }) => Promise<unknown> }) => {
        const provider = create({ signal: new AbortController().signal, invalidate: () => {} })
        providers.set(provider.name, provider)
        const off = () => { providers.delete(provider.name) }
        disposers.push(off)
        return off
      },
    },
    systemPrompt: { section: () => () => {}, context: () => () => {} },
  }
  const agent = { id: 'managed', ctx: agentCtx }
  const service = {
    ws: {
      dataRoot: '/science',
      pathFor: () => '/science/skills',
      getBinding: () => ({ sessionId: 'managed', presetId: 'werden-literature', topicId: 't', state: 'active' }),
      agents: { list: () => [] },
      snapshot: () => ({ topics: [] }),
      dossier: { read: () => ({ confirmed: null }) },
    },
    pinned: () => ({
      id: 'werden-literature', runtime: 'dsh-native', systemPrompt: 'role', tone: 2, isModified: false,
      skills: [], permissions: { default: 'allow', mcp: 'deny', overrides: {} }, mcpServers: [],
    }),
    domainFor: () => ({ tools: [], promptSection: '' }),
    canCoordinate: () => false,
    domainChildren: () => [],
    onDomainsChanged: () => () => {},
  }
  let dispose!: () => void
  const ctx = {
    get: (key: string) => key === 'agents' ? { list: () => [agent] } : key === 'skills' ? global([deckSkill]) : undefined,
    on: () => {},
    effect: (init: () => typeof dispose) => { dispose = init() },
  }
  decorate(ctx as unknown as Context, service as unknown as Orchestrator)
  const mask = providers.get(FOREIGN_SKILL_MASK_PROVIDER)
  expect(mask).toBeDefined()
  const rows = await mask!.list({ cwd: '/science' }) as Array<{ name: string; invocation: { modelInvocable: boolean } }>
  expect(rows.map(row => row.name)).toEqual(['code-review'])
  expect(rows[0]!.invocation.modelInvocable).toBe(false)
  dispose()
  expect(providers.has(FOREIGN_SKILL_MASK_PROVIDER)).toBe(false)
})
