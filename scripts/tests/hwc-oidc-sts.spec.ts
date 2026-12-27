import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'
import {
  STS_PATH,
  assumeAgencyWithOidc,
  jwtClaims,
  main,
  parseArgs,
  prefixSessionPolicy,
  requestGithubIdToken,
  sessionName,
  stsEndpoint,
  validateUrn,
} from '../hwc-oidc-sts.mjs'

const PROVIDER = 'iam::6d0a1539791147dc9e19fc94d1331db2:oidcProvider:github-actions'
const AGENCY = 'iam::6d0a1539791147dc9e19fc94d1331db2:agency:werden-installer-ci'
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
const JWT = `${b64({ alg: 'RS256' })}.${b64({ sub: 'repo:YangAeronautics/Werden-Science:environment:windows-installer', aud: 'werden-installer-ci' })}.sig`
const CREDS = { access_key_id: 'TMPAK0000', secret_access_key: 'TMPSK1111', security_token: 'TMPTOKEN2222', expiration: '2026-12-27T03:00:00.000Z' }

type Call = { url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }
function fakeFetch(responses: Array<{ status: number; body: unknown }>) {
  const calls: Call[] = []
  const impl = async (url: string, init?: Call['init']) => {
    calls.push({ url, init })
    const r = responses.shift()!
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body } as Response
  }
  return { impl, calls }
}

describe('hwc-oidc-sts helpers', () => {
  it('maps the region to the official STS endpoint and rejects garbage', () => {
    expect(stsEndpoint('cn-east-3')).toBe('https://sts.cn-east-3.myhuaweicloud.com')
    expect(() => stsEndpoint('evil.com/x')).toThrow(/invalid HWC_REGION/)
    expect(() => stsEndpoint(undefined as unknown as string)).toThrow()
  })

  it('validates provider and agency URNs by kind', () => {
    expect(validateUrn(PROVIDER, 'oidcProvider')).toBe(PROVIDER)
    expect(validateUrn(AGENCY, 'agency')).toBe(AGENCY)
    expect(() => validateUrn(AGENCY, 'oidcProvider')).toThrow(/invalid oidcProvider URN/)
    expect(() => validateUrn('iam::xyz:agency:a', 'agency')).toThrow()
  })

  it('builds a prefix-scoped session policy; delete only when asked', () => {
    const p = JSON.parse(prefixSessionPolicy('werden-download', 'werden-science/_dry-run/123/'))
    expect(p.Statement[0].Resource).toEqual(['obs:*:*:object:werden-download/werden-science/_dry-run/123/*'])
    expect(p.Statement[0].Action).not.toContain('obs:object:DeleteObject')
    expect(p.Statement[0].Action).toContain('obs:object:ListMultipartUploadParts')
    const d = JSON.parse(prefixSessionPolicy('werden-download', 'werden-science/_dry-run/123/', { allowDelete: true }))
    expect(d.Statement[0].Action).toContain('obs:object:DeleteObject')
    for (const bad of ['werden-science', '/abs/', 'a/../b/', 'a//b/', '']) {
      expect(() => prefixSessionPolicy('werden-download', bad), bad).toThrow(/prefix/)
    }
    expect(() => prefixSessionPolicy('Bad_Bucket', 'a/')).toThrow(/bucket/)
  })

  it('derives a session name within the allowed charset', () => {
    expect(sessionName({ GITHUB_RUN_ID: '52032248614', GITHUB_RUN_ATTEMPT: '2' })).toBe('gha-52032248614-2')
    expect(sessionName({})).toBe('gha-local-1')
  })

  it('parses args, skips a pnpm-forwarded --, and rejects unknown ones', () => {
    expect(parseArgs(['--', '--audience', 'a', '--out', 'o', '--allow-delete'])).toEqual({ audience: 'a', out: 'o', 'allow-delete': true })
    expect(() => parseArgs(['--bogus', 'x'])).toThrow(/unknown argument/)
    expect(() => parseArgs(['--out'])).toThrow(/requires a value/)
  })

  it('decodes JWT claims', () => {
    expect(jwtClaims(JWT).aud).toBe('werden-installer-ci')
  })
})

