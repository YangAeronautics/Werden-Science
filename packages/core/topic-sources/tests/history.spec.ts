import { link, mkdir, mkdtemp, readFile, readdir, rm, symlink, truncate, utimes, writeFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as files from '../src/history/files.ts'
import { historySources, listHistory, readHistory } from '../src/history.ts'

let home: string
const signal = new AbortController().signal
const uuid = '12345678-1234-1234-1234-123456789abc'
const codex = `.codex/sessions/2026/02/03/rollout-2026-02-03T12-00-00-${uuid}`
const claude = `.claude/projects/work/${uuid}.jsonl`
const pi = `.pi/agent/sessions/folder/2026-02-03_${uuid}.jsonl`
const jsonl = (...rows: unknown[]) => rows.map(item => JSON.stringify(item)).join('\n')
const response = (role: string, text: string) => ({
  type: 'response_item', payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] },
})
async function put(path: string, data: string | Buffer) {
  const file = join(home, path)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, data)
  return file
}
async function lookup(source: string) {
  const list = await listHistory(source, signal, home)
  expect(list.items).toHaveLength(1)
  return list.items[0]!
}

beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'werden-history-')) })
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

describe('local session history, synthetic homes only', { timeout: 20_000 }, () => {
  it('registers forty distinct non-DSH sources, never falls back to private or unverified logs', async () => {
    const ids = new Set(historySources.map(v => v.id))
    expect(ids.size).toBe(40)
    expect(ids.has('dsh')).toBe(false)
    for (const source of ['dsh', 'antigravity', 'agy', 'cursor', 'grok-bot', 'deepseek', 'kilo-code', 'trae', 'trae-cn', 'ark', 'devin', 'glm', 'minimax', 'minimax-code', '../codex']) {
      expect(await listHistory(source, signal, home)).toMatchObject({ items: [], state: 'unsupported', reason: expect.any(String) })
    }
    expect(await listHistory('codex', signal, home)).toMatchObject({ items: [], state: 'not-installed' })
    expect(await listHistory('codex', signal, '../escape')).toMatchObject({ items: [], state: 'degraded' })
    await mkdir(join(home, '.codex', 'sessions'), { recursive: true })
    expect(await listHistory('codex', signal, home)).toMatchObject({ items: [], state: 'configured-empty' })
  })

  it('merges Codex segments and archived duplicates without exposing system, tool, credentials or analysis', async () => {
    const first = jsonl(
      { type: 'session_meta', timestamp: '2026-02-03T12:00:00Z', payload: { id: uuid, cwd: 'C:\\demo\\lab' } },
      response('user', '研究问题'), response('user', '<environment_context>omit</environment_context>'),
      response('developer', 'omit'), { type: 'event_msg', payload: { type: 'user_message', message: 'omit' } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', channel: 'analysis', content: 'omit' } },
      { type: 'response_item', payload: { type: 'function_call_output', role: 'assistant', content: 'omit' } },
      response('assistant', '研究答复'),
    )
    await put(`${codex}.jsonl`, first)
    await put(`${codex}.jsonl.zst`, zstdCompressSync(jsonl(response('user', 'omit'))))
    await put(`${codex}_1.jsonl`, jsonl(response('assistant', '研究答复'), response('user', '继续\napi_key: omit')))
    await put(`.codex/archived_sessions/rollout-old-${uuid}.jsonl`, first)
    const item = await lookup('codex')
    expect(item.ref).toMatchObject({ title: '研究问题', directory: 'lab', readable: true })
    expect(JSON.stringify(item)).not.toMatch(/demo|omit|12345678|rollout/)
    for (const opaque of [item.ref.id, item.ref.revision, item.locator]) expect(opaque).toMatch(/^[A-Za-z0-9_-]{20,96}$/)
    expect(await lookup('codex')).toEqual(item)
    expect((await readHistory(item, signal, home)).messages).toEqual([
      { role: 'user', text: '研究问题' }, { role: 'assistant', text: '研究答复' }, { role: 'user', text: '继续\n[已隐去]' },
    ])
    await put(`${codex}_2.jsonl`, jsonl(response('assistant', '更新')))
    await expect(readHistory(item, signal, home)).rejects.toMatchObject({ code: 'SOURCE_CHANGED' })
    expect((await lookup('codex')).ref.id).toBe(item.ref.id)
  })

  it('reads standalone compressed archive, refuses rollouts marked private', async () => {
    const file = `.codex/archived_sessions/rollout-old-${uuid}.jsonl.zst`
    await put(file, zstdCompressSync(jsonl(response('user', '归档'))))
    const item = await lookup('codex')
    expect((await readHistory(item, signal, home)).messages[0]?.text).toBe('归档')
    await put(file, zstdCompressSync(jsonl(response('user', '归档'), { type: 'session_meta', payload: { private: true } })))
    expect((await listHistory('codex', signal, home)).items).toEqual([])
    await expect(readHistory(item, signal, home)).rejects.toMatchObject({ code: 'SOURCE_CHANGED' })
  })

  it('Claude only projects explicitly visible message text and reports torn records', async () => {
    await put(claude, jsonl(
      { type: 'custom-title', customTitle: '课题讨论' },
      { type: 'user', cwd: '/sample/lab', timestamp: '2026-02-03T12:00:00Z', message: { content: '问题' } },
      { type: 'user', isMeta: true, message: { content: 'omit' } },
      { type: 'assistant', isSidechain: true, message: { content: 'omit' } },
      { type: 'assistant', message: { metadata: { hidden: true }, content: 'omit' } },
      { type: 'assistant', message: { content: [{ type: 'text', providerData: { isMeta: true }, text: 'omit' }] } },
      { type: 'assistant', message: { role: 'system', content: 'omit' } },
      { type: 'assistant', message: { content: [{ type: 'thinking', text: 'omit' }, { type: 'text', hidden: true, text: 'omit' }, { type: 'text', text: '回答' }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', text: 'omit' }] } },
    ) + '\n{broken')
    const item = await lookup('claude')
    expect(item.ref).toMatchObject({ title: '课题讨论', reason: 'DAMAGED_RECORD', updatedAt: Date.parse('2026-02-03T12:00:00Z'), directory: 'lab' })
    expect((await readHistory(item, signal, home)).messages.map(m => m.text)).toEqual(['问题', '回答'])
    await put(claude, jsonl({ type: 'user', message: { content: '新问题' } }))
    await expect(readHistory(item, signal, home)).rejects.toMatchObject({ code: 'SOURCE_CHANGED' })
  })

  it('Pi restricts messages to the selected leaf and rejects cycles or missing ancestry', async () => {
    const header = { type: 'session', id: uuid, cwd: '/lab' }
    const event = (id: string, parentId: string | null, content: string) => ({ type: 'message', id, parentId, message: { role: parentId ? 'assistant' : 'user', content } })
    await put(pi, jsonl(header, event('a', null, '问题'), event('b', 'a', 'omit'), event('c', 'a', '选择的答复')))
    expect((await readHistory(await lookup('pi'), signal, home)).messages.map(m => m.text)).toEqual(['问题', '选择的答复'])
    for (const parent of ['a', 'missing']) {
      await put(pi, jsonl(header, event('a', parent, 'omit')))
      expect((await lookup('pi')).ref).toMatchObject({ readable: false, reason: 'BROKEN_BRANCH' })
    }
    await put(pi, jsonl(header))
    expect((await lookup('pi')).ref).toMatchObject({ readable: false, reason: 'NO_TEXT' })
  })

  it('rejects path substitution, hard links, junctions and unbounded files', async () => {
    const file = await put(claude, jsonl({ type: 'user', message: { content: '原文' } }))
    const item = await lookup('claude')
    await expect(readHistory({ ...item, locator: '../private.jsonl' }, signal, home)).rejects.toMatchObject({ code: 'SOURCE_CHANGED' })
    await link(file, join(home, 'other.jsonl'))
    expect((await listHistory('claude', signal, home)).items).toEqual([])
    await expect(readHistory(item, signal, home)).rejects.toMatchObject({ code: 'SOURCE_CHANGED' })
    await rm(join(home, 'other.jsonl'))
    await truncate(file, 25 * 1024 * 1024)
    expect((await lookup('claude')).ref).toMatchObject({ readable: false, reason: 'SOURCE_SIZE_LIMIT' })
    await put(`outside/${uuid}.jsonl`, jsonl({ type: 'user', message: { content: 'omit' } }))
    await rm(dirname(file), { recursive: true })
    await symlink(join(home, 'outside'), dirname(file), 'junction')
    expect((await listHistory('claude', signal, home)).items).toEqual([])
    await expect(readHistory(item, signal, home)).rejects.toMatchObject({ code: 'SOURCE_CHANGED' })
  })

  it('never exposes command payloads, reasoning, bearer values, URL secrets or changed session IDs', async () => {
    const mixed = jsonl(
      { type: 'session_meta', payload: { id: uuid, title: '标题 token=omit', cwd: '/root/lab' } },
      response('user', '问题\nOPENAI_API_KEY=omit\nhttps://user:omit@example.test/path\nAuthorization: Basic omit'),
      { type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'analysis', content: 'omit' } },
      { type: 'response_item', payload: { type: 'message', role: 'user', tool_call_id: 'abc', content: 'omit' } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', recipient: 'tools', content: 'omit' } },
      response('assistant', '{"arguments":"omit"}'), response('user', '<tool_result>omit</tool_result>'),
      response('assistant', '答复'),
    )
    await put(`${codex}.jsonl`, mixed)
    const item = await lookup('codex')
    const body = await readHistory(item, signal, home)
    expect(body.messages).toHaveLength(2)
    expect(body.messages[0]?.text).toContain('问题')
    expect(JSON.stringify([body, item])).not.toContain('omit')
    await put(`${codex}.jsonl`, mixed.replace(uuid, 'unrelated'))
    expect((await lookup('codex')).ref).toMatchObject({ readable: false, reason: 'UNSUPPORTED_FORMAT' })
    await expect(readHistory(item, signal, home)).rejects.toMatchObject({ code: 'SOURCE_CHANGED' })
  })

  it('preserves abort reasons for listing and reading without retained handles', async () => {
    await put(claude, '')
    const item = await lookup('claude')
    const reason = new DOMException('stop', 'AbortError')
    await expect(listHistory('claude', AbortSignal.abort(reason), home)).rejects.toBe(reason)
    await expect(readHistory(item, AbortSignal.abort(reason), home)).rejects.toBe(reason)
  })

  it('lists from a metadata prefix, escalates past a huge head, and keeps the revision a full read reports', async () => {
    const filler = JSON.stringify({ type: 'system', subtype: 'info', note: 'x'.repeat(200 * 1024) })
    await put(claude, [
      filler,
      JSON.stringify({ type: 'custom-title', customTitle: '深层标题' }),
      JSON.stringify({ type: 'user', cwd: '/deep/lab', message: { content: '深层问题' } }),
      JSON.stringify({ type: 'assistant', message: { content: '深层答复' } }),
    ].join('\n') + '\n')
    const item = await lookup('claude')
    expect(item.ref).toMatchObject({ title: '深层标题', directory: 'lab', readable: true })
    // The record came from a prefix; opening it in full must not look like a change.
    expect((await readHistory(item, signal, home)).messages.map(m => m.text)).toEqual(['深层问题', '深层答复'])
  })

  it('keeps the newest sessions when the listing budget runs out, and names the real reason', async () => {
    const extra = 'aaaaaaaa-1111-2222-3333-444444444444'
    const rows = [
      { id: '11111111-1111-1111-1111-111111111111', title: '最旧', at: '2026-01-01T00:00:00Z' },
      { id: '22222222-2222-2222-2222-222222222222', title: '中间', at: '2026-02-01T00:00:00Z' },
      { id: '33333333-3333-3333-3333-333333333333', title: '最新', at: '2026-03-01T00:00:00Z' },
    ]
    for (const row of rows) {
      const file = await put(`.claude/projects/work/${row.id}.jsonl`, jsonl(
        { type: 'custom-title', customTitle: row.title },
        { type: 'system', subtype: 'info', note: 'y'.repeat(2_000) },
        { type: 'user', cwd: '/lab', message: { content: '问题' } },
      ))
      await utimes(file, new Date(row.at), new Date(row.at))
    }
    // A hard-linked session is refused, but must not mask that the budget was what truncated the list.
    const linked = await put(`.claude/projects/work/${extra}.jsonl`, jsonl({ type: 'user', message: { content: '链接' } }))
    await link(linked, join(home, 'linked-copy.jsonl'))
    const budget = 4_500
    const result = await listHistory('claude', signal, home, { listingBudget: budget })
    expect(result.items.map(row => row.ref.title)).toEqual(['最新', '中间'])
    expect(result).toMatchObject({ state: 'degraded', reason: 'SOURCE_SIZE_LIMIT' })
  })

  it('tracks clipped tail timestamps, late titles, escalated messages past cwd headers, and WorkBuddy user_query blocks', async () => {
    // Clipped Claude session: head carries early creation timestamp; tail carries late ai-title & newer timestamp.
    const bigClaude = [
      JSON.stringify({ type: 'user', cwd: '/work/lab', timestamp: '2026-01-01T08:00:00Z', message: { content: '初始提问' } }),
      JSON.stringify({ type: 'system', subtype: 'info', note: 'z'.repeat(180 * 1024) }),
      JSON.stringify({ type: 'ai-title', aiTitle: '尾部的正式标题', timestamp: '2026-06-15T17:00:00Z' }),
      JSON.stringify({ type: 'assistant', timestamp: '2026-06-15T17:00:00Z', message: { content: '最终回答' } }),
    ].join('\n') + '\n'
    const claudeFile = await put(claude, bigClaude)
    await utimes(claudeFile, new Date('2026-06-15T17:05:00Z'), new Date('2026-06-15T17:05:00Z'))
    const listedClaude = await lookup('claude')
    expect(listedClaude.ref).toMatchObject({
      title: '尾部的正式标题', directory: 'lab', readable: true,
      updatedAt: Date.parse('2026-06-15T17:05:00Z'),
    })
    expect((await readHistory(listedClaude, signal, home)).messages.map(m => m.text)).toEqual(['初始提问', '最终回答'])

    // Codex session whose session_meta sets cwd inside first 128 KiB while real user turn sits past 128 KiB.
    const bigCodex = [
      JSON.stringify({ type: 'session_meta', timestamp: '2026-06-10T09:00:00Z', payload: { id: uuid, cwd: '/repo/demo' } }),
      JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'd'.repeat(160 * 1024) }] } }),
      JSON.stringify({ ...response('user', '越过长系统提示词后的问题'), timestamp: '2026-06-10T10:00:00Z' }),
      JSON.stringify({ ...response('assistant', '已收到'), timestamp: '2026-06-10T10:01:00Z' }),
    ].join('\n') + '\n'
    await put(`${codex}.jsonl`, bigCodex)
    const listedCodex = await lookup('codex')
    expect(listedCodex.ref).toMatchObject({ title: '越过长系统提示词后的问题', directory: 'demo', readable: true })

    // WorkBuddy message packing <system-reminder> mentioning <user_query>, real <user_query>, sibling <image_local_path>, and ai-title.
    const wb = jsonl(
      {
        type: 'message', role: 'user', cwd: '/wb/project', timestamp: 1700000001000,
        content: [
          { type: 'input_text', text: '<system-reminder>note <user_query> tag</system-reminder><user_query>提取真实问题</user_query>' },
          { type: 'input_text', text: '<image_local_path>C:\\pic.png</image_local_path>' },
        ],
      },
      { type: 'message', role: 'assistant', timestamp: 1700000002000, content: [{ type: 'output_text', text: '回答内容' }] },
      { type: 'ai-title', aiTitle: '工作台标题', timestamp: 1700000003000 },
    )
    await put('.workbuddy/projects/p/wb1.jsonl', wb)
    const listedWb = await lookup('workbuddy')
    expect(listedWb.ref).toMatchObject({ title: '工作台标题', directory: 'project', readable: true })
    expect((await readHistory(listedWb, signal, home)).messages).toEqual([
      { role: 'user', text: '提取真实问题' },
      { role: 'assistant', text: '回答内容' },
    ])
  })
})

