import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  DshCompatibilityInfo,
  UpdaterCandidate,
  UpdaterChannel,
  UpdaterCheckState,
  UpdaterErrorInfo,
  UpdaterInstallRequest,
  UpdaterLastUpdated,
  UpdaterLegacyInfo,
  UpdaterPhase,
  UpdaterProgress,
  UpdaterSourceKind,
  UpdaterStatus,
} from '@werden-science/dsh-contracts'
import type { Context } from '@deepseek-ai/cordis'
import { detectDshVersion, resolveDshCompatibility } from './dsh-compatibility.ts'
import {
  UPDATER_PACKAGE_NAME,
  UPDATER_SPEC_PREFIX,
  UpdaterDiscoveryError,
  checkUpdaterCompatibility,
  discoverUpdaterRelease,
  githubArchiveSpec,
  installSpecForSource,
  isCandidateEligible,
  isSafeRecoverySpec,
  parseUpdaterSource,
  repairInstallSpec,
  resolveInstallArtifact,
  type ReleaseDownloadSource,
  type ResolvedInstallArtifact,
} from './updater-model.ts'
import { isValidReleaseVersion, isPrereleaseVersion } from './updater-version.ts'
import {
  clearUpdaterJournal,
  defaultUpdaterStateDir,
  loadUpdaterOperations,
  readUpdaterJournal,
  recoverPendingUpdaterTransaction,
  runUpdaterTransaction,
  updaterJournalPath,
  type UpdaterOperations,
  type UpdaterPluginManager,
  type UpdaterProfileInfo,
} from './updater-transaction.ts'

export interface UpdaterControllerOptions {
  readonly profile?: UpdaterProfileInfo | null | undefined
  readonly getProfile?: (() => UpdaterProfileInfo | undefined) | undefined
  readonly pluginManager?: UpdaterPluginManager | null | undefined
  readonly getPluginManager?: (() => UpdaterPluginManager | undefined) | undefined
  readonly stateDir?: string | null | undefined
  readonly fetchImpl?: typeof fetch | undefined
  readonly operations?: UpdaterOperations | undefined
  readonly loadOperations?: ((profile: UpdaterProfileInfo) => Promise<UpdaterOperations>) | undefined
  readonly dshVersion?: string | null | undefined
  readonly getDshVersion?: (() => string | null) | undefined
  readonly autoCheck?: boolean | undefined
  readonly autoCheckDelayMs?: number | undefined
  readonly checkIntervalMs?: number | undefined
  readonly cacheTtlMs?: number | undefined
  readonly requestTimeoutMs?: number | undefined
  readonly lockWaitMs?: number | undefined
  readonly idleTimeoutMs?: number | undefined
  readonly repairTimeoutMs?: number | undefined
  readonly disposeDrainMs?: number | undefined
  readonly managerPnpm?: string | undefined
  readonly apiBaseUrl?: string | undefined
  readonly rawBaseUrl?: string | undefined
  readonly npmRegistryUrl?: string | undefined
  readonly obsLatestUrl?: string | undefined
  readonly now?: (() => number) | undefined
  /** Whether pnpm can run git for `github:` specs. Detected from PATH when omitted. */
  readonly gitAvailable?: boolean | undefined
}

/** True when a git executable is on the PATH the profile package manager inherits. */
export function detectGitAvailable(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform = process.platform): boolean {
  const pathValue = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ?? ''
  const names = platform === 'win32' ? ['git.exe', 'git.cmd', 'git.bat'] : ['git']
  return pathValue
    .split(platform === 'win32' ? ';' : ':')
    .map(dir => dir.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean)
    .some(dir => names.some(name => existsSync(join(dir, name))))
}

export class UpdaterRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'UpdaterRequestError'
  }
}

interface PersistedUpdaterState {
  readonly schemaVersion: 1
  readonly channel?: UpdaterChannel
  readonly lastUpdated?: UpdaterLastUpdated | null
}

interface InstallMetadata {
  readonly profile: UpdaterProfileInfo | null
  readonly profileName: string | null
  readonly currentVersion: string | null
  readonly currentSource: string | null
  readonly sourceKind: UpdaterSourceKind
  readonly defaultChannel: UpdaterChannel
  readonly error: { readonly code: string; readonly message: string } | null
}

const CHECK_CACHE_TTL_MS = 10 * 60_000
const DEFAULT_AUTO_DELAY_MS = 90_000

function isChannel(value: unknown): value is UpdaterChannel {
  return value === 'stable' || value === 'next'
}

function stripSourceCredentials(raw: string): string {
  return raw
    .replace(/(^(?:git\+)?https?:\/\/)[^/@\s]+@/i, '$1')
    .replace(/(^ssh:\/\/)[^/@\s]+@/i, '$1')
}

async function writeJsonAtomic(target: string, value: unknown): Promise<void> {
  await mkdir(dirname(target), { recursive: true })
  const temp = `${target}.tmp-${randomUUID().slice(0, 8)}`
  try {
    await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
    await rename(temp, target)
  } catch (error) {
    await rm(temp, { force: true }).catch((cleanupError: unknown) => {
      void cleanupError
    })
    throw error
  }
}

async function readInstalledManifest(profileDir: string, packageName: string): Promise<{ name: string; version: string } | null> {
  try {
    const raw = await readFile(join(profileDir, 'node_modules', ...packageName.split('/'), 'package.json'), 'utf8')
    const parsed = JSON.parse(raw) as { name?: unknown; version?: unknown }
    if (parsed.name !== packageName || typeof parsed.version !== 'string') return null
    return { name: packageName, version: parsed.version }
  } catch (error) {
    void error
    return null
  }
}

