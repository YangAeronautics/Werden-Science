import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { isCredentialEnvName, stripCredentialEnv } from '../test-support/credential-env.ts'

describe('credential env isolation for tests', () => {
  it('classifies provider credential names and leaves runtime variables alone', () => {
    for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'anthropic_auth_token', 'OPENAI_BASE_URL', 'DEEPSEEK_API_KEY', 'MINERU_API_KEY', 'OPENROUTER_API_KEY', 'GEMINI_API_KEY']) {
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

  it('hides fake ANTHROPIC_API_KEY / ANTHROPIC_BASE_URL injected by the launching shell from a vitest worker', () => {
    const root = resolve(import.meta.dirname, '../..')
    const vitestBin = resolve(root, 'node_modules/vitest/vitest.mjs')
    const probe = 'scripts/tests/fixtures/credential-env-probe.spec.ts'
    const child = spawnSync(process.execPath, [vitestBin, 'run', probe, '--reporter=dot'], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        ANTHROPIC_API_KEY: 'sk-ant-fake-injected-for-test',
        ANTHROPIC_BASE_URL: 'https://fake-anthropic.example.invalid',
        WERDEN_CREDENTIAL_PROBE: '1',
      },
    })
    expect(child.status, `${child.stdout}\n${child.stderr}`).toBe(0)
    expect(`${child.stdout}${child.stderr}`).not.toContain('sk-ant-fake-injected-for-test')
  }, 60_000)

  it('is wired into the root vitest config that `pnpm run test` (and therefore the gate pipeline) uses', () => {
    const root = resolve(import.meta.dirname, '../..')
    const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts.test).toBe('vitest run')
    expect(readFileSync(resolve(root, 'scripts/dsh-gate.mjs'), 'utf8')).toMatch(/\['typecheck', 'test', 'build'\]/)
    expect(readFileSync(resolve(root, 'vitest.config.ts'), 'utf8')).toContain("setupFiles: ['./scripts/test-support/vitest-setup-credential-env.ts']")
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

describe('credential env isolation also strips retired plugin model variable families', () => {
  it('matches every name under the retired family prefixes', () => {
    for (const prefix of ['WERDEN_LLM_', 'VISION_', 'IMAGE_GEN_']) {
      expect(isCredentialEnvName(prefix + 'ANY_NAME')).toBe(true)
    }
  })
})
