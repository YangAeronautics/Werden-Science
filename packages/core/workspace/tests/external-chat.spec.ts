import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, expect, it } from 'vitest'
import * as workspace from '../src/index.ts'

let root: string
let ctx: Context
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'werden-external-chat-'))
  ctx = new Context()
})
afterEach(async () => {
  try { await ctx.fiber.dispose() } finally { rmSync(root, { recursive: true, force: true }) }
})
async function open() {
  await ctx.plugin(workspace, { dataRoot: root }).await()
  return ctx.werdenWorkspace
}
async function prepare() {
  const ws = await open()
  ws.upsertTopic({ id: 'study', slug: 'study', title: 'Study', phase: 'ideating', updatedAt: 0 })
  const base = ws.agents.get('werden-literature')!
  const spec = ws.agents.save({ ...base, id: 'codex-research', kind: 'custom', runtime: 'codex' }, 0)
  const bind = (sessionId: string, overrides?: Partial<workspace.SessionBinding>) => ws.bindSession({
    sessionId, topicId: 'study', title: sessionId, presetId: spec.id, state: 'active', ...overrides,
  })
  bind('direct')
  return { ws, chat: ws.externalChat, bind, spec }
}

it('persists bounded text and one immutable provider ID, fencing callbacks by session, generation and token', async () => {
  const { chat, bind } = await prepare()
  bind('other')
  expect(chat.get('direct')).toEqual({ sessionId: 'direct', turns: [] })
  const first = chat.begin('direct', 'question')
  const other = chat.begin('other', 'unrelated')
  expect(first).toEqual({ sessionId: 'direct', generation: 1, token: expect.any(String) })
  expect(() => chat.begin('direct', 'duplicate')).toThrow(expect.objectContaining({ code: 'EXTERNAL_CHAT_BUSY' }))
  expect(chat.appendAssistant({ ...first, token: other.token }, 'foreign')).toBe(false)
  expect(chat.appendAssistant({ ...first, sessionId: other.sessionId }, 'foreign')).toBe(false)
  expect(chat.assignProviderSession(first, 'thread_123')).toBe(true)
  expect(chat.assignProviderSession(first, 'thread_123')).toBe(true)
  expect(() => chat.assignProviderSession(first, 'thread_456')).toThrow(expect.objectContaining({ code: 'PROVIDER_SESSION_CONFLICT' }))
  expect(() => chat.assignProviderSession(other, 'https://service.invalid/id')).toThrow(expect.objectContaining({ code: 'INVALID_PROVIDER_SESSION_ID' }))
  expect(chat.appendAssistant(first, 'par')).toBe(true)
  expect(chat.appendAssistant(first, 'tial')).toBe(true)
  expect(chat.finish(first, { status: 'completed' })).toBe(true)
  const second = chat.begin('direct', 'follow up')
  expect(second.generation).toBe(2)
  expect(chat.assignProviderSession(first, 'stale')).toBe(false)
  expect(chat.appendAssistant(first, 'stale')).toBe(false)
  expect(chat.finish(first, { status: 'cancelled' })).toBe(false)
  expect(chat.finish({ ...second, generation: first.generation }, { status: 'completed' })).toBe(false)
  expect(chat.finish(second, { status: 'failed' })).toBe(true)
  expect(chat.finish(other, { status: 'cancelled' })).toBe(true)
  expect(chat.get('direct')).toEqual({
    sessionId: 'direct', providerSessionId: 'thread_123', turns: [
      { generation: 1, status: 'completed', userText: 'question', assistantText: 'partial', assistantTruncated: false, startedAt: expect.any(Number), endedAt: expect.any(Number) },
      { generation: 2, status: 'failed', userText: 'follow up', assistantText: '', assistantTruncated: false, startedAt: expect.any(Number), endedAt: expect.any(Number) },
    ],
  })
  expect(chat.get('other')?.turns[0]?.status).toBe('cancelled')
})

it('atomically commits transcript changes and ID-only events with the caller transaction', async () => {
  const { ws, chat } = await prepare()
  const seq = ws.latestEventSeq()
  let discarded: workspace.ExternalChatTurnFence | undefined
  expect(() => ws.transaction(() => {
    discarded = chat.begin('direct', 'rolled back')
    chat.assignProviderSession(discarded, 'discarded')
    chat.appendAssistant(discarded, 'also rolled back')
    throw new Error('abort')
  })).toThrow('abort')
  expect(chat.get('direct')?.turns).toEqual([])
  expect(ws.eventsSince(seq)).toEqual([])
  const fence = chat.begin('direct', 'kept')
  expect(fence.generation).toBe(discarded?.generation)
  expect(chat.appendAssistant(discarded!, 'stale despite same generation')).toBe(false)
  chat.assignProviderSession(fence, 'kept_id')
  chat.appendAssistant(fence, 'kept answer')
  chat.finish(fence, { status: 'completed' })
  expect(ws.eventsSince(seq)).toEqual([1, 2, 3, 4].map(offset => ({ seq: seq + offset, type: 'external-chat-updated', payload: { sessionId: 'direct' } })))
})

