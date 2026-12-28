import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { hostAuthenticatedUrl } from './host-web-auth.mjs'

/** Read-only evidence check: both the locator and the exact quote must be pinned to this parse. */
export function verifyLiveClaim(workspace, claim, paperId, parseId) {
  // InsightEvidence stores the anchor, not a duplicate parse ID. Resolve the immutable owner and recheck it is active.
  if (claim.stance !== 'support' || claim.sourceKind !== 'paper' || claim.paperId !== paperId || !claim.anchorId || !claim.excerpt?.trim()) return null
  if (!parseId || (claim.parseId !== undefined && claim.parseId !== parseId) || workspace.materialIngest.getSource(paperId)?.activeParseId !== parseId) return null
  const anchor = workspace.evidence.anchor(claim.anchorId)
  return anchor?.anchorId === claim.anchorId && anchor.paperId === paperId && anchor.parseId === parseId && anchor.text.includes(claim.excerpt) ? anchor.anchorId : null
}

// Only stable categories and counts leave the temporary workspace, never raw completions or provider messages.
const reasons = new Set(['KNOWLEDGE_DISABLED', 'KNOWLEDGE_LLM_UNAVAILABLE', 'KNOWLEDGE_OUTPUT_INVALID', 'KNOWLEDGE_LLM_FAILED',
  'KNOWLEDGE_PARSE_MISSING', 'KNOWLEDGE_EVIDENCE_INVALID', 'KNOWLEDGE_ANCHOR_INVALID', 'KNOWLEDGE_SECRET_DETECTED',
  'KNOWLEDGE_STORE_FAILED', 'KNOWLEDGE_COUNTER_CHECK_FAILED', 'KNOWLEDGE_OUTPUT_TRUNCATED', 'KNOWLEDGE_NO_VALID_INSIGHTS',
  'NO_ADAPTER', 'MISSING_CREDENTIAL', 'INVALID_CREDENTIAL', 'NO_CREDENTIAL_STORE', 'AUTH', 'RATE_LIMIT', 'QUOTA',
  'ACCOUNT_QUOTA', 'ACCOUNT_SIGN_IN_REQUIRED', 'ACCOUNT_TOKEN_INVALID', 'CONTEXT_WINDOW_EXCEEDED', 'UNKNOWN_MODEL',
  'MODEL_UNSUPPORTED', 'UNSUPPORTED_REASONING_EFFORT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'STREAM_CLOSED', 'EMPTY_RESPONSE'])
const safeReason = reason => reasons.has(reason) ? reason : 'UNCLASSIFIED'
export function checkDistillState(state, stats) {
  if (!state) return null
  const counts = { cards: stats.cardCount, pending: stats.undistilledCardCount, insights: stats.insightCount, created: state.insightsCreated }
  assert(state.status === 'done', `Live distillation failed: ${safeReason(state.reason)}; ${JSON.stringify(counts)}`)
  assert(counts.cards === 1 && counts.pending === 0 && counts.created > 0 && counts.created === counts.insights,
    `Expected the single-paper distillation to persist new insights; ${JSON.stringify(counts)}`)
  return counts
}

// The worker, immutable revision and on-disk manifest must agree. A readable
// fallback or a previous revision's output is not a successful precise parse.
export async function verifyPreciseParse(workspace, job, parse, pdfSha256, signal) {
  assert.equal(job.extractor, 'mineru-precise', 'Ingest did not use MinerU precise layout')
  const revision = workspace.evidence.parseForSource(parse.paperId, pdfSha256)
  assert.equal(revision?.parseId, parse.parseId, 'Source does not match the active parse revision')
  assert(!job.parseReason && !revision.parseReason, 'Ingest recorded a degraded parse')
  assert.equal(revision.extractor, job.extractor, 'Immutable extractor mismatch')
  const dir = join(workspace.pathFor('libraryDerived'), parse.paperId, 'parse', parse.parseId)
  const read = name => readFile(join(dir, name), { encoding: 'utf8', signal })
  const [manifestText, markdown, content, figures] = await Promise.all([
    read('manifest.json'), read('full.md'), read('content_list.json'), readdir(join(dir, 'figures'), { withFileTypes: true }),
  ])
  const manifest = JSON.parse(manifestText)
  assert(manifest.paperId === parse.paperId && manifest.parseId === parse.parseId && manifest.sourceSha256 === pdfSha256
    && manifest.quality === 'layout' && manifest.extractor === job.extractor && manifest.degraded === false && manifest.reason === null,
    'Missing or inconsistent precise parse manifest')
  const blocks = JSON.parse(content)
  assert(markdown.trim() && Array.isArray(blocks) && blocks.length > 0, 'Empty layout artifacts')
  return { parseReason: null, markdown: true, contentItems: blocks.length, figuresDirectory: true, figureFiles: figures.filter(file => file.isFile()).length }
}

// Optional two-model test: select only advertised routes on the isolated host's default provider (H52).
export function distinctKnowledgeModels(catalog, strongModel) {
  const { provider, model } = catalog.default
  const group = catalog.groups.find(row => row.id === provider && catalog.routableProviders.includes(provider))
  assert(group && model !== strongModel && [model, strongModel].every(id => group.models.some(row => row.id === id)),
    'Expected two distinct routable knowledge models in the isolated host catalog')
  return { knowledgeWeakModel: { provider, model }, knowledgeStrongModel: { provider, model: strongModel } }
}

export async function checkMineruIngest(ctx, load, pdfPath, documentTitle, mark) {
  const signal = AbortSignal.timeout(600_000)
  const bytes = await readFile(pdfPath, { signal })
  assert(bytes.subarray(0, 5).equals(Buffer.from('%PDF-')), 'Expected a public PDF input')
  assert(bytes.length <= 64 * 1024 * 1024, 'Smoke PDF must fit the normal import limit')
  const pdfSha256 = createHash('sha256').update(bytes).digest('hex')
  const workspace = ctx.werdenWorkspace
  const ingest = ctx.werdenIngest
  const importer = ctx.werdenPaperImport
  const { credentialRef } = await load('@deepseek-ai/dsh-credentials')
  const credential = await ctx.credentials?.describe(credentialRef('MINERU_API_KEY'))
  const credentialSource = ['env', 'file', 'project-env', 'user-env'].includes(credential?.source) ? credential.source : null
  mark('mineru-cloud-credential','INFO',{ configured:credential?.configured === true, source:credentialSource })
  assert(ingest && importer, 'Ingest and import services must be active in real DSH')
  const topicId = 'mineru-live-smoke'
  workspace.upsertTopic({ id: topicId, slug: topicId, title: 'MinerU public PDF acceptance', phase: 'surveying', updatedAt: Date.now() })
  const strongModel = process.env.WERDEN_SMOKE_KNOWLEDGE_STRONG_MODEL
  const models = strongModel ? distinctKnowledgeModels(await ctx.sessionController.modelCatalog(), strongModel) : null
  workspace.preferences.putPreferences({ ...models, mineruChannel: 'cloud', allowCloudUpload: true, autoIngest: true, domainKnowledgeAutoExtract: true,
    ...(process.env.WERDEN_SMOKE_DIGUP_EXE ? { digupCommand: process.env.WERDEN_SMOKE_DIGUP_EXE } : {}) })
  const result = await importer.importPapers({ topicId, files: [{ filename: 'public-smoke.pdf', title: documentTitle, pdfBase64: bytes.toString('base64') }] }, signal)
  const paperId = result.results[0]?.paperId
  assert(result.results[0]?.ok && paperId, 'The public PDF did not pass the normal import flow')
  async function until(fn) {
    while (true) {
      signal.throwIfAborted()
      const value = fn()
      if (value) return value
      await delay(500, undefined, { signal })
    }
  }
  const { parse, source, parsedJob } = await until(() => {
    const job = ingest.getStatus().jobs.find(row => row.sourceId === paperId)
    assert(!job || job.stage !== 'failed', `Paper ingest failed (${job?.errorCode ?? 'unknown code'})`)
    if (!job?.parseDone) return null
    if (job.parseReason) mark('mineru-cloud-fallback','INFO',{ extractor:job.extractor, reason:job.parseReason })
    const source = workspace.materialIngest.getSource(paperId)
    assert(source?.activeParseId, 'Completed parse has no active immutable revision')
    const parse = workspace.evidence.readParse(source.activeParseId)
    assert(parse?.blocks.length, 'MinerU response did not publish original evidence')
    assert.equal(parse.paperId, paperId)
    assert.equal(source.blobSha256, pdfSha256)
    return { parse, source, parsedJob: job }
  })
  const artifacts = await verifyPreciseParse(workspace, parsedJob, parse, pdfSha256, signal)
  assert.equal(parse.quality, 'layout')
  mark('mineru-cloud-parse','PASS',{ paperId, parseId: parse.parseId, sha256: pdfSha256, extractor: parsedJob.extractor, anchors:parse.blocks.length, ...artifacts })
  assert(source.activeParseId && parse.parseId === source.activeParseId)
  const retriever = ctx.werdenRetriever
  const modelStatus = await retriever?.status(signal)
  if (modelStatus?.tier === 'R1' || modelStatus?.tier === 'R2') {
    const job = await until(() => {
      const current = ingest.getStatus().jobs.find(row => row.sourceId === paperId)
      if (current?.stage === 'failed' || current?.stage === 'degraded') assert.fail(`Material indexing did not complete (${current.errorCode ?? current.stage})`)
      return current?.embedDone ? current : null
    })
    const materials = workspace.evidence.materialsForParse(parse.parseId).filter(item => item.paperId === paperId && item.text.trim())
    const candidate = materials.find(item => item.text.length >= 100) ?? materials[0]
    assert(candidate, 'The real parse has no source material to recall')
    const response = await retriever.search(candidate.text.slice(0, 500), materials.map(item => ({id: item.materialId, coverage: 0})), signal)
    assert.equal(response.degraded, false, 'Paper material recall degraded to lexical matching')
    assert(response.tier === 'R1' || response.tier === 'R2')
    const hit = response.hits.find(row => row.id === candidate.materialId && row.anchorId === candidate.anchorId)
    assert(hit, 'Did not recall the exact material and immutable anchor by vector only')
    const anchor = workspace.evidence.anchor(hit.anchorId)
    assert(anchor?.paperId === paperId && anchor.parseId === parse.parseId)
    mark('mineru-material-vector','PASS',{ paperId, parseId:parse.parseId, materialId:hit.id, anchorId:hit.anchorId, tier:response.tier, sourceIndexed: job.embedDone })
  } else mark('mineru-material-vector','EXTERNAL_REQUIRED','No verified local DigUp runtime for parsed material recall')
  if (!process.env.DEEPSEEK_API_KEY) {
    mark('mineru-insight','EXTERNAL_REQUIRED','Set dedicated WERDEN_SMOKE_API_KEY for actual condensation and distillation')
    mark('mineru-insight-vector','NOT_RUN','No live insight exists')
    return false
  }
  const accepted = await until(() => {
    const status = ingest.getStatus()
    const job = status.jobs.find(row => row.sourceId === paperId)
    assert(!job || job.stage !== 'failed', `Post-parse job failed (${job?.errorCode ?? 'unknown code'})`)
    if (!job?.condenseDone || status.running) return null
    assert(job.condenseStatus === 'done', `Live condensation failed: ${safeReason(job.condenseReason)}`)
    const state = workspace.knowledge.distillState(topicId)
    if (!state) return null
    const counts = checkDistillState(state, workspace.knowledge.stats(topicId))
    const card = workspace.knowledge.listCards({ topicId, limit: 1 })[0]
    assert(card?.paperId === paperId && card.parseId === parse.parseId && card.distilled, 'Wrong source card or revision')
    const drafts = workspace.knowledge.listInsights({ topicId })
    const strong = drafts[0]?.doc.modelId
    assert(card.modelId && strong && drafts.length === counts.created && drafts.every(row => row.doc.modelId === strong), 'Missing model provenance')
    if (models) {
      const id = route => `${route.provider}/${route.model}`
      assert(card.modelId === id(models.knowledgeWeakModel) && strong === id(models.knowledgeStrongModel), 'Unexpected knowledge model routing')
    }
    mark('mineru-distillation','PASS',{ ...counts, condenseStatus: job.condenseStatus, distillStatus: state.status,
      weakModel: card.modelId, strongModel: strong, cardAnchors: card.doc.anchorIds.length, threads: workspace.knowledge.listThreads(topicId).length })
    for (const insight of drafts) {
      if (insight.status !== 'draft' || insight.topicId !== topicId) continue
      const evidence = workspace.knowledge.listEvidence(insight.insightId)
      const anchorId = evidence.map(row => verifyLiveClaim(workspace, row, paperId, parse.parseId)).find(Boolean)
      if (anchorId) return { insight, anchorId }
    }
    assert.fail('Automatic distillation produced no draft with verifiable exact evidence from this active parse')
  })
  const { insight, anchorId } = accepted
  const anchor = workspace.evidence.anchor(anchorId)
  mark('mineru-insight','PASS',{ paperId, parseId: parse.parseId, insightId: insight.insightId, anchorId, page: anchor.page, kind: insight.kind,
    exactQuote:true, status:insight.status, counterEvidence: insight.doc.counterEvidenceStatus.state })
  // A parse alone cannot satisfy semantic acceptance if the retrieval plugin is absent.
  if (typeof retriever?.searchInsights !== 'function') {
    mark('mineru-insight-vector','NOT_RUN','The integrated retriever does not yet expose Insight vector search')
    return false
  }
  const health = await retriever.status(signal)
  if (health.tier !== 'R1' && health.tier !== 'R2') {
    mark('mineru-insight-vector','EXTERNAL_REQUIRED','A verified local DigUp embedder is required for semantic acceptance')
    return false
  }
  const query = insight.doc.statement
  assert(query?.trim(), 'Expected a substantive distilled Insight statement')
  // Query through the same authenticated route as the workbench, not a fixture or direct index read.
  const origin = ctx.webServer.getOrigin()
  const login = await fetch(hostAuthenticatedUrl(ctx, origin), { redirect: 'manual', signal })
  const cookie = login.headers.getSetCookie()[0]?.split(';')[0]
  assert(login.status === 303 && cookie, 'Isolated host did not issue owner credentials')
  const url = new URL('/werden/api/knowledge/insights', origin)
  url.search = new URLSearchParams({ topicId, q: query }).toString()
  const body = await fetch(url, { headers: { origin, cookie }, redirect: 'error', signal })
  assert.equal(body.status, 200, 'Owner Insight vector endpoint failed')
  const response = await body.json()
  assert.equal(response.degraded, false, 'Insight query may not degrade to lexical search')
  const hit = response?.hits?.find(row => row.kind === 'insight' && row.insightId === insight.insightId)
  assert(hit, 'Actual vector search did not return the distilled insight ID')
  assert(response.tier === 'R1' || response.tier === 'R2', 'Returned Insight came from degraded lexical fallback')
  assert.equal(hit.status, 'draft')
  assert(response.mode === 'semantic' && Number.isFinite(hit.score), 'Expected a scored semantic Insight match')
  assert(response.insights?.some(item => item.insightId === insight.insightId && item.topicId === topicId && item.revision === insight.revision), 'Wrong Insight topic or revision')
  const matchedEvidence = workspace.knowledge.listEvidence(insight.insightId).find(row => row.anchorId === hit.anchorId && verifyLiveClaim(workspace, row, paperId, parse.parseId))
  assert(matchedEvidence, 'Vector result lacked a verified immutable anchor from the same paper and parse')
  mark('mineru-insight-vector','PASS',{ paperId, parseId: parse.parseId, insightId:insight.insightId, anchorId: hit.anchorId, tier:response.tier, score:hit.score, exactQuote:true })
  return true
}
