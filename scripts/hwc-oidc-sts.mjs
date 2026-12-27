#!/usr/bin/env node
/**
 * Exchange a GitHub Actions OIDC token for Huawei Cloud temporary credentials
 * (IAM5 STS AssumeAgencyWithOIDC). No long-lived AK/SK is involved.
 *
 *   node scripts/hwc-oidc-sts.mjs --audience werden-installer-ci --out "$RUNNER_TEMP/hwc-sts.json" \
 *     [--session-policy-prefix werden-science/_dry-run/<run>/ [--allow-delete]] [--duration 3600]
 *
 * Env: ACTIONS_ID_TOKEN_REQUEST_URL / ACTIONS_ID_TOKEN_REQUEST_TOKEN (job needs id-token: write),
 *      HWC_OIDC_PROVIDER_URN, HWC_AGENCY_URN, HWC_REGION; HWC_BUCKET when a session policy is used.
 * The ID token and every credential value are masked (`::add-mask::`) before anything else is
 * printed. Credentials are written only to --out (mode 0600); stdout carries non-secret metadata.
 * The STS call is unsigned: the caller is identified by the ID token.
 * Docs: https://support.huaweicloud.com/api-iam5/AssumeAgencyWithOIDC.html
 *       https://support.huaweicloud.com/api-iam5/iam_02_1101.html (STS endpoints per region)
 */
import { chmodSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const STS_PATH = '/v5/agencies/assume-with-oidc'
const URN_RE = /^iam::[0-9a-f]{32}:(oidcProvider|agency):[A-Za-z0-9_.+=@-]{1,64}$/
const REGION_RE = /^[a-z]{2}-[a-z]+-\d$/

export function stsEndpoint(region) {
  if (!REGION_RE.test(region ?? '')) throw new Error(`invalid HWC_REGION: ${region}`)
  return `https://sts.${region}.myhuaweicloud.com`
}

export function validateUrn(urn, kind) {
  const m = URN_RE.exec(urn ?? '')
  if (!m || m[1] !== kind) throw new Error(`invalid ${kind} URN`)
  return urn
}

/**
 * Session policy narrowing the agency to one object prefix (effective = intersection with the agency policy).
 * ListMultipartUploadParts is listed up front so that, once the agency grants it (W548 §1.5), the session
 * does not deny it again; until then the intersection simply leaves it out.
 */
export function prefixSessionPolicy(bucket, prefix, { allowDelete = false } = {}) {
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket ?? '')) throw new Error('invalid bucket')
  if (!/^[A-Za-z0-9_.\-/]+\/$/.test(prefix ?? '') || prefix.includes('..') || prefix.startsWith('/') || prefix.includes('//')) {
    throw new Error('invalid session policy prefix (must be relative and end with "/")')
  }
  const actions = ['obs:object:PutObject', 'obs:object:GetObject', 'obs:object:AbortMultipartUpload', 'obs:object:ListMultipartUploadParts']
  if (allowDelete) actions.push('obs:object:DeleteObject')
  return JSON.stringify({
    Version: '5.0',
    Statement: [{ Effect: 'Allow', Action: actions, Resource: [`obs:*:*:object:${bucket}/${prefix}*`] }],
  })
}

export function sessionName(env) {
  const raw = `gha-${env.GITHUB_RUN_ID ?? 'local'}-${env.GITHUB_RUN_ATTEMPT ?? '1'}`
  return raw.replace(/[^A-Za-z0-9_+=,.@-]/g, '-').slice(0, 128)
}

export async function requestGithubIdToken(env, audience, fetchImpl = fetch) {
  const url = env.ACTIONS_ID_TOKEN_REQUEST_URL
  const bearer = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
  if (!url || !bearer) throw new Error('GitHub OIDC is unavailable: the job needs `permissions: id-token: write`')
  if (!audience) throw new Error('missing --audience')
  const u = new URL(url)
  u.searchParams.set('audience', audience)
  const res = await fetchImpl(u.href, { headers: { Authorization: `Bearer ${bearer}`, Accept: 'application/json' } })
  if (!res.ok) throw new Error(`GitHub OIDC token request failed: HTTP ${res.status}`)
  const body = await res.json()
  if (typeof body?.value !== 'string' || body.value.split('.').length !== 3) throw new Error('GitHub OIDC response has no JWT')
  return body.value
}

