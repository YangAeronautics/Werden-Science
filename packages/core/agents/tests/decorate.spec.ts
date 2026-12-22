import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decorate, isReadOnlyTool, literatureNetworkGuard, managedGuard, revisionPolicy } from '../src/decorate.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { AgentRevision } from '@werden-science/dsh-contracts'
import type { Orchestrator } from '../src/orchestrator.ts'

describe('managed session guard', () => {
  it('forces literature full text through the governed acquisition route', () => {
    const literature = { id: 'werden-literature', baseBuiltinId: null }
    const clone = { id: 'custom-literature', baseBuiltinId: 'werden-literature' }
    const supervisor = { id: 'werden-supervisor', baseBuiltinId: null }
    const other = { id: 'werden-manuscript', baseBuiltinId: null }
    expect(literatureNetworkGuard(literature, 'web_fetch', { url: 'https://example.org/about' })).toContain('FULLTEXT_ROUTE_REQUIRED')
    expect(literatureNetworkGuard(clone, 'web_fetch', { url: 'https://example.org/about' })).toContain('FULLTEXT_ROUTE_REQUIRED')
    expect(literatureNetworkGuard(supervisor, 'web_fetch', { url: 'https://doi.org/10.1038/s43588-022-00349-3' })).toContain('FULLTEXT_ROUTE_REQUIRED')
    expect(literatureNetworkGuard(supervisor, 'web_fetch', { url: 'https://example.org/about' })).toBeUndefined()
    expect(literatureNetworkGuard(other, 'web_fetch', { url: 'https://doi.org/10.1038/s43588-022-00349-3' })).toBeUndefined()
    expect(revisionPolicy(literature as AgentRevision, 'web_fetch', { url: 'https://example.org/about' })).toBe('deny')
  })
  it('checks only resolved destinations relative to the data root', () => {
    expect(managedGuard(false, 'write', { path: 'tmp/objects/plot.svg' })).toBeUndefined()
    const cwd = 'tmp/plots'
    expect(managedGuard(false, 'edit', { cwd, path: '../report.txt' })).toBeUndefined()
    expect(managedGuard(false, 'pwsh', { cwd, command: 'echo ok > ../report.txt' })).toBeUndefined()
    expect(managedGuard(false, 'pwsh', { command: 'cd tmp/plots; echo ok > ../report.txt' })).toBeUndefined()
    for (const path of ['.werden/log', 'objects/a/draft/x', 'assets/x', 'versions/1']) {
      expect(managedGuard(false, 'pwsh', { cwd, command: `Copy-Item src ../../${path} -Force` })).toContain('科研控制目录')
      expect(managedGuard(false, 'pwsh', { command: `Copy-Item src ${path} -Force -ErrorAction Stop` })).toContain('科研控制目录')
    }
    expect(managedGuard(false, 'pwsh', { command: 'Copy-Item objects/a/draft/x tmp/objects/plot.svg -Force' })).toBeUndefined()
  })
  it('blocks supervisor waiting and long shell waits', () => {
    expect(managedGuard(true, 'wait_agent', {})).toContain('NO_WAIT')
    expect(managedGuard(true, 'job_output', { wait: true })).toContain('NO_WAIT')
    expect(managedGuard(true, 'bash', { command: 'sleep 10' })).toContain('NO_WAIT')
    expect(managedGuard(true, 'pwsh', { command: 'Start-Sleep -Seconds 10' })).toContain('NO_WAIT')
    expect(managedGuard(true, 'bash', { command: 'echo ok', timeoutMs: 6000 })).toContain('NO_WAIT')
  })
  it('allows short shell work and never imposes supervisor guard on workers', () => {
    expect(managedGuard(true, 'bash', { command: 'echo ok', timeoutMs: 1000 })).toBeUndefined()
    expect(managedGuard(false, 'bash', { command: 'sleep 10' })).toBeUndefined()
  })
  it('checks only write/edit destinations, including normalized paths', () => {
    const content = 'source = "objects/abc/draft/results"'
    expect(managedGuard(false, 'write', { file_path: 'tmp/ecmv_fig_dev/figure_main.py', content })).toBeUndefined()
    expect(managedGuard(false, 'edit', { path: 'tmp/part_a.txt', old_string: '.werden/log', new_string: content })).toBeUndefined()
    for (const file_path of ['objects/abc/draft/staging_probe.txt', 'tmp/../objects/abc/draft/x', 'objects\\abc\\versions\\1\\x', 'tmp/../.werden/data']) {
      expect(managedGuard(false, 'write', { file_path, content: 'probe' })).toContain('科研控制目录')
    }
  })
  it('refuses a write through a linked parent even when the destination does not exist', () => {
    const root = mkdtempSync(join(tmpdir(), 'managed-path-'))
    try {
      mkdirSync(join(root, '.werden'))
      symlinkSync(join(root, '.werden'), join(root, 'alias'), 'junction')
      expect(managedGuard(false, 'write', { path: 'alias/new/file.txt' }, root)).toContain('科研控制目录')
    } finally { rmSync(root, { recursive: true, force: true }) }
  })
  it('checks each patch header including renames but ignores hunk content', () => {
    const patch = '*** Begin Patch\n*** Add File: tmp/notes\n+*** Update File: objects/abc/draft/x\n+.werden/'
    expect(managedGuard(false, 'apply_patch', { patch: patch + '\n*** End Patch' })).toBeUndefined()
    for (const header of ['Add File', 'Update File', 'Delete File', 'Move to']) {
      expect(managedGuard(false, 'apply_patch', { input: patch + '\r\n*** ' + header + ': objects/abc/assets/x\r\n*** End Patch' })).toContain('科研控制目录')
    }
  })
  it.each([
    'cat objects/abc/draft/results > tmp/report.txt', 'echo "objects/abc/draft/results" >> tmp/x',
    'Get-Content .werden/log | Select-Object -First 5', 'python tmp/plot.py --input objects/a/versions/1/data',
    'cp objects/a/assets/x tmp/x', 'Set-Content -Path tmp/x -Value "objects/abc/draft/x"',
    'echo "rm .werden/file" > tmp/example.sh', 'Set-Content tmp/a.txt "objects/a/draft/results"',
    'python -c "open(\'tmp/x\', \'w\').write(\'objects/a/draft/data\')"',
  ])('allows shell reads and data in %s', command => {
    expect(managedGuard(false, 'bash', { command })).toBeUndefined()
  })
  it.each([
    'echo ok >> objects/abc/draft/out', 'cat tmp/x > ".werden/a b"', 'rm -rf objects/a/versions',
    'Get-Content tmp/x | Set-Content -LiteralPath objects\\abc\\draft\\x', 'ls; Remove-Item .werden -Recurse',
    'cd objects/a/draft && echo ok > file', 'echo data > $target', 'python tmp/run.py --output objects/a/draft/x',
    'cp tmp/x objects/abc/assets/x', 'echo ok | tee objects/a/draft/out',
    'python -c "open(\'objects/a/draft/x\', \'w\').write(\'x\')"',
  ])('blocks shell mutations in %s', command => {
    expect(managedGuard(false, 'pwsh', { command })).toContain('科研控制目录')
  })
  it('blocks writes targeting control facts and immutable object snapshots', () => {
    expect(managedGuard(false, 'write', { path: '.werden/events.json' })).toContain('科研控制目录')
    expect(managedGuard(false, 'edit', { path: 'objects/a/object.json' })).toContain('科研控制目录')
    expect(managedGuard(false, 'edit', { path: 'objects/a/draft/experiment.json' })).toContain('科研控制目录')
    for (const target of ['draft/report-layout.json', '.report-sources/abc', '.manuscript.json', '.manuscript-next-123/main.md', 'draft/main.tex', 'assets/index.json']) {
      expect(managedGuard(false, 'edit', { path: `objects/a/${target}` })).toContain('科研控制目录')
    }
    expect(managedGuard(false, 'write', { path: 'topics/a/report.md' })).toBeUndefined()
  })
})