async function readProfileDependency(profileDir: string, packageName: string): Promise<string | null> {
  try {
    const raw = await readFile(join(profileDir, 'package.json'), 'utf8')
    const parsed = JSON.parse(raw) as { dependencies?: Record<string, unknown> }
    const value = parsed.dependencies?.[packageName]
    return typeof value === 'string' && value.trim() ? value.trim() : null
  } catch (error) {
    void error
    return null
  }
}

export class UpdaterController {
  private readonly options: UpdaterControllerOptions
  private readonly now: () => number
  private readonly fetchImpl: typeof fetch
  private metadata: InstallMetadata = {
    profile: null,
    profileName: null,
    currentVersion: null,
    currentSource: null,
    sourceKind: 'unknown',
    defaultChannel: 'stable',
    error: null,
  }
  private stateDir: string | null = null
  private savedChannel: UpdaterChannel | null = null
  private channel: UpdaterChannel = 'stable'
  private phase: UpdaterPhase = 'idle'
  private candidate: UpdaterCandidate | null = null
  private compatibility: UpdaterStatus['compatibility'] = null
  private legacy: UpdaterLegacyInfo | null = null
  private progress: UpdaterProgress | null = null
  private error: UpdaterErrorInfo | null = null
  private checkState: UpdaterCheckState = { status: 'never', checkedAt: null, errorCode: null, errorMessage: null }
  private lastUpdated: UpdaterLastUpdated | null = null
  private message: string | null = null
  private readonly lastCheckFinishedAt = new Map<UpdaterChannel, number>()
  private readonly timers = new Set<ReturnType<typeof setTimeout>>()
  private initPromise: Promise<void> | null = null
  private disposed = false
  private disposePromise: Promise<void> | null = null
  private lifetimeAbort = new AbortController()
  private activeCheckAbort: AbortController | null = null
  private checkGeneration = 0
  private installAbort: AbortController | null = null
  private installPromise: Promise<void> | null = null
  private installToken = 0
  private operationsPromise: Promise<UpdaterOperations> | null = null

  constructor(options: UpdaterControllerOptions = {}) {
    this.options = options
    this.now = options.now ?? (() => Date.now())
    this.fetchImpl = options.fetchImpl ?? fetch
  }

  private currentProfile(): UpdaterProfileInfo | undefined {
    const profile = this.options.getProfile ? this.options.getProfile() : this.options.profile
    return profile ?? undefined
  }

  private currentPluginManager(): UpdaterPluginManager | undefined {
    const manager = this.options.getPluginManager ? this.options.getPluginManager() : this.options.pluginManager
    return manager ?? undefined
  }

  private gitAvailable(): boolean {
    if (this.options.gitAvailable !== undefined) return this.options.gitAvailable
    const pmEnv = this.currentProfile()?.packageManager?.env ?? {}
    const env: Record<string, string | undefined> = { ...process.env }
    for (const [key, value] of Object.entries(pmEnv)) {
      for (const existing of Object.keys(env)) {
        if (process.platform === 'win32' && existing.toUpperCase() === key.toUpperCase()) delete env[existing]
      }
      env[key] = value
    }
    return detectGitAvailable(env)
  }

  private currentDshVersion(): string | null {
    if (this.options.getDshVersion) return this.options.getDshVersion()
    if (this.options.dshVersion !== undefined) return this.options.dshVersion
    return detectDshVersion().version
  }

  private dshInfo(): DshCompatibilityInfo {
    return resolveDshCompatibility(this.currentDshVersion())
  }

  /** Lazy initialization: profile inspection, persisted channel, interrupted-transaction recovery. Never blocks boot. */
  ready(): Promise<void> {
    if (!this.initPromise) this.initPromise = this.initialize()
    return this.initPromise
  }

  private async initialize(): Promise<void> {
    const profile = this.currentProfile()
    this.stateDir = this.options.stateDir !== undefined ? this.options.stateDir : defaultUpdaterStateDir(profile)
    const metadata = await this.readMetadata()
    this.metadata = metadata
    if (metadata.error) {
      this.phase = 'unavailable'
      this.error = {
        code: metadata.error.code,
        message: metadata.error.message,
        profileName: metadata.profileName,
        fromVersion: metadata.currentVersion,
        toVersion: null,
        recoveryCommand: null,
      }
    } else {
      this.phase = 'idle'
    }
    await this.loadPersistedState()
    this.channel = this.savedChannel ?? metadata.defaultChannel
    if (!metadata.error && profile && this.stateDir) {
      await this.recoverIfNeeded()
    }
    if (this.options.autoCheck === true && !this.disposed) {
      this.scheduleAutoCheck(this.options.autoCheckDelayMs ?? DEFAULT_AUTO_DELAY_MS)
    }
  }

  private async loadPersistedState(): Promise<void> {
    if (!this.stateDir) return
    try {
      const raw = await readFile(join(this.stateDir, 'state.json'), 'utf8')
      const parsed = JSON.parse(raw) as PersistedUpdaterState
      if (parsed?.schemaVersion !== 1) return
      this.savedChannel = isChannel(parsed.channel) ? parsed.channel : null
      const last = parsed.lastUpdated
      if (
        last &&
        typeof last.fromVersion === 'string' &&
        typeof last.toVersion === 'string' &&
        typeof last.at === 'string'
      ) {
        this.lastUpdated = { fromVersion: last.fromVersion, toVersion: last.toVersion, at: last.at }
      }
    } catch (error) {
      void error
    }
  }

