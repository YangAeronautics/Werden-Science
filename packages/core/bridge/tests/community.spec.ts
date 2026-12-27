import { createHash } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CommunityPluginPreviewStore, fetchCommunityPackage, searchCommunity, type CommunityItem } from '../src/community.ts'
import { ResourceError } from '../src/resources.ts'

const base = 'https://raw.githubusercontent.com/YangAeronautics/werden-science-community/main/'
// ZIP with only manifest.json containing {}. This layer checks transport, not manifest semantics.
const archive = Buffer.from('UEsDBBQAAAAIAFaFlF1Dv6ajCgAAAAIAAAANAAAAbWFuaWZlc3QuanNvbqquBQAAAP//AwBQSwECFAAUAAAACABWhZRdQ7+mowoAAAACAAAADQAAAAAAAAAAAAAAAAAAAAAAbWFuaWZlc3QuanNvblBLBQYAAAAAAQABADsAAAA1AAAAAAA=', 'base64')
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const item: CommunityItem = {
  kind: 'agent', id: 'community/example/reviewer', version: '1.0.0', name: '审稿分身', description: 'Evidence review',
  license: 'MIT', publisher: 'Example Lab', sha256: hash(archive), bytes: archive.length,
  path: 'packages/example/reviewer/1.0.0/agent.werden-agent.zip',
}
const registry = (...items: unknown[]) => Response.json({ schemaVersion: 2, items })
const network = vi.fn<typeof fetch>()
const signal = new AbortController().signal
const preview = (selection = item) => fetchCommunityPackage(selection.id, selection.version, selection.sha256, signal)

beforeEach(() => { vi.stubGlobal('fetch', network.mockReset()) })
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('filters locally, including multilingual labels, without sending queries or credentials', async () => {
  network.mockImplementation(async () => registry(item))
  for (const query of ['', '审稿', ' REVIEW ', 'example lab', 'MIT', item.id]) {
    await expect(searchCommunity(query, signal)).resolves.toEqual({ items: [item] })
  }
  await expect(searchCommunity('other', signal)).resolves.toEqual({ items: [] })
  for (const [url, options] of network.mock.calls) {
    expect(url).toBe(`${base}registry.json`)
    expect(options).toEqual({ credentials: 'omit', redirect: 'error', cache: 'no-store', signal: expect.any(AbortSignal) })
  }
})

it('returns the exact ZIP bytes only for the indexed version and digest', async () => {
  const other = { ...item, version: '1.0.1-rc.1', path: item.path.replace('1.0.0', '1.0.1-rc.1') }
  network.mockResolvedValueOnce(registry(other, item)).mockResolvedValueOnce(new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(archive.subarray(0, 3))
      controller.enqueue(archive.subarray(3))
      controller.close()
    },
  })))
  await expect(preview()).resolves.toEqual({ item, archiveBase64: archive.toString('base64') })
  expect(network.mock.calls.map(([url]) => url)).toEqual([`${base}registry.json`, base + item.path])
  expect(network.mock.calls[1]?.[1]).toMatchObject({ credentials: 'omit', redirect: 'error' })
})

it('rejects invalid inputs and previous cancellation before any network access', async () => {
  await expect(searchCommunity('x'.repeat(257), signal)).rejects.toMatchObject({ code: 'INVALID_ARGS' })
  for (const patch of [{ id: '../x' }, { version: 'latest' }, { sha256: '0'.repeat(63) }]) {
    await expect(preview({ ...item, ...patch })).rejects.toMatchObject({ code: 'INVALID_ARGS' })
  }
  const reason = new DOMException('closed', 'AbortError')
  await expect(searchCommunity('', AbortSignal.abort(reason))).rejects.toBe(reason)
  expect(network).not.toHaveBeenCalled()
})