it.each(['werden-audit-referee', 'werden-math-referee', 'werden-ideation-referee'])('keeps %s handoffs internal without loosening overrides or other writes', id => {
  const report = 'werden_report_to_supervisor'
  const reviewer = { id, kind: 'builtin', permissions: { default: 'allow', overrides: {} } } as AgentRevision
  expect(revisionPolicy(reviewer, report, {})).toBe('allow')
  expect(revisionPolicy(reviewer, 'write', {})).toBe('ask')
  for (const policy of ['deny', 'ask', 'restrict'] as const) {
    expect(revisionPolicy({ ...reviewer, permissions: { ...reviewer.permissions, overrides: { [report]: policy } } }, report, {})).toBe(policy)
  }
})

it('intersects allowed MCP servers, MCP policy and explicit tool overrides',()=>{
  const spec={permissions:{default:'ask',mcp:'allow',overrides:{read:'allow',write:'restrict',mcp__git__push:'deny'}},mcpServers:['git']} as unknown as AgentRevision
  expect(revisionPolicy(spec,'read',{})).toBe('allow')
  expect(revisionPolicy(spec,'write',{})).toBe('restrict')
  expect(revisionPolicy(spec,'mcp__git__push',{})).toBe('deny')
  expect(revisionPolicy(spec,'mcp__other__read',{})).toBe('deny')
  expect(revisionPolicy(spec,'read_mcp_resource',{server:'git'})).toBe('ask')
  expect(revisionPolicy(spec,'read_mcp_resource',{server:'unknown'})).toBe('deny')
})

