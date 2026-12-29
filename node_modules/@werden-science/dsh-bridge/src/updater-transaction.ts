import { createHash, randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { UpdaterChannel, UpdaterProgress } from '@werden-science/dsh-contracts'
import { UPDATER_PACKAGE_NAME, isSafeRecoverySpec, repairInstallSpec, updaterAddSpec, updaterCliCommand, updaterSpecsMatch } from './updater-model.ts'

export interface UpdaterProfileInfo {
  readonly name: string
  readonly dir: string
  readonly installAnchor: string
  readonly cwd?: string | undefined
  readonly home?: string | undefined
  readonly packageManager?:
    | {
        readonly command: string
        readonly args?: readonly string[] | undefined
        readonly env?: Readonly<Record<string, string>> | undefined
      }
    | undefined
}

export interface UpdaterBundleInfo {
  readonly name?: string | undefined
  readonly version?: string | undefined
  readonly source?: string | undefined
}

export interface UpdaterPluginManager {
  listBundles(options?: { readonly names?: readonly string[] }): Promise<readonly UpdaterBundleInfo[]>
}

export interface UpdaterPnpmContext {
  readonly profile: string
  readonly dir: string
  readonly installAnchor: string
  readonly cwd: string
  readonly home?: string
}

export interface UpdaterPnpmOptions {
  readonly execution: 'service'
  readonly command?: string
  readonly args?: readonly string[]
  readonly env?: Readonly<Record<string, string>>
  readonly outputBytes: number
  readonly signal?: AbortSignal
  readonly activateNewBundles: boolean
  readonly idleTimeoutMs: number
  readonly expected: { readonly name: string; readonly version: string }
}

export interface UpdaterPnpmResult {
  readonly exitCode: number
  readonly output?: string
  readonly timedOut?: boolean
  readonly aborted?: boolean
  readonly kind?: string
  readonly incompatible?: readonly unknown[]
  readonly unmet?: string
  readonly logPath?: string
}

export interface UpdaterOperations {
  withFileLock<T>(
    filename: string,
    operation: () => Promise<T>,
    options?: { readonly waitMs?: number; readonly signal?: AbortSignal },
  ): Promise<T>
  runProfilePnpm(
    context: UpdaterPnpmContext,
    args: readonly string[],
    options: UpdaterPnpmOptions,
  ): Promise<UpdaterPnpmResult>
}

export class UpdaterOperationsUnavailableError extends Error {
  constructor(readonly attempts: readonly string[]) {
    super('DSH profile package transaction APIs are unavailable in this host')
    this.name = 'UpdaterOperationsUnavailableError'
  }
}

function anchorFile(anchor: string): string {
  try {
    if (statSync(anchor).isDirectory()) return join(anchor, 'package.json')
  } catch (error) {
    void error
  }
  return /\.(?:json|js|mjs|cjs)$/i.test(anchor) ? anchor : join(anchor, 'package.json')
}

function resolveFromAnchor(anchor: string, specifier: string): string | null {
  try {
    return createRequire(anchorFile(anchor)).resolve(specifier)
  } catch (error) {
    void error
    return null
  }
}

/**
 * Resolve DSH host package transaction APIs via the host installation / profile node_modules chain.
 * Uses createRequire + dynamic import (never imports from @deepseek-ai into plugin dependencies).
 */
export async function loadUpdaterOperations(profile: UpdaterProfileInfo): Promise<UpdaterOperations> {
  const anchors = [
    profile.installAnchor,
    join(profile.dir, 'package.json'),
    join(process.cwd(), 'package.json'),
  ]
  const attempts: string[] = []
  let operationsPath: string | null = null
  let lockPath: string | null = null
  for (const anchor of anchors) {
    if (!anchor) continue
    attempts.push(anchor)
    operationsPath ??= resolveFromAnchor(anchor, '@deepseek-ai/dsh-plugin-manager/operations')
    lockPath ??= resolveFromAnchor(anchor, '@deepseek-ai/dsh-atomic-write')
    if (operationsPath && lockPath) break
  }
  if (!operationsPath || !lockPath) throw new UpdaterOperationsUnavailableError(attempts)
  try {
    const operationsModule = (await import(pathToFileURL(operationsPath).href)) as {
      runProfilePnpm?: UpdaterOperations['runProfilePnpm']
    }
    const lockModule = (await import(pathToFileURL(lockPath).href)) as {
      withFileLock?: UpdaterOperations['withFileLock']
    }
    if (typeof operationsModule.runProfilePnpm !== 'function' || typeof lockModule.withFileLock !== 'function') {
      throw new UpdaterOperationsUnavailableError(attempts)
    }
    return {
      runProfilePnpm: operationsModule.runProfilePnpm,
      withFileLock: lockModule.withFileLock,
    }
  } catch (error) {
    if (error instanceof UpdaterOperationsUnavailableError) throw error
    void error
    throw new UpdaterOperationsUnavailableError(attempts)
  }
}

export interface UpdaterSnapshotFileRecord {
  readonly relativePath: string
  readonly existed: boolean
  readonly sha256: string | null
  readonly storedName: string | null
}

export interface UpdaterSnapshot {
  readonly schemaVersion: 1
  readonly packageName: string
  readonly profileDir: string
  readonly fromVersion: string
  readonly toVersion: string
  readonly oldSource: string | null
  readonly oldSpec: string | null
  readonly packageJson: UpdaterSnapshotFileRecord
  readonly lock: UpdaterSnapshotFileRecord
  readonly installedPackageJson: UpdaterSnapshotFileRecord
  readonly receipts: readonly UpdaterSnapshotFileRecord[]
  readonly entry: UpdaterSnapshotFileRecord
}

export type UpdaterJournalPhase = 'installing' | 'completed' | 'failed' | 'repair-failed'

export interface UpdaterJournal {
  readonly schemaVersion: 1
  readonly id: string
  readonly phase: UpdaterJournalPhase
  readonly fromVersion: string
  readonly toVersion: string
  readonly spec: string
  readonly channel: UpdaterChannel
  readonly snapshotPath: string
  readonly startedAt: string
  readonly completedAt?: string
  readonly error?: { readonly code: string; readonly message: string }
  readonly rolledBack?: boolean
  readonly repaired?: boolean
  readonly repairFailed?: boolean
}

export interface UpdaterTransactionOptions {
  readonly profile: UpdaterProfileInfo
  readonly stateDir: string
  readonly packageName?: string
  readonly operations: UpdaterOperations
  readonly pluginManager?: UpdaterPluginManager | undefined
  readonly lockWaitMs?: number | undefined
  readonly idleTimeoutMs?: number | undefined
  readonly repairTimeoutMs?: number | undefined
  readonly now?: (() => number) | undefined
  readonly managerPnpm?: string | undefined
  readonly gitAvailable?: boolean | undefined
}

export interface UpdaterTransactionRequest {
  readonly fromVersion: string
  readonly toVersion: string
  readonly spec: string
  readonly channel: UpdaterChannel
  readonly oldSource: string | null
  readonly signal: AbortSignal
  readonly onProgress?: ((progress: UpdaterProgress) => void) | undefined
}

export interface UpdaterTransactionResult {
  readonly ok: boolean
  readonly fromVersion: string
  readonly toVersion: string
  readonly failureCode: string | null
  readonly message: string
  readonly rolledBack: boolean
  readonly repaired: boolean
  readonly repairFailed: boolean
  readonly journalPath: string | null
  readonly snapshotPath: string | null
  readonly recoveryCommand: string | null
}

export function defaultUpdaterStateDir(profile: UpdaterProfileInfo | null | undefined, env: NodeJS.ProcessEnv = process.env): string | null {
  if (profile?.home) return join(resolve(profile.home), 'werden-updater')
  const home = env.DSH_HOME?.trim()
  if (home) return join(resolve(home), 'werden-updater')
  return null
}

export function updaterJournalPath(stateDir: string): string {
  return join(stateDir, 'journal.json')
}

export function updaterSnapshotDir(stateDir: string, id: string): string {
  return join(stateDir, 'transactions', id, 'snapshot')
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function errorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string') {
    return (error as { code: string }).code
  }
  return ''
}

