import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { EXPECTED_PUBLIC_PACKAGES } from '../npm-publish-plan.mjs'
import { afterEach, describe, expect, it } from 'vitest'
import {
  applyVersionBump,
  compareVersions,
  isValidNextVersion,
  isValidStableVersion,
  nextBaseVersion,
  nextVersionForDate,
  planVersionBump,
  readWorkspaceVersions,
  assertReleaseVersion,
} from '../release-version.mjs'
import {
  collectGitCommits,
  groupCommits,
  parseCommitMessage,
  renderChangelogSection,
  updateChangelogText,
} from '../release-changelog.mjs'
import { findBlockingIssues } from '../release-blockers.mjs'
import { verifyReleaseDirectory, verifyReleaseJson } from '../release-artifacts.mjs'

const tempDirs: string[] = []

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function makeWorkspace(root: string, version = '0.1.0'): void {
  writeJson(join(root, 'package.json'), {
    name: 'fixture-workspace',
    version,
    private: true,
    engines: { dsh: '>=0.3.0-rc.1 <0.4.0-0' },
  })
  writeJson(join(root, 'packages/core/alpha/package.json'), {
    name: '@fixture/alpha',
    version,
    private: false,
  })
  writeJson(join(root, 'packages/bundle/beta/package.json'), {
    name: '@fixture/beta',
    version,
    private: false,
  })
  writeJson(join(root, 'packages/community/forum/package.json'), {
    name: '@werden-science/dsh-forum',
    version,
    private: true,
  })
}