it('registers scoped native skills without exposing their bodies in prompt text', async () => {
  const items = new Set<unknown>(); const add = (x: unknown) => { items.add(x); return () => items.delete(x) }
  let dispose!: () => void
  const host = { get: (key: string) => key === 'agents' ? { list: () => [{ id: 'old', ctx: { on: add, get: () => undefined, tools: { register: add, guard: add, get: () => undefined }, skills: { register: add }, systemPrompt: { section: add, context: add } } }] } : undefined, on: () => {}, effect: (init: () => typeof dispose) => { dispose = init() } }
  const service = { ws: { getBinding: () => ({ sessionId: 'old', presetId: 'custom', state: 'active' }), agents: { list: () => [] }, snapshot: () => ({ topics: [] }), objectForNode: () => null, dossier: { read: () => ({ confirmed: null }) } }, pinned: () => ({ id: 'custom', runtime: 'dsh-native', systemPrompt: 'role', tone: 2, isModified: true, skills: ['bayesian-inference', 'project-manager'], permissions: { default: 'allow', mcp: 'deny', overrides: {} }, mcpServers: [] }), domainFor: () => ({ tools: [], promptSection: '' }), canCoordinate: () => false, domainChildren: () => [], onDomainsChanged: () => () => {} }
  const ctx = { get: (key: string) => key === 'agents' ? {list: () => [{ id: 'old', ctx: { on: add, get: () => undefined, tools: { register: add, guard: add, get: () => undefined }, skills: { register: add }, systemPrompt: { section: add, context: add } } }]} : undefined, on: () => {}, effect: host.effect }
  decorate(ctx as unknown as Context, service as unknown as Orchestrator)
  expect(items.size).toBeGreaterThan(0)
  expect([...items]).toContainEqual(expect.objectContaining({ name: 'bayesian-inference' }))
  expect([...items]).not.toContainEqual(expect.objectContaining({ name: 'project-manager' }))
  expect(JSON.stringify([...items])).not.toContain('werden_continuity_dismiss')
  expect(JSON.stringify([...items])).not.toContain('Bayesian')
  expect(JSON.stringify([...items])).toContain('todo_write')
  dispose(); expect(items.size).toBe(0)
})

it('registers a reviewed virtual skill only for the pinned package and cleans up', async () => {
  const items = new Set<unknown>(); const add = (x: unknown) => { items.add(x); return () => items.delete(x) }
  let dispose!: () => void
  const host = { get: (key: string) => key === 'agents' ? { list: () => [{ id: 'old', ctx: { on: add, get: () => undefined, tools: { register: add, guard: add, get: () => undefined }, skills: { register: add }, systemPrompt: { section: add, context: add } } }] } : undefined, on: () => {}, effect: (init: () => typeof dispose) => { dispose = init() } }
  const service = { ws: { getBinding: () => ({ sessionId: 'old', presetId: 'custom', state: 'active' }), agents: { list: () => [], packageSkill: (digest:string,id:string) => digest === 'bundle-digest' && id === 'sample-notes' ? '---\nname: sample-notes\ndescription: review\n---\nOffline notes' : undefined }, snapshot: () => ({ topics: [] }), objectForNode: () => null, dossier: { read: () => ({ confirmed: null }) } }, pinned: () => ({ id: 'custom', runtime: 'dsh-native', systemPrompt: 'role', tone: 2, isModified: true, skills: ['sample-notes','bayesian-inference'], provenance: {converter:'werden-agent-bundle.v1',sourceCommit:'bundle-digest',permissionsMapped:true}, permissions: { default: 'allow', mcp: 'deny', overrides: {} }, mcpServers: [] }), domainFor: () => ({ tools: [], promptSection: '' }), canCoordinate: () => false, domainChildren: () => [], onDomainsChanged: () => () => {} }
  const ctx = { get: (key: string) => key === 'agents' ? {list: () => [{ id: 'old', ctx: { on: add, get: () => undefined, tools: { register: add, guard: add, get: () => undefined }, skills: { register: add }, systemPrompt: { section: add, context: add } } }]} : undefined, on: () => {}, effect: host.effect }
  decorate(ctx as unknown as Context, service as unknown as Orchestrator)
  expect(items.size).toBeGreaterThan(0)
  expect([...items]).toContainEqual(expect.objectContaining({ name: 'bayesian-inference' }))
  const virtual = [...items].find(x => (x as {name?:string}).name === 'sample-notes')
  expect(virtual).toMatchObject({source:'werden-agent-bundle',content:'Offline notes'})
  expect(virtual).not.toHaveProperty('path')
  expect(virtual).not.toHaveProperty('resourceBase')
  dispose(); expect(items.size).toBe(0)
})

