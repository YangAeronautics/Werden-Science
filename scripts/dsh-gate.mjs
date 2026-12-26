/**
 * Werden-Science Hard Acceptance Gate & Workspace Scaffold CLI (`dsh-gate`).
 *
 * Subcommands:
 *   check          Run workspace static + pipeline acceptance gates
 *   git-check      Run Git branch, commit message, secret & test-sync gates
 *   scaffold       Create a compliant `packages/<group>/<pkg>` workspace package
 *   install-hooks  Configure local git `core.hooksPath` to `.githooks`
 */

import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { DEFAULT_SCHEMA, Type, load as loadYaml } from 'js-yaml'
import postcss from 'postcss'
import semver from 'semver'
import { HOST_SEED_MODULES } from './client-host-modules.mjs'
import { runGatePreflight } from './gate-preflight.mjs'
import { checkUiSyncLock } from './sync-shadcn-ui.mjs'
import {
  DSH_BUILD_BASELINE,
  DSH_DECLARED_RANGE,
  DSH_VERIFIED_LABEL,
  DSH_VERIFIED_RANGE,
} from '../packages/core/contracts/src/dsh-compatibility.ts'

const DEFAULT_ROOT = resolve(import.meta.dirname, '..')
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
// `cursor/<kebab-topic>-<id>` is the branch shape Cursor Cloud Agents are forced to use; it follows the same kebab rule.
const BRANCH_RE = /^(?:feat|fix|docs|chore|refactor|test|perf|build|ci|backup|cursor)\/[a-z0-9]+(?:-[a-z0-9]+)*$/
const COMMIT_MSG_RE = /^(?:feat|fix|docs|chore|refactor|test|perf|build|ci)(?:\([a-z0-9._/-]+\))?!?: \S.+/
const MAX_TRACKED_FILE_BYTES = 2 * 1024 * 1024 // 2 MiB
const SECRET_PATTERNS = [
  { label: 'OpenAI/DeepSeek-style secret key', regex: /\bsk-[A-Za-z0-9]{24,}\b/ },
  { label: 'GitHub personal access token', regex: /\bgh[pousr]_[A-Za-z0-9]{24,}\b/ },
  { label: 'AWS access key ID', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: 'PEM private key block', regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
]

/** Normalize Windows backslashes to POSIX slashes. */
export function toPosix(filePath) {
  return filePath.replaceAll('\\', '/')
}

/** Parse JSON or JSONC (single-line `//` comments) safely. */
export function readJsonOrJsonc(filePath) {
  const raw = readFileSync(filePath, 'utf8')
  const stripped = raw
    .split(/\r?\n/)
    .filter(line => !/^\s*\/\//.test(line))
    .join('\n')
  return JSON.parse(stripped)
}

/** Enumerate all valid `packages/<group>/<pkg>` directories under `rootDir`. */
export function listPackageEntries(rootDir) {
  const packagesRoot = join(rootDir, 'packages')
  if (!existsSync(packagesRoot)) return []
  const entries = []
  for (const group of readdirSync(packagesRoot, { withFileTypes: true })) {
    if (!group.isDirectory() || group.name === 'node_modules') continue
    const groupPath = join(packagesRoot, group.name)
    for (const pkg of readdirSync(groupPath, { withFileTypes: true })) {
      if (!pkg.isDirectory() || pkg.name === 'node_modules') continue
      const pkgDir = `packages/${group.name}/${pkg.name}`
      const manifestPath = join(rootDir, pkgDir, 'package.json')
      if (existsSync(manifestPath)) {
        entries.push({
          group: group.name,
          pkg: pkg.name,
          dir: pkgDir,
          manifest: readJsonOrJsonc(manifestPath),
        })
      }
    }
  }
  return entries.sort((a, b) => a.dir.localeCompare(b.dir))
}

// ---------------------------------------------------------------------------
// Gate 1: Workspace Hierarchy & TypeScript Project References
// ---------------------------------------------------------------------------

export function checkHierarchy(rootDir) {
  const errors = []
  const wsYamlPath = join(rootDir, 'pnpm-workspace.yaml')
  if (!existsSync(wsYamlPath)) {
    errors.push('pnpm-workspace.yaml: missing workspace configuration file')
  } else {
    const wsConfig = loadYaml(readFileSync(wsYamlPath, 'utf8'))
    if (
      !wsConfig ||
      typeof wsConfig !== 'object' ||
      !Array.isArray(wsConfig.packages) ||
      !wsConfig.packages.includes('packages/*/*')
    ) {
      errors.push('pnpm-workspace.yaml: `packages` must include "packages/*/*"')
    }
  }

  const packagesRoot = join(rootDir, 'packages')
  if (!existsSync(packagesRoot)) {
    errors.push('packages/: directory does not exist')
    return errors
  }

  let foundAnyPkg = false
  for (const group of readdirSync(packagesRoot, { withFileTypes: true })) {
    if (group.name === 'node_modules' || group.name.startsWith('.')) continue
    if (!group.isDirectory()) {
      errors.push(`packages/${group.name}: unexpected file directly inside packages/`)
      continue
    }
    const groupRel = `packages/${group.name}`
    const groupAbs = join(packagesRoot, group.name)
    if (existsSync(join(groupAbs, 'package.json'))) {
      errors.push(`${groupRel}: group directory must be a pure container without package.json (use packages/<group>/<pkg>)`)
      continue
    }

    for (const child of readdirSync(groupAbs, { withFileTypes: true })) {
      if (child.name === 'node_modules' || child.name.startsWith('.')) continue
      if (!child.isDirectory()) {
        errors.push(`${groupRel}/${child.name}: group directory must not contain loose files`)
        continue
      }
      const pkgRel = `${groupRel}/${child.name}`
      const pkgAbs = join(groupAbs, child.name)
      const manifestPath = join(pkgAbs, 'package.json')
      if (!existsSync(manifestPath)) {
        errors.push(`${pkgRel}: missing package.json (hierarchy must be strictly packages/<group>/<pkg>)`)
        continue
      }
      foundAnyPkg = true

      if (!existsSync(join(pkgAbs, 'tsconfig.json'))) {
        errors.push(`${pkgRel}: missing tsconfig.json`)
      } else {
        const pkgTsconfig = readJsonOrJsonc(join(pkgAbs, 'tsconfig.json'))
        const expectedExtends =
          group.name === 'client' ? '../../../tsconfig.base.client.json' : '../../../tsconfig.base.json'
        if (pkgTsconfig.extends !== expectedExtends) {
          errors.push(`${pkgRel}/tsconfig.json: extends must be "${expectedExtends}", got "${pkgTsconfig.extends ?? '(none)'}"`)
        }
      }

      if (!existsSync(join(pkgAbs, 'src/index.ts')) && !existsSync(join(pkgAbs, 'src/index.tsx'))) {
        errors.push(`${pkgRel}: missing entry file src/index.ts (or src/index.tsx)`)
      }

      // Forbid 3rd-level nested packages
      for (const sub of readdirSync(pkgAbs, { withFileTypes: true })) {
        if (!sub.isDirectory() || sub.name === 'node_modules') continue
        if (existsSync(join(pkgAbs, sub.name, 'package.json'))) {
          errors.push(`${pkgRel}/${sub.name}: nested package.json forbidden beyond depth 2`)
        }
      }
    }
  }

  if (!foundAnyPkg) {
    errors.push('packages/: matched zero workspace packages')
  }

  // Verify tsconfig.host.json & tsconfig.client.json membership
  const hostTsPath = join(rootDir, 'tsconfig.host.json')
  const clientTsPath = join(rootDir, 'tsconfig.client.json')
  if (!existsSync(hostTsPath)) errors.push('tsconfig.host.json: missing aggregate project config')
  if (!existsSync(clientTsPath)) errors.push('tsconfig.client.json: missing aggregate project config')

  if (existsSync(hostTsPath) && existsSync(clientTsPath)) {
    const hostRefs = new Set(
      (readJsonOrJsonc(hostTsPath).references ?? []).map(r => toPosix(r.path).replace(/^\.\//, '')),
    )
    const clientRefs = new Set(
      (readJsonOrJsonc(clientTsPath).references ?? []).map(r => toPosix(r.path).replace(/^\.\//, '')),
    )

    for (const entry of listPackageEntries(rootDir)) {
      const inHost = hostRefs.has(entry.dir)
      const inClient = clientRefs.has(entry.dir)
      if (inHost && inClient) {
        errors.push(`${entry.dir}: must not appear in both tsconfig.host.json and tsconfig.client.json`)
      } else if (entry.group === 'client' && !inClient) {
        errors.push(`${entry.dir}: client package must be registered in tsconfig.client.json references`)
      } else if (entry.group !== 'client' && !inHost) {
        errors.push(`${entry.dir}: host package must be registered in tsconfig.host.json references`)
      }
    }
  }

  errors.push(...checkGlobalDependencies(rootDir))
  return errors
}

/**
 * Standalone `packages/global/*` plugins (such as `packages/global/calc` or
 * packages declaring `dsh.standalone: true`) may be installed in native DSH
 * without Werden. Those packages cannot depend on `@werden-science/*`, and
 * `packages/core/*` cannot depend back on them (while `packages/bundle/science`
 * may still compose them as independently toggleable bundle entries).
 */
export function checkGlobalDependencies(rootDir) {
  const errors = []
  const entries = listPackageEntries(rootDir)
  const isStandaloneGlobal = entry => entry.group === 'global' && (entry.dir === 'packages/global/calc' || entry.manifest.dsh?.standalone === true)
  const standaloneGlobalNames = new Set(entries.filter(entry => isStandaloneGlobal(entry) && entry.manifest.name).map(entry => entry.manifest.name))

  for (const entry of entries) {
    const manifestDeps = []
    for (const section of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const name of Object.keys(entry.manifest[section] ?? {})) manifestDeps.push([section, name])
    }
    const standalone = isStandaloneGlobal(entry)
    if (standalone) {
      for (const [section, name] of manifestDeps) {
        if (name.startsWith('@werden-science/')) {
          errors.push(`${entry.dir}/package.json: standalone global package ${section} must not depend on ${name}`)
        }
      }
    }
    const blocksGlobal = entry.group === 'core'
    if (blocksGlobal) {
      for (const [section, name] of manifestDeps) {
        if (standaloneGlobalNames.has(name)) {
          errors.push(`${entry.dir}/package.json: ${section} must not depend on standalone global package ${name}`)
        }
      }
    }

    const srcDir = join(rootDir, entry.dir, 'src')
    if (!existsSync(srcDir)) continue
    for (const file of globSync('**/*.{ts,tsx}', { cwd: srcDir })) {
      const abs = join(srcDir, file)
      const text = readFileSync(abs, 'utf8')
      const rel = `${entry.dir}/src/${toPosix(file)}`
      const importRe = /\bfrom\s+['"]([^'"]+)['"]/g
      if (standalone) {
        if (text.includes('@werden-science/')) {
          errors.push(`${rel}: standalone global package must not import @werden-science/*`)
        }
        for (const match of text.matchAll(importRe)) {
          const spec = match[1]
          if (!spec.startsWith('.')) continue
          const target = join(dirname(abs), spec.split('?')[0])
          const escaped = relative(join(rootDir, entry.dir), target)
          if (escaped.startsWith('..') || escaped.startsWith('/')) {
            errors.push(`${rel}: relative import "${spec}" leaves the global package`)
          }
        }
      }
      if (blocksGlobal) {
        for (const name of standaloneGlobalNames) {
          if (text.includes(name)) errors.push(`${rel}: must not import standalone global package ${name}`)
        }
      }
    }
  }

  return errors
}

// ---------------------------------------------------------------------------
// Gate 2: Package Manifests, Dependencies, Files & Bundle Contracts
// ---------------------------------------------------------------------------

export function checkManifests(rootDir) {
  const errors = []
  const rootPkgPath = join(rootDir, 'package.json')
  if (!existsSync(rootPkgPath)) {
    return ['package.json: missing root package.json']
  }

  const rootPkg = readJsonOrJsonc(rootPkgPath)
  const rootVersion = rootPkg.version
  const scope = rootPkg.werden?.scope ?? '@werden-science'
  const repoUrl = rootPkg.werden?.repositoryUrl

  if (!rootVersion || !SEMVER_RE.test(rootVersion)) {
    errors.push(`package.json: root version "${rootVersion ?? ''}" must be valid SemVer`)
  }

  const entries = listPackageEntries(rootDir)
  const memberNames = new Set(entries.map(e => e.manifest.name).filter(Boolean))
  const seenNames = new Map()
  const rootEngines = rootPkg.engines ?? {}
  const exactSemver = value => typeof value === 'string' && SEMVER_RE.test(value) && semver.valid(value) !== null
  const boundedDshRange = value =>
    typeof value === 'string' &&
    (exactSemver(value) || (semver.validRange(value, { includePrerelease: true }) !== null && value.includes('<')))
  if (rootEngines.dsh !== undefined && !boundedDshRange(rootEngines.dsh)) {
    errors.push(`package.json: engines.dsh must be an exact or bounded SemVer range, got ${JSON.stringify(rootEngines.dsh)}`)
  }
  if (rootEngines.dsh !== undefined && rootEngines.dsh !== DSH_DECLARED_RANGE) {
    errors.push(
      `package.json: engines.dsh must equal the canonical declared DSH range ${DSH_DECLARED_RANGE} ` +
        `(verified ${DSH_VERIFIED_LABEL} / ${DSH_VERIFIED_RANGE}), got ${JSON.stringify(rootEngines.dsh)}`,
    )
  }
  if (rootEngines.node !== undefined && (typeof rootEngines.node !== 'string' || !semver.validRange(rootEngines.node))) {
    errors.push(`package.json: engines.node must be a valid SemVer range, got ${JSON.stringify(rootEngines.node)}`)
  }

  for (const { group, dir, manifest } of entries) {
    const label = `${dir}/package.json`
    const pkgAbs = join(rootDir, dir)

    if (typeof manifest.name !== 'string' || !manifest.name.startsWith(`${scope}/`)) {
      errors.push(`${label}: name must start with "${scope}/", got "${manifest.name ?? '(missing)'}"`)
    } else if (seenNames.has(manifest.name)) {
      errors.push(`${label}: duplicate package name "${manifest.name}" (already at ${seenNames.get(manifest.name)})`)
    } else {
      seenNames.set(manifest.name, dir)
    }

    if (manifest.version !== rootVersion) {
      errors.push(`${label}: version "${manifest.version ?? ''}" must match root version "${rootVersion}"`)
    }

    if (manifest.type !== 'module') {
      errors.push(`${label}: must set "type": "module"`)
    }
    if (manifest.main !== 'lib/index.js') {
      errors.push(`${label}: must set "main": "lib/index.js"`)
    }
    if (manifest.types !== 'lib/types/index.d.ts') {
      errors.push(`${label}: must set "types": "lib/types/index.d.ts"`)
    }

    const dotExport = manifest.exports?.['.']
    if (
      typeof dotExport !== 'object' ||
      dotExport === null ||
      dotExport.types !== './lib/types/index.d.ts' ||
      dotExport.default !== './lib/index.js'
    ) {
      errors.push(`${label}: exports["."] must be { "types": "./lib/types/index.d.ts", "default": "./lib/index.js" }`)
    }

    if (group === 'test-support') {
      if (manifest.private !== true) {
        errors.push(`${label}: test-support package must set "private": true`)
      }
    } else if (manifest.private !== true) {
      if (manifest.publishConfig?.access !== 'public') {
        errors.push(`${label}: public package must set publishConfig.access to "public"`)
      }
      if (
        repoUrl &&
        (manifest.repository?.type !== 'git' ||
          manifest.repository?.url !== repoUrl ||
          manifest.repository?.directory !== dir)
      ) {
        errors.push(`${label}: repository must be { type: "git", url: "${repoUrl}", directory: "${dir}" }`)
      }
    }

    // Peer & Dev dependency mirroring rules
    const peerDeps = manifest.peerDependencies ?? {}
    const devDeps = manifest.devDependencies ?? {}
    const runtimeDeps = manifest.dependencies ?? {}

    if (runtimeDeps['@deepseek-ai/cordis']) {
      errors.push(
        `${label}: @deepseek-ai/cordis must NOT be in "dependencies" (declare in peerDependencies + devDependencies to share host singleton)`,
      )
    }
    if (!peerDeps['@deepseek-ai/cordis']) {
      errors.push(`${label}: @deepseek-ai/cordis must be declared in peerDependencies`)
    }
    if (!devDeps['@deepseek-ai/cordis']) {
      errors.push(`${label}: @deepseek-ai/cordis must also be declared in devDependencies`)
    }
    if (
      peerDeps['@deepseek-ai/cordis'] &&
      devDeps['@deepseek-ai/cordis'] &&
      peerDeps['@deepseek-ai/cordis'] !== devDeps['@deepseek-ai/cordis']
    ) {
      errors.push(
        `${label}: @deepseek-ai/cordis peer (${peerDeps['@deepseek-ai/cordis']}) and dev (${devDeps['@deepseek-ai/cordis']}) ranges must match`,
      )
    }

    if (manifest.private !== true) {
      for (const key of ['node', 'dsh']) {
        if (rootEngines[key] !== undefined && manifest.engines?.[key] !== rootEngines[key]) {
          errors.push(`${label}: engines.${key} must match the workspace compatibility baseline`)
        }
      }
    }

    for (const [depName, peerRange] of Object.entries(peerDeps)) {
      if (depName === '@deepseek-ai/dsh' || depName.startsWith('@deepseek-ai/dsh-')) {
        if (!boundedDshRange(peerRange)) {
          errors.push(`${label}: DSH peer dependency "${depName}" (${peerRange}) must be an exact or bounded SemVer range`)
        }
        if (peerRange !== DSH_DECLARED_RANGE) {
          errors.push(
            `${label}: DSH peer dependency "${depName}" (${peerRange}) must match the canonical declared DSH range ${DSH_DECLARED_RANGE}`,
          )
        }
        if (devDeps[depName] !== DSH_BUILD_BASELINE) {
          errors.push(
            `${label}: DSH devDependency "${depName}" must stay pinned to the build baseline ${DSH_BUILD_BASELINE}, got ${JSON.stringify(devDeps[depName])}`,
          )
        }
      }
    }
    for (const [depName, devRange] of Object.entries(devDeps)) {
      if ((depName === '@deepseek-ai/dsh' || depName.startsWith('@deepseek-ai/dsh-')) && !(depName in peerDeps) && devRange !== DSH_BUILD_BASELINE) {
        errors.push(`${label}: DSH devDependency "${depName}" must pin the build baseline ${DSH_BUILD_BASELINE}, got ${JSON.stringify(devRange)}`)
      }
    }

    // Workspace protocol check for sibling @werden-science/* packages
    for (const section of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const [depName, range] of Object.entries(manifest[section] ?? {})) {
        if (memberNames.has(depName) && range !== 'workspace:*') {
          errors.push(`${label}: ${section}.${depName} must use "workspace:*", got "${range}"`)
        }
      }
    }

    // Files whitelist check
    const filesList = Array.isArray(manifest.files) ? manifest.files : []
    const requiredFiles = ['lib/index.js', 'lib/types/**/*.d.ts', 'lib/types/**/*.d.ts.map', 'lib/**/*.js.map', 'src']
    for (const req of requiredFiles) {
      if (!filesList.includes(req)) {
        errors.push(`${label}: "files" array must include "${req}"`)
      }
    }

    // Client package check
    if (group === 'client') {
      if (manifest.dsh?.client?.platform !== 'web') {
        errors.push(`${label}: packages/client/* must declare dsh.client.platform = "web"`)
      }
      if (!manifest.exports?.['./client']) {
        errors.push(`${label}: packages/client/* must declare exports["./client"]`)
      }
    }

    // Bundle package check
    if (group === 'bundle') {
      const patchSpec = manifest.dsh?.bundle?.patch
      if (!patchSpec) {
        errors.push(`${label}: packages/bundle/* must declare dsh.bundle.patch`)
      } else {
        const patches = Array.isArray(patchSpec) ? patchSpec : [patchSpec]
        for (const patchRel of patches) {
          const cleanRel = patchRel.replace(/^\.\//, '')
          if (!existsSync(join(pkgAbs, cleanRel))) {
            errors.push(`${label}: declared dsh.bundle.patch "${patchRel}" does not exist`)
          }
          if (!filesList.includes(cleanRel)) {
            errors.push(`${label}: "files" array must include bundle patch "${cleanRel}"`)
          }
        }
      }
      if (!manifest.engines?.dsh) {
        errors.push(`${label}: packages/bundle/* must declare engines.dsh compatibility range`)
      }
    }

    // Locale metadata check
    const localeDir = join(pkgAbs, 'locale')
    if (existsSync(localeDir)) {
      const localeFiles = readdirSync(localeDir).filter(f => f.endsWith('.json')).sort()
      if (!localeFiles.includes('en.json')) {
        errors.push(`${label}: locale/ directory exists without required fallback locale/en.json`)
      }
      if (manifest.exports?.['./locale/*.json'] !== './locale/*.json') {
        errors.push(`${label}: package with locale/ must set exports["./locale/*.json"] = "./locale/*.json"`)
      }
      if (manifest.exports?.['./package.json'] !== './package.json') {
        errors.push(`${label}: package with locale/ must set exports["./package.json"] = "./package.json"`)
      }
      for (const lf of localeFiles) {
        const relLocale = `locale/${lf}`
        if (!filesList.includes(relLocale) && !filesList.includes('locale/*.json')) {
          errors.push(`${label}: "files" array must include "${relLocale}"`)
        }
        try {
          const parsedLocale = JSON.parse(readFileSync(join(localeDir, lf), 'utf8'))
          if (
            typeof parsedLocale?.meta?.title !== 'string' ||
            parsedLocale.meta.title.trim().length === 0 ||
            typeof parsedLocale?.meta?.description !== 'string' ||
            parsedLocale.meta.description.trim().length === 0
          ) {
            errors.push(`${dir}/${relLocale}: must contain non-empty string meta.title and meta.description`)
          }
        } catch (err) {
          errors.push(`${dir}/${relLocale}: invalid JSON (${err instanceof Error ? err.message : String(err)})`)
        }
      }
    }
  }

  errors.push(...checkGlobalDependencies(rootDir))
  return errors
}

// ---------------------------------------------------------------------------
// Gate 3: Cordis Static Source Discipline & Patch Contracts
// ---------------------------------------------------------------------------

/** Strip block and line comments while preserving string literals and line count. */
function stripCommentsKeepLines(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
}

/** Upstream brand icons legitimately carry brand colors; they are exempt from the color checks. */
const UPSTREAM_BRAND_ICON_MARKERS = ['social-color-logos', 'social-providers.ts', 'model-providers.ts', 'agent-brand-marks.ts']

const TAILWIND_COLOR_UTILITIES =
  'bg|text|border|border-[xytblrse]|ring|ring-offset|outline|fill|stroke|from|via|to|divide|decoration|shadow|accent|caret|placeholder'
const TAILWIND_PALETTE_NAMES =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose'
const TAILWIND_FIXED_PALETTE_RE = new RegExp(
  `(?<![\\w-])(?:[\\w[\\]&>*=.-]+:)*(?:${TAILWIND_COLOR_UTILITIES})-(?:black|white|(?:${TAILWIND_PALETTE_NAMES})-)(?![a-z])`,
  'g',
)

export function inspectSourceFile(relPath, content, { group }) {
  const errors = []
  const codeNoComments = stripCommentsKeepLines(content)

  // 1. Relative imports must use explicit .ts / .tsx / .json / .css extension
  const importExportRe = /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"](\.\.?\/[^'"]+)['"]/g
  for (const match of codeNoComments.matchAll(importExportRe)) {
    const spec = match[1]
    const cleanSpec = spec.split('?')[0]
    const ext = extname(cleanSpec)
    if (!ext) {
      errors.push(`${relPath}: relative import "${spec}" must include explicit .ts/.tsx extension`)
    } else if (ext === '.js' || ext === '.mjs') {
      errors.push(`${relPath}: relative import "${spec}" in src/ should use .ts/.tsx (TS rewrites extensions at build time)`)
    }
  }

  // 2. Host / Client boundary & ShadcnUI CSS isolation
  const isBrowserHalf = group === 'client' && (relPath.includes('/src/client/') || relPath.endsWith('/src/index.tsx'))
  if (isBrowserHalf) {
    if (/\bfrom\s+['"]node:[^'"]+['"]/.test(codeNoComments)) {
      errors.push(`${relPath}: browser client code must not import node:* builtin modules`)
    }
    if (/(?:^|['"`\n])\s*:root\s*\{/.test(codeNoComments)) {
      errors.push(
        `${relPath}: client styles must scope CSS variables under [data-werden-ui] instead of global :root { ... } to avoid corrupting native DSH`,
      )
    }
  }
  const isClientSource = group === 'client' && relPath.includes('/src/')
  if (isClientSource && !UPSTREAM_BRAND_ICON_MARKERS.some(marker => relPath.includes(marker))) {
    if (/['"`][^'"`]*#[0-9a-fA-F]{3,8}\b/.test(codeNoComments) || /\brgba?\s*\(/.test(codeNoComments)) {
      errors.push(
        `${relPath}: hardcoded hex/rgb color literal detected in client code (use OKLCH semantic tokens from @werden-science/dsh-ui-kit)`,
      )
    }
    const paletteClasses = [...new Set([...codeNoComments.matchAll(TAILWIND_FIXED_PALETTE_RE)].map(match => match[0].trim()))]
    if (paletteClasses.length > 0) {
      errors.push(
        `${relPath}: Tailwind fixed-palette class (${paletteClasses.slice(0, 5).join(', ')}) detected in client code (use semantic token classes such as bg-background / text-foreground)`,
      )
    }
  }
  if (group !== 'client') {
    if (/\bfrom\s+['"]@deepseek-ai\/dsh-client-[^'"]+['"]/.test(codeNoComments)) {
      errors.push(`${relPath}: non-client host package must not import @deepseek-ai/dsh-client-* browser modules`)
    }
  } else {
    // Cross-feature client runtime import check: allow @werden-science/dsh-ui-kit, require `import type` for sibling client features
    const valueImportSiblingRe = /\bimport\s+(?!type\b)[^'"]*?\bfrom\s+['"](@werden-science\/(?!dsh-ui-kit(?:\/|['"])|dsh-contracts['"])[^'"]+)['"]/g
    for (const match of codeNoComments.matchAll(valueImportSiblingRe)) {
      errors.push(`${relPath}: client feature package may only use \`import type\` for sibling "${match[1]}", never runtime imports`)
    }
  }

  // 3. Forbid process.env mutation in plugin source
  if (/\bprocess\.env(?:\.[A-Za-z0-9_]+|\[[^\]]+\])\s*=/.test(codeNoComments) || /\bdelete\s+process\.env\b/.test(codeNoComments)) {
    errors.push(`${relPath}: mutating process.env inside plugin source is forbidden (use Config or ctx.shellEnv)`)
  }

  // 4. Empty catch discipline (aligned with dsh-error-handling)
  const catchRe = /\btry\s*\{([\s\S]*?)\}\s*catch\s*(?:\(\s*([^)]*?)\s*\))?\s*\{([\s\S]*?)\}/g
  for (const match of content.matchAll(catchRe)) {
    const [, tryBody, rawBinding, catchBody] = match
    const strippedCatchStatements = stripCommentsKeepLines(catchBody).replace(/;/g, '').trim()
    const isEmptyCatch = strippedCatchStatements.length === 0
    if (!isEmptyCatch) continue

    const binding = (rawBinding ?? '').trim()
    if (!binding || binding === '_') {
      errors.push(
        `${relPath}: empty catch must bind a descriptive "_reason" identifier (for example \`catch (_cleanupMissing)\`), never bare \`catch {}\` or \`catch (_)\``,
      )
    } else if (!binding.startsWith('_')) {
      errors.push(`${relPath}: unused empty-catch binding "${binding}" must start with "_"`)
    }

    const hasJustificationComment = /\/\/\s*\S{4,}|\/\*\s*\S{4,}/.test(catchBody)
    if (!hasJustificationComment || /\/\/\s*(?:ignore|expected|noop)\s*$/im.test(catchBody.trim())) {
      errors.push(`${relPath}: empty catch (${binding || 'unbound'}) must include a comment explaining why state remains valid`)
    }

    const tryLines = stripCommentsKeepLines(tryBody)
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean)
    if (tryLines.length > 1 && tryLines.filter(l => !l.endsWith('{') && !l.startsWith('}')).length > 1) {
      errors.push(`${relPath}: try block paired with an empty catch must hold a single operation so defects are not silently swallowed`)
    }
  }

  // 5. Waterfall listener `next()` delegation discipline
  const waterfallRe = /\bctx\.on\(\s*['"]([^'"]+)['"]\s*,\s*(?:async\s*)?\(([^)]*)\)\s*(?::[^=]+)?=>\s*\{([\s\S]*?)\}\s*\)/g
  for (const match of content.matchAll(waterfallRe)) {
    const [, eventName, paramList, body] = match
    const params = paramList
      .split(',')
      .map(p => p.trim().split(':')[0].trim())
      .filter(Boolean)
    const lastParam = params.at(-1)
    if (lastParam === 'next') {
      const callsNext = /\bnext\s*\(/.test(stripCommentsKeepLines(body))
      const intentionalVeto = /waterfall-short-circuit:/i.test(body)
      if (!callsNext && !intentionalVeto) {
        errors.push(
          `${relPath}: waterfall listener on "${eventName}" accepts \`next\` without calling \`next()\` (add \`// waterfall-short-circuit: <reason>\` if veto is intentional)`,
        )
      }
    }
  }

  return errors
}

export function checkCordisSources(rootDir) {
  const errors = []

  for (const entry of listPackageEntries(rootDir)) {
    const srcFiles = globSync('src/**/*.{ts,tsx}', { cwd: join(rootDir, entry.dir) })
    for (const sf of srcFiles) {
      const rel = `${entry.dir}/${toPosix(sf)}`
      const content = readFileSync(join(rootDir, rel), 'utf8')
      errors.push(...inspectSourceFile(rel, content, entry))
    }

    // Check cordis.patch.yml / cordis.yml files inside packages
    const yamlFiles = globSync('*.{yml,yaml}', { cwd: join(rootDir, entry.dir) })
    for (const yf of yamlFiles) {
      const rel = `${entry.dir}/${toPosix(yf)}`
      let parsed
      try {
        // Keep official loader platform conditions as inert text, never executable JavaScript.
        parsed = loadYaml(readFileSync(join(rootDir, rel), 'utf8'), {
          schema: DEFAULT_SCHEMA.extend([new Type('tag:yaml.org,2002:js', { kind: 'scalar' })]),
        })
      } catch (err) {
        errors.push(`${rel}: invalid YAML (${err instanceof Error ? err.message : String(err)})`)
        continue
      }
      if (!Array.isArray(parsed) || parsed.length === 0) {
        errors.push(`${rel}: patch file must be a non-empty YAML array`)
        continue
      }
      const seenIds = new Set()
      for (const op of parsed) {
        if (!op || typeof op !== 'object') {
          errors.push(`${rel}: patch operation must be an object`)
          continue
        }
        if (Array.isArray(op.insert)) {
          for (const row of op.insert) {
            if (!row || typeof row !== 'object') {
              errors.push(`${rel}: insert row must be an object`)
              continue
            }
            if (typeof row.id !== 'string' || row.id.trim().length === 0) {
              errors.push(`${rel}: every insert row must declare a stable non-empty "id"`)
            } else if (seenIds.has(row.id)) {
              errors.push(`${rel}: duplicate insert row id "${row.id}"`)
            } else {
              seenIds.add(row.id)
            }

            if (typeof row.name !== 'string' || row.name.trim().length === 0) {
              errors.push(`${rel}: insert row "${row.id ?? '(unknown)'}" must declare a non-empty "name"`)
            } else if (
              entry.group === 'bundle' &&
              (row.name.startsWith('.') || row.name.startsWith('/') || /^[A-Za-z]:[\\/]/.test(row.name))
            ) {
              errors.push(
                `${rel}: bundle insert row "${row.id}" must reference an npm package specifier, not filesystem path "${row.name}"`,
              )
            }
          }
        }
      }
    }
  }

  errors.push(...checkClientStylesheets(rootDir))
  errors.push(...checkUiSyncLock(rootDir))

  return errors
}

// ---------------------------------------------------------------------------
// Client build chain: scoped CSS (G1) and bundle `require()` allow-list (G3)
// ---------------------------------------------------------------------------

const CLIENT_CSS_SCOPE = '[data-werden-ui]'
const KEYFRAMES_AT_RULE_RE = /(?:^|-)keyframes$/
const SCOPED_ROOT_TOKEN_RE = /(^|[\s>+~(,])(:root|:host|html|body)(?![\w-])/

/** G1: every ordinary selector in a compiled client stylesheet must live under `[data-werden-ui]`. */
export function inspectScopedCss(relPath, cssText) {
  let root
  try {
    root = postcss.parse(cssText, { from: relPath })
  } catch (err) {
    return [`${relPath}: unparsable CSS (${err instanceof Error ? err.message : String(err)})`]
  }

  const errors = []
  root.walkAtRules(rule => {
    if (KEYFRAMES_AT_RULE_RE.test(rule.name) && !rule.params.startsWith('werden-')) {
      errors.push(`${relPath}: @keyframes "${rule.params}" must be prefixed with "werden-"`)
    }
  })
  root.walkRules(rule => {
    for (let node = rule.parent; node; node = node.parent) {
      if (node.type === 'rule') return
      if (node.type === 'atrule' && KEYFRAMES_AT_RULE_RE.test(node.name)) return
    }
    for (const rawSelector of rule.selectors) {
      const selector = rawSelector.trim()
      if (!selector.startsWith(CLIENT_CSS_SCOPE)) {
        const kind = /^(:root|:host|html|body)(?![\w-])/.test(selector)
          ? `global "${selector}" rule`
          : selector.startsWith('*')
            ? `bare "${selector}" rule`
            : `selector "${selector}"`
        errors.push(`${relPath}: ${kind} must start with ${CLIENT_CSS_SCOPE}`)
      } else if (SCOPED_ROOT_TOKEN_RE.test(selector.slice(CLIENT_CSS_SCOPE.length))) {
        errors.push(`${relPath}: selector "${selector}" targets :root/html/body inside ${CLIENT_CSS_SCOPE}`)
      }
    }
  })
  return errors
}

export function checkClientStylesheets(rootDir) {
  const errors = []
  for (const cssRel of globSync('packages/client/*/lib/werden.css', { cwd: rootDir }).sort()) {
    const rel = toPosix(cssRel)
    errors.push(...inspectScopedCss(rel, readFileSync(join(rootDir, rel), 'utf8')))
  }
  return errors
}

/** G3: `require("...")` calls in a client bundle must hit the host seed list or the package's `dsh.client.external`. */
export function inspectClientBundleRequires(relPath, code, manifest) {
  const declared = Array.isArray(manifest?.dsh?.client?.external) ? manifest.dsh.client.external : []
  const allowed = new Set([...HOST_SEED_MODULES, ...declared])
  const errors = []
  const seen = new Set()
  for (const match of code.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)) {
    const spec = match[1]
    if (seen.has(spec)) continue
    seen.add(spec)
    if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:')) continue
    if (!allowed.has(spec)) {
      errors.push(
        `${relPath}: require("${spec}") is not a host-seeded module nor listed in package.json dsh.client.external (bundle it or declare it)`,
      )
    }
  }
  return errors
}

// ---------------------------------------------------------------------------
// Gate 4: Package Documentation & Test Presence
// ---------------------------------------------------------------------------

export function checkDocsAndTests(rootDir) {
  const errors = []
  for (const { group, dir } of listPackageEntries(rootDir)) {
    const pkgAbs = join(rootDir, dir)
    const readmePath = join(pkgAbs, 'README.md')
    if (!existsSync(readmePath)) {
      errors.push(`${dir}/README.md: missing package README`)
    } else if (group !== 'test-support') {
      const text = readFileSync(readmePath, 'utf8')
      if (!/^##\s+(?:Overview|概述)\b/m.test(text)) {
        errors.push(`${dir}/README.md: missing "## Overview" (or "## 概述") section`)
      }
      if (!/^##\s+Model Experience\b/m.test(text)) {
        errors.push(`${dir}/README.md: missing "## Model Experience" section`)
      }
      if (!/^##\s+Known Limitations and Deferred Work\b/m.test(text)) {
        errors.push(`${dir}/README.md: missing "## Known Limitations and Deferred Work" section`)
      }
    }

    if (group !== 'test-support') {
      const specs = globSync('tests/**/*.spec.{ts,tsx}', { cwd: pkgAbs })
      if (specs.length === 0) {
        errors.push(`${dir}/tests/: must contain at least one *.spec.ts test file`)
      } else {
        for (const sp of specs) {
          const specText = readFileSync(join(pkgAbs, sp), 'utf8')
          if (!/\bexpect\s*\(/.test(specText)) {
            errors.push(`${dir}/${toPosix(sp)}: test file contains zero expect(...) assertions`)
          }
        }
      }
    }
  }
  return errors
}

// ---------------------------------------------------------------------------
// Gate 5: Git Discipline, Secret Leak Guard & Test-Sync Check
// ---------------------------------------------------------------------------

export function validateBranchName(branch) {
  if (!branch || branch === 'HEAD' || branch === 'main' || branch === 'master') return []
  if (!BRANCH_RE.test(branch)) {
    return [
      `git branch "${branch}" violates naming convention (expected feat|fix|docs|chore|refactor|test|perf|build|ci|backup/<kebab-topic>, or cursor/<kebab-topic>-<id> for cloud agents)`,
    ]
  }
  return []
}

export function validateCommitMessage(rawMessage) {
  const header = rawMessage
    .split(/\r?\n/)
    .map(l => l.trim())
    .find(l => l.length > 0 && !l.startsWith('#'))
  if (!header) {
    return ['commit message is empty']
  }
  if (!COMMIT_MSG_RE.test(header)) {
    return [
      `commit header "${header}" must follow Conventional Commits: <type>(<scope>): <summary>`,
    ]
  }
  if (header.length > 100) {
    return [`commit header exceeds 100 characters (${header.length}): "${header}"`]
  }
  return []
}

export function checkForbiddenPath(relPosixPath) {
  const base = basename(relPosixPath)
  if (relPosixPath.startsWith('.dsh-home/') || relPosixPath.startsWith('tmp/') || relPosixPath.startsWith('.tmp/')) {
    return `${relPosixPath}: runtime/temporary directory must never be committed`
  }
  if (relPosixPath.startsWith('.agents/worktrees/')) {
    return `${relPosixPath}: git worktree checkout must never be committed`
  }
  if (/^packages\/[^/]+\/[^/]+\/lib\//.test(relPosixPath) || relPosixPath.endsWith('.tsbuildinfo')) {
    return `${relPosixPath}: build artifact must not be tracked in git`
  }
  if ((base === '.env' || base.startsWith('.env.')) && base !== '.env.example') {
    return `${relPosixPath}: .env secret file must never be committed`
  }
  if (/credentials.*\.json$/i.test(base) || /\.(?:pem|key|p12)$/i.test(base)) {
    return `${relPosixPath}: credential/private-key file must never be committed`
  }
  return undefined
}

export function checkTestSync(stagedFiles, commitMsg = '') {
  if (/\[no-behavior-change\]/i.test(commitMsg)) return []
  const normalized = stagedFiles.map(toPosix)
  const touchedSrcPackages = new Set()
  const touchedTestPackages = new Set()

  for (const file of normalized) {
    const srcMatch = /^(packages\/[^/]+\/[^/]+)\/src\//.exec(file)
    if (srcMatch) touchedSrcPackages.add(srcMatch[1])
    const testMatch = /^(packages\/[^/]+\/[^/]+)\/tests\//.exec(file)
    if (testMatch) touchedTestPackages.add(testMatch[1])
  }

  const errors = []
  for (const pkgDir of touchedSrcPackages) {
    if (!touchedTestPackages.has(pkgDir)) {
      errors.push(
        `${pkgDir}: source files under src/ are staged without corresponding tests under ${pkgDir}/tests/ (same-commit test sync rule)`,
      )
    }
  }
  return errors
}

function tryGit(rootDir, args) {
  const res = spawnSync('git', args, { cwd: rootDir, encoding: 'utf8' })
  if (res.status !== 0) return undefined
  return res.stdout.trim()
}

export function checkGitHygiene(rootDir, options = {}) {
  const errors = []
  if (!existsSync(join(rootDir, '.git'))) return errors

  const branch = tryGit(rootDir, ['symbolic-ref', '--short', 'HEAD']) ?? 'HEAD'
  errors.push(...validateBranchName(branch))

  if (options.commitMsg !== undefined) {
    errors.push(...validateCommitMessage(options.commitMsg))
  } else if (options.commitMsgFile !== undefined) {
    const raw = readFileSync(resolve(rootDir, options.commitMsgFile), 'utf8')
    errors.push(...validateCommitMessage(raw))
  }

  const candidateOut = options.stagedOnly
    ? tryGit(rootDir, ['diff', '--cached', '--name-only', '--diff-filter=ACMR'])
    : tryGit(rootDir, ['ls-files', '--cached'])
  const files = candidateOut ? candidateOut.split(/\r?\n/).filter(Boolean).map(toPosix) : []

  const stagedOut = tryGit(rootDir, ['diff', '--cached', '--name-only', '--diff-filter=ACMR'])
  const stagedFiles = stagedOut ? stagedOut.split(/\r?\n/).filter(Boolean).map(toPosix) : []
  for (const sf of stagedFiles) {
    if (!files.includes(sf)) files.push(sf)
  }

  for (const rel of files) {
    const pathViolation = checkForbiddenPath(rel)
    if (pathViolation) {
      errors.push(pathViolation)
      continue
    }
    const abs = join(rootDir, rel)
    if (!existsSync(abs)) continue
    const st = statSync(abs)
    if (!st.isFile()) continue
    if (st.size > MAX_TRACKED_FILE_BYTES) {
      errors.push(`${rel}: file size ${st.size} bytes exceeds 2 MiB repository limit`)
      continue
    }
    // Scan text files up to 512 KiB for hardcoded tokens/keys
    if (st.size <= 512 * 1024 && !rel.endsWith('.lock') && !rel.endsWith('dsh-gate.mjs') && !rel.endsWith('.spec.ts')) {
      const text = readFileSync(abs, 'utf8')
      for (const pat of SECRET_PATTERNS) {
        if (pat.regex.test(text)) {
          errors.push(`${rel}: detected potential ${pat.label}`)
        }
      }
    }
  }

  if (options.stagedOnly && stagedFiles.length > 0) {
    errors.push(...checkTestSync(stagedFiles, options.commitMsg ?? ''))
  }

  return errors
}

// ---------------------------------------------------------------------------
// Gate 6: Build, Typecheck, Unit Tests, Built-Artifact Smoke & Drift
// ---------------------------------------------------------------------------

export function runTypecheckProjects(rootDir) {
  const projects = []
  for (const agg of ['tsconfig.host.json', 'tsconfig.client.json']) {
    const aggPath = join(rootDir, agg)
    if (!existsSync(aggPath)) continue
    const parsed = readJsonOrJsonc(aggPath)
    if (Array.isArray(parsed.references) && parsed.references.length > 0) {
      projects.push(agg)
    }
  }
  if (projects.length === 0) return []
  const tscBin = join(rootDir, 'node_modules/typescript/bin/tsc')
  const res = spawnSync(process.execPath, [tscBin, '-b', ...projects], {
    cwd: rootDir,
    encoding: 'utf8',
  })
  if (res.status !== 0) {
    const detail = [res.stdout, res.stderr].filter(Boolean).join('\n').trim()
    return [`tsc -b ${projects.join(' ')} failed (exit ${res.status ?? 1}):\n${detail}`]
  }
  return []
}

function runPnpmStep(rootDir, scriptName) {
  const res =
    process.platform === 'win32'
      ? spawnSync('cmd.exe', ['/d', '/s', '/c', `pnpm run ${scriptName}`], {
          cwd: rootDir,
          encoding: 'utf8',
        })
      : spawnSync('pnpm', ['run', scriptName], {
          cwd: rootDir,
          encoding: 'utf8',
        })
  if (res.status !== 0) {
    const detail = [res.stdout, res.stderr].filter(Boolean).join('\n').trim()
    return [`pnpm run ${scriptName} failed (exit ${res.status ?? 1}):\n${detail}`]
  }
  return []
}

/** Execute a client bundle with a jsdom window when jsdom is available, otherwise with a minimal stand-in. */
function evaluateClientBundle(code, loader, JSDOM) {
  if (!JSDOM) {
    runInNewContext(code, { window: { __ModuleLoader__: loader } })
    return () => {}
  }
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only' })
  try {
    dom.window.__ModuleLoader__ = loader
    dom.window.eval(code)
  } catch (err) {
    dom.window.close()
    throw err
  }
  return () => dom.window.close()
}

async function loadJsdom() {
  // Optional at runtime: a checkout without jsdom installed falls back to a bare vm window.
  try {
    return (await import('jsdom')).JSDOM
  } catch (err) {
    if (err?.code === 'ERR_MODULE_NOT_FOUND') return null
    throw err
  }
}

export async function runBuiltArtifactSmoke(rootDir) {
  const errors = []
  const { Context, Service } = await import('@deepseek-ai/cordis')
  const JSDOM = await loadJsdom()
  // `FiberState` in `@deepseek-ai/cordis` is a TypeScript `const enum` erased in `lib/index.js`.
  const FIBER_STATE = {
    PENDING: 0,
    LOADING: 1,
    ACTIVE: 2,
    FAILED: 3,
    DISPOSED: 4,
    UNLOADING: 5,
  }

  for (const { group, dir, manifest } of listPackageEntries(rootDir)) {
    const builtEntryAbs = join(rootDir, dir, 'lib/index.js')
    const builtTypesAbs = join(rootDir, dir, 'lib/types/index.d.ts')
    if (!existsSync(builtEntryAbs)) {
      errors.push(`${dir}: missing built runtime entry lib/index.js`)
      continue
    }
    if (!existsSync(builtTypesAbs)) {
      errors.push(`${dir}: missing built declaration entry lib/types/index.d.ts`)
      continue
    }

    if (group === 'client' && manifest?.dsh?.client?.platform === 'web') {
      const clientBundleAbs = join(rootDir, dir, 'lib/client.js')
      if (!existsSync(clientBundleAbs)) {
        errors.push(`${dir}: missing built browser bundle lib/client.js`)
        continue
      }
      const code = readFileSync(clientBundleAbs, 'utf8')
      const requireErrors = inspectClientBundleRequires(`${dir}/lib/client.js`, code, manifest)
      if (requireErrors.length > 0) {
        errors.push(...requireErrors)
        continue
      }
      let registeredSpec = null
      const loader = {
        load(spec) {
          registeredSpec = spec
        },
      }
      let disposeWindow = () => {}
      try {
        disposeWindow = evaluateClientBundle(code, loader, JSDOM)
      } catch (err) {
        errors.push(`${dir}/lib/client.js: failed to evaluate window.__ModuleLoader__.load (${err?.message ?? String(err)})`)
        continue
      }
      try {
        if (!registeredSpec || registeredSpec.id !== manifest.name || typeof registeredSpec.factory !== 'function') {
          errors.push(`${dir}/lib/client.js: must call window.__ModuleLoader__.load({ id: "${manifest.name}", factory })`)
          continue
        }
        const modExports = registeredSpec.factory(reqId => {
          if (reqId === '@deepseek-ai/cordis') return { Service }
          return {}
        })
        if (typeof modExports?.apply !== 'function') {
          errors.push(`${dir}/lib/client.js: client module factory must export named \`apply(ctx)\` function`)
        }
      } catch (err) {
        errors.push(`${dir}/lib/client.js: client module factory threw (${err?.message ?? String(err)})`)
        continue
      } finally {
        disposeWindow()
      }
    }

    let mod
    try {
      mod = await import(`${pathToFileURL(builtEntryAbs).href}?t=${Date.now()}`)
    } catch (err) {
      errors.push(`${dir}/lib/index.js: plain Node import failed (${err instanceof Error ? err.message : String(err)})`)
      continue
    }

    const hasApply = typeof mod.apply === 'function'
    const defaultIsService =
      typeof mod.default === 'function' && mod.default.prototype instanceof Service

    if ('default' in mod && !defaultIsService) {
      errors.push(
        `${dir}/lib/index.js: unexpected default export detected (only Service subclasses may use default export; function plugins must use named \`export function apply\`)`,
      )
      continue
    }

    if (!hasApply && !defaultIsService && group === 'bundle') {
      errors.push(`${dir}/lib/index.js: bundle entry must export named \`apply\` or default Service subclass`)
      continue
    }

    if ('Config' in mod && typeof mod.Config !== 'function') {
      errors.push(`${dir}/lib/index.js: exported \`Config\` must be a callable Standard Schema / Schemastery validator, not a plain object`)
      continue
    }

    if (group !== 'client' && (hasApply || defaultIsService)) {
      const ctx = new Context()
      const dataRoot = manifest.name === '@werden-science/dsh-workspace' ? mkdtempSync(join(tmpdir(), 'werden-artifact-smoke-')) : null
      try {
        const pluginTarget = defaultIsService ? mod.default : mod
        const declaredInject = defaultIsService
          ? (mod.default.inject ?? [])
          : Array.isArray(mod.inject)
            ? mod.inject
            : []
        const fiber = dataRoot ? ctx.plugin(pluginTarget, { dataRoot }) : ctx.plugin(pluginTarget)
        if (declaredInject.length === 0) {
          await fiber.await()
        } else {
          await new Promise(resolveDelay => setTimeout(resolveDelay, 20))
        }

        if (fiber.state === FIBER_STATE.FAILED) {
          errors.push(`${dir}/lib/index.js: mounting into Cordis entered FAILED state`)
        } else if (declaredInject.length === 0 && fiber.state !== FIBER_STATE.ACTIVE) {
          errors.push(`${dir}/lib/index.js: plugin with zero inject dependencies did not reach ACTIVE (got state ${fiber.state})`)
        }

        await fiber.dispose()
        if (fiber.state !== FIBER_STATE.DISPOSED) {
          errors.push(`${dir}/lib/index.js: fiber did not reach DISPOSED after dispose()`)
        }
      } catch (err) {
        errors.push(`${dir}/lib/index.js: Cordis lifecycle smoke threw (${err instanceof Error ? err.message : String(err)})`)
      } finally {
        await ctx.fiber.dispose()
        if (dataRoot) rmSync(dataRoot, { recursive: true, force: true })
      }
    }
  }

  // Client-only workspaces do not ship the science bundle. When it exists, the smoke is mandatory.
  if (!existsSync(join(rootDir, 'packages/bundle/science/package.json'))) return errors
  try {
    const backendSmokePath = join(rootDir, 'packages/bundle/science/tests/backend-built-smoke.mjs')
    const backendSmoke = await import(pathToFileURL(backendSmokePath).href)
    if (typeof backendSmoke.runBackendBuiltArtifactSmoke !== 'function') {
      errors.push('packages/bundle/science/tests/backend-built-smoke.mjs: missing runBackendBuiltArtifactSmoke(rootDir) export')
    } else {
      const backendErrors = await backendSmoke.runBackendBuiltArtifactSmoke(rootDir)
      if (!Array.isArray(backendErrors)) errors.push('packages/bundle/science/tests/backend-built-smoke.mjs: smoke must return string[]')
      else errors.push(...backendErrors)
    }
  } catch (err) {
    errors.push(`packages/bundle/science/tests/backend-built-smoke.mjs: backend co-load smoke failed (${err instanceof Error ? err.message : String(err)})`)
  }
  return errors
}

/** Include untracked, non-ignored source too: the gate can run before staging a feature. */
export function snapshotBuildInputs(rootDir) {
  if (!existsSync(join(rootDir, '.git'))) return new Map()
  const names = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: rootDir, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  const inputs = new Map()
  for (const name of names.split('\0').filter(Boolean)) {
    const path = join(rootDir, name)
    if (existsSync(path) && statSync(path).isFile()) inputs.set(name, createHash('sha256').update(readFileSync(path)).digest('hex'))
  }
  return inputs
}

export function checkBuildDrift(rootDir, before) {
  if (before) {
    const after = snapshotBuildInputs(rootDir)
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter(key => before.get(key) !== after.get(key))
    return changed.map(key => `build drift: ${key}`)
  }
  if (!existsSync(join(rootDir, '.git'))) return []
  const hasHead = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: rootDir, encoding: 'utf8' }).status === 0
  if (!hasHead) return []

  const diffOut = tryGit(rootDir, ['diff', '--name-only']) ?? ''
  if (diffOut.length > 0) {
    return [`build drift detected in tracked files:\n  ${diffOut.split(/\r?\n/).join('\n  ')}`]
  }
  return []
}

export async function runPipeline(rootDir) {
  const inputs = snapshotBuildInputs(rootDir)
  for (const step of ['typecheck', 'test', 'build']) {
    const stepErrors = runPnpmStep(rootDir, step)
    if (stepErrors.length > 0) return stepErrors
  }
  const cssErrors = checkClientStylesheets(rootDir)
  if (cssErrors.length > 0) return cssErrors
  const smokeErrors = await runBuiltArtifactSmoke(rootDir)
  if (smokeErrors.length > 0) return smokeErrors
  return checkBuildDrift(rootDir, inputs)
}

// ---------------------------------------------------------------------------
// Scaffold Subcommand (`pnpm run scaffold`)
// ---------------------------------------------------------------------------

export function scaffoldPackage(rootDir, { group, name, role = 'plugin', description }) {
  if (!group || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(group)) {
    throw new Error(`Invalid --group "${group ?? ''}" (use lowercase kebab-case, e.g. literature, core, bundle, client)`)
  }
  if (!name || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    throw new Error(`Invalid --name "${name ?? ''}" (use lowercase kebab-case, e.g. paper-index)`)
  }
  const validRoles = new Set(['plugin', 'service', 'provider', 'tool', 'bundle'])
  if (!validRoles.has(role)) {
    throw new Error(`Invalid --role "${role}" (expected one of: ${[...validRoles].join(', ')})`)
  }

  const rootPkg = readJsonOrJsonc(join(rootDir, 'package.json'))
  const scope = rootPkg.werden?.scope ?? '@werden-science'
  const repoUrl = rootPkg.werden?.repositoryUrl ?? 'git+https://github.com/YangAeronautics/Werden-Science.git'
  const pkgFullName = name.startsWith('dsh-') ? `${scope}/${name}` : `${scope}/dsh-${name}`
  const pkgRelDir = `packages/${group}/${name}`
  const pkgAbsDir = join(rootDir, pkgRelDir)

  if (existsSync(pkgAbsDir)) {
    throw new Error(`Package directory already exists: ${pkgRelDir}`)
  }

  mkdirSync(join(pkgAbsDir, 'src'), { recursive: true })
  mkdirSync(join(pkgAbsDir, 'tests'), { recursive: true })

  const isClient = group === 'client'
  const isBundle = group === 'bundle' || role === 'bundle'
  const summary = description ?? `Werden Science ${name} (${role}) package for DeepSeek Harness.`

  const files = [
    ...(isBundle ? ['locale/en.json', 'locale/zh.json'] : []),
    'lib/index.js',
    ...(isBundle ? ['cordis.patch.yml'] : []),
    'lib/types/**/*.d.ts',
    'lib/types/**/*.d.ts.map',
    'lib/**/*.js.map',
    'src',
  ]

  const pkgManifest = {
    name: pkgFullName,
    version: rootPkg.version,
    description: summary,
    publishConfig: { access: 'public' },
    repository: {
      type: 'git',
      url: repoUrl,
      directory: pkgRelDir,
    },
    type: 'module',
    main: 'lib/index.js',
    types: 'lib/types/index.d.ts',
    exports: {
      '.': {
        types: './lib/types/index.d.ts',
        default: './lib/index.js',
      },
      ...(isBundle
        ? {
            './package.json': './package.json',
            './locale/*.json': './locale/*.json',
          }
        : {}),
      ...(isClient
        ? {
            './client': {
              types: './lib/types/client/index.d.ts',
              default: './lib/client.js',
            },
          }
        : {}),
    },
    files,
    ...(isBundle ? { dsh: { bundle: { patch: './cordis.patch.yml' } } } : {}),
    ...(isClient ? { dsh: { client: { platform: 'web' } } } : {}),
    engines: {
      dsh: rootPkg.engines?.dsh ?? DSH_DECLARED_RANGE,
      node: rootPkg.engines?.node ?? '^24.22.3 || >=26.13.1',
    },
    license: 'MIT',
    dependencies: {
      '@deepseek-ai/schemastery': '^3.20.1',
    },
    peerDependencies: {
      '@deepseek-ai/cordis': '~4.2.1',
    },
    devDependencies: {
      '@deepseek-ai/cordis': '~4.2.1',
    },
  }

  writeFileSync(join(pkgAbsDir, 'package.json'), `${JSON.stringify(pkgManifest, null, 2)}\n`, 'utf8')
  writeFileSync(
    join(pkgAbsDir, 'tsconfig.json'),
    `${JSON.stringify(
      {
        extends: isClient ? '../../../tsconfig.base.client.json' : '../../../tsconfig.base.json',
        compilerOptions: { rootDir: 'src', outDir: 'lib/types' },
        include: ['src'],
      },
      null,
      2,
    )}\n`,
    'utf8',
  )

  const pascal = name
    .split('-')
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
  const camelServiceKey = `werden${pascal}`

  const srcCode =
    role === 'service'
      ? `import { Service, type Context } from '@deepseek-ai/cordis'

declare module '@deepseek-ai/cordis' {
  interface Context {
    ${camelServiceKey}: ${pascal}Service
  }
}

export interface ${pascal}Request {
  readonly query: string
}

export interface ${pascal}Result {
  readonly normalized: string
}

export abstract class ${pascal}Service extends Service {
  constructor(ctx: Context) {
    super(ctx, '${camelServiceKey}')
  }

  abstract execute(request: ${pascal}Request): Promise<${pascal}Result>
}
`
      : `import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'

export const name = 'werden-${name}'

export interface Config {
  enabled: boolean
}

export const Config: Schema<Config> = Schema.object({
  enabled: Schema.boolean().default(true),
})

export function apply(ctx: Context, config: Config): void {
  if (!config.enabled) return
  ctx.effect(() => {
    return () => {}
  })
}
`

  writeFileSync(join(pkgAbsDir, 'src/index.ts'), srcCode, 'utf8')

  const testCode =
    role === 'service'
      ? `import { Context, FiberState } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { ${pascal}Service, type ${pascal}Request, type ${pascal}Result } from '../src/index.ts'

class Local${pascal}Provider extends ${pascal}Service {
  async execute(request: ${pascal}Request): Promise<${pascal}Result> {
    return { normalized: request.query.trim() }
  }
}

describe('${pkgFullName} service seam', () => {
  it('mounts concrete provider and cleans up service on dispose', async () => {
    const ctx = new Context()
    const fiber = ctx.plugin(Local${pascal}Provider)
    await fiber.await()
    expect(fiber.state).toBe(FiberState.ACTIVE)
    expect(await ctx.${camelServiceKey}.execute({ query: '  test  ' })).toEqual({ normalized: 'test' })

    await fiber.dispose()
    expect(ctx.get('${camelServiceKey}')).toBeUndefined()
    await ctx.fiber.dispose()
  })
})
`
      : `import { Context, FiberState } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import * as pluginMod from '../src/index.ts'

describe('${pkgFullName}', () => {
  it('validates Config defaults and mounts/disposes cleanly in Cordis', async () => {
    expect('default' in pluginMod).toBe(false)
    expect(pluginMod.Config({})).toEqual({ enabled: true })

    const ctx = new Context()
    const fiber = ctx.plugin(pluginMod)
    await fiber.await()
    expect(fiber.state).toBe(FiberState.ACTIVE)

    await fiber.dispose()
    expect(fiber.state).toBe(FiberState.DISPOSED)
    await ctx.fiber.dispose()
  })
})
`

  writeFileSync(join(pkgAbsDir, `tests/${name}.spec.ts`), testCode, 'utf8')

  if (isBundle) {
    mkdirSync(join(pkgAbsDir, 'locale'), { recursive: true })
    writeFileSync(
      join(pkgAbsDir, 'locale/en.json'),
      `${JSON.stringify({ meta: { title: `Werden ${pascal}`, description: summary } }, null, 2)}\n`,
      'utf8',
    )
    writeFileSync(
      join(pkgAbsDir, 'locale/zh.json'),
      `${JSON.stringify({ meta: { title: `Werden ${pascal}`, description: summary } }, null, 2)}\n`,
      'utf8',
    )
    writeFileSync(
      join(pkgAbsDir, 'cordis.patch.yml'),
      `- insert:\n    - id: werden-${name}\n      name: '${pkgFullName}'\n`,
      'utf8',
    )
  }

  writeFileSync(
    join(pkgAbsDir, 'README.md'),
    `# ${pkgFullName}\n\n## Overview\n\n${summary}\n\n## Model Experience\n\nNone, as \`${pkgFullName}\` contributes no direct model-visible prompt or tool schema yet.\n\n#### KV Cache effect\n\nPreserves existing reusable prompt prefixes.\n\n## Known Limitations and Deferred Work\n\n- **Initial scaffold** — Domain implementation and integration tests to be expanded.\n`,
    'utf8',
  )

  // Register in tsconfig.host.json or tsconfig.client.json + tsconfig.base.json paths
  const aggTsPath = join(rootDir, isClient ? 'tsconfig.client.json' : 'tsconfig.host.json')
  if (existsSync(aggTsPath)) {
    const aggTs = readJsonOrJsonc(aggTsPath)
    const refPath = `./${pkgRelDir}`
    aggTs.references = aggTs.references ?? []
    if (!aggTs.references.some(r => r.path === refPath)) {
      aggTs.references.push({ path: refPath })
      aggTs.references.sort((a, b) => a.path.localeCompare(b.path))
      writeFileSync(aggTsPath, `${JSON.stringify(aggTs, null, 2)}\n`, 'utf8')
    }
  }

  const baseTsPath = join(rootDir, 'tsconfig.base.json')
  if (existsSync(baseTsPath)) {
    const baseTs = readJsonOrJsonc(baseTsPath)
    baseTs.compilerOptions = baseTs.compilerOptions ?? {}
    baseTs.compilerOptions.paths = baseTs.compilerOptions.paths ?? {}
    baseTs.compilerOptions.paths[pkgFullName] = [`./${pkgRelDir}/src/index.ts`]
    writeFileSync(baseTsPath, `${JSON.stringify(baseTs, null, 2)}\n`, 'utf8')
  }

  return { pkgFullName, pkgRelDir }
}

// ---------------------------------------------------------------------------
// CLI Argument Parser & Runner
// ---------------------------------------------------------------------------

function parseFlags(argv) {
  const flags = { _: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--') continue
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      if (eq > 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1)
      } else {
        const key = arg.slice(2)
        const next = argv[i + 1]
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = next
          i += 1
        } else {
          flags[key] = true
        }
      }
    } else {
      flags._.push(arg)
    }
  }
  return flags
}

