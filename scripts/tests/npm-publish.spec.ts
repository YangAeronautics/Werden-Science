import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { load as loadYaml } from 'js-yaml'
import {
  ENTRY_PACKAGE,
  EXPECTED_PUBLIC_PACKAGES,
  buildPublishPlan,
  orderPackages,
  parseSha256Sums,
  verifyRegistry,
} from '../npm-publish-plan.mjs'

const root = join(import.meta.dirname, '..', '..')
const workflowPath = join(root, '.github', 'workflows', 'stable-release.yml')
const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

type Pkg = { name: string; version: string; tarball: string; sha256: string; size: number; dependencies: Record<string, string> }

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** 26 fake packages: a chain contracts <- workspace <- p01..p23 <- dsh-science (depends on all). */
function fixture(version = '0.2.1') {
  const names = ['dsh-contracts', 'dsh-workspace', ...Array.from({ length: EXPECTED_PUBLIC_PACKAGES - 3 }, (_, i) => `dsh-p${String(i + 1).padStart(2, '0')}`), 'dsh-science']
  const files = new Map<string, Buffer>()
  const packages: Pkg[] = names.map(short => {
    const name = `@werden-science/${short}`
    const tarball = `werden-science-${short}-${version}.tgz`
    const bytes = Buffer.from(`tarball:${name}@${version}`)
    files.set(tarball, bytes)
    const dependencies: Record<string, string> = { '@deepseek-ai/schemastery': '^3.20.1' }
    if (short === 'dsh-workspace') dependencies['@werden-science/dsh-contracts'] = version
    else if (short.startsWith('dsh-p')) dependencies['@werden-science/dsh-workspace'] = version
    else if (short === 'dsh-science') for (const other of names) if (other !== short) dependencies[`@werden-science/${other}`] = version
    return { name, version, tarball, sha256: sha256(bytes), size: bytes.length, dependencies }
  })
  // Put the entry first so ordering is actually exercised.
  packages.unshift(packages.pop() as Pkg)
  const manifest = { version, packages }
  const sums = new Map(packages.map(pkg => [pkg.tarball, pkg.sha256]))
  return { manifest, sums, files, readTarball: (file: string) => files.get(file) ?? null, version }
}

describe('npm publish plan', () => {
  it('orders every public package dependencies-first with the entry bundle last', () => {
    const fx = fixture()
    const plan = buildPublishPlan(fx)
    expect(plan.errors).toEqual([])
    const order = plan.packages.map(pkg => pkg.name)
    expect(order).toHaveLength(EXPECTED_PUBLIC_PACKAGES)
    expect(order[0]).toBe('@werden-science/dsh-contracts')
    expect(order[1]).toBe('@werden-science/dsh-workspace')
    expect(order.at(-1)).toBe(ENTRY_PACKAGE)
  })

  it('rejects a tarball whose bytes differ from the manifest and SHA256SUMS', () => {
    const fx = fixture()
    fx.files.set(fx.manifest.packages[3].tarball, Buffer.from('tampered'))
    const plan = buildPublishPlan(fx)
    expect(plan.packages).toEqual([])
    expect(plan.errors.join('\n')).toMatch(/tarball sha256 .* != manifest/)
  })

  it('rejects SHA256SUMS/manifest disagreement, wrong version, missing assets and wrong count', () => {
    const fx = fixture()
    fx.sums.set(fx.manifest.packages[0].tarball, '0'.repeat(64))
    fx.files.delete(fx.manifest.packages[1].tarball)
    const wrong = buildPublishPlan({ ...fx, version: '0.2.2' })
    const text = wrong.errors.join('\n')
    expect(text).toContain('manifest version 0.2.1 != requested 0.2.2')
    expect(text).toContain('SHA256SUMS and release-manifest.json disagree')
    expect(text).toContain('not found in release directory')

    const short = fixture()
    short.manifest.packages.pop()
    expect(buildPublishPlan(short).errors.join('\n')).toContain(`expected ${EXPECTED_PUBLIC_PACKAGES} public packages`)
  })

  it('detects dependency cycles', () => {
    const a = { name: '@werden-science/a', dependencies: { '@werden-science/b': '1' } }
    const b = { name: '@werden-science/b', dependencies: { '@werden-science/a': '1' } }
    expect(() => orderPackages([a, b])).toThrow(/dependency cycle/)
  })

  it('parses SHA256SUMS in text and binary modes and rejects malformed lines', () => {
    const hash = 'a'.repeat(64)
    expect(parseSha256Sums(`${hash}  x.tgz\n${hash} *y.tgz\n`)).toEqual(new Map([['x.tgz', hash], ['y.tgz', hash]]))
    expect(() => parseSha256Sums('nonsense')).toThrow(/malformed/)
  })

  it('CLI verifies a real directory and exits non-zero on mismatch', () => {
    const dir = mkdtempSync(join(tmpdir(), 'werden-npm-plan-'))
    tempDirs.push(dir)
    const fx = fixture()
    for (const [file, bytes] of fx.files) writeFileSync(join(dir, file), bytes)
    writeFileSync(join(dir, 'release-manifest.json'), JSON.stringify(fx.manifest))
    writeFileSync(join(dir, 'SHA256SUMS'), [...fx.sums].map(([file, hash]) => `${hash}  ${file}`).join('\n'))
    const ok = spawnSync(process.execPath, [join(root, 'scripts', 'npm-publish-plan.mjs'), '--dir', dir, '--version', '0.2.1'], { encoding: 'utf8' })
    expect(ok.status).toBe(0)
    const lines = ok.stdout.trim().split(/\r?\n/)
    expect(lines).toHaveLength(EXPECTED_PUBLIC_PACKAGES)
    expect(lines.at(-1)).toBe('werden-science-dsh-science-0.2.1.tgz')

    writeFileSync(join(dir, fx.manifest.packages[5].tarball), 'tampered')
    const bad = spawnSync(process.execPath, [join(root, 'scripts', 'npm-publish-plan.mjs'), '--dir', dir, '--version', '0.2.1'], { encoding: 'utf8' })
    expect(bad.status).toBe(1)
    expect(bad.stdout).toBe('')
    expect(bad.stderr).toContain('[FAIL]')
  }, 30_000)
})