it('recovers unfinished turns once after disposal and preserves partial text and resume IDs', async () => {
  const { ws, chat } = await prepare()
  const first = chat.begin('direct', 'stopped abruptly')
  chat.assignProviderSession(first, 'resumable')
  chat.appendAssistant(first, 'partial')
  const seq = ws.latestEventSeq()
  const database = ws.pathFor('database')
  await ctx.fiber.dispose()
  expect(ctx.get('werdenWorkspace')).toBeUndefined()
  const db = new DatabaseSync(database)
  try {
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(workspace.WORKSPACE_SCHEMA_VERSION)
    expect(db.prepare('SELECT status FROM external_chat_turns').get()?.status).toBe('running')
  } finally { db.close() }
  ctx = new Context()
  const reopened = await open()
  const state = reopened.externalChat.get('direct')
  expect(state).toMatchObject({ providerSessionId: 'resumable', turns: [
    { generation: 1, status: 'interrupted', userText: 'stopped abruptly', assistantText: 'partial', endedAt: expect.any(Number) },
  ] })
  expect(reopened.eventsSince(seq)).toEqual([{ seq: seq + 1, type: 'external-chat-updated', payload: { sessionId: 'direct' } }])
  await ctx.fiber.dispose()
  ctx = new Context()
  const next = await open()
  expect(next.externalChat.get('direct')).toEqual(state)
  expect(next.latestEventSeq()).toBe(seq + 1)
  expect(next.externalChat.appendAssistant(first, 'stale')).toBe(false)
  expect(next.externalChat.begin('direct', 'new turn').generation).toBe(2)
})

it('adds transcript storage to an existing v6 database while preserving its bindings and event cursor', async () => {
  const { ws, bind } = await prepare()
  const native = bind('native', { presetId: 'werden-supervisor' })
  const external = ws.getBinding('direct')
  const seq = ws.latestEventSeq()
  const database = ws.pathFor('database')
  await ctx.fiber.dispose()
  const db = new DatabaseSync(database)
  try { db.exec('DROP TABLE external_chat_turns') } finally { db.close() }

  ctx = new Context()
  const upgraded = await open()
  expect(upgraded.getBinding('native')).toEqual(native)
  expect(upgraded.getBinding('direct')).toEqual(external)
  expect(upgraded.latestEventSeq()).toBe(seq)
  expect(upgraded.externalChat.get('native')).toBeUndefined()
  expect(upgraded.externalChat.begin('direct', 'first prompt').generation).toBe(1)
})

it('prunes old turns and bounds UTF-8 without splitting a multibyte character', async () => {
  const { chat } = await prepare()
  const { turns, userBytes, assistantBytes } = workspace.EXTERNAL_CHAT_LIMITS
  const invalid = expect.objectContaining({ code: 'INVALID_EXTERNAL_CHAT_TEXT' })
  expect(() => chat.begin('direct', ' ')).toThrow(invalid)
  expect(() => chat.begin('direct', '你'.repeat(userBytes))).toThrow(invalid)
  const first = chat.begin('direct', 'u'.repeat(userBytes))
  chat.assignProviderSession(first, 'keep_me')
  const prefix = 'x'.repeat(assistantBytes - 3)
  chat.appendAssistant(first, prefix)
  chat.appendAssistant(first, '😀discarded')
  chat.appendAssistant(first, 'cannot fill the gap')
  expect(chat.get('direct')?.turns[0]).toMatchObject({ assistantText: prefix, assistantTruncated: true })
  chat.finish(first, { status: 'completed' })
  for (let index = 0; index < turns; index++) {
    const fence = chat.begin('direct', `next ${index}`)
    chat.finish(fence, { status: 'completed' })
  }
  const state = chat.get('direct')!
  expect(state.providerSessionId).toBe('keep_me')
  expect(state.turns).toHaveLength(turns)
  expect(state.turns[0]?.generation).toBe(2)
  expect(state.turns.at(-1)?.generation).toBe(turns + 1)
})

it('allows only admitted direct external bindings and cancels their inflight turns on archive', async () => {
  const { ws, chat, bind, spec } = await prepare()
  bind('native', { presetId: 'werden-supervisor' })
  bind('child', { parentSessionId: 'native' })
  bind('pending', { state: 'pending' })
  const subagent = ws.agents.save({ ...spec, id: 'codex-subagent', mode: 'subagent' }, 0)
  bind('unparented-subagent', { presetId: subagent.id })
  for (const id of ['missing', 'native', 'pending', 'child', 'unparented-subagent']) {
    expect(chat.get(id, true)).toBeUndefined()
    expect(() => chat.begin(id, 'prompt')).toThrow(expect.objectContaining({ code: 'INVALID_EXTERNAL_CHAT_SESSION' }))
  }
  const first = chat.begin('direct', 'archive the binding')
  ws.archiveBinding('direct', ws.getBinding('direct')!.revision!)
  expect(chat.get('direct')).toBeUndefined()
  expect(chat.get('direct', true)?.turns[0]?.status).toBe('cancelled')
  expect(chat.appendAssistant(first, 'late')).toBe(false)
  bind('other')
  const other = chat.begin('other', 'archive the topic')
  ws.archiveGraph('topic', 'study', ws.snapshot().topics[0]!.revision!)
  expect(chat.get('other')).toBeUndefined()
  expect(chat.get('other', true)?.turns[0]?.status).toBe('cancelled')
  expect(chat.finish(other, { status: 'completed' })).toBe(false)
})
