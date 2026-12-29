import { describe, expect, it, vi } from 'vitest'
import {
  UPDATER_REPOSITORY_NAME,
  UPDATER_REPOSITORY_OWNER,
  UpdaterDiscoveryError,
  checkUpdaterCompatibility,
  discoverLatestStableRelease,
  discoverUpdaterRelease,
  githubArchiveSpec,
  isCandidateEligible,
  obsBundleSpec,
  updaterAddSpec,
  updaterTagForm,
  RELEASE_NOTES_UNAVAILABLE,
  resolveInstallArtifact,
  parseUpdaterSource,
  isSafeRecoverySpec,
  registryInstallSpec,
  repairInstallSpec,
  sanitizeReleaseText,
  updaterSpecsMatch,
} from '../src/updater-model.ts'

const API = 'https://api.github.test'
const RAW = 'https://raw.test'
const NPM = 'https://registry.npm.test'
const OBS = 'https://obs.test/latest.json'
const RELEASE_HTML = 'https://github.com/YangAeronautics/Werden-Science/releases/tag/'

function release(tag: string, extra: Record<string, unknown> = {}) {
  return {
    tag_name: tag,
    name: tag,
    body: `Notes for ${tag}`,
    draft: false,
    prerelease: tag.includes('-next.'),
    published_at: '2026-12-25T00:00:00Z',
    html_url: `${RELEASE_HTML}${tag}`,
    ...extra,
  }
}

function manifest(version: string, enginesDsh = '>=0.3.0-rc.1 <0.4.0-0', name = '@werden-science/dsh-science') {
  return {
    name,
    version,
    main: 'lib/index.js',
    engines: { dsh: enginesDsh },
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  }
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
}

function fakeFetch(handlers: {
  latest?: () => Response | Promise<Response>
  releases?: (url: string) => Response | Promise<Response>
  manifest?: (url: string) => Response | Promise<Response>
}) {
  const urls: string[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    urls.push(url)
    if (url.endsWith('/releases/latest')) {
      if (handlers.latest) return await handlers.latest()
      return json({ message: 'Not Found' }, 404)
    }
    if (url.includes('/releases?')) {
      if (handlers.releases) return await handlers.releases(url)
      return json([])
    }
    if (url.includes('/releases/tags/')) {
      if (handlers.latest) return await handlers.latest()
      return json({ message: 'Not Found' }, 404)
    }
    if (url.includes('/raw.test/') || url.includes('packages/bundle/science/package.json')) {
      if (handlers.manifest) return await handlers.manifest(url)
      throw new Error('unexpected manifest fetch')
    }
    if (url.startsWith(`${NPM}/`) || url === OBS || url.includes('obs.test/')) {
      return json({ message: 'Not Found' }, 404)
    }
    void init
    throw new Error(`unexpected fetch: ${url}`)
  }) as unknown as typeof fetch
  return { fetchImpl, urls }
}

const base = { fetchImpl: fakeFetch({}).fetchImpl, apiBaseUrl: API, rawBaseUrl: RAW, npmRegistryUrl: NPM, obsLatestUrl: OBS, timeoutMs: 500 }