  private async persistState(): Promise<void> {
    if (!this.stateDir) return
    const state: PersistedUpdaterState = {
      schemaVersion: 1,
      ...(this.savedChannel ? { channel: this.savedChannel } : {}),
      ...(this.lastUpdated ? { lastUpdated: this.lastUpdated } : {}),
    }
    try {
      await writeJsonAtomic(join(this.stateDir, 'state.json'), state)
    } catch (error) {
      void error
    }
  }

  private async recoverIfNeeded(): Promise<void> {
    const profile = this.currentProfile()
    if (!profile || !this.stateDir) return
    let journal
    try {
      journal = await readUpdaterJournal(this.stateDir)
      if (!journal) return
    } catch (error) {
      void error
      return
    }
    const operations = this.options.operations ?? (await this.resolveOperations(profile).catch((error: unknown) => {
      void error
      return undefined
    }))
    const result = await recoverPendingUpdaterTransaction({
      profile,
      stateDir: this.stateDir,
      packageName: UPDATER_PACKAGE_NAME,
      operations,
      pluginManager: this.currentPluginManager(),
      lockWaitMs: this.options.lockWaitMs,
      repairTimeoutMs: this.options.repairTimeoutMs,
      now: this.options.now,
      gitAvailable: this.gitAvailable(),
    })
    if (result.status === 'updated' && result.journal) {
      // Re-read the newly installed metadata before announcing the update.
      const refreshed = await this.readMetadata()
      if (!refreshed.error) this.metadata = refreshed
      this.lastUpdated = {
        fromVersion: result.journal.fromVersion,
        toVersion: result.journal.toVersion,
        at: new Date(this.now()).toISOString(),
      }
      await this.persistState()
      await clearUpdaterJournal(this.stateDir).catch((error: unknown) => {
        void error
      })
      this.phase = 'updated'
      this.candidate = null
      this.compatibility = null
      this.legacy = null
      this.error = null
      this.progress = null
      this.message = `已更新到 ${result.journal.toVersion}。`
      this.channel = this.savedChannel ?? this.metadata.defaultChannel
    } else if (result.status === 'rolled-back') {
      await clearUpdaterJournal(this.stateDir).catch((error: unknown) => {
        void error
      })
      this.phase = 'idle'
      this.message = result.message
    } else if (result.status === 'repair-failed') {
      const currentSource = this.metadata.currentSource
      const recoverySpec = repairInstallSpec(currentSource, journal.fromVersion, { gitAvailable: this.gitAvailable() })
      const recoveryCommand =
        recoverySpec && isSafeRecoverySpec(recoverySpec) && profile.name
          ? `dsh plugin --profile ${profile.name} add ${recoverySpec}`
          : null
      this.phase = 'failed'
      this.error = {
        code: 'UPDATE_REPAIR_FAILED',
        message: result.message ?? '上次更新中断后旧版本自动修复未完成，请在 DSH Plugins 页面或使用 DSH CLI 重新安装旧版本。',
        profileName: profile.name,
        fromVersion: journal.fromVersion,
        toVersion: journal.toVersion,
        recoveryCommand,
      }
      this.message = this.error.message
    }
  }

  private async readMetadata(): Promise<InstallMetadata> {
    const profile = this.currentProfile()
    const fallback: InstallMetadata = {
      profile: profile ?? null,
      profileName: profile?.name ?? null,
      currentVersion: null,
      currentSource: null,
      sourceKind: 'unknown',
      defaultChannel: 'stable',
      error: null,
    }
    if (!profile) {
      return {
        ...fallback,
        error: {
          code: 'UPDATE_PROFILE_UNAVAILABLE',
          message: '当前宿主未提供 DSH profile 信息，无法使用应用内更新。',
        },
      }
    }
    const installed = await readInstalledManifest(profile.dir, UPDATER_PACKAGE_NAME)
    if (!installed) {
      return {
        ...fallback,
        error: {
          code: 'UPDATE_PACKAGE_NOT_FOUND',
          message: '未找到已安装的科研智能体插件包，无法检查更新。',
        },
      }
    }
    if (!isValidReleaseVersion(installed.version)) {
      return {
        ...fallback,
        currentVersion: installed.version,
        error: {
          code: 'CURRENT_VERSION_INVALID',
          message: '当前安装版本不是合法的发布版本，无法自动更新。',
        },
      }
    }
    let source: string | null = null
    const manager = this.currentPluginManager()
    if (manager) {
      try {
        const bundles = await manager.listBundles({ names: [UPDATER_PACKAGE_NAME] })
        const row = bundles.find(bundle => bundle.name === UPDATER_PACKAGE_NAME)
        if (typeof row?.source === 'string' && row.source.trim()) source = row.source.trim()
      } catch (error) {
        void error
      }
    }
    if (!source) source = await readProfileDependency(profile.dir, UPDATER_PACKAGE_NAME)
    const safeSource = source ? stripSourceCredentials(source) : null
    const parsed = parseUpdaterSource(safeSource)
    return {
      profile,
      profileName: profile.name,
      currentVersion: installed.version,
      currentSource: safeSource,
      sourceKind: parsed.kind,
      defaultChannel: isPrereleaseVersion(installed.version) ? 'next' : 'stable',
      error: null,
    }
  }

  private applyMetadata(metadata: InstallMetadata): void {
    this.metadata = metadata
    if (this.savedChannel === null) this.channel = metadata.defaultChannel
  }

  private baseError(code: string, message: string, fromVersion: string | null = this.metadata.currentVersion, toVersion: string | null = null, recoveryCommand: string | null = null): UpdaterErrorInfo {
    return {
      code,
      message,
      profileName: this.metadata.profileName,
      fromVersion,
      toVersion,
      recoveryCommand,
    }
  }

