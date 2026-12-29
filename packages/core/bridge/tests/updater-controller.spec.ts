import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  UPDATER_PACKAGE_NAME,
  UPDATER_SPEC_PREFIX,
  githubArchiveSpec,
  obsBundleSpec,
} from '../src/updater-model.ts'
import {
  UpdaterController,
  UpdaterRequestError,
  createContextUpdaterController,
  detectGitAvailable,
  handleUpdaterRoute,
  type UpdaterControllerOptions,
} from '../src/updater.ts'
import {
  readUpdaterJournal,
  type UpdaterOperations,
  type UpdaterPluginManager,
  type UpdaterPnpmResult,
  type UpdaterProfileInfo,
} from '../src/updater-transaction.ts'

const API = 'https://api.github.test'
const RAW = 'https://raw.test'
const PKG_DIR = `node_modules/${UPDATER_PACKAGE_NAME}`
const OLD_TAG = 'v0.1.0'
const OLD_TAG_SPEC = `${UPDATER_SPEC_PREFIX}${OLD_TAG}`
const LEGACY_SPEC = `${UPDATER_SPEC_PREFIX}def56ed3a5586e0cc363acd0f506e41ed30524ae`
const NEW_SPEC = `${UPDATER_SPEC_PREFIX}v0.2.0`
const named = (spec: string) => `${UPDATER_PACKAGE_NAME}@${spec}`

const tempDirs: string[] = []
afterEach(async () => {
  vi.useRealTimers()
  while (tempDirs.length > 0) await rm(tempDirs.pop()!, { recursive: true, force: true })
})

function release(tag: string, extra: Record<string, unknown> = {}) {
  return {
    tag_name: tag,
    name: tag,
    body: `Release notes for ${tag}`,
    draft: false,
    prerelease: tag.includes('-next.'),
    published_at: '2026-12-25T00:00:00Z',
    html_url: `https://github.com/YangAeronautics/Werden-Science/releases/tag/${tag}`,
    ...extra,
  }
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
}

function manifestFor(version: string, enginesDsh = '>=0.3.0-rc.1 <0.4.0-0') {
  return {
    name: UPDATER_PACKAGE_NAME,
    version,
    main: 'lib/index.js',
    engines: { dsh: enginesDsh },
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  }
}

interface RunCall {
  args: readonly string[]
  options: { expected: { name: string; version: string }; activateNewBundles: boolean }
}