it.each([
  { id: 'community/../reviewer', path: 'packages/../reviewer/1.0.0/agent.werden-agent.zip' },
  { id: 'community/example/%2e%2e' }, { version: '1.0.0/..' }, { sha256: 'g'.repeat(64) },
  { bytes: 0 }, { bytes: 2.5 }, { bytes: 1e9 }, { bytes: '123' }, { name: ' ' },
  { publisher: null }, { description: '\u202ehidden' }, { license: [] }, { status: 'pending' },
  { path: 'https://example.invalid/a.zip' }, { path: `${item.path}?x` }, { path: item.path.replace('example', 'other') },
  { path: item.path.replace('1.0.0', '1.0.1') }, { path: 'packages/example/reviewer/1.0.0/run.js' },
])('rejects invalid registry fields or noncanonical paths: %j', async patch => {
  network.mockResolvedValueOnce(registry({ ...item, ...patch }))
  await expect(preview()).rejects.toMatchObject({ code: 'COMMUNITY_INDEX_INVALID' })
  expect(network).toHaveBeenCalledTimes(1)
})

it('accepts legacy v1 agent indexes and v2 typed indexes including skill and plugin items', async () => {
  const legacy = { ...item } as Record<string, unknown>
  delete legacy.kind
  network.mockResolvedValueOnce(Response.json({ schemaVersion: 1, items: [legacy] }))
  await expect(searchCommunity('', signal)).resolves.toEqual({ items: [item] })
  const skillBytes = Buffer.from('PK\x03\x04skill')
  const pluginBytes = Buffer.from(JSON.stringify({ schemaVersion: 'werden-plugin.v1' }))
  const skill: CommunityItem = { kind: 'skill', id: 'community/example/evidence-check', version: '1.0.0', name: '证据核验', description: '核对证据', license: 'MIT', publisher: 'Example Lab', sha256: hash(skillBytes), bytes: skillBytes.length, path: 'packages/example/evidence-check/1.0.0/skill.werden-skill.zip' }
  const plugin: CommunityItem = { kind: 'plugin', id: 'community/example/exporter', version: '1.0.0', name: '导出插件', description: 'Export plugin manifest', license: 'MIT', publisher: 'Example Lab', sha256: hash(pluginBytes), bytes: pluginBytes.length, path: 'packages/example/exporter/1.0.0/plugin.werden-plugin.json' }
  network.mockResolvedValueOnce(registry(item, skill, plugin)).mockResolvedValueOnce(registry(item, skill, plugin))
  await expect(searchCommunity('', signal)).resolves.toEqual({ items: [item, skill, plugin] })
  await expect(searchCommunity('', signal, 'skill')).resolves.toEqual({ items: [skill] })
  network.mockResolvedValueOnce(registry(skill)).mockResolvedValueOnce(new Response(skillBytes))
  await expect(fetchCommunityPackage(skill.id, skill.version, skill.sha256, signal, 'skill')).resolves.toEqual({ item: skill, archiveBase64: skillBytes.toString('base64') })
  network.mockResolvedValueOnce(registry(skill))
  await expect(fetchCommunityPackage(skill.id, skill.version, skill.sha256, signal, 'agent')).rejects.toMatchObject({ code: 'COMMUNITY_KIND_MISMATCH' })
  network.mockResolvedValueOnce(registry(plugin)).mockResolvedValueOnce(new Response(pluginBytes))
  await expect(fetchCommunityPackage(plugin.id, plugin.version, plugin.sha256, signal, 'plugin')).resolves.toEqual({ item: plugin, archiveBase64: pluginBytes.toString('base64') })
})

