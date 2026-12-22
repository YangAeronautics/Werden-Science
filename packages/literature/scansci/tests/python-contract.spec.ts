import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const exec = promisify(execFile)
const root = fileURLToPath(new URL('../python/', import.meta.url))
// Offline provider fixtures run inside the real Python environment even in the normal gate.
// Browser + remote account acceptance is a separate, explicitly opted-in exercise.
it.each(['tests', 'open_access', 'institutional'])('runs the Python %s contract suite', async dir => {
  const { stderr } = await exec(process.env.SCANSCI_PYTHON || 'python', ['-B', '-m', 'unittest', 'discover', '-s', dir, '-p', 'test_*.py'], { cwd: root, timeout: 90000 })
  expect(stderr).toMatch(/Ran [1-9]\d* tests?/)
  expect(stderr).toMatch(/^OK(?:\s|$)/m)
}, 100000)
