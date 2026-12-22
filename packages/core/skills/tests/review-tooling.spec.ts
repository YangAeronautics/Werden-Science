import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, openSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

// Budget note: this case spawns git and node repeatedly through execFileSync; measured 2.6-3.3 s
// standalone in acceptance runs against vitest's 5 s default, so a loaded full-suite run can exceed it.
// Only the budget moves; every assertion below is unchanged.
it('requires an exact reviewed fingerprint and verifies every asset before rebuilding', () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-review-'))
  mkdirSync(join(root,'scripts')); mkdirSync(join(root,'skills')); mkdirSync(join(root,'backend/cli/skills/core/sample/assets'),{recursive:true})
  const update = join(root, 'scripts/update-reviewed.mjs'), rebuild = join(root, 'scripts/import-reviewed.mjs')
  for (const file of ['update-reviewed.mjs', 'import-reviewed.mjs']) copyFileSync(new URL(`../scripts/${file}`, import.meta.url), join(root, 'scripts', file))
  writeFileSync(join(root, 'backend/cli/skills/core/sample/assets/note.md'), 'prior\r\n')
  writeFileSync(join(root, 'backend/cli/skills/core/sample/assets/secondary.md'), 'second\n')
  const make = (directory: string) => mkdirSync(directory)
  const sha = (s: string) => createHash('sha256').update(s).digest('hex')
  const sourcePath = 'backend/cli/skills/core/sample/assets/note.md'
  const lock = join(root,'scripts/reviewed-files.json')
  const manifest = {schema:1,commit:'a'.repeat(40),files:[{path:'skills/old.md',sha256:sha('prior\n'),sourcePath}]}
  manifest.files.push({path:'skills/bad.md', sha256:'0'.repeat(64), sourcePath:'backend/cli/skills/core/sample/assets/secondary.md'})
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
  expect(run(update).split(/\r?\n/)).toEqual(['skills/bad.md', 'skills/new.md', 'skills/old.md'])
  const fingerprint = run(update, '--fingerprint')
  writeFileSync(join(root,'skills/added.md'),'local\n')
  expect(() => run(update, '--approve', fingerprint)).toThrow(/Approval mismatch/)
  expect(JSON.parse(readFileSync(lock,'utf8'))).toEqual(manifest)
  run(update, '--approve', run(update,'--fingerprint'))
  expect(JSON.parse(readFileSync(lock,'utf8')).files).toEqual([
    {path:'skills/added.md',sha256:sha('local\n')},{path:'skills/new.md',sha256:sha('prior\n'),sourcePath},
  ])
  expect(() => run(rebuild, root, join(root,'reject'))).toThrow(/Command failed/)
  expect(run(update)).toBe('')
  // A local adaptation no longer matches the original Git blob.
  writeFileSync(join(root,'skills/new.md'),'adapted\n')
  run(update, '--approve', run(update,'--fingerprint'))
  expect(JSON.parse(readFileSync(lock,'utf8')).files[1]).not.toHaveProperty('sourcePath')
  const out = join(root,'rebuilt')
  writeFileSync(join(root,'skills/new.md'),'unreviewed\n')
  expect(() => run(rebuild, root, out)).toThrow(/Command failed/)
  expect(existsSync(out)).toBe(false)
  writeFileSync(join(root,'skills/new.md'),'adapted\r\n')
  run(rebuild, root, out)
  const stale = join(root, 'stale')
  mkdirSync(stale)
  writeFileSync(join(root,'backend/cli/skills/core/sample/assets/note.md'),'tampered\n')
  expect(() => run(rebuild, root, stale)).toThrow(/Command failed/)
  expect(readdirSync(stale)).toEqual([])
  expect(readFileSync(join(out,'skills/new.md'),'utf8')).toBe('adapted\n')
}, 30_000)