const calcManifest = {
  schemaVersion: 'werden-plugin.v2', id: 'community/lab/calc', name: 'Calc', version: '1.0.0',
  publisher: { id: 'lab', displayName: 'Lab' }, license: 'MIT', description: 'Pinned calculator bundle',
  compatibility: { dsh: '>=0.2.2-rc.5 <0.3.0-0' },
  source: { type: 'npm', package: '@lab/calc', url: 'https://www.npmjs.com/package/@lab/calc' },
  permissions: { network: 'none', subprocess: false, credentials: [] }, provenance: { source: 'local' },
  runtime: 'dsh-bundle', install: { packageName: '@lab/calc', spec: '@lab/calc@1.0.0' },
  tools: ['calc_eval', 'calc_convert', 'calc_date'], setup: { credentials: [] },
}
const calcV1 = {
  schemaVersion: 'werden-plugin.v1', id: 'community/lab/calc', name: 'Calc', version: '1.0.0',
  publisher: { id: 'lab', displayName: 'Lab' }, license: 'MIT', description: 'Pinned calculator bundle',
  compatibility: { dsh: '>=0.2.2-rc.5 <0.3.0-0' },
  source: { type: 'npm', package: '@lab/calc', url: 'https://www.npmjs.com/package/@lab/calc' },
  permissions: { network: 'none', subprocess: false, credentials: [] }, provenance: { source: 'local' },
}
function pluginItem(manifest: object, extras: Partial<CommunityItem> = {}): { bytes: Buffer; item: CommunityItem } {
  const bytes = Buffer.from(JSON.stringify(manifest))
  return {
    bytes,
    item: {
      kind: 'plugin', id: 'community/lab/calc', version: '1.0.0', name: 'Calc', description: 'Pinned calculator bundle',
      license: 'MIT', publisher: 'Lab', sha256: hash(bytes), bytes: bytes.length,
      path: 'packages/lab/calc/1.0.0/plugin.werden-plugin.json', ...extras,
    },
  }
}

it('downloads community plugin manifests for both v1 and v2 after index, size and digest checks', async () => {
  const v1 = pluginItem(calcV1)
  const v2 = pluginItem(calcManifest)
  network.mockResolvedValueOnce(registry(v1.item)).mockResolvedValueOnce(new Response(v1.bytes))
  await expect(fetchCommunityPackage(v1.item.id, v1.item.version, v1.item.sha256, signal, 'plugin')).resolves.toEqual({ item: v1.item, archiveBase64: v1.bytes.toString('base64') })
  network.mockResolvedValueOnce(registry(v2.item)).mockResolvedValueOnce(new Response(v2.bytes))
  await expect(fetchCommunityPackage(v2.item.id, v2.item.version, v2.item.sha256, signal, 'plugin')).resolves.toEqual({ item: v2.item, archiveBase64: v2.bytes.toString('base64') })
})

it('rejects plugin digest mismatch, oversized JSON and unsupported manifest versions', async () => {
  const v2 = pluginItem(calcManifest)
  const tampered = Buffer.from(v2.bytes)
  tampered[tampered.length - 2] = 0x20
  network.mockResolvedValueOnce(registry(v2.item)).mockResolvedValueOnce(new Response(tampered))
  await expect(fetchCommunityPackage(v2.item.id, v2.item.version, v2.item.sha256, signal, 'plugin')).rejects.toMatchObject({ code: 'COMMUNITY_INTEGRITY' })
  const oversized = pluginItem({ ...calcManifest, description: 'x'.repeat(33 * 1024) })
  network.mockResolvedValueOnce(registry(oversized.item)).mockResolvedValueOnce(new Response(oversized.bytes))
  await expect(fetchCommunityPackage(oversized.item.id, oversized.item.version, oversized.item.sha256, signal, 'plugin')).rejects.toMatchObject({ code: 'COMMUNITY_SIZE_LIMIT' })
  const unsupported = pluginItem({ schemaVersion: 'werden-plugin.v3' })
  network.mockResolvedValueOnce(registry(unsupported.item)).mockResolvedValueOnce(new Response(unsupported.bytes))
  await expect(fetchCommunityPackage(unsupported.item.id, unsupported.item.version, unsupported.item.sha256, signal, 'plugin')).rejects.toMatchObject({ code: 'COMMUNITY_INTEGRITY', message: '插件清单版本不受支持' })
})