function git(root: string, args: string[], input?: string): string {
  const result = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    input,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Release Test',
      GIT_AUTHOR_EMAIL: 'release-test@example.invalid',
      GIT_COMMITTER_NAME: 'Release Test',
      GIT_COMMITTER_EMAIL: 'release-test@example.invalid',
    },
  })
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`)
  return result.stdout.trim()
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('release version policy', () => {
  it('accepts strict stable and Next date versions and rejects legacy -rN tags', () => {
    expect(isValidStableVersion('0.2.0')).toBe(true)
    expect(isValidNextVersion('0.2.0-next.20261225')).toBe(true)
    expect(isValidNextVersion('0.2.0-next.20261225.1')).toBe(true)
    expect(isValidStableVersion('0.1.0-r5')).toBe(false)
    expect(isValidNextVersion('0.2.0-next.20261325')).toBe(false)
    expect(() => assertReleaseVersion('0.1.0-r6')).toThrow(/retired -rN/)
    expect(() => assertReleaseVersion('0.2.0-next.20261225')).not.toThrow()
    expect(compareVersions('0.2.0', '0.2.0-next.20261225.9')).toBe(1)
    expect(compareVersions('0.2.0-next.20261225.1', '0.2.0-next.20261225')).toBe(1)
    expect(compareVersions('0.2.0-next.20261226', '0.2.0-next.20261225.2')).toBe(1)
  })

  it('computes unique same-day Next versions and increments the .N suffix', () => {
    expect(nextVersionForDate('0.2.0', { date: '20261225', existingTags: [] })).toBe('0.2.0-next.20261225')
    expect(nextVersionForDate('0.2.0', { date: '20261225', existingTags: ['v0.2.0-next.20261225'] })).toBe('0.2.0-next.20261225.1')
    expect(nextVersionForDate('0.2.0', { date: '20261225', existingTags: ['v0.2.0-next.20261225', 'v0.2.0-next.20261225.1', 'v0.2.0-next.20261224'] })).toBe('0.2.0-next.20261225.2')
    expect(() => nextVersionForDate('0.2.0-next.20261225', { date: '20261225' })).toThrow(/stable/)
  })

  it('bumps root, public and private packages (including @werden-science/dsh-forum) in lockstep', () => {
    const root = makeDir('werden-release-version-')
    makeWorkspace(root)
    const workspace = readWorkspaceVersions(root)
    expect(workspace.consistent).toBe(true)
    expect(workspace.packages).toHaveLength(3)
    expect(workspace.publicPackages).toHaveLength(2)
    expect(workspace.privatePackages.map(pkg => pkg.name)).toEqual(['@werden-science/dsh-forum'])
    const plan = planVersionBump(root, '0.2.0')
    expect(plan.files).toHaveLength(4)
    expect(plan.packages.filter(pkg => pkg.private).map(pkg => pkg.name)).toEqual(['@werden-science/dsh-forum'])
    applyVersionBump(plan)
    expect(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version).toBe('0.2.0')
    expect(JSON.parse(readFileSync(join(root, 'packages/core/alpha/package.json'), 'utf8')).version).toBe('0.2.0')
    expect(JSON.parse(readFileSync(join(root, 'packages/bundle/beta/package.json'), 'utf8')).version).toBe('0.2.0')
    expect(JSON.parse(readFileSync(join(root, 'packages/community/forum/package.json'), 'utf8')).version).toBe('0.2.0')
    expect(readWorkspaceVersions(root).consistent).toBe(true)
  })

  it('rejects a private package that drifted from the root version instead of silently skipping it', () => {
    const root = makeDir('werden-release-version-private-drift-')
    makeWorkspace(root)
    const forumPath = join(root, 'packages/community/forum/package.json')
    writeJson(forumPath, { ...JSON.parse(readFileSync(forumPath, 'utf8')), version: '0.0.9' })
    const workspace = readWorkspaceVersions(root)
    expect(workspace.consistent).toBe(false)
    expect(workspace.privatePackages.map(pkg => `${pkg.name}@${pkg.version}`)).toEqual(['@werden-science/dsh-forum@0.0.9'])
    expect(() => planVersionBump(root, '0.2.0')).toThrow(/not lockstep.*@werden-science\/dsh-forum@0\.0\.9/)
  })

  it('includes the real repository public @werden-science/dsh-forum in lockstep version reads', () => {
    const workspace = readWorkspaceVersions(resolve(import.meta.dirname, '../..'))
    expect(workspace.consistent).toBe(true)
    const forum = workspace.packages.find(pkg => pkg.name === '@werden-science/dsh-forum')
    expect(forum).toMatchObject({ dir: 'packages/community/forum', private: false, version: workspace.rootVersion })
    expect(workspace.publicPackages.some(pkg => pkg.name === '@werden-science/dsh-forum')).toBe(true)
    expect(workspace.publicPackages).toHaveLength(EXPECTED_PUBLIC_PACKAGES)
    expect(workspace.publicPackages.some(pkg => pkg.name === '@werden-science/dsh-plugin-market')).toBe(true)
  })

  it('requires the real entry bundle to depend on every other public package, including forum and plugin-market', () => {
    const science = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../packages/bundle/science/package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
    }
    const internal = Object.keys(science.dependencies ?? {}).filter(name => name.startsWith('@werden-science/'))
    expect(internal).toHaveLength(EXPECTED_PUBLIC_PACKAGES - 1)
    expect(internal).toContain('@werden-science/dsh-forum')
    expect(internal).toContain('@werden-science/dsh-plugin-market')
  })

  it('rejects lower targets, legacy versions and inconsistent workspaces', () => {
    const root = makeDir('werden-release-version-bad-')
    makeWorkspace(root)
    expect(() => planVersionBump(root, '0.0.9')).toThrow(/strictly greater/)
    expect(() => planVersionBump(root, '0.1.0-r6')).toThrow(/retired -rN/)
    expect(() => planVersionBump(root, '0.2.0-next.20261325')).toThrow(/Invalid release version/)
    const alphaPath = join(root, 'packages/core/alpha/package.json')
    const manifest = JSON.parse(readFileSync(alphaPath, 'utf8'))
    writeJson(alphaPath, { ...manifest, version: '0.1.1' })
    expect(readWorkspaceVersions(root).consistent).toBe(false)
    expect(() => planVersionBump(root, '0.2.0')).toThrow(/not lockstep/)
  })

  it('derives the next base version from Conventional Commits', () => {
    expect(nextBaseVersion('0.1.0', ['fix(core): repair one bug']).version).toBe('0.1.1')
    expect(nextBaseVersion('0.1.0', ['feat(core): add a feature']).version).toBe('0.2.0')
    expect(nextBaseVersion('0.1.0', ['chore: tidy', 'docs: explain']).version).toBe('0.1.1')
    expect(nextBaseVersion('0.2.0', ['feat!: redesign API\n\nBREAKING CHANGE: details']).version).toBe('0.3.0')
  })
})

describe('release changelog generation', () => {
  it('groups Conventional Commits and skips release commits', () => {
    const commits = [
      parseCommitMessage('aaaaaaaa1111111111111111111111111111111111', 'feat(ui): add panel'),
      parseCommitMessage('bbbbbbbb2222222222222222222222222222222222', 'fix(core): repair bug'),
      parseCommitMessage('cccccccc3333333333333333333333333333333333', 'docs: explain install'),
      parseCommitMessage('dddddddd4444444444444444444444444444444444', 'feat!: change API'),
      parseCommitMessage('eeeeeeee5555555555555555555555555555555555', 'release: v0.2.0'),
    ].filter(commit => !/^release/.test(commit.subject))
    const grouped = groupCommits(commits)
    expect(grouped.features.map(commit => commit.summary)).toEqual(['add panel'])
    expect(grouped.fixes.map(commit => commit.summary)).toEqual(['repair bug'])
    expect(grouped.breaking.map(commit => commit.summary)).toEqual(['change API'])
    expect(grouped.other.map(commit => commit.summary)).toEqual(['explain install'])
    const section = renderChangelogSection({
      version: '0.2.0',
      date: '2026-12-25',
      channel: 'stable',
      dsh: '>=0.3.0-rc.1 <0.4.0-0',
      commits,
    })
    expect(section).toContain('## [0.2.0] - 2026-12-25')
    expect(section).toContain('### Features')
    expect(section).toContain('**ui:** add panel')
    expect(section).toContain('### Breaking Changes')
    expect(section).toContain('Supported DSH')
    expect(section).toContain('DSH prerequisite: DSH must satisfy the declared engines.dsh range above.')
    expect(section).toContain('host disables this plugin before its UI can show upgrade guidance')
  })

  it('collects commits from a real temporary git repository', () => {
    const root = makeDir('werden-release-changelog-')
    git(root, ['init', '-q'])
    writeFileSync(join(root, 'a.txt'), 'one\n', 'utf8')
    git(root, ['add', 'a.txt'])
    git(root, ['commit', '-q', '-m', 'feat(core): first feature'])
    git(root, ['tag', 'v0.1.0'])
    writeFileSync(join(root, 'a.txt'), 'two\n', 'utf8')
    git(root, ['add', 'a.txt'])
    git(root, ['commit', '-q', '-m', 'fix(core): second fix'])
    const commits = collectGitCommits(root, { from: 'v0.1.0', to: 'HEAD' })
    expect(commits).toHaveLength(1)
    expect(commits[0].type).toBe('fix')
    expect(commits[0].summary).toBe('second fix')
  }, 30000)

  it('inserts a new section at the top and replaces the same version idempotently', () => {
    const section = '## [0.2.0] - 2026-12-25\n\n### Features\n\n- add (`abc1234`)\n'
    const initial = updateChangelogText('# Changelog\n\n## [0.1.0] - 2026-12-01\n\n### Fixes\n\n- old\n', '0.2.0', section)
    expect(initial.indexOf('## [0.2.0]')).toBeLessThan(initial.indexOf('## [0.1.0]'))
    const updated = updateChangelogText(initial, '0.2.0', section.replace('add', 'updated'))
    expect(updated).toContain('updated')
    expect(updated).not.toContain('- add (`abc1234`)')
    expect(updated.match(/## \[0\.2\.0\]/g)).toHaveLength(1)
    expect(updateChangelogText('', '0.2.0', section).startsWith('# Changelog')).toBe(true)
  })
})

describe('release blocker gate', () => {
  it('matches P0 and release-blocker labels case-insensitively, excluding PRs and closed issues', () => {
    const issues = [
      { number: 1, title: 'P0 bug', state: 'open', labels: [{ name: 'P0' }], html_url: 'https://example.invalid/1' },
      { number: 2, title: 'blocked', state: 'open', labels: [{ name: 'Release-Blocker' }] },
      { number: 3, title: 'PR', state: 'open', labels: [{ name: 'p0' }], pull_request: {} },
      { number: 4, title: 'closed', state: 'closed', labels: [{ name: 'p0' }] },
      { number: 5, title: 'other label', state: 'open', labels: [{ name: 'bug' }] },
    ]
    const blockers = findBlockingIssues(issues)
    expect(blockers.map(issue => issue.number)).toEqual([1, 2])
  })

  it('runs offline against a fixture and exits 1 when a blocker is open', () => {
    const root = makeDir('werden-release-blockers-')
    const fixture = join(root, 'issues.json')
    writeFileSync(fixture, JSON.stringify({ issues: [{ number: 9, title: 'open P0', state: 'open', labels: [{ name: 'p0' }] }] }), 'utf8')
    const result = spawnSync(process.execPath, [join(import.meta.dirname, '../release-blockers.mjs'), '--fixture', fixture, '--json'], { encoding: 'utf8' })
    expect(result.status).toBe(1)
    expect(JSON.parse(result.stdout).ok).toBe(false)
    expect(JSON.parse(result.stdout).blockers).toHaveLength(1)
  })
})

describe('release artifact verification', () => {
  async function makeRelease(root: string, version = '0.2.0') {
    const dir = join(root, `dist/release/${version}`)
    mkdirSync(dir, { recursive: true })
    const tarballs = { 'fixture-a-0.2.0.tgz': 'a', 'fixture-b-0.2.0.tgz': 'bc' }
    const packages = []
    const sums: string[] = []
    for (const [name, content] of Object.entries(tarballs)) {
      writeFileSync(join(dir, name), content, 'utf8')
      const sha256 = createHash('sha256').update(content).digest('hex')
      packages.push({ name: `@fixture/${name}`, version, tarball: name, sha256, size: Buffer.byteLength(content) })
      sums.push(`${sha256}  ${name}`)
    }
    writeFileSync(join(dir, 'release-manifest.json'), `${JSON.stringify({ schemaVersion: 1, version, packages }, null, 2)}\n`, 'utf8')
    writeFileSync(join(dir, 'SHA256SUMS'), `${sums.join('\n')}\n`, 'utf8')
    return { dir, packages, tarballs }
  }

  it('verifies packed files, sizes and SHA-256, and detects tampering or extra files', async () => {
    const root = makeDir('werden-release-artifacts-')
    const { dir, packages } = await makeRelease(root)
    const ok = await verifyReleaseDirectory(dir, { version: '0.2.0' })
    expect(ok.ok).toBe(true)
    expect(ok.fileCount).toBe(4)
    writeFileSync(join(dir, packages[0].tarball), 'tampered', 'utf8')
    const bad = await verifyReleaseDirectory(dir, { version: '0.2.0' })
    expect(bad.ok).toBe(false)
    expect(bad.errors.some(error => /sha256 mismatch/.test(error))).toBe(true)
    writeFileSync(join(dir, 'extra.txt'), 'x', 'utf8')
    const extra = await verifyReleaseDirectory(dir, { version: '0.2.0' })
    expect(extra.errors.some(error => /unexpected file/.test(error))).toBe(true)
  })

  it('verifies GitHub release JSON flags and uploaded asset names/sizes', async () => {
    const root = makeDir('werden-release-json-')
    const { dir, packages } = await makeRelease(root)
    expect(existsSync(dir)).toBe(true)
    const release = {
      id: 123,
      tag_name: 'v0.2.0',
      draft: false,
      prerelease: false,
      immutable: true,
      assets: [
        ...packages.map(pkg => ({ name: pkg.tarball, size: pkg.size, state: 'uploaded' })),
        { name: 'release-manifest.json', size: readFileSync(join(dir, 'release-manifest.json')).length, state: 'uploaded' },
        { name: 'SHA256SUMS', size: readFileSync(join(dir, 'SHA256SUMS')).length, state: 'uploaded' },
      ],
    }
    const ok = verifyReleaseJson(release, {
      tag: 'v0.2.0',
      version: '0.2.0',
      releaseDir: dir,
      expectDraft: false,
      expectPrerelease: false,
      expectImmutable: true,
    })
    expect(ok.ok).toBe(true)
    expect(ok.assetCount).toBe(4)
    const bad = verifyReleaseJson({ ...release, prerelease: true, assets: release.assets.slice(1) }, {
      tag: 'v0.2.0',
      version: '0.2.0',
      releaseDir: dir,
      expectDraft: false,
      expectPrerelease: false,
      expectImmutable: true,
    })
    expect(bad.ok).toBe(false)
    expect(bad.errors.some(error => /prerelease/.test(error))).toBe(true)
    expect(bad.errors.some(error => /missing on GitHub/.test(error))).toBe(true)
  })
})