it('injects live available team member IDs into supervisor system prompt so presetId is never guessed', () => {
  const items = new Set<unknown>()
  const add = (x: unknown) => { items.add(x); return () => items.delete(x) }
  const root = mkdtempSync(join(tmpdir(), 'werden-export-context-'))
  const supSession = { id: 'sup-1', ctx: { on: add, get: () => ({ register: add }), tools: { register: add, guard: add }, skills: { register: add }, systemPrompt: { section: add, context: add } } }
  let dispose!: () => void
  const host = { get: () => ({ list: () => [supSession] }), on: () => {}, effect: (init: () => typeof dispose) => { dispose = init() } }
  const service = {
    ws: {
      getBinding: (id: string) => id === 'sup-1' ? { sessionId: id, presetId: 'werden-supervisor', topicId: 'study', state: 'active', title: '小准' } : undefined,
      snapshot: () => ({ topics: [{ id: 'study', slug: 'study' }] }),
      topicDir: (slug: string) => join(root, 'topics', slug),
      dossier: { read: () => ({ confirmed: null }) },
      skillCatalog: { get: () => null },
      agents: {
        list: () => [
          { id: 'werden-supervisor', name: '小准 · 课题总控', role: '总控', runtime: 'dsh-native', plugins: [], archived: false },
          { id: 'werden-literature', name: '文献分身', role: '文献检索与核验', runtime: 'dsh-native', plugins: ['werden-literature'], archived: false },
        ],
      },
    },
    pinned: () => ({ id: 'werden-supervisor', runtime: 'dsh-native', systemPrompt: '我是总控', skills: [] }),
    domainFor: () => ({ tools: [], promptSection: '' }),
    listDomains: () => [{ presetId: 'werden-literature' }, { presetId: 'werden-scansci' }],
    canCoordinate: () => false, domainChildren: () => [], onDomainsChanged: () => () => {},
  }
  decorate(host as unknown as Context, service as unknown as Orchestrator)
  const serialized = JSON.stringify([...items])
  expect(serialized).toContain('werden-literature')
  expect(serialized).toContain('可用团队成员清单')
  const sessionCtx = [...items].find((item): item is { name: string; text: () => string } =>
    typeof item === 'object' && item !== null && 'name' in item && (item as { name: unknown }).name === 'werden:session-context')
  expect(sessionCtx).toBeDefined()
  try {
    const renderedCtx = sessionCtx!.text()
    expect(renderedCtx).toContain('werden-literature（文献分身）：文献检索与核验；能力：联网抓取与学术检索')
    const directory = service.ws.topicDir('study')
    expect(renderedCtx).not.toContain(directory)
    expect(renderedCtx).toContain('werden_paper_download')
    mkdirSync(service.ws.topicDir('other'), { recursive: true })
    expect(sessionCtx!.text()).not.toContain(directory)
    mkdirSync(directory)
    expect(sessionCtx!.text()).toContain(directory)
    expect(sessionCtx!.text()).toContain(`${directory}/work/`)
    rmSync(directory, { recursive: true })
    expect(sessionCtx!.text()).not.toContain(directory)
  } finally {
    dispose()
    rmSync(root, { recursive: true, force: true })
  }
  expect(items.size).toBe(0)
})

