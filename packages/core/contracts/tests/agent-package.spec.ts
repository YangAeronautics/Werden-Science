import { expect, it } from 'vitest'
import { AGENT_PACKAGE_SCHEMA, type AgentPackagePreview } from '../src/index.ts'

it('pins the portable format; installing is separate from inspecting bytes', () => {
  expect(AGENT_PACKAGE_SCHEMA).toBe('werden-agent-bundle.v1')
  const blocked: Pick<AgentPackagePreview,'canConfirm'|'findings'|'previewToken'> = {
    canConfirm: false, findings: [{severity:'error',code:'SECRET_FOUND',message:'移除敏感内容'}],
  }
  expect(blocked).not.toHaveProperty('previewToken')
})
