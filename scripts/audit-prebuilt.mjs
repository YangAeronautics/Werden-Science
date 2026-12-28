#!/usr/bin/env node
// Audit a compat prebuilt distribution tree and write its full sha256sums + JSON.
// Usage: node audit-prebuilt.mjs <tree> <auditOut> <range> <baseline> <sourceCommit> <manifestSha256> <lockSha256>
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { EXPECTED_PUBLIC_PACKAGES } from './npm-publish-plan.mjs'

const tree = realpathSync(resolve(process.argv[2]))
const auditOut = resolve(process.argv[3])
const range = process.argv[4]
const baseline = process.argv[5]
const sourceCommit = process.argv[6]
const manifestSha = process.argv[7]
const lockSha = process.argv[8]
const sha256 = data => createHash('sha256').update(data).digest('hex')
const readJson = p => JSON.parse(readFileSync(p, 'utf8'))
const relFiles = []
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    if (entry.name === '.git') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full)
    else if (entry.isFile()) relFiles.push({ full, rel: relative(tree, full).split(sep).join('/'), size: statSync(full).size })
  }
}
walk(tree)
const lines = []
for (const item of relFiles) { item.sha256 = sha256(readFileSync(item.full)); lines.push(`${item.sha256}  ${item.rel}`) }
writeFileSync(auditOut, `${lines.join('\n')}\n`, 'utf8')
const forbiddenPaths = relFiles.filter(f => /(^|\/)(__pycache__|\.git)(\/|$)|\.pyc$/.test(f.rel)).map(f => f.rel)