async function makeFixture(options: {
  version?: string
  source?: string
  dshVersion?: string | null
  latest?: unknown
  releases?: unknown[]
  manifests?: Record<string, unknown>
  manager?: boolean
  stateDir?: string | null
  profile?: UpdaterProfileInfo | null
  runImpl?: (call: RunCall, index: number, signal: AbortSignal | undefined) => Promise<UpdaterPnpmResult>
  loadOperations?: UpdaterControllerOptions['loadOperations']
  autoCheck?: boolean
  autoCheckDelayMs?: number
  cacheTtlMs?: number
  disposeDrainMs?: number
  npmAvailable?: boolean
  holdNpmProbe?: Promise<void>
  gitAvailable?: boolean
  obsBundleVersion?: string
} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'werden-updater-ctl-'))
  tempDirs.push(root)
  const profileDir = join(root, 'profile')
  const stateDir = options.stateDir !== undefined ? options.stateDir : join(root, 'state')
  await mkdir(join(profileDir, PKG_DIR, 'lib'), { recursive: true })
  await writeFile(join(profileDir, PKG_DIR, 'cordis.patch.yml'), 'plugins: old\n', 'utf8')
  const version = options.version ?? '0.1.0'
  const source = options.source ?? OLD_TAG_SPEC
  const pluginManager = {
    row: { name: UPDATER_PACKAGE_NAME, version, source },
    async listBundles() {
      return [{ ...pluginManager.row }]
    },
  }
  let latest: unknown = options.latest
  let releases: unknown[] = options.releases ?? []
  const manifests: Record<string, unknown> = {
    [OLD_TAG]: manifestFor('0.1.0'),
    'v0.2.0': manifestFor('0.2.0'),
    ...(options.manifests ?? {}),
  }
  const fetchUrls: string[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input)
    fetchUrls.push(url)
    if (url.endsWith('/releases/latest')) {
      if (latest === undefined) return json({ message: 'Not Found' }, 404)
      if (latest instanceof Response) return latest
      return json(latest)
    }
    if (url.includes('/releases?')) {
      if (latest instanceof Response && latest.status === 403) return latest
      return json(releases)
    }
    const tagMatch = /\/releases\/tags\/([^/?]+)$/.exec(url)
    if (tagMatch) {
      const tag = decodeURIComponent(tagMatch[1]!)
      const pool = [latest, ...releases].filter((item): item is Record<string, unknown> => item !== null && typeof item === 'object' && !(item instanceof Response))
      const found = pool.find(item => item.tag_name === tag)
      if (found) return json(found)
      if (latest instanceof Response) return latest
      return json({ message: 'Not Found' }, 404)
    }
    const manifestMatch = /\/raw\.test\/YangAeronautics\/Werden-Science\/([^/]+)\/packages\/bundle\/science\/package\.json$/.exec(url)
    if (manifestMatch) {
      const tag = decodeURIComponent(manifestMatch[1]!)
      if (manifests[tag] instanceof Response) return manifests[tag] as Response
      if (manifests[tag] === undefined) return json({ message: 'Not Found' }, 404)
      return json(manifests[tag])
    }
    if (url.startsWith('https://registry.npm.test/')) {
      if (options.holdNpmProbe) await options.holdNpmProbe
      if (_init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      if (options.npmAvailable === false) return json({ error: 'Not found' }, 404)
      const tail = url.split('/').at(-1)
      if (tail === 'latest') {
        const latestVersion = latest !== null && typeof latest === 'object' && !Array.isArray(latest) && typeof (latest as { tag_name?: unknown }).tag_name === 'string'
          ? String((latest as { tag_name: string }).tag_name).replace(/^v/, '')
          : '0.2.0'
        return json({ name: UPDATER_PACKAGE_NAME, version: latestVersion, engines: { dsh: '>=0.3.0-rc.1 <0.4.0-0' } })
      }
      return json({ name: UPDATER_PACKAGE_NAME, version: tail })
    }
    if (options.obsBundleVersion && url === `https://obs.test/plugins/${options.obsBundleVersion}/plugin-bundle.json`) {
      return json({
        name: UPDATER_PACKAGE_NAME,
        version: options.obsBundleVersion,
        file: `werden-science-bundle-${options.obsBundleVersion}.tgz`,
        sha256: 'c'.repeat(64),
        dsh: '>=0.3.0-rc.1 <0.4.0-0',
      })
    }
    if (url === 'https://obs.test/latest.json' || url.includes('obs.test/')) {
      return json({ message: 'Not Found' }, 404)
    }
    throw new Error(`unexpected fetch: ${url}`)
  }) as unknown as typeof fetch

  const runs: RunCall[] = []
  const operations: UpdaterOperations = {
    async withFileLock<T>(_filename: string, operation: () => Promise<T>): Promise<T> {
      return await operation()
    },
    async runProfilePnpm(_context, args, pnpmOptions) {
      const call: RunCall = { args: [...args], options: pnpmOptions }
      runs.push(call)
      if (options.runImpl) return await options.runImpl(call, runs.length, pnpmOptions.signal)
      const spec = args[1]!
      const nextVersion = pnpmOptions.expected.version
      await setInstalled(nextVersion, spec)
      return { exitCode: 0 }
    },
  }
  async function setInstalled(nextVersion: string, spec: string) {
    const row = pluginManager.row
    row.version = nextVersion
    row.source = spec
    await mkdir(join(profileDir, PKG_DIR, 'lib'), { recursive: true })
    await writeFile(join(profileDir, PKG_DIR, 'cordis.patch.yml'), `plugins: ${nextVersion}\n`, 'utf8')
    await writeFile(
      join(profileDir, PKG_DIR, 'package.json'),
      JSON.stringify({ name: UPDATER_PACKAGE_NAME, version: nextVersion, main: 'lib/index.js', dsh: { bundle: { patch: './cordis.patch.yml' } } }),
      'utf8',
    )
    await writeFile(join(profileDir, PKG_DIR, 'lib', 'index.js'), `export const version = "${nextVersion}"\n`, 'utf8')
    const persisted = spec.startsWith(`${UPDATER_PACKAGE_NAME}@`) ? spec.slice(`${UPDATER_PACKAGE_NAME}@`.length) : spec
    await writeFile(join(profileDir, 'package.json'), JSON.stringify({ dependencies: { [UPDATER_PACKAGE_NAME]: persisted } }), 'utf8')
    row.source = persisted
    await writeFile(join(profileDir, 'pnpm-lock.yaml'), `lock ${nextVersion}\n`, 'utf8')
  }
  await setInstalled(version, source)

  const profile: UpdaterProfileInfo = options.profile === undefined
    ? { name: 'web', dir: profileDir, installAnchor: join(root, 'dsh-prefix', 'package.json'), cwd: profileDir, home: join(root, 'dsh-home') }
    : (options.profile as UpdaterProfileInfo)
  const controllerOptions: UpdaterControllerOptions = {
    ...(profile ? { profile } : {}),
    ...(options.manager === false ? {} : { pluginManager: pluginManager as UpdaterPluginManager }),
    stateDir: options.stateDir === undefined ? stateDir : options.stateDir,
    fetchImpl,
    dshVersion: options.dshVersion === undefined ? '0.3.0-rc.4' : options.dshVersion,
    operations,
    loadOperations: options.loadOperations,
    autoCheck: options.autoCheck ?? false,
    autoCheckDelayMs: options.autoCheckDelayMs,
    cacheTtlMs: options.cacheTtlMs ?? 600_000,
    disposeDrainMs: options.disposeDrainMs ?? 50,
    apiBaseUrl: API,
    rawBaseUrl: RAW,
    npmRegistryUrl: 'https://registry.npm.test',
    obsLatestUrl: 'https://obs.test/latest.json',
    requestTimeoutMs: 500,
    gitAvailable: options.gitAvailable ?? true,
  }
  return {
    root,
    profileDir,
    stateDir,
    profile,
    pluginManager,
    operations,
    controllerOptions,
    fetchImpl,
    fetchUrls,
    runs,
    setInstalled,
    setReleases(next: { latest?: unknown; releases?: unknown[] }) {
      if ('latest' in next) latest = next.latest
      if ('releases' in next) releases = next.releases ?? []
    },
    setManifest(tag: string, value: unknown) {
      manifests[tag] = value
    },
    read: (rel: string) => readFile(join(profileDir, ...rel.split('/')), 'utf8'),
  }
}

async function expectRequestError(promise: Promise<unknown>, status: number, code: string) {
  await expect(promise).rejects.toBeInstanceOf(UpdaterRequestError)
  await expect(promise).rejects.toMatchObject({ status, code })
}