const sampleText = [{ type: 'text', text: '提问' }, { type: 'tool_result', text: 'omit' }, { type: 'thinking', text: 'omit' }]
const explicit = jsonl({ role: 'user', content: sampleText }, { role: 'assistant', content: '答复' }, { type: 'tool', role: 'assistant', content: 'omit' })
const claudeLines = jsonl({ type: 'user', message: { content: sampleText } }, { type: 'assistant', message: { content: '答复' } })
const buddy = jsonl(
  { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<system-reminder>omit</system-reminder><user_query>提问</user_query>' }] },
  { type: 'message', role: 'user', providerData: { isMeta: true }, content: 'omit' },
  { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '答复' }] },
)
const grok = (sessionUpdate: string, text: string) => ({ params: { update: { sessionUpdate, content: { type: 'text', text } } } })
const jsonCases: [string, string, string][] = [
  ['qoder', '.qoder/projects/synthetic/s1.jsonl', claudeLines],
  ['qoder-cn', '.qoder-cn/projects/synthetic/s1.jsonl', claudeLines],
  ['qoder-work', '.qoder-work/projects/synthetic/s1.jsonl', claudeLines],
  ['qwen', '.qwen/projects/synthetic/s1.jsonl', jsonl(
    { type: 'user', message: { parts: [{ text: '提问' }, { text: 'omit', thought: true }] } },
    { type: 'assistant', subtype: 'telemetry', message: { parts: [{ text: 'omit' }] } },
    { type: 'assistant', message: { parts: [{ text: '答复' }, { text: 'omit', functionCall: {} }] } },
  )],
  ['workbuddy', '.workbuddy/projects/work/s1.jsonl', buddy],
  ['workbuddy-ai', '.workbuddy-ai/projects/work/s1.jsonl', buddy],
  ['codebuddy', '.codebuddy/projects/work/s1.jsonl', buddy],
  ['codebuddy-cn', '.codebuddy-cn/projects/work/s1.jsonl', buddy],
  ['grok', '.grok/sessions/project/id/updates.jsonl', jsonl(
    grok('user_message_chunk', '提'), grok('user_message_chunk', '问'), grok('agent_thought_chunk', 'omit'),
    grok('tool_call_update', 'omit'), grok('agent_message_chunk', '答'), grok('agent_message_chunk', '复'),
  )],
  ['copilot', '.copilot/session-state/demo/events.jsonl', jsonl(
    { type: 'user.message', data: { content: '提问' } }, { type: 'assistant.message', data: { content: '答复', reasoningText: 'omit' } },
    { type: 'tool.execution_complete', data: { content: 'omit' } },
  )],
  ['openclaw', '.openclaw/agents/main/sessions/s1.jsonl', jsonl(
    { type: 'message', message: { role: 'user', content: sampleText } }, { type: 'message', message: { role: 'assistant', content: '答复' } },
    { type: 'message', message: { role: 'toolResult', content: 'omit' } },
  )],
  ['droid', '.factory/sessions/s1.jsonl', explicit],
  ['omp', '.omp/sessions/s1.jsonl', explicit],
  ['kimi', '.kimi/sessions/s1.jsonl', explicit],
  ['gemini', '.gemini/tmp/synthetic/chats/session-1.json', JSON.stringify({ messages: [
    { type: 'user', content: sampleText }, { type: 'gemini', content: '答复', thoughts: ['omit'] }, { type: 'info', content: 'omit' },
  ] })],
]

