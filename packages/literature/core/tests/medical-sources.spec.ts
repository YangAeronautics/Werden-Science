import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import * as workspace from '@werden-science/dsh-workspace'
import * as agents from '@werden-science/dsh-agents'
import * as literature from '../src/index.ts'
import { lookupIdentifier, searchSources, sourceNames } from '../src/sources.ts'

describe('biomedical literature sources (europepmc & clinicaltrials)', () => {
  it('keeps default 5 sourceNames intact while supporting europepmc, clinicaltrials, PMCID, NCT lookup, and clean disposal', async () => {
    expect(sourceNames).toEqual(['openalex', 'crossref', 'arxiv', 'pubmed', 'dblp'])

    const fakeFetch: typeof fetch = async input => {
      const url = String(input)
      if (url.includes('europepmc/webservices/rest/search')) {
        if (url.includes('FAIL_EPMC')) return new Response('bad gateway', { status: 502 })
        return Response.json({
          resultList: {
            result: [
              {
                id: '39012345',
                source: 'MED',
                pmcid: 'PMC10987654',
                pmid: '39012345',
                doi: '10.1016/S0140-6736(24)00123-4',
                title: 'Childhood adversity and incident ADL disability across European cohorts',
                authorString: 'Smith J, Wang L.',
                pubYear: '2024',
              },
            ],
          },
        })
      }
      if (url.includes('clinicaltrials.gov/api/v2/studies/NCT01234567')) {
        return Response.json({
          protocolSection: {
            identificationModule: {
              nctId: 'NCT01234567',
              officialTitle: 'Longitudinal Multidomain Frailty Prevention Trial in Older Adults',
            },
            statusModule: { startDateStruct: { date: '2023-05' } },
            sponsorCollaboratorsModule: { leadSponsor: { name: 'National Institute on Aging' } },
          },
        })
      }
      if (url.includes('clinicaltrials.gov/api/v2/studies')) {
        return Response.json({
          studies: [
            {
              protocolSection: {
                identificationModule: {
                  nctId: 'NCT01234567',
                  briefTitle: 'Longitudinal Multidomain Frailty Prevention Trial',
                },
                statusModule: { startDateStruct: { date: '2023-05' } },
                sponsorCollaboratorsModule: { leadSponsor: { name: 'National Institute on Aging' } },
              },
            },
          ],
        })
      }
      return Response.json({})
    }

    const signal = new AbortController().signal
    const biomed = await searchSources('ADL disability frailty', signal, {
      fetch: fakeFetch,
      sources: ['europepmc', 'clinicaltrials'],
    })
    expect(biomed.degraded).toBe(false)
    expect(biomed.papers).toHaveLength(2)
    expect(biomed.papers[0]?.source).toBe('europepmc')
    expect(biomed.papers[0]?.sourceId).toBe('PMC10987654')
    expect(biomed.papers[1]?.source).toBe('clinicaltrials')
    expect(biomed.papers[1]?.sourceId).toBe('NCT01234567')

    // Degradation boundary when Europe PMC fails
    const degraded = await searchSources('FAIL_EPMC', signal, {
      fetch: fakeFetch,
      sources: ['europepmc'],
    })
    expect(degraded.degraded).toBe(true)
    expect(degraded.reason).toContain('europepmc')

    // Exact PMCID & NCT lookup
    const pmcHit = await lookupIdentifier('PMC10987654', signal, { fetch: fakeFetch })
    expect(pmcHit.paper?.source).toBe('europepmc')
    expect(pmcHit.paper?.doi).toBe('10.1016/S0140-6736(24)00123-4')

    const nctHit = await lookupIdentifier('NCT01234567', signal, { fetch: fakeFetch })
    expect(nctHit.paper?.source).toBe('clinicaltrials')
    expect(nctHit.paper?.sourceId).toBe('NCT01234567')

    // Verify plugin lifecycle mounts and disposes cleanly with imported NCT record
    const dataRoot = mkdtempSync(join(tmpdir(), 'werden-lit-med-'))
    const ctx = new Context()
    ctx.provide('sessionController', { create: async () => ({ sessionId: 's' }), prompt: async () => ({}), events: async () => ({ records: [] }), cancel: () => {} } as never)
    ctx.provide('workspaceRegistry', { resolveByPath: () => undefined } as never)
    ctx.provide('agents', { list: () => [], get: () => undefined } as never)
    const wsFiber = ctx.plugin(workspace, { dataRoot })
    await wsFiber.await()
    const agentsFiber = ctx.plugin(agents)
    await agentsFiber.await()
    const litFiber = ctx.plugin(literature)
    await litFiber.await()
    try {
      ctx.werdenWorkspace.upsertTopic({ id: 't-med', title: '老年失能队列', slug: 'aging', phase: 'surveying', updatedAt: 1 })
      const imported = ctx.werdenWorkspace.paperCatalog.import(nctHit.paper!, 't-med')
      expect(imported.source).toBe('clinicaltrials')
    } finally {
      await litFiber.dispose()
      await agentsFiber.dispose()
      await wsFiber.dispose()
      await ctx.fiber.dispose()
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })
})