it('enforces 3-tier domain and MCP overrides (allow / ask / restrict read-only) and skips empty custom systemPrompt sections', () => {
  const owners = new Map<string, readonly string[]>([
    ['werden_library_search', ['werden-literature']],
    ['werden_paper_import', ['werden-literature']],
    ['werden_plot_catalog', ['werden-figures']],
    ['werden_plot_scaffold', ['werden-figures']],
  ])
  const spec = {
    id: 'werden-custom-reader',
    name: '只读审阅员',
    runtime: 'dsh-native',
    systemPrompt: '   ',
    tone: 2,
    isModified: true,
    skills: [],
    mcpServers: ['semantic-scholar'],
    permissions: {
      default: 'ask',
      mcp: 'ask',
      write_werden_dir: 'deny',
      overrides: {
        'werden-literature': 'restrict',
        'werden-figures': 'allow',
        'semantic-scholar': 'restrict',
      },
    },
  } as unknown as AgentRevision

  expect(revisionPolicy(spec, 'werden_library_search', {}, owners)).toBe('restrict')
  expect(revisionPolicy(spec, 'werden_paper_import', {}, owners)).toBe('restrict')
  expect(revisionPolicy(spec, 'werden_plot_scaffold', {}, owners)).toBe('allow')
  expect(revisionPolicy(spec, 'mcp__semantic-scholar__search_papers', {}, owners)).toBe('restrict')
  expect(isReadOnlyTool('werden_library_search')).toBe(true)
  expect(isReadOnlyTool('werden_plot_catalog')).toBe(true)
  expect(isReadOnlyTool('mcp__semantic-scholar__search_papers')).toBe(true)
  expect(isReadOnlyTool('werden_paper_import')).toBe(false)
  expect(isReadOnlyTool('werden_plot_scaffold')).toBe(false)
  expect(isReadOnlyTool('mcp__semantic-scholar__create_note')).toBe(false)

  const policyEvents: Array<{ name: string; payload: unknown }> = []
  const guards: Array<(call: { name: string; arguments: unknown }) => string | undefined> = []
  const sections: Array<{ name: string }> = []
  const items = new Set<unknown>()
  const add = (x: unknown) => { items.add(x); return () => items.delete(x) }
  let dispose!: () => void
  const session = {
    id: 'sess-1',
    ctx: {
      on: add,
      get: () => undefined,
      tools: {
        register: add,
        get: () => true,
        guard: (fn: (call: { name: string; arguments: unknown }) => string | undefined) => {
          guards.push(fn)
          return add(fn)
        },
      },
      skills: { register: add },
      systemPrompt: {
        section: (sec: { name: string }) => {
          sections.push(sec)
          return add(sec)
        },
        context: add,
      },
    },
  }
  const host = {
    get: (key: string) => (key === 'agents' ? { list: () => [session] } : undefined),
    on: () => {},
    emit: (name: string, payload: unknown) => { policyEvents.push({ name, payload }) },
    effect: (init: () => typeof dispose) => { dispose = init() },
  }
  const service = {
    ws: {
      getBinding: () => ({ sessionId: 'sess-1', presetId: spec.id, topicId: 't1', state: 'active' }),
      agents: { list: () => [] },
      snapshot: () => ({ topics: [] }),
      dossier: { read: () => ({ confirmed: null }) },
    },
    pinned: () => spec,
    domainFor: () => ({
      tools: [{ name: 'werden_library_search' }, { name: 'werden_paper_import' }],
      promptSection: '完整文献工具说明',
      toolOwners: owners,
    }),
    canCoordinate: () => false, domainChildren: () => [], onDomainsChanged: () => () => {},
  }
  decorate(host as unknown as Context, service as unknown as Orchestrator)
  expect(sections.some(s => s.name === 'deployment:persona-prefix')).toBe(false)
  expect(guards).toHaveLength(1)
  const guard = guards[0]!
  expect(guard({ name: 'werden_library_search', arguments: {} })).toBeUndefined()
  expect(guard({ name: 'mcp__semantic-scholar__search_papers', arguments: {} })).toBeUndefined()
  expect(guard({ name: 'werden_paper_import', arguments: {} })).toContain('TOOL_PERMISSION_RESTRICT')
  expect(guard({ name: 'mcp__semantic-scholar__create_note', arguments: {} })).toContain('TOOL_PERMISSION_RESTRICT')
  expect(guard({ name: 'write', arguments: { path: '.werden/study-secret.json' } })).toContain('科研控制目录')
  expect(policyEvents).toEqual([
    ['werden_paper_import', 'TOOL_PERMISSION_RESTRICT'],
    ['mcp__semantic-scholar__create_note', 'TOOL_PERMISSION_RESTRICT'],
    ['write', 'MANAGED_WRITE_DENIED'],
  ].map(([toolName, code]) => ({ name: 'werden-science/tool-policy-event', payload: { sessionId: 'sess-1', toolName, code, at: expect.any(Number) } })))
  dispose()
  expect(items.size).toBe(0)
})

