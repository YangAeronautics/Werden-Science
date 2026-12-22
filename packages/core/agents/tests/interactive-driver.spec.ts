import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import type { RuntimeOptions } from '../src/runtime/adapters.ts'
import { InteractiveDriver } from '../src/runtime/interactive-driver.ts'

function fixture(enforcement: 'full' | 'partial' = 'full', runtime: 'claude-code' | 'codex' = 'claude-code') {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const done = Promise.withResolvers<{ exitCode: number; signal: null }>()
  const terminate = vi.fn(() => {
    stdin.end()
    stdout.end()
    stderr.end()
    done.resolve({ exitCode: 0, signal: null })
  })
  const spawn = vi.fn<NonNullable<RuntimeOptions['subprocess']>['spawn']>(() => ({
    stdin, stdout, stderr, terminate, done: done.promise, waitForExit: async () => true,
  }))
  const driver = new InteractiveDriver(runtime, {
    probeCwd: '/test', resolveObjectDir: () => '/unused',
    sandbox: { confine: async argv => ({ argv, enforcement }) },
    subprocess: { resolveExecutable: async () => runtime === 'codex' ? 'C:\\test\\codex.exe' : 'C:\\test\\claude.exe', spawn },
  })
  return { driver, stdin, stdout, stderr, spawn, terminate, done }
}

const output = () => ({ bind: vi.fn(), text: vi.fn() })
const line = (value: object) => `${JSON.stringify(value)}\n`

it('starts a managed duplex process with no tools, hands it a JSON user frame and ends the process on completion', async () => {
  const { driver, stdin, stdout, spawn, terminate } = fixture()
  const answer = output()
  stdin.on('data', chunk => {
    expect(JSON.parse(String(chunk))).toMatchObject({ type: 'user', message: { content: 'A benign research question.' } })
    stdout.write(line({ type: 'system', subtype: 'init', session_id: 'thread-a', tools: [] }))
    stdout.write(line({ type: 'result', subtype: 'success', is_error: false, session_id: 'thread-a', result: 'A reply.' }))
  })
  await driver.turn({ text: 'A benign research question.', signal: new AbortController().signal }, answer)
  expect(spawn.mock.calls[0]?.[0].stdio.stdin).toBe('pipe')
  const argv = spawn.mock.calls[0]?.[0].argv ?? []
  expect(argv).toEqual(expect.arrayContaining([
    '-p', '--strict-mcp-config', '--disable-slash-commands', '--permission-mode', 'dontAsk',
    '--tools', '', '--input-format', 'stream-json', '--output-format', 'stream-json',
    '--include-partial-messages', '--verbose',
  ]))
  for (const deprecated of ['--restricted', '--safe-mode', '--permission-prompts']) {
    expect(argv).not.toContain(deprecated)
  }
  expect(answer.text).toHaveBeenCalledOnce()
  expect(answer.text).toHaveBeenCalledWith('A reply.')
  expect(terminate).toHaveBeenCalledOnce()
})

it('probes claude-code auth status without unsupported restricted flags', async () => {
  const { driver, stdout, stderr, spawn, done } = fixture('full', 'claude-code')
  const pending = driver.probe()
  await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce())
  stdout.end(`${JSON.stringify({ loggedIn: true })}\n`)
  stderr.end()
  done.resolve({ exitCode: 0, signal: null })
  await expect(pending).resolves.toEqual({ available: true, degraded: false })
  expect(spawn.mock.calls[0]?.[0].argv).toEqual(['C:\\test\\claude.exe', 'auth', 'status', '--json'])
})

it('starts codex app-server over stdio without --strict-config while keeping tool/network restrictions', async () => {
  const { driver, stdin, stdout, spawn } = fixture('full', 'codex')
  const answer = output()
  stdin.on('data', chunk => {
    for (const raw of String(chunk).split('\n').filter(Boolean)) {
      const msg = JSON.parse(raw) as { id?: number; method?: string }
      if (msg.method === 'initialize') stdout.write(line({ id: msg.id, result: {} }))
      else if (msg.method === 'thread/start') {
        stdout.write(line({ id: msg.id, result: { thread: { id: 'codex-thread-1' }, approvalPolicy: 'never', sandbox: { type: 'readOnly', networkAccess: false } } }))
      } else if (msg.method === 'turn/start') {
        stdout.write(line({ id: msg.id, result: { turn: { id: 'turn-1', status: 'inProgress' } } }))
        stdout.write(line({ method: 'item/agentMessage/delta', params: { threadId: 'codex-thread-1', turnId: 'turn-1', itemId: 'item-1', delta: 'Codex reply.' } }))
        stdout.write(line({ method: 'turn/completed', params: { threadId: 'codex-thread-1', turn: { id: 'turn-1', status: 'completed' } } }))
      }
    }
  })
  await driver.turn({ text: 'A benign research question.', signal: new AbortController().signal }, answer)
  const argv = spawn.mock.calls[0]?.[0].argv ?? []
  expect(argv).toEqual([
    'C:\\test\\codex.exe', 'app-server', '--listen', 'stdio://',
    '--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'multi_agent',
    '--disable', 'plugins', '--disable', 'hooks',
    '-c', 'web_search="disabled"', '-c', 'mcp_servers={}',
  ])
  expect(argv).not.toContain('--strict-config')
  expect(answer.text).toHaveBeenCalledWith('Codex reply.')
})

it('fails closed before spawning under partial confinement', async () => {
  const { driver, spawn } = fixture('partial')
  await expect(driver.turn({ text: 'question', signal: new AbortController().signal }, output())).rejects.toMatchObject({ code: 'RUNTIME_SANDBOX' })
  expect(spawn).not.toHaveBeenCalled()
})

it('propagates abort and terminates the managed process while waiting for a reply', async () => {
  const { driver, stdin, terminate } = fixture()
  const controller = new AbortController()
  stdin.once('data', () => controller.abort())
  await expect(driver.turn({ text: 'question', signal: controller.signal }, output())).rejects.toMatchObject({ name: 'AbortError' })
  expect(terminate).toHaveBeenCalledOnce()
})