  private buildLegacyInfo(candidate: UpdaterCandidate | null): UpdaterLegacyInfo {
    const profileName = this.metadata.profileName ?? '<profile>'
    const tag = candidate?.tag ?? 'vX.Y.Z'
    const spec = this.gitAvailable() ? `${UPDATER_SPEC_PREFIX}${tag}` : githubArchiveSpec(tag)
    const command = `dsh plugin --profile ${profileName} add ${spec}`
    const message = candidate
      ? `当前为固定提交安装，无法自动发现后续版本。可将插件迁移到版本标签源 ${candidate.tag}（一次性重装，保留科研数据），之后即可使用界面更新。`
      : `当前为固定提交安装，无法自动发现后续版本。当前通道暂无可用版本化标签；待有合法发布标签后，可在 DSH Plugins 页面或使用 DSH CLI 重装一次以进入更新轨道。`
    return {
      sourceSpec: this.metadata.currentSource ?? '',
      command,
      message,
      migrationAvailable: candidate !== null,
    }
  }

  /** Current status snapshot; safe for renderer (never contains tokens, raw pnpm logs or full local paths). */
  async getStatus(): Promise<UpdaterStatus> {
    await this.ready()
    const dsh = this.dshInfo()
    return {
      phase: this.phase,
      channel: this.channel,
      defaultChannel: this.metadata.defaultChannel,
      currentVersion: this.metadata.currentVersion,
      currentSource: this.metadata.currentSource,
      sourceKind: this.metadata.sourceKind,
      profileName: this.metadata.profileName,
      dsh,
      candidate: this.candidate,
      compatibility: this.compatibility,
      legacy: this.legacy,
      progress: this.progress,
      error: this.error,
      check: this.checkState,
      lastUpdated: this.lastUpdated,
      message: this.message,
    }
  }

  private staticStateMessage(sourceKind: UpdaterSourceKind): string | null {
    switch (sourceKind) {
      case 'local':
        return '当前为本地/开发安装，不提供应用内自动更新。'
      case 'registry':
        return null
      case 'other-repo':
        return '当前安装来源不是官方发布通道，不提供应用内自动更新。'
      case 'unknown':
        return '无法识别当前安装来源，不提供应用内自动更新。'
      default:
        return null
    }
  }

  private assertNotInstalling(): void {
    if (this.installPromise || this.phase === 'installing') {
      throw new UpdaterRequestError(409, 'UPDATE_IN_PROGRESS', '已有更新正在进行，请等待完成或取消。')
    }
  }

  private async resolveOperations(profile: UpdaterProfileInfo): Promise<UpdaterOperations> {
    if (this.options.operations) return this.options.operations
    if (!this.operationsPromise) {
      const loader = this.options.loadOperations ?? ((target: UpdaterProfileInfo) => loadUpdaterOperations(target))
      this.operationsPromise = loader(profile).catch((error: unknown) => {
        this.operationsPromise = null
        throw error
      })
    }
    return this.operationsPromise
  }

  private linkExternalSignal(abort: AbortController, external: AbortSignal | undefined): () => void {
    if (!external) return () => undefined
    if (external.aborted) {
      abort.abort()
      return () => undefined
    }
    const onAbort = () => abort.abort()
    external.addEventListener('abort', onAbort, { once: true })
    return () => external.removeEventListener('abort', onAbort)
  }

