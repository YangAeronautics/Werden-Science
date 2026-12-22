// Opt-in: renders a user-specified local recording in memory. Diagnostics contain only counts.
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { AgentChatThread } from '../src/client/registry/blocks/agent-ui/agent-chat-thread.tsx'
import { threadFor } from '../src/client/session-client.ts'
import { projectTurns } from '../../../core/bridge/src/turn-projector.ts'
import { readFrames } from '../../../../scripts/replay-dialogue.mjs'

it('renders recorded reasoning and tools as Agent Chat Thread elements', () => {
  const recording = process.env.WERDEN_THREAD_RECORDING
  const rows = recording ? readFrames(readFileSync(recording)) : [
    { seq: 1, type: 'assistant/message', data: { turn: 1, step: 1, message: { content: [{ type: 'reasoning', text: '检查题录' }] } } },
    { seq: 2, type: 'tool/call', data: { turn: 1, step: 1, callId: 'demo', name: 'read', arguments: '{}' } },
    { seq: 3, type: 'tool/result', data: { turn: 1, step: 1, message: { toolCallId: 'demo', content: [{ type: 'text', text: 'done' }] } } },
  ]
  const messages = projectTurns(rows.map((event: unknown) => ({ event })), null)
  const view = threadFor({ binding: { sessionId: 'replay', presetId: 'test', title: '验收' }, running: false, messages })
  const html = renderToStaticMarkup(createElement(AgentChatThread, { messages: view, detail: 'verbose' }))
  const reasoning = (html.match(/>Think<\/span>/g) ?? []).length
  const tools = (html.match(/data-slot="tool-call-card"/g) ?? []).length
  const expectedReasoning = view.flatMap(m => m.parts).filter(p => p.type === 'reasoning').length
  expect(reasoning).toBe(expectedReasoning)
  expect(tools).toBeGreaterThan(0)
  if (recording) console.log('Rendered recorded thread', { reasoning, tools })
})