function safeJoinUnder(rootDir: string, relativePath: string): string {
  if (!relativePath || relativePath.includes('\\') || relativePath.startsWith('/') || relativePath.split('/').includes('..')) {
    throw new Error('unsafe snapshot path')
  }
  const target = resolve(rootDir, ...relativePath.split('/'))
  const rel = relative(resolve(rootDir), target)
  if (rel.startsWith('..') || rel === '') throw new Error('unsafe snapshot path')
  return target
}

async function readTextIfExists(file: string): Promise<{ existed: boolean; text: string | null }> {
  try {
    return { existed: true, text: await readFile(file, 'utf8') }
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { existed: false, text: null }
    throw error
  }
}

async function writeTextAtomic(target: string, text: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true })
  const temp = `${target}.werden-updater-tmp-${randomUUID().slice(0, 8)}`
  try {
    await writeFile(temp, text, 'utf8')
    await rename(temp, target)
  } catch (error) {
    await rm(temp, { force: true }).catch((cleanupError: unknown) => {
      void cleanupError
    })
    throw error
  }
}

export async function readUpdaterJournal(stateDir: string): Promise<UpdaterJournal | null> {
  const raw = await readTextIfExists(updaterJournalPath(stateDir))
  if (!raw.existed || raw.text === null) return null
  try {
    const parsed = JSON.parse(raw.text) as UpdaterJournal
    if (
      parsed?.schemaVersion !== 1 ||
      typeof parsed.id !== 'string' ||
      typeof parsed.fromVersion !== 'string' ||
      typeof parsed.toVersion !== 'string' ||
      typeof parsed.spec !== 'string' ||
      typeof parsed.snapshotPath !== 'string' ||
      (parsed.phase !== 'installing' && parsed.phase !== 'completed' && parsed.phase !== 'failed' && parsed.phase !== 'repair-failed')
    ) {
      return null
    }
    return parsed
  } catch (error) {
    void error
    return null
  }
}