describe('updater source parsing', () => {
  it('recognizes official version tags and builds the fixed spec locally', () => {
    expect(parseUpdaterSource('github:YangAeronautics/Werden-Science#v0.2.0')).toEqual({
      kind: 'tag',
      raw: 'github:YangAeronautics/Werden-Science#v0.2.0',
      tag: 'v0.2.0',
      version: '0.2.0',
      spec: 'github:YangAeronautics/Werden-Science#v0.2.0',
    })
    expect(parseUpdaterSource('github:yangaeronautics/werden-science#v0.2.0-next.20261225')).toMatchObject({
      kind: 'tag',
      version: '0.2.0-next.20261225',
      spec: 'github:YangAeronautics/Werden-Science#v0.2.0-next.20261225',
    })
    expect(parseUpdaterSource('https://github.com/YangAeronautics/Werden-Science.git#v0.2.0')).toMatchObject({
      kind: 'tag',
      tag: 'v0.2.0',
      spec: 'github:YangAeronautics/Werden-Science#v0.2.0',
    })
    expect(parseUpdaterSource('git@github.com:YangAeronautics/Werden-Science.git#v0.2.0')).toMatchObject({ kind: 'tag' })
  })

  it('classifies fixed commits and non-version refs as legacy-commit without auto-update', () => {
    for (const source of [
      'github:YangAeronautics/Werden-Science#def56ed3a5586e0cc363acd0f506e41ed30524ae',
      'github:YangAeronautics/Werden-Science#main',
      'github:YangAeronautics/Werden-Science',
      'github:YangAeronautics/Werden-Science#v0.1.0-r5',
    ]) {
      expect(parseUpdaterSource(source)).toMatchObject({ kind: 'legacy-commit', tag: null, version: null, spec: null })
    }
  })

  it('refuses other repositories, local paths, tarballs and unknown sources', () => {
    expect(parseUpdaterSource('github:OtherOrg/Fork#v0.2.0').kind).toBe('other-repo')
    expect(parseUpdaterSource('https://github.com/OtherOrg/Fork.git#v0.2.0').kind).toBe('other-repo')
    expect(parseUpdaterSource('file:C:/work/werden').kind).toBe('local')
    expect(parseUpdaterSource('link:../werden-science').kind).toBe('local')
    expect(parseUpdaterSource('C:\\work\\werden')).toBeTruthy()
    expect(parseUpdaterSource('workspace:*').kind).toBe('local')
    expect(parseUpdaterSource('https://example.com/bundle.tgz').kind).toBe('local')
    expect(parseUpdaterSource('some-random-string').kind).toBe('unknown')
    expect(parseUpdaterSource(null).kind).toBe('unknown')
  })

  it('classifies npm registry installs, including the bare version DSH writes into profile package.json', () => {
    expect(parseUpdaterSource('@werden-science/dsh-science@0.2.0')).toMatchObject({ kind: 'registry', version: '0.2.0' })
    expect(parseUpdaterSource('@werden-science/dsh-science')).toMatchObject({ kind: 'registry', version: null })
    expect(parseUpdaterSource('0.2.0')).toMatchObject({ kind: 'registry', version: '0.2.0' })
    expect(parseUpdaterSource('0.3.0')).toMatchObject({ kind: 'registry', version: '0.3.0' })
    expect(parseUpdaterSource('@werden-science/dsh-science@0.3.0')).toMatchObject({ kind: 'registry', version: '0.3.0' })
    expect(parseUpdaterSource('^0.2.0')).toMatchObject({ kind: 'registry', version: '0.2.0' })
    expect(parseUpdaterSource('npm:@werden-science/dsh-science@0.2.0')).toMatchObject({ kind: 'registry', version: '0.2.0' })
    expect(updaterSpecsMatch('0.3.0', registryInstallSpec('0.3.0'))).toBe(true)
    expect(updaterSpecsMatch('github:YangAeronautics/Werden-Science#v0.3.0', 'github:YangAeronautics/Werden-Science#v0.3.0')).toBe(true)
    expect(updaterSpecsMatch('0.2.0', registryInstallSpec('0.3.0'))).toBe(false)
  })

  it('treats the official GitHub tag archive and OBS bundle mirror as updatable tag sources', () => {
    const archive = 'https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v0.3.0.tar.gz'
    expect(githubArchiveSpec('v0.3.0')).toBe(archive)
    expect(parseUpdaterSource(archive)).toEqual({ kind: 'tag', raw: archive, tag: 'v0.3.0', version: '0.3.0', spec: archive })
    expect(parseUpdaterSource('https://github.com/yangaeronautics/werden-science/archive/refs/tags/v0.3.0.tar.gz').spec).toBe(archive)
    expect(updaterTagForm(archive)).toBe('archive')
    expect(updaterTagForm('github:YangAeronautics/Werden-Science#v0.3.0')).toBe('git')
    expect(updaterSpecsMatch(archive, 'github:YangAeronautics/Werden-Science#v0.3.0')).toBe(true)
    expect(repairInstallSpec(archive, '0.3.0')).toBe(archive)
    expect(repairInstallSpec('github:YangAeronautics/Werden-Science#v0.3.0', '0.3.0', { gitAvailable: false })).toBe(archive)
    expect(isSafeRecoverySpec(archive)).toBe(true)
    expect(updaterAddSpec('@werden-science/dsh-science', archive)).toBe(`@werden-science/dsh-science@${archive}`)
    expect(updaterAddSpec('@werden-science/dsh-science', 'github:YangAeronautics/Werden-Science#v0.3.0')).toBe('github:YangAeronautics/Werden-Science#v0.3.0')

    const obs = obsBundleSpec('0.3.0')
    expect(parseUpdaterSource(obs)).toEqual({ kind: 'tag', raw: obs, tag: 'v0.3.0', version: '0.3.0', spec: obs })
    expect(updaterTagForm(obs)).toBe('obs')
    expect(isSafeRecoverySpec(obs)).toBe(true)

    expect(parseUpdaterSource('https://github.com/OtherOrg/Fork/archive/refs/tags/v0.3.0.tar.gz').kind).toBe('other-repo')
    expect(parseUpdaterSource('https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v0.1.0-r5.tar.gz').kind).toBe('legacy-commit')
    expect(parseUpdaterSource(`${archive}?x=1`).kind).toBe('local')
    expect(parseUpdaterSource(archive.replace('https:', 'http:')).kind).toBe('local')
    expect(parseUpdaterSource(obs.replace('bundle-0.3.0', 'bundle-0.4.0')).kind).toBe('local')
    expect(isSafeRecoverySpec('https://example.com/bundle.tgz')).toBe(false)
  })

  it('rewrites a bare npm profile version into an official recovery spec and rejects the bare version as a CLI argument', () => {
    expect(repairInstallSpec('0.2.0', '0.2.0')).toBe('@werden-science/dsh-science@0.2.0')
    expect(isSafeRecoverySpec('0.2.0')).toBe(false)
    expect(isSafeRecoverySpec('@werden-science/dsh-science@0.2.0')).toBe(true)
    expect(isSafeRecoverySpec('github:YangAeronautics/Werden-Science#v0.2.0')).toBe(true)
  })
})

