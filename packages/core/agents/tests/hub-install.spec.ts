import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'
import * as agents from '../src/index.ts'

it('mounts the catalog and explicit runtime readiness, then releases their resources', async () => {
  const ctx = new Context()
  const dataRoot = await mkdtemp(join(tmpdir(),'werden-hub-install-'))
  try {
    await ctx.plugin(workspace,{dataRoot}).await()
    ctx.provide('sessionController', {})
    ctx.provide('workspaceRegistry', {})
    const fiber = ctx.plugin(agents,{})
    await fiber.await()
    const catalog = ctx.werdenCatalog
    expect(catalog.search('').length).toBeGreaterThan(0)
    await expect(ctx.werdenAgents.delegation.readiness('dsh-native')).resolves.toEqual({available:true,degraded:false})
    await expect(ctx.werdenAgents.delegation.readiness('codex')).resolves.toMatchObject({available:false,degraded:true,reason:'宿主未挂载 subprocess'})
    await fiber.dispose()
    expect(ctx.get('werdenCatalog')).toBeUndefined()
    expect(ctx.get('werdenAgents')).toBeUndefined()
    expect(() => catalog.search('')).toThrow('目录服务已关闭')
  } finally {
    await ctx.fiber.dispose()
    await rm(dataRoot,{recursive:true,force:true})
  }
})
