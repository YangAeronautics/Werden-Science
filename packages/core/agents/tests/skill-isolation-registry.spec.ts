import { Context } from '@deepseek-ai/cordis'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import { createScope } from '@deepseek-ai/dsh-scope'
import { expect, it } from 'vitest'
import { maskForeignSkills } from '../src/skill-isolation.ts'

const deck = {
  name: 'code-review',
  description: '按固定基线做双轴审查（Standards / Spec），两个子代理并行。',
  invocation: { modelInvocable: true, userInvocable: true },
  source: 'bundled',
  provider: 'deck',
  rank: 600,
  locator: 'code-review',
}

it('hides a globally registered skill from one session catalog, blocks its loader, and restores it on dispose', async () => {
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
  const host = root.skills

  expect((await host.list()).map(row => row.name)).toEqual(['code-review'])
  expect((await host.list({ scope: key } as never)).map(row => row.name)).toEqual(['code-review'])

  const plugin = scoped.ctx.plugin({
    inject: ['skills'],
    apply(ctx: Context) {
      maskForeignSkills(host, create => ctx.skills.registerProvider(create))
    },
  })
  await plugin.await()

  const isolated = await host.list({ scope: key } as never)
  expect(isolated.map(row => row.name)).toEqual(['code-review'])
  expect(isolated[0]!.invocation).toEqual({ modelInvocable: false, userInvocable: false })
  expect(await host.get('code-review', { scope: key } as never)).toBeUndefined()
  // The deployment-level view of another, unmanaged DSH session is untouched.
  expect((await host.list())[0]!.invocation).toEqual({ modelInvocable: true, userInvocable: true })
  expect((await host.get('code-review'))?.content).toBe('deck instructions')

  await plugin.dispose()
  const restored = await host.list({ scope: key } as never)
  expect(restored[0]!.invocation).toEqual({ modelInvocable: true, userInvocable: true })
  expect((await host.get('code-review', { scope: key } as never))?.content).toBe('deck instructions')
  await scoped.dispose()
  await root.dispose?.()
})
