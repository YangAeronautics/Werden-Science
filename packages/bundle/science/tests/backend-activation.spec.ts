import { readFileSync } from 'node:fs'
import { DEFAULT_SCHEMA, Type, load } from 'js-yaml'
import { describe, expect, it } from 'vitest'
import { createBackendHarness, type BackendPluginId } from './backend-harness.ts'

const backendPlugins: readonly BackendPluginId[] = ['literature', 'ideation', 'experiment', 'manuscript', 'figure-studio']
const backendPackages: Readonly<Record<BackendPluginId, string>> = {
  literature: '@werden-science/dsh-literature',
  ideation: '@werden-science/dsh-ideation',
  experiment: '@werden-science/dsh-experiment',
  manuscript: '@werden-science/dsh-manuscript',
  'figure-studio': '@werden-science/dsh-figure-studio',
}

describe('science backend activation and optional-plugin degradation', () => {
  it('keeps every backend component active in the generated static bundle patch', () => {
    const schema = DEFAULT_SCHEMA.extend([
      new Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: text => text }),
    ])
    const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n')
    const rows = (load(patch, { schema }) as { insert: Array<{ id: string; name?: string; disabled?: boolean }> }[])
      .flatMap(operation => operation.insert)
    for (const plugin of backendPlugins) {
      const row = rows.find(candidate => candidate.name === backendPackages[plugin])
      expect(row, `${plugin} is missing from cordis.patch.yml`).toBeDefined()
      expect(row?.disabled, `${plugin} must be active in cordis.patch.yml`).not.toBe(true)
    }
  })

  it('activates all real backend plugins together and exposes role-scoped capabilities', async () => {
    const host = await createBackendHarness()
    try {
      expect(host.activePlugins).toEqual(backendPlugins)
      expect(host.domainIds()).toEqual(expect.arrayContaining([
        'werden-literature',
        'werden-ideation',
        'werden-ideation-referee',
        'werden-experiment',
        'werden-audit-referee',
        'werden-manuscript',
        'werden-manuscript-audit',
        'werden-figures',
        'werden-experiment-figures',
      ]))

      expect(host.toolNamesFor('werden-ideation')).toEqual(expect.arrayContaining([
        'werden_idea_upsert_candidates',
        'werden_idea_commit_winners',
      ]))
      expect(host.toolNamesFor('werden-ideation')).not.toContain('werden_idea_referee_submit')
      const ideationReview = host.toolNamesFor('werden-ideation-referee')
      expect(ideationReview).toContain('werden_idea_referee_submit')
      expect(ideationReview).not.toContain('werden_idea_upsert_candidates')
      expect(ideationReview).not.toContain('werden_idea_commit_winners')

      expect(host.toolNamesFor('werden-experiment')).toEqual(expect.arrayContaining([
        'werden_dataset_register',
        'werden_experiment_lock_protocol',
        'werden_experiment_record_run',
        'werden_experiment_register_result_table',
        'werden_experiment_upsert_claim',
        'werden_plot_scaffold',
      ]))
      expect(host.toolNamesFor('werden-experiment')).not.toContain('werden_audit_submit_report')
      expect(host.toolNamesFor('werden-audit-referee')).toEqual(expect.arrayContaining([
        'werden_audit_submit_report',
        'werden_manuscript_check_evidence_map',
      ]))
      expect(host.toolNamesFor('werden-manuscript')).toEqual(expect.arrayContaining([
        'werden_manuscript_sync_storyboard',
        'werden_manuscript_check_evidence_map',
        'werden_manuscript_resolve_meaning_diffs',
        'werden_manuscript_rebuttal_spawn',
      ]))
      expect(host.toolNamesFor('werden-figures')).toContain('werden_plot_scaffold')

      const author = host.activatePreset('werden-ideation', 'topic-activation')
      const idea = await host.ctx.werdenWorkspace.createObject('idea', author.topicId, { title: 'Activation contract' })
      const candidates = Array.from({ length: 10 }, (_, index) => ({
        id: `I${index}`,
        title: `Candidate ${index}`,
        lens: ['problem_vs_solution', 'abstraction_ladder', 'tension_hunting', 'cross_pollination', 'what_changed', 'failure_boundary', 'simplicity_test', 'stakeholder_rotation', 'compose_decompose', 'two_sentence_test'][index],
        originMode: 'problem_first',
        ifThenDraft: `If intervention ${index} changes then outcome ${index} changes`,
        summary: `Distinct mechanism ${index}`,
        status: 'raw',
      }))
      await expect(host.callTool('werden-ideation', 'werden_idea_upsert_candidates', {
        objectId: idea.id,
        expectedDraftRevision: idea.draftRevision,
        goal: 'Test activation and trusted turn provenance',
        candidates,
      }, { sessionId: author.sessionId })).resolves.toMatchObject({ stage: 'diverging', candidateCount: 10 })

      const reviewer = host.activatePreset('werden-audit-referee', 'topic-activation')
      expect(reviewer.parentSessionId).toBeTruthy()
      expect(host.ctx.werdenWorkspace.getBinding(reviewer.sessionId)).toMatchObject({
        presetId: 'werden-audit-referee',
        state: 'active',
        parentSessionId: reviewer.parentSessionId,
      })
      expect(host.ctx.werdenWorkspace.getBinding(reviewer.parentSessionId!)).toMatchObject({
        presetId: 'werden-experiment',
        state: 'active',
      })

      // Execute a real, non-provisioning tool through the same ToolRunContext path used by E2E.
      await expect(host.callTool('werden-figures', 'werden_tavotto_status', {})).resolves.toMatchObject({
        state: expect.any(String),
      })
    } finally {
      await host.dispose()
    }
  })

  it.each(backendPlugins)('keeps unrelated domains usable when %s is disabled', async disabledPlugin => {
    const host = await createBackendHarness({ disabledPlugins: [disabledPlugin] })
    try {
      expect(host.activePlugins).not.toContain(disabledPlugin)
      expect(host.domainIds()).not.toContain(domainFor(disabledPlugin))
      const literatureEnabled = disabledPlugin !== 'literature'
      const ideationEnabled = disabledPlugin !== 'ideation'
      const experimentEnabled = disabledPlugin !== 'experiment'
      const manuscriptEnabled = disabledPlugin !== 'manuscript'
      const figuresEnabled = disabledPlugin !== 'figure-studio'

      // A missing author plugin leaves its pinned preset/session available but contributes no tools.
      for (const [plugin, preset] of [
        ['ideation', 'werden-ideation'],
        ['experiment', 'werden-experiment'],
        ['manuscript', 'werden-manuscript'],
      ] as const) {
        const session = host.activatePreset(preset, `topic-${disabledPlugin}`)
        expect(host.ctx.werdenWorkspace.getBinding(session.sessionId)).toMatchObject({ state: 'active', presetId: preset })
        if (disabledPlugin === plugin) {
          const names = host.toolNamesFor(preset)
          if (plugin === 'ideation') expect(names).not.toContain('werden_idea_upsert_candidates')
          if (plugin === 'experiment') expect(names).not.toContain('werden_experiment_lock_protocol')
          if (plugin === 'manuscript') expect(names).not.toContain('werden_manuscript_sync_storyboard')
        }
      }

      if (literatureEnabled) {
        expect(host.domainIds()).toContain('werden-literature')
        expect(host.toolNamesFor('werden-literature')).toContain('werden_survey_card_upsert')
      } else {
        expect(() => host.toolsFor('werden-literature')).toThrow(expect.objectContaining({ code: 'SPECIALIST_DISABLED' }))
      }

      if (ideationEnabled) expect(host.toolNamesFor('werden-ideation')).toContain('werden_idea_upsert_candidates')
      else expect(host.domainIds()).not.toContain('werden-ideation-referee')

      if (experimentEnabled) expect(host.toolNamesFor('werden-experiment')).toContain('werden_experiment_lock_protocol')
      else expect(host.toolNamesFor('werden-audit-referee')).not.toContain('werden_audit_submit_report')

      if (manuscriptEnabled) expect(host.toolNamesFor('werden-manuscript')).toContain('werden_manuscript_check_evidence_map')
      else expect(host.toolNamesFor('werden-audit-referee')).not.toContain('werden_manuscript_check_evidence_map')

      if (figuresEnabled) {
        expect(host.toolNamesFor('werden-figures')).toContain('werden_plot_scaffold')
        if (experimentEnabled) expect(host.toolNamesFor('werden-experiment')).toContain('werden_plot_scaffold')
      } else {
        expect(host.toolNamesFor('werden-figures')).not.toContain('werden_plot_scaffold')
        expect(host.toolNamesFor('werden-figures')).not.toContain('werden_tavotto_status')
        expect(host.toolNamesFor('werden-experiment')).not.toContain('werden_plot_scaffold')
      }

      // Audit remains available through either independent addon, without leaking the disabled side.
      const auditTools = host.toolNamesFor('werden-audit-referee')
      if (!experimentEnabled && manuscriptEnabled) expect(auditTools).toContain('werden_manuscript_check_evidence_map')
      if (experimentEnabled && !manuscriptEnabled) expect(auditTools).toContain('werden_audit_submit_report')
    } finally {
      await host.dispose()
    }
  })
})

function domainFor(plugin: BackendPluginId): string {
  switch (plugin) {
    case 'literature': return 'werden-literature'
    case 'ideation': return 'werden-ideation'
    case 'experiment': return 'werden-experiment'
    case 'manuscript': return 'werden-manuscript'
    case 'figure-studio': return 'werden-figures'
  }
}
