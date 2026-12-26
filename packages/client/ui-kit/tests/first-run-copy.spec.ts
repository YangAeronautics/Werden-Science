import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = resolve(import.meta.dirname, '../src/client')
const dataSource = readFileSync(
  resolve(SRC, 'registry/blocks/agent-ui/research-workbench/research-first-run-data.ts'),
  'utf8',
)

describe('first-run research team copy', () => {
  it('describes 13 research team roles and external professional agents without 14-role copy', () => {
    // FB-20261226-001: public roster is 13 research team roles; the 14th native preset is the
    // internal topic-intake task and is not a team role.
    expect(dataSource).toContain('内置 13 个科研团队角色（领域分身与独立评委）并可接入外部专业智能体')
    expect(dataSource).toContain('单点总控调度内置 13 个科研团队角色')
    expect(dataSource).not.toMatch(/14 个专业\/评委分身|内置 14 分身/)
  })
})