describe('experimental structured histories', { timeout: 20_000 }, () => {
  it.each(jsonCases)('reads %s only using allowlisted messages', async (source, path, data) => {
    await put(path, data)
    const result = await listHistory(source, signal, home)
    expect(result).toMatchObject({ state: 'has-sessions', reason: 'EXPERIMENTAL_FORMAT' })
    expect(result.items).toHaveLength(1)
    expect((await readHistory(result.items[0]!, signal, home)).messages).toEqual([
      { role: 'user', text: '提问' }, { role: 'assistant', text: '答复' },
    ])
  })
  it.each([['cline', '.cline/data/sessions'], ['roo-code', '.roo-code/sessions']])('reads %s branch only after its manifest cut', async (source, path) => {
    const meta = { session_id: 'session', title: '讨论', cwd: '/work/lab', fork: { forkedAt: 1700000000 } }
    const manifest = `${path}/session.json`
    await put(manifest, JSON.stringify({ metadata: meta }))
    await put(`${path}/session.messages.json`, JSON.stringify({ messages: [
      { role: 'user', content: 'omit', ts: 1699999999 }, { role: 'user', content: sampleText, ts: 1700000001 },
      { role: 'assistant', content: '答复', ts: 1700000002 }, { role: 'assistant', hidden: true, content: 'omit', ts: 1700000003 },
    ] }))
    await put(`${path}/ui_messages.json`, JSON.stringify({ messages: [{ role: 'user', content: 'omit' }] }))
    const item = await lookup(source)
    expect(item.ref).toMatchObject({ title: '讨论', directory: 'lab', updatedAt: 1700000002000 })
    expect((await readHistory(item, signal, home)).messages.map(m => m.text)).toEqual(['提问', '答复'])
    await put(manifest, JSON.stringify({ metadata: { ...meta, private: true } }))
    await expect(readHistory(item, signal, home)).rejects.toMatchObject({ code: 'SOURCE_CHANGED' })
    expect((await listHistory(source, signal, home)).items).toEqual([])
  })

  it.each([['cline', '.cline/data/sessions'], ['roo-code', '.roo-code/sessions']])('rejects invalid %s companions before opening a single message', async (source, path) => {
    const metadata = { session_id: 'session' }
    const manifest = `${path}/session.json`
    const body = await put(`${path}/session.messages.json`, JSON.stringify({ messages: [{ role: 'user', content: 'inherited' }] }))
    const companion = await put(manifest, JSON.stringify({ metadata }))
    const previous = await lookup(source)
    await rm(companion)
    const spy = vi.spyOn(files, 'load')
    try {
      for (const invalid of [undefined, '{invalid', 'null', '{}', '{"metadata":[]}',
        { metadata: {} }, { metadata: { session_id: 'other' } }, { metadata, hidden: true },
        { metadata: { ...metadata, visibility: 'hidden' } }, { metadata: { ...metadata, visible: 'false' } },
        { metadata: { ...metadata, private: true } }, { metadata: { ...metadata, fork: null } },
        { metadata: { ...metadata, fork: {} } }, { metadata: { ...metadata, fork: { forkedAt: 'not a date' } } },
        { metadata: { ...metadata, fork: { forkedAt: -1 } } }, { metadata, fork: { forkedAt: 1234 } },
      ]) {
        if (invalid !== undefined) await put(manifest, typeof invalid === 'string' ? invalid : JSON.stringify(invalid))
        const result = await listHistory(source, signal, home)
        expect(result.items).toEqual([])
        if (invalid === undefined) expect(result.reason).toBe('UNSUPPORTED_MANIFEST')
        await expect(readHistory(previous, signal, home)).rejects.toMatchObject({ code: 'SOURCE_CHANGED' })
      }
      expect(spy.mock.calls.some(([path]) => path === body)).toBe(false)
    } finally { spy.mockRestore() }
  })

  it('does not enter internal Kimi wire logs or project Copilot tools and hidden system contexts', async () => {
    await put('.kimi-code/sessions/wd_demo/session_demo/agents/main/wire.jsonl', jsonl({ type: 'turn.prompt', input: 'omit' }))
    await put('.kimi/sessions/wire.jsonl', explicit)
    expect((await listHistory('kimi', signal, home)).items).toEqual([])
    await put('.copilot/session-state/work/events.jsonl', jsonl(
      { type: 'user.message', data: { content: '提问', transformedContent: 'omit' } },
      { type: 'assistant.message', data: { parentToolCallId: 'abc', content: 'omit' } },
      { type: 'assistant.message', data: { role: 'tool', content: 'omit' } },
      { type: 'assistant.message', data: { content: 'omit', metadata: { visibility: 'hidden' } } },
      { type: 'user.message', data: { content: 'omit', isSynthetic: true } },
      { type: 'assistant.message', data: { content: '答复', reasoningText: 'omit', toolRequests: [{ arguments: 'omit' }] } },
    ))
    await put('.copilot/session-state/work/notes.jsonl', explicit)
    const item = await lookup('copilot')
    expect(item.ref).toMatchObject({ reason: 'EXPERIMENTAL_FORMAT', readable: true })
    expect((await readHistory(item, signal, home)).messages.map(m => m.text)).toEqual(['提问', '答复'])
    await put('.copilot/session-state/work/events.jsonl', jsonl(
      { type: 'session.start', data: { private: true } }, { type: 'user.message', data: { content: 'omit' } },
    ))
    expect((await listHistory('copilot', signal, home)).items).toEqual([])
  })

  it('does not interpret unknown fields and never scans protected filenames or other homes', async () => {
    await put('.factory/sessions/s1.jsonl', jsonl({ role: 'user', body: 'omit' }, { type: 'tool', text: 'omit' },
      { role: 'user', content: 'omit', unverified: 1 }, { role: 'assistant', content: 'omit', isMeta: true }))
    for (const path of ['credentials.jsonl', 'private/session.jsonl', 'snapshots/a.jsonl', 'subagents/a.jsonl', '.internal/a.jsonl', 'bill' + 'ing.jsonl']) {
      await put(`.factory/sessions/${path}`, explicit)
    }
    const item = await lookup('droid')
    expect(item.ref).toMatchObject({ readable: false, reason: 'UNSUPPORTED_FORMAT' })
    expect((await readHistory(item, signal, home)).messages).toEqual([])
    const nested = join(home, 'other')
    await put('other/.factory/sessions/s1.jsonl', explicit)
    await expect(readHistory(item, signal, nested)).rejects.toMatchObject({ code: 'SOURCE_CHANGED' })
  })
})