it('filters disabled-plugin and subagent-only members out of supervisor roster, and injects scoped subagents into domain coordinators', () => {
  const supContexts: Array<() => string> = []
  const coordContexts: Array<() => string> = []
  const coordToolNames = new Set<string>()
  const coordSkillNames = new Set<string>()
  const ordinaryToolNames = new Set<string>()
  const makeSession = (id: string, contexts: Array<() => string>, toolNames: Set<string>, skillNames = new Set<string>()) => ({
    id,
    ctx: {
      on: () => () => {},
      get: () => ({ register: () => () => {} }),
      tools: {
        register: (t: { name: string }) => { toolNames.add(t.name); return () => toolNames.delete(t.name) },
        guard: () => () => {},
        get: () => undefined,
      },
      skills: {
        register: (s: { name: string }) => { skillNames.add(s.name); return () => skillNames.delete(s.name) },
      },
      systemPrompt: {
        section: () => () => {},
        context: (entry: { text: () => string }) => { contexts.push(entry.text); return () => {} },
      },
    },
  })
  const supSession = makeSession('sup-1', supContexts, new Set())
  const coordSession = makeSession('coord-1', coordContexts, coordToolNames, coordSkillNames)
  const ordinarySession = makeSession('ordinary-1', [], ordinaryToolNames)
  let dispose!: () => void
  const host = {
    get: () => ({ list: () => [supSession, coordSession, ordinarySession] }),
    on: () => {},
    effect: (init: () => typeof dispose) => { dispose = init() },
  }
  const activeDomains = [{ presetId: 'werden-literature' }, { presetId: 'werden-math-coord' }, { presetId: 'werden-math-explorer' }]
  const service = {
    ws: {
      getBinding: (id: string) =>
        id === 'sup-1'
          ? { sessionId: id, presetId: 'werden-supervisor', topicId: 'study', state: 'active', title: '小准' }
          : id === 'coord-1'
            ? { sessionId: id, presetId: 'werden-math-coord', topicId: 'study', state: 'active', title: '数学总控' }
            : undefined,
      snapshot: () => ({ topics: [{ id: 'study', slug: 'study-slug', title: '研究' }] }),
      topicDir: (slug: string) => `/root/topics/${slug}`,
      dossier: { read: () => ({ confirmed: null }) },
      agents: {
        list: () => [
          { id: 'werden-supervisor', name: '小准 · 课题总控', role: '总控', mode: 'all', runtime: 'dsh-native', plugins: [], archived: false },
          { id: 'werden-literature', name: '文献分身', role: '文献检索', mode: 'all', runtime: 'dsh-native', plugins: ['werden-literature'], archived: false },
          { id: 'werden-disabled', name: '禁用分身', role: '已关闭插件', mode: 'all', runtime: 'dsh-native', plugins: ['missing-plugin'], archived: false },
          { id: 'werden-math-coord', name: '数学总控', role: '数学研究总控', mode: 'all', runtime: 'dsh-native', plugins: ['werden-math-coord'], archived: false },
          { id: 'werden-math-explorer', name: '证明探索者', role: '证明探索', mode: 'subagent', runtime: 'dsh-native', plugins: ['werden-math-explorer'], archived: false },
          { id: 'werden-math-referee', name: '严苛审稿人', role: '审稿', mode: 'subagent', runtime: 'dsh-native', plugins: ['disabled-referee'], archived: false },
        ],
      },
    },
    pinned: (b: { presetId: string }) => ({
      id: b.presetId,
      name: b.presetId,
      runtime: 'dsh-native',
      systemPrompt: 'prompt',
      tone: 2,
      isModified: false,
      skills: [],
      plugins: b.presetId === 'werden-math-coord' ? ['werden-math-coord'] : [],
      mcpServers: [],
      permissions: { default: 'allow', write_werden_dir: 'deny', mcp: 'deny', overrides: {} },
    }),
    domainFor: (spec: { id: string }) =>
      spec.id === 'werden-math-coord'
        ? {
            tools: [],
            promptSection: '',
            skills: [{ name: 'math-proof-protocol', description: 'Math proof workflow', content: 'Protocol body' }],
            delegatablePresets: ['werden-math-explorer', 'werden-math-referee'],
          }
        : { tools: [], promptSection: '', skills: [] },
    listDomains: () => activeDomains,
    canCoordinate: (b: { presetId: string }) => b.presetId === 'werden-math-coord',
    domainChildren: () => [{ id: 'werden-math-explorer', name: '证明探索者', role: '证明探索' }],
    onDomainsChanged: () => () => {},
  }
  decorate(host as unknown as Context, service as unknown as Orchestrator)
  const supText = supContexts.map(fn => fn()).join('\n')
  expect(supText).toContain('werden-literature')
  expect(supText).toContain('werden-math-coord')
  expect(supText).not.toContain('werden-disabled')
  expect(supText).not.toContain('werden-math-explorer')

  const coordText = coordContexts.map(fn => fn()).join('\n')
  expect(coordText).toContain('可用域内子分身清单')
  expect(coordText).toContain('werden-math-explorer')
  expect(coordText).not.toContain('werden-math-referee')
  expect(coordToolNames.has('werden_domain_dispatch')).toBe(true)
  expect(coordToolNames.has('werden_domain_stop')).toBe(true)
  expect(coordSkillNames.has('math-proof-protocol')).toBe(true)
  expect(ordinaryToolNames.size).toBe(0)

  dispose()
  expect(coordToolNames.size).toBe(0)
  expect(coordSkillNames.size).toBe(0)
})

