import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { parseWorkerReceipt, buildCustomEvidenceSpec, parseAgentPackageArgs, assertIsolatedEnvironment, DEFAULT_AGENT_ID } from '../agent-package-lab.mjs'

describe('agent package native smoke helpers', () => {
  it('parses offline invocation without credentials or browser flags', () => {
    expect(parseAgentPackageArgs(['--timeout-ms', '7000', '--dsh-install', 'C:/dsh', '--out-archive', 'C:/share/example.zip'])).toMatchObject({
      timeoutMs: 7000,
      dshInstall: 'C:/dsh',
      outArchive: 'C:/share/example.zip',
    })
    expect(() => parseAgentPackageArgs(['--timeout-ms', '100'])).toThrow('INVALID_TIMEOUT')
    expect(parseAgentPackageArgs(['--community']).community).toBe(true)
    expect(() => parseAgentPackageArgs(['--community','--archive','sample.zip'])).toThrow('INCOMPATIBLE_INPUT')
    expect(() => parseAgentPackageArgs(['--archive'])).toThrow('MISSING_ARGUMENT')
    expect(() => parseAgentPackageArgs(['--browser'])).toThrow('UNKNOWN_ARG')
  })

  it('only classifies a confirmed absence from the official index as blocked', () => {
    const marker = JSON.stringify({ status: 'BLOCKED', check: 'community-main-install', reason: 'COMMUNITY_NOT_PUBLISHED' })
    expect(() => parseWorkerReceipt(2, `startup\n${marker}\r\n`, 'warning', true)).toThrow(/^COMMUNITY_NOT_PUBLISHED$/)
    for (const [code, output, community] of [[1, marker, true], [2, marker, false], [2, '', true], [2, 'COMMUNITY_NOT_PUBLISHED', true]] as const) {
      expect(() => parseWorkerReceipt(code, output, '', community)).toThrow('AGENT_PACKAGE_WORKER_FAILED')
    }
    expect(parseWorkerReceipt(0, 'AGENT_PACKAGE_RESULT {"kind":"import"}', '', true)).toEqual({ kind: 'import' })
  })

  it('creates the least-privileged native evidence preset', () => {
    const spec = buildCustomEvidenceSpec()
    expect(spec).toMatchObject({
      id: DEFAULT_AGENT_ID,
      runtime: 'dsh-native',
      model: 'auto',
      skills: [],
      plugins: [],
      mcpServers: [],
      permissions: { default: 'restrict', mcp: 'deny', write_werden_dir: 'deny' },
    })
    expect(spec.systemPrompt).toContain('公开证据')
  })

  it('rejects credentials from a worker environment', () => {
    const root = join('C:', 'isolated-agent-package')
    const env = { DSH_HOME: join(root, 'dsh'), HOME: root, USERPROFILE: root, TEMP: join(root, 'tmp'), APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local') }
    expect(() => assertIsolatedEnvironment(env, root)).not.toThrow()
    expect(() => assertIsolatedEnvironment({ ...env, DEEPSEEK_API_KEY: 'must-not-pass' }, root)).toThrow()
  })
})
