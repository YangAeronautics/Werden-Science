import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import semver from 'semver'
import {
  DSH_BUILD_BASELINE,
  DSH_DECLARED_RANGE,
  DSH_OUTSIDE_RANGE_NOTICE,
  DSH_UNVERIFIED_NOTICE,
  DSH_VERIFIED_LABEL,
  DSH_VERIFIED_RANGE,
  DSH_VERIFIED_VERSIONS,
  type BridgeDiagnosticCheck,
  type DshCompatibilityInfo,
} from '@werden-science/dsh-contracts'

export interface DshVersionDetection {
  readonly version: string | null
  readonly source: string | null
}

export interface DetectDshVersionOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly argv1?: string | null
  readonly moduleUrl?: string
}

const DSH_PACKAGE_NAMES = new Set(['@deepseek-ai/dsh-app-boot', '@deepseek-ai/dsh'])

function readDshPackageVersion(file: string): string | undefined {
  try {
    const pkg = JSON.parse(readFileSync(file, 'utf8')) as { name?: unknown; version?: unknown }
    if (typeof pkg.name !== 'string' || !DSH_PACKAGE_NAMES.has(pkg.name)) return undefined
    return typeof pkg.version === 'string' && semver.valid(pkg.version) !== null ? pkg.version : undefined
  } catch (error) {
    void error
    return undefined
  }
}

function resolveDshPackageJson(anchor: string): string | undefined {
  let requireFromAnchor: NodeJS.Require
  try {
    requireFromAnchor = createRequire(anchor)
  } catch (error) {
    void error
    return undefined
  }
  for (const name of ['@deepseek-ai/dsh-app-boot', '@deepseek-ai/dsh']) {
    try {
      const file = requireFromAnchor.resolve(`${name}/package.json`)
      if (readDshPackageVersion(file) !== undefined) return file
    } catch (error) {
      void error
    }
  }
  return undefined
}

/**
 * Best-effort discovery of the running DSH version, without importing DSH internals:
 * 1. `WERDEN_DSH_VERSION` (explicit host/embedded override; also used by tests and diagnostics probes),
 * 2. package resolution from this module (Web host prefix / hoisted installs),
 * 3. package resolution and an upward walk from `process.argv[1]` (CLI entry such as `@deepseek-ai/dsh/lib/bin.js`).
 *
 * Only `@deepseek-ai/dsh-app-boot` / `@deepseek-ai/dsh` manifests with a valid SemVer version are accepted.
 * Packaged Desktop hosts that hide both packages return unknown; the UI then reports "version unknown" plus the
 * verified range instead of guessing.
 */
export function detectDshVersion(options: DetectDshVersionOptions = {}): DshVersionDetection {
  const env = options.env ?? process.env
  const override = env.WERDEN_DSH_VERSION?.trim()
  if (override) {
    return { version: semver.valid(override) !== null ? override : null, source: 'env:WERDEN_DSH_VERSION' }
  }
  const moduleUrl = options.moduleUrl ?? import.meta.url
  const argv1 = options.argv1 === undefined ? process.argv[1] : options.argv1
  const anchors: string[] = []
  try {
    anchors.push(moduleUrl)
  } catch (error) {
    void error
  }
  if (argv1) {
    try {
      anchors.push(resolve(argv1))
    } catch (error) {
      void error
    }
  }
  for (const anchor of anchors) {
    const file = resolveDshPackageJson(anchor)
    if (!file) continue
    const version = readDshPackageVersion(file)
    if (version) return { version, source: `require:${file}` }
  }
  if (argv1) {
    let dir: string
    try {
      dir = dirname(realpathSync.native(resolve(argv1)))
    } catch (error) {
      void error
      dir = dirname(resolve(argv1))
    }
    for (let depth = 0; depth < 8; depth += 1) {
      const candidates = [
        join(dir, 'package.json'),
        join(dir, 'node_modules', '@deepseek-ai', 'dsh-app-boot', 'package.json'),
        join(dir, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
      ]
      for (const candidate of candidates) {
        if (!existsSync(candidate)) continue
        const version = readDshPackageVersion(candidate)
        if (version) return { version, source: `path:${candidate}` }
      }
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  return { version: null, source: null }
}

/** Classify a running DSH version against the canonical declared/verified ranges (never throws). */
export function resolveDshCompatibility(version: string | null | undefined): DshCompatibilityInfo {
  const base = {
    declaredRange: DSH_DECLARED_RANGE,
    verifiedRange: DSH_VERIFIED_RANGE,
    verifiedLabel: DSH_VERIFIED_LABEL,
    verifiedVersions: DSH_VERIFIED_VERSIONS,
    buildBaseline: DSH_BUILD_BASELINE,
  }
  const value = typeof version === 'string' ? version.trim() : ''
  if (!value || semver.valid(value) === null) {
    return { ...base, status: 'unknown', version: null, notice: null }
  }
  if (semver.satisfies(value, DSH_VERIFIED_RANGE, { includePrerelease: true })) {
    return { ...base, status: 'verified', version: value, notice: null }
  }
  if (semver.satisfies(value, DSH_DECLARED_RANGE, { includePrerelease: true })) {
    return { ...base, status: 'unverified', version: value, notice: DSH_UNVERIFIED_NOTICE }
  }
  return { ...base, status: 'outside', version: value, notice: DSH_OUTSIDE_RANGE_NOTICE }
}

/** One diagnostics row for the "数据仓与环境诊断" tab: current DSH version + verified/declared ranges. */
export function dshCompatibilityCheck(info: DshCompatibilityInfo): BridgeDiagnosticCheck {
  const current = info.version ?? '未知（无法读取宿主版本）'
  const details = [
    `当前 DSH 版本：${current}`,
    `已验证范围：${info.verifiedLabel}（${info.verifiedRange}）`,
    `声明兼容范围：${info.declaredRange}`,
    `构建基线：${info.buildBaseline}`,
  ]
  const base = { id: 'dsh', label: 'DSH 宿主兼容性', details }
  switch (info.status) {
    case 'verified':
      return {
        ...base,
        status: 'ready',
        summary: `DSH ${info.version}（已验证）`,
        detail: '当前 DSH 版本在已验证范围内，可正常使用。',
      }
    case 'unverified':
      return {
        ...base,
        status: 'missing',
        summary: `DSH ${info.version}（未验证，可继续使用）`,
        detail: `${info.notice ?? DSH_UNVERIFIED_NOTICE}（已验证范围：${info.verifiedLabel}）。当前版本被允许加载，可继续使用；如遇异常请反馈。`,
      }
    case 'outside':
      return {
        ...base,
        status: 'failed',
        summary: `DSH ${info.version}（超出声明范围）`,
        detail: `${info.notice ?? DSH_OUTSIDE_RANGE_NOTICE}（声明范围：${info.declaredRange}）。继续使用可能遇到不兼容。`,
      }
    default:
      return {
        ...base,
        status: 'missing',
        summary: '无法读取当前 DSH 版本',
        detail: `无法检测当前 DSH 宿主版本，因此无法确认是否经过验证（已验证范围：${info.verifiedLabel}）。`,
      }
  }
}