describe('updater release discovery', () => {
  it('Stable: falls back to release listing when latest is a legacy v0.1.0-r5 tag and picks the highest legal stable', async () => {
    const { fetchImpl, urls } = fakeFetch({
      latest: () => json(release('v0.1.0-r5', { prerelease: false })),
      releases: () =>
        json([
          release('v0.3.0', { draft: true }),
          release('v0.3.0-next.20261226'),
          release('v0.2.1', { name: 'Fix <script>alert(1)</script><b>bug</b>', body: 'Hello <script>evil()</script><b>world</b>\u0000' }),
          release('v0.2.0', { html_url: 'https://evil.example/releases/tag/v0.2.0' }),
          release('v0.1.9-r5'),
        ]),
      manifest: () => json(manifest('0.2.1', '>=0.3.0-rc.3 <0.4.0-0')),
    })
    const candidate = await discoverUpdaterRelease({ ...base, fetchImpl, channel: 'stable', currentVersion: '0.1.0' })
    expect(candidate).toMatchObject({
      version: '0.2.1',
      tag: 'v0.2.1',
      spec: 'github:YangAeronautics/Werden-Science#v0.2.1',
      channel: 'stable',
      title: 'Fix bug',
      notes: 'Hello world',
      requiredDshRange: '>=0.3.0-rc.3 <0.4.0-0',
      prerelease: false,
    })
    expect(urls.some(url => url.endsWith('/releases/latest'))).toBe(true)
    expect(urls.some(url => url.includes('/releases?per_page=100'))).toBe(true)
  })

  it('Stable: uses a valid /releases/latest stable directly and never accepts a prerelease', async () => {
    const direct = fakeFetch({
      latest: () => json(release('v0.2.0')),
      manifest: () => json(manifest('0.2.0')),
    })
    const candidate = await discoverUpdaterRelease({ ...base, fetchImpl: direct.fetchImpl, channel: 'stable', currentVersion: '0.1.0' })
    expect(candidate).toMatchObject({ version: '0.2.0', tag: 'v0.2.0', prerelease: false })
    expect(direct.urls.some(url => url.includes('/releases?'))).toBe(false)

    const prereleaseLatest = fakeFetch({
      latest: () => json(release('v0.2.0-next.20261225', { prerelease: true })),
      releases: () => json([release('v0.2.0-next.20261226'), release('v0.1.0-r5', { prerelease: false })]),
    })
    expect(
      await discoverUpdaterRelease({ ...base, fetchImpl: prereleaseLatest.fetchImpl, channel: 'stable', currentVersion: '0.1.0' }),
    ).toBeNull()
  })

  it('Stable: refuses downgrade and supports Next -> stable promotion only when stable is higher', async () => {
    const promote = fakeFetch({
      latest: () => json(release('v0.2.0')),
      manifest: () => json(manifest('0.2.0')),
    })
    expect(
      await discoverUpdaterRelease({ ...base, fetchImpl: promote.fetchImpl, channel: 'stable', currentVersion: '0.2.0-next.20261225' }),
    ).toMatchObject({ version: '0.2.0', channel: 'stable' })
    expect(
      await discoverUpdaterRelease({ ...base, fetchImpl: promote.fetchImpl, channel: 'stable', currentVersion: '0.2.0' }),
    ).toBeNull()
    expect(
      await discoverUpdaterRelease({ ...base, fetchImpl: promote.fetchImpl, channel: 'stable', currentVersion: '0.3.0' }),
    ).toBeNull()
  })

  it('Next: lists releases, skips drafts and legacy tags, accepts Next and stable, and picks the highest SemVer', async () => {
    const { fetchImpl, urls } = fakeFetch({
      releases: () =>
        json([
          release('v0.4.0', { draft: true }),
          release('v0.3.0-next.20261227', { prerelease: true }),
          release('v0.3.0-next.20261226.2', { prerelease: true }),
          release('v0.2.0', { prerelease: false }),
          release('v0.1.0-r5', { prerelease: false }),
          release('v0.1.9'),
        ]),
      manifest: () => json(manifest('0.3.0-next.20261227', '>=0.3.0-rc.1 <0.4.0-0')),
    })
    const candidate = await discoverUpdaterRelease({ ...base, fetchImpl, channel: 'next', currentVersion: '0.2.0' })
    expect(candidate).toMatchObject({
      version: '0.3.0-next.20261227',
      tag: 'v0.3.0-next.20261227',
      spec: 'github:YangAeronautics/Werden-Science#v0.3.0-next.20261227',
      channel: 'next',
      prerelease: true,
    })
    expect(urls.some(url => url.endsWith('/releases/latest'))).toBe(false)

    const promotion = fakeFetch({
      releases: () => json([release('v0.2.0-next.20261225', { prerelease: true }), release('v0.2.0', { prerelease: false })]),
      manifest: () => json(manifest('0.2.0')),
    })
    await expect(
      discoverUpdaterRelease({ ...base, fetchImpl: promotion.fetchImpl, channel: 'next', currentVersion: '0.2.0-next.20261225' }),
    ).resolves.toMatchObject({ version: '0.2.0', prerelease: false })
  })

  it('Next: current newer than all eligible releases returns null (no downgrade)', async () => {
    const { fetchImpl } = fakeFetch({
      releases: () => json([release('v0.2.0-next.20261225', { prerelease: true })]),
    })
    await expect(
      discoverUpdaterRelease({ ...base, fetchImpl, channel: 'next', currentVersion: '0.2.0-next.20261226' }),
    ).resolves.toBeNull()
  })

  it('rejects target manifests whose name/version/engines.dsh disagree with the tag', async () => {
    for (const bad of [manifest('9.9.9'), manifest('0.2.0', 'not a range'), manifest('0.2.0', '>=0.3.0-rc.1', 'wrong-name'), { version: '0.2.0' }]) {
      const { fetchImpl } = fakeFetch({
        latest: () => json(release('v0.2.0')),
        manifest: () => json(bad),
      })
      await expect(
        discoverUpdaterRelease({ ...base, fetchImpl, channel: 'stable', currentVersion: '0.1.0' }),
      ).rejects.toMatchObject({ code: 'TARGET_MANIFEST_INVALID' })
    }
  })

  it('maps rate limits, network failures, timeouts and invalid JSON to discovery errors (never "up to date")', async () => {
    const rate = fakeFetch({ latest: () => json({ message: 'rate' }, 403) })
    await expect(
      discoverUpdaterRelease({ ...base, fetchImpl: rate.fetchImpl, channel: 'stable', currentVersion: '0.1.0' }),
    ).rejects.toMatchObject({ code: 'ALL_SOURCES_UNAVAILABLE' })

    const network = vi.fn(async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch
    await expect(
      discoverUpdaterRelease({ ...base, fetchImpl: network, channel: 'stable', currentVersion: '0.1.0' }),
    ).rejects.toMatchObject({ code: 'ALL_SOURCES_UNAVAILABLE' })

    const hang = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
    })) as unknown as typeof fetch
    await expect(
      discoverUpdaterRelease({ ...base, timeoutMs: 20, fetchImpl: hang, channel: 'stable', currentVersion: '0.1.0' }),
    ).rejects.toMatchObject({ code: 'ALL_SOURCES_UNAVAILABLE' })

    const invalidJson = vi.fn(async () => new Response('not-json', { status: 200 })) as unknown as typeof fetch
    await expect(
      discoverUpdaterRelease({ ...base, fetchImpl: invalidJson, channel: 'stable', currentVersion: '0.1.0' }),
    ).rejects.toBeInstanceOf(UpdaterDiscoveryError)

    const cancelled = new AbortController()
    cancelled.abort()
    await expect(
      discoverUpdaterRelease({ ...base, fetchImpl: network, channel: 'stable', currentVersion: '0.1.0', signal: cancelled.signal }),
    ).rejects.toMatchObject({ code: 'UPDATE_CHECK_CANCELLED' })
  })

  it('rejects an invalid current version before contacting GitHub', async () => {
    const { fetchImpl, urls } = fakeFetch({})
    await expect(
      discoverUpdaterRelease({ ...base, fetchImpl, channel: 'stable', currentVersion: '0.1.0-r5' }),
    ).rejects.toMatchObject({ code: 'CURRENT_VERSION_INVALID' })
    expect(urls).toHaveLength(0)
  })

  it('sanitizes remote release text to bounded plain text', () => {
    const sanitized = sanitizeReleaseText('A <script>evil()</script><b>bold</b>\u0000\r\n\r\n\r\nB', 1000)
    expect(sanitized).toBe('A bold\n\nB')
    expect(sanitizeReleaseText('x'.repeat(5000), 4000).length).toBe(4000)
    expect(sanitizeReleaseText(null, 100)).toBe('')
    expect(sanitizeReleaseText('engines.dsh: ">=0.3.0-rc.1 <0.4.0-0"', 200)).toContain('<0.4.0-0')
    expect(sanitizeReleaseText('dsh plugin --profile <你的 Web profile> add', 200)).toContain('<你的 Web profile>')
  })
})

