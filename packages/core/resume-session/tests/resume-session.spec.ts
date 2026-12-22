import { symlinkSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { Context, FiberState } from '@deepseek-ai/cordis'
import { checkSessionLog, SessionId, type SessionHeader } from '@deepseek-ai/dsh-session'
import { ArraySessionData, SessionDataService, type SessionDataCreateOptions } from '@deepseek-ai/dsh-session-data'
import { SessionStore } from '@deepseek-ai/dsh-session-store'
import { expect, it } from 'vitest'
import { contained } from '../src/boundary.ts'
import * as plugin from '../src/index.ts'

const claudeId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const codexId = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff'

// DSH 0.3 separates the Session interface from its store and data provider.
// Only storage is in-memory here; messages are folded by the published SessionStore.
class ImportSessionData extends SessionDataService {
  protected async createData(header: SessionHeader, options: SessionDataCreateOptions) {
    const log = checkSessionLog(header.id, header, options.seed, options.inheritedEventCount, 'snapshot')
    return new ArraySessionData(log, this)
  }
  async open(): Promise<never> { throw new Error('Import fixtures only create new sessions') }
}

async function createTarget(ctx: Context, id: string) {
  await ctx.plugin(ImportSessionData).await()
  await ctx.plugin(SessionStore).await()
  const data = await ctx.sessionData.create(SessionId(id))
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  ctx.effect(function* () {
    yield () => data.close()
    yield ctx.sessions.enter(session)
    ctx.sessions.announce(session)
  })
  expect(ctx.sessions.get(session.id)).toBe(session)
  return session
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'werden-import-'))
  const claudeRoot = join(root, 'claude')
  const project = join(claudeRoot, 'projects', '-lab')
  await mkdir(project, { recursive: true })
  const secret = `sk-${'a'.repeat(16)}`
  await writeFile(join(project, `${claudeId}.jsonl`), [
    JSON.stringify({ type: 'user', cwd: '/lab', message: { role: 'user', content: '滴定误差怎么算？' } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: `先看 ${secret}` }, { type: 'tool_use', name: 'Read', input: { token: secret } }] } }),
    JSON.stringify({ type: 'user', message: { role: 'user', content: '请给出公式并继续算。' } }),
  ].join('\n'))
  return { root, claudeRoot, secret }
}

it('refuses a symlink that resolves outside the configured root', async () => {
  const root = await mkdtemp(join(tmpdir(), 'werden-bound-'))
  const outside = await mkdtemp(join(tmpdir(), 'werden-out-'))
  try {
    await writeFile(join(outside, 'secret.jsonl'), 'nope')
    const target = process.platform === 'win32'
      ? (symlinkSync(outside, join(root, 'linked-dir'), 'junction'), join(root, 'linked-dir', 'secret.jsonl'))
      : (symlinkSync(join(outside, 'secret.jsonl'), join(root, 'linked.jsonl')), join(root, 'linked.jsonl'))
    await expect(contained(root, target)).rejects.toMatchObject({ code: 'PATH_OUTSIDE_ROOT' })
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

it('writes the foreign transcript into a DSH session and queues the unanswered user turn', async () => {
  const files = await fixture()
  const prompts: string[] = []
  const ctx = new Context()
  const session = await createTarget(ctx, 'dsh-continue')
  ctx.provide('sessionController', { prompt: async (request: { content: { text: string }[] }) => { prompts.push(request.content[0]?.text ?? '') } })
  const fiber = ctx.plugin(plugin, { claudeRoot: files.claudeRoot, codexRoot: join(files.root, 'missing-codex') })
  await fiber.await()
  try {
    expect(ctx.get('tools')).toBeUndefined()
    const result = await ctx.foreignSessionImport.import({
      source: 'claude-code', foreignSessionId: claudeId, targetSessionId: 'dsh-continue',
    }, new AbortController().signal)
    expect(result).toMatchObject({ importedTurns: 2, running: true, prompt: '请给出公式并继续算。' })
    const messages = session.deriveMessages().map(message => ({
      role: message.role,
      text: message.content[0] && 'text' in message.content[0] ? message.content[0].text : '',
    }))
    expect(messages).toEqual([
      { role: 'user', text: '滴定误差怎么算？' },
      { role: 'assistant', text: '先看 [REDACTED]\n[tool Read]' },
    ])
    expect(JSON.stringify(messages)).not.toContain(files.secret)
    expect(prompts).toEqual(['请给出公式并继续算。'])
    await fiber.dispose()
    expect(fiber.state).toBe(FiberState.DISPOSED)
    expect(ctx.get('foreignSessionImport')).toBeUndefined()
  } finally {
    await ctx.fiber.dispose()
    await rm(files.root, { recursive: true, force: true })
  }
})

it('imports a compressed Codex rollout and waits when the transcript already has a reply', async () => {
  const root = await mkdtemp(join(tmpdir(), 'werden-codex-import-'))
  const day = join(root, 'sessions', '2026', '06', '01')
  await mkdir(day, { recursive: true })
  const body = [
    JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '把 1 GiB 换成 MB' }] } }),
    JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '需要精确换算，不能口头说 1024。' }] } }),
  ].join('\n')
  const name = `rollout-2026-06-01T09-15-00-${codexId}.jsonl.zst`
  await writeFile(join(day, name), zstdCompressSync(body))
  const db = new DatabaseSync(join(root, 'state_5.sqlite'))
  db.exec('CREATE TABLE threads (id TEXT, rollout_path TEXT, title TEXT, updated_at_ms INTEGER, archived INTEGER)')
  db.prepare('INSERT INTO threads (id, rollout_path, title, updated_at_ms, archived) VALUES (?, ?, ?, ?, ?)').run(codexId, join('sessions', '2026', '06', '01', name), '换算', 1, 0)
  db.close()
  const ctx = new Context()
  const session = await createTarget(ctx, 'dsh-codex')
  const prompts: string[] = []
  ctx.provide('sessionController', { prompt: async (request: { content: { text: string }[] }) => { prompts.push(request.content[0]?.text ?? '') } })
  const fiber = ctx.plugin(plugin, { claudeRoot: join(root, 'no-claude'), codexRoot: root })
  await fiber.await()
  try {
    const result = await ctx.foreignSessionImport.import({
      source: 'codex', foreignSessionId: codexId, targetSessionId: 'dsh-codex',
    }, new AbortController().signal)
    expect(result).toMatchObject({ importedTurns: 2, running: false, reason: 'AWAITING_NEXT_MESSAGE' })
    expect(session.deriveMessages().map(message => message.role)).toEqual(['user', 'assistant'])
    expect(prompts).toEqual([])
    const continued = await ctx.foreignSessionImport.import({
      source: 'codex', foreignSessionId: codexId, targetSessionId: 'dsh-codex', instruction: '请算出数值。',
    }, new AbortController().signal)
    expect(continued.running).toBe(true)
    expect(prompts).toEqual(['请算出数值。'])
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