describe('UpdaterController status, discovery and channels', () => {
  it('reports current version/source/dsh, discovers the Stable candidate and exposes sanitized notes/channel', async () => {
    const fx = await makeFixture({
      latest: release('v0.2.0', { name: 'v0.2.0', body: 'New <script>bad()</script><b>stuff</b>' }),
    })
    const controller = new UpdaterController(fx.controllerOptions)
    const initial = await controller.getStatus()
    expect(initial).toMatchObject({
      phase: 'idle',
      channel: 'stable',
      defaultChannel: 'stable',
      currentVersion: '0.1.0',
      currentSource: OLD_TAG_SPEC,
      sourceKind: 'tag',
      profileName: 'web',
      candidate: null,
      check: { status: 'never' },
    })
    expect(initial.dsh).toMatchObject({ status: 'verified', version: '0.3.0-rc.4' })
    expect(fx.fetchUrls).toHaveLength(0)

    const checked = await controller.check(true)
    expect(checked.phase).toBe('available')
    expect(checked.channel).toBe('stable')
    expect(checked.candidate).toMatchObject({
      version: '0.2.0',
      tag: 'v0.2.0',
      spec: NEW_SPEC,
      channel: 'stable',
      notes: 'New stuff',
      prerelease: false,
    })
    expect(checked.compatibility).toMatchObject({ status: 'compatible', currentDsh: '0.3.0-rc.4' })
    expect(checked.check).toMatchObject({ status: 'ok', errorCode: null })
    expect(JSON.stringify(checked)).not.toContain('secret')
    expect(fx.fetchUrls.some(url => url.endsWith('/releases/latest'))).toBe(true)
    await controller.dispose()
  })

  it('switches channels, clears the old candidate, persists the channel, forces a new check and never installs prereleases on Stable', async () => {
    const fx = await makeFixture({
      latest: release('v0.2.0'),
      releases: [release('v0.2.0'), release('v0.2.1-next.20261226')],
      manifests: { 'v0.2.1-next.20261226': manifestFor('0.2.1-next.20261226') },
    })
    const controller = new UpdaterController(fx.controllerOptions)
    const stable = await controller.check(true)
    expect(stable.candidate?.version).toBe('0.2.0')

    // New check for Next sees a newer Next prerelease; the channel switch itself forces the discovery.
    const before = fx.fetchUrls.length
    const next = await controller.setChannel('next')
    expect(next.channel).toBe('next')
    expect(next.candidate).toMatchObject({ version: '0.2.1-next.20261226', channel: 'next', prerelease: true })
    expect(next.candidate?.spec).toBe(`${UPDATER_SPEC_PREFIX}v0.2.1-next.20261226`)
    expect(fx.fetchUrls.length).toBeGreaterThan(before)
    expect(JSON.parse(await readFile(join(fx.stateDir, 'state.json'), 'utf8'))).toMatchObject({ channel: 'next' })

    // A fresh controller (next launch) restores the persisted channel before checking.
    const restarted = new UpdaterController({ ...fx.controllerOptions, fetchImpl: fx.fetchImpl })
    expect((await restarted.getStatus()).channel).toBe('next')
    await controller.dispose()
    await restarted.dispose()

    // A Next-installed version has no downgrade to an older stable; Stable reports "暂无可用稳定版".
    const pre = await makeFixture({
      version: '0.2.0-next.20261225',
      source: `${UPDATER_SPEC_PREFIX}v0.2.0-next.20261225`,
      latest: release('v0.1.0'),
      releases: [release('v0.1.0')],
    })
    const preController = new UpdaterController(pre.controllerOptions)
    expect((await preController.getStatus()).defaultChannel).toBe('next')
    const unavailable = await preController.setChannel('stable')
    expect(unavailable).toMatchObject({ phase: 'channel-unavailable', channel: 'stable', candidate: null })
    expect(unavailable.message).toBe('暂无可用稳定版')
    await expectRequestError(preController.install({ channel: 'stable' }), 409, 'NO_STABLE_RELEASE')
    expect(pre.runs).toHaveLength(0)
    await preController.dispose()
  })

  it('Stable promotion from a Next prerelease is allowed when a higher stable release exists', async () => {
    const fx = await makeFixture({
      version: '0.2.0-next.20261225',
      source: `${UPDATER_SPEC_PREFIX}v0.2.0-next.20261225`,
      latest: release('v0.2.0'),
    })
    const controller = new UpdaterController({ ...fx.controllerOptions, dshVersion: '0.3.0-rc.4' })
    const status = await controller.setChannel('stable')
    expect(status.phase).toBe('available')
    expect(status.candidate).toMatchObject({ version: '0.2.0', prerelease: false, channel: 'stable' })
    await controller.dispose()
  })

  it('manual check failures are reported as failures (never up-to-date); auto failures keep previous data but mark check failed', async () => {
    const fx = await makeFixture({ latest: release('v0.2.0'), cacheTtlMs: 0, npmAvailable: false })
    const controller = new UpdaterController(fx.controllerOptions)
    expect((await controller.check(true)).phase).toBe('available')

    fx.setReleases({ latest: json({ message: 'limit' }, 403), releases: [] })
    const autoFailed = await controller.check(false)
    expect(autoFailed.phase).toBe('available')
    expect(autoFailed.candidate?.version).toBe('0.2.0')
    expect(autoFailed.check).toMatchObject({ status: 'failed', errorCode: 'ALL_SOURCES_UNAVAILABLE' })

    const manualFailed = await controller.check(true)
    expect(manualFailed.phase).toBe('idle')
    expect(manualFailed.candidate).toBeNull()
    expect(manualFailed.compatibility).toBeNull()
    expect(manualFailed.check).toMatchObject({ status: 'failed', errorCode: 'ALL_SOURCES_UNAVAILABLE' })
    await expectRequestError(controller.install({}), 409, 'ALL_SOURCES_UNAVAILABLE')
    expect(fx.runs).toHaveLength(0)
    await controller.dispose()
  })

  it('falls back to npm discovery when GitHub is rate-limited, and still uses GitHub notes when the tag can be read', async () => {
    const fx = await makeFixture({ latest: json({ message: 'limit' }, 403), releases: [release('v0.2.0')] })
    const controller = new UpdaterController(fx.controllerOptions)
    const checked = await controller.check(true)
    expect(checked.phase).toBe('available')
    expect(checked.candidate).toMatchObject({ version: '0.2.0', discoverySource: 'npm', notesAvailable: true })
    await controller.dispose()
  })

  it('rejects install before any package operation when the target needs a higher DSH, and exposes current/required/upgrade guidance', async () => {
    const fx = await makeFixture({
      dshVersion: '0.3.0-rc.2',
      latest: release('v0.2.0'),
      manifests: { 'v0.2.0': manifestFor('0.2.0', '>=0.3.0-rc.3 <0.4.0-0') },
    })
    const controller = new UpdaterController(fx.controllerOptions)
    const checked = await controller.check(true)
    expect(checked.phase).toBe('available')
    expect(checked.compatibility).toMatchObject({
      status: 'needs-dsh',
      currentDsh: '0.3.0-rc.2',
      requiredDshRange: '>=0.3.0-rc.3 <0.4.0-0',
      minimumDsh: '0.3.0-rc.3',
    })
    expect(checked.compatibility?.message).toContain('需要先升级 DeepSeek Harness')
    await expectRequestError(controller.install({ expectedVersion: '0.2.0' }), 409, 'DSH_UPDATE_REQUIRED')
    expect(fx.runs).toHaveLength(0)
    const after = await controller.getStatus()
    expect(after.error).toMatchObject({ code: 'DSH_UPDATE_REQUIRED', profileName: 'web', fromVersion: '0.1.0', toVersion: '0.2.0' })
    expect(after.error?.message).toContain('需要先升级 DeepSeek Harness')
    expect(JSON.stringify(after)).not.toContain(fx.profileDir)
    expect(JSON.stringify(after)).not.toContain(fx.stateDir)
    await controller.dispose()
  })

  it('allows declared-but-unverified DSH (0.3.0) with the strategy B notice and completes the update', async () => {
    const fx = await makeFixture({ dshVersion: '0.3.0', latest: release('v0.2.0') })
    const controller = new UpdaterController(fx.controllerOptions)
    const checked = await controller.check(true)
    expect(checked.phase).toBe('available')
    expect(checked.compatibility?.status).toBe('compatible-unverified')
    expect(checked.compatibility?.message).toContain('当前 DSH 版本尚未经过我们验证')
    const started = await controller.install({ expectedVersion: '0.2.0' })
    expect(started.phase).toBe('installing')
    await controller.waitForInstall()
    const done = await controller.getStatus()
    expect(done.phase).toBe('restart-required')
    expect(fx.runs).toHaveLength(1)
    await controller.dispose()
  })

  it('rejects unknown DSH versions and incompatible newer hosts before installing', async () => {
    for (const [dshVersion, expectedCode, expectedStatus] of [
      [null, 'DSH_VERSION_UNKNOWN', 'unknown'],
      ['0.4.0-alpha.3', 'DSH_INCOMPATIBLE', 'incompatible-dsh'],
    ] as const) {
      const fx = await makeFixture({ dshVersion, latest: release('v0.2.0') })
      const controller = new UpdaterController(fx.controllerOptions)
      const checked = await controller.check(true)
      expect(checked.compatibility?.status, String(dshVersion)).toBe(expectedStatus)
      await expectRequestError(controller.install({}), 409, expectedCode)
      expect(fx.runs).toHaveLength(0)
      await controller.dispose()
    }
  })
})

