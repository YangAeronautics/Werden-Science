import { expect, it, vi } from 'vitest'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { teamOperation } from '../src/team-hub.ts'

it('requires the edited revision when restoring a built-in member', async () => {
  const resetBuiltin = vi.fn(() => ({ revision: 4, isModified: false }))
  const workspace = { agents: { resetBuiltin } } as unknown as WerdenWorkspaceService
  await expect(teamOperation(workspace, 'reset-builtin', {id:'werden-literature'})).rejects.toMatchObject({code:'INVALID_REVISION'})
  expect(resetBuiltin).not.toHaveBeenCalled()
  await expect(teamOperation(workspace, 'reset-builtin', {id:'werden-literature', expectedRevision:3})).resolves.toEqual({revision:4,isModified:false})
  expect(resetBuiltin).toHaveBeenCalledWith('werden-literature',3)
})