describe('updater target manifest: source tree and prebuilt distribution root', () => {
  const tag = 'v0.2.0'
  const sourceUrl = `${RAW}/YangAeronautics/Werden-Science/v0.2.0/packages/bundle/science/package.json`
  const rootUrl = `${RAW}/YangAeronautics/Werden-Science/v0.2.0/package.json`

  function prebuiltRoot(overrides: Record<string, unknown> = {}) {
    return {
      ...manifest('0.2.0', '>=0.3.0-rc.3 <0.4.0-0'),
      dependencies: { '@werden-science/dsh-llm': '0.1.0' },
      bundleDependencies: ['@werden-science/dsh-llm'],
      files: ['lib/index.js', 'cordis.patch.yml', 'node_modules'],
      os: ['win32'],
      cpu: ['x64'],
      ...overrides,
    }
  }

  function fetchFor(primary: unknown, root: unknown) {
    const urls: string[] = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      urls.push(url)
      if (url.endsWith('/releases/latest')) return json(release(tag))
      if (url === sourceUrl) {
        if (primary === 'missing') return json({ message: 'Not Found' }, 404)
        if (primary === 'error') return json({ message: 'server error' }, 500)
        return json(primary)
      }
      if (url === rootUrl) {
        if (root === 'missing') return json({ message: 'Not Found' }, 404)
        if (root === 'error') return json({ message: 'server error' }, 500)
        return json(root)
      }
      if (url.startsWith(`${NPM}/`) || url === OBS || url.includes('obs.test/')) {
        return json({ message: 'Not Found' }, 404)
      }
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch
    return { fetchImpl, urls }
  }

  it('source-tree layout: prefers packages/bundle/science/package.json and validates its manifest', async () => {
    const { fetchImpl, urls } = fetchFor(
      manifest('0.2.0', '>=0.3.0-rc.1 <0.4.0-0'),
      prebuiltRoot({ engines: { dsh: '>=0.3.0-rc.4 <0.4.0-0' } }),
    )
    const candidate = await discoverUpdaterRelease({ ...base, fetchImpl, channel: 'stable', currentVersion: '0.1.0' })
    expect(candidate).toMatchObject({ version: '0.2.0', requiredDshRange: '>=0.3.0-rc.1 <0.4.0-0' })
    expect(urls).toContain(sourceUrl)
    expect(urls).not.toContain(rootUrl)

    // An exports-only bundle manifest (no main) is still a valid entry manifest.
    const exportsOnly = fetchFor(
      { ...manifest('0.2.0'), main: undefined, exports: { '.': { default: './lib/index.js' } } },
      'error',
    )
    await expect(
      discoverUpdaterRelease({ ...base, fetchImpl: exportsOnly.fetchImpl, channel: 'stable', currentVersion: '0.1.0' }),
    ).resolves.toMatchObject({ version: '0.2.0' })
  })

  it('prebuilt distribution tree: falls back to the repository root package.json when the source bundle path is missing', async () => {
    const { fetchImpl, urls } = fetchFor('missing', prebuiltRoot())
    const candidate = await discoverUpdaterRelease({ ...base, fetchImpl, channel: 'stable', currentVersion: '0.1.0' })
    expect(candidate).toMatchObject({
      version: '0.2.0',
      tag: 'v0.2.0',
      requiredDshRange: '>=0.3.0-rc.3 <0.4.0-0',
      spec: 'github:YangAeronautics/Werden-Science#v0.2.0',
    })
    expect(urls).toContain(sourceUrl)
    expect(urls).toContain(rootUrl)
    expect(urls.indexOf(rootUrl)).toBeGreaterThan(urls.indexOf(sourceUrl))
  })

  it('fails with TARGET_MANIFEST_UNAVAILABLE when both source-tree and prebuilt root manifests are missing', async () => {
    const { fetchImpl, urls } = fetchFor('missing', 'missing')
    await expect(
      discoverUpdaterRelease({ ...base, fetchImpl, channel: 'stable', currentVersion: '0.1.0' }),
    ).rejects.toMatchObject({ code: 'TARGET_MANIFEST_UNAVAILABLE' })
    expect(urls).toContain(sourceUrl)
    expect(urls).toContain(rootUrl)
  })

  it('rejects invalid source-tree manifests without silently falling back to the root package.json', async () => {
    const invalid = [
      ['missing engines.dsh', { ...manifest('0.2.0'), engines: {} }],
      ['invalid engines.dsh range', manifest('0.2.0', 'not a range')],
      ['workspace root name', manifest('0.2.0', '>=0.3.0-rc.1 <0.4.0-0', 'werden-science')],
      ['wrong package name', manifest('0.2.0', '>=0.3.0-rc.1 <0.4.0-0', '@werden-science/other')],
      ['version mismatch', manifest('0.2.1')],
      ['private workspace manifest', { ...manifest('0.2.0'), private: true }],
      ['missing dsh.bundle', { ...manifest('0.2.0'), dsh: undefined }],
      ['missing dsh.bundle.patch', { ...manifest('0.2.0'), dsh: { bundle: {} } }],
      ['unsafe dsh.bundle.patch', { ...manifest('0.2.0'), dsh: { bundle: { patch: '../cordis.patch.yml' } } }],
      ['missing entry main/exports', { ...manifest('0.2.0'), main: undefined }],
      ['unsafe entry main', { ...manifest('0.2.0'), main: '../lib/index.js' }],
      ['non-object manifest', ['not', 'a', 'manifest']],
    ] as const
    for (const [name, primary] of invalid) {
      const { fetchImpl, urls } = fetchFor(primary, prebuiltRoot())
      await expect(
        discoverUpdaterRelease({ ...base, fetchImpl, channel: 'stable', currentVersion: '0.1.0' }),
        name,
      ).rejects.toMatchObject({ code: 'TARGET_MANIFEST_INVALID' })
      expect(urls, name).not.toContain(rootUrl)
    }
  })

  it('rejects invalid prebuilt-root manifests (wrong name/version/missing fields/unsafe paths)', async () => {
    const invalid = [
      ['workspace root package.json', { name: 'werden-science', version: '0.2.0', private: true, engines: { dsh: '>=0.3.0-rc.1 <0.4.0-0' } }],
      ['wrong package name', prebuiltRoot({ name: '@werden-science/other' })],
      ['version mismatch', prebuiltRoot({ version: '0.2.1' })],
      ['private manifest', prebuiltRoot({ private: true })],
      ['missing engines.dsh', prebuiltRoot({ engines: {} })],
      ['invalid engines.dsh', prebuiltRoot({ engines: { dsh: 'not a range' } })],
      ['missing dsh.bundle', prebuiltRoot({ dsh: undefined })],
      ['missing dsh.bundle.patch', prebuiltRoot({ dsh: { bundle: {} } })],
      ['unsafe dsh.bundle.patch', prebuiltRoot({ dsh: { bundle: { patch: '/etc/passwd' } } })],
      ['missing entry main/exports', prebuiltRoot({ main: undefined })],
      ['unsafe entry main', prebuiltRoot({ main: 'lib\\index.js' })],
      ['non-object manifest', 'not-a-manifest'],
    ] as const
    for (const [name, root] of invalid) {
      const { fetchImpl, urls } = fetchFor('missing', root)
      await expect(
        discoverUpdaterRelease({ ...base, fetchImpl, channel: 'stable', currentVersion: '0.1.0' }),
        name,
      ).rejects.toMatchObject({ code: 'TARGET_MANIFEST_INVALID' })
      expect(urls, name).toContain(sourceUrl)
      expect(urls, name).toContain(rootUrl)
    }
  })

  it('does not fall back to root package.json when the source-tree request fails with a non-404 error', async () => {
    const { fetchImpl, urls } = fetchFor('error', prebuiltRoot())
    await expect(
      discoverUpdaterRelease({ ...base, fetchImpl, channel: 'stable', currentVersion: '0.1.0' }),
    ).rejects.toMatchObject({ code: 'GITHUB_HTTP_ERROR' })
    expect(urls).toContain(sourceUrl)
    expect(urls).not.toContain(rootUrl)
  })
})