export async function writeUpdaterJournal(stateDir: string, journal: UpdaterJournal): Promise<void> {
  await writeTextAtomic(updaterJournalPath(stateDir), `${JSON.stringify(journal, null, 2)}\n`)
}

export async function clearUpdaterJournal(stateDir: string): Promise<void> {
  await rm(updaterJournalPath(stateDir), { force: true })
}

async function snapshotOne(
  profileDir: string,
  snapshotDir: string,
  relativePath: string,
  storedName: string,
): Promise<UpdaterSnapshotFileRecord> {
  const source = safeJoinUnder(profileDir, relativePath)
  const raw = await readTextIfExists(source)
  if (!raw.existed || raw.text === null) {
    return { relativePath, existed: false, sha256: null, storedName: null }
  }
  await writeFile(join(snapshotDir, storedName), raw.text, 'utf8')
  return { relativePath, existed: true, sha256: sha256(raw.text), storedName }
}

async function createSnapshot(
  profile: UpdaterProfileInfo,
  stateDir: string,
  id: string,
  packageName: string,
  fromVersion: string,
  toVersion: string,
  oldSource: string | null,
): Promise<{ snapshot: UpdaterSnapshot; snapshotPath: string }> {
  const snapshotPath = updaterSnapshotDir(stateDir, id)
  await mkdir(snapshotPath, { recursive: true })
  const packageJson = await snapshotOne(profile.dir, snapshotPath, 'package.json', 'package.json')
  let oldSpec: string | null = null
  if (packageJson.existed) {
    const raw = await readTextIfExists(safeJoinUnder(profile.dir, 'package.json'))
    if (raw.existed && raw.text) {
      try {
        const parsed = JSON.parse(raw.text) as { dependencies?: Record<string, unknown> }
        if (typeof parsed.dependencies?.[packageName] === 'string') oldSpec = parsed.dependencies[packageName] as string
      } catch (error) {
        void error
      }
    }
  }
  const lock = await snapshotOne(profile.dir, snapshotPath, 'pnpm-lock.yaml', 'pnpm-lock.yaml')
  const pkgDirRel = `node_modules/${packageName}`
  const installedPackageJson = await snapshotOne(profile.dir, snapshotPath, `${pkgDirRel}/package.json`, 'installed-package.json')
  let entryRelative = `${pkgDirRel}/lib/index.js`
  if (installedPackageJson.existed) {
    const installedRaw = await readTextIfExists(safeJoinUnder(profile.dir, installedPackageJson.relativePath))
    if (installedRaw.existed && installedRaw.text) {
      try {
        const manifest = JSON.parse(installedRaw.text) as { main?: unknown }
        const main = typeof manifest.main === 'string' && manifest.main.trim() ? manifest.main.trim().replace(/^\.\//, '') : 'lib/index.js'
        if (!main.includes('..') && !main.includes('\\') && !main.startsWith('/')) entryRelative = `${pkgDirRel}/${main}`
      } catch (error) {
        void error
      }
    }
  }
  const entry = await snapshotOne(profile.dir, snapshotPath, entryRelative, 'entry.js')
  const receipts: UpdaterSnapshotFileRecord[] = []
  const receiptPaths = [`${pkgDirRel}/github-bundle-source.json`, 'github-bundle-source.json']
  for (let index = 0; index < receiptPaths.length; index += 1) {
    const record = await snapshotOne(profile.dir, snapshotPath, receiptPaths[index]!, `receipt-${index}.json`)
    if (record.existed) receipts.push(record)
  }
  const snapshot: UpdaterSnapshot = {
    schemaVersion: 1,
    packageName,
    profileDir: profile.dir,
    fromVersion,
    toVersion,
    oldSource,
    oldSpec: oldSpec ?? oldSource,
    packageJson,
    lock,
    installedPackageJson,
    receipts,
    entry,
  }
  await writeFile(join(snapshotPath, 'snapshot.json'), `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8')
  return { snapshot, snapshotPath }
}

async function readSnapshot(snapshotPath: string): Promise<UpdaterSnapshot | null> {
  try {
    const raw = JSON.parse(await readFile(join(snapshotPath, 'snapshot.json'), 'utf8')) as UpdaterSnapshot
    if (raw?.schemaVersion !== 1 || typeof raw.packageName !== 'string' || typeof raw.fromVersion !== 'string') return null
    return raw
  } catch (error) {
    void error
    return null
  }
}

async function restoreSnapshotFile(profileDir: string, snapshotPath: string, record: UpdaterSnapshotFileRecord): Promise<void> {
  const target = safeJoinUnder(profileDir, record.relativePath)
  if (!record.existed) {
    await rm(target, { force: true })
    return
  }
  if (!record.storedName) return
  const text = await readFile(join(snapshotPath, record.storedName), 'utf8')
  await writeTextAtomic(target, text)
}

async function restoreSnapshot(profileDir: string, snapshotPath: string, snapshot: UpdaterSnapshot): Promise<void> {
  await restoreSnapshotFile(profileDir, snapshotPath, snapshot.packageJson)
  await restoreSnapshotFile(profileDir, snapshotPath, snapshot.lock)
  for (const receipt of snapshot.receipts) await restoreSnapshotFile(profileDir, snapshotPath, receipt)
}

interface InstalledInspection {
  readonly packageJsonExists: boolean
  readonly name: string | null
  readonly version: string | null
  readonly entryExists: boolean
  readonly entrySha256: string | null
  readonly bundlePatchExists: boolean
  readonly receiptValid: boolean
}

async function inspectInstalled(profileDir: string, packageName: string): Promise<InstalledInspection> {
  const pkgDirRel = `node_modules/${packageName}`
  const packageJsonRaw = await readTextIfExists(safeJoinUnder(profileDir, `${pkgDirRel}/package.json`))
  if (!packageJsonRaw.existed || !packageJsonRaw.text) {
    return { packageJsonExists: false, name: null, version: null, entryExists: false, entrySha256: null, bundlePatchExists: false, receiptValid: true }
  }
  let manifest: { name?: unknown; version?: unknown; main?: unknown; dsh?: { bundle?: { patch?: unknown } } }
  try {
    manifest = JSON.parse(packageJsonRaw.text) as typeof manifest
  } catch (error) {
    void error
    return { packageJsonExists: true, name: null, version: null, entryExists: false, entrySha256: null, bundlePatchExists: false, receiptValid: true }
  }
  const main = typeof manifest.main === 'string' && manifest.main.trim() ? manifest.main.trim().replace(/^\.\//, '') : 'lib/index.js'
  const entrySafe = !main.includes('..') && !main.includes('\\') && !main.startsWith('/')
  const entryRaw = entrySafe ? await readTextIfExists(safeJoinUnder(profileDir, `${pkgDirRel}/${main}`)) : { existed: false, text: null }
  const patch = typeof manifest.dsh?.bundle?.patch === 'string' ? manifest.dsh.bundle.patch.replace(/^\.\//, '') : ''
  const patchSafe = Boolean(patch) && !patch.includes('..') && !patch.includes('\\') && !patch.startsWith('/')
  const patchExists = patchSafe ? existsSync(safeJoinUnder(profileDir, `${pkgDirRel}/${patch}`)) : false
  let receiptValid = true
  const receiptRaw = await readTextIfExists(safeJoinUnder(profileDir, `${pkgDirRel}/github-bundle-source.json`))
  if (receiptRaw.existed && receiptRaw.text) {
    try {
      JSON.parse(receiptRaw.text)
    } catch (error) {
      void error
      receiptValid = false
    }
  }
  return {
    packageJsonExists: true,
    name: typeof manifest.name === 'string' ? manifest.name : null,
    version: typeof manifest.version === 'string' ? manifest.version : null,
    entryExists: entryRaw.existed,
    entrySha256: entryRaw.existed && entryRaw.text !== null ? sha256(entryRaw.text) : null,
    bundlePatchExists: patchExists,
    receiptValid,
  }
}

async function installedMatchesOld(profileDir: string, snapshot: UpdaterSnapshot): Promise<boolean> {
  const installed = await inspectInstalled(profileDir, snapshot.packageName)
  if (!installed.packageJsonExists || installed.name !== snapshot.packageName || installed.version !== snapshot.fromVersion) return false
  if (!installed.entryExists || !installed.bundlePatchExists || !installed.receiptValid) return false
  if (snapshot.entry.existed && snapshot.entry.sha256 && installed.entrySha256 !== snapshot.entry.sha256) return false
  if (!snapshot.entry.existed && installed.entryExists) return false
  return true
}

async function profileDependencySpec(profileDir: string, packageName: string): Promise<string | null> {
  const raw = await readTextIfExists(join(profileDir, 'package.json'))
  if (!raw.existed || !raw.text) return null
  try {
    const parsed = JSON.parse(raw.text) as { dependencies?: Record<string, unknown> }
    return typeof parsed.dependencies?.[packageName] === 'string' ? (parsed.dependencies[packageName] as string) : null
  } catch (error) {
    void error
    return null
  }
}

async function verifyInstalled(
  profileDir: string,
  packageName: string,
  version: string,
  spec: string,
  pluginManager: UpdaterPluginManager | undefined,
): Promise<boolean> {
  const installed = await inspectInstalled(profileDir, packageName)
  if (
    !installed.packageJsonExists ||
    installed.name !== packageName ||
    installed.version !== version ||
    !installed.entryExists ||
    !installed.bundlePatchExists ||
    !installed.receiptValid
  ) {
    return false
  }
  const dep = await profileDependencySpec(profileDir, packageName)
  if (!updaterSpecsMatch(dep, spec)) return false
  if (pluginManager) {
    try {
      const bundles = await pluginManager.listBundles({ names: [packageName] })
      const row = bundles.find(bundle => bundle.name === packageName)
      if (!row) return false
      if (row.version !== undefined && row.version !== version) return false
      if (row.source !== undefined && !updaterSpecsMatch(row.source, spec)) return false
      if (row.version === undefined && row.source === undefined) return false
    } catch (error) {
      void error
      return false
    }
  }
  return true
}

function pnpmContext(profile: UpdaterProfileInfo): UpdaterPnpmContext {
  return {
    profile: profile.name,
    dir: profile.dir,
    installAnchor: profile.installAnchor,
    cwd: profile.cwd ?? profile.dir,
    ...(profile.home ? { home: profile.home } : {}),
  }
}

function pnpmBaseOptions(profile: UpdaterProfileInfo, managerPnpm: string | undefined) {
  const pm = profile.packageManager
  return {
    execution: 'service' as const,
    ...(pm
      ? { command: pm.command, ...(pm.args ? { args: pm.args } : {}), ...(pm.env ? { env: pm.env } : {}) }
      : { command: managerPnpm ?? 'pnpm' }),
    outputBytes: 16384,
  }
}

function safeRecoveryCommand(profile: UpdaterProfileInfo, packageName: string, oldSpec: string | null, fromVersion: string, gitAvailable: boolean | undefined): string | null {
  if (!oldSpec) return null
  const recoverySpec = repairInstallSpec(oldSpec, fromVersion, { gitAvailable })
  if (!recoverySpec || !isSafeRecoverySpec(recoverySpec)) return null
  return updaterCliCommand(profile.name, recoverySpec, packageName)
}

async function removeDirectoryWithRetry(target: string, attempts = 5, delayMs = 150): Promise<boolean> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await rm(target, { recursive: true, force: true, maxRetries: 2, retryDelay: 80 })
      return true
    } catch (error) {
      void error
      if (attempt === attempts - 1) return false
      await new Promise<void>(resolveDelay => {
        setTimeout(resolveDelay, delayMs)
      })
    }
  }
  return false
}

interface RepairOutcome {
  readonly repaired: boolean
  readonly repairFailed: boolean
  readonly errorCode: string | null
}

async function repairOldVersion(
  options: UpdaterTransactionOptions,
  snapshot: UpdaterSnapshot,
  snapshotPath: string,
  oldSpec: string | null,
): Promise<RepairOutcome> {
  // Restore profile manifests first, then repair only if the installed package files are damaged/missing.
  await restoreSnapshot(options.profile.dir, snapshotPath, snapshot)
  const intact = await installedMatchesOld(options.profile.dir, snapshot)
  if (intact) {
    const dep = await profileDependencySpec(options.profile.dir, snapshot.packageName)
    if (dep === null || oldSpec === null || updaterSpecsMatch(dep, oldSpec) || dep === oldSpec) {
      return { repaired: false, repairFailed: false, errorCode: null }
    }
  }
  const repairSpec = repairInstallSpec(oldSpec, snapshot.fromVersion, { gitAvailable: options.gitAvailable })
  if (!repairSpec) return { repaired: false, repairFailed: true, errorCode: 'UPDATE_OLD_SPEC_UNAVAILABLE' }
  const installedDir = safeJoinUnder(options.profile.dir, `node_modules/${snapshot.packageName}`)
  if (!(await removeDirectoryWithRetry(installedDir))) {
    return { repaired: false, repairFailed: true, errorCode: 'UPDATE_REPAIR_REMOVE_FAILED' }
  }
  const repairTimeoutMs = options.repairTimeoutMs ?? 2 * 60_000
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, repairTimeoutMs)
  timer.unref?.()
  try {
    const result = await options.operations.runProfilePnpm(pnpmContext(options.profile), ['add', updaterAddSpec(snapshot.packageName, repairSpec)], {
      ...pnpmBaseOptions(options.profile, options.managerPnpm),
      signal: controller.signal,
      activateNewBundles: false,
      idleTimeoutMs: repairTimeoutMs,
      expected: { name: snapshot.packageName, version: snapshot.fromVersion },
    })
    if (result.exitCode !== 0 || result.timedOut === true || result.aborted === true || timedOut || controller.signal.aborted) {
      return { repaired: false, repairFailed: true, errorCode: 'UPDATE_REPAIR_FAILED' }
    }
    const verified = await verifyInstalled(
      options.profile.dir,
      snapshot.packageName,
      snapshot.fromVersion,
      repairSpec,
      options.pluginManager,
    )
    if (!verified) return { repaired: false, repairFailed: true, errorCode: 'UPDATE_REPAIR_VERIFY_FAILED' }
    return { repaired: true, repairFailed: false, errorCode: null }
  } catch (error) {
    void error
    return { repaired: false, repairFailed: true, errorCode: 'UPDATE_REPAIR_FAILED' }
  } finally {
    clearTimeout(timer)
  }
}

/** Perform the locked in-place profile package update transaction, including snapshot, verify, rollback and repair. */
export async function runUpdaterTransaction(
  options: UpdaterTransactionOptions,
  request: UpdaterTransactionRequest,
): Promise<UpdaterTransactionResult> {
  const packageName = options.packageName ?? UPDATER_PACKAGE_NAME
  const now = options.now ?? (() => Date.now())
  const progress = (step: UpdaterProgress['step'], message: string) => {
    request.onProgress?.({ step, message })
  }
  const base = {
    fromVersion: request.fromVersion,
    toVersion: request.toVersion,
    journalPath: null,
    snapshotPath: null,
    recoveryCommand: null,
  }
  progress('preparing', '准备更新事务…')
  if (request.signal.aborted) {
    return { ...base, ok: false, failureCode: 'UPDATE_CANCELLED', message: '更新已取消。', rolledBack: false, repaired: false, repairFailed: false }
  }
  try {
    await mkdir(join(options.stateDir, 'transactions'), { recursive: true })
  } catch (error) {
    void error
    return { ...base, ok: false, failureCode: 'UPDATE_STATE_UNAVAILABLE', message: '无法创建更新器状态目录，更新未开始。', rolledBack: false, repaired: false, repairFailed: false }
  }
  const id = `${now()}-${randomUUID().slice(0, 8)}`
  const journalPath = updaterJournalPath(options.stateDir)
  const snapshotPath = updaterSnapshotDir(options.stateDir, id)
  const startedAt = new Date(now()).toISOString()
  let finalJournal: UpdaterJournal | null = null
  let result: UpdaterTransactionResult | null = null
  const lockFile = join(options.profile.dir, 'package.json')

  try {
    await options.operations.withFileLock(
      lockFile,
      async () => {
        progress('snapshot', '正在保存当前版本快照…')
        let snapshot: UpdaterSnapshot
        try {
          const created = await createSnapshot(
            options.profile,
            options.stateDir,
            id,
            packageName,
            request.fromVersion,
            request.toVersion,
            request.oldSource,
          )
          snapshot = created.snapshot
        } catch (error) {
          void error
          result = {
            ...base,
            journalPath: null,
            snapshotPath: null,
            ok: false,
            failureCode: 'UPDATE_SNAPSHOT_FAILED',
            message: '无法保存当前版本快照，更新未开始。',
            rolledBack: false,
            repaired: false,
            repairFailed: false,
          }
          return
        }
        const installingJournal: UpdaterJournal = {
          schemaVersion: 1,
          id,
          phase: 'installing',
          fromVersion: request.fromVersion,
          toVersion: request.toVersion,
          spec: request.spec,
          channel: request.channel,
          snapshotPath,
          startedAt,
        }
        try {
          await writeUpdaterJournal(options.stateDir, installingJournal)
        } catch (error) {
          void error
          result = {
            ...base,
            journalPath: null,
            snapshotPath,
            ok: false,
            failureCode: 'UPDATE_JOURNAL_FAILED',
            message: '无法写入更新事务日志，更新未开始。',
            rolledBack: false,
            repaired: false,
            repairFailed: false,
          }
          return
        }
        progress('installing', `正在安装 ${packageName}@${request.toVersion}（原地升级，保留旧版本直到替换）…`)
        let pnpmResult: UpdaterPnpmResult | null = null
        let pnpmError: unknown = null
        try {
          pnpmResult = await options.operations.runProfilePnpm(pnpmContext(options.profile), ['add', updaterAddSpec(packageName, request.spec)], {
            ...pnpmBaseOptions(options.profile, options.managerPnpm),
            signal: request.signal,
            activateNewBundles: true,
            idleTimeoutMs: options.idleTimeoutMs ?? 30 * 60_000,
            expected: { name: packageName, version: request.toVersion },
          })
        } catch (error) {
          pnpmError = error
        }
        let verified = false
        let failureCode: string | null = null
        let failureMessage = ''
        if (pnpmError === null && pnpmResult && !request.signal.aborted && pnpmResult.aborted !== true) {
          if (pnpmResult.timedOut === true) {
            failureCode = 'UPDATE_TIMED_OUT'
            failureMessage = '更新安装超时。'
          } else if (pnpmResult.exitCode === 0) {
            progress('verifying', '正在核验新版本文件与安装来源…')
            verified = await verifyInstalled(options.profile.dir, packageName, request.toVersion, request.spec, options.pluginManager)
            if (!verified) {
              failureCode = 'UPDATE_VERIFY_FAILED'
              failureMessage = '新版本安装后核验未通过。'
            }
          } else if (pnpmResult.incompatible && pnpmResult.incompatible.length > 0) {
            failureCode = 'UPDATE_COMPATIBILITY_REJECTED'
            failureMessage = '目标版本未通过 DSH 兼容准入检查。'
          } else if (pnpmResult.unmet) {
            failureCode = 'UPDATE_EXPECTED_MISMATCH'
            failureMessage = '目标版本未通过包版本校验。'
          } else {
            failureCode = 'UPDATE_INSTALL_FAILED'
            failureMessage = '更新安装失败。'
          }
        } else if (request.signal.aborted || pnpmResult?.aborted === true) {
          failureCode = 'UPDATE_CANCELLED'
          failureMessage = '更新已取消。'
        } else {
          failureCode = 'UPDATE_INSTALL_FAILED'
          failureMessage = '更新安装失败。'
        }

        if (verified) {
          const completedJournal: UpdaterJournal = {
            ...installingJournal,
            phase: 'completed',
            completedAt: new Date(now()).toISOString(),
          }
          await writeUpdaterJournal(options.stateDir, completedJournal).catch((error: unknown) => {
            void error
          })
          progress('completed', `已安装 ${request.toVersion}，重启 DSH 后生效。`)
          finalJournal = completedJournal
          result = {
            ...base,
            journalPath,
            snapshotPath,
            ok: true,
            failureCode: null,
            message: `已安装 ${request.toVersion}，重启 DSH 后生效。`,
            rolledBack: false,
            repaired: false,
            repairFailed: false,
          }
          return
        }

        // Failure/cancel/timeout/verify failure: roll back profile manifests and repair the installed package if needed.
        progress('rolling-back', '更新未完成，正在恢复旧版本…')
        let repair: RepairOutcome
        try {
          repair = await repairOldVersion(options, snapshot, snapshotPath, snapshot.oldSpec)
        } catch (error) {
          void error
          repair = { repaired: false, repairFailed: true, errorCode: 'UPDATE_REPAIR_FAILED' }
        }
        const oldVerified = !repair.repairFailed
        const rolledBack = oldVerified
        const failedJournal: UpdaterJournal = {
          ...installingJournal,
          phase: repair.repairFailed ? 'repair-failed' : 'failed',
          completedAt: new Date(now()).toISOString(),
          error: {
            code: repair.repairFailed ? 'UPDATE_REPAIR_FAILED' : (failureCode ?? 'UPDATE_INSTALL_FAILED'),
            message: repair.repairFailed
              ? '更新失败，且旧版本自动修复未完成。'
              : `${failureMessage}已恢复旧版本 ${request.fromVersion}。`,
          },
          rolledBack,
          repaired: repair.repaired,
          ...(repair.repairFailed ? { repairFailed: true } : {}),
        }
        await writeUpdaterJournal(options.stateDir, failedJournal).catch((error: unknown) => {
          void error
        })
        finalJournal = failedJournal
        const recoveryCommand = safeRecoveryCommand(options.profile, snapshot.packageName, snapshot.oldSpec, snapshot.fromVersion, options.gitAvailable)
        progress('failed', failedJournal.error?.message ?? '更新失败。')
        result = {
          ...base,
          journalPath,
          snapshotPath,
          ok: false,
          failureCode: repair.repairFailed ? 'UPDATE_REPAIR_FAILED' : (failureCode ?? 'UPDATE_INSTALL_FAILED'),
          message: repair.repairFailed
            ? `更新失败，且旧版本自动修复未完成。请在 DSH Plugins 页面或使用 DSH CLI 重新安装旧版本 ${request.fromVersion}，或查看更新器保留的快照排查。`
            : `${failureMessage}已恢复旧版本 ${request.fromVersion}，旧版本可继续运行。`,
          rolledBack,
          repaired: repair.repaired,
          repairFailed: repair.repairFailed,
          recoveryCommand: repair.repairFailed ? recoveryCommand : null,
        }
      },
      { waitMs: options.lockWaitMs ?? 120_000 },
    )
  } catch (error) {
    if (result === null) {
      const code = errorCode(error)
      result = {
        ...base,
        journalPath: finalJournal ? journalPath : null,
        snapshotPath: null,
        ok: false,
        failureCode: code === 'FILE_LOCK_TIMEOUT' ? 'UPDATE_LOCK_TIMEOUT' : 'UPDATE_LOCK_FAILED',
        message: code === 'FILE_LOCK_TIMEOUT' ? '等待 DSH profile 写入锁超时，请稍后重试。' : '无法锁定 DSH profile，更新未开始。',
        rolledBack: false,
        repaired: false,
        repairFailed: false,
      }
    }
  }
  return result ?? {
    ...base,
    ok: false,
    failureCode: 'UPDATE_INSTALL_FAILED',
    message: '更新未完成。',
    rolledBack: false,
    repaired: false,
    repairFailed: false,
  }
}

export interface UpdaterRecoveryOptions {
  readonly profile: UpdaterProfileInfo
  readonly stateDir: string
  readonly packageName?: string
  readonly operations?: UpdaterOperations | undefined
  readonly pluginManager?: UpdaterPluginManager | undefined
  readonly lockWaitMs?: number | undefined
  readonly repairTimeoutMs?: number | undefined
  readonly now?: (() => number) | undefined
  readonly gitAvailable?: boolean | undefined
}

export interface UpdaterRecoveryResult {
  readonly status: 'none' | 'updated' | 'rolled-back' | 'repair-failed'
  readonly journal: UpdaterJournal | null
  readonly message: string | null
}

/**
 * Startup check for an interrupted transaction. Never blocks startup; the controller calls this lazily and schedules
 * recovery outside the host boot path. Restores an incomplete install from the snapshot or reports CLI repair help.
 */
export async function recoverPendingUpdaterTransaction(options: UpdaterRecoveryOptions): Promise<UpdaterRecoveryResult> {
  const journal = await readUpdaterJournal(options.stateDir)
  if (!journal) return { status: 'none', journal: null, message: null }
  const packageName = options.packageName ?? UPDATER_PACKAGE_NAME
  const snapshot = await readSnapshot(journal.snapshotPath)
  if (!snapshot) {
    const failed: UpdaterJournal = {
      ...journal,
      phase: 'repair-failed',
      repairFailed: true,
      completedAt: new Date(options.now?.() ?? Date.now()).toISOString(),
      error: { code: 'UPDATE_SNAPSHOT_MISSING', message: '更新快照缺失，无法自动恢复。' },
    }
    await writeUpdaterJournal(options.stateDir, failed)
    return { status: 'repair-failed', journal: failed, message: failed.error?.message ?? null }
  }

  if (journal.phase === 'completed') {
    const verified = await verifyInstalled(options.profile.dir, packageName, journal.toVersion, journal.spec, options.pluginManager)
    if (verified) {
      return { status: 'updated', journal, message: `已更新到 ${journal.toVersion}。` }
    }
  }

  if (journal.phase === 'completed') {
    // Completed journal but the installed version is gone/mismatched; fall through to old-version recovery.
  }

  if (journal.phase === 'failed' || journal.phase === 'repair-failed') {
    if (journal.phase === 'repair-failed') {
      return { status: 'repair-failed', journal, message: journal.error?.message ?? '旧版本自动修复未完成。' }
    }
    return { status: 'rolled-back', journal, message: journal.error?.message ?? null }
  }

  // phase === 'installing' or completed-but-mismatched: verify new version first.
  if (journal.phase === 'installing') {
    const newVerified = await verifyInstalled(options.profile.dir, packageName, journal.toVersion, journal.spec, options.pluginManager)
    if (newVerified) {
      const completed: UpdaterJournal = {
        ...journal,
        phase: 'completed',
        completedAt: new Date(options.now?.() ?? Date.now()).toISOString(),
      }
      await writeUpdaterJournal(options.stateDir, completed)
      return { status: 'updated', journal: completed, message: `已更新到 ${journal.toVersion}。` }
    }
  }

  const operations = options.operations
  if (!operations) {
    const failed: UpdaterJournal = {
      ...journal,
      phase: 'repair-failed',
      repairFailed: true,
      completedAt: new Date(options.now?.() ?? Date.now()).toISOString(),
      error: { code: 'UPDATE_HOST_API_UNAVAILABLE', message: 'Host package repair APIs unavailable; install the old version from DSH Plugins or CLI.' },
    }
    await writeUpdaterJournal(options.stateDir, failed)
    return { status: 'repair-failed', journal: failed, message: failed.error?.message ?? null }
  }
  const transactionOptions: UpdaterTransactionOptions = {
    profile: options.profile,
    stateDir: options.stateDir,
    packageName,
    operations,
    pluginManager: options.pluginManager,
    lockWaitMs: options.lockWaitMs,
    repairTimeoutMs: options.repairTimeoutMs,
    now: options.now,
    gitAvailable: options.gitAvailable,
  }
  const outcome: { value: RepairOutcome | null } = { value: null }
  try {
    await operations.withFileLock(
      join(options.profile.dir, 'package.json'),
      async () => {
        const repair = await repairOldVersion(transactionOptions, snapshot, journal.snapshotPath, snapshot.oldSpec)
        if (repair.repairFailed) {
          const failed: UpdaterJournal = {
            ...journal,
            phase: 'repair-failed',
            repairFailed: true,
            completedAt: new Date(options.now?.() ?? Date.now()).toISOString(),
            error: { code: repair.errorCode ?? 'UPDATE_REPAIR_FAILED', message: '旧版本自动修复未完成，请在 DSH Plugins 页面或使用 DSH CLI 重新安装旧版本。' },
          }
          await writeUpdaterJournal(options.stateDir, failed)
          outcome.value = { repaired: false, repairFailed: true, errorCode: repair.errorCode }
          return
        }
        const rolledBack: UpdaterJournal = {
          ...journal,
          phase: 'failed',
          rolledBack: true,
          repaired: repair.repaired,
          completedAt: new Date(options.now?.() ?? Date.now()).toISOString(),
          error: { code: 'UPDATE_INTERRUPTED', message: `上次更新未完成，已恢复旧版本 ${journal.fromVersion}。` },
        }
        await writeUpdaterJournal(options.stateDir, rolledBack)
        outcome.value = { repaired: repair.repaired, repairFailed: false, errorCode: null }
      },
      { waitMs: options.lockWaitMs ?? 120_000 },
    )
  } catch (error) {
    void error
    const failed: UpdaterJournal = {
      ...journal,
      phase: 'repair-failed',
      repairFailed: true,
      completedAt: new Date(options.now?.() ?? Date.now()).toISOString(),
      error: { code: 'UPDATE_REPAIR_FAILED', message: '旧版本自动修复未完成，请在 DSH Plugins 页面或使用 DSH CLI 重新安装旧版本。' },
    }
    await writeUpdaterJournal(options.stateDir, failed).catch((writeError: unknown) => {
      void writeError
    })
    return { status: 'repair-failed', journal: failed, message: failed.error?.message ?? null }
  }
  if (outcome.value?.repairFailed) {
    return { status: 'repair-failed', journal: await readUpdaterJournal(options.stateDir), message: '旧版本自动修复未完成，请在 DSH Plugins 页面或使用 DSH CLI 重新安装旧版本。' }
  }
  return {
    status: 'rolled-back',
    journal: await readUpdaterJournal(options.stateDir),
    message: `上次更新未完成，已恢复旧版本 ${journal.fromVersion}。`,
  }
}