it('returns a normalized v2 preview with a one-time confirm ticket and keeps v1 display-only', async () => {
  const store = new CommunityPluginPreviewStore()
  const v2 = pluginItem(calcManifest)
  network.mockResolvedValueOnce(registry(v2.item)).mockResolvedValueOnce(new Response(v2.bytes))
  const preview = await store.preview(v2.item.id, v2.item.version, v2.item.sha256, signal)
  expect(preview).toMatchObject({ canConfirm: true, canInstall: true, sha256: v2.item.sha256, manifest: { install: calcManifest.install } })
  expect(preview.previewToken).toBeTruthy()
  expect(store.consume(preview.previewToken)).toMatchObject({ id: v2.item.id, spec: '@lab/calc@1.0.0', sha256: v2.item.sha256, tools: calcManifest.tools })
  expect(() => store.consume(preview.previewToken)).toThrow(expect.objectContaining({ status: 410, code: 'IMPORT_PREVIEW_EXPIRED' }))
  const v1 = pluginItem(calcV1)
  network.mockResolvedValueOnce(registry(v1.item)).mockResolvedValueOnce(new Response(v1.bytes))
  const display = await store.preview(v1.item.id, v1.item.version, v1.item.sha256, signal)
  expect(display).toMatchObject({ canConfirm: true, canInstall: false })
  expect(display.previewToken).toBeUndefined()
  store.clear()
})

it('rejects community preview of an unpinned v2 manifest and does not issue a ticket for secrets', async () => {
  const store = new CommunityPluginPreviewStore()
  const unpinned = pluginItem({ ...calcManifest, install: { packageName: '@lab/calc', spec: '@lab/calc@^1.0.0' } })
  network.mockResolvedValueOnce(registry(unpinned.item)).mockResolvedValueOnce(new Response(unpinned.bytes))
  await expect(store.preview(unpinned.item.id, unpinned.item.version, unpinned.item.sha256, signal))
    .rejects.toMatchObject({ status: 422, code: 'INVALID_PLUGIN_MANIFEST' })
  const secret = pluginItem({ ...calcManifest, description: 'sk-test-12345678901234567890' })
  network.mockResolvedValueOnce(registry(secret.item)).mockResolvedValueOnce(new Response(secret.bytes))
  const blocked = await store.preview(secret.item.id, secret.item.version, secret.item.sha256, signal)
  expect(blocked).toMatchObject({ canConfirm: false, canInstall: false })
  expect(blocked.previewToken).toBeUndefined()
  store.clear()
})

it('rejects v2 entries missing kind or with kind-incompatible paths', async () => {
  const missing = { ...item } as Record<string, unknown>; delete missing.kind
  for (const bad of [missing, { ...item, kind: 'skill' }, { ...item, kind: 'plugin' }]) {
    network.mockResolvedValueOnce(registry(bad))
    await expect(searchCommunity('', signal)).rejects.toMatchObject({ code: 'COMMUNITY_INDEX_INVALID' })
  }
})

it('fails closed on malformed JSON, invalid UTF-8, schema drift or ambiguous versions', async () => {
  for (const response of [new Response('{'), new Response(Uint8Array.of(255)), Response.json({ schemaVersion: 3, items: [] }),
    Response.json({ schemaVersion: 2, items: {} }), registry(item, { ...item, sha256: '1'.repeat(64) }), registry(item, null)]) {
    network.mockResolvedValueOnce(response)
    await expect(searchCommunity('', signal)).rejects.toMatchObject({ code: 'COMMUNITY_INDEX_INVALID' })
  }
})

it('revalidates the selection against a fresh registry and never downloads removed or replaced files', async () => {
  network.mockResolvedValueOnce(registry(item)).mockResolvedValueOnce(registry())
    .mockResolvedValueOnce(registry({ ...item, sha256: '0'.repeat(64) }))
  await searchCommunity('', signal)
  await expect(preview()).rejects.toMatchObject({ code: 'COMMUNITY_NOT_FOUND' })
  await expect(preview()).rejects.toMatchObject({ code: 'COMMUNITY_CHANGED' })
  expect(network.mock.calls.map(([url]) => url)).toEqual(Array(3).fill(`${base}registry.json`))
})