describe('updater DSH compatibility preflight', () => {
  it('passes verified DSH and allows declared-but-unverified DSH with the strategy B notice', () => {
    expect(checkUpdaterCompatibility('0.3.0-rc.4', { requiredDshRange: '>=0.3.0-rc.1 <0.4.0-0' })).toMatchObject({
      status: 'compatible',
      currentDsh: '0.3.0-rc.4',
      minimumDsh: '0.3.0-rc.1',
    })
    expect(checkUpdaterCompatibility('0.3.0-rc.5', { requiredDshRange: '>=0.3.0-rc.1 <0.4.0-0' })).toMatchObject({
      status: 'compatible',
      currentDsh: '0.3.0-rc.5',
    })
    const unverified = checkUpdaterCompatibility('0.3.0', { requiredDshRange: '>=0.3.0-rc.1 <0.4.0-0' })
    expect(unverified).toMatchObject({
      status: 'compatible-unverified',
      currentDsh: '0.3.0',
      requiredDshRange: '>=0.3.0-rc.1 <0.4.0-0',
    })
    expect(unverified.message).toContain('当前 DSH 版本尚未经过我们验证')
  })

  it('refuses when the target requires a higher DSH and gives current/required/upgrade guidance', () => {
    const result = checkUpdaterCompatibility('0.3.0-rc.2', { requiredDshRange: '>=0.3.0-rc.3 <0.4.0-0' })
    expect(result).toMatchObject({
      status: 'needs-dsh',
      currentDsh: '0.3.0-rc.2',
      requiredDshRange: '>=0.3.0-rc.3 <0.4.0-0',
      minimumDsh: '0.3.0-rc.3',
    })
    expect(result.message).toContain('需要先升级 DeepSeek Harness')
    expect(result.message).toContain('0.3.0-rc.2')
    expect(result.message).toContain('>=0.3.0-rc.3 <0.4.0-0')
    expect(result.upgradeMethod).toContain('升级')
  })

  it('distinguishes hosts above/outside the target range from hosts that need upgrading', () => {
    const tooNew = checkUpdaterCompatibility('0.4.0-alpha.3', { requiredDshRange: '>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1' })
    expect(tooNew.status).toBe('incompatible-dsh')
    expect(tooNew.message).not.toContain('需要先升级 DeepSeek Harness')
    expect(tooNew.upgradeMethod).toBeTruthy()
  })

  it('refuses unknown current DSH and invalid target ranges', () => {
    expect(checkUpdaterCompatibility(null, { requiredDshRange: '>=0.3.0-rc.1 <0.4.0-0' }).status).toBe('unknown')
    expect(checkUpdaterCompatibility('not-semver', { requiredDshRange: '>=0.3.0-rc.1 <0.4.0-0' }).status).toBe('unknown')
    expect(checkUpdaterCompatibility('0.3.0-rc.4', { requiredDshRange: 'not a range' }).status).toBe('invalid-target')
    expect(checkUpdaterCompatibility('0.3.0-rc.4', { requiredDshRange: '' }).status).toBe('invalid-target')
  })
})