describe('UpdaterController legacy commit migration', () => {
  it('shows migration guidance without a normal update, refuses implicit migration, migrates to a tag source only on explicit confirmation and announces the update once after restart', async () => {
    const fx = await makeFixture({
      source: LEGACY_SPEC,
      latest: release('v0.1.0-r5', { prerelease: false }),
      releases: [release('v0.1.0-r5', { prerelease: false })],
    })
    const controller = new UpdaterController(fx.controllerOptions)
    const legacy = await controller.check(true)
    expect(legacy).toMatchObject({ phase: 'legacy-fixed-source', sourceKind: 'legacy-commit', candidate: null })
    expect(legacy.legacy).toMatchObject({
      sourceSpec: LEGACY_SPEC,
      migrationAvailable: false,
    })
    expect(legacy.legacy?.command).toContain('dsh plugin --profile web add github:YangAeronautics/Werden-Science#')
    await expectRequestError(controller.install({}), 409, 'LEGACY_MIGRATION_REQUIRED')
    await expectRequestError(controller.install({ migration: true }), 409, 'UPDATE_UNAVAILABLE')
    expect(fx.runs).toHaveLength(0)

    fx.setReleases({ latest: release('v0.2.0'), releases: [release('v0.2.0')] })
    const found = await controller.check(true)
    expect(found.phase).toBe('legacy-fixed-source')
    expect(found.legacy?.migrationAvailable).toBe(true)
    expect(found.legacy?.command).toBe(`dsh plugin --profile web add ${NEW_SPEC}`)
    expect(found.candidate?.version).toBe('0.2.0')
    await expectRequestError(controller.install({ expectedVersion: '0.2.0' }), 409, 'LEGACY_MIGRATION_REQUIRED')
    expect(fx.runs).toHaveLength(0)

    const started = await controller.install({ migration: true, expectedVersion: '0.2.0' })
    expect(started.phase).toBe('installing')
    await controller.waitForInstall()
    const done = await controller.getStatus()
    expect(done.phase).toBe('restart-required')
    expect(fx.runs).toHaveLength(1)
    expect(fx.runs[0]?.args).toEqual(['add', NEW_SPEC])
    expect(JSON.parse(await fx.read('package.json')).dependencies[UPDATER_PACKAGE_NAME]).toBe(NEW_SPEC)
    expect(await readUpdaterJournal(fx.stateDir)).toMatchObject({ phase: 'completed', toVersion: '0.2.0' })

    // Simulate a DSH restart with a new controller sharing the persisted DSH_HOME state and upgraded profile.
    const restarted = new UpdaterController({ ...fx.controllerOptions, fetchImpl: fx.fetchImpl })
    const updated = await restarted.getStatus()
    expect(updated).toMatchObject({
      phase: 'updated',
      currentVersion: '0.2.0',
      currentSource: NEW_SPEC,
      sourceKind: 'tag',
      channel: 'stable',
    })
    expect(updated.lastUpdated).toMatchObject({ fromVersion: '0.1.0', toVersion: '0.2.0' })
    expect(updated.message).toContain('已更新到 0.2.0')
    expect(updated.candidate).toBeNull()
    expect(existsSync(join(fx.stateDir, 'journal.json'))).toBe(false)

    const acknowledged = await restarted.acknowledgeUpdated()
    expect(acknowledged.phase).toBe('idle')
    expect(acknowledged.lastUpdated).toBeNull()
    await controller.dispose()
    await restarted.dispose()
  })
})

