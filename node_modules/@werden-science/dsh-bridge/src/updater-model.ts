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
export const UPDATER_ARCHIVE_PREFIX = `https://github.com/${UPDATER_REPOSITORY_OWNER}/${UPDATER_REPOSITORY_NAME}/archive/refs/tags/`
export const UPDATER_API_BASE = 'https://api.github.com'
export const UPDATER_RAW_BASE = 'https://raw.githubusercontent.com'
export const UPDATER_NPM_REGISTRY = 'https://registry.npmjs.org'
export const UPDATER_OBS_LATEST_URL =
  'https://werden-download.obs.cn-east-3.myhuaweicloud.com/werden-science/installer/latest.json'
export const UPDATER_OBS_PUBLIC_BASE = 'https://werden-download.obs.cn-east-3.myhuaweicloud.com'
export const UPDATER_OBS_PLUGIN_PREFIX = `${UPDATER_OBS_PUBLIC_BASE}/werden-science/installer/plugins/`
export const UPDATER_RELEASE_HTML_PREFIX = `https://github.com/${UPDATER_REPOSITORY_OWNER}/${UPDATER_REPOSITORY_NAME}/releases/`
export const RELEASE_NOTES_UNAVAILABLE = '更新说明暂时无法获取。'
export type ReleaseDiscoverySource = 'github' | 'npm' | 'obs'
export type ReleaseDownloadSource = 'github' | 'npm' | 'obs'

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
  const githubArchive = /^https:\/\/github\.com\/([^/\s#?]+)\/([^/\s#?]+)\/archive\/refs\/tags\/([^/\s#?]+)\.tar\.gz$/i.exec(raw)
  if (githubArchive) {
    if (!isOfficialRepository(githubArchive[1]!, githubArchive[2]!)) {
      return { kind: 'other-repo', raw, tag: null, version: null, spec: null }
    }
    const tag = githubArchive[3]!
    const parsedTag = parseReleaseTag(tag)
    if (parsedTag) return { kind: 'tag', raw, tag, version: parsedTag.version, spec: githubArchiveSpec(tag) }
    return { kind: 'legacy-commit', raw, tag: null, version: null, spec: null }
  }
  const obsBundle = /^https:\/\/werden-download\.obs\.cn-east-3\.myhuaweicloud\.com\/werden-science\/installer\/plugins\/([^/\s#?]+)\/werden-science-bundle-([^/\s#?]+)\.tgz$/.exec(raw)
  if (obsBundle && obsBundle[1] === obsBundle[2] && isValidReleaseVersion(obsBundle[1]!)) {
    const version = obsBundle[1]!
    return { kind: 'tag', raw, tag: `v${version}`, version, spec: obsBundleSpec(version) }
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

/** GitHub tag archive URL. pnpm downloads it over HTTPS without git. Host-constructed from a validated tag. */
export function githubArchiveSpec(tag: string): string {
  return `${UPDATER_ARCHIVE_PREFIX}${tag}.tar.gz`
}

/** Immutable OBS mirror of the prebuilt distribution bundle. Host-constructed from a validated version. */
export function obsBundleSpec(version: string): string {
  return `${UPDATER_OBS_PLUGIN_PREFIX}${version}/werden-science-bundle-${version}.tgz`
}

export type UpdaterTagForm = 'git' | 'archive' | 'obs'

/** Which transport an official tag source was installed through. */
export function updaterTagForm(rawInput: string | null | undefined): UpdaterTagForm | null {
  const parsed = parseUpdaterSource(rawInput)
  if (parsed.kind !== 'tag' || !parsed.spec) return null
  if (parsed.spec.startsWith(UPDATER_ARCHIVE_PREFIX)) return 'archive'
  if (parsed.spec.startsWith(UPDATER_OBS_PLUGIN_PREFIX)) return 'obs'
  return 'git'
}

/** npm install spec for a discovered release version. Host-constructed; never copied from remote input. */
export function registryInstallSpec(version: string): string {
  return `${UPDATER_PACKAGE_NAME}@${version}`
}

/**
 * Spec to pass to `pnpm add`. A bare HTTP(S) tarball makes pnpm re-resolve every existing URL dependency,
 * so replacing one URL source with another fails when the old host is unreachable. Naming the package keeps
 * the resolution to the new URL and pnpm still records the bare URL.
 */
export function updaterAddSpec(packageName: string, spec: string): string {
  return /^https?:\/\//i.test(spec) ? `${packageName}@${spec}` : spec
}

/** Manual `dsh plugin add` command shown to the user; uses the same spec form as the automatic install. */
export function updaterCliCommand(profileName: string, spec: string, packageName: string = UPDATER_PACKAGE_NAME): string {
  return `dsh plugin --profile ${profileName} add ${updaterAddSpec(packageName, spec)}`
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
export function repairInstallSpec(
  oldSource: string | null | undefined,
  fromVersion: string,
  options: { readonly gitAvailable?: boolean | undefined } = {},
): string | null {
  const parsed = parseUpdaterSource(oldSource)
  if (parsed.kind === 'tag' && parsed.spec && parsed.tag) {
    if (options.gitAvailable === false && parsed.spec.startsWith(UPDATER_SPEC_PREFIX)) return githubArchiveSpec(parsed.tag)
    return parsed.spec
  }
  if (parsed.kind === 'registry' && isValidReleaseVersion(fromVersion)) return registryInstallSpec(fromVersion)
  if (typeof oldSource === 'string' && oldSource.trim()) return oldSource.trim()
  return null
}

export function isSafeRecoverySpec(spec: string): boolean {
  if (/^github:YangAeronautics\/Werden-Science#[A-Za-z0-9._-]+$/i.test(spec)) return true
  const parsed = parseUpdaterSource(spec)
  if (parsed.kind === 'tag' && parsed.spec === spec) return true
  if (spec === UPDATER_PACKAGE_NAME) return true
  return spec.startsWith(`${UPDATER_PACKAGE_NAME}@`) && isValidReleaseVersion(spec.slice(`${UPDATER_PACKAGE_NAME}@`.length))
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

/** Bound for sanitized GitHub Release bodies shown in the bell and updater. */
export const RELEASE_NOTES_MAX_LENGTH = 16_000

/** Sanitize remote release text before exposing it to the renderer (plain text, bounded, no HTML). */

export function sanitizeReleaseText(raw: unknown, maxLength: number): string {
  if (typeof raw !== 'string') return ''
  const text = raw
    .replace(/\r\n?/g, '\n')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    // Only strip real HTML tags. Semver ranges (`<0.4.0-0`) and placeholders
    // (`<你的 Web profile>`) must stay in the GitHub Release body.
    .replace(/<\/?[A-Za-z][A-Za-z0-9:-]*(?:\s[^>]*)?>/g, ' ')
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
  readonly npmRegistryUrl?: string | undefined
  readonly obsLatestUrl?: string | undefined
  readonly timeoutMs?: number | undefined
  readonly signal?: AbortSignal | undefined
  readonly maxPages?: number | undefined
  readonly now?: (() => number) | undefined
}

export interface LatestStableRelease {
  readonly version: string
  readonly tag: string
  readonly title: string
  readonly notes: string
  readonly notesAvailable: boolean
  readonly publishedAt: string | null
  readonly htmlUrl: string
  readonly discoverySource: ReleaseDiscoverySource
  readonly requiredDshRange: string | null
}

export interface ResolvedInstallArtifact {
  readonly source: ReleaseDownloadSource
  readonly version: string
  readonly spec: string | null
  readonly installerUrl: string | null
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
    notes: sanitizeReleaseText(release.body, RELEASE_NOTES_MAX_LENGTH),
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

async function requestHttpsJson(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  outerSignal: AbortSignal | undefined,
  accept: string,
): Promise<unknown> {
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
        headers: { Accept: accept, 'User-Agent': 'Werden-Science-Updater' },
        signal: controller.signal,
      })
    } catch (error) {
      void error
      if (outerSignal?.aborted) throw new UpdaterDiscoveryError('UPDATE_CHECK_CANCELLED', '更新检查已取消。')
      if (timedOut) throw new UpdaterDiscoveryError('UPDATE_CHECK_TIMEOUT', '检查更新超时，请稍后重试。')
      throw new UpdaterDiscoveryError('UPDATE_CHECK_NETWORK', '无法连接更新服务，请检查网络后重试。')
    }
    if (response.status === 404) throw new UpdaterDiscoveryError('UPDATE_SOURCE_MISSING', '更新源没有该版本。')
    if (response.status === 403 || response.status === 429) {
      throw new UpdaterDiscoveryError('UPDATE_SOURCE_RATE_LIMITED', '更新源请求受限，请稍后重试。')
    }
    if (!response.ok) {
      throw new UpdaterDiscoveryError('UPDATE_SOURCE_HTTP_ERROR', `更新源返回异常状态（HTTP ${response.status}）。`)
    }
    try {
      return (await response.json()) as unknown
    } catch (error) {
      void error
      throw new UpdaterDiscoveryError('INVALID_RELEASE_DATA', '更新源返回的数据无法解析。')
    }
  } finally {
    clearTimeout(timer)
    outerSignal?.removeEventListener('abort', onAbort)
  }
}

function githubReleaseHtmlUrl(tag: string): string {
  return `${UPDATER_RELEASE_HTML_PREFIX}tag/${tag}`
}

async function fetchGitHubReleaseByTag(
  tag: string,
  apiBase: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<ParsedRelease | null> {
  const url = `${apiBase}/repos/${UPDATER_REPOSITORY_OWNER}/${UPDATER_REPOSITORY_NAME}/releases/tags/${encodeURIComponent(tag)}`
  try {
    const raw = await requestGitHubJson(url, fetchImpl, timeoutMs, signal, true)
    if (raw === null) return null
    const parsed = parseRelease(raw)
    if (!parsed || parsed.prerelease || latestRawIsPrerelease(raw)) return null
    return parsed
  } catch (error) {
    if (error instanceof UpdaterDiscoveryError && error.code === 'UPDATE_CHECK_CANCELLED') throw error
    return null
  }
}

async function discoverGitHubStableRelease(
  options: DiscoveryOptions,
  apiBase: string,
  timeoutMs: number,
  maxPages: number,
): Promise<ParsedRelease | 'unusable' | null> {
  const latestUrl = `${apiBase}/repos/${UPDATER_REPOSITORY_OWNER}/${UPDATER_REPOSITORY_NAME}/releases/latest`
  const latestRaw = await requestGitHubJson(latestUrl, options.fetchImpl, timeoutMs, options.signal, true)
  const latest = latestRaw === null ? null : parseRelease(latestRaw)
  if (latest !== null && !latest.prerelease && !latestRawIsPrerelease(latestRaw)) return latest
  const releases = await listReleases(apiBase, options.fetchImpl, timeoutMs, options.signal, maxPages)
  let best: ParsedRelease | null = null
  for (const raw of releases) {
    const parsed = parseRelease(raw)
    if (!parsed || parsed.prerelease || latestRawIsPrerelease(raw)) continue
    if (!best || compareReleaseVersions(parsed.version, best.version) > 0) best = parsed
  }
  return best ?? 'unusable'
}

async function discoverNpmStableVersion(
  options: DiscoveryOptions,
  timeoutMs: number,
): Promise<{ version: string; requiredDshRange: string | null; publishedAt: string | null }> {
  const registry = (options.npmRegistryUrl ?? UPDATER_NPM_REGISTRY).replace(/\/$/, '')
  const encoded = UPDATER_PACKAGE_NAME.replace('/', '%2f')
  const raw = await requestHttpsJson(
    `${registry}/${encoded}/latest`,
    options.fetchImpl,
    timeoutMs,
    options.signal,
    'application/json',
  )
  if (!isPlainRecord(raw)) throw new UpdaterDiscoveryError('INVALID_RELEASE_DATA', 'npm 返回的版本数据无法解析。')
  const version = typeof raw.version === 'string' ? raw.version.trim() : ''
  if (!isValidReleaseVersion(version) || isPrereleaseVersion(version)) {
    throw new UpdaterDiscoveryError('INVALID_RELEASE_DATA', 'npm latest 不是合法的 Stable 版本。')
  }
  const engines = isPlainRecord(raw.engines) && typeof raw.engines.dsh === 'string' ? raw.engines.dsh.trim() : ''
  return {
    version,
    requiredDshRange: engines && semver.validRange(engines, { includePrerelease: true }) !== null ? engines : null,
    publishedAt: parsePublishedAt(raw.date) ?? null,
  }
}

async function discoverObsStableVersion(
  options: DiscoveryOptions,
  timeoutMs: number,
): Promise<{ version: string; publishedAt: string | null; installerUrl: string | null }> {
  const latestUrl = options.obsLatestUrl ?? UPDATER_OBS_LATEST_URL
  const raw = await requestHttpsJson(latestUrl, options.fetchImpl, timeoutMs, options.signal, 'application/json')
  if (!isPlainRecord(raw)) throw new UpdaterDiscoveryError('INVALID_RELEASE_DATA', 'OBS 返回的版本数据无法解析。')
  const pluginVersion = typeof raw.pluginVersion === 'string' ? raw.pluginVersion.trim() : ''
  if (!isValidReleaseVersion(pluginVersion) || isPrereleaseVersion(pluginVersion)) {
    throw new UpdaterDiscoveryError('INVALID_RELEASE_DATA', 'OBS latest 没有合法的 Stable 插件版本。')
  }
  const installerUrl = typeof raw.latestUrl === 'string' && raw.latestUrl.startsWith('https://') ? raw.latestUrl : null
  return { version: pluginVersion, publishedAt: parsePublishedAt(raw.publishedAt), installerUrl }
}

/** Directory that holds latest.json, versions/ and plugins/ on the OBS mirror. */
function obsInstallerRoot(options: DiscoveryOptions): string {
  const latestUrl = options.obsLatestUrl ?? UPDATER_OBS_LATEST_URL
  return latestUrl.slice(0, latestUrl.lastIndexOf('/'))
}

interface ObsPluginBundle {
  readonly version: string
  readonly requiredDshRange: string
}

/** Read the metadata published next to the OBS plugin bundle. The bundle URL itself is never taken from it. */
async function fetchObsPluginBundle(
  version: string,
  options: DiscoveryOptions,
  timeoutMs: number,
): Promise<{ status: 'available'; bundle: ObsPluginBundle } | { status: 'missing' | 'mismatch' }> {
  const url = `${obsInstallerRoot(options)}/plugins/${encodeURIComponent(version)}/plugin-bundle.json`
  let raw: unknown
  try {
    raw = await requestHttpsJson(url, options.fetchImpl, timeoutMs, options.signal, 'application/json')
  } catch (error) {
    if (error instanceof UpdaterDiscoveryError && error.code === 'UPDATE_CHECK_CANCELLED') throw error
    return { status: 'missing' }
  }
  if (!isPlainRecord(raw) || raw.name !== UPDATER_PACKAGE_NAME || typeof raw.version !== 'string') return { status: 'missing' }
  if (raw.version !== version) return { status: 'mismatch' }
  if (raw.file !== `werden-science-bundle-${version}.tgz`) return { status: 'missing' }
  if (typeof raw.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(raw.sha256)) return { status: 'missing' }
  const range = typeof raw.dsh === 'string' ? raw.dsh.trim() : ''
  if (!range || semver.validRange(range, { includePrerelease: true }) === null) return { status: 'missing' }
  return { status: 'available', bundle: { version, requiredDshRange: range } }
}

async function resolveRequiredDshRange(
  version: string,
  tag: string,
  options: DiscoveryOptions,
  rawBase: string,
  timeoutMs: number,
): Promise<string> {
  let githubFailure: UpdaterDiscoveryError | null = null
  try {
    const manifest = await fetchTargetManifest(tag, version, rawBase, options.fetchImpl, timeoutMs, options.signal)
    return manifest.requiredDshRange
  } catch (error) {
    if (
      error instanceof UpdaterDiscoveryError &&
      (error.code === 'UPDATE_CHECK_CANCELLED' || error.code === 'TARGET_MANIFEST_INVALID')
    ) {
      throw error
    }
    if (
      error instanceof UpdaterDiscoveryError &&
      (error.code === 'GITHUB_HTTP_ERROR' || error.code === 'GITHUB_RATE_LIMITED')
    ) {
      githubFailure = error
    }
  }
  try {
    const npm = await discoverNpmStableVersion(options, timeoutMs)
    if (npm.version === version && npm.requiredDshRange) return npm.requiredDshRange
  } catch (error) {
    if (error instanceof UpdaterDiscoveryError && error.code === 'UPDATE_CHECK_CANCELLED') {
      throw error
    }
  }
  const obs = await fetchObsPluginBundle(version, options, timeoutMs)
  if (obs.status === 'available') return obs.bundle.requiredDshRange
  if (githubFailure) throw githubFailure
  throw new UpdaterDiscoveryError('TARGET_MANIFEST_UNAVAILABLE', '无法读取目标版本的兼容信息，请稍后重试。')
}

function withGitHubNotes(
  version: string,
  fallbackTitle: string,
  github: ParsedRelease | null,
  publishedAt: string | null,
): Pick<LatestStableRelease, 'title' | 'notes' | 'notesAvailable' | 'publishedAt' | 'htmlUrl' | 'tag'> {
  const tag = `v${version}`
  if (github && github.version === version) {
    return {
      tag: github.tag,
      title: github.title,
      notes: github.notes,
      notesAvailable: true,
      publishedAt: github.publishedAt ?? publishedAt,
      htmlUrl: github.htmlUrl,
    }
  }
  return {
    tag,
    title: fallbackTitle,
    notes: RELEASE_NOTES_UNAVAILABLE,
    notesAvailable: false,
    publishedAt,
    htmlUrl: githubReleaseHtmlUrl(tag),
  }
}

/**
 * Discover the latest Stable plugin version. Order: GitHub Releases, then npm, then OBS.
 * Update copy always comes from the GitHub Release body when that body can be fetched.
 */
export async function discoverLatestStableRelease(options: DiscoveryOptions): Promise<LatestStableRelease | null> {
  const apiBase = (options.apiBaseUrl ?? UPDATER_API_BASE).replace(/\/$/, '')
  const rawBase = (options.rawBaseUrl ?? UPDATER_RAW_BASE).replace(/\/$/, '')
  const timeoutMs = options.timeoutMs ?? 8000
  const maxPages = options.maxPages ?? 5
  const failures: string[] = []
  let contacted = false
  let hardFailure = false

  try {
    const github = await discoverGitHubStableRelease(options, apiBase, timeoutMs, maxPages)
    contacted = true
    if (github !== 'unusable' && github !== null) {
      let requiredDshRange: string | null = null
      try {
        requiredDshRange = (await fetchTargetManifest(github.tag, github.version, rawBase, options.fetchImpl, timeoutMs, options.signal)).requiredDshRange
      } catch (error) {
        if (error instanceof UpdaterDiscoveryError && error.code === 'UPDATE_CHECK_CANCELLED') throw error
      }
      return {
        version: github.version,
        tag: github.tag,
        title: github.title,
        notes: github.notes,
        notesAvailable: true,
        publishedAt: github.publishedAt,
        htmlUrl: github.htmlUrl,
        discoverySource: 'github',
        requiredDshRange,
      }
    }
    failures.push('GitHub 没有可用的 Stable 版本')
  } catch (error) {
    if (error instanceof UpdaterDiscoveryError && error.code === 'UPDATE_CHECK_CANCELLED') throw error
    hardFailure = true
    failures.push(error instanceof Error ? error.message : 'GitHub 不可用')
  }

  let npm: Awaited<ReturnType<typeof discoverNpmStableVersion>> | null = null
  try {
    npm = await discoverNpmStableVersion(options, timeoutMs)
    contacted = true
  } catch (error) {
    if (error instanceof UpdaterDiscoveryError && error.code === 'UPDATE_CHECK_CANCELLED') throw error
    if (!isNoStableAtSource(error)) hardFailure = true
    failures.push(error instanceof Error ? error.message : 'npm 不可用')
  }

  let newerObs: Awaited<ReturnType<typeof discoverObsStableVersion>> | null = null
  if (npm) {
    // A lagging npm latest must not hide a newer Stable mirrored on OBS.
    try {
      const obs = await discoverObsStableVersion(options, timeoutMs)
      if (compareReleaseVersions(obs.version, npm.version) > 0) newerObs = obs
    } catch (error) {
      if (error instanceof UpdaterDiscoveryError && error.code === 'UPDATE_CHECK_CANCELLED') throw error
    }
    if (!newerObs) {
      const github = await fetchGitHubReleaseByTag(`v${npm.version}`, apiBase, options.fetchImpl, timeoutMs, options.signal)
      const copy = withGitHubNotes(npm.version, `Werden Science v${npm.version}`, github, npm.publishedAt)
      return {
        version: npm.version,
        ...copy,
        discoverySource: 'npm',
        requiredDshRange: npm.requiredDshRange,
      }
    }
  }

  try {
    const obs = newerObs ?? (await discoverObsStableVersion(options, timeoutMs))
    contacted = true
    const github = await fetchGitHubReleaseByTag(`v${obs.version}`, apiBase, options.fetchImpl, timeoutMs, options.signal)
    const copy = withGitHubNotes(obs.version, `Werden Science v${obs.version}`, github, obs.publishedAt)
    let requiredDshRange: string | null = null
    const bundle = await fetchObsPluginBundle(obs.version, options, timeoutMs)
    if (bundle.status === 'available') {
      requiredDshRange = bundle.bundle.requiredDshRange
    } else {
      try {
        requiredDshRange = await resolveRequiredDshRange(obs.version, copy.tag, options, rawBase, timeoutMs)
      } catch (error) {
        if (error instanceof UpdaterDiscoveryError && error.code === 'UPDATE_CHECK_CANCELLED') throw error
      }
    }
    return {
      version: obs.version,
      ...copy,
      discoverySource: 'obs',
      requiredDshRange,
    }
  } catch (error) {
    if (error instanceof UpdaterDiscoveryError && error.code === 'UPDATE_CHECK_CANCELLED') throw error
    if (!isNoStableAtSource(error)) hardFailure = true
    failures.push(error instanceof Error ? error.message : 'OBS 不可用')
  }

  if (contacted && !hardFailure) return null
  throw new UpdaterDiscoveryError('ALL_SOURCES_UNAVAILABLE', `无法获取最新 Stable 版本：${failures.join('；')}`)
}

function isNoStableAtSource(error: unknown): boolean {
  if (!(error instanceof UpdaterDiscoveryError)) return false
  if (error.code === 'INVALID_RELEASE_DATA' && /不是合法的 Stable|没有合法的 Stable/.test(error.message)) return true
  if (error.code === 'UPDATE_SOURCE_MISSING') return true
  if (error.code === 'UPDATE_SOURCE_HTTP_ERROR' && error.message.includes('HTTP 404')) return true
  return false
}

function downloadOrder(sourceKind: UpdaterSourceKind, tagForm: UpdaterTagForm | null): ReleaseDownloadSource[] {
  if (sourceKind === 'registry') return ['npm', 'github', 'obs']
  if (tagForm === 'obs') return ['obs', 'github', 'npm']
  return ['github', 'npm', 'obs']
}

async function probeGitHubArtifact(
  version: string,
  tag: string,
  options: DiscoveryOptions,
  timeoutMs: number,
): Promise<'available' | 'missing' | 'mismatch'> {
  const apiBase = (options.apiBaseUrl ?? UPDATER_API_BASE).replace(/\/$/, '')
  try {
    const url = `${apiBase}/repos/${UPDATER_REPOSITORY_OWNER}/${UPDATER_REPOSITORY_NAME}/releases/tags/${encodeURIComponent(tag)}`
    const raw = await requestGitHubJson(url, options.fetchImpl, timeoutMs, options.signal, true)
    if (raw === null) return 'missing'
    const parsed = parseRelease(raw)
    if (!parsed) return 'missing'
    return parsed.version === version ? 'available' : 'mismatch'
  } catch (error) {
    if (error instanceof UpdaterDiscoveryError && error.code === 'UPDATE_CHECK_CANCELLED') throw error
  }
  // The REST API is rate limited separately from the tag contents the install actually downloads.
  const rawBase = (options.rawBaseUrl ?? UPDATER_RAW_BASE).replace(/\/$/, '')
  try {
    await fetchTargetManifest(tag, version, rawBase, options.fetchImpl, timeoutMs, options.signal)
    return 'available'
  } catch (error) {
    if (error instanceof UpdaterDiscoveryError && error.code === 'UPDATE_CHECK_CANCELLED') throw error
    return 'missing'
  }
}

async function probeNpmArtifact(
  version: string,
  options: DiscoveryOptions,
  timeoutMs: number,
): Promise<'available' | 'missing' | 'mismatch'> {
  const registry = (options.npmRegistryUrl ?? UPDATER_NPM_REGISTRY).replace(/\/$/, '')
  const encoded = UPDATER_PACKAGE_NAME.replace('/', '%2f')
  try {
    const raw = await requestHttpsJson(
      `${registry}/${encoded}/${encodeURIComponent(version)}`,
      options.fetchImpl,
      timeoutMs,
      options.signal,
      'application/json',
    )
    if (!isPlainRecord(raw) || typeof raw.version !== 'string') return 'missing'
    return raw.version === version ? 'available' : 'mismatch'
  } catch (error) {
    if (error instanceof UpdaterDiscoveryError && error.code === 'UPDATE_CHECK_CANCELLED') throw error
    if (error instanceof UpdaterDiscoveryError && error.code === 'UPDATE_SOURCE_MISSING') return 'missing'
    return 'missing'
  }
}

async function probeObsArtifact(
  version: string,
  options: DiscoveryOptions,
  timeoutMs: number,
): Promise<{ status: 'available' | 'missing' | 'mismatch'; installerUrl: string | null }> {
  const latestUrl = options.obsLatestUrl ?? UPDATER_OBS_LATEST_URL
  try {
    const raw = await requestHttpsJson(latestUrl, options.fetchImpl, timeoutMs, options.signal, 'application/json')
    if (!isPlainRecord(raw)) return { status: 'missing', installerUrl: null }
    const pluginVersion = typeof raw.pluginVersion === 'string' ? raw.pluginVersion.trim() : ''
    const installerUrl = typeof raw.latestUrl === 'string' && raw.latestUrl.startsWith('https://') ? raw.latestUrl : null
    if (pluginVersion === version) return { status: 'available', installerUrl }
    const manifestUrl = `${UPDATER_OBS_PUBLIC_BASE}/werden-science/installer/versions/${encodeURIComponent(version)}/installer-manifest.json`
    try {
      const manifest = await requestHttpsJson(manifestUrl, options.fetchImpl, timeoutMs, options.signal, 'application/json')
      if (isPlainRecord(manifest)) {
        const nested = isPlainRecord(manifest.plugins) ? manifest.plugins[UPDATER_PACKAGE_NAME] : manifest.pluginVersion
        if (nested === version) {
          const url = typeof manifest.url === 'string' && manifest.url.startsWith('https://') ? manifest.url : installerUrl
          return { status: 'available', installerUrl: url }
        }
      }
    } catch (error) {
      if (error instanceof UpdaterDiscoveryError && error.code === 'UPDATE_CHECK_CANCELLED') throw error
    }
    return { status: pluginVersion ? 'mismatch' : 'missing', installerUrl }
  } catch (error) {
    if (error instanceof UpdaterDiscoveryError && error.code === 'UPDATE_CHECK_CANCELLED') throw error
    return { status: 'missing', installerUrl: null }
  }
}

/**
 * Resolve the install artifact for a discovered Stable version.
 * Prefers the artifact matching the install origin, then falls back across GitHub, npm and OBS.
 * Never returns an artifact whose version differs from `version`.
 */
export async function resolveInstallArtifact(options: DiscoveryOptions & {
  readonly version: string
  readonly tag: string
  readonly sourceKind: UpdaterSourceKind
  readonly currentSource?: string | null | undefined
  readonly gitAvailable?: boolean | undefined
  readonly exclude?: readonly ReleaseDownloadSource[] | undefined
}): Promise<ResolvedInstallArtifact> {
  const timeoutMs = options.timeoutMs ?? 8000
  const mismatches: string[] = []
  let obsInstallerUrl: string | null = null
  let installerOnly: ResolvedInstallArtifact | null = null
  const tagForm = updaterTagForm(options.currentSource)
  const useArchive = options.gitAvailable === false || tagForm === 'archive' || tagForm === 'obs'
  for (const source of downloadOrder(options.sourceKind, tagForm)) {
    if (options.exclude?.includes(source)) continue
    switch (source) {
      case 'github': {
        const status = await probeGitHubArtifact(options.version, options.tag, options, timeoutMs)
        if (status === 'available') {
          const spec = useArchive ? githubArchiveSpec(options.tag) : `${UPDATER_SPEC_PREFIX}${options.tag}`
          return { source, version: options.version, spec, installerUrl: null }
        }
        if (status === 'mismatch') mismatches.push('GitHub')
        break
      }
      case 'npm': {
        const status = await probeNpmArtifact(options.version, options, timeoutMs)
        if (status === 'available') {
          return { source, version: options.version, spec: registryInstallSpec(options.version), installerUrl: null }
        }
        if (status === 'mismatch') mismatches.push('npm')
        break
      }
      case 'obs': {
        const bundle = await fetchObsPluginBundle(options.version, options, timeoutMs)
        if (bundle.status === 'available') {
          return { source, version: options.version, spec: obsBundleSpec(options.version), installerUrl: null }
        }
        if (bundle.status === 'mismatch') {
          mismatches.push('OBS')
          break
        }
        const probed = await probeObsArtifact(options.version, options, timeoutMs)
        obsInstallerUrl = probed.installerUrl
        if (probed.status === 'available') {
          installerOnly = { source, version: options.version, spec: null, installerUrl: probed.installerUrl }
          break
        }
        if (probed.status === 'mismatch') mismatches.push('OBS')
        break
      }
      default: {
        const exhaustive: never = source
        throw new Error(`Unhandled download source: ${String(exhaustive)}`)
      }
    }
  }
  if (installerOnly) return installerOnly
  if (mismatches.length > 0) {
    throw new UpdaterDiscoveryError(
      'RELEASE_VERSION_MISMATCH',
      `下载源版本与目标版本 ${options.version} 不一致（${mismatches.join('、')}），已拒绝安装。`,
    )
  }
  throw new UpdaterDiscoveryError(
    'ALL_DOWNLOAD_SOURCES_FAILED',
    obsInstallerUrl
      ? `无法下载 ${options.version} 的安装产物。`
      : `无法从 GitHub、npm 或 OBS 下载 ${options.version} 的安装产物。`,
  )
}

function candidateFromStable(release: LatestStableRelease, channel: UpdaterChannel, requiredDshRange: string): UpdaterCandidate {
  return {
    version: release.version,
    tag: release.tag,
    spec: `${UPDATER_SPEC_PREFIX}${release.tag}`,
    channel,
    title: release.title,
    notes: release.notesAvailable ? release.notes : RELEASE_NOTES_UNAVAILABLE,
    publishedAt: release.publishedAt,
    htmlUrl: release.htmlUrl,
    requiredDshRange,
    prerelease: false,
    discoverySource: release.discoverySource,
    notesAvailable: release.notesAvailable,
  }
}

/**
 * Discover the single best eligible release for the selected channel.
 * Stable uses GitHub → npm → OBS. Next stays on GitHub Releases.
 * Throws UpdaterDiscoveryError on total discovery failure — never returns null for a failed check.
 */
export async function discoverUpdaterRelease(options: DiscoveryOptions): Promise<UpdaterCandidate | null> {
  if (!isValidReleaseVersion(options.currentVersion)) {
    throw new UpdaterDiscoveryError('CURRENT_VERSION_INVALID', '当前安装版本不是合法的发布版本，无法检查更新。')
  }
  const apiBase = (options.apiBaseUrl ?? UPDATER_API_BASE).replace(/\/$/, '')
  const rawBase = (options.rawBaseUrl ?? UPDATER_RAW_BASE).replace(/\/$/, '')
  const timeoutMs = options.timeoutMs ?? 8000
  const maxPages = options.maxPages ?? 5

  if (options.channel === 'stable') {
    const latest = await discoverLatestStableRelease(options)
    if (!latest) return null
    if (!isCandidateEligible(options.currentVersion, latest.version, 'stable')) return null
    const requiredDshRange =
      latest.requiredDshRange ?? (await resolveRequiredDshRange(latest.version, latest.tag, options, rawBase, timeoutMs))
    return candidateFromStable(latest, 'stable', requiredDshRange)
  }

  const releases = await listReleases(apiBase, options.fetchImpl, timeoutMs, options.signal, maxPages)
  let best: ParsedRelease | null = null
  for (const raw of releases) {
    const parsed = parseRelease(raw)
    if (!parsed) continue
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
    discoverySource: 'github',
    notesAvailable: true,
  }
}

function latestRawIsPrerelease(raw: unknown): boolean {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) && (raw as GitHubRelease).prerelease === true
}
