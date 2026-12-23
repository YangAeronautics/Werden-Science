import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import * as plugin from '../src/index.ts'
import {
  ensureRoutableSessionModel,
  isClearDefaultModelRequest,
  parseModelSelectionInput,
  pickFallbackRoutableModel,
  readModelCatalog,
  readSessionModelSelection,
  saveDefaultModelSelection,
  selectSessionModel,
  type HostModelCatalog,
  type HostModelSelection,
} from '../src/models.ts'
import { ResourceError } from '../src/resources.ts'

const SAMPLE_CATALOG: HostModelCatalog = {
  default: { provider: 'relay', model: 'auto/gpt-6.2-astra' },
  routableProviders: ['deepseek-account', 'deepseek-official', 'beichen', 'relay'],
  groups: [
    {
      id: 'deepseek-official',
      name: 'DeepSeek',
      models: [
        { id: 'deepseek-chat', name: 'DeepSeek-Chat' },
        { id: 'deepseek-reasoner', name: 'DeepSeek-Reasoner' },
      ],
    },
    {
      id: 'deepseek-account',
      name: 'DeepSeek Account',
      models: [{ id: 'deepseek-reasoner', name: 'DeepSeek-Reasoner' }],
    },
    {
      id: 'beichen',
      name: 'beichen',
      models: [{ id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra' }],
    },
    {
      id: 'relay',
      name: 'Relay',
      models: [
        {
          id: 'auto/gpt-6.2-astra',
          name: 'GPT-6.2 Astra · routing group',
          reasoning: {
            efforts: [
              { id: 'low', name: 'Low' },
              { id: 'medium', name: 'Medium' },
              { id: 'high', name: 'High' },
              { id: 'xhigh', name: 'XHigh' },
            ],
          },
        },
      ],
    },
    {
      id: 'unroutable',
      name: 'Disabled Gateway',
      models: [{ id: 'ghost-model', name: 'Ghost' }],
    },
  ],
  failures: [{ id: 'broken-gw', name: 'Broken Gateway', message: '401 Unauthorized' }],
}

describe('bridge model helpers', () => {
  it('parses model selection payloads and normalizes default reasoning effort', () => {
    expect(parseModelSelectionInput({ provider: ' relay ', model: ' auto/gpt-6.2-astra ' })).toEqual({
      provider: 'relay',
      model: 'auto/gpt-6.2-astra',
    })
    expect(
      parseModelSelectionInput({ provider: 'relay', model: 'auto/gpt-6.2-astra', reasoningEffort: '' }),
    ).toEqual({
      provider: 'relay',
      model: 'auto/gpt-6.2-astra',
    })
    expect(
      parseModelSelectionInput({ provider: 'relay', model: 'auto/gpt-6.2-astra', reasoningEffort: ' high ' }),
    ).toEqual({
      provider: 'relay',
      model: 'auto/gpt-6.2-astra',
      reasoningEffort: 'high',
    })
    expect(() => parseModelSelectionInput({ provider: '', model: 'x' })).toThrowError(ResourceError)
    expect(() => parseModelSelectionInput({ provider: 'relay', model: 'x', reasoningEffort: '   ' })).toThrowError(
      ResourceError,
    )
  })

  it('reads session model selection across next, pending, lastUsed, and empty folds', async () => {
    const signal = new AbortController().signal
    expect(await readSessionModelSelection(undefined, 's1', signal)).toEqual({ selected: null })
    expect(
      await readSessionModelSelection(
        {
          projections: async () => ({
            kind: 'sequenced',
            values: { modelSelection: { next: null, lastUsed: null } },
          }),
        },
        's1',
        signal,
      ),
    ).toEqual({ selected: null })
    expect(
      await readSessionModelSelection(
        {
          projections: async () => ({
            kind: 'sequenced',
            values: {
              modelSelection: {
                pending: { provider: 'relay', model: 'auto/gpt-6.2-astra', reasoningEffort: 'high' },
                lastUsed: { provider: 'beichen', model: 'gpt-6.2-astra' },
              },
            },
          }),
        },
        's1',
        signal,
      ),
    ).toEqual({
      selected: { provider: 'relay', model: 'auto/gpt-6.2-astra', reasoningEffort: 'high' },
    })
  })

  it('maps host contention and model unavailability errors onto structured HTTP statuses', async () => {
    await expect(readModelCatalog(undefined)).rejects.toMatchObject({
      status: 503,
      code: 'MODEL_CATALOG_UNAVAILABLE',
    })
    await expect(selectSessionModel(undefined, 's1', { provider: 'relay', model: 'auto/gpt-6.2-astra' })).rejects.toMatchObject(
      {
        status: 503,
        code: 'MODEL_SELECTION_UNAVAILABLE',
      },
    )
    await expect(
      selectSessionModel(
        {
          selectModel: async () => {
            throw Object.assign(new Error('busy'), { code: 'session/writer-held' })
          },
        },
        's1',
        { provider: 'relay', model: 'auto/gpt-6.2-astra' },
      ),
    ).rejects.toMatchObject({ status: 409, code: 'SESSION_IN_USE' })
    await expect(
      selectSessionModel(
        {
          selectModel: async () => {
            throw Object.assign(new Error('missing model'), { code: 'session/model-unavailable' })
          },
        },
        's1',
        { provider: 'relay', model: 'auto/gpt-6.2-astra' },
      ),
    ).rejects.toMatchObject({ status: 422, code: 'MODEL_UNAVAILABLE' })
  })

  it('clears the fixed default without a catalog or a host write', async () => {
    const saveSelection = vi.fn(async () => undefined)
    // Clearing needs no catalog: a host without `modelCatalog` can still return to "follow".
    expect(await saveDefaultModelSelection(undefined, undefined, { selection: null })).toEqual({
      selected: null,
      following: true,
    })
    expect(
      await saveDefaultModelSelection({ modelCatalog: async () => SAMPLE_CATALOG }, { saveSelection }, { selection: null }),
    ).toEqual({ selected: null, following: true })
    expect(saveSelection).not.toHaveBeenCalled()
    expect(() => isClearDefaultModelRequest({ selection: 'unpinned' })).toThrowError(ResourceError)
    expect(() => isClearDefaultModelRequest({ selection: null, provider: 'relay' })).not.toThrow()
    // The legacy flat payload is not a clear request.
    expect(isClearDefaultModelRequest({ provider: 'relay', model: 'auto/gpt-6.2-astra' })).toBe(false)
  })

  it('validates default model selection against routable catalog groups and reasoning efforts', async () => {
    const saveSelection = vi.fn(async () => undefined)
    const host = { modelCatalog: async () => SAMPLE_CATALOG }

    await expect(
      saveDefaultModelSelection(host, { saveSelection }, { provider: 'unroutable', model: 'ghost-model' }),
    ).rejects.toMatchObject({ status: 422, code: 'MODEL_UNAVAILABLE' })

    await expect(
      saveDefaultModelSelection(
        host,
        { saveSelection },
        { provider: 'deepseek-official', model: 'deepseek-reasoner', reasoningEffort: 'high' },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_REASONING_EFFORT' })

    await expect(
      saveDefaultModelSelection(
        host,
        { saveSelection },
        { provider: 'relay', model: 'auto/gpt-6.2-astra', reasoningEffort: 'ultra' },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_REASONING_EFFORT' })

    const saved = await saveDefaultModelSelection(
      host,
      { saveSelection },
      { provider: 'relay', model: 'auto/gpt-6.2-astra', reasoningEffort: 'xhigh' },
    )
    expect(saved).toEqual({
      selected: { provider: 'relay', model: 'auto/gpt-6.2-astra', reasoningEffort: 'xhigh' },
    })
    expect(saveSelection).toHaveBeenCalledWith({
      provider: 'relay',
      model: 'auto/gpt-6.2-astra',
      reasoningEffort: 'xhigh',
    })
  })
})

async function createBridgeModelFixture(options: { catalogSource?: 'session' | 'modelController' | 'none' } = {}) {
  const catalogSource = options.catalogSource ?? 'session'
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`

  let activeSelection: HostModelSelection | null = null
  let defaultSelection: HostModelSelection = { ...SAMPLE_CATALOG.default }
  const activeBinding = {
    sessionId: 'mine',
    presetId: 'werden-supervisor',
    role: 'home',
    nodeId: null,
    topicId: null,
    parentSessionId: null,
    title: '小准 · 课题总控',
  }
  const archivedBinding = {
    ...activeBinding,
    sessionId: 'archived-session',
    archived: true,
  }

  const selectModel = vi.fn(async (req: HostModelSelection & { sessionId: string }) => {
    const selected: HostModelSelection = {
      provider: req.provider,
      model: req.model,
      ...(req.reasoningEffort ? { reasoningEffort: req.reasoningEffort } : {}),
    }
    activeSelection = selected
    defaultSelection = selected
    return { selected }
  })
  const saveSelection = vi.fn(async (next: HostModelSelection) => {
    defaultSelection = next
  })
  /** Mirrors the real `<UserScienceRoot>/.werden` preferences document for the pinned-model flag. */
  const preferences: Record<string, unknown> = { defaultModel: '' }
  const putPreferences = vi.fn((patch: Record<string, unknown>) => {
    Object.assign(preferences, patch)
    return { ...preferences }
  })
  const workspace = {
    preferences: { getPreferences: () => ({ ...preferences }), putPreferences },
    listBindings: (includeArchived = false) => (includeArchived ? [activeBinding, archivedBinding] : [activeBinding]),
    getBinding: (id: string, includeArchived = false) => {
      if (id === 'mine') return activeBinding
      if (id === 'archived-session' && includeArchived) return archivedBinding
      return undefined
    },
    snapshot: () => ({ nodes: [], edges: [], topics: [] }),
    listCustomPresets: () => [],
    latestEventSeq: () => 0,
    eventsSince: () => [],
  }

  ctx.provide('webServer' as never, {
    register: (route: { path: string; handler: typeof handler }) => {
      handler = route.handler
      return () => {
        handler = undefined
      }
    },
  } as never)
  ctx.provide('connection' as never, {
    fetch: { register: () => async () => {} },
    admit: (req: IncomingMessage) =>
      req.headers.cookie === 'owner'
        ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }
        : { rejection: 401 },
  } as never)
  ctx.provide('werdenWorkspace' as never, workspace as never)
  ctx.provide('werdenObjects' as never, { read: async () => '' } as never)
  ctx.provide('werdenAgents' as never, { listDomains: () => [] } as never)
  ctx.provide('agentDefaultModel' as never, {
    currentSelection: () => defaultSelection,
    saveSelection,
  } as never)
  const modelCatalog = vi.fn(async () => ({ ...SAMPLE_CATALOG, default: defaultSelection }))
  ctx.provide('sessionController' as never, {
    state: async () => ({ running: false }),
    events: async () => ({ records: [], hasMore: false }),
    ...(catalogSource === 'session' ? { modelCatalog } : {}),
    projections: async ({ sessionId }: { sessionId: string }) => ({
      kind: 'sequenced',
      values: {
        modelSelection: {
          next: sessionId === 'mine' ? activeSelection : { provider: 'beichen', model: 'gpt-6.2-astra' },
          lastUsed: null,
        },
      },
    }),
    selectModel,
  } as never)
  if (catalogSource === 'modelController') {
    ctx.provide('modelController' as never, { catalog: modelCatalog } as never)
  }

  const fiber = ctx.plugin(plugin)
  await fiber.await()

  const requestJson = (path: string, method = 'GET', body?: unknown, authenticated = true) =>
    fetch(base + path, {
      method,
      headers: {
        ...(authenticated ? { cookie: 'owner' } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })

  const close = async () => {
    await ctx.fiber.dispose()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }

  return { ctx, base, requestJson, selectModel, saveSelection, modelCatalog, preferences, putPreferences, close }
}

describe('werden-bridge HTTP model routes', () => {
  it('serves catalog, saves default and selects models via official ctx.modelController.catalog when sessionController has no modelCatalog', async () => {
    const f = await createBridgeModelFixture({ catalogSource: 'modelController' })
    try {
      expect(f.ctx.get('sessionController' as never)).not.toHaveProperty('modelCatalog')
      const res = await f.requestJson('models')
      expect(res.status).toBe(200)
      expect((await res.json()) as HostModelCatalog).toMatchObject({
        default: { provider: 'relay', model: 'auto/gpt-6.2-astra' },
      })
      expect(f.modelCatalog).toHaveBeenCalled()

      const saved = await f.requestJson('models/default', 'PUT', { provider: 'deepseek-account', model: 'deepseek-reasoner' })
      expect(saved.status).toBe(200)
      expect(f.saveSelection).toHaveBeenCalledWith({ provider: 'deepseek-account', model: 'deepseek-reasoner' })

      const selected = await f.requestJson('sessions/mine/model', 'POST', { provider: 'relay', model: 'auto/gpt-6.2-astra' })
      expect(selected.status).toBe(200)
      expect(await selected.json()).toEqual({ selected: { provider: 'relay', model: 'auto/gpt-6.2-astra' } })
      expect(f.selectModel).toHaveBeenCalledWith({ sessionId: 'mine', provider: 'relay', model: 'auto/gpt-6.2-astra' })
    } finally {
      await f.close()
    }
  })

  it('keeps 503 MODEL_CATALOG_UNAVAILABLE when neither sessionController nor modelController provides a catalog', async () => {
    const f = await createBridgeModelFixture({ catalogSource: 'none' })
    try {
      const res = await f.requestJson('models')
      expect(res.status).toBe(503)
      expect(await res.json()).toMatchObject({ code: 'MODEL_CATALOG_UNAVAILABLE' })
    } finally {
      await f.close()
    }
  })

  it('serves catalog, updates global default, switches session model, and cleans up on dispose', async () => {
    const f = await createBridgeModelFixture()
    try {
      expect((await f.requestJson('models', 'GET', undefined, false)).status).toBe(401)
      expect((await f.requestJson('models/default', 'PUT', { provider: 'relay', model: 'auto/gpt-6.2-astra' }, false)).status).toBe(401)
      expect((await f.requestJson('sessions/mine/model', 'GET', undefined, false)).status).toBe(401)

      const catalogRes = await f.requestJson('models')
      expect(catalogRes.status).toBe(200)
      const catalog = (await catalogRes.json()) as HostModelCatalog
      expect(catalog.default).toEqual({ provider: 'relay', model: 'auto/gpt-6.2-astra' })
      expect(catalog.groups.map(group => group.id)).toContain('deepseek-account')

      // Initial session has null modelSelection before any turn or explicit override
      expect(await (await f.requestJson('sessions/mine/model')).json()).toEqual({ selected: null })
      expect(await (await f.requestJson('sessions/mine')).json()).toMatchObject({
        binding: { sessionId: 'mine' },
        modelSelection: null,
      })

      // Updating global default on Home screen before opening a session
      const putDefault = await f.requestJson('models/default', 'PUT', {
        provider: 'deepseek-account',
        model: 'deepseek-reasoner',
      })
      expect(putDefault.status).toBe(200)
      expect(f.saveSelection).toHaveBeenCalledWith({
        provider: 'deepseek-account',
        model: 'deepseek-reasoner',
      })

      expect(await putDefault.json()).toEqual({ selected: { provider: 'deepseek-account', model: 'deepseek-reasoner' } })
      const canonical = 'deepseek-account/deepseek-reasoner'
      expect(await (await f.requestJson('preferences')).json()).toMatchObject({ defaultModel: canonical })
      // This ID also exists at deepseek-official; retain the provider in both stores.
      expect(await (await f.requestJson('models')).json()).toMatchObject({ default: { provider: 'deepseek-account', model: 'deepseek-reasoner' } })
      const unsupported = await f.requestJson('models/default', 'PUT', { provider: 'unroutable', model: 'ghost-model' })
      expect(unsupported.status).toBe(422)
      expect(f.saveSelection).toHaveBeenCalledTimes(1)
      expect(f.putPreferences).toHaveBeenCalledExactlyOnceWith({ defaultModel: canonical })

      // Selecting model + reasoning effort on active managed session
      const postModel = await f.requestJson('sessions/mine/model', 'POST', {
        provider: 'relay',
        model: 'auto/gpt-6.2-astra',
        reasoningEffort: 'high',
      })
      expect(postModel.status).toBe(200)
      expect(await postModel.json()).toEqual({
        selected: { provider: 'relay', model: 'auto/gpt-6.2-astra', reasoningEffort: 'high' },
      })
      expect(f.selectModel).toHaveBeenCalledWith({
        sessionId: 'mine',
        provider: 'relay',
        model: 'auto/gpt-6.2-astra',
        reasoningEffort: 'high',
      })
      expect(await (await f.requestJson('sessions/mine')).json()).toMatchObject({
        modelSelection: { provider: 'relay', model: 'auto/gpt-6.2-astra', reasoningEffort: 'high' },
      })

      // Resetting reasoning effort back to provider Default omits reasoningEffort
      const resetDefaultEffort = await f.requestJson('sessions/mine/model', 'POST', {
        provider: 'relay',
        model: 'auto/gpt-6.2-astra',
      })
      expect(await resetDefaultEffort.json()).toEqual({
        selected: { provider: 'relay', model: 'auto/gpt-6.2-astra' },
      })

      // Unmanaged and archived session guards
      expect((await f.requestJson('sessions/unmanaged/model')).status).toBe(404)
      expect((await f.requestJson('sessions/archived-session/model', 'POST', { provider: 'beichen', model: 'gpt-6.2-astra' })).status).toBe(
        404,
      )
      expect((await f.requestJson('sessions/archived-session/model?includeArchived=true')).status).toBe(200)

      // Dispose unregisters HTTP prefix cleanly
      await f.ctx.fiber.dispose()
      expect((await f.requestJson('models')).status).toBe(404)
    } finally {
      await f.close()
    }
  })

  it('pins and clears the default model, and only the server says which one is active', async () => {
    const f = await createBridgeModelFixture()
    try {
      // A fresh workspace follows the host: the catalog still resolves the host default for display.
      expect(f.preferences.defaultModel).toBe('')
      const following = (await (await f.requestJson('models')).json()) as HostModelCatalog & { defaultPinned: boolean }
      expect(following.defaultPinned).toBe(false)
      expect(following.default).toEqual({ provider: 'relay', model: 'auto/gpt-6.2-astra' })

      // Pinning writes both the host store and the preference.
      const pinned = await f.requestJson('models/default', 'PUT', { provider: 'deepseek-account', model: 'deepseek-reasoner' })
      expect(pinned.status).toBe(200)
      expect(await pinned.json()).toEqual({ selected: { provider: 'deepseek-account', model: 'deepseek-reasoner' } })
      expect(f.preferences.defaultModel).toBe('deepseek-account/deepseek-reasoner')
      const pinnedCatalog = (await (await f.requestJson('models')).json()) as HostModelCatalog & { defaultPinned: boolean }
      expect(pinnedCatalog.defaultPinned).toBe(true)

      // Clearing removes the pin; the answer states the new mode instead of echoing a selection.
      const cleared = await f.requestJson('models/default', 'PUT', { selection: null })
      expect(cleared.status).toBe(200)
      expect(await cleared.json()).toEqual({ selected: null, following: true })
      expect(f.preferences.defaultModel).toBe('')
      const clearedCatalog = (await (await f.requestJson('models')).json()) as HostModelCatalog & { defaultPinned: boolean }
      expect(clearedCatalog.defaultPinned).toBe(false)
      // The host store keeps the last written selection (no documented host clear call), so the
      // catalog default is still that model; only the pin flag changed.
      expect(clearedCatalog.default).toEqual({ provider: 'deepseek-account', model: 'deepseek-reasoner' })

      // Pinning again flips the flag back.
      expect((await f.requestJson('models/default', 'PUT', { provider: 'relay', model: 'auto/gpt-6.2-astra' })).status).toBe(200)
      expect(((await (await f.requestJson('models')).json()) as { defaultPinned: boolean }).defaultPinned).toBe(true)

      // A well-formed but unsupported clear marker is a client error, not a silent pin.
      const badMarker = await f.requestJson('models/default', 'PUT', { selection: 'follow' })
      expect(badMarker.status).toBe(400)
      expect(await badMarker.json()).toMatchObject({ code: 'INVALID_ARGS' })
      const badEffort = await f.requestJson('models/default', 'PUT', { provider: 'relay', model: 'auto/gpt-6.2-astra', reasoningEffort: 'ultra' })
      expect(badEffort.status).toBe(400)
      expect(await badEffort.json()).toMatchObject({ code: 'INVALID_REASONING_EFFORT' })
      expect(f.preferences.defaultModel).toBe('relay/auto/gpt-6.2-astra')
    } finally {
      await f.close()
    }
  })

  it('tests the exact catalog selection through the host LLM without saving or leaking output', async () => {
    const f = await createBridgeModelFixture()
    const selection = { provider: 'relay', model: 'auto/gpt-6.2-astra', reasoningEffort: 'high' }
    const confidentialOutput = 'provider-private response body'
    const config = { ...selection, maxTokens: 128, temperature: 0.4 }
    const stream = vi.fn(async function* () {
      yield { type: 'text-delta', text: confidentialOutput }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })
    const prepareCall = vi.fn(async () => ({ config, stream }))
    try {
      expect((await f.requestJson('models/test', 'POST', selection, false)).status).toBe(401)
      const unavailable = await f.requestJson('models/test', 'POST', selection)
      expect(unavailable.status).toBe(503)
      expect(await unavailable.json()).toMatchObject({ code: 'MODEL_TEST_UNAVAILABLE' })
      f.ctx.provide('llm' as never, { prepareCall } as never)
      expect((await f.requestJson('models/test', 'GET')).status).toBe(405)
      expect((await f.requestJson('models/test', 'POST', { ...selection, reasoningEffort: 'ultra' })).status).toBe(400)
      expect((await f.requestJson('models/test', 'POST', { provider: 'unroutable', model: 'ghost-model' })).status).toBe(422)
      expect(prepareCall).not.toHaveBeenCalled()

      const response = await f.requestJson('models/test', 'POST', selection)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ verified: true, degraded: false, reason: null, selection })
      expect(prepareCall).toHaveBeenCalledExactlyOnceWith({ ...selection, maxTokens: 128 }, expect.any(AbortSignal))
      expect(stream).toHaveBeenCalledExactlyOnceWith({
        ...config,
        signal: expect.any(AbortSignal),
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply with OK.' }] }],
      })
      stream.mockImplementationOnce(async function* () {
        yield { type: 'text-delta', text: confidentialOutput }
        yield { type: 'finish', reason: { kind: 'error', failure: { code: 'RATE_LIMIT', message: confidentialOutput } } }
      })
      expect(await (await f.requestJson('models/test', 'POST', selection)).json()).toEqual({ verified: false, degraded: true, reason: 'RATE_LIMIT' })
      stream.mockImplementationOnce(async function* () {
        yield { type: 'text-delta', text: '  ' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })
      expect(await (await f.requestJson('models/test', 'POST', selection)).json()).toEqual({ verified: false, degraded: true, reason: 'MODEL_EMPTY_RESPONSE' })
      stream.mockImplementationOnce(async function* () { yield { type: 'text-delta', text: confidentialOutput } })
      expect(await (await f.requestJson('models/test', 'POST', selection)).json()).toEqual({ verified: false, degraded: true, reason: 'MODEL_INCOMPLETE_RESPONSE' })
      stream.mockImplementationOnce(async function* () {
        yield { type: 'finish', reason: { kind: 'error', failure: { code: 'PRIVATE_PROVIDER_IDENTIFIER' } } }
      })
      expect(await (await f.requestJson('models/test', 'POST', selection)).json()).toEqual({ verified: false, degraded: true, reason: 'MODEL_TEST_FAILED' })
      prepareCall.mockRejectedValueOnce(new Error(confidentialOutput))
      expect(await (await f.requestJson('models/test', 'POST', selection)).json()).toEqual({ verified: false, degraded: true, reason: 'MODEL_TEST_FAILED' })
      expect(f.saveSelection).not.toHaveBeenCalled()
      expect(f.putPreferences).not.toHaveBeenCalled()
      expect(f.selectModel).not.toHaveBeenCalled()
      await f.ctx.fiber.dispose()
      expect((await f.requestJson('models/test', 'POST', selection)).status).toBe(404)
    } finally {
      await f.close()
    }
  })

  it('repairs unroutable placeholder modelSelection onto a ready non-cloud provider before prompting', async () => {
    const unroutableDefaultCatalog: HostModelCatalog = {
      default: { provider: 'deepseek-official', model: 'deepseek-flash' },
      routableProviders: ['werden-cloud', 'deepseek-account', 'relay'],
      groups: [
        { id: 'werden-cloud', name: 'Werden 云', models: [{ id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' }] },
        { id: 'deepseek-account', name: 'DeepSeek Account', models: [{ id: 'deepseek-flash', name: 'DeepSeek-Chat' }] },
        { id: 'relay', name: 'Relay', models: [{ id: 'auto/gpt-6.3-astra', name: 'GPT-6.3 Astra' }] },
      ],
      failures: [],
    }
    expect(pickFallbackRoutableModel(unroutableDefaultCatalog)).toEqual({
      provider: 'deepseek-account',
      model: 'deepseek-flash',
    })
    expect(pickFallbackRoutableModel(unroutableDefaultCatalog, 'relay/auto/gpt-6.3-astra')).toEqual({
      provider: 'relay',
      model: 'auto/gpt-6.3-astra',
    })

    const selectModel = vi.fn(async (req: HostModelSelection & { sessionId: string }) => ({
      selected: { provider: req.provider, model: req.model },
    }))
    let active: HostModelSelection = { provider: 'deepseek-official', model: 'deepseek-flash' }
    const host = {
      modelCatalog: async () => unroutableDefaultCatalog,
      projections: async () => ({
        kind: 'sequenced',
        values: { modelSelection: { next: active } },
      }),
      selectModel,
    }
    const signal = new AbortController().signal
    const repaired = await ensureRoutableSessionModel(host, 's-cold', undefined, signal)
    expect(repaired).toEqual({ provider: 'deepseek-account', model: 'deepseek-flash' })
    expect(selectModel).toHaveBeenCalledExactlyOnceWith({
      sessionId: 's-cold',
      provider: 'deepseek-account',
      model: 'deepseek-flash',
    })

    // Already routable selection is never overwritten
    selectModel.mockClear()
    active = { provider: 'relay', model: 'auto/gpt-6.3-astra' }
    expect(await ensureRoutableSessionModel(host, 's-cold', undefined, signal)).toBeNull()
    expect(selectModel).not.toHaveBeenCalled()
  })
})