  /**
   * Check the selected channel. Manual checks always hit the API; auto checks respect the 10-minute cache TTL.
   * Failures never report "up-to-date": auto failures only record check state, manual failures clear stale candidates.
   */
  async check(
    force = true,
    options: { readonly manual?: boolean; readonly signal?: AbortSignal } = {},
  ): Promise<UpdaterStatus> {
    await this.ready()
    if (this.disposed) return this.getStatus()
    this.assertNotInstalling()
    const manual = options.manual ?? force
    const ttl = this.options.cacheTtlMs ?? CHECK_CACHE_TTL_MS
    const lastAt = this.lastCheckFinishedAt.get(this.channel)
    if (!force && lastAt !== undefined && this.now() - lastAt < ttl) return this.getStatus()

    const metadata = await this.readMetadata()
    this.applyMetadata(metadata)
    if (metadata.error) {
      this.phase = 'unavailable'
      this.error = this.baseError(metadata.error.code, metadata.error.message)
      this.candidate = null
      this.compatibility = null
      this.legacy = null
      this.checkState = { status: 'ok', checkedAt: new Date(this.now()).toISOString(), errorCode: null, errorMessage: null }
      return this.getStatus()
    }
    if (metadata.sourceKind !== 'tag' && metadata.sourceKind !== 'legacy-commit' && metadata.sourceKind !== 'registry') {
      this.phase = 'channel-unavailable'
      this.message = this.staticStateMessage(metadata.sourceKind)
      this.candidate = null
      this.compatibility = null
      this.legacy = null
      this.error = null
      this.checkState = { status: 'ok', checkedAt: new Date(this.now()).toISOString(), errorCode: null, errorMessage: null }
      return this.getStatus()
    }

    const previousAbort = this.activeCheckAbort
    if (previousAbort) previousAbort.abort()
    const abort = new AbortController()
    this.activeCheckAbort = abort
    const unlinkLifetime = this.linkExternalSignal(abort, this.lifetimeAbort.signal)
    const unlinkExternal = this.linkExternalSignal(abort, options.signal)
    const generation = ++this.checkGeneration

    try {
      const candidate = await discoverUpdaterRelease({
        channel: this.channel,
        currentVersion: metadata.currentVersion!,
        fetchImpl: this.fetchImpl,
        apiBaseUrl: this.options.apiBaseUrl,
        rawBaseUrl: this.options.rawBaseUrl,
        npmRegistryUrl: this.options.npmRegistryUrl,
        obsLatestUrl: this.options.obsLatestUrl,
        timeoutMs: this.options.requestTimeoutMs ?? 8000,
        signal: abort.signal,
      })
      if (generation !== this.checkGeneration || this.disposed) return this.getStatus()
      this.checkState = { status: 'ok', checkedAt: new Date(this.now()).toISOString(), errorCode: null, errorMessage: null }
      this.lastCheckFinishedAt.set(this.channel, this.now())
      this.error = null
      this.message = null
      this.compatibility = candidate
        ? checkUpdaterCompatibility(this.currentDshVersion(), { requiredDshRange: candidate.requiredDshRange })
        : null
      if (metadata.sourceKind === 'legacy-commit') {
        this.candidate = candidate
        this.phase = 'legacy-fixed-source'
        this.legacy = this.buildLegacyInfo(candidate)
        return this.getStatus()
      }
      this.legacy = null
      if (candidate) {
        if (!isCandidateEligible(metadata.currentVersion!, candidate.version, this.channel)) {
          this.candidate = null
          this.compatibility = null
          this.phase = this.channel === 'stable' && isPrereleaseVersion(metadata.currentVersion!) ? 'channel-unavailable' : 'up-to-date'
          if (this.phase === 'channel-unavailable') this.message = '暂无可用稳定版'
          return this.getStatus()
        }
        this.candidate = candidate
        this.phase = 'available'
        return this.getStatus()
      }
      this.candidate = null
      this.compatibility = null
      if (this.channel === 'stable' && isPrereleaseVersion(metadata.currentVersion!)) {
        this.phase = 'channel-unavailable'
        this.message = '暂无可用稳定版'
      } else {
        this.phase = 'up-to-date'
        this.message = '已是最新版本'
      }
      return this.getStatus()
    } catch (error) {
      if (generation !== this.checkGeneration || this.disposed) return this.getStatus()
      const code = error instanceof UpdaterDiscoveryError ? error.code : 'UPDATE_CHECK_FAILED'
      const message = error instanceof UpdaterDiscoveryError ? error.message : '检查更新失败，请稍后重试。'
      if (code === 'UPDATE_CHECK_CANCELLED') {
        // A superseded check (channel switch / dispose) must not overwrite newer state.
        if (abort.signal.aborted && generation !== this.checkGeneration) return this.getStatus()
      }
      this.checkState = { status: 'failed', checkedAt: new Date(this.now()).toISOString(), errorCode: code, errorMessage: message }
      this.lastCheckFinishedAt.set(this.channel, this.now())
      if (manual) {
        this.candidate = null
        this.compatibility = null
        this.error = null
        this.message = null
        if (metadata.sourceKind === 'legacy-commit') {
          this.phase = 'legacy-fixed-source'
          this.legacy = this.buildLegacyInfo(null)
        } else {
          this.phase = 'idle'
          this.legacy = null
        }
      } else if (metadata.sourceKind === 'legacy-commit' && this.phase !== 'legacy-fixed-source') {
        this.legacy = this.buildLegacyInfo(this.candidate)
      }
      return this.getStatus()
    } finally {
      unlinkLifetime()
      unlinkExternal()
      if (this.activeCheckAbort === abort) this.activeCheckAbort = null
    }
  }

  /** Switch channels, persist the choice, clear the old channel's candidate and force a fresh check. */
  async setChannel(channelInput: unknown): Promise<UpdaterStatus> {
    await this.ready()
    if (!isChannel(channelInput)) throw new UpdaterRequestError(400, 'INVALID_ARGS', '更新通道只能是 stable 或 next。')
    this.assertNotInstalling()
    const metadata = await this.readMetadata()
    this.applyMetadata(metadata)
    this.savedChannel = channelInput
    this.channel = channelInput
    this.candidate = null
    this.compatibility = null
    this.legacy = null
    this.checkState = { status: 'never', checkedAt: null, errorCode: null, errorMessage: null }
    this.progress = null
    this.error = null
    this.message = null
    await this.persistState()
    return this.check(true, { manual: true })
  }

  private requestFromBody(raw: unknown): UpdaterInstallRequest {
    if (raw === undefined || raw === null) return {}
    if (typeof raw !== 'object' || Array.isArray(raw)) throw new UpdaterRequestError(400, 'INVALID_ARGS', '安装请求格式无效。')
    const body = raw as Record<string, unknown>
    if (body.channel !== undefined && !isChannel(body.channel)) {
      throw new UpdaterRequestError(400, 'INVALID_ARGS', '更新通道只能是 stable 或 next。')
    }
    if (body.expectedVersion !== undefined && typeof body.expectedVersion !== 'string') {
      throw new UpdaterRequestError(400, 'INVALID_ARGS', 'expectedVersion 必须是字符串。')
    }
    if (body.migration !== undefined && typeof body.migration !== 'boolean') {
      throw new UpdaterRequestError(400, 'INVALID_ARGS', 'migration 必须是布尔值。')
    }
    return {
      ...(body.channel !== undefined ? { channel: body.channel as UpdaterChannel } : {}),
      ...(typeof body.expectedVersion === 'string' && body.expectedVersion.trim()
        ? { expectedVersion: body.expectedVersion.trim() }
        : {}),
      ...(typeof body.migration === 'boolean' ? { migration: body.migration } : {}),
    }
  }

