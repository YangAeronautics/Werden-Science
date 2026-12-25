#!/usr/bin/env node
/**
 * Build and audit a self-contained prebuilt distribution tree, then create an
 * orphan Git commit containing that tree in the current repository's object DB.
 * The script never creates refs, tags or pushes; the release workflow verifies
 * the printed commit/tree and pushes the annotated release tag to that commit.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { buildGitBundle } from './github-bundle-delivery.mjs'

const sha256 = data => createHash('sha256').update(data).digest('hex')

function parseCli() {
  const names = ['release-dir', 'source-commit', 'manifest-sha256', 'lock-file', 'lock-sha256', 'dsh-range',
    'compile-baseline', 'source-git-dir', 'vendor-dir', 'python', 'license-supplements',
    'license-supplements-sha256', 'work-dir', 'repo-dir', 'out-json', 'message']
  const { values } = parseArgs({ options: Object.fromEntries(names.map(key => [key, { type: 'string' }])) })
  for (const key of ['release-dir', 'source-commit', 'manifest-sha256', 'lock-file', 'lock-sha256', 'dsh-range',
    'compile-baseline', 'source-git-dir', 'vendor-dir', 'work-dir']) {
    if (!values[key]) throw new Error(`missing --${key}`)
  }
  return values
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, ...options })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`${command} ${args.slice(0, 4).join(' ')} failed (${result.status}): ${(result.stderr || result.stdout || '').trim().slice(0, 1600)}`)
  }
  return result.stdout
}

function main() {
  const values = parseCli()
  const releaseDir = resolve(values['release-dir'])
  const manifestPath = join(releaseDir, 'release-manifest.json')
  const manifestSha = sha256(readFileSync(manifestPath))
  if (manifestSha !== values['manifest-sha256']) throw new Error('manifest hash differs from --manifest-sha256')
  const lockFile = resolve(values['lock-file'])
  const lockSha = sha256(readFileSync(lockFile))
  if (lockSha !== values['lock-sha256']) throw new Error('lockfile hash differs from --lock-sha256')
  const release = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const workDir = resolve(values['work-dir'])
  if (existsSync(workDir)) throw new Error(`work dir already exists: ${workDir}`)
  mkdirSync(workDir, { recursive: true })
  const treeDir = join(workDir, 'tree')
  const auditFile = join(workDir, 'tree.sha256sums')
  const buildJsonPath = join(workDir, 'build.json')
  const auditJsonPath = join(workDir, 'audit.json')
  const supplementsFile = resolve(values['license-supplements'] ??
    join(import.meta.dirname, 'github-bundle-license-supplements.json'))
  const supplementsSha = sha256(readFileSync(supplementsFile))
  if (values['license-supplements-sha256'] && supplementsSha !== values['license-supplements-sha256']) {
    throw new Error('license supplements hash differs from --license-supplements-sha256')
  }
  const receipt = buildGitBundle({
    releaseDir,
    sourceCommit: values['source-commit'],
    manifestSha256: values['manifest-sha256'],
    lockFile,
    lockSha256: values['lock-sha256'],
    dshRange: values['dsh-range'],
    compileBaseline: values['compile-baseline'],
    sourceGitDir: resolve(values['source-git-dir']),
    vendorDir: resolve(values['vendor-dir']),
    outDir: treeDir,
    python: values.python ?? 'python',
    licenseSupplementsFile: supplementsFile,
    licenseSupplementsSha256: values['license-supplements-sha256'] ?? supplementsSha,
  })
  writeFileSync(buildJsonPath, JSON.stringify({
    tool: receipt.tool,
    compat: receipt.compat,
    source: receipt.source,
    version: receipt.version,
    target: receipt.target,
    dsh: receipt.dsh,
    entry: receipt.entry,
    internalPackages: receipt.internalPackages,
    thirdParty: receipt.thirdParty,
    licenseSupplements: receipt.licenseSupplements,
  }, null, 2) + '\n', 'utf8')

  const auditScript = join(import.meta.dirname, 'audit-prebuilt.mjs')
  const auditStdout = run(process.execPath, [auditScript, treeDir, auditFile, values['dsh-range'],
    values['compile-baseline'], values['source-commit'], values['manifest-sha256'], values['lock-sha256']])
  writeFileSync(auditJsonPath, auditStdout, 'utf8')
  const audit = JSON.parse(auditStdout)
  if (!Array.isArray(audit.failures) || audit.failures.length > 0) {
    throw new Error(`audit failed: ${JSON.stringify(audit.failures ?? ['unknown audit failure'])}`)
  }
  const repoDir = resolve(values['repo-dir'] ?? process.cwd())
  const gitDir = run('git', ['-C', repoDir, 'rev-parse', '--absolute-git-dir']).trim()
  const indexFile = join(workDir, 'git.index')
  if (existsSync(indexFile)) throw new Error('unexpected pre-existing git index in work dir')
  const env = { ...process.env, GIT_INDEX_FILE: indexFile }
  run('git', ['--git-dir', gitDir, '--work-tree', treeDir, 'add', '-A', '-f', '--', '.'], { cwd: treeDir, env })
  const tree = run('git', ['--git-dir', gitDir, 'write-tree'], { env }).trim()
  if (!/^[0-9a-f]{40}$/.test(tree)) throw new Error(`invalid distribution tree ${tree}`)
  const names = run('git', ['--git-dir', gitDir, 'ls-tree', '-r', '-z', '--name-only', tree], { env }).split('\0').filter(Boolean)
  if (names.length !== audit.files) throw new Error(`distribution tree has ${names.length} files, audit found ${audit.files}`)
  if (names.some(name => name === '.git' || name.startsWith('.git/'))) throw new Error('distribution tree contains git metadata')
  const message = values.message ?? `release: prebuilt Werden Science distribution for ${values['source-commit']} (${receipt.version})`
  const now = new Date().toISOString()
  const commit = run('git', ['--git-dir', gitDir, 'commit-tree', tree, '-m', message], {
    env: {
      ...env,
      GIT_AUTHOR_NAME: 'YangAeronautics',
      GIT_AUTHOR_EMAIL: 'YangAeronautics@users.noreply.github.com',
      GIT_COMMITTER_NAME: 'YangAeronautics',
      GIT_COMMITTER_EMAIL: 'YangAeronautics@users.noreply.github.com',
      GIT_AUTHOR_DATE: now,
      GIT_COMMITTER_DATE: now,
    },
  }).trim()
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`invalid distribution commit ${commit}`)
  const commitText = run('git', ['--git-dir', gitDir, 'cat-file', '-p', commit])
  const commitLines = commitText.split('\n')
  if (commitLines[0] !== `tree ${tree}` || commitLines.some(line => line.startsWith('parent '))) {
    throw new Error('distribution commit is not the expected orphan commit')
  }
  rmSync(indexFile, { force: true })
  const summary = {
    schemaVersion: 1,
    kind: 'werden-science-prebuilt-distribution',
    generatedAt: now,
    sourceCommit: values['source-commit'],
    version: receipt.version,
    dsh: receipt.dsh,
    compat: receipt.compat,
    target: receipt.target,
    distributionCommit: commit,
    distributionTree: tree,
    files: audit.files,
    totalBytes: audit.totalBytes,
    auditFileSha256: audit.auditFileSha256,
    bundleSourceSha256: audit.bundleSourceSha256 ?? null,
    manifestSha256: values['manifest-sha256'],
    lockSha256: values['lock-sha256'],
    licenseSupplementsSha256: supplementsSha,
    tool: receipt.tool,
    workDir,
    buildJson: buildJsonPath,
    auditJson: auditJsonPath,
    auditFile,
  }
  if (values['out-json']) {
    const out = resolve(values['out-json'])
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, JSON.stringify(summary, null, 2) + '\n', 'utf8')
  }
  console.log(JSON.stringify(summary, null, 2))
}

try {
  main()
} catch (error) {
  console.error(`github-bundle-distribute: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
