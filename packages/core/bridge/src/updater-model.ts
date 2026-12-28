import semver from 'semver'
import type {
  UpdaterCandidate,
  UpdaterChannel,
  UpdaterDshCompatibility,
  UpdaterSourceKind,
} from '@werden-science/dsh-contracts'
import { DSH_UNVERIFIED_NOTICE } from '@werden-science/dsh-contracts'
import { resolveDshCompatibility } from './dsh-compatibility.ts'
import { compareReleaseVersions, isValidReleaseVersion, isPrereleaseVersion, parseReleaseTag } from './updater-version.ts'

export const UPDATER_PACKAGE_NAME = '@werden-science/dsh-science'
export const UPDATER_REPOSITORY_OWNER = 'YangAeronautics'
export const UPDATER_REPOSITORY_NAME = 'Werden-Science'
export const UPDATER_SPEC_PREFIX = `github:${UPDATER_REPOSITORY_OWNER}/${UPDATER_REPOSITORY_NAME}#`
export const UPDATER_API_BASE = 'https://api.github.com'
export const UPDATER_RAW_BASE = 'https://raw.githubusercontent.com'
export const UPDATER_NPM_REGISTRY = 'https://registry.npmjs.org'
export const UPDATER_RELEASE_HTML_PREFIX = `https://github.com/${UPDATER_REPOSITORY_OWNER}/${UPDATER_REPOSITORY_NAME}/releases/`

export interface ParsedUpdaterSource {
  readonly kind: UpdaterSourceKind
  readonly raw: string
  readonly tag: string | null
  readonly version: string | null
  /** Fixed official tag spec, present only for `tag` sources. */
  readonly spec: string | null
}

function isOfficialRepository(owner: string, repo: string): boolean {
  return (
    owner.toLowerCase() === UPDATER_REPOSITORY_OWNER.toLowerCase() &&
    repo.toLowerCase() === UPDATER_REPOSITORY_NAME.toLowerCase()
  )
}

function classifyGitHubSource(owner: string, repo: string, raw: string, ref: string | undefined): ParsedUpdaterSource {
  if (!isOfficialRepository(owner, repo)) {
    return { kind: 'other-repo', raw, tag: null, version: null, spec: null }
  }
  const fragment = ref?.trim() ?? ''
  const parsedTag = parseReleaseTag(fragment)
  if (parsedTag) {
    return {
      kind: 'tag',
      raw,
      tag: fragment,
      version: parsedTag.version,
      spec: `${UPDATER_SPEC_PREFIX}${fragment}`,
    }
  }
  // A 40-char commit, branch ref, missing ref, or malformed legacy version is a fixed source: never auto-updated.
  return { kind: 'legacy-commit', raw, tag: null, version: null, spec: null }
}