  /**
   * Validate a user-requested update, then run the locked transaction in the background.
   * Returns immediately with the installing state; clients poll getStatus() for progress/result.
   */
  async install(rawBody?: unknown): Promise<UpdaterStatus> {
    await this.ready()
    if (this.disposed) throw new UpdaterRequestError(503, 'UPDATER_DISPOSED', '更新器已停止。')
    this.assertNotInstalling()
    const request = this.requestFromBody(rawBody)
    if (request.channel !== undefined && request.channel !== this.channel) {
      throw new UpdaterRequestError(409, 'UPDATE_CHANNEL_CHANGED', '更新通道已变化，请重新检查更新。')
    }
    const profile = this.currentProfile()
    if (!profile) throw new UpdaterRequestError(409, 'UPDATE_PROFILE_UNAVAILABLE', '当前宿主未提供 DSH profile 信息，无法更新。')
    if (!this.stateDir) throw new UpdaterRequestError(409, 'UPDATE_STATE_UNAVAILABLE', '无法确定更新器状态目录，更新未开始。')

    const metadata = await this.readMetadata()
    this.applyMetadata(metadata)
    if (metadata.error) {
      this.phase = 'unavailable'
      this.error = this.baseError(metadata.error.code, metadata.error.message)
      throw new UpdaterRequestError(409, metadata.error.code, metadata.error.message)
    }
    if (metadata.sourceKind === 'legacy-commit') {
      if (request.migration !== true) {
        throw new UpdaterRequestError(409, 'LEGACY_MIGRATION_REQUIRED', '当前为固定提交安装，请点击「迁移到版本标签源」并确认后再更新。')
      }
    } else if (metadata.sourceKind !== 'tag' && metadata.sourceKind !== 'registry') {
      throw new UpdaterRequestError(409, 'SOURCE_NOT_UPDATABLE', this.staticStateMessage(metadata.sourceKind) ?? '当前安装来源不支持应用内更新。')
    }

    // Always re-check before installing; never trust a candidate/spec supplied by the client or an old check.
    const checked = await this.check(true, { manual: true })
    const candidate = checked.candidate
    if (!candidate) {
      if (checked.check.status === 'failed') {
        throw new UpdaterRequestError(409, checked.check.errorCode ?? 'UPDATE_CHECK_FAILED', checked.check.errorMessage ?? '检查更新失败，请稍后重试。')
      }
      if (this.channel === 'stable' && metadata.currentVersion && isPrereleaseVersion(metadata.currentVersion)) {
        throw new UpdaterRequestError(409, 'NO_STABLE_RELEASE', '暂无可用稳定版')
      }
      throw new UpdaterRequestError(409, 'UPDATE_UNAVAILABLE', checked.message ?? '当前没有可用更新，请稍后重新检查。')
    }
    if (request.expectedVersion && request.expectedVersion !== candidate.version) {
      throw new UpdaterRequestError(409, 'UPDATE_CANDIDATE_CHANGED', '检测到可用版本已变化，请确认新版本后重试。')
    }
    const compatibility = checkUpdaterCompatibility(this.currentDshVersion(), { requiredDshRange: candidate.requiredDshRange })
    this.compatibility = compatibility
    if (compatibility.status !== 'compatible' && compatibility.status !== 'compatible-unverified') {
      const code =
        compatibility.status === 'needs-dsh'
          ? 'DSH_UPDATE_REQUIRED'
          : compatibility.status === 'incompatible-dsh'
            ? 'DSH_INCOMPATIBLE'
            : compatibility.status === 'unknown'
              ? 'DSH_VERSION_UNKNOWN'
              : 'TARGET_DSH_RANGE_INVALID'
      const message = compatibility.message ?? '目标版本与当前 DSH 版本不兼容，已拒绝安装。'
      this.error = this.baseError(code, message, metadata.currentVersion, candidate.version)
      throw new UpdaterRequestError(409, code, message)
    }

    let installSpec = installSpecForSource(metadata.sourceKind, candidate)
    let installSource: ReleaseDownloadSource = metadata.sourceKind === 'registry' ? 'npm' : 'github'
    const gitAvailable = this.gitAvailable()
    const artifactOptions = {
      channel: this.channel,
      currentVersion: metadata.currentVersion!,
      version: candidate.version,
      tag: candidate.tag,
      sourceKind: metadata.sourceKind,
      currentSource: metadata.currentSource,
      gitAvailable,
      fetchImpl: this.fetchImpl,
      apiBaseUrl: this.options.apiBaseUrl,
      rawBaseUrl: this.options.rawBaseUrl,
      npmRegistryUrl: this.options.npmRegistryUrl,
      obsLatestUrl: this.options.obsLatestUrl,
      timeoutMs: this.options.requestTimeoutMs ?? 8000,
    }
    try {
      const artifact = await resolveInstallArtifact({ ...artifactOptions, signal: this.lifetimeAbort.signal })
      if (this.disposed) throw new UpdaterRequestError(503, 'UPDATER_DISPOSED', '更新器已停止。')
      if (artifact.version !== candidate.version) {
        const message = `下载源版本 ${artifact.version} 与目标版本 ${candidate.version} 不一致，已拒绝安装。`
        this.error = this.baseError('RELEASE_VERSION_MISMATCH', message, metadata.currentVersion, candidate.version)
        throw new UpdaterRequestError(409, 'RELEASE_VERSION_MISMATCH', message)
      }
      if (!artifact.spec) {
        const where = artifact.installerUrl ? ` 可从 ${artifact.installerUrl} 获取 Windows 安装包。` : ''
        const message = `GitHub 与 npm 都没有 ${candidate.version} 的插件安装包，已拒绝安装。${where}`.trim()
        this.error = this.baseError('ALL_DOWNLOAD_SOURCES_FAILED', message, metadata.currentVersion, candidate.version)
        throw new UpdaterRequestError(409, 'ALL_DOWNLOAD_SOURCES_FAILED', message)
      }
      installSpec = artifact.spec
      installSource = artifact.source
      if (artifact.source === 'github' && metadata.sourceKind === 'registry') {
        this.message = `npm 尚未发布 ${candidate.version}，将改用官方 GitHub 标签源安装。`
      } else if (artifact.source === 'npm' && metadata.sourceKind !== 'registry') {
        this.message = `GitHub 安装产物不可用，将改用 npm 包 ${candidate.version} 安装。`
      } else if (artifact.source === 'obs') {
        this.message = `将从官方 OBS 镜像安装 ${candidate.version}。`
      }
    } catch (error) {
      if (error instanceof UpdaterRequestError) throw error
      if (this.disposed) throw new UpdaterRequestError(503, 'UPDATER_DISPOSED', '更新器已停止。')
      const code = error instanceof UpdaterDiscoveryError ? error.code : 'ALL_DOWNLOAD_SOURCES_FAILED'
      const message = error instanceof Error ? error.message : `无法下载 ${candidate.version} 的安装产物。`
      this.error = this.baseError(code, message, metadata.currentVersion, candidate.version)
      throw new UpdaterRequestError(409, code, message)
    }

    let operations: UpdaterOperations
    try {
      operations = await this.resolveOperations(profile)
      if (this.disposed) throw new UpdaterRequestError(503, 'UPDATER_DISPOSED', '更新器已停止。')
    } catch (error) {
      if (error instanceof UpdaterRequestError) throw error
      void error
      const message = '当前 DSH 宿主未提供原地更新所需的包管理能力；请在 DSH Plugins 页面或使用 DSH CLI 手动更新。'
      const recoveryCommand = candidate ? `dsh plugin --profile ${profile.name} add ${installSpec}` : null
      this.error = this.baseError('UPDATE_HOST_API_UNAVAILABLE', message, metadata.currentVersion, candidate.version, recoveryCommand)
      this.phase = 'failed'
      this.message = message
      throw new UpdaterRequestError(409, 'UPDATE_HOST_API_UNAVAILABLE', message)
    }

    const fromVersion = metadata.currentVersion!
    const toVersion = candidate.version
    const token = ++this.installToken
    const abort = new AbortController()
    this.installAbort = abort
    this.phase = 'installing'
    this.progress = {
      step: 'preparing',
      message: this.message ?? '正在准备更新…',
    }
    this.error = null
    this.message = null
    this.lastUpdated = null
    await this.persistState()
    this.installPromise = (async () => {
      try {
        const transactionOptions = {
          profile,
          stateDir: this.stateDir!,
          packageName: UPDATER_PACKAGE_NAME,
          operations,
          pluginManager: this.currentPluginManager(),
          lockWaitMs: this.options.lockWaitMs,
          idleTimeoutMs: this.options.idleTimeoutMs,
          repairTimeoutMs: this.options.repairTimeoutMs,
          managerPnpm: this.options.managerPnpm,
          now: this.options.now,
          gitAvailable,
        }
        const attempt = (spec: string) => runUpdaterTransaction(transactionOptions, {
          fromVersion,
          toVersion,
          spec,
          channel: this.channel,
          oldSource: metadata.currentSource,
          signal: abort.signal,
          onProgress: next => {
            if (this.installToken !== token || this.disposed) return
            this.progress = next
          },
        })
        const tried: ReleaseDownloadSource[] = []
        let source = installSource
        let spec = installSpec
        let result = await attempt(spec)
        // Only retry elsewhere when the old version came back untouched.
        while (
          !result.ok &&
          result.failureCode === 'UPDATE_INSTALL_FAILED' &&
          result.rolledBack &&
          !result.repaired &&
          !result.repairFailed &&
          !abort.signal.aborted &&
          !this.disposed
        ) {
          let next: { source: ReleaseDownloadSource; spec: string } | null = null
          if (source === 'github' && spec.startsWith(UPDATER_SPEC_PREFIX)) {
            next = { source, spec: githubArchiveSpec(candidate.tag) }
          } else {
            tried.push(source)
            let fallback: ResolvedInstallArtifact | null = null
            try {
              fallback = await resolveInstallArtifact({ ...artifactOptions, exclude: tried, signal: abort.signal })
            } catch (error) {
              void error
            }
            if (fallback?.spec && fallback.version === toVersion) next = { source: fallback.source, spec: fallback.spec }
          }
          if (abort.signal.aborted) {
            result = { ...result, failureCode: 'UPDATE_CANCELLED', message: `更新已取消。已恢复旧版本 ${fromVersion}，旧版本可继续运行。` }
            break
          }
          if (!next || this.disposed) break
          source = next.source
          spec = next.spec
          result = await attempt(spec)
        }
        if (this.installToken !== token) return
        this.progress = null
        if (result.ok) {
          this.phase = 'restart-required'
          this.error = null
          this.candidate = null
          this.compatibility = null
          this.legacy = null
          this.message = `已安装 ${toVersion}，重启 DSH 后生效。`
        } else {
          this.phase = 'failed'
          this.error = {
            code: result.failureCode ?? 'UPDATE_INSTALL_FAILED',
            message: result.message,
            profileName: metadata.profileName,
            fromVersion,
            toVersion,
            recoveryCommand: result.recoveryCommand,
          }
          this.message = result.message
          if (metadata.sourceKind === 'legacy-commit') this.legacy = this.buildLegacyInfo(this.candidate)
        }
      } catch (error) {
        void error
        if (this.installToken !== token) return
        const message = '更新未能完成，旧版本保持不变；请稍后重试。'
        this.phase = 'failed'
        this.progress = null
        this.error = this.baseError('UPDATE_INSTALL_FAILED', message, fromVersion, toVersion)
        this.message = message
      } finally {
        if (this.installToken === token) {
          this.installAbort = null
          this.installPromise = null
        }
      }
    })()
    return this.getStatus()
  }