export async function runAllGates(rootDir, { only, skip } = {}) {
  const allGates = [
    { id: 'hierarchy', run: () => checkHierarchy(rootDir) },
    { id: 'manifests', run: () => checkManifests(rootDir) },
    { id: 'cordis', run: () => checkCordisSources(rootDir) },
    { id: 'docs-tests', run: () => checkDocsAndTests(rootDir) },
    { id: 'git-hygiene', run: () => checkGitHygiene(rootDir) },
    { id: 'drift', run: () => checkBuildDrift(rootDir) },
    { id: 'pipeline', run: () => runPipeline(rootDir) },
  ]

  const onlySet = only ? new Set(String(only).split(',').map(s => s.trim()).filter(Boolean)) : undefined
  const skipSet = skip ? new Set(String(skip).split(',').map(s => s.trim()).filter(Boolean)) : new Set()
  // By default `drift` is already run at the end of `pipeline`; only run standalone `drift` when explicitly selected
  if (!onlySet) skipSet.add('drift')

  const results = []
  for (const gate of allGates) {
    if (onlySet && !onlySet.has(gate.id)) continue
    if (skipSet.has(gate.id)) continue
    const startedAt = Date.now()
    const violations = await gate.run()
    results.push({
      gate: gate.id,
      ok: violations.length === 0,
      durationMs: Date.now() - startedAt,
      violations,
    })
    // Short-circuit pipeline if static gates already failed
    if (violations.length > 0 && gate.id !== 'pipeline' && !onlySet) {
      // Continue collecting all static violations, then skip expensive pipeline
      skipSet.add('pipeline')
    }
  }
  return results
}

