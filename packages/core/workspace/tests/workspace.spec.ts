import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { Context, FiberState } from '@deepseek-ai/cordis'
import { describe, expect, expectTypeOf, it } from 'vitest'
import * as workspacePlugin from '../src/index.ts'

// An absolute data root that is valid on every platform.
const DATA_ROOT = resolve(tmpdir(), 'ScienceVault')

describe('@werden-science/dsh-workspace', () => {
  it('resolves unified single-folder layout paths and validates topic slugs', () => {
    expect(workspacePlugin.resolveSciencePath(DATA_ROOT, 'libraryPapers')).toBe(join(DATA_ROOT, 'library', 'papers'))
    for (const [key, path] of Object.entries({libraryBlobs:'library/.blobs', libraryInbox:'library/inbox', librarySources:'library/sources', librarySourcePapers:'library/sources/papers', libraryUploads:'library/sources/uploads', libraryDerived:'library/derived', digupIndex:'.werden/indexes/digup'}) as [workspacePlugin.ScienceLayoutKey, string][]) {
      expect(workspacePlugin.resolveSciencePath(DATA_ROOT, key)).toBe(join(DATA_ROOT, path))
    }
    expect(workspacePlugin.resolveSciencePath(DATA_ROOT, 'graph')).toBe(join(DATA_ROOT, '.werden', 'graph'))
    expect(workspacePlugin.resolveTopicDeliverablesDir(DATA_ROOT, 'graph-rag-survey')).toBe(
      join(DATA_ROOT, 'topics', 'graph-rag-survey'),
    )
    expect(isAbsolute(workspacePlugin.resolveSciencePath('relative-vault', 'schedules'))).toBe(true)
    expect(() => workspacePlugin.resolveSciencePath('   ', 'graph')).toThrow('non-empty')
    expect(() => workspacePlugin.resolveTopicDeliverablesDir(DATA_ROOT, 'Bad Slug!')).toThrow('Invalid topic slug')
    expectTypeOf<workspacePlugin.PaperImportProvider['importPapers']>().toBeFunction()
  })

  it('supports intra-topic and cross-topic canvas edges, topic filtering, session binding, and clean dispose', async () => {
    const DATA_ROOT = mkdtempSync(join(tmpdir(), 'werden-graph-test-'))
    const ctx = new Context()
    const fiber = ctx.plugin(workspacePlugin, { dataRoot: DATA_ROOT })
    await fiber.await()
    expect(fiber.state).toBe(FiberState.ACTIVE)
    expect(ctx.werdenWorkspace.dataRoot).toBe(DATA_ROOT)
    expect(ctx.werdenWorkspace.pathFor('dossier')).toBe(join(DATA_ROOT, '.werden', 'dossier'))
    expect(ctx.werdenWorkspace.pathFor('insightsRoot')).toBe(join(DATA_ROOT, '.werden', 'insights'))
    expect(ctx.werdenWorkspace.topicDir('llm-reasoning')).toBe(join(DATA_ROOT, 'topics', 'llm-reasoning'))

    ctx.werdenWorkspace.upsertTopic({
      id: 't1',
      slug: 'llm-reasoning',
      title: 'LLM Reasoning',
      phase: 'surveying',
      updatedAt: 1,
    })
    ctx.werdenWorkspace.upsertTopic({
      id: 't2',
      slug: 'bio-agents',
      title: 'Bio Agents',
      phase: 'ideating',
      updatedAt: 2,
    })

    expect(() =>
      ctx.werdenWorkspace.upsertNode({
        id: 'n-bad',
        topicId: 'missing',
        kind: 'idea',
        title: 'Orphan',
        status: 'idle',
        artifactPaths: [],
        position: { x: 0, y: 0 },
        updatedAt: 1,
      }),
    ).toThrow('unknown topic')

    ctx.werdenWorkspace.upsertNode({
      id: 'n1',
      topicId: 't1',
      kind: 'literature',
      title: 'Chain-of-Thought Survey',
      status: 'completed',
      artifactPaths: ['library/papers/cot.pdf'],
      position: { x: 100, y: 100 },
      updatedAt: 3,
    })
    ctx.werdenWorkspace.upsertNode({
      id: 'n2',
      topicId: 't1',
      kind: 'idea',
      title: 'Self-Critique Hypothesis',
      status: 'running',
      activeClone: 'ideation',
      artifactPaths: [],
      position: { x: 320, y: 100 },
      updatedAt: 4,
    })
    ctx.werdenWorkspace.upsertNode({
      id: 'n3',
      topicId: 't2',
      kind: 'figure',
      title: 'Results Plot',
      status: 'idle',
      artifactPaths: [],
      position: { x: 100, y: 360 },
      updatedAt: 5,
    })

    const intraEdge = ctx.werdenWorkspace.upsertEdge({
      id: 'e1',
      fromNodeId: 'n1',
      toNodeId: 'n2',
      relation: 'evidences',
    })
    const crossEdge = ctx.werdenWorkspace.upsertEdge({
      id: 'e2',
      fromNodeId: 'n2',
      toNodeId: 'n3',
      relation: 'inspires',
    })

    expect(intraEdge.crossTopic).toBe(false)
    expect(crossEdge.crossTopic).toBe(true)
    expect(() =>
      ctx.werdenWorkspace.upsertEdge({ id: 'e-bad', fromNodeId: 'n1', toNodeId: 'missing', relation: 'cites' }),
    ).toThrow('missing node')

    expect(ctx.werdenWorkspace.snapshot().topics).toHaveLength(2)
    const t1View = ctx.werdenWorkspace.snapshot('t1')
    expect(t1View.topics).toHaveLength(1)
    expect(t1View.nodes).toHaveLength(2)
    expect(t1View.edges).toHaveLength(2)
    expect(ctx.werdenWorkspace.snapshot('t2').nodes[0]?.kind).toBe('figure')
    expect(ctx.werdenWorkspace.snapshot('unknown').topics).toEqual([])

    ctx.werdenWorkspace.bindSessionTopic('sess-1', 't1')
    expect(ctx.werdenWorkspace.topicOfSession('sess-1')?.slug).toBe('llm-reasoning')
    expect(ctx.werdenWorkspace.topicOfSession('sess-none')).toBeUndefined()
    expect(() => ctx.werdenWorkspace.bindSessionTopic('sess-2', 'missing')).toThrow('unknown topic')

    await fiber.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
    await ctx.fiber.dispose()
    rmSync(DATA_ROOT, { recursive: true, force: true })
  })
})
