import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'
import { catalogTools } from '../src/catalog-tools.ts'
import { effectiveParseOptions } from '../src/parse-tools.ts'

it('ignores legacy MinerU channel preferences while applying live Python and vision settings', async () => {
  const root = mkdtempSync(join(tmpdir(), 'literature-live-prefs-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace

    // Retired MinerU selectors remain in storage for compatibility but never affect parsing.
    ws.preferences.putPreferences({
      localMineruCommand: '/obsolete/mineru',
      pythonCommand: '/opt/python/bin/python3',
      visionEndpoint: 'https://vision.example.org/v1',
      visionModel: 'vision-pro-2',
      mineruChannel: 'local',
      allowCloudUpload: false,
    })
    expect(effectiveParseOptions(ws, {}).allowCloudUpload).toBeUndefined()
    expect(effectiveParseOptions(ws, {})).not.toHaveProperty('localMineruCommand')
    expect(effectiveParseOptions(ws, {})).toMatchObject({
      pythonCommand: '/opt/python/bin/python3',
      visionEndpoint: 'https://vision.example.org/v1',
      visionModel: 'vision-pro-2',
    })
    ws.preferences.putPreferences({ mineruChannel: 'cloud', allowCloudUpload: false })
    expect(effectiveParseOptions(ws, {}).allowCloudUpload).toBeUndefined()
    expect(effectiveParseOptions(ws, {})).not.toHaveProperty('localMineruCommand')

    // 2. catalogTools dynamically applies scholarMailto and maxSearchResults on external search.
    ws.preferences.putPreferences({
      scholarMailto: 'alice@university.edu',
      maxSearchResults: 42,
    })
    const seenUrls: string[] = []
    const seenUserAgents: string[] = []
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      seenUrls.push(url)
      const ua = new Headers(init?.headers).get('user-agent') ?? ''
      seenUserAgents.push(ua)
      if (url.includes('arxiv.org')) {
        return new Response('<feed></feed>', { status: 200 })
      }
      if (url.includes('openalex.org')) {
        return new Response(JSON.stringify({ results: [] }), { status: 200 })
      }
      if (url.includes('crossref.org')) {
        return new Response(JSON.stringify({ message: { items: [] } }), { status: 200 })
      }
      if (url.includes('ncbi.nlm.nih.gov')) {
        return new Response(JSON.stringify({ esearchresult: { idlist: [] } }), { status: 200 })
      }
      return new Response(JSON.stringify({ result: { hits: { '@total': '0', hit: [] } } }), { status: 200 })
    }

    const topic = ws.upsertTopic({
      id: 'topic-live-prefs',
      slug: 'live-prefs',
      title: 'Live Settings Test',
      phase: 'literature',
      updatedAt: Date.now(),
    })
    ws.bindSession({
      sessionId: 'sess-lit-1',
      topicId: topic.id,
      presetId: 'werden-literature',
      title: '文献检索测试',
      state: 'active',
    })
    const tools = catalogTools(ws, { fetch: mockFetch, limit: 10 })
    const searchTool = tools.find(t => t.name === 'werden_paper_search_external')!
    await searchTool.execute(
      { query: 'hypersonic waverider' },
      { agent: { id: 'sess-lit-1' }, signal: new AbortController().signal } as never,
    )

    const openalexUrl = seenUrls.find(u => u.includes('api.openalex.org'))
    expect(openalexUrl).toContain('per-page=42')
    expect(openalexUrl).toContain('mailto=alice%40university.edu')
    expect(seenUrls.find(u => u.includes('api.crossref.org'))).toContain('rows=42')
    expect(seenUrls.find(u => u.includes('export.arxiv.org'))).toContain('max_results=42')
    expect(seenUserAgents.every(ua => ua.includes('mailto:alice@university.edu'))).toBe(true)
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
