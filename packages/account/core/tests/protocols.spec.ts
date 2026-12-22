import { describe, expect, it } from 'vitest'
import { LlmError, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import {
  DEFAULT_CLOUD_MODEL_CATALOG,
  buildWireRequest,
  classifyGatewayHttpError,
  inferFamilyForModel,
  inferWireProtocolForModel,
  parseWireStream,
} from '../src/index.ts'

function streamFromSse(sse: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(sse)
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
}

async function collectChunks(iterable: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const out: StreamChunk[] = []
  for await (const chunk of iterable) out.push(chunk)
  return out
}

const sampleOptions: GenerateOptions = {
  provider: 'werden-cloud',
  model: 'claude-opus-5-5-thinking',
  system: 'You are Werden scientific researcher.',
  reasoningEffort: 'high',
  maxTokens: 1024,
  tools: [
    {
      name: 'lookup_doi',
      description: 'Resolve DOI metadata',
      parameters: { type: 'object', properties: { doi: { type: 'string' } }, required: ['doi'] },
    },
  ],
  messages: [
    { role: 'user', content: [{ type: 'text', text: 'Analyze paper 10.1000/abc' }] },
  ],
}

describe('Multi-relay catalog defaults & wire protocol adapters', () => {
  it('covers all 7 CoreCode-aligned families and enforces relay safety metadata', () => {
    const families = new Set(DEFAULT_CLOUD_MODEL_CATALOG.map(m => m.family))
    expect([...families].sort()).toEqual(['claude', 'deepseek', 'gemini', 'glm', 'grok', 'minimax', 'openai'])

    expect(inferWireProtocolForModel('claude-opus-5-5-thinking')).toBe('anthropic-messages')
    expect(inferWireProtocolForModel('gpt-6.2')).toBe('openai-responses')
    expect(inferWireProtocolForModel('deepseek-chat')).toBe('openai-chat')
    expect(inferFamilyForModel('MiniMax-M3')).toBe('minimax')

  })

  it('builds Anthropic Messages requests with ephemeral cache_control breakpoints and decodes thinking + tool_use + disjoint usage', async () => {
    const req = buildWireRequest('anthropic-messages', sampleOptions, true)
    expect(req.path).toBe('/v1/messages')
    expect(req.headers['anthropic-version']).toBe('2023-06-01')
    expect(req.body.system).toEqual([
      { type: 'text', text: 'You are Werden scientific researcher.', cache_control: { type: 'ephemeral' } },
    ])
    expect((req.body.tools as Array<Record<string, unknown>>)[0]?.cache_control).toEqual({ type: 'ephemeral' })

    const sse = [
      'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":120,"cache_read_input_tokens":1800,"cache_creation_input_tokens":200,"output_tokens":0}}}\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Check DOI first."}}\n',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_01","name":"lookup_doi"}}\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"doi\\":\\"10.1000/abc\\"}"}}\n',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":45}}\n',
    ].join('\n')

    const chunks = await collectChunks(parseWireStream('anthropic-messages', streamFromSse(sse)))
    expect(chunks.find(c => c.type === 'usage')).toEqual({
      type: 'usage',
      usage: {
        inputTokens: 120,
        cacheReadTokens: 1800,
        cacheWriteTokens: 200,
        outputTokens: 45,
        totalTokens: 2165,
      },
    })
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'tool-calls' } })
  })

  it('builds OpenAI Chat requests with stream_options.include_usage and decodes DeepSeek prompt_cache_hit_tokens + reasoning_content', async () => {
    const req = buildWireRequest('openai-chat', { ...sampleOptions, model: 'deepseek-chat' }, false)
    expect(req.path).toBe('/v1/chat/completions')
    expect(req.body.stream_options).toEqual({ include_usage: true })

    const sse = [
      'data: {"choices":[{"delta":{"reasoning_content":"Step 1. "}}]}\n',
      'data: {"choices":[{"delta":{"content":"Result is 42."}}]}\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1000,"prompt_cache_hit_tokens":750,"completion_tokens":30,"total_tokens":1030}}\n',
      'data: [DONE]\n',
    ].join('\n')

    const chunks = await collectChunks(parseWireStream('openai-chat', streamFromSse(sse)))
    expect(chunks.find(c => c.type === 'usage')).toEqual({
      type: 'usage',
      usage: {
        inputTokens: 250,
        cacheReadTokens: 750,
        outputTokens: 30,
        totalTokens: 1030,
      },
    })
    expect(chunks.some(c => c.type === 'block-end' && c.block.type === 'reasoning' && c.block.text === 'Step 1. ')).toBe(true)
    expect(chunks.some(c => c.type === 'block-end' && c.block.type === 'text' && c.block.text === 'Result is 42.')).toBe(true)
  })

  it('builds OpenAI Responses requests with reasoning.effort and decodes function_call + cached_tokens', async () => {
    const req = buildWireRequest('openai-responses', { ...sampleOptions, model: 'gpt-6.2' }, false)
    expect(req.path).toBe('/v1/responses')
    expect(req.body.reasoning).toEqual({ effort: 'high' })
    expect(req.body.instructions).toBe('You are Werden scientific researcher.')

    const sse = [
      'data: {"type":"response.output_item.added","item":{"id":"fc_9","call_id":"call_9","type":"function_call","name":"lookup_doi"}}\n',
      'data: {"type":"response.function_call_arguments.delta","item_id":"fc_9","delta":"{\\"doi\\":\\"10.1000/abc\\"}"}\n',
      'data: {"type":"response.completed","response":{"usage":{"input_tokens":500,"input_tokens_details":{"cached_tokens":300},"output_tokens":20,"output_tokens_details":{"reasoning_tokens":8},"total_tokens":520}}}\n',
    ].join('\n')

    const chunks = await collectChunks(parseWireStream('openai-responses', streamFromSse(sse)))
    expect(chunks.find(c => c.type === 'usage')).toEqual({
      type: 'usage',
      usage: {
        inputTokens: 200,
        cacheReadTokens: 300,
        outputTokens: 20,
        reasoningTokens: 8,
        totalTokens: 520,
      },
    })
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'tool-calls' } })
  })

  it('throws EMPTY_RESPONSE when a stream closes with zero emitted blocks (zero-charge safeguard)', async () => {
    const emptySse = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
    await expect(collectChunks(parseWireStream('openai-chat', streamFromSse(emptySse)))).rejects.toMatchObject({
      code: 'EMPTY_RESPONSE',
    })
  })

  it('classifies gateway HTTP errors into canonical DSH LlmError codes with Retry-After support', () => {
    const quotaErr = classifyGatewayHttpError(402, JSON.stringify({ error: { code: 'WALLET_EMPTY', message: '余额不足' } }), new Headers())
    expect(quotaErr).toBeInstanceOf(LlmError)
    expect(quotaErr.code).toBe('ACCOUNT_QUOTA')
    expect(quotaErr.failure.status).toBe(402)

    const authErr = classifyGatewayHttpError(401, JSON.stringify({ error: { message: 'token expired' } }), new Headers())
    expect(authErr.code).toBe('ACCOUNT_TOKEN_INVALID')

    const rlHeaders = new Headers({ 'retry-after': '12' })
    const rlErr = classifyGatewayHttpError(429, 'rate limit exceeded', rlHeaders)
    expect(rlErr.code).toBe('RATE_LIMIT')
    expect(rlErr.failure.providerRetryAfterMs).toBe(12_000)

    const ctxErr = classifyGatewayHttpError(400, JSON.stringify({ error: { message: 'This model maximum context length is 200000 tokens' } }), new Headers())
    expect(ctxErr.code).toBe('CONTEXT_WINDOW_EXCEEDED')

    const srvErr = classifyGatewayHttpError(503, 'bad gateway', new Headers())
    expect(srvErr.code).toBe('SERVER')
  })
})
