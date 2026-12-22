import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import * as workspace from '../src/index.ts'

const roots: string[] = []

function tempRoot(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  roots.push(dir)
  return dir
}

afterEach(() => {
  while (roots.length > 0) {
    const dir = roots.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('Facts v8 -> v9 schema migration and experimentV2 mount', () => {
  it('initializes a fresh v9 database with all V3 and V2+ tables and disposes cleanly', async () => {
    const root = tempRoot('werden-v9-fresh-')
    const dbPath = workspace.resolveSciencePath(root, 'database')
    const ctx = new Context()
    const fiber = ctx.plugin(workspace, { dataRoot: root })
    await fiber.await()

    expect(workspace.WORKSPACE_SCHEMA_VERSION).toBe(13)
    const ws = ctx.werdenWorkspace
    expect(ws.experimentV2).toBeInstanceOf(workspace.SqlExperimentV2Store)
    expect(ws.experimentV2.listMetricRegistry().length).toBeGreaterThanOrEqual(10)

    ws.upsertTopic({ id: 't-fresh', slug: 'fresh', title: 'Fresh v9', phase: 'surveying', updatedAt: 1 })
    const paper = ws.paperCatalog.import(
      {
        source: 'crossref',
        sourceId: 'fresh-1',
        title: 'Fresh V9 Method Paper',
        authors: ['Alice'],
        year: 2025,
        doi: '10.1000/fresh.1',
        arxiv: null,
        pmid: null,
        url: 'https://example.org/fresh-1',
      },
      't-fresh',
    )
    const method = ws.experimentV2.upsertMethod({
      paperId: paper.paperId,
      name: 'FreshNet',
      isProposed: true,
      archSummaryZh: '端到端多尺度编码解码网络',
      profileLevel: 'basic',
    })
    expect(ws.experimentV2.getMethod(method.methodId)?.name).toBe('FreshNet')

    await fiber.dispose()
    await ctx.fiber.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()

    const inspectDb = new DatabaseSync(dbPath, { readOnly: true })
    try {
      expect(inspectDb.prepare('PRAGMA user_version').get()?.user_version).toBe(workspace.WORKSPACE_SCHEMA_VERSION)
      const tableNames = new Set(
        (inspectDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(
          r => String(r.name),
        ),
      )
      for (const expectedTable of [
        'paper_metadata_ext',
        'custom_purpose_tags',
        'figure_analysis_history',
        'paper_figure_dialogues',
        'table_structures',
        'evidence',
        'exp_methods',
        'exp_runs',
        'exp_metrics',
        'metric_registry',
      ]) {
        expect(tableNames.has(expectedTable)).toBe(true)
      }
      expect(inspectDb.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      inspectDb.close()
    }

    // Reopen cleanly after dispose to prove writer lease is released
    const ctx2 = new Context()
    const fiber2 = ctx2.plugin(workspace, { dataRoot: root })
    await fiber2.await()
    expect(ctx2.werdenWorkspace.experimentV2.getMethod(method.methodId)?.name).toBe('FreshNet')
    await fiber2.dispose()
    await ctx2.fiber.dispose()
  })

  it('backs up a real v8 SQLite database to .v8.backup, preserves legacy rows as legacy_pending, and upgrades to v9', async () => {
    const root = tempRoot('werden-v8-to-v9-')
    const controlDir = join(root, '.werden')
    mkdirSync(controlDir, { recursive: true })
    const dbPath = workspace.resolveSciencePath(root, 'database')

    // Seed an authentic v8 database BEFORE V3 tables/columns existed
    const v8 = new DatabaseSync(dbPath)
    try {
      v8.exec(`
        PRAGMA journal_mode=WAL;
        PRAGMA foreign_keys=ON;
        CREATE TABLE topics (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, doc TEXT NOT NULL);
        CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, payload TEXT NOT NULL);
        CREATE TABLE paper (id TEXT PRIMARY KEY, body TEXT NOT NULL, weak TEXT);
        CREATE INDEX paper_weak ON paper(weak);
        CREATE TABLE alias (key TEXT PRIMARY KEY, id TEXT NOT NULL REFERENCES paper(id));
        CREATE TABLE membership (topic TEXT NOT NULL REFERENCES topics(id), id TEXT NOT NULL REFERENCES paper(id), PRIMARY KEY(topic, id));
        CREATE VIRTUAL TABLE paper_fts USING fts5(id UNINDEXED, terms, tokenize='trigram');
        CREATE TABLE parse_runs (id TEXT PRIMARY KEY, paper_id TEXT NOT NULL REFERENCES paper(id), quality TEXT NOT NULL, created_at INTEGER NOT NULL, doc TEXT NOT NULL);
        CREATE TABLE anchors (id TEXT PRIMARY KEY, paper_id TEXT NOT NULL REFERENCES paper(id), parse_id TEXT NOT NULL REFERENCES parse_runs(id), kind TEXT NOT NULL, page INTEGER, doc TEXT NOT NULL);
        CREATE TABLE materials (id TEXT PRIMARY KEY, paper_id TEXT NOT NULL REFERENCES paper(id), parse_id TEXT NOT NULL REFERENCES parse_runs(id), anchor_id TEXT NOT NULL REFERENCES anchors(id), kind TEXT NOT NULL, page INTEGER, doc TEXT NOT NULL);
        CREATE TABLE figure_assets (material_id TEXT PRIMARY KEY REFERENCES materials(id), paper_id TEXT NOT NULL REFERENCES paper(id), parse_id TEXT NOT NULL REFERENCES parse_runs(id), updated_at INTEGER NOT NULL, doc TEXT NOT NULL);
        CREATE TABLE glossary_terms (term_key TEXT PRIMARY KEY, canonical_term TEXT NOT NULL, search_text TEXT NOT NULL, updated_at INTEGER NOT NULL, doc TEXT NOT NULL);
        CREATE TABLE experiment_entries (entry_id TEXT PRIMARY KEY, paper_id TEXT NOT NULL REFERENCES paper(id), parse_id TEXT NOT NULL, sentence_id TEXT NOT NULL, task_domain TEXT NOT NULL, dataset TEXT NOT NULL, published_ym TEXT NOT NULL, updated_at INTEGER NOT NULL, doc TEXT NOT NULL);
        PRAGMA user_version = 8;
      `)

      v8.prepare('INSERT INTO topics VALUES (?, ?, ?)').run(
        'topic-legacy',
        'legacy-slam',
        JSON.stringify({ id: 'topic-legacy', slug: 'legacy-slam', title: 'Legacy SLAM', phase: 'surveying', updatedAt: 10 }),
      )
      v8.prepare('INSERT INTO events VALUES (42, ?, ?)').run('legacy-v8', '{}')

      const legacyPaper = {
        paperId: 'paper-legacy',
        source: 'arxiv',
        sourceId: '2401.00001',
        title: 'Legacy SLAM Paper',
        authors: ['Zhang'],
        year: 2024,
        doi: null,
        arxiv: '2401.00001',
        pmid: null,
        url: 'https://arxiv.org/abs/2401.00001',
        topicIds: ['topic-legacy'],
        sources: [{ source: 'arxiv', sourceId: '2401.00001', url: 'https://arxiv.org/abs/2401.00001' }],
      }
      v8.prepare('INSERT INTO paper VALUES (?, ?, ?)').run('paper-legacy', JSON.stringify(legacyPaper), null)
      v8.prepare('INSERT INTO alias VALUES (?, ?)').run('arxiv:2401.00001', 'paper-legacy')
      v8.prepare('INSERT INTO membership VALUES (?, ?)').run('topic-legacy', 'paper-legacy')
      v8.prepare('INSERT INTO paper_fts VALUES (?, ?)').run('paper-legacy', 'legacy slam paper zhang 2024')

      v8.prepare('INSERT INTO parse_runs VALUES (?, ?, ?, ?, ?)').run('parse-v8', 'paper-legacy', 'layout', 100, '{}')
      v8.prepare('INSERT INTO anchors VALUES (?, ?, ?, ?, ?, ?)').run('anc-v8', 'paper-legacy', 'parse-v8', 'image', 2, '{}')
      v8.prepare('INSERT INTO materials VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        'fig-legacy',
        'paper-legacy',
        'parse-v8',
        'anc-v8',
        'image',
        2,
        JSON.stringify({ materialId: 'fig-legacy', anchorId: 'anc-v8', paperId: 'paper-legacy', parseId: 'parse-v8', kind: 'image', page: 2, text: 'Fig. 1. Legacy pipeline.' }),
      )
      v8.prepare('INSERT INTO figure_assets VALUES (?, ?, ?, ?, ?)').run(
        'fig-legacy',
        'paper-legacy',
        'parse-v8',
        100,
        JSON.stringify({
          materialId: 'fig-legacy',
          anchorId: 'anc-v8',
          paperId: 'paper-legacy',
          parseId: 'parse-v8',
          kind: 'figure',
          title: 'Fig 1',
          caption: 'Fig. 1. Legacy pipeline.',
          summaryTagZh: '旧版架构图',
          paperType: 'method',
          figureTaxonomy: 'architecture',
          starred: true,
          manualTags: ['保留标签'],
          qaInsights: [],
          updatedAt: 100,
        }),
      )
      v8.prepare('INSERT INTO glossary_terms VALUES (?, ?, ?, ?, ?)').run(
        'slam',
        'SLAM',
        'slam 即时定位',
        100,
        JSON.stringify({
          termKey: 'slam',
          canonicalTerm: 'SLAM',
          aliases: [],
          zhShortTitle: '即时定位与建图',
          zhExplanation: '旧版术语条目。',
          sourceType: 'baidu_baike',
          baiduUrl: 'https://baike.baidu.com/item/SLAM',
          updatedAt: 100,
        }),
      )
      v8.prepare('INSERT INTO experiment_entries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        'exp-legacy',
        'paper-legacy',
        'parse-v8',
        'sent-1',
        '3D Reconstruction / SLAM',
        'Replica',
        '2024-01',
        100,
        JSON.stringify({
          entryId: 'exp-legacy',
          paperId: 'paper-legacy',
          paperTitle: 'Legacy SLAM Paper',
          parseId: 'parse-v8',
          sentenceId: 'sent-1',
          sentenceQuote: 'Achieves 32.1 dB PSNR on Replica.',
          page: 5,
          documentChecksum: 'abc',
          provenanceStatus: 'live',
          publishedYm: '2024-01',
          updatedAt: 100,
          taskDomain: '3D Reconstruction / SLAM',
          methodName: 'LegacySLAM',
          dataset: 'Replica',
          setting: 'main',
          metrics: [{ metricName: 'PSNR', value: 32.1, unit: 'dB', direction: 'higher_better' }],
          tags: [],
          conclusionZh: '旧实验记录。',
        }),
      )
    } finally {
      v8.close()
    }

    // Open with v9 workspace plugin -> triggers backup & migration
    const ctx = new Context()
    const fiber = ctx.plugin(workspace, { dataRoot: root })
    try {
      await fiber.await()
      const ws = ctx.werdenWorkspace

      // Verify .v8.backup exists and preserves original v8 schema without V3 columns
      const backupPath = `${dbPath}.v8.backup`
      expect(existsSync(backupPath)).toBe(true)
      const backupDb = new DatabaseSync(backupPath, { readOnly: true })
      try {
        expect(backupDb.prepare('PRAGMA user_version').get()?.user_version).toBe(8)
        const backupCols = (backupDb.prepare("SELECT name FROM pragma_table_info('figure_assets')").all() as { name: string }[]).map(
          r => String(r.name),
        )
        expect(backupCols).not.toContain('migration_status')
        expect(backupDb.prepare('SELECT COUNT(*) AS n FROM paper').get()?.n).toBe(1)
      } finally {
        backupDb.close()
      }

      // Verify preserved legacy rows & legacy_pending tagging
      const migratedPaper = ws.paperCatalog.get('paper-legacy')
      expect(migratedPaper?.title).toBe('Legacy SLAM Paper')
      expect(migratedPaper?.migrationStatus).toBe('legacy_pending')
      expect(ws.paperCatalog.listLegacyPending().map(p => p.paperId)).toEqual(['paper-legacy'])

      const migratedFig = ws.materialGallery.get('fig-legacy')
      expect(migratedFig?.starred).toBe(true)
      expect(migratedFig?.manualTags).toEqual(['保留标签'])
      expect(migratedFig?.summaryTitleZh).toBe('旧版架构图')
      expect(migratedFig?.migrationStatus).toBe('legacy_pending')
      expect(ws.materialGallery.listLegacyPending().map(f => f.materialId)).toEqual(['fig-legacy'])

      expect(ws.glossary.get('SLAM')?.zhShortTitle).toBe('即时定位与建图')
      expect(ws.experimentLibrary.list({ paperId: 'paper-legacy' })).toHaveLength(1)
      const expLegacy = ws.experimentV2.getLegacyMigrationSummary()
      expect(expLegacy.legacyEntryCount).toBe(1)
      expect(expLegacy.legacyPendingPaperIds).toContain('paper-legacy')
      expect(ws.latestEventSeq()).toBe(42)

      const manifest = JSON.parse(readFileSync(join(controlDir, 'manifest.json'), 'utf8')) as { schemaVersion: number }
      expect(manifest.schemaVersion).toBe(workspace.WORKSPACE_SCHEMA_VERSION)
    } finally {
      await fiber.dispose()
      await ctx.fiber.dispose()
    }

    // Reopen to confirm idempotent v9 startup and foreign key integrity
    const checkDb = new DatabaseSync(dbPath, { readOnly: true })
    try {
      expect(checkDb.prepare('PRAGMA user_version').get()?.user_version).toBe(workspace.WORKSPACE_SCHEMA_VERSION)
      expect(checkDb.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      checkDb.close()
    }
  })

  it('backs up a real v11 SQLite database to .v11.backup and upgrades cleanly to v12', async () => {
    const root = tempRoot('werden-v11-to-v12-')
    const controlDir = join(root, '.werden')
    mkdirSync(controlDir, { recursive: true })
    const dbPath = workspace.resolveSciencePath(root, 'database')

    const v11 = new DatabaseSync(dbPath)
    try {
      v11.exec(`
        PRAGMA journal_mode=WAL;
        PRAGMA foreign_keys=ON;
        CREATE TABLE topics (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, doc TEXT NOT NULL);
        CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, payload TEXT NOT NULL);
        CREATE TABLE paper (id TEXT PRIMARY KEY, body TEXT NOT NULL, weak TEXT);
        CREATE INDEX paper_weak ON paper(weak);
        CREATE TABLE alias (key TEXT PRIMARY KEY, id TEXT NOT NULL REFERENCES paper(id));
        CREATE TABLE membership (topic TEXT NOT NULL REFERENCES topics(id), id TEXT NOT NULL REFERENCES paper(id), PRIMARY KEY(topic, id));
        CREATE VIRTUAL TABLE paper_fts USING fts5(id UNINDEXED, terms, tokenize='trigram');
        PRAGMA user_version = 11;
      `)
      v11.prepare('INSERT INTO topics VALUES (?, ?, ?)').run(
        'topic-v11',
        'v11-topic',
        JSON.stringify({ id: 'topic-v11', slug: 'v11-topic', title: 'V11 Topic', phase: 'surveying', updatedAt: 11 }),
      )
    } finally {
      v11.close()
    }

    const ctx = new Context()
    const fiber = ctx.plugin(workspace, { dataRoot: root })
    try {
      await fiber.await()
      const backupPath = `${dbPath}.v11.backup`
      expect(existsSync(backupPath)).toBe(true)
      const backupDb = new DatabaseSync(backupPath, { readOnly: true })
      try {
        expect(backupDb.prepare('PRAGMA user_version').get()?.user_version).toBe(11)
      } finally {
        backupDb.close()
      }
      expect(ctx.werdenWorkspace.experimentV2.listMetricRegistry().length).toBeGreaterThanOrEqual(10)
    } finally {
      await fiber.dispose()
      await ctx.fiber.dispose()
    }

    const checkDb = new DatabaseSync(dbPath, { readOnly: true })
    try {
      expect(checkDb.prepare('PRAGMA user_version').get()?.user_version).toBe(workspace.WORKSPACE_SCHEMA_VERSION)
      expect(checkDb.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      checkDb.close()
    }
  })
})