/** Parse the profile dependency / pluginManager source into the updater source model. */
export function parseUpdaterSource(rawInput: string | null | undefined): ParsedUpdaterSource {
  const raw = typeof rawInput === 'string' ? rawInput.trim() : ''
  if (!raw) return { kind: 'unknown', raw, tag: null, version: null, spec: null }

  const githubShorthand = /^github:([^/\s#]+)\/([^/\s#]+?)(?:#(.*))?$/i.exec(raw)
  if (githubShorthand) {
    const repo = githubShorthand[2]!.replace(/\.git$/i, '')
    return classifyGitHubSource(githubShorthand[1]!, repo, raw, githubShorthand[3])
  }
  const githubHttps = /^(?:git\+)?https:\/\/github\.com\/([^/\s#]+)\/([^/\s#]+?)(?:\.git)?(?:#(.*))?$/i.exec(raw)
  if (githubHttps) {
    return classifyGitHubSource(githubHttps[1]!, githubHttps[2]!, raw, githubHttps[3])
  }
  const githubSsh = /^(?:git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s#]+)\/([^/\s#]+?)(?:\.git)?(?:#(.*))?$/i.exec(raw)
  if (githubSsh) {
    return classifyGitHubSource(githubSsh[1]!, githubSsh[2]!, raw, githubSsh[3])
  }
  if (isRegistryInstallSpec(raw)) {
    return { kind: 'registry', raw, tag: null, version: registryVersionFromSpec(raw), spec: null }
  }
  if (
    /^(?:file:|link:|portal:|workspace:)/i.test(raw) ||
    /^[a-zA-Z]:[\\/]/.test(raw) ||
    /^[~.]?[\\/]/.test(raw) ||
    /\.(?:tgz|tar\.gz|tar)$/i.test(raw) ||
    /^https?:\/\//i.test(raw)
  ) {
    return { kind: 'local', raw, tag: null, version: null, spec: null }
  }
  return { kind: 'unknown', raw, tag: null, version: null, spec: null }
}

const REGISTRY_RANGE_RE = /^(?:\^|~|>=?|<=?)?\s*v?(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/

/** True when a profile dependency / pluginManager source is an npm registry install of the entry package. */
export function isRegistryInstallSpec(rawInput: string | null | undefined): boolean {
  const raw = typeof rawInput === 'string' ? rawInput.trim() : ''
  if (!raw) return false
  if (raw === UPDATER_PACKAGE_NAME || raw.startsWith(`${UPDATER_PACKAGE_NAME}@`)) return true
  if (raw.startsWith(`npm:${UPDATER_PACKAGE_NAME}`)) return true
  return REGISTRY_RANGE_RE.test(raw)
}

function registryVersionFromSpec(raw: string): string | null {
  const trimmed = raw.trim()
  if (trimmed === UPDATER_PACKAGE_NAME || trimmed === `npm:${UPDATER_PACKAGE_NAME}`) return null
  const prefixed = trimmed.startsWith(`npm:${UPDATER_PACKAGE_NAME}@`)
    ? trimmed.slice(`npm:${UPDATER_PACKAGE_NAME}@`.length)
    : trimmed.startsWith(`${UPDATER_PACKAGE_NAME}@`)
      ? trimmed.slice(`${UPDATER_PACKAGE_NAME}@`.length)
      : trimmed
  const version = prefixed.replace(/^(?:\^|~|>=?|<=?)\s*/, '')
  return semver.valid(version)
}

/** npm install spec for a discovered release version. Host-constructed; never copied from remote input. */
export function registryInstallSpec(version: string): string {
  return `${UPDATER_PACKAGE_NAME}@${version}`
}

/** Spec passed to `dsh plugin add` for the current install source. */
export function installSpecForSource(sourceKind: UpdaterSourceKind, candidate: { readonly version: string; readonly tag: string; readonly spec: string }): string {
  if (sourceKind === 'registry') return registryInstallSpec(candidate.version)
  return candidate.spec
}

/**
 * Compare an installed profile dependency / pluginManager source with the spec used for the update.
 * npm installs persist a bare version (`0.2.0`) rather than `@pkg@0.2.0`.
 */
export function updaterSpecsMatch(actual: string | null | undefined, expected: string): boolean {
  if (typeof actual !== 'string' || !actual.trim()) return false
  const left = actual.trim()
  const right = expected.trim()
  if (left === right) return true
  const leftParsed = parseUpdaterSource(left)
  const rightParsed = parseUpdaterSource(right)
  if (leftParsed.kind === 'tag' && rightParsed.kind === 'tag') return leftParsed.tag === rightParsed.tag
  if (leftParsed.kind === 'registry' && rightParsed.kind === 'registry') {
    if (leftParsed.version && rightParsed.version) return leftParsed.version === rightParsed.version
    return left === UPDATER_PACKAGE_NAME || right === UPDATER_PACKAGE_NAME
  }
  return false
}

/** Reconstruct a repair/reinstall spec from the pre-update source and version. */
export function repairInstallSpec(oldSource: string | null | undefined, fromVersion: string): string | null {
  const parsed = parseUpdaterSource(oldSource)
  if (parsed.kind === 'tag' && parsed.spec) return parsed.spec
  if (parsed.kind === 'registry' && isValidReleaseVersion(fromVersion)) return registryInstallSpec(fromVersion)
  if (typeof oldSource === 'string' && oldSource.trim()) return oldSource.trim()
  return null
}

export function isSafeRecoverySpec(spec: string): boolean {
  if (/^github:YangAeronautics\/Werden-Science#[A-Za-z0-9._-]+$/i.test(spec)) return true
  if (spec === UPDATER_PACKAGE_NAME) return true
  if (spec.startsWith(`${UPDATER_PACKAGE_NAME}@`) && isValidReleaseVersion(spec.slice(`${UPDATER_PACKAGE_NAME}@`.length))) return true
  return isValidReleaseVersion(spec)
}

/** Probe whether a published npm version of the entry package exists. */
export async function probeNpmPackageVersion(options: {
  readonly version: string
  readonly fetchImpl: typeof fetch
  readonly registryUrl?: string | undefined
  readonly timeoutMs?: number | undefined
  readonly signal?: AbortSignal | undefined
}): Promise<'available' | 'missing' | 'error'> {
  const registry = (options.registryUrl ?? UPDATER_NPM_REGISTRY).replace(/\/$/, '')
  const encoded = UPDATER_PACKAGE_NAME.replace('/', '%2f')
  const url = `${registry}/${encoded}/${encodeURIComponent(options.version)}`
  const timeoutMs = options.timeoutMs ?? 8000
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  timer.unref?.()
  const onAbort = () => controller.abort()
  options.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const response = await options.fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'Werden-Science-Updater' },
      signal: controller.signal,
    })
    if (response.status === 404) return 'missing'
    if (!response.ok) return 'error'
    return 'available'
  } catch (error) {
    void error
    return 'error'
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}

/** Stable channel rejects prereleases; Next accepts newer Next prereleases and stable promotions. */
export function isCandidateEligible(currentVersion: string, candidateVersion: string, channel: UpdaterChannel): boolean {
  if (!isValidReleaseVersion(currentVersion) || !isValidReleaseVersion(candidateVersion)) return false
  if (compareReleaseVersions(candidateVersion, currentVersion) <= 0) return false
  if (channel === 'stable' && isPrereleaseVersion(candidateVersion)) return false
  return true
}

/** Sanitize remote release text before exposing it to the renderer (plain text, bounded, no HTML). */
export function sanitizeReleaseText(raw: unknown, maxLength: number): string {
  if (typeof raw !== 'string') return ''
  const text = raw
    .replace(/\r\n?/g, '\n')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return text.slice(0, maxLength).trim()
}

function sanitizeTitle(raw: unknown, fallback: string): string {
  return sanitizeReleaseText(raw, 200) || fallback
}

function parsePublishedAt(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/**
 * Compare the running DSH host with a candidate package's engines.dsh range.
 * - Lower than the range minimum: needs-dsh ("需要先升级 DeepSeek Harness").
 * - Different incompatibility (e.g. host above the upper bound): incompatible-dsh.
 * - Accepted by the candidate but outside our verified range (e.g. rc.5): allowed with strategy B notice.
 */
export function checkUpdaterCompatibility(
  currentDshInput: string | null | undefined,
  target: { readonly requiredDshRange: string | null | undefined },
): UpdaterDshCompatibility {
  const currentDsh =
    typeof currentDshInput === 'string' && semver.valid(currentDshInput.trim()) !== null
      ? semver.valid(currentDshInput.trim())
      : null
  const requiredDshRange = typeof target.requiredDshRange === 'string' ? target.requiredDshRange.trim() : ''
  const validRange = Boolean(requiredDshRange) && semver.validRange(requiredDshRange, { includePrerelease: true }) !== null
  if (!validRange) {
    return {
      status: 'invalid-target',
      currentDsh,
      requiredDshRange: requiredDshRange || null,
      minimumDsh: null,
      message: '目标版本声明的 DSH 兼容范围无法解析，已拒绝安装。',
      upgradeMethod: null,
    }
  }
  let minimumDsh: string | null = null
  try {
    minimumDsh = semver.minVersion(requiredDshRange, { includePrerelease: true })?.version ?? null
  } catch (error) {
    void error
    minimumDsh = null
  }
  if (!currentDsh) {
    return {
      status: 'unknown',
      currentDsh: null,
      requiredDshRange,
      minimumDsh,
      message: '无法确认当前 DeepSeek Harness 版本，无法验证更新兼容性，已拒绝安装。',
      upgradeMethod: '请先确认当前 DSH 版本并升级到目标版本要求的版本后再重试。',
    }
  }
  if (semver.satisfies(currentDsh, requiredDshRange, { includePrerelease: true })) {
    const host = resolveDshCompatibility(currentDsh)
    if (host.status === 'verified') {
      return {
        status: 'compatible',
        currentDsh,
        requiredDshRange,
        minimumDsh,
        message: null,
        upgradeMethod: null,
      }
    }
    return {
      status: 'compatible-unverified',
      currentDsh,
      requiredDshRange,
      minimumDsh,
      message: `当前 DSH 版本尚未经过我们验证${host.notice && host.notice !== DSH_UNVERIFIED_NOTICE ? `：${host.notice}` : ''}（已验证范围：${host.verifiedLabel}）。更新可继续安装，如遇异常请反馈。`,
      upgradeMethod: null,
    }
  }
  const belowMinimum = minimumDsh !== null && semver.lt(currentDsh, minimumDsh, { includePrerelease: true })
  if (belowMinimum) {
    return {
      status: 'needs-dsh',
      currentDsh,
      requiredDshRange,
      minimumDsh,
      message:
        `需要先升级 DeepSeek Harness：当前 DSH ${currentDsh}，目标版本要求 ${requiredDshRange}` +
        `${minimumDsh ? `（最低 ${minimumDsh}）` : ''}。`,
      upgradeMethod:
        `请通过 DeepSeek Harness 桌面端更新或官方安装包，将 DSH 升级到满足 ${requiredDshRange}` +
        `${minimumDsh ? `（最低 ${minimumDsh}）` : ''} 的版本；升级后重启 DSH，再回到「设置 → 关于与更新」重试。`,
    }
  }
  return {
    status: 'incompatible-dsh',
    currentDsh,
    requiredDshRange,
    minimumDsh,
    message: `当前 DSH ${currentDsh} 不在目标版本要求的兼容范围 ${requiredDshRange} 内，无法安装。`,
    upgradeMethod:
      `请将 DeepSeek Harness 调整为满足 ${requiredDshRange}${minimumDsh ? `（最低 ${minimumDsh}）` : ''} 的官方支持版本，重启 DSH 后再重试。`,
  }
}

export class UpdaterDiscoveryError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'UpdaterDiscoveryError'
  }
}

export interface DiscoveryOptions {
  readonly channel: UpdaterChannel
  readonly currentVersion: string
  readonly fetchImpl: typeof fetch
  readonly apiBaseUrl?: string | undefined
  readonly rawBaseUrl?: string | undefined
  readonly timeoutMs?: number | undefined
  readonly signal?: AbortSignal | undefined
  readonly maxPages?: number | undefined
  readonly now?: (() => number) | undefined
}

interface GitHubRelease {
  readonly tag_name?: unknown
  readonly name?: unknown
  readonly body?: unknown
  readonly draft?: unknown
  readonly prerelease?: unknown
  readonly published_at?: unknown
  readonly html_url?: unknown
}

function assertHttpsUrl(url: string): void {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch (error) {
    void error
    throw new UpdaterDiscoveryError('UPDATE_CHECK_INVALID_URL', '更新源地址无效。')
  }
  if (parsed.protocol !== 'https:') {
    throw new UpdaterDiscoveryError('UPDATE_CHECK_INVALID_URL', '更新源必须使用 HTTPS。')
  }
}

async function requestGitHubJson(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  outerSignal: AbortSignal | undefined,
  acceptNotFound = false,
): Promise<unknown | null> {
  assertHttpsUrl(url)
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  timer.unref?.()
  const onAbort = () => controller.abort()
  outerSignal?.addEventListener('abort', onAbort, { once: true })
  try {
    let response: Response
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Werden-Science-Updater' },
        signal: controller.signal,
      })
    } catch (error) {
      void error
      if (outerSignal?.aborted) throw new UpdaterDiscoveryError('UPDATE_CHECK_CANCELLED', '更新检查已取消。')
      if (timedOut) throw new UpdaterDiscoveryError('UPDATE_CHECK_TIMEOUT', '检查更新超时，请稍后重试。')
      throw new UpdaterDiscoveryError('UPDATE_CHECK_NETWORK', '无法连接更新服务，请检查网络后重试。')
    }
    if (response.status === 404 && acceptNotFound) return null
    if (response.status === 403 || response.status === 429) {
      throw new UpdaterDiscoveryError('GITHUB_RATE_LIMITED', 'GitHub 接口请求受限，请稍后重试。')
    }
    if (!response.ok) {
      throw new UpdaterDiscoveryError('GITHUB_HTTP_ERROR', `更新服务返回异常状态（HTTP ${response.status}）。`)
    }
    try {
      return (await response.json()) as unknown
    } catch (error) {
      void error
      throw new UpdaterDiscoveryError('INVALID_RELEASE_DATA', '更新服务返回的数据无法解析。')
    }
  } finally {
    clearTimeout(timer)
    outerSignal?.removeEventListener('abort', onAbort)
  }
}

function validateReleaseHtmlUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith(UPDATER_RELEASE_HTML_PREFIX)) return null
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:' || parsed.origin !== 'https://github.com') return null
    return value
  } catch (error) {
    void error
    return null
  }
}

interface ParsedRelease {
  readonly version: string
  readonly tag: string
  readonly title: string
  readonly notes: string
  readonly publishedAt: string | null
  readonly htmlUrl: string
  readonly prerelease: boolean
}

function parseRelease(raw: unknown): ParsedRelease | null {
  if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) return null
  const release = raw as GitHubRelease
  if (release.draft === true) return null
  const tag = typeof release.tag_name === 'string' ? release.tag_name : ''
  const parsedTag = parseReleaseTag(tag)
  if (!parsedTag) return null
  const htmlUrl = validateReleaseHtmlUrl(release.html_url)
  if (!htmlUrl) return null
  return {
    version: parsedTag.version,
    tag,
    title: sanitizeTitle(release.name, tag),
    notes: sanitizeReleaseText(release.body, 4000),
    publishedAt: parsePublishedAt(release.published_at),
    htmlUrl,
    prerelease: parsedTag.prerelease,
  }
}

function releaseList(raw: unknown): GitHubRelease[] {
  if (!Array.isArray(raw)) throw new UpdaterDiscoveryError('INVALID_RELEASE_DATA', '更新服务返回的版本列表无法解析。')
  return raw as GitHubRelease[]
}