// Package identities and runtime dependency closure.
const pkgs = []
function walkPkg(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkPkg(full)
    else if (entry.name === 'package.json') {
      const rel = relative(tree, full).split(sep).join('/')
      if (/^node_modules\/(?:@[^/]+\/)?[^/]+\/package\.json$/.test(rel) || /^node_modules\/(?:@[^/]+\/)?[^/]+\/node_modules\/(?:@[^/]+\/)?[^/]+\/package\.json$/.test(rel)) pkgs.push({ dir, rel })
    }
  }
}
walkPkg(join(tree, 'node_modules'))
function resolveDep(fromDir, name) {
  let cur = fromDir
  while (true) {
    const candidate = join(cur, 'node_modules', ...name.split('/'), 'package.json')
    if (existsSync(candidate)) return candidate
    const parent = dirname(cur)
    if (!cur.startsWith(tree) || parent === cur) return null
    cur = parent
  }
}
let checked = 0, requiredMissing = 0, optionalMissing = 0, forbiddenPackages = 0, workspaceProtocol = 0
const identities = new Set(), hostRuntimePackages = []
for (const { dir, rel } of pkgs) {
  const pkg = readJson(join(dir, 'package.json'))
  identities.add(`${pkg.name}@${pkg.version}`)
  if (/^(?:@deepseek-ai\/)?(?:cordis|dsh)(?:-|$)/.test(pkg.name)) hostRuntimePackages.push(`${pkg.name}@${pkg.version}`)
  if (pkg.name === 'client-only' || pkg.name === 'react-aria-components') forbiddenPackages++
  for (const field of ['dependencies', 'optionalDependencies']) {
    for (const dep of Object.keys(pkg[field] ?? {})) {
      checked++
      if (pkg[field][dep] === 'workspace:*') workspaceProtocol++
      if (!resolveDep(dir, dep)) { if (field === 'optionalDependencies') optionalMissing++; else requiredMissing++ }
    }
  }
}
const entry = readJson(join(tree, 'package.json'))
const receipt = readJson(join(tree, 'github-bundle-source.json'))
const internalRoot = join(tree, 'node_modules', '@werden-science')
const internalNames = existsSync(internalRoot) ? readdirSync(internalRoot).filter(n => n.startsWith('dsh-')).sort() : []
const packageChecks = []
let engineMatches = 0, dshPeerCount = 0, dshPeerRangeMatches = 0, hostDevCount = 0, hostDevBaselineMatches = 0, dshPeerDevCount = 0, dshPeerDevBaselineMatches = 0, mirrorDevCount = 0, mirrorDevMatches = 0, pureDevCount = 0, pureDevBaselineMatches = 0
const allInternal = [{ name: entry.name, dir: tree, pkg: entry }, ...internalNames.map(n => {
  const dir = join(internalRoot, n); return { name: `@werden-science/${n}`, dir, pkg: readJson(join(dir, 'package.json')) }
})]
for (const { name, pkg } of allInternal) {
  const peers = pkg.peerDependencies ?? {}, devs = pkg.devDependencies ?? {}, deps = pkg.dependencies ?? {}
  const engineOk = pkg.engines?.dsh === range
  if (engineOk) engineMatches++
  let pCount = 0, pOk = 0, pdCount = 0, pdOk = 0, hCount = 0, hOk = 0, mCount = 0, mOk = 0, dCount = 0, dOk = 0
  for (const [dep, r] of Object.entries(peers)) {
    if (!dep.startsWith('@deepseek-ai/dsh')) continue
    pCount++; dshPeerCount++
    if (r === range) { pOk++; dshPeerRangeMatches++ }
    pdCount++; dshPeerDevCount++
    if (devs[dep] === baseline) { pdOk++; dshPeerDevBaselineMatches++ }
  }
  for (const [dep, r] of Object.entries(devs)) {
    if (!dep.startsWith('@deepseek-ai/dsh')) continue
    hCount++; hostDevCount++
    if (r === baseline) { hOk++; hostDevBaselineMatches++ }
    if (Object.hasOwn(peers, dep)) { mCount++; mirrorDevCount++; if (r === baseline && peers[dep] === range) { mOk++; mirrorDevMatches++ } }
    else { dCount++; pureDevCount++; if (r === baseline) { dOk++; pureDevBaselineMatches++ } }
  }
  const hostRuntime = Object.keys(deps).filter(dep => /^(?:@deepseek-ai\/)?(?:cordis|dsh)(?:-|$)/.test(dep))
  packageChecks.push({ name, engineOk, dshPeers: pCount, dshPeerRangeMatches: pOk, dshPeerDev: pdCount, dshPeerDevBaselineMatches: pdOk, hostDev: hCount, hostDevBaselineMatches: hOk, mirrorDev: mCount, mirrorDevMatches: mOk, pureDev: dCount, pureDevBaselineMatches: dOk, hostRuntimeDependencies: hostRuntime, version: pkg.version })
}
const uiDir = join(tree, 'node_modules/@werden-science/dsh-ui-kit')
const canvasPath = join(tree, 'node_modules/@napi-rs/canvas-win32-x64-msvc/LICENSE')
const canvasText = existsSync(canvasPath) ? readFileSync(canvasPath, 'utf8') : ''
const canvasNorm = sha256(Buffer.from(canvasText.replace(/\r\n/g, '\n'), 'utf8'))
const uiMissing = ['THIRD-PARTY-NOTICES.txt', 'UI-DERIVATIONS.md', 'ASSET-LICENSES.md', 'lib/client.js'].filter(f => !existsSync(join(uiDir, f)))
const hostOptional = Object.entries(entry.peerDependencies ?? {}).filter(([n]) => /^(?:@deepseek-ai\/)?(?:cordis|dsh)(?:-|$)/.test(n)).map(([n]) => [n, entry.peerDependenciesMeta?.[n]?.optional === true])
const compat = entry.dsh ?? receipt.dsh
const result = {
  tree, files: relFiles.length, totalBytes: relFiles.reduce((n, f) => n + f.size, 0), auditFile: auditOut, auditFileSha256: sha256(readFileSync(auditOut)),
  forbiddenPaths, entryPackage: `${entry.name}@${entry.version}`, packageRoots: pkgs.length, uniqueIdentities: identities.size,
  dependenciesChecked: checked, requiredMissing, optionalMissing, forbiddenPackages, workspaceProtocol,
  hostRuntimePackages, hostRuntimePackageCount: hostRuntimePackages.length,
  canvasLicenseNormalizedSha256: canvasNorm,
  uiMissing,
  receiptSourceCommit: receipt.source?.commit, receiptManifestSha256: receipt.source?.manifestSha256, receiptLockSha256: receipt.source?.lockSha256,
  receiptDsh: receipt.dsh, receiptCompat: receipt.compat ?? null, receiptTool: receipt.tool ?? null,
  toolVersion: receipt.tool?.version ?? null,
  rootPackageDsh: entry.dsh ?? null, rootPackageEnginesDsh: entry.engines?.dsh ?? null, rootHasBundlePatch: entry.dsh?.bundle?.patch === './cordis.patch.yml' && existsSync(join(tree, 'cordis.patch.yml')),
  hostPeerOptional: hostOptional,
  internalPackageCount: internalNames.length, totalWerdenPackages: allInternal.length,
  engineMatches, engineExpected: allInternal.length,
  dshPeerCount, dshPeerRangeMatches, dshPeerDevCount, dshPeerDevBaselineMatches, hostDevCount, hostDevBaselineMatches,
  mirrorDevCount, mirrorDevMatches, pureDevCount, pureDevBaselineMatches,
  packageChecks,
  entryPackageSha256: sha256(readFileSync(join(tree, 'package.json'))),
  bundleSourceSha256: sha256(readFileSync(join(tree, 'github-bundle-source.json'))),
  cordisPatchSha256: existsSync(join(tree, 'cordis.patch.yml')) ? sha256(readFileSync(join(tree, 'cordis.patch.yml'))) : null,
  uiKitNoticesSha256: existsSync(join(uiDir, 'THIRD-PARTY-NOTICES.txt')) ? sha256(readFileSync(join(uiDir, 'THIRD-PARTY-NOTICES.txt'))) : null,
}
const failures = []
if (forbiddenPaths.length) failures.push('forbidden paths')
if (requiredMissing) failures.push('required dependencies missing')
if (forbiddenPackages) failures.push('forbidden packages')
if (workspaceProtocol) failures.push('workspace protocol')
if (hostRuntimePackages.length) failures.push('host packages present in runtime closure')
if (uiMissing.length) failures.push('ui-kit rights files missing')
if (canvasNorm !== '8802fecf9da4367bc23bcf20b21cc143785fc6c92b152f3fa7fbe6ce08d344d6') failures.push('canvas license hash mismatch')
if (receipt.source?.commit !== sourceCommit || receipt.source?.manifestSha256 !== manifestSha || receipt.source?.lockSha256 !== lockSha) failures.push('receipt source identity mismatch')
if (receipt.dsh !== range || receipt.compat?.dshRange !== range || receipt.compat?.compileBaseline !== baseline) failures.push('receipt compat metadata mismatch')
if (receipt.tool?.version !== '1.0.0-compat.20261222') failures.push('tool identity missing')
if (entry.engines?.dsh !== range || entry.dsh?.bundle?.patch !== './cordis.patch.yml') failures.push('root candidate engines/bundle mismatch')
if (internalNames.length !== EXPECTED_PUBLIC_PACKAGES - 1 || allInternal.length !== EXPECTED_PUBLIC_PACKAGES) failures.push(`expected ${EXPECTED_PUBLIC_PACKAGES} packages`)
if (engineMatches !== EXPECTED_PUBLIC_PACKAGES) failures.push('engines.dsh range mismatch')
if (dshPeerRangeMatches !== dshPeerCount) failures.push('DSH peer range mismatch')
if (dshPeerDevBaselineMatches !== dshPeerDevCount) failures.push('DSH peer dev baseline mismatch')
if (hostDevBaselineMatches !== hostDevCount) failures.push('host dev baseline mismatch')
if (packageChecks.some(p => p.hostRuntimeDependencies.length)) failures.push('host runtime dependency in internal package')
if (hostOptional.some(([, optional]) => !optional)) failures.push('host peer not optional')
result.failures = failures
console.log(JSON.stringify(result, null, 2))
if (failures.length) process.exitCode = 1