const opencode2 = `
  CREATE TABLE session_v2(id, title, directory, parent_id, time_updated);
  INSERT INTO session_v2 VALUES ('id','示例','/demo/lab',NULL,1700000000),('child','omit',NULL,'id',1700000000);
  CREATE TABLE session_message(id, session_id, type, seq, data);
  INSERT INTO session_message VALUES (1,'id','user',1,'{"text":"提问"}'),(2,'id','assistant',2,'{"content":[{"type":"text","text":"答复"},{"type":"tool","text":"omit"}]}'),
    (3,'id','assistant',3,'{"private":true,"text":"omit"}'),(4,'child','assistant',4,'{"text":"omit"}');`
const opencode1 = `
  CREATE TABLE session(id, title, directory, time_deleted);
  INSERT INTO session VALUES ('id','示例','/demo/lab',NULL),('removed','omit',NULL,1);
  CREATE TABLE message(id, session_id, data);
  INSERT INTO message VALUES (1,'id','{"role":"user"}'),(2,'id','{"role":"assistant"}'),(3,'id','{"role":"assistant","semantics":{"transcriptVisibility":"hidden"}}');
  CREATE TABLE part(message_id, data);
  INSERT INTO part VALUES (1,'{"type":"text","text":"提问"}'), (2,'{"type":"text","text":"答复"}'),
    (2,'{"type":"reasoning","text":"omit"}'), (3,'{"type":"text","text":"omit"}');`