async function listReleases(
  apiBase: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  maxPages: number,
): Promise<GitHubRelease[]> {
  const releases: GitHubRelease[] = []
  for (let page = 1; page <= maxPages; page += 1) {
    const url = `${apiBase}/repos/${UPDATER_REPOSITORY_OWNER}/${UPDATER_REPOSITORY_NAME}/releases?per_page=100&page=${page}`
    const raw = await requestGitHubJson(url, fetchImpl, timeoutMs, signal)
    const rows = releaseList(raw)
    releases.push(...rows)
    if (rows.length < 100) break
  }
  return releases
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isSafeRelativeManifestPath(value: string): boolean {
  const trimmed = value.trim()
  return (
    trimmed.length > 0 &&
    !trimmed.includes('\\') &&
    !trimmed.startsWith('/') &&
    !trimmed.split('/').includes('..')
  )
}

/** Validate the entry package manifest used for both source-tree and prebuilt-distribution trees. */
export function validateTargetManifest(raw: unknown, expectedVersion: string): { requiredDshRange: string } {
  if (!isPlainRecord(raw)) {
    throw new UpdaterDiscoveryError('TARGET_MANIFEST_INVALID', '目标版本的包清单格式无效，已拒绝更新。')
  }
  const manifest = raw as {
    name?: unknown
    version?: unknown
    private?: unknown
    main?: unknown
    exports?: unknown
    engines?: { dsh?: unknown }
    dsh?: { bundle?: { patch?: unknown } }
  }
  const enginesDsh = typeof manifest.engines?.dsh === 'string' ? manifest.engines.dsh.trim() : ''
  if (
    manifest.name !== UPDATER_PACKAGE_NAME ||
    manifest.version !== expectedVersion ||
    manifest.private === true
  ) {
    throw new UpdaterDiscoveryError('TARGET_MANIFEST_INVALID', '目标版本的包清单与发布标签不一致，已拒绝更新。')
  }
  if (!enginesDsh || semver.validRange(enginesDsh, { includePrerelease: true }) === null) {
    throw new UpdaterDiscoveryError('TARGET_MANIFEST_INVALID', '目标版本未声明有效的 DSH 兼容范围，已拒绝更新。')
  }
  const main = typeof manifest.main === 'string' ? manifest.main.trim() : ''
  const hasExports = typeof manifest.exports === 'string' || isPlainRecord(manifest.exports)
  if ((!main && !hasExports) || (main.length > 0 && !isSafeRelativeManifestPath(main))) {
    throw new UpdaterDiscoveryError('TARGET_MANIFEST_INVALID', '目标版本未声明有效的入口清单，已拒绝更新。')
  }
  const bundlePatch =
    isPlainRecord(manifest.dsh) && isPlainRecord(manifest.dsh.bundle) && typeof manifest.dsh.bundle.patch === 'string'
      ? manifest.dsh.bundle.patch.trim()
      : ''
  if (!bundlePatch || !isSafeRelativeManifestPath(bundlePatch)) {
    throw new UpdaterDiscoveryError('TARGET_MANIFEST_INVALID', '目标版本未声明有效的 dsh.bundle 插件清单，已拒绝更新。')
  }
  return { requiredDshRange: enginesDsh }
}

async function fetchTargetManifest(
  tag: string,
  expectedVersion: string,
  rawBase: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<{ requiredDshRange: string }> {
  const tagPath = encodeURIComponent(tag)
  const repoPath = `${rawBase}/${UPDATER_REPOSITORY_OWNER}/${UPDATER_REPOSITORY_NAME}/${tagPath}`
  // Source-tree releases keep the entry bundle at packages/bundle/science/package.json. Audited prebuilt
  // distribution trees only contain the entry bundle package at the repository root (root package.json is the
  // @werden-science/dsh-science manifest with dsh.bundle). Prefer the source path; fall back only when it is
  // missing (404), never when it exists but is invalid or the request failed for another reason.
  const sourceTreeUrl = `${repoPath}/packages/bundle/science/package.json`
  const prebuiltRootUrl = `${repoPath}/package.json`
  let raw = await requestGitHubJson(sourceTreeUrl, fetchImpl, timeoutMs, signal, true)
  if (raw === null) {
    raw = await requestGitHubJson(prebuiltRootUrl, fetchImpl, timeoutMs, signal, true)
    if (raw === null) {
      throw new UpdaterDiscoveryError('TARGET_MANIFEST_UNAVAILABLE', '无法读取目标版本的兼容信息，请稍后重试。')
    }
  }
  return validateTargetManifest(raw, expectedVersion)
}

/**
 * Discover the single best eligible release for the selected channel from the public GitHub Releases API.
 * Throws UpdaterDiscoveryError on network/rate-limit/manifest failures — never returns null for a failed check.
 */
export async function discoverUpdaterRelease(options: DiscoveryOptions): Promise<UpdaterCandidate | null> {
  if (!isValidReleaseVersion(options.currentVersion)) {
    throw new UpdaterDiscoveryError('CURRENT_VERSION_INVALID', '当前安装版本不是合法的发布版本，无法检查更新。')
  }
  const apiBase = (options.apiBaseUrl ?? UPDATER_API_BASE).replace(/\/$/, '')
  const rawBase = (options.rawBaseUrl ?? UPDATER_RAW_BASE).replace(/\/$/, '')
  const timeoutMs = options.timeoutMs ?? 8000
  const maxPages = options.maxPages ?? 5
  const releases: GitHubRelease[] = []

  if (options.channel === 'stable') {
    const latestUrl = `${apiBase}/repos/${UPDATER_REPOSITORY_OWNER}/${UPDATER_REPOSITORY_NAME}/releases/latest`
    const latestRaw = await requestGitHubJson(latestUrl, options.fetchImpl, timeoutMs, options.signal, true)
    const latest = latestRaw === null ? null : parseRelease(latestRaw)
    if (latest !== null && !latest.prerelease && !latestRawIsPrerelease(latestRaw)) {
      if (!isCandidateEligible(options.currentVersion, latest.version, 'stable')) return null
      const manifest = await fetchTargetManifest(latest.tag, latest.version, rawBase, options.fetchImpl, timeoutMs, options.signal)
      return {
        version: latest.version,
        tag: latest.tag,
        spec: `${UPDATER_SPEC_PREFIX}${latest.tag}`,
        channel: 'stable',
        title: latest.title,
        notes: latest.notes,
        publishedAt: latest.publishedAt,
        htmlUrl: latest.htmlUrl,
        requiredDshRange: manifest.requiredDshRange,
        prerelease: false,
      }
    }
    // Historical latest releases use the retired v0.1.0-rN tag scheme; fall back to scanning all releases.
    releases.push(...(await listReleases(apiBase, options.fetchImpl, timeoutMs, options.signal, maxPages)))
  } else {
    releases.push(...(await listReleases(apiBase, options.fetchImpl, timeoutMs, options.signal, maxPages)))
  }

  let best: ParsedRelease | null = null
  for (const raw of releases) {
    const parsed = parseRelease(raw)
    if (!parsed) continue
    // Stable rejects any prerelease; Next accepts Next prereleases and stable promotions. A stable tag flagged as a
    // prerelease is inconsistent and is not treated as a stable promotion.
    if (options.channel === 'stable' && parsed.prerelease) continue
    if (!parsed.prerelease && latestRawIsPrerelease(raw)) continue
    if (!isCandidateEligible(options.currentVersion, parsed.version, options.channel)) continue
    if (!best || compareReleaseVersions(parsed.version, best.version) > 0) best = parsed
  }
  if (!best) return null
  const manifest = await fetchTargetManifest(best.tag, best.version, rawBase, options.fetchImpl, timeoutMs, options.signal)
  return {
    version: best.version,
    tag: best.tag,
    spec: `${UPDATER_SPEC_PREFIX}${best.tag}`,
    channel: options.channel,
    title: best.title,
    notes: best.notes,
    publishedAt: best.publishedAt,
    htmlUrl: best.htmlUrl,
    requiredDshRange: manifest.requiredDshRange,
    prerelease: best.prerelease,
  }
}

function latestRawIsPrerelease(raw: unknown): boolean {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) && (raw as GitHubRelease).prerelease === true
}
