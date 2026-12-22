import { expect, it } from 'vitest'
import { ClaudeCodeAdapter, CodexCliAdapter } from '../src/runtime/adapters.ts'

it('resolves external CLI executable paths dynamically via resolveExecutable on each probe', async () => {
  let claudePath = '/initial/claude'
  let codexPath = '/initial/codex'
  const seen: string[] = []
  const subprocess = {
    resolveExecutable: async (command: string) => {
      seen.push(command)
      throw new Error(`stub:${command}`)
    },
    spawn: () => {
      throw new Error('should not spawn')
    },
  }

  const claude = new ClaudeCodeAdapter({
    subprocess,
    probeCwd: process.cwd(),
    resolveObjectDir: () => process.cwd(),
    resolveExecutable: () => claudePath,
  })
  const codex = new CodexCliAdapter({
    subprocess,
    probeCwd: process.cwd(),
    resolveObjectDir: () => process.cwd(),
    resolveExecutable: () => codexPath,
  })

  await claude.probe()
  await codex.probe()
  claudePath = '/updated/claude.exe'
  codexPath = '/updated/codex.exe'
  await claude.probe()
  await codex.probe()

  expect(seen).toEqual(['/initial/claude', '/initial/codex', '/updated/claude.exe', '/updated/codex.exe'])
})
