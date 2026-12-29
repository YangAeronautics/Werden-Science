import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { UPDATER_PACKAGE_NAME, UPDATER_SPEC_PREFIX, githubArchiveSpec } from '../src/updater-model.ts'
import {
  clearUpdaterJournal,
  readUpdaterJournal,
  recoverPendingUpdaterTransaction,
  runUpdaterTransaction,
  updaterJournalPath,
  type UpdaterOperations,
  type UpdaterPluginManager,
  type UpdaterPnpmContext,
  type UpdaterPnpmOptions,
  type UpdaterPnpmResult,
  type UpdaterProfileInfo,
  writeUpdaterJournal,
} from '../src/updater-transaction.ts'

const OLD_SPEC = `${UPDATER_SPEC_PREFIX}def56ed3a5586e0cc363acd0f506e41ed30524ae`
const NEW_TAG = 'v0.2.0'
const NEW_SPEC = `${UPDATER_SPEC_PREFIX}${NEW_TAG}`
const PKG_DIR = `node_modules/${UPDATER_PACKAGE_NAME}`

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

interface Fixture {
  root: string
  profile: UpdaterProfileInfo
  stateDir: string
  pluginManager: UpdaterPluginManager & { row: { name: string; version: string; source: string } }
  path: (rel: string) => string
  read(rel: string): Promise<string>
  write(rel: string, content: string): Promise<void>
  setInstalled(version: string, entry: string | null, source: string, spec: string): Promise<void>
}

async function makeFixture(options: { receipt?: boolean } = {}): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'werden-updater-tx-'))
  tempDirs.push(root)
  const profileDir = join(root, 'profile')
  const stateDir = join(root, 'state')
  const path = (rel: string) => join(profileDir, ...rel.split('/'))
  await mkdir(join(profileDir, PKG_DIR, 'lib'), { recursive: true })
  await writeFile(path('pnpm-lock.yaml'), 'lockfileVersion: 9.0\n# old lock\n', 'utf8')
  await writeFile(path(`${PKG_DIR}/cordis.patch.yml`), 'plugins: old\n', 'utf8')
  await writeFile(path(`${PKG_DIR}/lib/index.js`), 'export const version = "0.1.0"\n', 'utf8')
  if (options.receipt) await writeFile(path(`${PKG_DIR}/github-bundle-source.json`), '{"source":"old-receipt"}\n', 'utf8')
  const pluginManager = {
    row: { name: UPDATER_PACKAGE_NAME, version: '0.1.0', source: OLD_SPEC },
    async listBundles() {
      return [{ ...pluginManager.row }]
    },
  }
  const fixture: Fixture = {
    root,
    profile: { name: 'web', dir: profileDir, installAnchor: join(root, 'dsh-prefix', 'package.json'), cwd: profileDir, home: join(root, 'dsh-home') },
    stateDir,
    pluginManager,
    path,
    read: rel => readFile(path(rel), 'utf8'),
    write: (rel, content) => writeFile(path(rel), content, 'utf8'),
    async setInstalled(version, entry, source, spec) {
      await mkdir(path(`${PKG_DIR}/lib`), { recursive: true })
      await writeFile(path(`${PKG_DIR}/cordis.patch.yml`), `plugins: ${version}\n`, 'utf8')
      await writeFile(
        path(`${PKG_DIR}/package.json`),
        JSON.stringify({ name: UPDATER_PACKAGE_NAME, version, main: 'lib/index.js', dsh: { bundle: { patch: './cordis.patch.yml' } } }),
        'utf8',
      )
      if (entry === null) {
        await rm(path(`${PKG_DIR}/lib/index.js`), { force: true })
      } else {
        await writeFile(path(`${PKG_DIR}/lib/index.js`), entry, 'utf8')
      }
      await writeFile(path('package.json'), JSON.stringify({ dependencies: { [UPDATER_PACKAGE_NAME]: spec } }), 'utf8')
      pluginManager.row = { name: UPDATER_PACKAGE_NAME, version, source }
    },
  }
  await fixture.setInstalled('0.1.0', 'export const version = "0.1.0"\n', OLD_SPEC, OLD_SPEC)
  return fixture
}

