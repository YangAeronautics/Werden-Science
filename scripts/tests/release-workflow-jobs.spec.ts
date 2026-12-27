import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { load as loadYaml } from 'js-yaml'

// The audited prebuilt distribution tool plans for the platform it runs on
// (scripts/github-bundle-runtime.mjs `target`), and the only license supplement
// is the win32-x64 canvas binary. Building it on ubuntu fails with
// "license supplement target mismatch", so both release workflows must build
// the distribution commit on Windows and pass it on as an artifact.

type Step = { name: string; id?: string; if?: string; run?: string; uses?: string; with?: Record<string, unknown>; env?: Record<string, string> }
type Job = {
  name: string; 'runs-on': string; needs?: string | string[]; if?: string
  permissions?: Record<string, string>; outputs?: Record<string, string>; steps: Step[]
}
type Workflow = { permissions: Record<string, string>; jobs: Record<string, Job> }

const root = join(import.meta.dirname, '..', '..')
const load = (name: string) => loadYaml(readFileSync(join(root, '.github', 'workflows', name), 'utf8')) as Workflow
const needsOf = (job: Job) => (Array.isArray(job.needs) ? job.needs : job.needs ? [job.needs] : [])
const runs = (job: Job) => job.steps.map(step => step.run ?? '').join('\n')
const uploads = (job: Job) => job.steps.filter(step => (step.uses ?? '').startsWith('actions/upload-artifact@'))

const cases = [
  { file: 'stable-release.yml', build: 'stable-release', prebuilt: 'prebuilt-distribution', publish: 'stable-publish', artifact: 'prebuilt-distribution-' },
  { file: 'next-release.yml', build: 'next-release', prebuilt: 'next-prebuilt', publish: 'next-publish', artifact: 'next-prebuilt-distribution-' },
] as const

describe.each(cases)('$file prebuilt distribution runs on Windows', ({ file, build, prebuilt, publish, artifact }) => {
  const wf = load(file)

  it('keeps the workflow default read-only and grants id-token only to npm-publish', () => {
    expect(wf.permissions).toEqual({ contents: 'read' })
    for (const [name, job] of Object.entries(wf.jobs)) {
      if (name === 'npm-publish') continue
      expect(job.permissions?.['id-token'], `${file}#${name}`).toBeUndefined()
    }
  })

  it('builds, packs and gates in a read-only job that pushes nothing', () => {
    const job = wf.jobs[build]!
    expect(job['runs-on']).toBe('ubuntu-latest')
    expect(job.permissions).toEqual({ contents: 'read', issues: 'read' })
    expect(runs(job)).toContain('pnpm run gate')
    expect(runs(job)).not.toMatch(/git push|gh release (create|upload)|gh pr (create|merge)|github-bundle-distribute/)
    expect(job.steps.find(step => step.uses?.startsWith('actions/checkout@'))?.with).toMatchObject({ 'persist-credentials': false })
  })

  it('builds the distribution commit on windows-latest for win32/x64 only', () => {
    const job = wf.jobs[prebuilt]!
    expect(job['runs-on']).toBe('windows-latest')
    expect(needsOf(job)).toEqual([build])
    expect(job.permissions).toEqual({ contents: 'read' })
    const text = runs(job)
    expect(text).toContain('git config --global core.autocrlf false')
    expect(text).toContain("process.platform !== 'win32' || process.arch !== 'x64'")
    expect(text).toContain('node scripts/github-bundle-vendor.mjs')
    expect(text).toContain('node scripts/github-bundle-distribute.mjs')
    expect(text).toContain('git bundle create "$out/prebuilt-distribution.bundle" refs/werden/distribution')
    expect(job.outputs).toMatchObject({
      distribution_commit: '${{ steps.distribution.outputs.distribution_commit }}',
      distribution_tree: '${{ steps.distribution.outputs.distribution_tree }}',
    })
  })

  it('uploads the distribution commit as an artifact kept at least 7 days', () => {
    const upload = uploads(wf.jobs[prebuilt]!).find(step => String(step.with?.name ?? '').startsWith(artifact))
    expect(upload).toBeDefined()
    expect(Number(upload!.with!['retention-days'])).toBeGreaterThanOrEqual(7)
    expect(upload!.with!['if-no-files-found']).toBe('error')
  })

  it('tags and publishes only from the publish job, using the Windows-built distribution commit', () => {
    const job = wf.jobs[publish]!
    expect(job['runs-on']).toBe('ubuntu-latest')
    expect(needsOf(job)).toEqual([build, prebuilt])
    expect(job.if).toContain('inputs.dry_run != true')
    expect(job.permissions?.contents).toBe('write')
    const tagStep = job.steps.find(step => /^Push (stable release|Next) tag$/.test(step.name))
    expect(tagStep?.env?.DIST_COMMIT).toBe(`\${{ needs.${prebuilt}.outputs.distribution_commit }}`)
    expect(tagStep?.env?.DIST_TREE).toBe(`\${{ needs.${prebuilt}.outputs.distribution_tree }}`)
    const text = runs(job)
    expect(text).toContain('sha256sum --check --strict prebuilt-distribution.bundle.sha256')
    expect(text).toContain('test "$(git rev-parse refs/werden/distribution)" = "$DIST_COMMIT"')
    for (const step of job.steps) expect(JSON.stringify(step)).not.toMatch(/steps\.(plan|stamp|meta|distribution)\.outputs/)
  })

  it('no job reads step outputs of another job directly', () => {
    for (const [name, job] of Object.entries(wf.jobs)) {
      const own = new Set(job.steps.map(step => step.id).filter(Boolean))
      for (const match of JSON.stringify(job.steps).matchAll(/steps\.([a-z_-]+)\.outputs/g)) {
        expect(own.has(match[1]!), `${file}#${name} reads steps.${match[1]}`).toBe(true)
      }
    }
  })
})