describe('multi-source stable discovery and download', () => {
  it('falls back to npm when GitHub is unavailable and still uses GitHub notes when the tag body can be fetched', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/releases/latest') || url.includes('/releases?')) return json({ message: 'rate' }, 403)
      if (url === `${NPM}/@werden-science%2fdsh-science/latest`) {
        return json({ version: '0.2.0', engines: { dsh: '>=0.3.0-rc.1 <0.4.0-0' } })
      }
      if (url.endsWith('/releases/tags/v0.2.0')) return json(release('v0.2.0', { body: 'GitHub notes for 0.2.0' }))
      if (url.includes('/raw.test/')) return json(manifest('0.2.0'))
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch
    const latest = await discoverLatestStableRelease({ ...base, fetchImpl, channel: 'stable', currentVersion: '0.1.0' })
    expect(latest).toMatchObject({
      version: '0.2.0',
      discoverySource: 'npm',
      notes: 'GitHub notes for 0.2.0',
      notesAvailable: true,
    })
  })

  it('keeps the discovered version and marks notes unavailable when GitHub body cannot be fetched', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('api.github.test')) return json({ message: 'rate' }, 403)
      if (url === `${NPM}/@werden-science%2fdsh-science/latest`) {
        return json({ version: '0.2.0', engines: { dsh: '>=0.3.0-rc.1 <0.4.0-0' } })
      }
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch
    const latest = await discoverLatestStableRelease({ ...base, fetchImpl, channel: 'stable', currentVersion: '0.1.0' })
    expect(latest).toMatchObject({
      version: '0.2.0',
      discoverySource: 'npm',
      notes: RELEASE_NOTES_UNAVAILABLE,
      notesAvailable: false,
    })
  })

  it('does not treat a later source failure as up to date after GitHub had no legal Stable', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/releases/latest')) return json(release('v0.1.0-r5', { prerelease: false }))
      if (url.includes('/releases?')) return json([release('v0.1.0-r5', { prerelease: false })])
      if (url.includes('registry.npm.test')) throw new TypeError('fetch failed')
      if (url === OBS) return json({ message: 'Not Found' }, 404)
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch
    await expect(
      discoverLatestStableRelease({ ...base, fetchImpl, channel: 'stable', currentVersion: '0.1.0' }),
    ).rejects.toMatchObject({ code: 'ALL_SOURCES_UNAVAILABLE' })
  })

  it('does not reject a GitHub Stable update just because npm latest is a different version', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/releases/latest')) return json(release('v0.2.0'))
      if (url.includes('/raw.test/')) return json({ message: 'Not Found' }, 404)
      if (url === `${NPM}/@werden-science%2fdsh-science/latest`) {
        return json({ version: '0.3.0', engines: { dsh: '>=0.3.0-rc.1 <0.4.0-0' } })
      }
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch
    await expect(
      discoverUpdaterRelease({ ...base, fetchImpl, channel: 'stable', currentVersion: '0.1.0' }),
    ).rejects.toMatchObject({ code: 'TARGET_MANIFEST_UNAVAILABLE' })
  })

  it('prefers the install origin and refuses a mismatched download version', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/releases/tags/v0.2.0')) return json(release('v0.2.0'))
      if (url === `${NPM}/@werden-science%2fdsh-science/0.2.0`) return json({ name: '@werden-science/dsh-science', version: '0.2.0' })
      if (url === OBS) return json({ pluginVersion: '0.2.0', latestUrl: 'https://obs.test/setup.exe' })
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch
    await expect(resolveInstallArtifact({
      ...base,
      fetchImpl,
      channel: 'stable',
      currentVersion: '0.1.0',
      version: '0.2.0',
      tag: 'v0.2.0',
      sourceKind: 'registry',
    })).resolves.toMatchObject({ source: 'npm', spec: '@werden-science/dsh-science@0.2.0' })
    await expect(resolveInstallArtifact({
      ...base,
      fetchImpl,
      channel: 'stable',
      currentVersion: '0.1.0',
      version: '0.2.0',
      tag: 'v0.2.0',
      sourceKind: 'tag',
    })).resolves.toMatchObject({ source: 'github', spec: 'github:YangAeronautics/Werden-Science#v0.2.0' })

    const mismatch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/releases/tags/v0.2.0')) return json(release('v0.3.0'))
      if (url === `${NPM}/@werden-science%2fdsh-science/0.2.0`) return json({ version: '0.3.0' })
      if (url === OBS) return json({ pluginVersion: '0.3.0' })
      if (url.includes('installer-manifest.json')) return json({ pluginVersion: '0.3.0' })
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch
    await expect(resolveInstallArtifact({
      ...base,
      fetchImpl: mismatch,
      channel: 'stable',
      currentVersion: '0.1.0',
      version: '0.2.0',
      tag: 'v0.2.0',
      sourceKind: 'tag',
    })).rejects.toMatchObject({ code: 'RELEASE_VERSION_MISMATCH' })
  })

  it('installs GitHub tags through the archive URL without git and falls back to the OBS plugin mirror', async () => {
    const bundle = {
      name: '@werden-science/dsh-science',
      version: '0.2.0',
      file: 'werden-science-bundle-0.2.0.tgz',
      sha256: 'a'.repeat(64),
      dsh: '>=0.3.0-rc.1 <0.4.0-0',
    }
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/releases/tags/v0.2.0')) return json(release('v0.2.0'))
      if (url === 'https://obs.test/plugins/0.2.0/plugin-bundle.json') return json(bundle)
      return json({ message: 'Not Found' }, 404)
    }) as unknown as typeof fetch
    const request = { ...base, fetchImpl, channel: 'stable' as const, currentVersion: '0.1.0', version: '0.2.0', tag: 'v0.2.0', sourceKind: 'tag' as const }
    await expect(resolveInstallArtifact({ ...request, gitAvailable: false })).resolves.toMatchObject({
      source: 'github',
      spec: githubArchiveSpec('v0.2.0'),
    })
    await expect(resolveInstallArtifact({ ...request, gitAvailable: true, currentSource: githubArchiveSpec('v0.1.0') })).resolves.toMatchObject({
      spec: githubArchiveSpec('v0.2.0'),
    })
    await expect(resolveInstallArtifact({ ...request, exclude: ['github'] })).resolves.toMatchObject({
      source: 'obs',
      spec: obsBundleSpec('0.2.0'),
    })
    await expect(resolveInstallArtifact({ ...request, currentSource: obsBundleSpec('0.1.0') })).resolves.toMatchObject({ source: 'obs' })

    const rateLimited = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith(API)) return json({ message: 'rate' }, 403)
      if (url.includes('/raw.test/')) return json(manifest('0.2.0'))
      return json({ message: 'Not Found' }, 404)
    }) as unknown as typeof fetch
    await expect(resolveInstallArtifact({ ...request, fetchImpl: rateLimited, gitAvailable: false })).resolves.toMatchObject({
      source: 'github',
      spec: githubArchiveSpec('v0.2.0'),
    })

    const wrongMirror = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/plugin-bundle.json')) return json({ ...bundle, version: '0.3.0' })
      return json({ message: 'Not Found' }, 404)
    }) as unknown as typeof fetch
    await expect(resolveInstallArtifact({ ...request, fetchImpl: wrongMirror })).rejects.toMatchObject({ code: 'RELEASE_VERSION_MISMATCH' })
  })

  it('discovers a newer OBS Stable over a lagging npm latest and reads its DSH range from the mirror', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith(API) || url.startsWith(RAW)) throw new TypeError('fetch failed')
      if (url.startsWith(`${NPM}/`)) return json({ name: '@werden-science/dsh-science', version: '0.2.0', engines: { dsh: '>=0.3.0-rc.1 <0.4.0-0' } })
      if (url === OBS) return json({ pluginVersion: '0.3.0', latestUrl: 'https://obs.test/setup.exe' })
      if (url === 'https://obs.test/plugins/0.3.0/plugin-bundle.json') {
        return json({
          name: '@werden-science/dsh-science',
          version: '0.3.0',
          file: 'werden-science-bundle-0.3.0.tgz',
          sha256: 'b'.repeat(64),
          dsh: '>=0.3.0-rc.1 <0.4.0-0',
        })
      }
      return json({ message: 'Not Found' }, 404)
    }) as unknown as typeof fetch
    await expect(discoverUpdaterRelease({ ...base, fetchImpl, channel: 'stable', currentVersion: '0.2.0' })).resolves.toMatchObject({
      version: '0.3.0',
      discoverySource: 'obs',
      requiredDshRange: '>=0.3.0-rc.1 <0.4.0-0',
      notesAvailable: false,
    })
  })
})

describe('updater candidate eligibility helper', () => {
  it('keeps stable and next channel rules distinct', () => {
    expect(isCandidateEligible('0.1.0', '0.2.0-next.20261225', 'stable')).toBe(false)
    expect(isCandidateEligible('0.1.0', '0.2.0-next.20261225', 'next')).toBe(true)
    expect(isCandidateEligible('0.1.0', '0.1.0', 'next')).toBe(false)
    expect(UPDATER_REPOSITORY_OWNER).toBe('YangAeronautics')
    expect(UPDATER_REPOSITORY_NAME).toBe('Werden-Science')
  })
})