interface RunRecord {
  context: UpdaterPnpmContext
  args: readonly string[]
  options: UpdaterPnpmOptions
  lockHeld: boolean
  installedBefore: boolean
}

function makeOperations(
  onRun: (record: RunRecord, runIndex: number) => Promise<UpdaterPnpmResult>,
): { operations: UpdaterOperations; runs: RunRecord[]; locks: string[] } {
  const runs: RunRecord[] = []
  const locks: string[] = []
  let lockHeld = false
  return {
    runs,
    locks,
    operations: {
      async withFileLock<T>(filename: string, operation: () => Promise<T>, options?: { waitMs?: number; signal?: AbortSignal }): Promise<T> {
        if (lockHeld) throw new Error('nested lock')
        lockHeld = true
        locks.push(filename)
        try {
          return await operation()
        } finally {
          lockHeld = false
          void options
        }
      },
      async runProfilePnpm(context, args, options) {
        const record: RunRecord = {
          context,
          args: [...args],
          options,
          lockHeld,
          installedBefore: existsSync(join(context.dir, PKG_DIR, 'package.json')),
        }
        runs.push(record)
        return await onRun(record, runs.length)
      },
    },
  }
}

const requestBase = {
  fromVersion: '0.1.0',
  toVersion: '0.2.0',
  spec: NEW_SPEC,
  channel: 'stable' as const,
  oldSource: OLD_SPEC,
  signal: new AbortController().signal,
}

