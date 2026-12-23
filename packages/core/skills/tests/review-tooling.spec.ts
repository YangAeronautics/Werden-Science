import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, openSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

function createReviewedRepo() {
  const root = mkdtempSync(join(tmpdir(), 'werden-review-'))
  tempDirs.push(root)
  mkdirSync(join(root, 'scripts'))
  mkdirSync(join(root, 'skills'))
  mkdirSync(join(root, 'backend/cli/skills/core/sample/assets'), { recursive: true })
  const update = join(root, 'scripts/update-reviewed.mjs')
  const rebuild = join(root, 'scripts/import-reviewed.mjs')
  for (const file of ['update-reviewed.mjs', 'import-reviewed.mjs']) copyFileSync(new URL(`../scripts/${file}`, import.meta.url), join(root, 'scripts', file))
  writeFileSync(join(root, 'backend/cli/skills/core/sample/assets/note.md'), 'prior\r\n')
  writeFileSync(join(root, 'backend/cli/skills/core/sample/assets/secondary.md'), 'second\n')
  const sha = (s: string) => createHash('sha256').update(s).digest('hex')
  const sourcePath = 'backend/cli/skills/core/sample/assets/note.md'
  const lock = join(root, 'scripts/reviewed-files.json')
  const manifest = { schema: 1, commit: 'a'.repeat(40), files: [{ path: 'skills/old.md', sha256: sha('prior\n'), sourcePath }] }
  manifest.files.push({ path: 'skills/bad.md', sha256: '0'.repeat(64), sourcePath: 'backend/cli/skills/core/sample/assets/secondary.md' })
  writeFileSync(lock, JSON.stringify(manifest))
  writeFileSync(join(root, 'skills/new.md'), 'prior\r\n')
  const run = (...args: string[]) => {
    if (process.platform !== 'win32') return execFileSync(process.execPath, args, { encoding: 'utf8' }).trim()
    // Windows managed workspaces can forbid pipe creation. Keep the real CLI,
    // exit status and both diagnostic streams using files in the test fixture.
    const stdout = join(root, 'stdout.log'), stderr = join(root, 'stderr.log')
    const out = openSync(stdout, 'w'), err = openSync(stderr, 'w')
    try {
      execFileSync(process.execPath, args, { stdio: ['ignore', out, err] })
    } catch (cause) {
      throw new Error(String(cause) + '\n' + readFileSync(stderr, 'utf8'), { cause })
    } finally {
      closeSync(out)
      closeSync(err)
    }
    return readFileSync(stdout, 'utf8').trim()
  }
  return { root, update, rebuild, lock, manifest, sha, sourcePath, run }
}

it('requires an exact reviewed fingerprint and approves reviewed assets', () => {
  const env = createReviewedRepo()
  expect(env.run(env.update).split(/\r?\n/)).toEqual(['skills/bad.md', 'skills/new.md', 'skills/old.md'])
  const fingerprint = env.run(env.update, '--fingerprint')
  writeFileSync(join(env.root, 'skills/added.md'), 'local\n')
  expect(() => env.run(env.update, '--approve', fingerprint)).toThrow(/Approval mismatch/)
  expect(JSON.parse(readFileSync(env.lock, 'utf8'))).toEqual(env.manifest)
  env.run(env.update, '--approve', env.run(env.update, '--fingerprint'))
  expect(JSON.parse(readFileSync(env.lock, 'utf8')).files).toEqual([
    { path: 'skills/added.md', sha256: env.sha('local\n') },
    { path: 'skills/new.md', sha256: env.sha('prior\n'), sourcePath: env.sourcePath },
  ])
  expect(() => env.run(env.rebuild, env.root, join(env.root, 'reject'))).toThrow(/Command failed/)
  expect(env.run(env.update)).toBe('')
}, 30_000)

it('drops Git provenance when a local adaptation no longer matches the original blob', () => {
  const env = createReviewedRepo()
  writeFileSync(join(env.root, 'skills/added.md'), 'local\n')
  env.run(env.update, '--approve', env.run(env.update, '--fingerprint'))
  writeFileSync(join(env.root, 'skills/new.md'), 'adapted\n')
  env.run(env.update, '--approve', env.run(env.update, '--fingerprint'))
  expect(JSON.parse(readFileSync(env.lock, 'utf8')).files[1]).not.toHaveProperty('sourcePath')
}, 30_000)

it('verifies every reviewed asset before rebuilding and never leaves stale output', () => {
  const env = createReviewedRepo()
  writeFileSync(join(env.root, 'skills/added.md'), 'local\n')
  writeFileSync(env.lock, JSON.stringify({
    schema: 1,
    commit: 'a'.repeat(40),
    files: [
      { path: 'skills/added.md', sha256: env.sha('local\n') },
      { path: 'skills/new.md', sha256: env.sha('adapted\n') },
    ],
  }))
  const out = join(env.root, 'rebuilt')
  writeFileSync(join(env.root, 'skills/new.md'), 'unreviewed\n')
  expect(() => env.run(env.rebuild, env.root, out)).toThrow(/Command failed/)
  expect(existsSync(out)).toBe(false)
  writeFileSync(join(env.root, 'skills/new.md'), 'adapted\r\n')
  env.run(env.rebuild, env.root, out)
  const stale = join(env.root, 'stale')
  mkdirSync(stale)
  writeFileSync(join(env.root, 'backend/cli/skills/core/sample/assets/note.md'), 'tampered\n')
  expect(() => env.run(env.rebuild, env.root, stale)).toThrow(/Command failed/)
  expect(readdirSync(stale)).toEqual([])
  expect(readFileSync(join(out, 'skills/new.md'), 'utf8')).toBe('adapted\n')
}, 30_000)
