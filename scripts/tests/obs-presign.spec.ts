import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { load as loadYaml } from 'js-yaml'
import { afterEach, describe, expect, it } from 'vitest'
import { curlConfig, main, open, presignPut, seal, signature, stringToSign, validateKey } from '../obs-presign.mjs'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'obs-presign-')); dirs.push(d); return d }
const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
})

describe('OBS URL signature (temporary credentials)', () => {
  it('builds the documented StringToSign with the security token as a sub-resource', () => {
    expect(stringToSign({ method: 'PUT', contentType: 'application/octet-stream', expires: 1532779451, bucket: 'werden-download', key: 'werden-science/installer/a.exe', securityToken: 'TOK' }))
      .toBe('PUT\n\napplication/octet-stream\n1532779451\n/werden-download/werden-science/installer/a.exe?x-obs-security-token=TOK')
  })

  it('matches the documented GET example signature (OBS API reference, URL signature)', () => {
    // Example from https://support.huaweicloud.com/api-obs/obs_04_0011.html uses GET \n\n\n<expires>\n/<bucket>/<key>.
    const s = stringToSign({ method: 'GET', expires: 1532779451, bucket: 'examplebucket', key: 'werden-science/objectkey' })
    expect(s).toBe('GET\n\n\n1532779451\n/examplebucket/werden-science/objectkey')
    expect(signature('sk', s)).toMatch(/^[A-Za-z0-9+/]{27}=$/)
  })

  it('presigns a PUT URL carrying AK, Expires, security token and the URL-encoded signature', () => {
    const url = new URL(presignPut({ bucket: 'werden-download', region: 'cn-east-3', key: 'werden-science/installer/x.exe', accessKeyId: 'AK', secretAccessKey: 'SK', securityToken: 'T+/=', contentType: 'application/octet-stream', expires: 2000000000 }))
    expect(url.host).toBe('werden-download.obs.cn-east-3.myhuaweicloud.com')
    expect(url.pathname).toBe('/werden-science/installer/x.exe')
    expect(url.searchParams.get('AccessKeyId')).toBe('AK')
    expect(url.searchParams.get('x-obs-security-token')).toBe('T+/=')
    const expected = signature('SK', 'PUT\n\napplication/octet-stream\n2000000000\n/werden-download/werden-science/installer/x.exe?x-obs-security-token=T+/=')
    expect(url.searchParams.get('Signature')).toBe(expected)
  })

  it('only signs keys under werden-science/ and rejects traversal', () => {
    for (const bad of ['installer/x.exe', 'werden-science/../x', 'werden-science//x', 'werden-science/dir/', '']) {
      expect(() => validateKey(bad), bad).toThrow(/invalid object key/)
    }
    expect(() => presignPut({ bucket: 'werden-download', region: 'cn-east-3', key: 'werden-science/a', accessKeyId: 'a', secretAccessKey: '', securityToken: 't', expires: 1 })).toThrow(/credentials/)
  })
})

describe('sealing', () => {
  it('round-trips through RSA-OAEP-256 + AES-256-GCM and fails on tampering', () => {
    const blob = seal(publicKey, 'https://example/secret?Signature=abc')
    expect(JSON.stringify(blob)).not.toContain('Signature=abc')
    expect(open(privateKey, blob)).toBe('https://example/secret?Signature=abc')
    const tampered = { ...blob, ct: Buffer.from('x' + Buffer.from(blob.ct, 'base64').toString('latin1').slice(1), 'latin1').toString('base64') }
    expect(() => open(privateKey, tampered)).toThrow()
  })

  it('writes a curl config with quoting and headers', () => {
    const cfg = curlConfig({ url: 'https://h/k?a=1&b="2"', file: 'C:\\x\\y.exe', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } })
    expect(cfg).toContain('url = "https://h/k?a=1&b=\\"2\\""')
    expect(cfg).toContain('upload-file = "C:\\\\x\\\\y.exe"')
    expect(cfg).toContain('request = "PUT"')
    expect(cfg).toContain('header = "Cache-Control: public, max-age=31536000, immutable"')
  })
})

