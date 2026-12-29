import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { inspectPluginBundleArchive, renderThirdPartyLicenses, walkTar } from '../plugin-bundle-archive.mjs'

function entry(path: string, content: string, type = '0'): Buffer {
  const body = Buffer.from(content)
  const header = Buffer.alloc(512)
  header.write(path, 0, 100, 'utf8')
  header.write(body.length.toString(8).padStart(11, '0'), 124, 'ascii')
  header.write(type, 156, 'ascii')
  header.write('ustar', 257, 'ascii')
  const padded = Buffer.alloc(Math.ceil(body.length / 512) * 512)
  body.copy(padded)
  return Buffer.concat([header, padded])
}

function tar(files: Array<[string, string, string?]>): Buffer {
  return Buffer.concat([...files.map(([p, c, t]) => entry(p, c, t)), Buffer.alloc(1024)])
}

const commit = 'a'.repeat(40)
const dsh = '>=0.3.0-rc.1 <0.4.0-0'
const releaseBytes = Buffer.from(JSON.stringify({
  version: '0.3.1',
  commit,
  dsh,
  packages: [
    { name: '@werden-science/dsh-science', version: '0.3.1' },
    { name: '@werden-science/dsh-bridge', version: '0.3.1' },
  ],
}))
const manifestSha256 = createHash('sha256').update(releaseBytes).digest('hex')

function archive(overrides: { bundle?: string[]; manifestSha?: string; version?: string } = {}): Buffer {
  const root = 'Werden-Science-0.3.1'
  const version = overrides.version ?? '0.3.1'
  const deps = { '@werden-science/dsh-bridge': '0.3.1', semver: '7.7.0' }
  return gzipSync(tar([
    ['pax_global_header', '52 comment=0000000000000000000000000000000000000000\n', 'g'],
    [`${root}/package.json`, JSON.stringify({
      name: '@werden-science/dsh-science', version, engines: { dsh }, dsh: { bundle: { patch: './cordis.patch.yml' } },
      dependencies: deps, bundleDependencies: overrides.bundle ?? Object.keys(deps),
    })],
    [`${root}/github-bundle-source.json`, JSON.stringify({
      version, entry: '@werden-science/dsh-science', target: { os: 'win32', cpu: 'x64' },
      source: { commit, manifestSha256: overrides.manifestSha ?? manifestSha256 },
    })],
    [`${root}/node_modules/@werden-science/dsh-bridge/package.json`, JSON.stringify({ name: '@werden-science/dsh-bridge', version: '0.3.1' })],
    [`${root}/node_modules/semver/package.json`, JSON.stringify({ name: 'semver', version: '7.7.0', license: 'ISC' })],
    [`${root}/node_modules/semver/LICENSE`, 'ISC license text'],
  ]))
}

describe('plugin bundle archive inspection', () => {
  it('describes a self-contained bundle built from the release manifest', () => {
    const bytes = archive()
    const { metadata, thirdParty } = inspectPluginBundleArchive(bytes, releaseBytes)
    expect(metadata).toMatchObject({
      name: '@werden-science/dsh-science',
      version: '0.3.1',
      tag: 'v0.3.1',
      file: 'werden-science-bundle-0.3.1.tgz',
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      dsh,
      sourceCommit: commit,
    })
    expect(thirdParty.map(([id]: [string, unknown]) => id)).toEqual(['semver@7.7.0'])
    const rendered = renderThirdPartyLicenses(thirdParty)
    expect(rendered.text).toContain('ISC license text')
    expect(rendered.missing).toEqual([])
  })

  it('rejects bundles that do not match the release or are not self-contained', () => {
    expect(() => inspectPluginBundleArchive(archive({ version: '0.3.0' }), releaseBytes)).toThrow(/archive root/)
    expect(() => inspectPluginBundleArchive(archive({ manifestSha: 'b'.repeat(64) }), releaseBytes)).toThrow(/release manifest/)
    expect(() => inspectPluginBundleArchive(archive({ bundle: ['semver'] }), releaseBytes)).toThrow(/not bundled/)
  })

  it('rejects links and unsafe paths in the archive', () => {
    expect(() => walkTar(tar([['root/link', '', '2']]), () => undefined)).toThrow(/unsupported tar entry/)
    expect(() => walkTar(tar([['root/../x', 'x']]), () => undefined)).toThrow(/unsafe tar path/)
    expect(() => walkTar(entry('root/x', 'x'), () => undefined)).toThrow(/end marker/)
  })
})
