// Run after pnpm run build, from the repo root. Uses the built npm entrypoints, a new
// data root, the production worker and real public endpoints. No school credentials.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '../packages/core/workspace/lib/index.js'
import { Orchestrator } from '../packages/core/agents/lib/index.js'
import * as literature from '../packages/literature/core/lib/index.js'
import * as scansci from '../packages/literature/scansci/lib/index.js'

const root = await mkdtemp(join(tmpdir(), 'werden-scansci-smoke-'))
const ctx = new Context()
const deadline = AbortSignal.timeout(240000)
try {
  await ctx.plugin(workspace, { dataRoot: root }).await()
  const ws = ctx.werdenWorkspace
  const agents = new Orchestrator(ws, {}) // No session dispatch in this smoke.
  ctx.provide('werdenAgents', agents)
  ctx.effect(() => () => agents.dispose())
  await ctx.plugin(literature, { autoOrganize: false }).await()
  const fiber = ctx.plugin(scansci, { ...scansci.Config({}), ...(process.env.SCANSCI_PYTHON ? { pythonCommand: process.env.SCANSCI_PYTHON } : {}) })
  await fiber.await()
  ws.upsertTopic({ id: 'smoke', slug: 'smoke', title: 'PDF smoke', phase: 'surveying', updatedAt: Date.now() })
  ws.bindSession({ sessionId: 'pdf-smoke', topicId: 'smoke', presetId: 'werden-literature', title: 'Download smoke' })
  const tools = () => agents.domainFor(ws.agents.get('werden-literature')).tools
  const tool = tools().find(t => t.name === 'werden_paper_download')
  assert.ok(tool, 'download tool must be visible to the literature preset')
  const run = args => tool.execute(args, { agent: { id: 'pdf-smoke' }, signal: deadline })
  const doi = '10.1371/journal.pone.0000308'
  const result = await run({ action: 'download', query: doi })
  assert.equal(result.status, 'available', JSON.stringify(result))
  const paper = result.downloads[0]
  const bytes = await readFile(join(ws.pathFor('librarySourcePapers'), paper.paperId, 'source.pdf'))
  assert.equal(bytes.length, paper.bytes)
  assert.ok(bytes.subarray(0, 1024).includes('%PDF-'))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), paper.sha256)
  const withExtras = await run({ action: 'download', paperId: paper.paperId, citations: true, attachments: true, markdown: true })
  assert.equal(withExtras.downloads[0]?.sha256, paper.sha256, JSON.stringify(withExtras))
  const artifacts = withExtras.downloads[0].artifacts
  for (const suffix of ['.bib', '.ris', '.enw', '.md', '.zip']) assert.ok(artifacts.some(p => p.endsWith(suffix)), JSON.stringify(withExtras))
  for (const path of artifacts) assert.ok((await readFile(join(ws.dataRoot, path))).length)
  let batch = await run({ action: 'batch', queries: [doi, '10.0000/werden-nonexistent-smoke'] })
  assert.ok(batch.jobId)
  while (['queued', 'running', 'pending'].includes(batch.status)) {
    await delay(250, undefined, { signal: deadline })
    batch = await run({ action: 'status', jobId: batch.jobId })
  }
  assert.equal(batch.total, 2, JSON.stringify(batch))
  assert.ok(batch.items.some(i => i.paperId === paper.paperId && i.bytes === bytes.length), JSON.stringify(batch))
  assert.ok(batch.items.some(i => !i.bytes && i.reason), JSON.stringify(batch))
  await fiber.dispose()
  assert.ok(!tools().some(t => t.name === tool.name))
  console.log(JSON.stringify({ doi, bytes: bytes.length, sha256: paper.sha256, artifacts, artifactReason: withExtras.reason, batch: batch.items.map(({status, bytes, reason}) => ({status, bytes, reason})), disabled: true }, null, 2))
} finally {
  await ctx.fiber.dispose()
  await rm(root, { recursive: true, force: true })
}