export function jwtClaims(jwt) {
  const part = jwt.split('.')[1] ?? ''
  return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'))
}

export async function assumeAgencyWithOidc({ endpoint, providerUrn, agencyUrn, idToken, session, durationSeconds, policy }, fetchImpl = fetch) {
  const body = { provider_urn: providerUrn, agency_urn: agencyUrn, agency_session_name: session, id_token: idToken }
  if (durationSeconds !== undefined) body.duration_seconds = durationSeconds
  if (policy) body.policy = policy
  const res = await fetchImpl(`${endpoint}${STS_PATH}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json;charset=utf8' },
    body: JSON.stringify(body),
  })
  let data
  try {
    data = await res.json()
  } catch (error) {
    throw new Error(`STS returned HTTP ${res.status} with a non-JSON body`, { cause: error })
  }
  if (!res.ok) {
    // error_code / error_msg are not secret; the encoded authorization message is omitted.
    throw new Error(`STS AssumeAgencyWithOIDC failed: HTTP ${res.status} ${data?.error_code ?? ''} ${data?.error_msg ?? ''}`.trim())
  }
  const c = data?.credentials
  if (!c?.access_key_id || !c?.secret_access_key || !c?.security_token || !c?.expiration) {
    throw new Error('STS response has no complete credentials')
  }
  return {
    credentials: c,
    assumedAgencyUrn: data.assumed_agency?.urn ?? null,
    subject: data.subject_from_id_token ?? null,
    audience: data.audience ?? null,
  }
}

const VALUE_FLAGS = new Set(['audience', 'out', 'session-policy-prefix', 'duration'])

export function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--') continue
    if (!arg.startsWith('--')) throw new Error(`unknown argument: ${arg}`)
    const key = arg.slice(2)
    if (key === 'allow-delete') {
      out[key] = true
      continue
    }
    if (!VALUE_FLAGS.has(key)) throw new Error(`unknown argument: ${arg}`)
    const value = argv[i + 1]
    if (!value || value.startsWith('--')) throw new Error(`${arg} requires a value`)
    out[key] = value
    i += 1
  }
  return out
}

export async function main(argv = process.argv.slice(2), env = process.env, io = { fetch, log: console.log, write: writeFileSync, chmod: chmodSync }) {
  const args = parseArgs(argv)
  if (!args.out) throw new Error('missing --out')
  const endpoint = stsEndpoint(env.HWC_REGION)
  const providerUrn = validateUrn(env.HWC_OIDC_PROVIDER_URN, 'oidcProvider')
  const agencyUrn = validateUrn(env.HWC_AGENCY_URN, 'agency')
  const durationSeconds = args.duration === undefined ? undefined : Number(args.duration)
  if (durationSeconds !== undefined && !(Number.isInteger(durationSeconds) && durationSeconds >= 900 && durationSeconds <= 3600)) {
    throw new Error('--duration must be an integer in [900, 3600] (agency max session is 1 hour)')
  }
  const policy = args['session-policy-prefix']
    ? prefixSessionPolicy(env.HWC_BUCKET, args['session-policy-prefix'], { allowDelete: Boolean(args['allow-delete']) })
    : undefined
  const idToken = await requestGithubIdToken(env, args.audience, io.fetch)
  io.log(`::add-mask::${idToken}`)
  const claims = jwtClaims(idToken)
  const r = await assumeAgencyWithOidc({ endpoint, providerUrn, agencyUrn, idToken, session: sessionName(env), durationSeconds, policy }, io.fetch)
  for (const value of [r.credentials.access_key_id, r.credentials.secret_access_key, r.credentials.security_token]) {
    io.log(`::add-mask::${value}`)
  }
  io.write(args.out, JSON.stringify({
    access_key_id: r.credentials.access_key_id,
    secret_access_key: r.credentials.secret_access_key,
    security_token: r.credentials.security_token,
    expiration: r.credentials.expiration,
  }), { encoding: 'utf8', mode: 0o600 })
  io.chmod(args.out, 0o600)
  const meta = {
    ok: true,
    endpoint,
    expiration: r.credentials.expiration,
    assumedAgency: r.assumedAgencyUrn,
    subject: r.subject ?? claims.sub ?? null,
    audience: r.audience ?? claims.aud ?? null,
    sessionPolicy: policy ? JSON.parse(policy) : null,
  }
  io.log(JSON.stringify(meta))
  return meta
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(`hwc-oidc-sts: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}