  /** Request cancellation of the active install; the transaction restores the old version before settling. */
  async cancel(): Promise<UpdaterStatus> {
    await this.ready()
    if (!this.installAbort || !this.installPromise) {
      throw new UpdaterRequestError(409, 'NO_ACTIVE_UPDATE', '当前没有正在进行的更新。')
    }
    this.progress = { step: 'rolling-back', message: '正在取消更新并恢复旧版本…' }
    this.installAbort.abort()
    return this.getStatus()
  }

  /** Dismiss the one-time "updated to X" notice after the first status following restart. */
  async acknowledgeUpdated(): Promise<UpdaterStatus> {
    await this.ready()
    this.lastUpdated = null
    if (this.phase === 'updated') {
      this.phase = 'idle'
      this.message = null
    }
    await this.persistState()
    return this.getStatus()
  }

  /** Wait for the active background install to settle (used by tests and graceful shutdown). */
  async waitForInstall(): Promise<void> {
    await this.ready()
    const active = this.installPromise
    if (active) await active
  }

  private scheduleAutoCheck(delayMs: number): void {
    if (this.disposed) return
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      if (this.disposed) return
      if (this.installPromise || this.phase === 'installing') {
        this.scheduleAutoCheck(this.options.checkIntervalMs ?? CHECK_CACHE_TTL_MS)
        return
      }
      void this.check(false, { manual: false })
        .catch((error: unknown) => {
          void error
        })
        .finally(() => {
          if (!this.disposed) this.scheduleAutoCheck(this.options.checkIntervalMs ?? CHECK_CACHE_TTL_MS)
        })
    }, delayMs)
    timer.unref?.()
    this.timers.add(timer)
  }

  /** Stop timers, abort network checks and perform a bounded drain of any active install/repair. */
  dispose(): Promise<void> {
    if (this.disposePromise) return this.disposePromise
    this.disposed = true
    this.disposePromise = (async () => {
      for (const timer of this.timers) clearTimeout(timer)
      this.timers.clear()
      this.activeCheckAbort?.abort()
      this.checkGeneration += 1
      this.lifetimeAbort.abort()
      const activeInstall = this.installPromise
      if (activeInstall && this.installAbort) {
        this.installAbort.abort()
        const drainMs = this.options.disposeDrainMs ?? 10_000
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          await Promise.race([
            activeInstall.catch((error: unknown) => {
              void error
            }),
            new Promise<void>(resolve => {
              timer = setTimeout(resolve, drainMs)
            }),
          ])
        } finally {
          if (timer) clearTimeout(timer)
        }
      }
      this.installAbort = null
      this.installPromise = null
    })()
    return this.disposePromise
  }
}