describe('npm registry read-back', () => {
  function packument(fx: ReturnType<typeof fixture>, pkg: Pkg, overrides: Record<string, unknown> = {}) {
    const bytes = fx.files.get(pkg.tarball) as Buffer
    return {
      versions: {
        [fx.version]: {
          dist: {
            integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
            shasum: createHash('sha1').update(bytes).digest('hex'),
            attestations: { provenance: { predicateType: 'https://slsa.dev/provenance/v1' } },
            ...overrides,
          },
        },
      },
    }
  }

  it('passes when every package is on npm with matching integrity/shasum and provenance', async () => {
    const fx = fixture()
    const plan = buildPublishPlan(fx)
    const byName = new Map(fx.manifest.packages.map(pkg => [pkg.name, pkg]))
    const result = await verifyRegistry({
      packages: plan.packages, readTarball: fx.readTarball, version: fx.version,
      fetchMeta: async (name: string) => packument(fx, byName.get(name) as Pkg),
    })
    expect(result.errors).toEqual([])
    expect(result.packages).toHaveLength(EXPECTED_PUBLIC_PACKAGES)
    expect(result.packages.every(row => row.integrityMatch && row.shasumMatch && row.provenance)).toBe(true)
  })

  it('reports missing versions, integrity drift and missing provenance', async () => {
    const fx = fixture()
    const plan = buildPublishPlan(fx)
    const [missing, drifted, noProv] = fx.manifest.packages.map(pkg => pkg.name)
    const byName = new Map(fx.manifest.packages.map(pkg => [pkg.name, pkg]))
    const result = await verifyRegistry({
      packages: plan.packages, readTarball: fx.readTarball, version: fx.version,
      fetchMeta: async (name: string) => {
        if (name === missing) return null
        if (name === drifted) return packument(fx, byName.get(name) as Pkg, { integrity: 'sha512-other', shasum: 'other' })
        if (name === noProv) return packument(fx, byName.get(name) as Pkg, { attestations: undefined })
        return packument(fx, byName.get(name) as Pkg)
      },
    })
    const text = result.errors.join('\n')
    expect(text).toContain(`${missing}@0.2.1: not on npm`)
    expect(text).toContain(`${drifted}@0.2.1: npm integrity differs from Release asset`)
    expect(text).toContain(`${drifted}@0.2.1: npm shasum differs from Release asset`)
    expect(text).toContain(`${noProv}@0.2.1: no npm provenance attestation`)
  })
})

