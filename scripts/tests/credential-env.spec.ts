import { spawnSync } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import { isCredentialEnvName, stripCredentialEnv } from '../test-support/credential-env.ts'

describe('credential env isolation for tests', () => {
  it('classifies provider credential names and leaves runtime variables alone', () => {
    for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'anthropic_auth_token', 'OPENAI_BASE_URL', 'DEEPSEEK_API_KEY', 'MINERU_API_KEY', 'VISION_MODEL', 'WERDEN_LLM_API_KEY']) {
      expect(isCredentialEnvName(name)).toBe(true)
    }
    for (const name of ['PATH', 'DSH_HOME', 'NODE_ENV', 'VITEST', 'TEMP', 'HTTPS_PROXY', 'GITHUB_TOKEN', 'WERDEN_PYTHON']) {
      expect(isCredentialEnvName(name)).toBe(false)
    }
  })

  it('removes only credential variables in place and reports names without values', () => {
    const env: NodeJS.ProcessEnv = {
      PATH: '/bin',
      DSH_HOME: '/tmp/dsh',
      ANTHROPIC_API_KEY: 'sk-test-anthropic',
      ANTHROPIC_BASE_URL: 'https://example.invalid',
      MINERU_API_KEY: 'mineru-test',
    }
    const removed = stripCredentialEnv(env)
    expect(removed).toEqual(['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'MINERU_API_KEY'])
    expect(env).toEqual({ PATH: '/bin', DSH_HOME: '/tmp/dsh' })
    expect(JSON.stringify(removed)).not.toContain('sk-test')
    expect(stripCredentialEnv(env)).toEqual([])
  })

  it('global setup has already cleared host credentials for this worker and its child processes', () => {
    for (const name of Object.keys(process.env)) expect(isCredentialEnvName(name)).toBe(false)
    const child = spawnSync(process.execPath, ['-e', 'process.stdout.write(Object.keys(process.env).join("\\n"))'], { encoding: 'utf8' })
    expect(child.status).toBe(0)
    for (const name of child.stdout.split('\n').filter(Boolean)) expect(isCredentialEnvName(name)).toBe(false)
  })

  it('still lets a spec opt in explicitly with vi.stubEnv', () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-explicit-fixture')
    try {
      expect(process.env.OPENAI_API_KEY).toBe('sk-explicit-fixture')
    } finally {
      vi.unstubAllEnvs()
    }
    expect(process.env.OPENAI_API_KEY).toBeUndefined()
  })
})