const dbCases: [string, string, string][] = [
  ['opencode', '.local/share/opencode/opencode.db', opencode2],
  ['opencode', '.local/share/opencode/opencode.db', opencode1],
  ['zcode', '.zcode/cli/db/db.sqlite', opencode1],
  ['mimocode', '.mimocode/opencode.db', opencode2],
  ['teleagent', '.teleagent/opencode.db', opencode2],
  ['hermes', '.hermes/state.db', `
    CREATE TABLE sessions(id, parent_session_id); INSERT INTO sessions VALUES ('id',NULL), ('child','id');
    CREATE TABLE messages(session_id, role, content, active);
    INSERT INTO messages VALUES ('id','user','提问',1), ('id','assistant','答复',1), ('id','assistant','omit',0), ('id','tool','omit',1);`],
  ['goose', '.local/share/goose/sessions/sessions.db', `
    CREATE TABLE sessions(id); INSERT INTO sessions VALUES ('id'); CREATE TABLE messages(session_id,role,content_json);
    INSERT INTO messages VALUES ('id','user','[{"type":"text","text":"提问"}]'), ('id','assistant','{"content":"答复"}'), ('id','assistant','{"type":"tool","text":"omit"}');`],
  ['openmausbot', '.openmausbot/messages.db', `
    CREATE TABLE messages(thread_id, id, at, role, kind, text);
    INSERT INTO messages VALUES ('id',1,1,'user','text','提问'), ('id',2,2,'bot','text','答复'), ('id',3,3,'bot','action','omit');`],
]