describe('stable-release.yml npm-publish job contract', () => {
  const source = readFileSync(workflowPath, 'utf8')
  const wf = loadYaml(source) as {
    permissions: Record<string, string>
    on: {
      workflow_dispatch?: {
        inputs?: Record<string, { type?: string; default?: unknown; required?: boolean }>
      }
    }
    jobs: Record<string, {
      needs?: string | string[]; if?: string; environment?: string; permissions: Record<string, string>
      steps: Array<{ name: string; if?: string; run?: string; uses?: string; with?: Record<string, unknown> }>
    }>
  }
  const job = wf.jobs['npm-publish']
  const runs = job.steps.map(step => step.run ?? '').join('\n')

  it('runs after the release job, in the npm-publish environment, with only id-token: write added', () => {
    expect(job.needs).toEqual(['stable-release', 'prebuilt-distribution', 'stable-publish'])
    // stable-publish is skipped in dry-run, so the job gates on each upstream result explicitly.
    expect(job.if).toContain('!cancelled()')
    expect(job.if).toContain("needs.stable-release.result == 'success'")
    expect(job.if).toContain("needs.prebuilt-distribution.result == 'success'")
    expect(job.if).toContain("inputs.dry_run == true || (inputs.auto_publish == true && needs.stable-publish.result == 'success')")
    expect(job.environment).toBe('npm-publish')
    expect(job.permissions).toEqual({ contents: 'read', 'id-token': 'write' })
    expect(wf.permissions).toEqual({ contents: 'read' })
    expect(wf.jobs['stable-release'].permissions['id-token']).toBeUndefined()
  })

  it('supports a guarded backfill of an already-published immutable Release without rerunning release jobs', () => {
    const inputs = wf.on.workflow_dispatch?.inputs ?? {}
    expect(inputs.backfill_release?.type).toBe('boolean')
    expect(inputs.backfill_release?.default).toBe(false)
    for (const name of ['stable-release', 'prebuilt-distribution', 'stable-publish']) {
      expect(wf.jobs[name]?.if).toContain('inputs.backfill_release != true')
    }
    expect(job.if).toContain('inputs.backfill_release == true')
    expect(job.if).toContain('!cancelled()')
    const guard = job.steps.find(step => step.name === 'Validate existing-Release backfill request')
    expect(guard?.if).toBe('inputs.backfill_release == true')
    expect(guard?.run).toContain('backfill_release=true requires dry_run=false')
    expect(guard?.run).toContain('isValidStableVersion')
  })

  it('uses OIDC only: no NPM_TOKEN secret, refuses one if present, requires npm >= 11.5.1', () => {
    expect(source).not.toMatch(/secrets\.NPM_TOKEN|secrets\.NODE_AUTH_TOKEN/)
    expect(runs).toContain('refusing to run with a long-lived npm token')
    expect(runs).toContain("'npm '+process.argv[1]+' < 11.5.1'")
  })

  // Run the guard itself (the shell before `npm --version`) with controlled env.
  // Spawning bash costs seconds on Windows runners/dev boxes, hence the explicit timeouts.
  const guardStep = job.steps.find(step => step.name === 'Refuse long-lived npm tokens; check npm CLI')
  const guard = (guardStep?.run ?? '').split('npm_version=')[0] + 'echo GUARD_PASS\n'
  // On Windows `bash` on PATH may be the WSL launcher (System32\\bash.exe), which fails without a distro;
  // the GitHub runner and dev boxes run the guard with Git Bash, so resolve that explicitly.
  const bash = process.platform === 'win32'
    ? [join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe')].find(existsSync) ?? 'bash'
    : 'bash'
  const runGuard = (env: Record<string, string>) => {
    const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NPM_TOKEN' && key !== 'NODE_AUTH_TOKEN'))
    return spawnSync(bash, ['-c', guard], { encoding: 'utf8', env: { ...clean, ...env } })
  }

  it('lets the setup-node NODE_AUTH_TOKEN placeholder (or no token) through the guard', () => {
    expect(guard).toContain('XXXXX-XXXXX-XXXXX-XXXXX')
    for (const env of [{}, { NODE_AUTH_TOKEN: '' }, { NODE_AUTH_TOKEN: 'XXXXX-XXXXX-XXXXX-XXXXX' }]) {
      const res = runGuard(env)
      expect(res.status, JSON.stringify(env)).toBe(0)
      expect(res.stdout).toContain('GUARD_PASS')
    }
   }, 60_000)

  it('refuses any other NODE_AUTH_TOKEN and any NPM_TOKEN', () => {
    for (const env of [
      { NODE_AUTH_TOKEN: 'npm_abcdefghijklmnopqrstuvwxyz0123456789' },
      { NODE_AUTH_TOKEN: 'XXXXX-XXXXX-XXXXX-XXXXX ' },
      { NPM_TOKEN: 'npm_abcdefghijklmnopqrstuvwxyz0123456789' },
      { NPM_TOKEN: 'XXXXX-XXXXX-XXXXX-XXXXX' },
      { NPM_TOKEN: 'npm_x', NODE_AUTH_TOKEN: 'XXXXX-XXXXX-XXXXX-XXXXX' },
    ]) {
      const res = runGuard(env)
      expect(res.status, JSON.stringify(Object.keys(env))).toBe(1)
      expect(res.stdout).toContain('refusing to run with a long-lived npm token')
      expect(res.stdout).not.toContain('GUARD_PASS')
    }
   }, 60_000)

  it('dry-run publishes nothing; real publish uses --provenance --access public on the Release tarballs', () => {
    expect(runs).toContain('npm publish "$dir/$tarball" --dry-run --provenance --access public --tag latest')
    expect(runs).toContain('npm publish "$dir/$tarball" --provenance --access public --tag latest')
    expect(runs).not.toMatch(/npm stage publish|pnpm (publish|pack|-r)|release:pack|npm pack/)
    const fetchPublished = job.steps.find(step => step.name === 'Fetch published Release assets (publish)')
    expect(fetchPublished?.if).toBe('inputs.dry_run != true')
    expect(fetchPublished?.run).toContain('gh release download "$tag"')
    expect(fetchPublished?.run).toContain('immutable!==true')
  })

  it('verifies SHA256SUMS and the manifest, includes the public forum package, and reads back the registry', () => {
    expect(runs).toContain('sha256sum --check --strict SHA256SUMS')
    expect(runs).toContain('node scripts/npm-publish-plan.mjs --dir "$dir" --version "$VERSION" > "$RUNNER_TEMP/publish-order.txt"')
    expect(runs).not.toContain('private dsh-forum must never be published')
    expect(runs).toContain(`test "$(wc -l < "$RUNNER_TEMP/publish-order.txt")" -eq ${EXPECTED_PUBLIC_PACKAGES}`)
    const readBack = job.steps.find(step => step.name === 'Read back npm version, integrity and provenance')
    expect(readBack?.if).toBe('inputs.dry_run != true')
    expect(readBack?.run).toContain('--verify-registry')
  })

  it('refuses a real OIDC publish when any package is missing from npm, and only warns on dry-run', () => {
    const check = job.steps.find(step => step.name === 'Check every package already exists on npm before OIDC publish')
    expect(check?.run).toContain('npm view "$name" version')
    expect(check?.run).toContain('trusted publishing cannot create a new package')
    expect(check?.run).toContain('if [ "$DRY_RUN" = "true" ]; then')
    expect(check?.run).toContain('dry_run=false will fail until each missing package is bootstrapped')
    expect(check?.run).toContain('exit 1')
  })

  it('never overwrites an existing npm version and marks npm out of sync on failure without touching the Release', () => {
    const publishStep = job.steps.find(step => step.name === 'npm publish (dry-run or OIDC with provenance) in dependency order')
    expect(publishStep?.run).toContain('npm view "$name@$VERSION" version')
    expect(publishStep?.run).toContain('already on npm (immutable)')
    expect(runs).not.toMatch(/npm (unpublish|deprecate)|--force/)
    const marker = job.steps.find(step => step.name === 'Mark npm NOT in sync with the GitHub Release (on failure)')
    expect(marker?.if).toBe('failure() && inputs.dry_run != true')
    expect(marker?.run).toContain('npm NOT in sync')
    expect(marker?.run).toContain('NOT rolled back or modified')
    expect(marker?.run).toContain('Re-run failed jobs')
    expect(marker?.run).not.toMatch(/gh (release|api)/)
  })

  it('dry-run never reaches a real publish or the registry read-back', () => {
    const publishStep = job.steps.find(step => step.name === 'npm publish (dry-run or OIDC with provenance) in dependency order')
    const run = publishStep?.run ?? ''
    const dryStart = run.indexOf('if [ "$DRY_RUN" = "true" ]')
    expect(dryStart).toBeGreaterThan(-1)
    const dryBranch = run.slice(dryStart, run.indexOf('continue', dryStart))
    expect(dryBranch).toContain('--dry-run')
    expect(dryBranch).not.toMatch(/npm publish "\$dir\/\$tarball" --provenance/)
    const fetchDry = job.steps.find(step => step.name === 'Fetch packed tarballs (dry-run)')
    expect(fetchDry?.if).toBe('inputs.dry_run == true')
  })

  it('hands the dry-run pack output to the npm job only in dry-run mode', () => {
    const upload = wf.jobs['stable-release'].steps.find(step => step.name === 'Hand packed tarballs to the npm dry-run job')
    expect(upload?.if).toBe('inputs.dry_run == true')
    expect(upload?.uses).toBe('actions/upload-artifact@v4')
  })
})
