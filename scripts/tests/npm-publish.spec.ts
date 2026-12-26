import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { load as loadYaml } from 'js-yaml'
import {
  ENTRY_PACKAGE,
  buildPublishPlan,
  orderPackages,
  parseSha256Sums,
} from '../npm-publish-plan.mjs'

const root = join(import.meta.dirname, '..', '..')
const workflowPath = join(root, '.github', 'workflows', 'npm-publish.yml')
const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

type Pkg = { name: string; version: string; tarball: string; sha256: string; size: number; dependencies: Record<string, string> }

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** 24 fake packages: a chain contracts <- workspace <- p01..p21 <- dsh-science (depends on all). */
function fixture(version = '0.2.1') {
  const names = ['dsh-contracts', 'dsh-workspace', ...Array.from({ length: 21 }, (_, i) => `dsh-p${String(i + 1).padStart(2, '0')}`), 'dsh-science']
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
  it('orders the 24 packages dependencies-first with the entry bundle last', () => {
    const fx = fixture()
    const plan = buildPublishPlan(fx)
    expect(plan.errors).toEqual([])
    const order = plan.packages.map(pkg => pkg.name)
    expect(order).toHaveLength(24)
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
    expect(buildPublishPlan(short).errors.join('\n')).toContain('expected 24 public packages')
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
    expect(lines).toHaveLength(24)
    expect(lines.at(-1)).toBe('werden-science-dsh-science-0.2.1.tgz')

    writeFileSync(join(dir, fx.manifest.packages[5].tarball), 'tampered')
    const bad = spawnSync(process.execPath, [join(root, 'scripts', 'npm-publish-plan.mjs'), '--dir', dir, '--version', '0.2.1'], { encoding: 'utf8' })
    expect(bad.status).toBe(1)
    expect(bad.stdout).toBe('')
    expect(bad.stderr).toContain('[FAIL]')
  })
})

describe('npm-publish.yml workflow contract', () => {
  const source = readFileSync(workflowPath, 'utf8')
  const wf = loadYaml(source) as {
    on: { workflow_dispatch: { inputs: Record<string, { default?: unknown; options?: string[] }> }; [k: string]: unknown }
    permissions: Record<string, string>
    jobs: Record<string, { if: string; environment: string; permissions: Record<string, string>; steps: Array<{ name: string; run?: string; uses?: string; with?: Record<string, unknown> }> }>
  }
  const job = wf.jobs['npm-publish']

  it('is manual-only, dry-run by default, stage by default, main/tag only, in the npm-publish environment', () => {
    expect(Object.keys(wf.on)).toEqual(['workflow_dispatch'])
    expect(wf.on.workflow_dispatch.inputs.dry_run.default).toBe(true)
    expect(wf.on.workflow_dispatch.inputs.mode.default).toBe('stage')
    expect(wf.on.workflow_dispatch.inputs.mode.options).toEqual(['stage', 'publish'])
    expect(job.if).toBe("github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/tags/v')")
    expect(job.environment).toBe('npm-publish')
  })

  it('grants only contents: read at the top and id-token: write on the job', () => {
    expect(wf.permissions).toEqual({ contents: 'read' })
    expect(job.permissions).toEqual({ contents: 'read', 'id-token': 'write' })
  })

  it('uses no long-lived npm token and refuses one if present', () => {
    expect(source).not.toMatch(/secrets\.NPM_TOKEN|secrets\.NODE_AUTH_TOKEN/)
    expect(source).toContain('refusing to run with a long-lived npm token')
  })

  it('publishes the verified Release tarballs and never rebuilds or re-packs', () => {
    const runs = job.steps.map(step => step.run ?? '').join('\n')
    expect(runs).toContain('gh release download "$INPUT_TAG"')
    expect(runs).toContain('sha256sum --check --strict SHA256SUMS')
    expect(runs).toContain('node scripts/npm-publish-plan.mjs')
    expect(runs).not.toMatch(/pnpm (install|run|pack|-r)|release:pack|npm pack|npm ci|release-version\.mjs bump/)
    expect(runs).toContain('npm stage publish "$DIR/$tarball"')
    expect(runs).toContain('npm publish "$DIR/$tarball" --dry-run')
  })

  it('requires an immutable, non-draft Release and an npm CLI new enough for stage/OIDC', () => {
    const runs = job.steps.map(step => step.run ?? '').join('\n')
    expect(runs).toContain('Release is not immutable')
    expect(runs).toContain('Release is still a draft')
    expect(runs).toContain('11.15.0')
    const node = job.steps.find(step => step.uses?.startsWith('actions/setup-node'))
    expect(node?.with?.['registry-url']).toBe('https://registry.npmjs.org')
    expect(node?.with?.cache).toBeUndefined()
  })

  it('maps stable tags to latest and next tags to next, and skips versions already on npm', () => {
    expect(source).toContain('dist_tag=latest')
    expect(source).toContain('dist_tag=next')
    expect(source).toContain('already on npm (immutable)')
  })
})
