#!/usr/bin/env node
/**
 * One-object presigned PUT for OBS, sealed for a single recipient.
 *
 * Used by .github/workflows/windows-installer-release.yml (action=stage-upload) so a maintainer can
 * upload one large installer from a workstation without ever holding cloud credentials:
 *   - the CI job holds <= 1 h STS credentials (session policy: werden-science/installer/ only),
 *     signs a PUT for exactly one key (OBS URL signature, HMAC-SHA1, x-obs-security-token in the
 *     canonical resource) and seals the URL with the maintainer's RSA public key (RSA-OAEP-256 wrapping
 *     an AES-256-GCM key). Only the sealed blob is printed.
 *   - the maintainer opens it locally and writes a curl config file (0600) that performs the PUT.
 *
 *   node scripts/obs-presign.mjs seal --creds <sts.json> --bucket <b> --region <r> --key <objectKey> \
 *        --content-type application/octet-stream --expires-in 3300 --pubkey-b64 <base64 PEM> --out <sealed.json>
 *   node scripts/obs-presign.mjs open --sealed <sealed.json> --private-key <priv.pem> --file <local file> \
 *        --curl-config <out.cfg>        # then: curl -K <out.cfg>
 *
 * Docs: https://support.huaweicloud.com/api-obs/obs_04_0011.html (URL signature)
 */
import { constants, createCipheriv, createDecipheriv, createHmac, publicEncrypt, privateDecrypt, randomBytes } from 'node:crypto'
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const KEY_RE = /^werden-science\/[A-Za-z0-9._\-/]+$/
const BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/
const REGION_RE = /^[a-z]{2}-[a-z]+-\d$/

export function validateKey(key) {
  if (!KEY_RE.test(key ?? '') || key.includes('..') || key.includes('//') || key.endsWith('/')) throw new Error(`invalid object key: ${key}`)
  return key
}

/** StringToSign for a URL-signed request with temporary credentials (no Content-MD5, no x-obs-* headers). */
export function stringToSign({ method, contentType = '', expires, bucket, key, securityToken }) {
  validateKey(key)
  if (!BUCKET_RE.test(bucket ?? '')) throw new Error('invalid bucket')
  if (!Number.isInteger(expires)) throw new Error('expires must be a unix timestamp')
  const resource = `/${bucket}/${key}` + (securityToken ? `?x-obs-security-token=${securityToken}` : '')
  return `${method}\n\n${contentType}\n${expires}\n${resource}`
}

export function signature(secretKey, toSign) {
  return createHmac('sha1', Buffer.from(secretKey, 'utf8')).update(Buffer.from(toSign, 'utf8')).digest('base64')
}

export function presignPut({ bucket, region, key, accessKeyId, secretAccessKey, securityToken, contentType, expires }) {
  if (!REGION_RE.test(region ?? '')) throw new Error('invalid region')
  if (!accessKeyId || !secretAccessKey || !securityToken) throw new Error('missing temporary credentials')
  const sig = signature(secretAccessKey, stringToSign({ method: 'PUT', contentType, expires, bucket, key, securityToken }))
  const q = new URLSearchParams({ AccessKeyId: accessKeyId, Expires: String(expires), 'x-obs-security-token': securityToken, Signature: sig })
  return `https://${bucket}.obs.${region}.myhuaweicloud.com/${key}?${q.toString()}`
}

