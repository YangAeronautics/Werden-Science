import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  allocateWorkDir,
  classifyChangedFiles,
  isDocsOnlyPath,
  parsePackDArgs,
  sha256File,
  shouldSkipPackD,
  verifyPackArtifacts,
} from '../release-pack-d.mjs'

const tempDirs: string[] = []

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, 'utf8')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

const PASS_RECEIPT = {
  status: 'PASS',
  sourceCommit: 'aaa',
  manifestSha256: 'm',
  distributionCommit: 'd',
  dsh: '0.3.0-rc.5',
  compileBaseline: '0.3.0-rc.4',
  version: '0.3.0',
}

describe('release pack/D identity skip', () => {
  it('treats docs and living-log paths as docs-only', () => {
    expect(isDocsOnlyPath('docs/operations/release-runbook.md')).toBe(true)
    expect(isDocsOnlyPath('packages/core/bridge/src/updater.ts')).toBe(false)
  })

  it('rebuilds when pack inputs change and skips docs-only commits', () => {
    expect(classifyChangedFiles(['docs/operations/release-process-trial-20261227.md']).docsOnly).toBe(true)
    expect(classifyChangedFiles(['packages/core/contracts/src/dsh-compatibility.ts']).rebuild).toBe(true)
    expect(classifyChangedFiles(['tsdown.config.ts']).rebuild).toBe(true)
    expect(classifyChangedFiles(['tsconfig.base.json']).rebuild).toBe(true)
    const skip = shouldSkipPackD({
      receipt: PASS_RECEIPT,
      changedFiles: ['docs/agents/skills/werden-stable-release/SKILL.md'],
      currentHead: 'bbb',
      dsh: '0.3.0-rc.5',
      compileBaseline: '0.3.0-rc.4',
    })
    expect(skip.skip).toBe(true)
    const rebuild = shouldSkipPackD({
      receipt: PASS_RECEIPT,
      changedFiles: ['packages/client/ui-kit/THIRD-PARTY-NOTICES.txt'],
      currentHead: 'ccc',
      dsh: '0.3.0-rc.5',
      compileBaseline: '0.3.0-rc.4',
    })
    expect(rebuild.skip).toBe(false)
    const skipScripts = shouldSkipPackD({
      receipt: PASS_RECEIPT,
      changedFiles: ['scripts/web-acceptance.mjs', 'docs/operations/stable-release-process.md'],
      currentHead: 'ddd',
      dsh: '0.3.0-rc.5',
      compileBaseline: '0.3.0-rc.4',
    })
    expect(skipScripts.skip).toBe(true)
  })

  it('rebuilds when --dsh or --compile-baseline differs from the receipt', () => {
    expect(shouldSkipPackD({
      receipt: PASS_RECEIPT,
      changedFiles: ['docs/operations/stable-release-process.md'],
      currentHead: 'bbb',
      dsh: '0.4.0-rc.1',
      compileBaseline: '0.3.0-rc.4',
    }).skip).toBe(false)
    expect(shouldSkipPackD({
      receipt: PASS_RECEIPT,
      changedFiles: ['docs/operations/stable-release-process.md'],
      currentHead: 'bbb',
      dsh: '0.3.0-rc.5',
      compileBaseline: '0.3.0-rc.5',
    }).skip).toBe(false)
  })

  it('does not skip when recorded pack artifacts are missing or stale', () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-pack-d-'))
    tempDirs.push(root)
    expect(verifyPackArtifacts(root, PASS_RECEIPT).some(error => /missing/.test(error))).toBe(true)
    expect(shouldSkipPackD({
      receipt: PASS_RECEIPT,
      changedFiles: ['docs/operations/stable-release-process.md'],
      currentHead: 'bbb',
      dsh: '0.3.0-rc.5',
      compileBaseline: '0.3.0-rc.4',
      artifactErrors: verifyPackArtifacts(root, PASS_RECEIPT),
    }).skip).toBe(false)

    const tarball = 'werden-science-dsh-science-0.3.0.tgz'
    writeFile(join(root, 'dist/release/0.3.0', tarball), 'tgz')
    writeFile(join(root, 'pnpm-lock.yaml'), 'lock')
    const manifest = {
      version: '0.3.0',
      packages: [{ name: '@werden-science/dsh-science', tarball, sha256: sha256File(join(root, 'dist/release/0.3.0', tarball)) }],
    }
    writeFile(join(root, 'dist/release/0.3.0/release-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    const receipt = {
      ...PASS_RECEIPT,
      manifestSha256: sha256File(join(root, 'dist/release/0.3.0/release-manifest.json')),
      lockSha256: sha256File(join(root, 'pnpm-lock.yaml')),
    }
    expect(verifyPackArtifacts(root, receipt)).toEqual([])
    expect(shouldSkipPackD({
      receipt,
      changedFiles: ['docs/operations/stable-release-process.md'],
      currentHead: 'bbb',
      dsh: '0.3.0-rc.5',
      compileBaseline: '0.3.0-rc.4',
      artifactErrors: verifyPackArtifacts(root, receipt),
    }).skip).toBe(true)
  })

  it('allocates a fresh default work directory when a leftover directory exists', () => {
    expect(allocateWorkDir('C:/tmp/werden-bundle-work-abcd', {
      exists: () => false,
    })).toBe('C:/tmp/werden-bundle-work-abcd')
    expect(allocateWorkDir('C:/tmp/werden-bundle-work-abcd', {
      exists: () => true,
      now: () => 123,
    })).toBe('C:/tmp/werden-bundle-work-abcd-123')
    expect(() => allocateWorkDir('C:/tmp/custom-work', {
      userSpecified: true,
      exists: () => true,
    })).toThrow(/already exists/)
  })

  it('accepts the pnpm-forwarded -- separator', () => {
    expect(parsePackDArgs(['--', '--root', 'repo', '--receipt', 'pack-d.json', '--dsh', '0.3.0-rc.5'])).toMatchObject({
      root: 'repo',
      receipt: 'pack-d.json',
      dsh: '0.3.0-rc.5',
    })
  })
})