describe('updater locked in-place transaction', () => {
  it('upgrades under withFileLock + runProfilePnpm without uninstalling first, snapshots, verifies and completes', async () => {
    const fx = await makeFixture({ receipt: true })
    const progress: string[] = []
    const { operations, runs, locks } = makeOperations(async record => {
      // Old package files are still present when pnpm starts (no remove-before-install step).
      expect(record.installedBefore).toBe(true)
      expect(record.lockHeld).toBe(true)
      expect(record.args).toEqual(['add', NEW_SPEC])
      expect(record.options).toMatchObject({
        execution: 'service',
        activateNewBundles: true,
        expected: { name: UPDATER_PACKAGE_NAME, version: '0.2.0' },
      })
      expect(record.options.idleTimeoutMs).toBe(30 * 60_000)
      expect(record.options.outputBytes).toBe(16384)
      expect(record.context).toMatchObject({ profile: 'web', dir: fx.profile.dir, installAnchor: fx.profile.installAnchor })
      await fx.write(`${PKG_DIR}/lib/index.js`, 'export const version = "0.2.0"\n')
      await fx.write(`${PKG_DIR}/github-bundle-source.json`, '{"source":"new-receipt"}\n')
      await fx.write('pnpm-lock.yaml', 'lockfileVersion: 9.0\n# new lock\n')
      await fx.setInstalled('0.2.0', 'export const version = "0.2.0"\n', NEW_SPEC, NEW_SPEC)
      return { exitCode: 0 }
    })

    const result = await runUpdaterTransaction(
      { profile: fx.profile, stateDir: fx.stateDir, operations, pluginManager: fx.pluginManager },
      { ...requestBase, onProgress: p => progress.push(`${p.step}:${p.message}`) },
    )

    expect(result).toMatchObject({ ok: true, failureCode: null, rolledBack: false, repaired: false, repairFailed: false })
    expect(runs).toHaveLength(1)
    expect(locks).toEqual([join(fx.profile.dir, 'package.json')])
    expect(progress).toContain('snapshot:正在保存当前版本快照…')
    expect(progress.at(-1)).toContain('completed:')
    const journal = await readUpdaterJournal(fx.stateDir)
    expect(journal).toMatchObject({ phase: 'completed', fromVersion: '0.1.0', toVersion: '0.2.0', spec: NEW_SPEC })
    expect(journal?.snapshotPath && existsSync(join(journal.snapshotPath, 'snapshot.json'))).toBe(true)
    const snapshotPkg = JSON.parse(await readFile(join(journal!.snapshotPath, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
    expect(snapshotPkg.dependencies[UPDATER_PACKAGE_NAME]).toBe(OLD_SPEC)
    expect(await fx.read(`${PKG_DIR}/github-bundle-source.json`)).toContain('new-receipt')
  })

  it('rolls back and repairs the old version when pnpm fails after modifying the installed package', async () => {
    const fx = await makeFixture({ receipt: true })
    const { operations, runs } = makeOperations(async (_record, index) => {
      if (index === 1) {
        await fx.write(`${PKG_DIR}/lib/index.js`, 'broken new partial\n')
        await fx.write(`${PKG_DIR}/package.json`, JSON.stringify({ name: UPDATER_PACKAGE_NAME, version: '0.2.0', main: 'lib/index.js' }))
        await fx.write('pnpm-lock.yaml', 'lockfileVersion: 9.0\n# half new lock\n')
        await fx.write('package.json', JSON.stringify({ dependencies: { [UPDATER_PACKAGE_NAME]: NEW_SPEC } }))
        return { exitCode: 1 }
      }
      // Repair run: old package was removed and reinstalled from the restored old spec with activation disabled.
      expect(_record.args).toEqual(['add', OLD_SPEC])
      expect(_record.options.activateNewBundles).toBe(false)
      expect(_record.options.expected).toEqual({ name: UPDATER_PACKAGE_NAME, version: '0.1.0' })
      expect(_record.options.signal?.aborted).toBe(false)
      expect(_record.installedBefore).toBe(false)
      await fx.write('pnpm-lock.yaml', 'lockfileVersion: 9.0\n# restored lock from repair\n')
      await fx.setInstalled('0.1.0', 'export const version = "0.1.0"\n', OLD_SPEC, OLD_SPEC)
      await fx.write(`${PKG_DIR}/github-bundle-source.json`, '{"source":"old-receipt-restored"}\n')
      return { exitCode: 0 }
    })

    const result = await runUpdaterTransaction(
      { profile: fx.profile, stateDir: fx.stateDir, operations, pluginManager: fx.pluginManager },
      requestBase,
    )

    expect(result).toMatchObject({
      ok: false,
      failureCode: 'UPDATE_INSTALL_FAILED',
      rolledBack: true,
      repaired: true,
      repairFailed: false,
    })
    expect(runs).toHaveLength(2)
    expect(await fx.read('pnpm-lock.yaml')).toContain('restored lock from repair')
    expect(JSON.parse(await fx.read('package.json')).dependencies[UPDATER_PACKAGE_NAME]).toBe(OLD_SPEC)
    expect(JSON.parse(await fx.read(`${PKG_DIR}/package.json`)).version).toBe('0.1.0')
    expect(await fx.read(`${PKG_DIR}/lib/index.js`)).toContain('0.1.0')
    expect(await fx.read(`${PKG_DIR}/github-bundle-source.json`)).toContain('old-receipt-restored')
    const journal = await readUpdaterJournal(fx.stateDir)
    expect(journal).toMatchObject({ phase: 'failed', rolledBack: true, repaired: true })
    expect(journal?.error?.code).toBe('UPDATE_INSTALL_FAILED')
  })

  it('restores profile manifests without reinstalling when pnpm fails before touching installed files', async () => {
    const fx = await makeFixture()
    let lockHeldDuringRun = false
    const { operations, runs, locks } = makeOperations(async record => {
      lockHeldDuringRun = record.lockHeld
      return { exitCode: 1 }
    })
    const result = await runUpdaterTransaction(
      { profile: fx.profile, stateDir: fx.stateDir, operations, pluginManager: fx.pluginManager },
      requestBase,
    )
    expect(lockHeldDuringRun).toBe(true)
    expect(result).toMatchObject({ ok: false, failureCode: 'UPDATE_INSTALL_FAILED', rolledBack: true, repaired: false })
    expect(runs).toHaveLength(1)
    expect(locks).toHaveLength(1)
    expect(JSON.parse(await fx.read(`${PKG_DIR}/package.json`)).version).toBe('0.1.0')
    expect(JSON.parse(await fx.read('package.json')).dependencies[UPDATER_PACKAGE_NAME]).toBe(OLD_SPEC)
    expect(await readUpdaterJournal(fx.stateDir)).toMatchObject({ phase: 'failed', rolledBack: true, repaired: false })
  })

  it('handles timeout, cancellation and expected/compatibility failures through rollback with safe error codes', async () => {
    for (const scenario of [
      { name: 'timeout', result: { exitCode: 1, timedOut: true }, code: 'UPDATE_TIMED_OUT', abort: false },
      { name: 'cancel', result: { exitCode: 1, aborted: true }, code: 'UPDATE_CANCELLED', abort: true },
      { name: 'unmet', result: { exitCode: 1, unmet: 'unexpected-package' }, code: 'UPDATE_EXPECTED_MISMATCH', abort: false },
      { name: 'incompatible', result: { exitCode: 1, incompatible: [{ name: UPDATER_PACKAGE_NAME }] }, code: 'UPDATE_COMPATIBILITY_REJECTED', abort: false },
    ] as const) {
      const fx = await makeFixture()
      const controller = new AbortController()
      const { operations, runs } = makeOperations(async (_record, index) => {
        if (index === 1) {
          await fx.write(`${PKG_DIR}/lib/index.js`, 'partial-new\n')
          await fx.setInstalled('0.2.0', 'partial-new\n', NEW_SPEC, NEW_SPEC)
          if (scenario.abort) controller.abort()
          return scenario.result as UpdaterPnpmResult
        }
        expect(_record.args).toEqual(['add', OLD_SPEC])
        expect(_record.options.signal?.aborted).toBe(false)
        await fx.setInstalled('0.1.0', 'export const version = "0.1.0"\n', OLD_SPEC, OLD_SPEC)
        return { exitCode: 0 }
      })
      const result = await runUpdaterTransaction(
        { profile: fx.profile, stateDir: fx.stateDir, operations, pluginManager: fx.pluginManager },
        { ...requestBase, signal: controller.signal },
      )
      expect(result, scenario.name).toMatchObject({ ok: false, failureCode: scenario.code, rolledBack: true, repairFailed: false })
      expect(runs, scenario.name).toHaveLength(2)
      expect(await fx.read(`${PKG_DIR}/lib/index.js`), scenario.name).toContain('0.1.0')
      expect(result.message, scenario.name).not.toMatch(/secret|token|BEGIN /i)
    }
  })

  it('treats exit 0 with a wrong installed version/source as a verification failure and restores the old version', async () => {
    const fx = await makeFixture()
    const { operations, runs } = makeOperations(async (_record, index) => {
      if (index === 1) {
        await fx.write(`${PKG_DIR}/lib/index.js`, 'new but wrong source\n')
        await fx.setInstalled('0.2.0', 'new but wrong source\n', NEW_SPEC, OLD_SPEC)
        return { exitCode: 0 }
      }
      await fx.setInstalled('0.1.0', 'export const version = "0.1.0"\n', OLD_SPEC, OLD_SPEC)
      return { exitCode: 0 }
    })
    const result = await runUpdaterTransaction(
      { profile: fx.profile, stateDir: fx.stateDir, operations, pluginManager: fx.pluginManager },
      requestBase,
    )
    expect(result).toMatchObject({ ok: false, failureCode: 'UPDATE_VERIFY_FAILED', rolledBack: true, repaired: true })
    expect(runs).toHaveLength(2)
    expect(JSON.parse(await fx.read('package.json')).dependencies[UPDATER_PACKAGE_NAME]).toBe(OLD_SPEC)
  })

  it('reports repair failure honestly, keeps the journal/snapshot and gives a safe CLI recovery command', async () => {
    const fx = await makeFixture()
    const { operations, runs } = makeOperations(async (_record, index) => {
      if (index === 1) {
        await fx.write(`${PKG_DIR}/lib/index.js`, 'broken-new\n')
        await fx.setInstalled('0.2.0', 'broken-new\n', NEW_SPEC, NEW_SPEC)
        return { exitCode: 1 }
      }
      await fx.write(`${PKG_DIR}/lib/index.js`, 'still broken\n')
      return { exitCode: 1 }
    })
    const result = await runUpdaterTransaction(
      { profile: fx.profile, stateDir: fx.stateDir, operations, pluginManager: fx.pluginManager },
      requestBase,
    )
    expect(result).toMatchObject({
      ok: false,
      failureCode: 'UPDATE_REPAIR_FAILED',
      rolledBack: false,
      repaired: false,
      repairFailed: true,
    })
    expect(result.message).toContain('旧版本自动修复未完成')
    expect(result.recoveryCommand).toBe(`dsh plugin --profile web add ${OLD_SPEC}`)
    expect(runs).toHaveLength(2)
    expect(await readUpdaterJournal(fx.stateDir)).toMatchObject({ phase: 'repair-failed', repairFailed: true })
    expect(existsSync(join(result.snapshotPath!, 'snapshot.json'))).toBe(true)
  })

  it('names the package in the CLI recovery command for an archive source', async () => {
    const fx = await makeFixture()
    const archive = githubArchiveSpec('v0.1.0')
    await fx.setInstalled('0.1.0', 'export const version = "0.1.0"\n', archive, archive)
    const { operations } = makeOperations(async (_record, index) => {
      if (index === 1) await fx.setInstalled('0.2.0', 'broken-new\n', NEW_SPEC, NEW_SPEC)
      else await fx.write(`${PKG_DIR}/lib/index.js`, 'still broken\n')
      return { exitCode: 1 }
    })
    const result = await runUpdaterTransaction(
      { profile: fx.profile, stateDir: fx.stateDir, operations, pluginManager: fx.pluginManager },
      { ...requestBase, oldSource: archive },
    )
    expect(result.failureCode).toBe('UPDATE_REPAIR_FAILED')
    expect(result.recoveryCommand).toBe(`dsh plugin --profile web add ${UPDATER_PACKAGE_NAME}@${archive}`)
  })

  it('does not call pnpm when the profile lock times out', async () => {
    const fx = await makeFixture()
    let called = false
    const operations: UpdaterOperations = {
      async withFileLock() {
        throw Object.assign(new Error('lock timeout'), { code: 'FILE_LOCK_TIMEOUT' })
      },
      async runProfilePnpm() {
        called = true
        return { exitCode: 0 }
      },
    }
    const result = await runUpdaterTransaction(
      { profile: fx.profile, stateDir: fx.stateDir, operations, pluginManager: fx.pluginManager },
      requestBase,
    )
    expect(called).toBe(false)
    expect(result).toMatchObject({ ok: false, failureCode: 'UPDATE_LOCK_TIMEOUT' })
    expect(await readUpdaterJournal(fx.stateDir)).toBeNull()
  })

  it('does not start pnpm when already cancelled', async () => {
    const fx = await makeFixture()
    let called = false
    const operations: UpdaterOperations = {
      async withFileLock<T>(_filename: string, operation: () => Promise<T>): Promise<T> {
        return await operation()
      },
      async runProfilePnpm() {
        called = true
        return { exitCode: 0 }
      },
    }
    const controller = new AbortController()
    controller.abort()
    const result = await runUpdaterTransaction(
      { profile: fx.profile, stateDir: fx.stateDir, operations, pluginManager: fx.pluginManager },
      { ...requestBase, signal: controller.signal },
    )
    expect(called).toBe(false)
    expect(result.failureCode).toBe('UPDATE_CANCELLED')
  })
})

describe('updater startup journal recovery', () => {
  it('recognizes a completed transaction whose new version is loaded, and an installing journal whose new files are complete', async () => {
    for (const phase of ['completed', 'installing'] as const) {
      const fx = await makeFixture()
      const { operations } = makeOperations(async () => {
        await fx.setInstalled('0.2.0', 'export const version = "0.2.0"\n', NEW_SPEC, NEW_SPEC)
        await fx.write('pnpm-lock.yaml', 'new lock\n')
        return { exitCode: 0 }
      })
      const result = await runUpdaterTransaction(
        { profile: fx.profile, stateDir: fx.stateDir, operations, pluginManager: fx.pluginManager },
        requestBase,
      )
      expect(result.ok).toBe(true)
      const journal = (await readUpdaterJournal(fx.stateDir))!
      if (phase === 'installing') await writeUpdaterJournal(fx.stateDir, { ...journal, phase: 'installing', completedAt: undefined })
      const recovered = await recoverPendingUpdaterTransaction({
        profile: fx.profile,
        stateDir: fx.stateDir,
        operations,
        pluginManager: fx.pluginManager,
      })
      expect(recovered.status).toBe('updated')
      expect(recovered.journal?.toVersion).toBe('0.2.0')
      expect(await readUpdaterJournal(fx.stateDir)).toMatchObject({ phase: 'completed' })
    }
  })

  it('repairs an interrupted installing transaction from its snapshot and reports repair failure when repair cannot complete', async () => {
    const fx = await makeFixture()
    // First produce a real snapshot + completed journal, then simulate a crash mid-install with damaged files.
    const first = makeOperations(async () => {
      await fx.setInstalled('0.2.0', 'new\n', NEW_SPEC, NEW_SPEC)
      return { exitCode: 0 }
    })
    const ok = await runUpdaterTransaction(
      { profile: fx.profile, stateDir: fx.stateDir, operations: first.operations, pluginManager: fx.pluginManager },
      requestBase,
    )
    expect(ok.ok).toBe(true)
    const journal = (await readUpdaterJournal(fx.stateDir))!
    await writeUpdaterJournal(fx.stateDir, { ...journal, phase: 'installing', completedAt: undefined })
    // Damage the installed package and point profile deps at the new spec, as during the relink window.
    await rm(join(fx.profile.dir, PKG_DIR, 'lib', 'index.js'), { force: true })
    await fx.write('package.json', JSON.stringify({ dependencies: { [UPDATER_PACKAGE_NAME]: NEW_SPEC } }))
    await fx.write('pnpm-lock.yaml', 'half-new-lock\n')

    const repair = makeOperations(async record => {
      expect(record.args).toEqual(['add', OLD_SPEC])
      expect(record.options.activateNewBundles).toBe(false)
      await fx.write('pnpm-lock.yaml', 'repaired-old-lock\n')
      await fx.setInstalled('0.1.0', 'export const version = "0.1.0"\n', OLD_SPEC, OLD_SPEC)
      return { exitCode: 0 }
    })
    const recovered = await recoverPendingUpdaterTransaction({
      profile: fx.profile,
      stateDir: fx.stateDir,
      operations: repair.operations,
      pluginManager: fx.pluginManager,
    })
    expect(recovered.status).toBe('rolled-back')
    expect(repair.runs).toHaveLength(1)
    expect(JSON.parse(await fx.read('package.json')).dependencies[UPDATER_PACKAGE_NAME]).toBe(OLD_SPEC)
    expect(JSON.parse(await fx.read(`${PKG_DIR}/package.json`)).version).toBe('0.1.0')
    expect(await fx.read('pnpm-lock.yaml')).toBe('repaired-old-lock\n')

    // A second interrupted journal where both primary and repair runs fail surfaces repair-failed honestly.
    const fx2 = await makeFixture()
    const first2 = makeOperations(async () => {
      await fx2.setInstalled('0.2.0', 'new\n', NEW_SPEC, NEW_SPEC)
      return { exitCode: 0 }
    })
    const ok2 = await runUpdaterTransaction(
      { profile: fx2.profile, stateDir: fx2.stateDir, operations: first2.operations, pluginManager: fx2.pluginManager },
      requestBase,
    )
    expect(ok2.ok).toBe(true)
    const journal2 = (await readUpdaterJournal(fx2.stateDir))!
    await writeUpdaterJournal(fx2.stateDir, { ...journal2, phase: 'installing', completedAt: undefined })
    await rm(join(fx2.profile.dir, PKG_DIR, 'lib', 'index.js'), { force: true })
    const failingRepair = makeOperations(async () => ({ exitCode: 1 }))
    const failed = await recoverPendingUpdaterTransaction({
      profile: fx2.profile,
      stateDir: fx2.stateDir,
      operations: failingRepair.operations,
      pluginManager: fx2.pluginManager,
    })
    expect(failed.status).toBe('repair-failed')
    expect(await readUpdaterJournal(fx2.stateDir)).toMatchObject({ phase: 'repair-failed', repairFailed: true })
  })

  it('returns none without a journal and marks repair-failed when the snapshot is missing or host operations are unavailable', async () => {
    const fx = await makeFixture()
    expect(await recoverPendingUpdaterTransaction({ profile: fx.profile, stateDir: fx.stateDir })).toMatchObject({ status: 'none' })
    await writeUpdaterJournal(fx.stateDir, {
      schemaVersion: 1,
      id: 'broken',
      phase: 'installing',
      fromVersion: '0.1.0',
      toVersion: '0.2.0',
      spec: NEW_SPEC,
      channel: 'stable',
      snapshotPath: join(fx.stateDir, 'transactions', 'missing', 'snapshot'),
      startedAt: '2026-12-25T00:00:00.000Z',
    })
    const missing = await recoverPendingUpdaterTransaction({ profile: fx.profile, stateDir: fx.stateDir })
    expect(missing.status).toBe('repair-failed')
    expect(missing.journal?.error?.code).toBe('UPDATE_SNAPSHOT_MISSING')
    await clearUpdaterJournal(fx.stateDir)
    expect(existsSync(updaterJournalPath(fx.stateDir))).toBe(false)
  })

  it('accepts npm registry installs that persist a bare version after updating from 0.2.0', async () => {
    const fx = await makeFixture()
    await fx.setInstalled('0.2.0', 'export const version = "0.2.0"\n', '0.2.0', '0.2.0')
    const npmSpec = `${UPDATER_PACKAGE_NAME}@0.3.0`
    const { operations, runs } = makeOperations(async record => {
      expect(record.args).toEqual(['add', npmSpec])
      await fx.setInstalled('0.3.0', 'export const version = "0.3.0"\n', '0.3.0', '0.3.0')
      return { exitCode: 0 }
    })
    const result = await runUpdaterTransaction(
      { profile: fx.profile, stateDir: fx.stateDir, operations, pluginManager: fx.pluginManager },
      {
        fromVersion: '0.2.0',
        toVersion: '0.3.0',
        spec: npmSpec,
        channel: 'stable',
        oldSource: '0.2.0',
        signal: new AbortController().signal,
      },
    )
    expect(result).toMatchObject({ ok: true, failureCode: null })
    expect(runs).toHaveLength(1)
    expect(JSON.parse(await fx.read('package.json')).dependencies[UPDATER_PACKAGE_NAME]).toBe('0.3.0')
  })

  it('rewrites a bare npm profile version in the repair-failed recovery command', async () => {
    const fx = await makeFixture()
    await fx.setInstalled('0.2.0', 'export const version = "0.2.0"\n', '0.2.0', '0.2.0')
    const { operations, runs } = makeOperations(async (_record, index) => {
      if (index === 1) {
        await fx.write(`${PKG_DIR}/lib/index.js`, 'broken-new\n')
        await fx.setInstalled('0.3.0', 'broken-new\n', '0.3.0', '0.3.0')
        return { exitCode: 1 }
      }
      expect(_record.args).toEqual(['add', `${UPDATER_PACKAGE_NAME}@0.2.0`])
      await fx.write(`${PKG_DIR}/lib/index.js`, 'still broken\n')
      return { exitCode: 1 }
    })
    const result = await runUpdaterTransaction(
      { profile: fx.profile, stateDir: fx.stateDir, operations, pluginManager: fx.pluginManager },
      {
        fromVersion: '0.2.0',
        toVersion: '0.3.0',
        spec: `${UPDATER_PACKAGE_NAME}@0.3.0`,
        channel: 'stable',
        oldSource: '0.2.0',
        signal: new AbortController().signal,
      },
    )
    expect(result).toMatchObject({ ok: false, failureCode: 'UPDATE_REPAIR_FAILED', repairFailed: true })
    expect(result.recoveryCommand).toBe(`dsh plugin --profile web add ${UPDATER_PACKAGE_NAME}@0.2.0`)
    expect(result.recoveryCommand).not.toMatch(/ add 0\.2\.0$/)
    expect(runs).toHaveLength(2)
  })
})