describe('GitHub OIDC token request', () => {
  it('requests the token with the fixed audience', async () => {
    const f = fakeFetch([{ status: 200, body: { value: JWT } }])
    const env = { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://gh.example/token?api-version=2.0', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'b' }
    await expect(requestGithubIdToken(env, 'werden-installer-ci', f.impl)).resolves.toBe(JWT)
    const u = new URL(f.calls[0]!.url)
    expect(u.searchParams.get('audience')).toBe('werden-installer-ci')
    expect(u.searchParams.get('api-version')).toBe('2.0')
    expect(f.calls[0]!.init?.headers?.Authorization).toBe('Bearer b')
  })

  it('fails clearly without id-token permission or on a bad response', async () => {
    await expect(requestGithubIdToken({}, 'a')).rejects.toThrow(/id-token: write/)
    const env = { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://gh.example/t', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'b' }
    await expect(requestGithubIdToken(env, 'a', fakeFetch([{ status: 403, body: {} }]).impl)).rejects.toThrow(/HTTP 403/)
    await expect(requestGithubIdToken(env, 'a', fakeFetch([{ status: 200, body: { value: 'x' } }]).impl)).rejects.toThrow(/no JWT/)
  })
})

describe('AssumeAgencyWithOIDC', () => {
  const base = { endpoint: 'https://sts.cn-east-3.myhuaweicloud.com', providerUrn: PROVIDER, agencyUrn: AGENCY, idToken: JWT, session: 's1' }

  it('posts the documented body to /v5/agencies/assume-with-oidc', async () => {
    const f = fakeFetch([{ status: 200, body: { credentials: CREDS, assumed_agency: { urn: 'sts::x::assumed-agency:werden-installer-ci/s1' } } }])
    const r = await assumeAgencyWithOidc({ ...base, durationSeconds: 3600, policy: '{"Version":"5.0"}' }, f.impl)
    expect(f.calls[0]!.url).toBe(`https://sts.cn-east-3.myhuaweicloud.com${STS_PATH}`)
    expect(f.calls[0]!.init?.method).toBe('POST')
    expect(JSON.parse(f.calls[0]!.init!.body!)).toEqual({
      provider_urn: PROVIDER, agency_urn: AGENCY, agency_session_name: 's1', id_token: JWT, duration_seconds: 3600, policy: '{"Version":"5.0"}',
    })
    expect(r.credentials.access_key_id).toBe('TMPAK0000')
  })

  it('surfaces the STS error code without leaking the token', async () => {
    const f = fakeFetch([{ status: 403, body: { error_code: 'STS5.0403', error_msg: 'no permission', encoded_authorization_message: 'opaque' } }])
    const err = await assumeAgencyWithOidc(base, f.impl).catch(e => e as Error)
    expect(err.message).toContain('STS5.0403')
    expect(err.message).not.toContain(JWT)
    expect(err.message).not.toContain('opaque')
    await expect(assumeAgencyWithOidc(base, fakeFetch([{ status: 200, body: { credentials: { access_key_id: 'a' } } }]).impl)).rejects.toThrow(/no complete credentials/)
  })
})

describe('main', () => {
  const env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://gh.example/token', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'b',
    HWC_REGION: 'cn-east-3', HWC_OIDC_PROVIDER_URN: PROVIDER, HWC_AGENCY_URN: AGENCY, HWC_BUCKET: 'werden-download', GITHUB_RUN_ID: '9',
  }

  it('masks the ID token and every credential before printing, and writes credentials only to the 0600 file', async () => {
    const f = fakeFetch([{ status: 200, body: { value: JWT } }, { status: 200, body: { credentials: CREDS, subject_from_id_token: 'sub', audience: 'werden-installer-ci' } }])
    const logs: string[] = []
    const writes: Array<{ path: string; data: string; opts: unknown }> = []
    const chmods: Array<[string, number]> = []
    const meta = await main(['--audience', 'werden-installer-ci', '--out', '/tmp/c.json', '--session-policy-prefix', 'werden-science/_dry-run/9/', '--allow-delete'], env, {
      fetch: f.impl as typeof fetch, log: (s: string) => logs.push(s), write: ((p: string, d: string, o: unknown) => writes.push({ path: p, data: d, opts: o })) as never,
      chmod: ((p: string, m: number) => chmods.push([p, m])) as never,
    })
    expect(logs.slice(0, 4)).toEqual([`::add-mask::${JWT}`, '::add-mask::TMPAK0000', '::add-mask::TMPSK1111', '::add-mask::TMPTOKEN2222'])
    const printed = logs.slice(4).join('\n')
    for (const secret of [JWT, 'TMPAK0000', 'TMPSK1111', 'TMPTOKEN2222']) expect(printed).not.toContain(secret)
    expect(writes).toHaveLength(1)
    expect(JSON.parse(writes[0]!.data)).toEqual(CREDS)
    expect(writes[0]!.opts).toMatchObject({ mode: 0o600 })
    expect(chmods).toEqual([['/tmp/c.json', 0o600]])
    expect(meta.sessionPolicy.Statement[0].Resource).toEqual(['obs:*:*:object:werden-download/werden-science/_dry-run/9/*'])
    const sts = JSON.parse(f.calls[1]!.init!.body!)
    expect(sts.agency_session_name).toBe('gha-9-1')
  })

  it('validates inputs before requesting any token', async () => {
    const f = fakeFetch([])
    const io = { fetch: f.impl as typeof fetch, log: () => {}, write: (() => {}) as never, chmod: (() => {}) as never }
    await expect(main(['--audience', 'a'], env, io)).rejects.toThrow(/missing --out/)
    await expect(main(['--audience', 'a', '--out', 'o', '--duration', '7200'], env, io)).rejects.toThrow(/duration/)
    await expect(main(['--audience', 'a', '--out', 'o'], { ...env, HWC_AGENCY_URN: 'x' }, io)).rejects.toThrow(/agency URN/)
    expect(f.calls).toHaveLength(0)
  })
})

describe('windows-installer-release.yml OIDC contract', () => {
  const src = readFileSync(join(import.meta.dirname, '..', '..', '.github', 'workflows', 'windows-installer-release.yml'), 'utf8')
  const wf = load(src) as { on: Record<string, unknown>; permissions: Record<string, string>; env: Record<string, string>; jobs: Record<string, { environment?: string; permissions?: Record<string, string>; steps: Array<{ run?: string }> }> }

  it('is manual only, read-only by default, and grants id-token only inside environment windows-installer', () => {
    expect(Object.keys(wf.on)).toEqual(['workflow_dispatch'])
    expect(wf.permissions).toEqual({ contents: 'read' })
    for (const [name, job] of Object.entries(wf.jobs)) {
      if (job.permissions?.['id-token'] === 'write') expect(job.environment, name).toBe('windows-installer')
    }
  })

  it('uses the fixed audience, the repository variables, and never a stored secret', () => {
    expect(wf.env.HWC_OIDC_AUDIENCE).toBe('werden-installer-ci')
    expect(src).not.toMatch(/secrets\./)
    expect(src).toContain('${{ vars.HWC_OIDC_PROVIDER_URN }}')
    expect(src).toContain('${{ vars.HWC_AGENCY_URN }}')
    const runs = Object.values(wf.jobs).flatMap(j => j.steps.map(s => s.run ?? '')).join('\n')
    expect(runs).toContain('node scripts/hwc-oidc-sts.mjs --audience "$HWC_OIDC_AUDIENCE"')
    expect(runs).toContain('sha256sum --check --strict')
  })

  it('only ever writes under werden-science/_dry-run/', () => {
    const runs = Object.values(wf.jobs).flatMap(j => j.steps.map(s => s.run ?? '')).join('\n')
    expect(runs).toContain('prefix="werden-science/_dry-run/${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}/"')
    for (const m of runs.matchAll(/obs:\/\/\$HWC_BUCKET\/(\S+)/g)) expect(m[1]!.startsWith('$PROBE_PREFIX')).toBe(true)
  })

  it('pins every action in the credentialed job to a commit SHA and pins obsutil by hash and version', () => {
    for (const [name, job] of Object.entries(wf.jobs)) {
      if (job.permissions?.['id-token'] !== 'write') continue
      for (const step of job.steps as Array<{ uses?: string }>) {
        if (step.uses) expect(step.uses, name).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/)
      }
    }
    expect(wf.env.OBSUTIL_SHA256).toMatch(/^[0-9a-f]{64}$/)
    expect(wf.env.OBSUTIL_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
    const runs = Object.values(wf.jobs).flatMap(j => j.steps.map(s => s.run ?? '')).join('\n')
    expect(runs).toContain('grep -q "obsutil version:$OBSUTIL_VERSION,"')
  })

  it('creates the obsutil config file (0600) before `obsutil config -config=` writes to it', () => {
    const run = Object.values(wf.jobs).flatMap(j => j.steps).find(s => (s.run ?? '').includes('node scripts/hwc-oidc-sts.mjs'))?.run ?? ''
    const createAt = run.indexOf('( umask 077; : > "$cfg" )')
    expect(createAt).toBeGreaterThan(-1)
    expect(createAt).toBeLessThan(run.indexOf("'config','-i='"))
  })

  it('removes the raw STS credentials file on every exit path of the exchange step', () => {
    const step = Object.values(wf.jobs).flatMap(j => j.steps).find(s => (s.run ?? '').includes('node scripts/hwc-oidc-sts.mjs'))
    const run = step?.run ?? ''
    const trapAt = run.indexOf(`trap 'rm -f "$RUNNER_TEMP/hwc-sts.json"' EXIT`)
    expect(trapAt).toBeGreaterThan(-1)
    expect(trapAt).toBeLessThan(run.indexOf('node scripts/hwc-oidc-sts.mjs'))
  })

  it('cleans up every planned probe object, including failed uploads', () => {
    const runs = Object.values(wf.jobs).flatMap(j => j.steps.map(s => s.run ?? '')).join('\n')
    const plannedAt = runs.indexOf('> "$RUNNER_TEMP/probe-planned.txt"')
    expect(plannedAt).toBeGreaterThan(-1)
    expect(plannedAt).toBeLessThan(runs.indexOf('"$OBSUTIL" cp'))
    expect(runs).toContain('done < "$RUNNER_TEMP/probe-planned.txt"')
  })
})