describe('CLI', () => {
  it('seal masks the URL, never writes it in clear, and open produces a 0600 curl config', () => {
    const d = tmp()
    writeFileSync(join(d, 'sts.json'), JSON.stringify({ access_key_id: 'AK', secret_access_key: 'SK', security_token: 'TOK', expiration: new Date(Date.now() + 3600_000).toISOString() }))
    const logs: string[] = []
    main(['seal', '--creds', join(d, 'sts.json'), '--bucket', 'werden-download', '--region', 'cn-east-3', '--key', 'werden-science/installer/versions/1.0.0/a.exe',
      '--content-type', 'application/octet-stream', '--expires-in', '3000', '--pubkey-b64', Buffer.from(publicKey).toString('base64'),
      '--headers-json', JSON.stringify({ 'Cache-Control': 'no-cache' }), '--out', join(d, 'sealed.json')], () => Date.now(), s => logs.push(s))
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatch(/^::add-mask::https:\/\//)
    const sealedText = readFileSync(join(d, 'sealed.json'), 'utf8')
    expect(sealedText).not.toContain('Signature=')
    expect(sealedText).not.toContain('TOK')
    writeFileSync(join(d, 'k.pem'), privateKey)
    main(['open', '--sealed', join(d, 'sealed.json'), '--private-key', join(d, 'k.pem'), '--file', join(d, 'a.exe'), '--curl-config', join(d, 'c.cfg')], () => Date.now(), () => {})
    const cfg = readFileSync(join(d, 'c.cfg'), 'utf8')
    expect(cfg).toContain('/werden-science/installer/versions/1.0.0/a.exe?')
    expect(cfg).toContain('header = "Cache-Control: no-cache"')
    if (process.platform !== 'win32') expect(statSync(join(d, 'c.cfg')).mode & 0o777).toBe(0o600)
  })

  it('refuses a URL that would outlive the temporary credentials and unknown arguments', () => {
    const d = tmp()
    writeFileSync(join(d, 'sts.json'), JSON.stringify({ access_key_id: 'AK', secret_access_key: 'SK', security_token: 'TOK', expiration: new Date(Date.now() + 600_000).toISOString() }))
    const base = ['seal', '--creds', join(d, 'sts.json'), '--bucket', 'werden-download', '--region', 'cn-east-3', '--key', 'werden-science/installer/a.exe', '--pubkey-b64', Buffer.from(publicKey).toString('base64'), '--out', join(d, 's.json')]
    expect(() => main([...base, '--expires-in', '3000'], () => Date.now(), () => {})).toThrow(/outlive/)
    expect(() => main([...base, '--bogus', 'x'], () => Date.now(), () => {})).toThrow(/unknown argument/)
    const noKey = base.filter((_, i) => base[i - 1] !== '--pubkey-b64' && base[i] !== '--pubkey-b64')
    expect(() => main([...noKey, '--expires-in', '300', '--pubkey-b64', 'bm9wZQ=='], () => Date.now(), () => {})).toThrow(/public key/)
  })
})

describe('windows-installer-publish.yml contract', () => {
  const src = readFileSync(join(import.meta.dirname, '..', '..', '.github', 'workflows', 'windows-installer-publish.yml'), 'utf8')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const wf = (loadYaml(src) as any)
  const runs = (job: string) => (wf.jobs[job].steps as Array<{ run?: string }>).map(s => s.run ?? '').join('\n')

  it('is manual only, defaults to dry_run, and keeps id-token inside environment windows-installer', () => {
    expect(Object.keys(wf.on)).toEqual(['workflow_dispatch'])
    expect(wf.on.workflow_dispatch.inputs.dry_run.default).toBe(true)
    expect(wf.permissions).toEqual({ contents: 'read' })
    for (const job of Object.values(wf.jobs) as Array<{ environment?: string; permissions?: Record<string, string>; steps: Array<{ uses?: string }> }>) {
      if (job.permissions?.['id-token'] === 'write') expect(job.environment).toBe('windows-installer')
      for (const s of job.steps) if (s.uses) expect(s.uses).toMatch(/@[0-9a-f]{40}\b/)
    }
    expect(src).not.toMatch(/secrets\./)
  })

  it('narrows credentials to the installer prefix and never deletes', () => {
    expect(runs('stage-upload')).toContain('--session-policy-prefix "$VERSIONED_DIR"')
    expect(runs('publish')).toContain('--session-policy-prefix "$INSTALLER_PREFIX/"')
    expect(src).not.toMatch(/--allow-delete|obsutil" rm|\brm "obs:/)
    for (const m of src.matchAll(/obs:\/\/\$HWC_BUCKET\/\$(\w+)/g)) expect(['EXE_KEY', 'LATEST_KEY', 'POINTER_KEY', 'key']).toContain(m[1])
  })

  it('summary steps never end on a failing `[ ... ] &&` test (run 52092724892 published fine but the summary exited 1)', () => {
    for (const job of Object.values(wf.jobs) as Array<{ steps: Array<{ name: string; run?: string }> }>) {
      const summary = job.steps.find(s => s.name === 'Summary')?.run ?? ''
      expect(summary).not.toMatch(/^\s*\[[^\n]*\]\s*&&/m)
    }
  })

  it('removes the raw STS file on failure and keeps the obsutil config at 0600 in both credentialed jobs', () => {
    expect(runs('stage-upload')).toContain(`trap '[ "$?" = 0 ] || rm -f "$RUNNER_TEMP/hwc-sts.json"' EXIT`)
    expect(runs('publish')).toContain(`trap 'rm -f "$RUNNER_TEMP/hwc-sts.json"' EXIT`)
    for (const job of ['stage-upload', 'publish']) {
      const r = runs(job)
      expect(r.indexOf('chmod 600 "$cfg"'), job).toBeGreaterThan(r.indexOf("'config','-i='"))
    }
  })

  it('refuses to overwrite a versioned installer and switches latest in order: versioned -> latest/ -> latest.json', () => {
    expect(runs('stage-upload')).toContain('versioned installers are never overwritten')
    // Session credentials lack ListBucket (missing keys answer 403), so absence is checked anonymously.
    expect(runs('stage-upload')).toContain("-w '%{http_code}' -I \"$OBS_PUBLIC_BASE/$EXE_KEY\"")
    expect(src).not.toMatch(/obsutil" stat/)
    const p = runs('publish')
    const readBack = p.indexOf('curl -q --fail --silent --show-error --proto \'=https\' --retry 3 -o "$RUNNER_TEMP/versioned.exe"')
    const copyLatest = p.indexOf('"obs://$HWC_BUCKET/$EXE_KEY" "obs://$HWC_BUCKET/$LATEST_KEY"')
    const pointer = p.indexOf('"obs://$HWC_BUCKET/$POINTER_KEY"')
    expect(readBack).toBeGreaterThan(-1)
    expect(copyLatest).toBeGreaterThan(readBack)
    expect(pointer).toBeGreaterThan(copyLatest)
    expect(p).toContain("grep -qi '^cache-control: no-cache'")
    expect(p).toContain("grep -qi '^cache-control: .*immutable'")
  })

  it('mirrors the verified plugin bundle under the installer prefix before switching latest.json', () => {
    const p = runs('publish')
    const inspect = p.indexOf('node scripts/plugin-bundle-archive.mjs inspect')
    const mirror = p.indexOf('key="$PLUGIN_DIR/$f"')
    const pointer = p.indexOf('"obs://$HWC_BUCKET/$POINTER_KEY"')
    expect(p).toContain('PLUGIN_DIR=$INSTALLER_PREFIX/plugins/$PLUGIN_VERSION')
    expect(inspect).toBeGreaterThan(-1)
    expect(mirror).toBeGreaterThan(inspect)
    expect(pointer).toBeGreaterThan(mirror)
  })
})