it('rejects truncation, same-size corruption, and a correctly hashed non-ZIP', async () => {
  const changed = Buffer.from(archive)
  changed[10] = 0
  const nonZip = Buffer.alloc(archive.length, 65)
  for (const [data, selection] of [[archive.subarray(1), item], [changed, item], [nonZip, { ...item, sha256: hash(nonZip) }]] as const) {
    network.mockResolvedValueOnce(registry(selection)).mockResolvedValueOnce(new Response(data))
    await expect(preview(selection)).rejects.toMatchObject({ code: 'COMMUNITY_INTEGRITY' })
  }
})

it('cancels on excessive declared size or actual streamed bytes even with a false length', async () => {
  for (const kind of ['header', 'index', 'archive']) {
    const cancel = vi.fn()
    const body = new ReadableStream({
      start(controller) {
        if (kind === 'header') return
        controller.enqueue(kind === 'archive' ? archive : new Uint8Array(1024 * 1024))
        controller.enqueue(Uint8Array.of(0))
      }, cancel,
    })
    if (kind === 'archive') network.mockResolvedValueOnce(registry(item))
    network.mockResolvedValueOnce(new Response(body, { headers: { 'content-length': kind === 'header' ? '1000000000' : '1' } }))
    await expect(preview()).rejects.toMatchObject({ code: 'COMMUNITY_SIZE_LIMIT' })
    expect(cancel).toHaveBeenCalledOnce()
    expect(body.locked).toBe(false)
  }
})

it('rejects redirects, partial responses and network failures without exposing remote details', async () => {
  const redirected = registry(item)
  Object.defineProperty(redirected, 'redirected', { value: true })
  const other = registry(item)
  Object.defineProperty(other, 'url', { value: 'https://example.invalid/registry.json' })
  for (const response of [Response.redirect('https://example.invalid'), redirected, other, new Response('partial', { status: 206 })]) {
    network.mockResolvedValueOnce(response)
    await expect(preview()).rejects.toMatchObject({ code: 'COMMUNITY_UNAVAILABLE' })
  }
  const failure = new TypeError('private network detail')
  network.mockRejectedValueOnce(failure)
  const error = await preview().catch((cause: Error) => cause)
  expect(error).toBeInstanceOf(ResourceError)
  expect(error).toMatchObject({ code: 'COMMUNITY_UNAVAILABLE', cause: failure, message: expect.not.stringContaining('private') })
})

it('bounds the body read as well as connection time and releases its timer', async () => {
  vi.useFakeTimers()
  const cancel = vi.fn()
  network.mockResolvedValueOnce(new Response(new ReadableStream({ cancel })))
  const result = expect(searchCommunity('', signal)).rejects.toMatchObject({ status: 504, code: 'COMMUNITY_TIMEOUT' })
  await vi.advanceTimersByTimeAsync(10_000)
  await result
  expect(cancel).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('propagates lifetime abort on fiber disposal, cancelling and unlocking an in-flight archive', async () => {
  const ctx = new Context()
  const lifetime = new AbortController()
  ctx.effect(() => () => lifetime.abort())
  const started = Promise.withResolvers<void>()
  const cancel = vi.fn()
  const body = new ReadableStream({ pull() { started.resolve() }, cancel }, { highWaterMark: 0 })
  network.mockResolvedValueOnce(registry(item)).mockResolvedValueOnce(new Response(body))
  const pending = fetchCommunityPackage(item.id, item.version, item.sha256, lifetime.signal)
  const result = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  await started.promise
  await ctx.fiber.dispose()
  await result
  expect(network.mock.calls[1]?.[1]?.signal?.aborted).toBe(true)
  expect(cancel).toHaveBeenCalledOnce()
  expect(body.locked).toBe(false)
})
