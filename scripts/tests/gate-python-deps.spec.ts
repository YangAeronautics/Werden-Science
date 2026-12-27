import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { load as loadYaml } from 'js-yaml'

const root = join(import.meta.dirname, '..', '..')
const requirementsRel = '.github/python/gate-requirements.txt'
const packRoot = join(root, 'scripts', 'market-template', 'packs', 'medical-aging-pack')

type Step = { name?: string; uses?: string; run?: string; with?: Record<string, unknown> }
type Workflow = { jobs: Record<string, { steps?: Step[] }> }

function pinned(): Map<string, string> {
  const map = new Map<string, string>()
  for (const raw of readFileSync(join(root, requirementsRel), 'utf8').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^([A-Za-z0-9_.-]+)==([0-9][0-9A-Za-z.+-]*)$/.exec(line)
    if (!m) throw new Error(`requirement is not an exact pin: ${line}`)
    map.set(m[1]!.toLowerCase(), m[2]!)
  }
  return map
}

function pyFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.py'))
    .map(entry => join(entry.parentPath, entry.name))
}

/** Modules imported at module level (including inside a top-level try block) by a script. */
function moduleLevelImports(source: string): string[] {
  const out = new Set<string>()
  for (const line of source.split(/\r?\n/)) {
    const m = /^(?: {4})?(?:import|from) ([A-Za-z_][A-Za-z0-9_]*)/.exec(line)
    if (m) out.add(m[1]!)
  }
  return [...out]
}

const STDLIB = new Set([
  '__future__', 'argparse', 'csv', 'datetime', 'hashlib', 'json', 'math', 'os', 'pathlib', 're', 'shutil',
  'statistics', 'subprocess', 'sys', 'time',
])
// pip distribution name for each importable third-party module the pack scripts use.
const DISTRIBUTION: Record<string, string> = { matplotlib: 'matplotlib', numpy: 'numpy', scipy: 'scipy' }

describe('gate Python dependencies on CI', () => {
  const workflowsDir = join(root, '.github', 'workflows')
  const gateWorkflows = readdirSync(workflowsDir)
    .filter(name => name.endsWith('.yml'))
    .map(name => ({ name, wf: loadYaml(readFileSync(join(workflowsDir, name), 'utf8')) as Workflow }))
    .flatMap(({ name, wf }) => Object.entries(wf.jobs).map(([job, def]) => ({ name, job, steps: def.steps ?? [] })))
    .filter(({ steps }) => steps.some(step => /\bpnpm run gate\b/.test(step.run ?? '')))

  it('finds the workflows that run the full gate', () => {
    expect(gateWorkflows.map(w => w.name).sort()).toEqual(['next-release.yml', 'stable-release.yml'])
  })

  it.each(gateWorkflows.map(w => [`${w.name}#${w.job}`, w.steps] as const))(
    '%s installs the pinned requirements after setup-python and before the gate, with a pip cache',
    (_label, steps) => {
      const setup = steps.findIndex(step => (step.uses ?? '').startsWith('actions/setup-python@'))
      const install = steps.findIndex(step => (step.run ?? '').includes(`pip install --only-binary=":all:" -r ${requirementsRel}`))
      const gate = steps.findIndex(step => /\bpnpm run gate\b/.test(step.run ?? ''))
      expect(setup).toBeGreaterThanOrEqual(0)
      expect(install).toBeGreaterThan(setup)
      expect(gate).toBeGreaterThan(install)
      expect(steps[setup]!.with).toMatchObject({ cache: 'pip', 'cache-dependency-path': requirementsRel })
    },
  )

  it('pins every requirement exactly, including matplotlib', () => {
    const pins = pinned()
    expect(pins.get('matplotlib')).toBe('3.9.2')
    expect(pins.size).toBeGreaterThan(1)
  })

  it('covers every module-level third-party import of the medical-aging pack scripts', () => {
    const pins = pinned()
    const files = pyFiles(packRoot)
    expect(files.length).toBeGreaterThanOrEqual(5)
    const missing: string[] = []
    for (const file of files) {
      for (const mod of moduleLevelImports(readFileSync(file, 'utf8'))) {
        if (STDLIB.has(mod)) continue
        const dist = DISTRIBUTION[mod]
        if (!dist || !pins.has(dist)) missing.push(`${file.slice(root.length + 1)}: ${mod}`)
      }
    }
    expect(missing).toEqual([])
  })
})
