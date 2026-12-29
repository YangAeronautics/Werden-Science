/**
 * Single source of truth for the DSH host compatibility policy (strategy B).
 *
 * - `DSH_DECLARED_RANGE`: what the DSH host accepts at load time. `engines.dsh` and DSH
 *   `peerDependencies` in every public manifest use this exact range.
 * - `DSH_VERIFIED_RANGE` / `DSH_VERIFIED_VERSIONS`: versions actually validated in real Web/Desktop hosts. A
 *   declared version outside this set is still allowed to load, but the workbench tells the user it is unverified.
 * - `DSH_BUILD_BASELINE`: exact DSH version used for build/test devDependencies and the lockfile.
 *
 * `scripts/dsh-gate.mjs` and `scripts/release-preflight.mjs` import this module directly (Node 24 strips the
 * types); packages import it from `@werden-science/dsh-contracts`. Do not hardcode these ranges anywhere else —
 * update this file and re-run the manifest update so every manifest and gate follows automatically.
 */

/**
 * Declared compatibility range: the DSH 0.3 line, plus 0.4.0 preview versions whose Web and Desktop
 * hosts loaded this candidate. `0.4.0-alpha.3` stays out until an official Desktop build can be
 * exercised; a contiguous `<=0.4.0-rc.1` range would incorrectly admit that unverified alpha.
 */
export const DSH_DECLARED_RANGE = '>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1' as const

/** SemVer range that has actually been verified in real DSH Web and Desktop hosts. */
export const DSH_VERIFIED_RANGE = '>=0.3.0-rc.1 <=0.3.0-rc.5 || >=0.4.0-alpha.1 <=0.4.0-alpha.2 || >=0.4.0-rc.1 <=0.4.0-rc.1' as const

/** Exact DSH versions with real Web + Desktop acceptance evidence. */
export const DSH_VERIFIED_VERSIONS = [
  '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5',
  '0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-rc.1',
] as const

/** Human-readable label of the verified range (shown in the workbench diagnostics). */
export const DSH_VERIFIED_LABEL = '0.3.0-rc.1 ～ 0.3.0-rc.5、0.4.0-alpha.1 ～ 0.4.0-alpha.2、0.4.0-rc.1' as const

/** Build/test baseline pinned in DSH devDependencies and the lockfile. */
export const DSH_BUILD_BASELINE = '0.3.0-rc.4' as const

/** Non-blocking notice shown when the running DSH version is declared but not in the verified set. */
export const DSH_UNVERIFIED_NOTICE = '当前 DSH 版本尚未经过我们验证' as const

/** Notice shown if a running host falls outside the declared compatibility range (should be blocked by DSH). */
export const DSH_OUTSIDE_RANGE_NOTICE = '当前 DSH 版本不在本版本声明的兼容范围内' as const

export type DshCompatibilityStatus = 'verified' | 'unverified' | 'outside' | 'unknown'

/** Machine + display facts about the running DSH host, safe to expose in diagnostics (never secret). */
export interface DshCompatibilityInfo {
  readonly status: DshCompatibilityStatus
  /** Running DSH version, or null when it could not be detected / was not valid SemVer. */
  readonly version: string | null
  /** Declared load-time compatibility range. */
  readonly declaredRange: string
  /** Verified SemVer range. */
  readonly verifiedRange: string
  /** Human-readable verified range label. */
  readonly verifiedLabel: string
  /** Exact versions with real Web + Desktop acceptance evidence. */
  readonly verifiedVersions: readonly string[]
  /** Exact build/test baseline. */
  readonly buildBaseline: string
  /** Non-blocking user-facing notice; null when verified or when the version is unknown. */
  readonly notice: string | null
}