function tryReadService<T>(ctx: Context, name: string): T | undefined {
  const candidate = ctx as unknown as {
    get?: (serviceName: string) => unknown
    [key: string]: unknown
  }
  try {
    if (typeof candidate.get === 'function') {
      const value = candidate.get(name)
      if (value !== undefined) return value as T
    }
  } catch (error) {
    void error
  }
  const direct = candidate[name]
  return direct === undefined ? undefined : (direct as T)
}

/** Build the updater controller wired to the DSH host services (profileContext, pluginManager). */
export function createContextUpdaterController(ctx: Context, options: UpdaterControllerOptions = {}): UpdaterController {
  return new UpdaterController({
    ...options,
    getProfile: options.getProfile ?? (() => tryReadService<UpdaterProfileInfo>(ctx, 'profileContext')),
    getPluginManager: options.getPluginManager ?? (() => tryReadService<UpdaterPluginManager>(ctx, 'pluginManager')),
  })
}

/** Route dispatcher for /werden/api/updater* (called by bridge after authentication/owner checks). */
export async function handleUpdaterRoute(
  controller: UpdaterController,
  route: string,
  methodInput: string,
  readBody: () => Promise<unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  const method = methodInput.toUpperCase()
  try {
    if (route === 'updater') {
      if (method !== 'GET') throw new UpdaterRequestError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
      return await controller.getStatus()
    }
    if (route === 'updater/check') {
      if (method !== 'POST') throw new UpdaterRequestError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
      return await controller.check(true, { manual: true, ...(signal ? { signal } : {}) })
    }
    if (route === 'updater/channel') {
      if (method !== 'PUT') throw new UpdaterRequestError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
      const body = await readBody()
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        throw new UpdaterRequestError(400, 'INVALID_ARGS', '通道请求格式无效。')
      }
      return await controller.setChannel((body as Record<string, unknown>).channel)
    }
    if (route === 'updater/install') {
      if (method !== 'POST') throw new UpdaterRequestError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
      return await controller.install(await readBody())
    }
    if (route === 'updater/cancel') {
      if (method !== 'POST') throw new UpdaterRequestError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
      return await controller.cancel()
    }
    if (route === 'updater/acknowledge') {
      if (method !== 'POST') throw new UpdaterRequestError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
      return await controller.acknowledgeUpdated()
    }
    throw new UpdaterRequestError(404, 'NOT_FOUND', '未知的更新器接口。')
  } catch (error) {
    if (error instanceof UpdaterRequestError) throw error
    void error
    throw new UpdaterRequestError(500, 'UPDATER_FAILED', '更新器服务异常，请稍后重试。')
  }
}

export { updaterJournalPath }
export type { UpdaterOperations, UpdaterPluginManager, UpdaterProfileInfo }