export function seal(publicKeyPem, plaintext) {
  const dataKey = randomBytes(32)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', dataKey, iv)
  const ct = Buffer.concat([cipher.update(Buffer.from(plaintext, 'utf8')), cipher.final()])
  const wrapped = publicEncrypt({ key: publicKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, dataKey)
  return { alg: 'RSA-OAEP-256+A256GCM', key: wrapped.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ct: ct.toString('base64') }
}

export function open(privateKeyPem, sealed) {
  if (sealed?.alg !== 'RSA-OAEP-256+A256GCM') throw new Error('unsupported sealed blob')
  const dataKey = privateDecrypt({ key: privateKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(sealed.key, 'base64'))
  const decipher = createDecipheriv('aes-256-gcm', dataKey, Buffer.from(sealed.iv, 'base64'))
  decipher.setAuthTag(Buffer.from(sealed.tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(sealed.ct, 'base64')), decipher.final()]).toString('utf8')
}

/** curl config that PUTs `file` to the presigned URL with the given headers (keeps the URL off the command line). */
export function curlConfig({ url, file, headers }) {
  const q = s => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  const lines = [`url = ${q(url)}`, `upload-file = ${q(file)}`, 'request = "PUT"', 'fail-with-body', 'show-error', 'retry = 2']
  for (const [k, v] of Object.entries(headers)) lines.push(`header = ${q(`${k}: ${v}`)}`)
  return lines.join('\n') + '\n'
}

function parseArgs(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--') continue
    if (!a.startsWith('--')) { out._.push(a); continue }
    const v = argv[i + 1]
    if (v === undefined || v.startsWith('--')) throw new Error(`${a} requires a value`)
    out[a.slice(2)] = v
    i += 1
  }
  return out
}

const SEAL_KEYS = new Set(['_', 'creds', 'bucket', 'region', 'key', 'content-type', 'expires-in', 'pubkey-b64', 'out', 'headers-json'])
const OPEN_KEYS = new Set(['_', 'sealed', 'private-key', 'file', 'curl-config'])

export function main(argv = process.argv.slice(2), now = () => Date.now(), log = console.log) {
  const args = parseArgs(argv)
  const cmd = args._[0]
  if (cmd === 'seal') {
    for (const k of Object.keys(args)) if (!SEAL_KEYS.has(k)) throw new Error(`unknown argument: --${k}`)
    const creds = JSON.parse(readFileSync(args.creds, 'utf8'))
    const expiresIn = Number(args['expires-in'] ?? 3300)
    if (!Number.isInteger(expiresIn) || expiresIn < 60 || expiresIn > 3500) throw new Error('--expires-in must be in [60, 3500] seconds')
    const credExpiry = Date.parse(creds.expiration)
    const expires = Math.floor(now() / 1000) + expiresIn
    if (Number.isFinite(credExpiry) && expires * 1000 > credExpiry) throw new Error('presigned URL would outlive the temporary credentials')
    const url = presignPut({
      bucket: args.bucket, region: args.region, key: args.key, contentType: args['content-type'] ?? '',
      accessKeyId: creds.access_key_id, secretAccessKey: creds.secret_access_key, securityToken: creds.security_token, expires,
    })
    log(`::add-mask::${url}`)
    const pem = Buffer.from(args['pubkey-b64'] ?? '', 'base64').toString('utf8')
    if (!pem.includes('BEGIN PUBLIC KEY')) throw new Error('--pubkey-b64 must be a base64-encoded SPKI PEM public key')
    const headers = { 'Content-Type': args['content-type'] ?? '', ...(args['headers-json'] ? JSON.parse(args['headers-json']) : {}) }
    const blob = { ...seal(pem, url), objectKey: args.key, expires, headers }
    writeFileSync(args.out, JSON.stringify(blob, null, 2) + '\n', 'utf8')
    return { objectKey: args.key, expires, headers }
  }
  if (cmd === 'open') {
    for (const k of Object.keys(args)) if (!OPEN_KEYS.has(k)) throw new Error(`unknown argument: --${k}`)
    const sealed = JSON.parse(readFileSync(args.sealed, 'utf8'))
    const url = open(readFileSync(args['private-key'], 'utf8'), sealed)
    if (!url.startsWith('https://') || !url.includes(`/${sealed.objectKey}?`)) throw new Error('sealed URL does not match its object key')
    writeFileSync(args['curl-config'], curlConfig({ url, file: args.file, headers: sealed.headers ?? {} }), { encoding: 'utf8', mode: 0o600 })
    chmodSync(args['curl-config'], 0o600)
    log(`curl config written for ${sealed.objectKey} (expires ${new Date(sealed.expires * 1000).toISOString()}); run: curl -K <config>`)
    return { objectKey: sealed.objectKey }
  }
  throw new Error('usage: obs-presign.mjs seal|open ...')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const r = main()
    if (r && process.argv[2] === 'seal') console.log(JSON.stringify(r))
  } catch (error) {
    console.error(`obs-presign: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
