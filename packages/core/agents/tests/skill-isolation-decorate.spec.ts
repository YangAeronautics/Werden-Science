import { Context } from '@deepseek-ai/cordis'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import { createScope } from '@deepseek-ai/dsh-scope'
import { expect, it } from 'vitest'
import { decorate } from '../src/decorate.ts'
import type { Orchestrator } from '../src/orchestrator.ts'

const deck = {
  name: 'code-review',
  description: '按固定基线做双轴审查（Standards / Spec），两个子代理并行。',
  invocation: { modelInvocable: true, userInvocable: true },
  source: 'bundled',
  provider: 'deck',
  rank: 600,
  locator: 'code-review',
}

it('decorates a managed session so the real registry stops exposing profile-level skills, and restores them on teardown', async () => {
  const root = new Context()
  await root.plugin(SkillRegistry).await()
  root.skills.registerProvider(() => ({
    name: 'deck',
    async list() {
      return [deck]
    },
    async get(candidate: typeof deck) {
      return { ...candidate, content: 'deck instructions' }
    },
  }))
  const key = {}
  const scoped = createScope(root, key)
  const noop = () => () => {}
  const agentCtx = scoped.ctx.extend({
    tools: { register: noop, guard: noop, get: () => undefined },
    systemPrompt: { section: noop, context: noop },
  })
  // The host tags the agent context with its own `skills` accessor, which is what makes a registration land in its layer.
  Object.defineProperty(agentCtx, 'skills', { configurable: true, get: () => (agentCtx as unknown as Context).get('skills') })
  const agent = { id: 'managed', ctx: agentCtx }
  root.provide('agents', { list: () => [agent] } as never)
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
    listDomains: () => [],
    canCoordinate: () => false,
    domainChildren: () => [],
    onDomainsChanged: () => () => {},
  }

  decorate(root, service as unknown as Orchestrator)

  const before = await root.skills.list({ scope: key } as never)
  expect(before[0]!.invocation).toEqual({ modelInvocable: false, userInvocable: false })
  expect(await root.skills.get('code-review', { scope: key } as never)).toBeUndefined()
  // An ordinary DSH session sharing the profile keeps its own catalog.
  expect((await root.skills.list())[0]!.invocation).toEqual({ modelInvocable: true, userInvocable: true })

  root.emit('agent/disposed', { agent })
  const after = await root.skills.list({ scope: key } as never)
  expect(after[0]!.invocation).toEqual({ modelInvocable: true, userInvocable: true })
  await scoped.dispose()
  await root.dispose?.()
})
