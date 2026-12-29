#!/usr/bin/env node
/**
 * One-command Windows installer build wrapper.
 * All paths are parameters. After makensis it runs payload preflight and prints exe SHA256.
 * Does not run the installer, upload OBS, or write secrets.
 *
 * Usage:
 *   node scripts/installer-build.mjs
 *     --installer-root DIR --repo-root DIR --release-dir DIR
 *     --pnpm-store DIR --pnpm-cache DIR --payload-dir DIR --out-dir DIR
 *     --dsh-installer FILE --dsh-license FILE --third-party-licenses FILE --nsis-license FILE
 *     --makensis FILE --version X.Y.Z [--dry-run]
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runInstallerPayloadPreflight } from './installer-payload-preflight.mjs'

const REQUIRED = [
  'installerRoot',
  'repoRoot',
  'releaseDir',
  'pnpmStore',
  'pnpmCache',
  'payloadDir',
  'outDir',
  'dshInstaller',
  'dshLicense',
  'thirdPartyLicenses',
  'nsisLicense',
  'makensis',
  'version',
]

export function parseInstallerBuildArgs(argv) {
  const options = { dryRun: false }
  const map = {
    '--installer-root': 'installerRoot',
    '--repo-root': 'repoRoot',
    '--release-dir': 'releaseDir',
    '--pnpm-store': 'pnpmStore',
    '--pnpm-cache': 'pnpmCache',
    '--payload-dir': 'payloadDir',
    '--out-dir': 'outDir',
    '--dsh-installer': 'dshInstaller',
    '--dsh-license': 'dshLicense',
    '--third-party-licenses': 'thirdPartyLicenses',
    '--nsis-license': 'nsisLicense',
    '--makensis': 'makensis',
    '--version': 'version',
  }
  let separatorSeen = false
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--' && !separatorSeen) {
      separatorSeen = true
      continue
    }
    if (arg === '--dry-run') {
      options.dryRun = true
      continue
    }
    const key = map[arg]
    if (!key) throw new Error(`Unknown argument "${arg}"`)
    const next = argv[index + 1]
    if (!next || next.startsWith('--')) throw new Error(`${arg} requires a value`)
    options[key] = next
    index += 1
  }
  const missing = REQUIRED.filter(key => !options[key])
  if (missing.length > 0) throw new Error(`missing required arguments: ${missing.join(', ')}`)
  return options
}

export function planInstallerBuild(options) {
  const installerRoot = resolve(options.installerRoot)
  return {
    seed: [
      'node',
      join(installerRoot, 'installer/windows/build/Seed-OfflinePnpmMetadata.mjs'),
      resolve(options.releaseDir),
      resolve(options.pnpmCache),
    ],
    payload: {
      script: join(installerRoot, 'installer/windows/build/New-InstallerPayload.ps1'),
      args: {
        DshInstaller: resolve(options.dshInstaller),
        ReleaseDir: resolve(options.releaseDir),
        PnpmStore: resolve(options.pnpmStore),
        PnpmCache: resolve(options.pnpmCache),
        DshLicense: resolve(options.dshLicense),
        ThirdPartyLicenses: resolve(options.thirdPartyLicenses),
        NsisLicense: resolve(options.nsisLicense),
        OutDir: resolve(options.payloadDir),
        RepoRoot: resolve(options.repoRoot),
      },
    },
    nsis: {
      cwd: join(installerRoot, 'installer/windows/nsis'),
      makensis: resolve(options.makensis),
      outfile: join(resolve(options.outDir), `WerdenScienceSetup-${options.version}.exe`),
    },
  }
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', stdio: 'inherit', windowsHide: true })
  if (result.status !== 0) throw new Error(`${command} failed with ${result.status}`)
}

function main() {
  const options = parseInstallerBuildArgs(process.argv.slice(2))
  const plan = planInstallerBuild(options)
  if (options.dryRun) {
    console.log(JSON.stringify({ ok: true, dryRun: true, plan }, null, 2))
    return
  }
  if (existsSync(options.payloadDir)) rmSync(options.payloadDir, { recursive: true, force: true })
  mkdirSync(options.outDir, { recursive: true })
  mkdirSync(options.pnpmCache, { recursive: true })
  run(plan.seed[0], plan.seed.slice(1))
  const payloadArgs = [
    '-NoProfile',
    '-File',
    plan.payload.script,
    ...Object.entries(plan.payload.args).flatMap(([key, value]) => [`-${key}`, value]),
  ]
  run('powershell.exe', payloadArgs)
  run(plan.nsis.makensis, [
    `/DPRODUCT_VERSION=${options.version}`,
    `/DPAYLOAD_DIR=${resolve(options.payloadDir)}`,
    `/DOUTFILE=${plan.nsis.outfile}`,
    'WerdenScienceSetup.nsi',
  ], plan.nsis.cwd)
  const defaultOut = join(plan.nsis.cwd, `WerdenScienceSetup-${options.version}.exe`)
  if (!existsSync(plan.nsis.outfile) && existsSync(defaultOut)) {
    copyFileSync(defaultOut, plan.nsis.outfile)
  }
  if (!existsSync(plan.nsis.outfile)) throw new Error(`installer exe missing: ${plan.nsis.outfile}`)
  const sha256 = createHash('sha256').update(readFileSync(plan.nsis.outfile)).digest('hex')
  const errors = runInstallerPayloadPreflight({
    payload: options.payloadDir,
    installerRoot: options.installerRoot,
    exe: plan.nsis.outfile,
    expectedSha256: sha256,
  })
  if (errors.length > 0) {
    throw new Error(`payload preflight failed:\n${errors.map(error => `  - ${error}`).join('\n')}`)
  }
  console.log(`[PASS] installer built bytes=${statSync(plan.nsis.outfile).size} sha256=${sha256}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main()
  } catch (error) {
    console.error(`[FAIL] installer-build: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
