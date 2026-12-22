import { expect, it, vi } from 'vitest'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { Orchestrator } from '../src/orchestrator.ts'

it('keeps archived supervisor sessions out of new assignments', () => {
  const workspace = { getBinding: () => ({sessionId:'old',presetId:'werden-supervisor',state:'archived'}) } as unknown as WerdenWorkspaceService
  const host = { create: vi.fn(), prompt: vi.fn(), admit: vi.fn(), cancel: vi.fn() }
  const engine = new Orchestrator(workspace, host)
  expect(() => engine.dispatch('old',{presetId:'werden-literature',task:'research'})).toThrow(expect.objectContaining({ code: 'NOT_SUPERVISOR' }))
  expect(host.create).not.toHaveBeenCalled()
  expect(host.prompt).not.toHaveBeenCalled()
})
