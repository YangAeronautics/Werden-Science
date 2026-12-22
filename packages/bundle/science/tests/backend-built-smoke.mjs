/**
 * Built-artifact acceptance for the science backend.
 *
 * This helper intentionally imports only each package's emitted `lib/index.js` so the
 * release gate proves the same modules the host loads can activate together and degrade
 * independently. It is called from `runBuiltArtifactSmoke` in `scripts/dsh-gate.mjs`;
 * ordinary unit coverage lives in `backend-activation.spec.ts`.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const COMPONENTS = [
  { id: 'literature', dir: 'packages/literature/core', pkg: '@werden-science/dsh-literature', domains: ['werden-literature'] },
  { id: 'ideation', dir: 'packages/ideation/core', pkg: '@werden-science/dsh-ideation', domains: ['werden-ideation', 'werden-ideation-referee'] },
  { id: 'experiment', dir: 'packages/experiment/core', pkg: '@werden-science/dsh-experiment', domains: ['werden-experiment', 'werden-audit-referee'] },
  { id: 'manuscript', dir: 'packages/manuscript/core', pkg: '@werden-science/dsh-manuscript', domains: ['werden-manuscript', 'werden-manuscript-audit'] },
  { id: 'figure-studio', dir: 'packages/experiment/figure-studio', pkg: '@werden-science/dsh-figure-studio', domains: ['werden-figures', 'werden-experiment-figures'] },
]

const CONFIGS = {
  literature: { autoOrganize: false, importDirectory: '' },
  ideation: {},
  experiment: {},
  manuscript: {},
  'figure-studio': { autoProvision: false },
}

function domainNames(ctx) {
  return ctx.werdenAgents.listDomains().map(domain => domain.presetId)
}

function toolNames(ctx, presetId) {
  const spec = ctx.werdenWorkspace.agents.get(presetId)
  if (!spec) throw new Error(`unknown preset ${presetId}`)
  return ctx.werdenAgents.domainFor(spec).tools.map(tool => tool.name)
}

async function loadBuiltModules(rootDir) {
  const modules = new Map()
  for (const component of COMPONENTS) {
    const entry = join(rootDir, component.dir, 'lib/index.js')
    const module = await import(`${pathToFileURL(entry).href}?t=${Date.now()}`)
    if (typeof module.apply !== 'function') {
      throw new Error(`${component.pkg}: built entry has no named export apply()`)
    }
    modules.set(component.id, module)
  }
  return modules
}

async function scenario(rootDir, modules, disabled) {
  const { Context } = await import('@deepseek-ai/cordis')
  const workspace = await import(`${pathToFileURL(join(rootDir, 'packages/core/workspace/lib/index.js')).href}`)
  const agents = await import(`${pathToFileURL(join(rootDir, 'packages/core/agents/lib/index.js')).href}`)
  const ctx = new Context()
  const dataRoot = mkdtempSync(join(tmpdir(), 'werden-built-backend-'))
  try {
    ctx.provide('workspaceRegistry', { create: async () => ({ id: 'built-smoke' }) })
    ctx.provide('sessionController', {
      create: async request => request,
      prompt: async () => ({ ok: true }),
      cancel: async () => ({ ok: true }),
      state: async () => ({ running: false }),
      events: async () => ({ records: [], hasMore: false }),
      admit: async () => ({ kind: 'admitted' }),
    })
    ctx.provide('agents', { list: () => [] })
    await ctx.plugin(workspace, { dataRoot }).await()
    await ctx.plugin(agents).await()
    for (const component of COMPONENTS) {
      if (disabled.has(component.id)) continue
      await ctx.plugin(modules.get(component.id), CONFIGS[component.id]).await()
    }

    const activeDomains = domainNames(ctx)
    const supervisor = ctx.werdenWorkspace.agents.get('werden-supervisor')
    if (!supervisor) throw new Error('core supervisor preset disappeared')
    for (const component of COMPONENTS) {
      for (const domain of component.domains) {
        const present = activeDomains.includes(domain)
        if (disabled.has(component.id) && present) throw new Error(`${domain} must not activate when ${component.id} is disabled`)
        if (!disabled.has(component.id) && !present) throw new Error(`${domain} did not activate with ${component.id} enabled`)
      }
    }

    if (!disabled.has('ideation')) {
      const author = toolNames(ctx, 'werden-ideation')
      if (!author.includes('werden_idea_upsert_candidates')) throw new Error('ideation author tools missing')
      if (author.includes('werden_idea_referee_submit')) throw new Error('ideation author leaked referee tools')
    }
    if (!disabled.has('experiment')) {
      const experiment = toolNames(ctx, 'werden-experiment')
      for (const name of ['werden_dataset_register', 'werden_experiment_lock_protocol', 'werden_experiment_upsert_claim']) {
        if (!experiment.includes(name)) throw new Error(`experiment tool missing: ${name}`)
      }
      const audit = toolNames(ctx, 'werden-audit-referee')
      if (!audit.includes('werden_audit_submit_report')) throw new Error('audit referee submit tool missing')
      if (audit.includes('werden_experiment_lock_protocol')) throw new Error('audit referee leaked author tools')
      if (!disabled.has('figure-studio') && !experiment.includes('werden_plot_scaffold')) {
        throw new Error('experiment did not receive the figure addon')
      }
      if (disabled.has('figure-studio') && experiment.includes('werden_plot_scaffold')) {
        throw new Error('experiment kept figure tools while figure-studio is disabled')
      }
    }
    if (!disabled.has('manuscript')) {
      const manuscript = toolNames(ctx, 'werden-manuscript')
      for (const name of ['werden_manuscript_sync_storyboard', 'werden_manuscript_check_evidence_map']) {
        if (!manuscript.includes(name)) throw new Error(`manuscript tool missing: ${name}`)
      }
      const audit = toolNames(ctx, 'werden-audit-referee')
      if (!audit.includes('werden_manuscript_check_evidence_map')) throw new Error('audit referee missing manuscript evidence tool')
    } else {
      const audit = toolNames(ctx, 'werden-audit-referee')
      if (audit.includes('werden_manuscript_check_evidence_map')) throw new Error('audit referee kept manuscript tools while manuscript is disabled')
    }
    if (!disabled.has('figure-studio')) {
      const figures = toolNames(ctx, 'werden-figures')
      if (!figures.includes('werden_plot_scaffold')) throw new Error('figure tools missing')
    }
    if (!disabled.has('literature')) {
      const literature = toolNames(ctx, 'werden-literature')
      if (!literature.includes('werden_survey_card_upsert')) throw new Error('survey tools missing')
    }
  } finally {
    await ctx.fiber.dispose().catch(() => {})
    rmSync(dataRoot, { recursive: true, force: true })
  }
}

export async function runBackendBuiltArtifactSmoke(rootDir) {
  const errors = []
  let modules
  try {
    modules = await loadBuiltModules(rootDir)
  } catch (error) {
    return [`[backend-built-smoke] ${error instanceof Error ? error.message : String(error)}`]
  }
  const cases = [{ label: 'all enabled', disabled: new Set() }].concat(
    COMPONENTS.map(component => ({ label: `${component.id} disabled`, disabled: new Set([component.id]) })),
  )
  for (const testCase of cases) {
    try {
      await scenario(rootDir, modules, testCase.disabled)
    } catch (error) {
      errors.push(`[backend-built-smoke] ${testCase.label}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return errors
}