it('keeps host tools available when the agent context does not inject skills', () => {
  const guards: Array<(call: { name: string; arguments: unknown }) => string | undefined> = []
  const toolNames = new Set<string>()
  const contexts: Array<() => string> = []
  const session = {
    id: 'math-1',
    ctx: {
      on: () => () => {},
      get: () => undefined,
      tools: {
        register: (tool: { name: string }) => {
          toolNames.add(tool.name)
          return () => toolNames.delete(tool.name)
        },
        guard: (fn: (call: { name: string; arguments: unknown }) => string | undefined) => {
          guards.push(fn)
          return () => {}
        },
        get: () => true,
      },
      get skills(): never {
        throw new Error('cannot get property "skills" without inject')
      },
      systemPrompt: {
        section: () => () => {},
        context: (entry: { text: () => string }) => {
          contexts.push(entry.text)
          return () => {}
        },
      },
    },
  }
  let dispose!: () => void
  const host = {
    get: () => ({ list: () => [session] }),
    on: () => {},
    effect: (init: () => typeof dispose) => { dispose = init() },
  }
  const service = {
    ws: {
      getBinding: () => ({ sessionId: 'math-1', presetId: 'werden-math', topicId: 'study', state: 'active' }),
      agents: { list: () => [] },
      snapshot: () => ({ topics: [] }),
      dossier: { read: () => ({ confirmed: null }) },
    },
    pinned: () => ({
      id: 'werden-math',
      name: '数学研究分身',
      runtime: 'dsh-native',
      systemPrompt: 'role',
      tone: 3,
      isModified: false,
      skills: [],
      mcpServers: [],
      permissions: { default: 'allow', mcp: 'deny', overrides: {} },
    }),
    domainFor: () => ({
      tools: [{ name: 'werden_math_verify' }],
      promptSection: 'math',
      skills: [{ name: 'math-proof-protocol', description: '协议', content: '正文' }],
    }),
    canCoordinate: () => false, domainChildren: () => [], onDomainsChanged: () => () => {},
  }
  decorate(host as unknown as Context, service as unknown as Orchestrator)
  expect(toolNames.has('werden_math_verify')).toBe(true)
  expect(toolNames.has('werden_report_to_supervisor')).toBe(true)
  expect(contexts.map(read => read()).join('\n')).toContain('未注入 skills')
  expect(guards.map(guard => guard({ name: 'bash', arguments: { command: 'echo ok' } })).filter(Boolean)).toEqual([])
  dispose()
  expect(toolNames.size).toBe(0)
})

