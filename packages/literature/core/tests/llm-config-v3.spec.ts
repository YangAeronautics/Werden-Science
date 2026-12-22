import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  inferModelSupportsVision,
  resolveGlobalResearchLlm,
  resolveLiteratureLlmConfig,
  type GlobalModelCatalogLike,
} from '../src/llm-config.ts'

const ENV_KEYS = [
  'WERDEN_LLM_API_KEY', 'VISION_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY',
  'DASHSCOPE_API_KEY', 'QWEN_API_KEY', 'ZHIPU_API_KEY', 'BIGMODEL_API_KEY',
  'SILICONFLOW_API_KEY', 'RELAY_API_KEY',
  'WERDEN_LLM_BASE_URL', 'VISION_API_BASE', 'DEEPSEEK_API_BASE', 'DEEPSEEK_BASE_URL',
  'OPENAI_BASE_URL', 'OPENAI_API_BASE', 'ANTHROPIC_BASE_URL', 'GEMINI_BASE_URL',
  'OPENROUTER_BASE_URL', 'DASHSCOPE_BASE_URL', 'ZHIPU_BASE_URL', 'SILICONFLOW_BASE_URL',
  'RELAY_BASE_URL', 'VISION_MODEL',
] as const

function provideCredentials(ctx: Context, table: Record<string, string>) {
  ctx.provide('credentials', {
    describe: async () => ({ configured: true }),
    resolve: async (ref: unknown) => {
      const serialized = JSON.stringify(ref)
      for (const [name, value] of Object.entries(table)) {
        if (serialized.includes(`"${name}"`) || serialized.includes(name)) return { value }
      }
      return undefined
    },
  } as never)
}

function provideCatalog(ctx: Context, catalog: GlobalModelCatalogLike) {
  ctx.provide('sessionController' as never, { modelCatalog: async () => catalog } as never)
}

function provideModelControllerCatalog(ctx: Context, catalog: GlobalModelCatalogLike) {
  ctx.provide('sessionController' as never, {} as never)
  ctx.provide('modelController' as never, { catalog: async () => catalog } as never)
}