async function fixture(path: string, sql: string) {
  const file = join(home, path)
  await mkdir(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  try { db.exec(sql) } finally { db.close() }
  return file
}

describe('static SQLite session stores', { timeout: 20_000 }, () => {
  it.each(dbCases)('projects %s in read-only mode and closes before returning', async (source, path, sql) => {
    const file = await fixture(path, sql)
    const before = await readFile(file)
    const item = await lookup(source)
    expect(item.ref.readable).toBe(true)
    expect((await readHistory(item, signal, home)).messages).toEqual([
      { role: 'user', text: '提问' }, { role: 'assistant', text: '答复' },
    ])
    expect((await readFile(file)).equals(before)).toBe(true)
    expect(await readdir(dirname(file))).toHaveLength(1)
    await rm(file)
    await expect(readHistory(item, signal, home)).rejects.toMatchObject({ code: 'SOURCE_CHANGED' })
  })

  it('refuses active databases, unknown or private schema, and views', async () => {
    const path = '.local/share/opencode/opencode.db'
    const file = await fixture(path, opencode2)
    const item = await lookup('opencode')
    await fixture(path, `UPDATE session_message SET data='{"text":"别的文本"}' WHERE id=1`)
    await expect(readHistory(item, signal, home)).rejects.toMatchObject({ code: 'SOURCE_CHANGED' })
    await put(`${path}-wal`, 'active')
    expect(await listHistory('opencode', signal, home)).toMatchObject({ items: [], reason: 'DB_ACTIVE' })
    await rm(`${file}-wal`)
    await fixture(path, 'ALTER TABLE session_message ADD COLUMN is_private INTEGER;')
    expect(await listHistory('opencode', signal, home)).toMatchObject({ items: [], reason: 'UNSUPPORTED_STORAGE' })
    await rm(file)
    await fixture(path, `CREATE VIEW session_v2 AS SELECT 'omit' AS id;`)
    expect(await listHistory('opencode', signal, home)).toMatchObject({ items: [], reason: 'UNSUPPORTED_STORAGE' })
    await rm(file)
    await fixture(path, `PRAGMA journal_mode=WAL; ${opencode2}`)
    expect(await listHistory('opencode', signal, home)).toMatchObject({ items: [], reason: 'DB_WAL_UNSUPPORTED' })
    expect(await readdir(dirname(file))).toHaveLength(1)
  })
})
