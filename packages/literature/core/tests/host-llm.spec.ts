import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { parseHostJsonObject, resolveHostModel, runHostLlm } from '../src/host-llm.ts'
import { installHostTestLlm, testHostCatalog } from './host-llm-test-helpers.ts'

const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52])

describe('DSH host-only literature model access', () => {
  it('resolves the default routable DSH model and calls ctx.llm.prepareCall with system and prompt', async () => {
    const ctx = new Context()
    try {
      const host = installHostTestLlm(ctx, { respond: () => 'host reply' })
      const resolved = await resolveHostModel(ctx, { requiresImage: false })
      expect(resolved).toMatchObject({
        ok: true,
        selection: {
          provider: 'deepseek',
          model: 'deepseek-chat',
          activeModel: 'deepseek/deepseek-chat',
          supportsImage: false,
        },
      })
      const reply = await runHostLlm({
        ctx,
        signal: new AbortController().signal,
        system: 'system prompt',
        prompt: 'hello host',
        purpose: 'test',
      })
      expect(reply).toMatchObject({
        ok: true,
        text: 'host reply',
        provider: 'deepseek',
        model: 'deepseek-chat',
        activeModel: 'deepseek/deepseek-chat',
        degraded: false,
        fallbackUsed: false,
      })
      expect(host.calls).toHaveLength(1)
      expect(host.calls[0]).toMatchObject({
        system: 'system prompt',
        promptText: 'hello host',
        imageCount: 0,
      })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('stores images through ctx.attachments.saveImage and passes an image block to an image-capable DSH model', async () => {
    const ctx = new Context()
    try {
      const host = installHostTestLlm(ctx, { respond: () => '{"captionZh":"图 1"}' })
      const reply = await runHostLlm({
        ctx,
        signal: new AbortController().signal,
        prompt: 'describe the figure',
        images: [{ data: pngBytes, name: 'fig1.png' }],
      })
      expect(reply.ok).toBe(true)
      expect(reply.model).toBe('deepseek-vl')
      expect(host.savedImages).toHaveLength(1)
      expect(host.savedImages[0]).toMatchObject({ mediaType: 'image/png', bytes: pngBytes.byteLength, name: 'fig1.png' })
      expect(host.calls).toHaveLength(1)
      expect(host.calls[0]).toMatchObject({ model: 'deepseek-vl', imageCount: 1 })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('explicitly reports image capability unavailable and directs the user to DSH settings', async () => {
    const ctx = new Context()
    try {
      const host = installHostTestLlm(ctx, { catalog: testHostCatalog({ imageModel: null }) })
      const reply = await runHostLlm({
        ctx,
        signal: new AbortController().signal,
        prompt: 'describe the figure',
        images: [{ data: pngBytes }],
      })
      expect(reply).toMatchObject({
        ok: false,
        reason: 'HOST_IMAGE_MODEL_UNAVAILABLE',
        capabilityReason: 'HOST_IMAGE_MODEL_UNAVAILABLE',
        degraded: true,
      })
      expect(reply.guidanceZh).toContain('DSH 设置')
      expect(host.calls).toHaveLength(0)
      expect(host.savedImages).toHaveLength(0)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('reports NO_MODEL_CONFIGURED when no host catalog or no llm runtime is present', async () => {
    const ctx = new Context()
    try {
      const resolved = await resolveHostModel(ctx, { requiresImage: false })
      expect(resolved.ok).toBe(false)
      expect(resolved.reason).toBe('NO_MODEL_CONFIGURED')
      expect(resolved.guidanceZh).toContain('DSH 设置')
      const reply = await runHostLlm({ ctx, signal: new AbortController().signal, prompt: 'hello' })
      expect(reply).toMatchObject({ ok: false, reason: 'NO_MODEL_CONFIGURED', degraded: true })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('parses fenced or raw JSON objects from host replies and rejects non-object replies', () => {
    expect(parseHostJsonObject('```json\n{"ok":true}\n```')).toEqual({ ok: true })
    expect(parseHostJsonObject('prefix {"value":2} suffix')).toEqual({ value: 2 })
    expect(parseHostJsonObject('not json')).toBeNull()
    expect(parseHostJsonObject('[1,2,3]')).toBeNull()
  })

  it('maps host finish failures to actionable guidance and prefers image selection when required', async () => {
    const ctx = new Context()
    try {
      const host = installHostTestLlm(ctx, {
        catalog: {
          default: { provider: 'p', model: 'text-only' },
          routableProviders: ['p'],
          groups: [{
            id: 'p',
            models: [{ id: 'text-only' }, { id: 'image-model', inputModalities: ['text', 'image'] }],
          }],
        },
        respond: () => ({ finishCode: 'ACCOUNT_SIGN_IN_REQUIRED' }),
      })
      const imageResolved = await resolveHostModel(ctx, { requiresImage: true })
      expect(imageResolved).toMatchObject({
        ok: true,
        selection: { provider: 'p', model: 'image-model', supportsImage: true },
      })
      const reply = await runHostLlm({ ctx, signal: new AbortController().signal, prompt: 'hello' })
      expect(reply).toMatchObject({ ok: false, reason: 'ACCOUNT_SIGN_IN_REQUIRED', degraded: true })
      expect(reply.guidanceZh).toContain('DSH 设置')
      expect(host.calls).toHaveLength(1)
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
