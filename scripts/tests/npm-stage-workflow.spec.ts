import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../..')
const workflowPath = resolve(root, '.github/workflows/npm-stage.yml')
const source = readFileSync(workflowPath, 'utf8')

interface Step {
  uses?: string
  run?: string
  if?: string
  with?: Record<string, unknown>
}

interface Workflow {
  on?: {
    workflow_dispatch?: {
      inputs?: Record<string, { type?: string; required?: boolean; default?: unknown; options?: string[] }>
    }
  }
  permissions?: Record<string, string>
  jobs?: {
    stage?: {
      if?: string
      permissions?: Record<string, string>
      steps?: Step[]
    }
  }
}

const workflow = load(source) as Workflow
const job = workflow.jobs?.stage
const steps = job?.steps ?? []
const runSteps = steps.filter(step => step.run).map(step => step.run as string)
const runs = runSteps.join('\n')

function stepByName(name: string): Step | undefined {
  return steps.find(step => step.uses?.includes(name))
}

describe('npm staging trusted-publishing workflow', () => {
  it('is manually dispatchable with a safe dry-run default and both dist-tag channels', () => {
    const inputs = workflow.on?.workflow_dispatch?.inputs ?? {}
    expect(inputs.dry_run?.type).toBe('boolean')
    expect(inputs.dry_run?.default).toBe(true)
    expect(inputs.channel?.options).toEqual(['next', 'latest'])
    expect(inputs.version?.required).toBe(true)
    expect(inputs.dsh_version?.required).toBe(true)
    expect(job?.if).toBe("github.ref == 'refs/heads/main'")
  })

  it('grants only the OIDC and repository-read permissions needed by the job', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' })
    expect(job?.permissions).toEqual({ contents: 'read', 'id-token': 'write' })
    expect(source).not.toContain('secrets.NPM_TOKEN')
    expect(source).not.toContain('secrets.NODE_AUTH_TOKEN')
  })

  it('uses pnpm 11 for native OIDC staging and never directly publishes', () => {
    expect(stepByName('pnpm/action-setup')?.with?.version).toBe('11.18.0')
    expect(stepByName('actions/setup-node')?.with?.['node-version']).toBe('24')
    expect(runs).toContain('pnpm run gate')
    expect(runs).toContain('pnpm run release:check -- --dsh "$DSH_TARGET"')
    expect(runs).toContain('pnpm run release:pack -- --dsh "$DSH_TARGET"')
    expect(runs).toContain('pnpm -r stage publish --access public --tag "$CHANNEL"')
    expect(runs).not.toContain('pnpm -r publish')
    expect(runs).not.toContain('npm publish')
  })

  it('stages only after the maintainer-facing approval gate and after all release checks', () => {
    const stageIndex = runSteps.findIndex(run => run.includes('pnpm -r stage publish'))
    const gateIndex = runSteps.findIndex(run => run.includes('pnpm run gate'))
    const packIndex = runSteps.findIndex(run => run.includes('pnpm run release:pack'))
    expect(gateIndex).toBeGreaterThanOrEqual(0)
    expect(packIndex).toBeGreaterThan(gateIndex)
    expect(stageIndex).toBeGreaterThan(packIndex)
    const stageStep = steps.find(step => step.run?.includes('pnpm -r stage publish'))
    expect(stageStep?.if).toBe('inputs.dry_run != true')
    expect(source).toContain('maintainer must approve with 2FA')
    expect(source).toContain('This workflow did not approve or publicly publish any version.')
  })

  it('supports staging an ephemeral Next version and requires main to match for stable', () => {
    const nextBump = steps.find(step => step.if === "inputs.channel == 'next'")
    const stableCheck = steps.find(step => step.if === "inputs.channel == 'latest'")
    expect(nextBump?.run).toContain('node scripts/release-version.mjs bump --version "$VERSION" --write')
    expect(stableCheck?.run).toContain('stable staging requires main at $VERSION')
  })
})