describe('UpdaterController install flow, cancellation, failure and retry', () => {
  it('returns installing immediately, guards concurrent installs/channel changes/candidate drift, and completes in the background', async () => {
    let releaseRun: (() => void) | null = null
    const fx = await makeFixture({
      latest: release('v0.2.0'),
      runImpl: async (call, _index, _signal) => {
        await new Promise<void>(resolve => {
          releaseRun = resolve
        })
        const spec = call.args[1]!
        await fx.setInstalled(call.options.expected.version, spec)
        return { exitCode: 0 }
      },
    })
    const controller = new UpdaterController(fx.controllerOptions)
    await controller.check(true)
    await expectRequestError(controller.install({ expectedVersion: '9.9.9' }), 409, 'UPDATE_CANDIDATE_CHANGED')
    expect(fx.runs).toHaveLength(0)

    const started = await controller.install({ expectedVersion: '0.2.0' })
    expect(started.phase).toBe('installing')
    expect(started.progress).not.toBeNull()
    await expectRequestError(controller.install({ expectedVersion: '0.2.0' }), 409, 'UPDATE_IN_PROGRESS')
    await expectRequestError(controller.setChannel('next'), 409, 'UPDATE_IN_PROGRESS')
    await expectRequestError(controller.check(true), 409, 'UPDATE_IN_PROGRESS')

    // Wait until the mocked pnpm call is actually in flight and the journal is installing.
    await vi.waitFor(async () => {
      expect(fx.runs).toHaveLength(1)
      expect((await controller.getStatus()).phase).toBe('installing')
    })
    releaseRun!()
    await controller.waitForInstall()
    const done = await controller.getStatus()
    expect(done).toMatchObject({ phase: 'restart-required', error: null, candidate: null, progress: null })
    expect(done.message).toContain('已安装 0.2.0，重启 DSH 后生效')
    expect(fx.runs[0]?.options.expected).toEqual({ name: UPDATER_PACKAGE_NAME, version: '0.2.0' })
    await controller.dispose()
  })

  it('restores the old version on install failure, reports safe diagnostics and keeps retry possible', async () => {
    let failFirst = true
    const fx = await makeFixture({
      latest: release('v0.2.0'),
      runImpl: async (call, index) => {
        if (index === 1 && failFirst) {
          await fx.setInstalled('0.2.0', NEW_SPEC)
          await writeFile(join(fx.profileDir, PKG_DIR, 'lib', 'index.js'), 'broken\n', 'utf8')
          return { exitCode: 1, output: 'C:\\secret\\token.txt token=abc', logPath: 'C:\\secret\\pnpm.log' }
        }
        await fx.setInstalled(call.options.expected.version, call.args[1]!)
        return { exitCode: 0 }
      },
    })
    const controller = new UpdaterController(fx.controllerOptions)
    await controller.check(true)
    await controller.install({ expectedVersion: '0.2.0' })
    await controller.waitForInstall()
    const failed = await controller.getStatus()
    expect(failed.phase).toBe('failed')
    expect(failed.error).toMatchObject({
      code: 'UPDATE_INSTALL_FAILED',
      profileName: 'web',
      fromVersion: '0.1.0',
      toVersion: '0.2.0',
    })
    expect(failed.error?.message).toContain('旧版本')
    const serialized = JSON.stringify(failed)
    expect(serialized).not.toContain('secret')
    expect(serialized).not.toContain(fx.profileDir)
    expect(serialized).not.toContain(fx.stateDir)
    expect(serialized).not.toContain('pnpm.log')
    expect(fx.runs).toHaveLength(2)
    expect(JSON.parse(await fx.read(`${PKG_DIR}/package.json`)).version).toBe('0.1.0')

    // Retry with the same candidate succeeds once the underlying package manager succeeds.
    failFirst = false
    await controller.install({ expectedVersion: '0.2.0' })
    await controller.waitForInstall()
    const retried = await controller.getStatus()
    expect(retried.phase).toBe('restart-required')
    await controller.dispose()
  })

  it('reports repair failure honestly with a CLI recovery command and no raw paths', async () => {
    const fx = await makeFixture({
      latest: release('v0.2.0'),
      runImpl: async (call, index) => {
        if (index === 1) {
          await fx.setInstalled('0.2.0', NEW_SPEC)
          await writeFile(join(fx.profileDir, PKG_DIR, 'lib', 'index.js'), 'broken\n', 'utf8')
        }
        return { exitCode: 1, logPath: 'C:\\private\\pnpm.log' }
      },
    })
    const controller = new UpdaterController(fx.controllerOptions)
    await controller.check(true)
    await controller.install({ expectedVersion: '0.2.0' })
    await controller.waitForInstall()
    const failed = await controller.getStatus()
    expect(failed.phase).toBe('failed')
    expect(failed.error?.code).toBe('UPDATE_REPAIR_FAILED')
    expect(failed.error?.message).toContain('旧版本自动修复未完成')
    expect(failed.error?.recoveryCommand).toContain('dsh plugin --profile web add')
    expect(failed.error?.recoveryCommand).toContain(OLD_TAG_SPEC)
    const serialized = JSON.stringify(failed)
    expect(serialized).not.toContain('private')
    expect(serialized).not.toContain(fx.profileDir)
    expect(await readUpdaterJournal(fx.stateDir)).toMatchObject({ phase: 'repair-failed' })
    await controller.dispose()
  })

  it('cancels an in-flight install, restores the old version, and surfaces UPDATE_CANCELLED', async () => {
    const fx = await makeFixture({
      latest: release('v0.2.0'),
      runImpl: async (call, index, signal) => {
        if (index === 1) {
          await fx.setInstalled('0.2.0', NEW_SPEC)
          await writeFile(join(fx.profileDir, PKG_DIR, 'lib', 'index.js'), 'partial new\n', 'utf8')
          return await new Promise<UpdaterPnpmResult>((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
          })
        }
        await fx.setInstalled(call.options.expected.version, call.args[1]!)
        return { exitCode: 0 }
      },
    })
    const controller = new UpdaterController(fx.controllerOptions)
    await controller.check(true)
    await controller.install({ expectedVersion: '0.2.0' })
    await vi.waitFor(() => expect(fx.runs).toHaveLength(1))
    const cancelling = await controller.cancel()
    expect(cancelling.phase).toBe('installing')
    await controller.waitForInstall()
    const failed = await controller.getStatus()
    expect(failed.phase).toBe('failed')
    expect(failed.error?.code).toBe('UPDATE_CANCELLED')
    expect(failed.error?.message).toContain('已恢复旧版本 0.1.0')
    expect(fx.runs).toHaveLength(2)
    expect(fx.runs[1]?.args).toEqual(['add', OLD_TAG_SPEC])
    expect(fx.runs[1]?.options.activateNewBundles).toBe(false)
    expect(JSON.parse(await fx.read(`${PKG_DIR}/package.json`)).version).toBe('0.1.0')
    await controller.dispose()
  })

  it('refuses an update when hosted package operations cannot be resolved, with manual update guidance', async () => {
    const fx = await makeFixture({
      latest: release('v0.2.0'),
      loadOperations: async () => {
        throw new Error('missing host APIs')
      },
    })
    const controller = new UpdaterController({ ...fx.controllerOptions, operations: undefined })
    await controller.check(true)
    await expectRequestError(controller.install({ expectedVersion: '0.2.0' }), 409, 'UPDATE_HOST_API_UNAVAILABLE')
    const status = await controller.getStatus()
    expect(status.phase).toBe('failed')
    expect(status.error?.code).toBe('UPDATE_HOST_API_UNAVAILABLE')
    expect(status.error?.message).toContain('DSH Plugins')
    expect(status.error?.recoveryCommand).toContain(NEW_SPEC)
    expect(fx.runs).toHaveLength(0)
    await controller.dispose()
  })
})