describe('session context contributors', () => {
  type Guard = (call: { name: string; arguments: unknown }) => string | undefined
  function harness(options: { contributors: unknown[]; binding?: () => unknown }) {
    const guards = new Set<Guard>()
    const toolNames = new Set<string>()
    const contexts = new Map<string, () => string>()
    const events: Array<{ type: string; payload: unknown }> = []
    const session = {
      id: 's1',
      ctx: {
        on: () => () => {},
        get: () => undefined,
        tools: {
          register: (tool: { name: string }) => { toolNames.add(tool.name); return () => toolNames.delete(tool.name) },
          guard: (fn: Guard) => { guards.add(fn); return () => guards.delete(fn) },
          get: () => true,
        },
        skills: { register: () => () => {} },
        systemPrompt: {
          section: () => () => {},
          context: (entry: { name: string; text: () => string }) => { contexts.set(entry.name, entry.text); return () => contexts.delete(entry.name) },
        },
      },
    }
    let dispose!: () => void
    let changed: () => void = () => {}
    const host = { get: () => ({ list: () => [session] }), on: () => {}, effect: (init: () => typeof dispose) => { dispose = init() } }
    let contributors = options.contributors
    const service = {
      ws: {
        getBinding: options.binding ?? (() => ({ sessionId: 's1', presetId: 'werden-literature', topicId: 'study', state: 'active' })),
        agents: { list: () => [] }, snapshot: () => ({ topics: [] }), dossier: { read: () => ({ confirmed: null }) },
        appendEvent: (type: string, payload: unknown) => { events.push({ type, payload }) },
      },
      pinned: () => ({ id: 'werden-literature', runtime: 'dsh-native', systemPrompt: '', tone: 3, isModified: false, skills: [], mcpServers: [], permissions: { default: 'allow', mcp: 'deny', overrides: {} } }),
      domainFor: () => ({ tools: [], promptSection: '', skills: [] }),
      listContextContributors: () => contributors,
      canCoordinate: () => false, domainChildren: () => [],
      onDomainsChanged: (listener: () => void) => { changed = listener; return () => { changed = () => {} } },
    }
    decorate(host as unknown as Context, service as unknown as Orchestrator)
    const check = (name: string) => [...guards].map(guard => guard({ name, arguments: {} })).find(Boolean)
    return {
      guards, toolNames, contexts, events, check, dispose: () => dispose(),
      setContributors: (next: unknown[]) => { contributors = next; changed() },
    }
  }

  it('renders per turn, guards tools while disabled and leaves no residue on dispose', () => {
    let enabled = true
    const seen: unknown[] = []
    const contributor = {
      id: 'werden-knowledge', order: 320, label: '领域知识',
      isEnabled: (binding: unknown) => { seen.push(binding); return enabled },
      render: (binding: { topicId: string }) => `index for ${binding.topicId}`,
      tools: () => [{ name: 'werden_knowledge_search' }, { name: 'werden_knowledge_record_dead_end' }],
    }
    const h = harness({ contributors: [contributor] })
    expect([...h.toolNames]).toEqual(expect.arrayContaining(['werden_knowledge_search', 'werden_knowledge_record_dead_end']))
    const text = h.contexts.get('werden:contrib:werden-knowledge')!
    expect(text()).toBe('index for study')
    expect(seen[0]).toEqual({ sessionId: 's1', topicId: 'study', presetId: 'werden-literature' })
    expect(h.check('werden_knowledge_search')).toBeUndefined()
    enabled = false
    expect(text()).toBe('')
    expect(h.check('werden_knowledge_search')).toMatch(/^CONTEXT_FEATURE_DISABLED：.*领域知识/)
    expect(h.check('bash')).toBeUndefined()
    enabled = true
    expect(text()).toBe('index for study')
    h.setContributors([])
    expect(h.toolNames.has('werden_knowledge_search')).toBe(false)
    expect(h.contexts.has('werden:contrib:werden-knowledge')).toBe(false)
    h.setContributors([contributor])
    expect(h.toolNames.has('werden_knowledge_search')).toBe(true)
    h.dispose()
    expect(h.toolNames.size).toBe(0)
    expect(h.guards.size).toBe(0)
    expect(h.contexts.size).toBe(0)
  })

  it('reports render failures in-band and isolates a contributor whose tools throw', () => {
    const broken = { id: 'broken', order: 1, label: '坏插件', isEnabled: () => true, render: () => '', tools: () => { throw new Error('boom') } }
    const flaky = { id: 'flaky', order: 2, label: '不稳定', isEnabled: () => true, render: () => { throw new Error('db closed') }, tools: () => [{ name: 'werden_flaky_list' }] }
    const h = harness({ contributors: [broken, flaky] })
    expect(h.events).toEqual([{ type: 'context-contributor-failed', payload: { sessionId: 's1', contributorId: 'broken', reason: 'boom' } }])
    expect(h.contexts.has('werden:contrib:broken')).toBe(false)
    expect(h.contexts.get('werden:contrib:flaky')!()).toBe('「不稳定」上下文暂不可用：db closed')
    expect(h.toolNames.has('werden_flaky_list')).toBe(true)
    expect(h.toolNames.has('werden_report_to_supervisor')).toBe(true)
    h.dispose()
    expect(h.toolNames.size).toBe(0)
  })

  it('stops injecting once the binding is archived mid-session', () => {
    let state = 'active'
    const contributor = { id: 'werden-knowledge', order: 320, label: '领域知识', isEnabled: () => true, render: () => 'index', tools: () => [{ name: 'werden_knowledge_search' }] }
    const h = harness({ contributors: [contributor], binding: () => ({ sessionId: 's1', presetId: 'werden-literature', topicId: 'study', state }) })
    expect(h.contexts.get('werden:contrib:werden-knowledge')!()).toBe('index')
    state = 'archived'
    expect(h.contexts.get('werden:contrib:werden-knowledge')!()).toBe('')
    expect(h.check('werden_knowledge_search')).toMatch(/CONTEXT_FEATURE_DISABLED/)
    h.dispose()
  })

  it('treats knowledge search, inspect and thread reads as read-only tools', () => {
    expect(isReadOnlyTool('werden_knowledge_search')).toBe(true)
    expect(isReadOnlyTool('werden_knowledge_inspect')).toBe(true)
    expect(isReadOnlyTool('werden_knowledge_threads')).toBe(true)
    expect(isReadOnlyTool('werden_knowledge_record_dead_end')).toBe(false)
    expect(isReadOnlyTool('werden_knowledge_distill')).toBe(false)
  })
})