async function main() {
  const flags = parseFlags(process.argv.slice(2))
  const subcommand = flags._[0] ?? 'check'
  const rootDir = flags.root ? resolve(String(flags.root)) : DEFAULT_ROOT

  if (subcommand === 'typecheck') {
    const violations = runTypecheckProjects(rootDir)
    if (violations.length > 0) {
      for (const v of violations) console.error(v)
      process.exitCode = 1
    } else {
      console.log('TypeScript project references check passed.')
    }
    return
  }

  if (subcommand === 'check') {
    // Fail fast before collecting/executing gate phases: wrong Node.js, missing or
    // incomplete node_modules, or a workspace package version that drifted from root.
    const preflightErrors = runGatePreflight(rootDir)
    if (preflightErrors.length > 0) {
      if (flags.json) {
        console.log(JSON.stringify({ ok: false, preflight: { ok: false, errors: preflightErrors }, results: [] }, null, 2))
      } else {
        console.error('[FAIL] gate preflight — refusing to start the gate:')
        for (const error of preflightErrors) console.error(`  - ${error}`)
        console.error('\nAcceptance gates FAILED (preflight).')
      }
      process.exitCode = 1
      return
    }
    const results = await runAllGates(rootDir, { only: flags.only, skip: flags.skip })
    const ok = results.every(r => r.ok)

    if (flags.json) {
      console.log(JSON.stringify({ ok, timestamp: new Date().toISOString(), results }, null, 2))
    } else {
      for (const r of results) {
        const badge = r.ok ? 'PASS' : 'FAIL'
        console.log(`[${badge}] ${r.gate} (${r.durationMs}ms)`)
        for (const v of r.violations) {
          console.error(`  - ${v}`)
        }
      }
      console.log(ok ? '\nAll acceptance gates passed.' : '\nAcceptance gates FAILED.')
    }
    process.exitCode = ok ? 0 : 1
    return
  }

  if (subcommand === 'git-check') {
    const violations = checkGitHygiene(rootDir, {
      stagedOnly: Boolean(flags.staged),
      commitMsg: typeof flags['commit-msg'] === 'string' ? flags['commit-msg'] : undefined,
      commitMsgFile: typeof flags['commit-msg-file'] === 'string' ? flags['commit-msg-file'] : undefined,
    })
    if (flags.json) {
      console.log(JSON.stringify({ ok: violations.length === 0, violations }, null, 2))
    } else if (violations.length > 0) {
      console.error('[FAIL] git-check violations:')
      for (const v of violations) console.error(`  - ${v}`)
    } else {
      console.log('[PASS] git-check clean.')
    }
    process.exitCode = violations.length === 0 ? 0 : 1
    return
  }

  if (subcommand === 'scaffold') {
    const created = scaffoldPackage(rootDir, {
      group: flags.group,
      name: flags.name,
      role: flags.role ?? 'plugin',
      description: flags.description,
    })
    console.log(`Scaffolded ${created.pkgFullName} at ${created.pkgRelDir}`)
    return
  }

  if (subcommand === 'install-hooks') {
    for (const hookName of ['pre-commit', 'commit-msg']) {
      const hookPath = join(rootDir, '.githooks', hookName)
      if (existsSync(hookPath)) {
        try {
          chmodSync(hookPath, 0o755)
        } catch (_winChmod) {
          // Windows filesystems ignore POSIX executable mode bits while Git reads the shebang directly.
        }
      }
    }
    execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: rootDir, stdio: 'inherit' })
    console.log('Configured git core.hooksPath -> .githooks')
    return
  }

  console.error(`Unknown subcommand "${subcommand}". Expected: check | git-check | scaffold | install-hooks`)
  process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main()
}
