/** Read a specified local DSH recording in memory. Emit counts only; never print prompts or tool arguments. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { zstdDecompressSync } from 'node:zlib'
import { joinHistory } from '../packages/client/ui-kit/src/client/session-client.ts'
import { projectTurns } from '../packages/core/bridge/src/turn-projector.ts'

export function readFrames(bytes) {
  const chunks = []
  for (let offset = 0; offset < bytes.length;) {
    const { buffer, engine } = zstdDecompressSync(bytes.subarray(offset), { info: true })
    assert.ok(engine.bytesWritten > 0, 'empty zstd frame')
    offset += engine.bytesWritten
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
}

export function replay(rows, scenario) {
  const events = rows.filter(row => Number.isInteger(row.seq))
  const turns = projectTurns(events.map(event => ({ event })), null)
  const parts = turns.flatMap(turn => turn.parts)
  const byType = type => parts.filter(part => part.type === type)
  const count = type => events.filter(row => row.type === type).length
  const human = events.filter(row => row.type === 'user/message' && row.data.source?.kind === 'user').length
  const injections = events.filter(row => row.type === 'developer/message' || (row.type === 'user/message' && row.data.source?.kind && row.data.source.kind !== 'user')).length
  assert.equal(turns.filter(turn => turn.role === 'user').length, human, 'unexpected number of human bubbles')
  assert.equal(byType('context-injection').length, injections, 'missing or duplicated context rows')
  if (scenario === 'context') assert.ok(human && injections, 'expected human and context messages')
  else if (scenario === 'interrupted') {
    assert.ok(events.some(row => row.type === 'turn/end' && row.data.reason?.reason?.kind === 'disposed'), 'expected disposed recording')
    assert.ok(turns.some(turn => turn.error || turn.interruption || turn.status === 'interrupted') || byType('interruption').length, 'missing interruption indicator')
  } else if (scenario === 'long') {
    assert.ok(count('assistant/message') + count('tool/result') > 100, 'expected multiple pages of history')
    const calls = byType('tool')
    assert.equal(new Set(calls.map(part => part.callId)).size, calls.length, 'duplicate tool cards')
    assert.equal(calls.length, count('tool/call'), 'missing tool calls')
    assert.ok(calls.every(part => part.name && part.name !== 'tool'), 'missing tool identity')
    assert.ok(turns.some(turn => turn.deliverables?.length), 'missing deliverable')
    // Exercise the actual client history merger with boundaries through a turn/call pair.
    for (const size of [37, 100]) {
      let merged = []
      for (let end = events.length; end > 0; end -= size) {
        const batch = events.slice(Math.max(0, end - size), end)
        merged = joinHistory(projectTurns(batch.map(event => ({ event })), null), merged)
      }
      const actual = merged.flatMap(turn => turn.parts)
      assert.equal(actual.filter(p => p.type === 'tool').length, calls.length, 'pagination changed the number of tool cards')
      assert.ok(actual.filter(p => p.type === 'tool').every(p => p.name && p.name !== 'tool'), 'pagination lost tool identity')
      assert.equal(actual.filter(p => p.type === 'text').length, byType('text').length, 'pagination lost or repeated text blocks')
    }
  } else throw new Error('scenario must be context, interrupted or long')
  return { scenario, events: events.length, human, injections, assistantMessages: count('assistant/message'), tools: byType('tool').length }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [scenario, file] = process.argv.slice(2)
  if (!file) throw new Error('Usage: pnpm exec tsx scripts/replay-dialogue.mjs context|interrupted|long <session.v4.jsonl.zstd>')
  console.log(JSON.stringify(replay(readFrames(readFileSync(file)), scenario)))
}
