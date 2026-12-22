import { randomUUID } from 'node:crypto'
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RunLog, redact } from '../src/run-log.ts'

let tmp: string, root: string, log: RunLog, id: string
const event = { kind: 'message', stream: 'stdout', text: 'hello', toolName: 'lookup' }
beforeEach(() => {
  tmp = mkdtempSync(join(realpathSync(tmpdir()), 'run-log-'))
  root = join(tmp, 'logs')
  log = new RunLog(root)
  id = randomUUID()
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('RunLog', () => {
  it('replays persisted events, isolates runs and accepts uppercase UUIDs', () => {
    expect(log.read(id)).toEqual([])
    expect(readdirSync(tmp)).toEqual([])
    log.append(id, event)
    expect(new RunLog(root).read(id.toUpperCase())).toEqual([event])
    expect(log.read(randomUUID())).toEqual([])
  })
  it('redacts nested CLI payloads and diagnostic streams before storage', () => {
    const secret = 'sample-sensitive-value'
    const payload = { ok: 'kept', steps: [{ apiKey: secret, detail: JSON.stringify({ authorization: `Bearer ${secret}` }) }, { password: { value: secret } }, { name: 'GITHUB_TOKEN', value: secret }] }
    log.append(id, { ...event, text: JSON.stringify(payload) })
    log.append(id, { ...event, text: secret, stream: 'stderr' })
    expect(JSON.parse(log.read(id)[0]!.text).ok).toBe('kept')
    expect(readFileSync(join(root, readdirSync(root)[0]!), 'utf8')).not.toContain(secret)
    for (const text of [`Bearer ${secret}`, `OPENAI_API_KEY='${secret}'`, `https://user:${secret}@example.invalid`, `{"apiKey":"${secret}`, `-----BEGIN PRIVATE KEY-----\n${secret}`]) expect(redact(text)).not.toContain(secret)
    expect(redact('ordinary result')).toBe('ordinary result')
  })
  it('bounds disk usage and keeps a chronological suffix across repeated rotations', () => {
    const events = Array.from({ length: 90 }, (_, index) => ({ ...event, text: `${index}:` + '查'.repeat(8000) }))
    for (const item of events) log.append(id, item)
    const files = readdirSync(root)
    expect(files).toHaveLength(2)
    for (const file of files) expect(statSync(join(root, file)).size).toBeLessThanOrEqual(256 * 1024)
    const kept = new RunLog(root).read(id)
    expect(kept.length).toBeGreaterThan(1)
    expect(kept.length).toBeLessThan(events.length)
    expect(kept).toEqual(events.slice(-kept.length))
  })
  it('rejects path-shaped and malformed IDs before disk access', () => {
    for (const bad of ['../escape', 'C:\\escape', id + '\n', 'x'.repeat(36)]) {
      expect(() => log.append(bad, event)).toThrow('Invalid run ID')
      expect(() => log.read(bad)).toThrow('Invalid run ID')
    }
    expect(readdirSync(tmp)).toEqual([])
  })
  it('rejects a linked ancestor before creating directories or writing', () => {
    const outside = join(tmp, 'elsewhere')
    mkdirSync(outside)
    symlinkSync(outside, root, 'junction')
    const nested = new RunLog(join(root, 'inside'))
    expect(() => nested.append(id, event)).toThrow('Run log unavailable')
    expect(() => nested.read(id)).toThrow('Run log unavailable')
    expect(readdirSync(outside)).toEqual([])
  })
  it.each(['', '.1'])('rejects linked existing segment %j', suffix => {
    mkdirSync(root)
    const outside = join(tmp, 'private')
    writeFileSync(outside, 'private')
    linkSync(outside, join(root, `${id}.jsonl${suffix}`))
    expect(() => log.append(id, event)).toThrow('Run log unavailable')
    expect(() => log.read(id)).toThrow('Run log unavailable')
    expect(readFileSync(outside, 'utf8')).toBe('private')
  })
  it('hides raw content and native paths on corrupt input', () => {
    log.append(id, event)
    writeFileSync(join(root, readdirSync(root)[0]!), 'private content')
    expect(() => log.read(id)).toThrow(/^Run log unavailable$/)
  })
})