describe('resolveGlobalResearchLlm (V3)', () => {
  beforeEach(() => {
    for (const key of ENV_KEYS) vi.stubEnv(key, undefined)
  })
  afterEach(() => vi.unstubAllEnvs())

  it('prefers DSH global model configuration for non-vision tasks even when vision config exists', async () => {
    const ctx = new Context()
    provideCredentials(ctx, { DEEPSEEK_API_KEY: 'ds-global-key', VISION_API_KEY: 'vis-key' })
    provideCatalog(ctx, {
      default: { provider: 'deepseek-official', model: 'deepseek-chat' },
      routableProviders: ['deepseek-official'],
      groups: [{ id: 'deepseek-official', models: [{ id: 'deepseek-chat' }] }],
    })
    vi.stubEnv('VISION_API_BASE', 'https://vision.example.local/v1')
    vi.stubEnv('VISION_MODEL', 'qwen2.5-vl-72b')

    const res = await resolveGlobalResearchLlm(ctx, { requiresVision: false })
    expect(res).toMatchObject({
      ok: true,
      code: 'OK',
      degraded: false,
      provider: 'deepseek-official',
      vendor: 'deepseek',
      activeModel: 'deepseek-chat',
      model: 'deepseek-chat',
      apiKey: 'ds-global-key',
      endpoint: 'https://api.deepseek.com/v1',
      supportsVision: false,
      fallbackUsed: false,
      capabilityReason: '',
    })
  })

  it('reads the global model through official ctx.modelController.catalog when sessionController has no modelCatalog', async () => {
    const ctx = new Context()
    provideCredentials(ctx, { DEEPSEEK_API_KEY: 'ds-global-key' })
    provideModelControllerCatalog(ctx, {
      default: { provider: 'deepseek-official', model: 'deepseek-chat' },
      routableProviders: ['deepseek-official'],
      groups: [{ id: 'deepseek-official', models: [{ id: 'deepseek-chat' }] }],
    })
    const res = await resolveGlobalResearchLlm(ctx, { requiresVision: false })
    expect(res).toMatchObject({
      ok: true,
      code: 'OK',
      degraded: false,
      provider: 'deepseek-official',
      vendor: 'deepseek',
      activeModel: 'deepseek-chat',
      apiKey: 'ds-global-key',
    })
  })

  it('uses vision-capable DSH global model directly when requiresVision is true', async () => {
    const ctx = new Context()
    provideCredentials(ctx, { OPENAI_API_KEY: 'oa-global-key', VISION_API_KEY: 'vis-key' })
    provideCatalog(ctx, {
      default: { provider: 'openai', model: 'gpt-4o' },
      routableProviders: ['openai'],
      groups: [{ id: 'openai', models: [{ id: 'gpt-4o' }] }],
    })
    vi.stubEnv('VISION_API_BASE', 'https://vision.example.local/v1')
    vi.stubEnv('VISION_MODEL', 'qwen2.5-vl-72b')

    const res = await resolveGlobalResearchLlm(ctx, { requiresVision: true })
    expect(res).toMatchObject({
      ok: true,
      provider: 'openai',
      vendor: 'openai',
      activeModel: 'gpt-4o',
      apiKey: 'oa-global-key',
      endpoint: 'https://api.openai.com/v1',
      supportsVision: true,
      fallbackUsed: false,
      capabilityReason: '',
    })
  })

  it('respects explicit catalog vision metadata flags for custom gateway models', async () => {
    const ctx = new Context()
    provideCredentials(ctx, { RELAY_API_KEY: 'relay-key' })
    vi.stubEnv('RELAY_BASE_URL', 'https://gateway.example/v1')
    provideCatalog(ctx, {
      default: { provider: 'relay', model: 'auto/custom-astra' },
      routableProviders: ['relay'],
      groups: [{
        id: 'relay',
        models: [{ id: 'auto/custom-astra', modalities: ['text', 'image'] }],
      }],
    })

    expect(inferModelSupportsVision('auto/custom-astra')).toBe(false)
    expect(inferModelSupportsVision('deepseek-flash')).toBe(true)
    expect(inferModelSupportsVision('custom-opaque', { id: 'custom-opaque', inputModalities: ['text', 'image'] })).toBe(true)
    const res = await resolveGlobalResearchLlm(ctx, { requiresVision: true })
    expect(res).toMatchObject({
      ok: true,
      provider: 'relay',
      vendor: 'custom',
      activeModel: 'auto/custom-astra',
      apiKey: 'relay-key',
      endpoint: 'https://gateway.example/v1',
      supportsVision: true,
      fallbackUsed: false,
      capabilityReason: '',
    })
  })

  it('falls back to dedicated vision model when global model lacks vision capability', async () => {
    const ctx = new Context()
    provideCredentials(ctx, { DEEPSEEK_API_KEY: 'ds-key', VISION_API_KEY: 'vis-key' })
    provideCatalog(ctx, {
      default: { provider: 'deepseek-official', model: 'deepseek-reasoner' },
      routableProviders: ['deepseek-official'],
      groups: [{ id: 'deepseek-official', models: [{ id: 'deepseek-reasoner' }] }],
    })
    vi.stubEnv('VISION_API_BASE', 'https://vision.gateway.local/v1')
    vi.stubEnv('VISION_MODEL', 'qwen2.5-vl-72b')

    const res = await resolveGlobalResearchLlm(ctx, { requiresVision: true })
    expect(res).toMatchObject({
      ok: true,
      code: 'OK',
      provider: 'vision',
      vendor: 'vision',
      activeModel: 'qwen2.5-vl-72b',
      apiKey: 'vis-key',
      endpoint: 'https://vision.gateway.local/v1',
      supportsVision: true,
      fallbackUsed: true,
      capabilityReason: 'GLOBAL_MODEL_NO_VISION',
      primarySelection: { provider: 'deepseek-official', model: 'deepseek-reasoner' },
    })
  })

  it('falls back to a configured vision-capable catalog/standard vendor when no dedicated vision key exists', async () => {
    const ctx = new Context()
    provideCredentials(ctx, { DEEPSEEK_API_KEY: 'ds-key', OPENAI_API_KEY: 'oa-key' })
    provideCatalog(ctx, {
      default: { provider: 'deepseek-official', model: 'deepseek-chat' },
      routableProviders: ['deepseek-official', 'openai'],
      groups: [
        { id: 'deepseek-official', models: [{ id: 'deepseek-chat' }] },
        { id: 'openai', models: [{ id: 'gpt-4o' }] },
      ],
    })

    const res = await resolveGlobalResearchLlm(ctx, { requiresVision: true })
    expect(res).toMatchObject({
      ok: true,
      provider: 'openai',
      vendor: 'openai',
      activeModel: 'gpt-4o',
      apiKey: 'oa-key',
      endpoint: 'https://api.openai.com/v1',
      supportsVision: true,
      fallbackUsed: true,
      capabilityReason: 'GLOBAL_MODEL_NO_VISION',
    })
  })

  it('returns structured NO_MODEL_CONFIGURED without fabricating models when unconfigured or lacking vision fallback', async () => {
    const emptyCtx = new Context()
    const noneRes = await resolveGlobalResearchLlm(emptyCtx, { requiresVision: false })
    expect(noneRes).toMatchObject({
      ok: false,
      code: 'NO_MODEL_CONFIGURED',
      degraded: true,
      apiKey: undefined,
      endpoint: '',
      activeModel: '',
      model: '',
      provider: '',
      vendor: 'none',
      supportsVision: false,
      fallbackUsed: false,
      capabilityReason: 'NO_MODEL_CONFIGURED',
    })
    expect(noneRes.guidanceZh).toBeTruthy()

    const textOnlyCtx = new Context()
    provideCredentials(textOnlyCtx, { DEEPSEEK_API_KEY: 'ds-only' })
    provideCatalog(textOnlyCtx, {
      default: { provider: 'deepseek-official', model: 'deepseek-chat' },
      routableProviders: ['deepseek-official'],
    })
    const noVisionRes = await resolveGlobalResearchLlm(textOnlyCtx, { requiresVision: true })
    expect(noVisionRes).toMatchObject({
      ok: false,
      code: 'NO_MODEL_CONFIGURED',
      degraded: true,
      activeModel: '',
      provider: '',
      fallbackUsed: false,
      capabilityReason: 'GLOBAL_MODEL_NO_VISION_NO_FALLBACK',
      primarySelection: { provider: 'deepseek-official', model: 'deepseek-chat' },
    })
    expect(noVisionRes.guidanceZh).toContain('deepseek-chat')
  })

  it('enforces atomic per-vendor binding and blocks cross-vendor apiKey/endpoint/model mixing', async () => {
    const ctx = new Context()
    provideCredentials(ctx, { DEEPSEEK_API_KEY: 'ds-key' })
    vi.stubEnv('OPENAI_BASE_URL', 'https://api.openai.com/v1')
    vi.stubEnv('VISION_API_BASE', 'https://vision.foreign.local/v1')
    vi.stubEnv('VISION_MODEL', 'gpt-4o')

    const textRes = await resolveGlobalResearchLlm(ctx, { requiresVision: false })
    expect(textRes).toMatchObject({
      ok: true,
      provider: 'deepseek',
      apiKey: 'ds-key',
      endpoint: 'https://api.deepseek.com/v1',
      activeModel: 'deepseek-chat',
    })

    const visionRes = await resolveGlobalResearchLlm(ctx, { requiresVision: true })
    expect(visionRes).toMatchObject({ ok: false, code: 'NO_MODEL_CONFIGURED', activeModel: '', provider: '' })

    const mismatchModel = await resolveGlobalResearchLlm(ctx, {
      requiresVision: false,
      globalSelection: { provider: 'deepseek-official', model: 'gpt-4o' },
    })
    expect(mismatchModel.endpoint).toBe('https://api.deepseek.com/v1')
    expect(mismatchModel.activeModel).toBe('deepseek-chat')
    expect(mismatchModel.diagnostics?.some(d => d.includes('cross_vendor_model_blocked'))).toBe(true)

    const mismatchEndpoint = await resolveGlobalResearchLlm(ctx, {
      requiresVision: false,
      globalSelection: { provider: 'deepseek-official', model: 'deepseek-chat' },
      globalEndpoint: 'https://api.openai.com/v1',
    })
    expect(mismatchEndpoint.endpoint).toBe('https://api.deepseek.com/v1')
    expect(mismatchEndpoint.diagnostics?.some(d => d.includes('cross_vendor_endpoint_blocked'))).toBe(true)

    // Dedicated VISION_API_KEY without its own endpoint must not steal DEEPSEEK_API_BASE or OPENAI_BASE_URL
    const visOnlyCtx = new Context()
    provideCredentials(visOnlyCtx, { VISION_API_KEY: 'vis-orphan-key' })
    vi.stubEnv('DEEPSEEK_API_BASE', 'https://api.deepseek.com/v1')
    vi.stubEnv('VISION_API_BASE', undefined)
    const orphanVis = await resolveGlobalResearchLlm(visOnlyCtx, { requiresVision: true })
    expect(orphanVis).toMatchObject({ ok: false, code: 'NO_MODEL_CONFIGURED', endpoint: '' })
  })

  it('handles catalog failures, unroutable defaults, AbortSignal, and keeps legacy resolveLiteratureLlmConfig intact', async () => {
    const ctx = new Context()
    provideCredentials(ctx, { OPENAI_API_KEY: 'oa-key' })
    ctx.provide('sessionController' as never, {
      modelCatalog: async () => { throw new Error('catalog offline') },
    } as never)

    const recovered = await resolveGlobalResearchLlm(ctx, { requiresVision: true })
    expect(recovered).toMatchObject({
      ok: true,
      provider: 'openai',
      activeModel: 'gpt-4o-mini',
      fallbackUsed: true,
      capabilityReason: 'GLOBAL_CATALOG_UNAVAILABLE',
    })
    expect(recovered.diagnostics?.some(d => d.includes('model_catalog_failed'))).toBe(true)

    const ac = new AbortController()
    ac.abort(new DOMException('Cancelled', 'AbortError'))
    await expect(resolveGlobalResearchLlm(ctx, { signal: ac.signal })).rejects.toThrow(/Cancelled|Aborted/)

    const legacy = await resolveLiteratureLlmConfig(ctx, { visionEndpoint: '', visionModel: 'deepseek-vl' })
    expect(legacy).toEqual({
      apiKey: 'oa-key',
      endpoint: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      source: 'openai',
    })
  })

  it('honors OPENAI_MODEL and VISION_BASE_URL on custom OpenAI-compatible gateways including deepseek-vl multimodal models', async () => {
    const ctx = new Context()
    vi.stubEnv('OPENAI_API_KEY', 'gw-key')
    vi.stubEnv('OPENAI_BASE_URL', 'https://gateway.example/v1')
    vi.stubEnv('OPENAI_MODEL', 'group/deepseek-vl')
    vi.stubEnv('VISION_API_KEY', 'gw-key')
    vi.stubEnv('VISION_BASE_URL', 'https://gateway.example/v1')
    vi.stubEnv('VISION_MODEL', 'group/deepseek-vl')

    const textRes = await resolveGlobalResearchLlm(ctx, { requiresVision: false })
    expect(textRes).toMatchObject({
      ok: true,
      endpoint: 'https://gateway.example/v1',
      activeModel: 'group/deepseek-vl',
      supportsVision: true,
    })

    const visionRes = await resolveGlobalResearchLlm(ctx, { requiresVision: true })
    expect(visionRes).toMatchObject({
      ok: true,
      endpoint: 'https://gateway.example/v1',
      activeModel: 'group/deepseek-vl',
      supportsVision: true,
    })
  })
})