describe('UpdaterController source/profile edge cases', () => {
  it('reports unavailable without a profile, invalid current versions, and non-updatable sources', async () => {
    const noProfile = await makeFixture({ profile: null })
    const noProfileController = new UpdaterController(noProfile.controllerOptions)
    const unavailable = await noProfileController.getStatus()
    expect(unavailable).toMatchObject({ phase: 'unavailable', currentVersion: null })
    expect(unavailable.error?.code).toBe('UPDATE_PROFILE_UNAVAILABLE')
    await noProfileController.dispose()

    const invalid = await makeFixture({ version: '0.1.0-r5', source: OLD_TAG_SPEC })
    const invalidController = new UpdaterController(invalid.controllerOptions)
    const invalidStatus = await invalidController.getStatus()
    expect(invalidStatus.phase).toBe('unavailable')
    expect(invalidStatus.error?.code).toBe('CURRENT_VERSION_INVALID')
    await invalidController.dispose()

    for (const [source, fragment] of [
      ['file:C:/dev/werden', '本地/开发安装'],
      ['link:../werden', '本地/开发安装'],
      ['github:OtherOrg/Fork#v0.2.0', '官方发布通道'],
      ['unknown-spec', '无法识别当前安装来源'],
    ] as const) {
      const fx = await makeFixture({ source })
      const controller = new UpdaterController(fx.controllerOptions)
      const checked = await controller.check(true)
      expect(checked.phase, source).toBe('channel-unavailable')
      expect(checked.message, source).toContain(fragment)
      expect(checked.candidate, source).toBeNull()
      expect(fx.fetchUrls, source).toHaveLength(0)
      await controller.dispose()
    }
  })

  it('updates a GitHub tag install from public 0.2.0 to a newer Stable without treating a fresh install as the update path', async () => {
    const fx = await makeFixture({
      version: '0.2.0',
      source: 'github:YangAeronautics/Werden-Science#v0.2.0',
      latest: release('v0.3.0'),
      manifests: { 'v0.2.0': manifestFor('0.2.0'), 'v0.3.0': manifestFor('0.3.0') },
    })
    const controller = new UpdaterController(fx.controllerOptions)
    expect((await controller.getStatus()).currentVersion).toBe('0.2.0')
    const checked = await controller.check(true)
    expect(checked.phase).toBe('available')
    expect(checked.candidate?.version).toBe('0.3.0')
    await controller.install({ expectedVersion: '0.3.0' })
    await controller.waitForInstall()
    expect((await controller.getStatus()).phase).toBe('restart-required')
    expect(fx.runs[0]?.args).toEqual(['add', 'github:YangAeronautics/Werden-Science#v0.3.0'])
    await controller.dispose()
  })

  it('updates an npm registry install from 0.2.0 to a newer Stable using the npm spec, including the bare profile version', async () => {
    const fx = await makeFixture({
      version: '0.2.0',
      source: '0.2.0',
      latest: release('v0.3.0'),
      manifests: { 'v0.2.0': manifestFor('0.2.0'), 'v0.3.0': manifestFor('0.3.0') },
    })
    const controller = new UpdaterController(fx.controllerOptions)
    const status = await controller.getStatus()
    expect(status.sourceKind).toBe('registry')
    expect(status.currentVersion).toBe('0.2.0')
    const checked = await controller.check(true)
    expect(checked.phase).toBe('available')
    expect(checked.candidate?.version).toBe('0.3.0')
    const installing = await controller.install({ expectedVersion: '0.3.0' })
    expect(installing.phase).toBe('installing')
    await controller.waitForInstall()
    const done = await controller.getStatus()
    expect(done.phase).toBe('restart-required')
    expect(fx.runs[0]?.args).toEqual(['add', '@werden-science/dsh-science@0.3.0'])
    expect(await fx.read('package.json')).toContain('"0.3.0"')
    await controller.dispose()
  })

  it('lets a later npm 0.3.0 install discover and install a newer Stable without treating the registry source as blocked', async () => {
    const fx = await makeFixture({
      version: '0.3.0',
      source: '0.3.0',
      latest: release('v0.3.1'),
      manifests: { 'v0.3.0': manifestFor('0.3.0'), 'v0.3.1': manifestFor('0.3.1') },
    })
    const controller = new UpdaterController(fx.controllerOptions)
    const status = await controller.getStatus()
    expect(status.sourceKind).toBe('registry')
    expect(status.currentVersion).toBe('0.3.0')
    expect(status.message).toBeNull()
    const checked = await controller.check(true)
    expect(checked.phase).toBe('available')
    expect(checked.candidate?.version).toBe('0.3.1')
    await controller.install({ expectedVersion: '0.3.1' })
    await controller.waitForInstall()
    expect((await controller.getStatus()).phase).toBe('restart-required')
    expect(fx.runs[0]?.args).toEqual(['add', '@werden-science/dsh-science@0.3.1'])
    await controller.dispose()
  })

  it('falls back to the official GitHub tag when a registry install cannot find the target version on npm', async () => {
    const fx = await makeFixture({
      version: '0.2.0',
      source: '@werden-science/dsh-science@0.2.0',
      latest: release('v0.3.0'),
      manifests: { 'v0.3.0': manifestFor('0.3.0') },
      npmAvailable: false,
    })
    const controller = new UpdaterController(fx.controllerOptions)
    await controller.check(true)
    await controller.install({ expectedVersion: '0.3.0' })
    await controller.waitForInstall()
    expect((await controller.getStatus()).phase).toBe('restart-required')
    expect(fx.runs[0]?.args).toEqual(['add', 'github:YangAeronautics/Werden-Science#v0.3.0'])
    await controller.dispose()
  })

  it('updates an installer-created archive source through the next tag archive without git', async () => {
    const fx = await makeFixture({
      version: '0.2.0',
      source: githubArchiveSpec('v0.2.0'),
      latest: release('v0.3.0'),
      manifests: { 'v0.3.0': manifestFor('0.3.0') },
      gitAvailable: false,
    })
    const controller = new UpdaterController(fx.controllerOptions)
    expect((await controller.getStatus()).sourceKind).toBe('tag')
    expect((await controller.check(true)).phase).toBe('available')
    await controller.install({ expectedVersion: '0.3.0' })
    await controller.waitForInstall()
    expect((await controller.getStatus()).phase).toBe('restart-required')
    expect(fx.runs.map(run => run.args)).toEqual([['add', named(githubArchiveSpec('v0.3.0'))]])
    await controller.dispose()
  })

  it('falls back from npm to the GitHub archive when git is unavailable', async () => {
    const fx = await makeFixture({
      version: '0.2.0',
      source: '0.2.0',
      latest: release('v0.3.0'),
      manifests: { 'v0.3.0': manifestFor('0.3.0') },
      npmAvailable: false,
      gitAvailable: false,
    })
    const controller = new UpdaterController(fx.controllerOptions)
    await controller.check(true)
    await controller.install({ expectedVersion: '0.3.0' })
    await controller.waitForInstall()
    expect((await controller.getStatus()).phase).toBe('restart-required')
    expect(fx.runs[0]?.args).toEqual(['add', named(githubArchiveSpec('v0.3.0'))])
    await controller.dispose()
  })

  it('retries the same version on the next download source after a clean install failure', async () => {
    const fx = await makeFixture({
      latest: release('v0.2.0'),
      obsBundleVersion: '0.2.0',
      runImpl: async call => {
        const spec = call.args[1]!
        if (spec !== named(obsBundleSpec('0.2.0'))) return { exitCode: 1 }
        await fx.setInstalled(call.options.expected.version, spec)
        return { exitCode: 0 }
      },
    })
    const controller = new UpdaterController(fx.controllerOptions)
    await controller.check(true)
    await controller.install({ expectedVersion: '0.2.0' })
    await controller.waitForInstall()
    expect((await controller.getStatus()).phase).toBe('restart-required')
    expect(fx.runs.map(run => run.args[1])).toEqual([
      NEW_SPEC,
      named(githubArchiveSpec('v0.2.0')),
      `${UPDATER_PACKAGE_NAME}@0.2.0`,
      named(obsBundleSpec('0.2.0')),
    ])
    await controller.dispose()
  })

  it('reports the install failure once every download source failed cleanly', async () => {
    const fx = await makeFixture({
      latest: release('v0.2.0'),
      npmAvailable: false,
      gitAvailable: false,
      runImpl: async () => ({ exitCode: 1 }),
    })
    const controller = new UpdaterController(fx.controllerOptions)
    await controller.check(true)
    await controller.install({ expectedVersion: '0.2.0' })
    await controller.waitForInstall()
    const failed = await controller.getStatus()
    expect(failed.phase).toBe('failed')
    expect(failed.error?.code).toBe('UPDATE_INSTALL_FAILED')
    expect(fx.runs.map(run => run.args[1])).toEqual([named(githubArchiveSpec('v0.2.0'))])
    expect(JSON.parse(await fx.read('package.json')).dependencies[UPDATER_PACKAGE_NAME]).toBe(OLD_TAG_SPEC)
    await controller.dispose()
  })

  it('names the package in manual archive commands', async () => {
    const legacyFx = await makeFixture({ source: LEGACY_SPEC, latest: release('v0.2.0'), gitAvailable: false })
    const legacy = new UpdaterController(legacyFx.controllerOptions)
    expect((await legacy.check(true)).legacy?.command).toBe(`dsh plugin --profile web add ${named(githubArchiveSpec('v0.2.0'))}`)
    await legacy.dispose()

    const fx = await makeFixture({
      version: '0.2.0',
      source: githubArchiveSpec('v0.2.0'),
      latest: release('v0.3.0'),
      manifests: { 'v0.3.0': manifestFor('0.3.0') },
      gitAvailable: false,
      loadOperations: async () => {
        throw new Error('missing host APIs')
      },
    })
    const controller = new UpdaterController({ ...fx.controllerOptions, operations: undefined })
    await controller.check(true)
    await expectRequestError(controller.install({ expectedVersion: '0.3.0' }), 409, 'UPDATE_HOST_API_UNAVAILABLE')
    expect((await controller.getStatus()).error?.recoveryCommand).toBe(`dsh plugin --profile web add ${named(githubArchiveSpec('v0.3.0'))}`)
    await controller.dispose()
  })

  it('detects git on the inherited PATH', async () => {
    const fx = await makeFixture()
    const bin = join(fx.root, 'bin')
    await mkdir(bin)
    await writeFile(join(bin, 'git.exe'), '')
    expect(detectGitAvailable({ Path: `${fx.root};${bin}` }, 'win32')).toBe(true)
    expect(detectGitAvailable({ PATH: fx.root }, 'win32')).toBe(false)
    expect(detectGitAvailable({}, 'win32')).toBe(false)
  })

  it('aborts a registry npm probe on dispose and does not mutate the profile afterwards', async () => {
    let releaseProbe!: () => void
    const holdNpmProbe = new Promise<void>(resolve => {
      releaseProbe = resolve
    })
    const fx = await makeFixture({
      version: '0.2.0',
      source: '0.2.0',
      latest: release('v0.3.0'),
      manifests: { 'v0.2.0': manifestFor('0.2.0'), 'v0.3.0': manifestFor('0.3.0') },
      holdNpmProbe,
    })
    const controller = new UpdaterController(fx.controllerOptions)
    await controller.check(true)
    const installPromise = controller.install({ expectedVersion: '0.3.0' })
    await vi.waitFor(() => {
      expect(fx.fetchUrls.some(url => url.startsWith('https://registry.npm.test/'))).toBe(true)
    })
    const disposePromise = controller.dispose()
    releaseProbe()
    await disposePromise
    await expectRequestError(installPromise, 503, 'UPDATER_DISPOSED')
    expect(fx.runs).toHaveLength(0)
    expect(JSON.parse(await fx.read('package.json')).dependencies[UPDATER_PACKAGE_NAME]).toBe('0.2.0')
  })

  it('falls back to the profile dependency when pluginManager has no source, and strips credentials from displayed sources', async () => {
    const fallback = await makeFixture({ source: OLD_TAG_SPEC, latest: release('v0.2.0'), manager: false })
    const fallbackController = new UpdaterController(fallback.controllerOptions)
    const status = await fallbackController.getStatus()
    expect(status.sourceKind).toBe('tag')
    expect(status.currentSource).toBe(OLD_TAG_SPEC)
    await fallbackController.dispose()

    const credentialSource = 'https://researcher:supersecret@github.com/YangAeronautics/Werden-Science.git#v0.1.0'
    const unsafe = await makeFixture({ source: credentialSource, latest: release('v0.2.0'), manager: false })
    const unsafeController = new UpdaterController(unsafe.controllerOptions)
    const safeStatus = await unsafeController.getStatus()
    expect(safeStatus.sourceKind).toBe('tag')
    expect(safeStatus.currentSource).toBe('https://github.com/YangAeronautics/Werden-Science.git#v0.1.0')
    expect(JSON.stringify(safeStatus)).not.toContain('supersecret')
    expect(JSON.stringify(safeStatus)).not.toContain('researcher:')
    await unsafeController.dispose()
  })

  it('exposes the raw profile dependency when pluginManager is absent at construction time', async () => {
    const fx = await makeFixture({ source: OLD_TAG_SPEC, latest: release('v0.2.0') })
    const controller = new UpdaterController({ ...fx.controllerOptions, pluginManager: undefined } as UpdaterControllerOptions)
    const status = await controller.getStatus()
    expect(status.sourceKind).toBe('tag')
    expect(status.currentSource).toBe(OLD_TAG_SPEC)
    const checked = await controller.check(true)
    expect(checked.phase).toBe('available')
    expect(checked.candidate?.version).toBe('0.2.0')
    await controller.dispose()
  })
})

describe('UpdaterController timers, dispose, services and routes', () => {
  it('schedules an unref auto-check, cleans all timers on dispose and aborts an in-flight network check', async () => {
    const fx = await makeFixture({
      latest: release('v0.2.0'),
      autoCheck: true,
      autoCheckDelayMs: 40,
      cacheTtlMs: 0,
    })
    const controller = new UpdaterController({ ...fx.controllerOptions, checkIntervalMs: 80 })
    expect((await controller.getStatus()).phase).toBe('idle')
    expect(fx.fetchUrls).toHaveLength(0)
    await vi.waitFor(() => expect(fx.fetchUrls.length).toBeGreaterThan(0), { timeout: 1000 })
    await controller.dispose()
    const callsAfterDispose = fx.fetchUrls.length
    await new Promise(resolve => setTimeout(resolve, 180))
    expect(fx.fetchUrls.length).toBe(callsAfterDispose)

    const hang = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
    })) as unknown as typeof fetch
    const fx2 = await makeFixture()
    const abortable = new UpdaterController({ ...fx2.controllerOptions, fetchImpl: hang, autoCheck: false, requestTimeoutMs: 60_000 })
    const pending = abortable.check(true, { manual: true })
    await vi.waitFor(() => expect(hang).toHaveBeenCalled(), { timeout: 1000 })
    await abortable.dispose()
    await expect(pending).resolves.toMatchObject({ phase: 'idle' })
    await expect(abortable.check(true, { manual: true })).resolves.toMatchObject({ phase: 'idle' })
  })

  it('resolve host services lazily through getProfile/getPluginManager and supports routes/errors', async () => {
    const fx = await makeFixture({ latest: release('v0.2.0') })
    const ctx = {
      get(name: string) {
        if (name === 'profileContext') return fx.profile
        if (name === 'pluginManager') return fx.pluginManager
        return undefined
      },
    }
    const controller = createContextUpdaterController(ctx as never, {
      stateDir: fx.stateDir,
      fetchImpl: fx.fetchImpl,
      dshVersion: '0.3.0-rc.4',
      operations: fx.operations,
      autoCheck: false,
      apiBaseUrl: API,
      rawBaseUrl: RAW,
    })
    expect(await handleUpdaterRoute(controller, 'updater', 'GET', async () => undefined)).toMatchObject({ phase: 'idle', profileName: 'web' })
    expect(await handleUpdaterRoute(controller, 'updater/check', 'POST', async () => undefined)).toMatchObject({
      phase: 'available',
      candidate: { version: '0.2.0' },
    })
    await expectRequestError(handleUpdaterRoute(controller, 'updater', 'POST', async () => undefined), 405, 'METHOD_NOT_ALLOWED')
    await expectRequestError(handleUpdaterRoute(controller, 'updater/channel', 'PUT', async () => ({ channel: 'nightly' })), 400, 'INVALID_ARGS')
    await expectRequestError(handleUpdaterRoute(controller, 'updater/unknown', 'GET', async () => undefined), 404, 'NOT_FOUND')
    await expectRequestError(handleUpdaterRoute(controller, 'updater/cancel', 'POST', async () => undefined), 409, 'NO_ACTIVE_UPDATE')
    expect(await handleUpdaterRoute(controller, 'updater/acknowledge', 'POST', async () => undefined)).toMatchObject({ phase: 'available' })
    await controller.dispose()
  })
})
