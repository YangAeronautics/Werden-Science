import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it } from 'vitest'
import { Orchestrator } from '@werden-science/dsh-agents'
import * as workspacePlugin from '@werden-science/dsh-workspace'
import * as figureStudioPlugin from '../src/index.ts'
import { createFigureStudioTools } from '../src/tools.ts'
import {
  FigureStudioError,
  JOURNAL_LAYOUT_PRESETS,
  OPEN_SOURCE_PLOT_REPOS,
  PINNED_TAVOTTO_SPEC,
  PLOT_PALETTES,
  PLOT_TEMPLATES,
  TavottoSidecarManager,
  locateWerdenPlotSource,
  probeTavotto,
  provisionTavottoRuntime,
  renderStandaloneTemplateScript,
  renderTargetLauncher,
  rewriteLoopbackSetCookie,
  searchJournalLayouts,
  searchPlotEcosystem,
  searchPlotPalettes,
  searchPlotTemplates,
  venvPaths,
} from '../src/index.ts'

type ToolOutputValue = Parameters<NonNullable<ToolDefinition['output']>['render']>[1]

describe('@werden-science/dsh-figure-studio', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()
      if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
    }
  })

  it('rewrites Tavotto SameSite=Strict session cookie for trustworthy loopback iframe embedding', () => {
    const rewritten = rewriteLoopbackSetCookie('tavotto_session=abc123; HttpOnly; Path=/; SameSite=Strict')
    expect(rewritten).toBe('tavotto_session=abc123; HttpOnly; Path=/; SameSite=None; Secure')

    const untouched = rewriteLoopbackSetCookie('other_cookie=1; SameSite=Strict')
    expect(untouched).toBe('other_cookie=1; SameSite=Strict')
  })

  it('reports explicit degraded status when Tavotto executable cannot be run', async () => {
    const result = await probeTavotto({
      configuredCommand: 'nonexistent-tavotto-binary-xyz',
      runDoctor: async () => {
        throw new Error('ENOENT')
      },
    })
    expect(result.installed).toBe(false)
    expect(result.degraded).toBe(true)
    expect(result.reason).toContain('nonexistent-tavotto-binary-xyz')
    expect(result.installHints.length).toBeGreaterThan(0)
  })

  it('parses healthy tavotto doctor JSON payload', async () => {
    const result = await probeTavotto({
      configuredCommand: '/usr/local/bin/tavotto',
      runDoctor: async () => JSON.stringify({ ok: true, version: '0.21.3', problems: [] }),
    })
    expect(result.installed).toBe(true)
    expect(result.degraded).toBe(false)
    expect(result.version).toBe('0.21.3')
  })

  it('indexes 61 templates (including medical cohort archetypes), 32 scientific palettes, 15 journal layout presets, and 48 verified repos', () => {
    expect(OPEN_SOURCE_PLOT_REPOS.length).toBeGreaterThanOrEqual(48)
    expect(PLOT_PALETTES.length).toBe(32)
    expect(PLOT_TEMPLATES.length).toBe(61)
    expect(JOURNAL_LAYOUT_PRESETS.length).toBe(15)

    for (const tpl of PLOT_TEMPLATES) {
      expect(tpl.id).toContain('.')
      expect(tpl.scenarios.length).toBeGreaterThan(8)
      const rendered = renderStandaloneTemplateScript({ templateId: tpl.id, journal: 'nature', palette: 'okabe_ito' })
      expect(rendered.script).toContain('import matplotlib.pyplot as plt')
      expect(rendered.script).toContain('pdf.fonttype')
      expect(rendered.palette.id).toBe('okabe_ito')
    }

    const tavottoEntry = OPEN_SOURCE_PLOT_REPOS.find(r => r.id === 'tavotto')
    expect(tavottoEntry?.license).toBe('AGPL-3.0-only')
    expect(tavottoEntry?.licenseClass).toBe('copyleft')

    const vividEntry = OPEN_SOURCE_PLOT_REPOS.find(r => r.id === 'vivid-illustration-skill')
    expect(vividEntry?.licenseClass).toBe('non-commercial')

    expect(searchPlotTemplates('cfd').some(t => t.id === 'vector.contour_stream')).toBe(true)
    expect(searchPlotPalettes('batlow').some(p => p.id === 'batlow')).toBe(true)
    expect(searchJournalLayouts('neurips').some(j => j.id === 'neurips.double')).toBe(true)
    expect(searchPlotEcosystem('', 'bioinformatics-omics').length).toBeGreaterThanOrEqual(2)
  })

  it('blocks unsupported or ambiguous data bindings before demo marks or exports', () => {
    const file = { filename: 'samples.csv', relativePath: 'samples.csv', format: 'csv', location: 'assets', columns: ['group', 'latency_ms'] } as const
    for (const [templateId, files] of [
      ['bar.grouped_sig', [{ ...file, columns: ['group'] }]], ['raincloud', [file, file]], ['raincloud', [{ ...file, columns: ['x'] }]],
    ] as const) {
      const result = renderStandaloneTemplateScript({ templateId, sourceData: { sourceObjectId: 'test', sourceKind: 'dataset', files } })
      expect(result.bindingReason).toBeTruthy()
      expect(result.script).toContain('raise ValueError')
      expect(result.script).not.toMatch(/fig.savefig|rng.normal/)
    }
    expect(renderStandaloneTemplateScript({ templateId: 'raincloud' }).script).toContain('DEMO / example data')
  })

  it('keeps engine status and catalog lookups out of deliverable cards', () => {
    const [status, , catalog] = createFigureStudioTools({} as Parameters<typeof createFigureStudioTools>[0])
    const engine = status.output.presentationMeta!({}, { state: 'degraded', installed: false, version: '', embedUrl: '', figuresDir: '', degraded: true, reason: '缺少引擎' })
    const results = catalog.output.presentationMeta!({}, {
      templateCount: 0,
      paletteCount: 0,
      journalLayoutCount: 0,
      repoCount: 0,
      templates: [],
      palettes: [],
      journalLayouts: [],
      repos: [],
      degraded: false,
      reason: '',
    })
    for (const meta of [engine, results]) {
      expect(meta).toHaveProperty('deliverable', false)
      expect(meta).not.toHaveProperty('address')
    }
  })

  it('presents the Tavotto workspace only when the sidecar opens successfully', async () => {
    const exec = { signal: new AbortController().signal } as Parameters<ReturnType<typeof createFigureStudioTools>[1]['execute']>[1]
    const args = { openStem: 'fig 1' }
    for (const mode of ['running', 'degraded', 'throws'] as const) {
      const mockStudio = {
        resolveFiguresDir: () => '/library/materials/figures',
        async start() {
          if (mode === 'throws') throw new Error('测试启动异常')
          return {
            state: mode,
            figuresDir: '/library/materials/figures',
            objectId: null,
            address: 'werden:tavotto/fig%201',
            degraded: mode === 'degraded',
            reason: mode === 'degraded' ? '缺少引擎' : '',
          }
        },
      } as unknown as Parameters<typeof createFigureStudioTools>[0]
      const [, open] = createFigureStudioTools(mockStudio)
      const result = await open.execute(args, exec) as ToolOutputValue
      const meta = open.output.presentationMeta!(args, result)
      if (mode === 'running') {
        expect(meta).toMatchObject({
          address: 'werden:tavotto/fig%201',
          deliverable: true,
          deliverableKind: 'file',
          title: 'Tavotto 科研绘图排版',
          summary: expect.stringMatching(/^[^\r\n]+$/),
          version: null,
          verifiedCount: 0,
          degradedReason: '',
        })
      } else {
        expect(meta).toMatchObject({ deliverable: false, degraded: true, degradedReason: mode === 'degraded' ? '缺少引擎' : '测试启动异常' })
        for (const field of ['address', 'path', 'deliverableKind']) expect(meta).not.toHaveProperty(field)
      }
    }
  })

  it('registers figure domain plus experiment addon, preserves fallback dir, and cleans up on dispose', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'werden-figstudio-'))
    tempDirs.push(dataRoot)

    const registeredDomains: Array<{ presetId: string; extendsPreset?: string; nodeKind: string; toolCount: number; promptSection: string }> = []
    let disposedCount = 0

    const ctx = new Context()
    const wsFiber = ctx.plugin(workspacePlugin, { dataRoot })
    await wsFiber.await()
    ctx.provide('werdenAgents' as never, {
      registerSpecialistDomain(spec: { presetId: string; extendsPreset?: string; nodeKind: string; tools: unknown[]; promptSection: string }) {
        registeredDomains.push({
          presetId: spec.presetId,
          ...(spec.extendsPreset ? { extendsPreset: spec.extendsPreset } : {}),
          nodeKind: spec.nodeKind,
          toolCount: spec.tools.length,
          promptSection: spec.promptSection,
        })
        return () => {
          disposedCount += 1
        }
      },
    } as never)

    const fiber = ctx.plugin(figureStudioPlugin, {
      tavottoCommand: '',
      preferredPort: 0,
      startupTimeoutMs: 5_000,
      autoProvision: true,
      tavottoSpec: PINNED_TAVOTTO_SPEC,
    })
    await fiber.await()

    expect(registeredDomains.map(d => ({ presetId: d.presetId, extendsPreset: d.extendsPreset, nodeKind: d.nodeKind, toolCount: d.toolCount }))).toEqual([
      { presetId: 'werden-figures', extendsPreset: undefined, nodeKind: 'figure', toolCount: 10 },
      { presetId: 'werden-experiment-figures', extendsPreset: 'werden-experiment', nodeKind: 'experiment', toolCount: 6 },
    ])
    for (const domain of registeredDomains) {
      expect(domain.promptSection).toContain('objects/<objectId>/')
      expect(domain.promptSection).not.toContain('topics/<slug>/figures')
    }

    const studio = ctx.werdenFigureStudio
    expect(studio).toBeDefined()

    // Context-free call preserves legacy library fallback directory for compatibility
    const [, , , scaffold] = createFigureStudioTools(studio)
    const args = { templateId: 'kinetics_ci', filename: 'fig1_line_ci.py', journal: 'ieee' }
    const script = await scaffold.execute(args, { signal: new AbortController().signal } as Parameters<typeof scaffold.execute>[1]) as ToolOutputValue
    expect(scaffold.output.presentationMeta!(args, script)).toMatchObject({
      deliverable: true,
      deliverableKind: 'file',
      address: 'werden:tavotto/fig1_line_ci',
      title: '科研图表：fig1_line_ci.py',
      version: null,
      verifiedCount: 0,
      degradedReason: '',
      path: 'library/materials/figures/fig1_line_ci.py',
    })
    const out = await studio.scaffoldTemplate({
      templateId: 'kinetics_ci',
      filename: 'fig1_line_ci.py',
      journal: 'ieee',
    })
    expect(out.templateId).toBe('line.ci_band')
    expect(out.objectId).toBeNull()
    expect(out.relativePath).toBe('library/materials/figures/fig1_line_ci.py')
    expect(existsSync(out.path)).toBe(true)
    expect(readFileSync(out.path, 'utf8')).toContain('Multi-series trend with confidence band')

    await expect(
      studio.scaffoldTemplate({ templateId: 'line.ci_band', filename: '...', journal: 'nature' }),
    ).rejects.toThrow()

    expect(studio.resolvePreviewImage('line.ci_band.png')).toMatch(/line\.ci_band\.png$/)
    expect(studio.resolvePreviewImage('kinetics_ci.png')).toMatch(/line\.ci_band\.png$/)
    expect(studio.resolvePreviewImage('palette_atlas.png')).toMatch(/palette_atlas\.png$/)
    expect(studio.resolvePreviewImage('../secret.png')).toBeNull()

    await fiber.dispose()
    expect(disposedCount).toBe(2)
    await wsFiber.dispose()
  })

  it('installs the pinned official Tavotto wheel into a private runtime and reuses the stamp', async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), 'werden-tavotto-runtime-'))
    tempDirs.push(runtimeDir)
    const calls: string[][] = []
    const venv = venvPaths(runtimeDir)
    const python = '/usr/bin/python3.12'

    const created = await provisionTavottoRuntime({
      runtimeDir,
      pythonCandidates: ['python3.12'],
      exec: async (file, args) => {
        calls.push([file, ...args])
        if (args[0] === '-c') return { stdout: `${python}\n`, stderr: '' }
        if (args.includes(PINNED_TAVOTTO_SPEC)) {
          mkdirSync(dirname(venv.command), { recursive: true })
          writeFileSync(venv.command, '#!/bin/sh\nexit 0\n', 'utf8')
          chmodSync(venv.command, 0o755)
        }
        return { stdout: '', stderr: '' }
      },
    })

    expect(created.layout).toBe('venv')
    expect(created.reused).toBe(false)
    expect(created.command).toBe(venv.command)
    expect(calls.some(entry => entry.includes('--target'))).toBe(false)
    expect(calls.some(entry => entry.includes(PINNED_TAVOTTO_SPEC))).toBe(true)

    const reused = await provisionTavottoRuntime({
      runtimeDir,
      exec: async () => {
        throw new Error('stamp hit should not install again')
      },
    })
    expect(reused.reused).toBe(true)
    expect(reused.command).toBe(venv.command)
  })

  it('copies werden_plot into the runtime before pip so the source checkout is not used as a build directory', async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), 'werden-tavotto-stage-'))
    const plotDir = mkdtempSync(join(tmpdir(), 'werden-plot-src-'))
    tempDirs.push(runtimeDir, plotDir)
    mkdirSync(join(plotDir, 'src', 'werden_plot'), { recursive: true })
    writeFileSync(join(plotDir, 'pyproject.toml'), '[project]\nname = "werden-plot"\nversion = "0.0.0"\n', 'utf8')
    writeFileSync(join(plotDir, 'src', 'werden_plot', '__init__.py'), '', 'utf8')
    mkdirSync(join(plotDir, 'build'), { recursive: true })
    writeFileSync(join(plotDir, 'build', 'junk.txt'), 'x', 'utf8')
    const venv = venvPaths(runtimeDir)
    const seen: string[] = []
    await provisionTavottoRuntime({
      runtimeDir,
      pythonCandidates: ['python3.12'],
      werdenPlotDir: plotDir,
      exec: async (_file, args) => {
        if (args[0] === '-c') return { stdout: '/usr/bin/python3.12\n', stderr: '' }
        if (args.includes(PINNED_TAVOTTO_SPEC)) {
          mkdirSync(dirname(venv.command), { recursive: true })
          writeFileSync(venv.command, '#!/bin/sh\nexit 0\n', 'utf8')
          chmodSync(venv.command, 0o755)
        }
        const staged = args.find(arg => arg.includes('werden-plot-src'))
        if (staged) seen.push(staged)
        return { stdout: '', stderr: '' }
      },
    })
    expect(seen).toEqual([join(runtimeDir, 'werden-plot-src')])
    expect(existsSync(join(runtimeDir, 'werden-plot-src', 'pyproject.toml'))).toBe(true)
    expect(existsSync(join(runtimeDir, 'werden-plot-src', 'build'))).toBe(false)
    expect(existsSync(join(plotDir, 'build', 'junk.txt'))).toBe(true)
  })

  it('falls back to a target install when the stdlib venv cannot be created', async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), 'werden-tavotto-target-'))
    tempDirs.push(runtimeDir)
    const python = '/usr/bin/python3.12'
    const created = await provisionTavottoRuntime({
      runtimeDir,
      pythonCandidates: ['python3.12'],
      exec: async (_file, args) => {
        if (args[0] === '-c') return { stdout: `${python}\n`, stderr: '' }
        if (args.includes('venv')) throw Object.assign(new Error('ensurepip missing'), { stderr: 'ensurepip is not available' })
        return { stdout: '', stderr: '' }
      },
    })
    expect(created.layout).toBe('target')
    expect(existsSync(created.command)).toBe(true)
    const launcher = readFileSync(created.command, 'utf8')
    expect(launcher).toContain(python)
    expect(launcher).toContain(process.platform === 'win32' ? '-m tavotto' : '"-m", "tavotto"')
    expect(launcher).toContain(join(runtimeDir, 'site'))
    const windows = renderTargetLauncher(python, join(runtimeDir, 'site'), 'win32')
    expect(windows.filename).toBe('tavotto.cmd')
    expect(windows.contents).toContain('chcp 65001 >nul 2>&1')
    expect(windows.contents).toContain('set "PYTHONUTF8=1"')
    expect(windows.contents).toContain('%~dp0..\\site')
    expect(windows.contents).toContain(`"${python}" -m tavotto`)
  })

  it('reports a missing Python interpreter instead of pretending Tavotto is ready', async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), 'werden-tavotto-nopy-'))
    tempDirs.push(runtimeDir)
    await expect(
      provisionTavottoRuntime({
        runtimeDir,
        pythonCandidates: ['missing-python'],
        exec: async () => {
          throw new Error('ENOENT')
        },
      }),
    ).rejects.toMatchObject({ code: 'TAVOTTO_PYTHON_MISSING' })
    await expect(provisionTavottoRuntime({ runtimeDir, spec: 'tavotto' })).rejects.toBeInstanceOf(FigureStudioError)
  })

  it('locates the in-repo werden_plot package for the managed runtime', () => {
    const found = locateWerdenPlotSource()
    expect(found).toMatch(/python[\\/]werden_plot$/)
    expect(existsSync(join(found ?? '', 'pyproject.toml'))).toBe(true)
  })

  it('ships werden_plot inside the published package directory', () => {
    const packageRoot = resolve(import.meta.dirname, '..')
    const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as { files?: string[] }
    expect(manifest.files).toContain('python')
    expect(locateWerdenPlotSource()).toBe(join(packageRoot, 'python', 'werden_plot'))
    expect(existsSync(join(packageRoot, 'python', 'werden_plot', 'previews', 'line.ci_band.png'))).toBe(true)
  })

  it('starts a managed sidecar when Tavotto is absent and leaves no process after dispose', async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), 'werden-tavotto-sidecar-'))
    const figuresDir = mkdtempSync(join(tmpdir(), 'werden-tavotto-figures-'))
    tempDirs.push(runtimeDir, figuresDir)
    const scriptBody = `#!/usr/bin/env node
const { writeFileSync } = require('node:fs')
const handshake = process.env.TAVOTTO_DESKTOP_HANDSHAKE
if (handshake) writeFileSync(handshake, JSON.stringify({ ready: true, port: 9, pid: process.pid }))
process.stdin.resume()
process.stdin.on('end', () => process.exit(0))
setInterval(() => {}, 1000)
`
    const binDir = join(runtimeDir, 'bin')
    mkdirSync(binDir, { recursive: true })
    let command = join(binDir, 'tavotto')
    if (process.platform === 'win32') {
      // Real Tavotto starts directly; the Windows test stub should not add a second node process
      // launch under the manager's 5s handshake budget. Write the handshake with cmd built-ins,
      // consume the manager's hello line, then block on stdin until dispose() closes it.
      command = join(binDir, 'tavotto.cmd')
      writeFileSync(command, [
        '@echo off',
        'if not defined TAVOTTO_DESKTOP_HANDSHAKE exit /b 2',
        '>"%TAVOTTO_DESKTOP_HANDSHAKE%" echo {"ready":true,"port":9}',
        'set /p WERDEN_TAVOTTO_HELLO=',
        'if errorlevel 1 exit /b 0',
        'set /p WERDEN_TAVOTTO_WAIT=',
        'if errorlevel 1 exit /b 0',
        'exit /b 0',
        '',
      ].join('\r\n'), 'utf8')
    } else {
      writeFileSync(command, scriptBody, 'utf8')
      chmodSync(command, 0o755)
    }

    let probes = 0
    let provisions = 0
    const sidecar = new TavottoSidecarManager({
      autoProvision: true,
      runtimeDir,
      startupTimeoutMs: 5_000,
      probe: async () => {
        probes += 1
        if (probes === 1) {
          return {
            installed: false,
            command: null,
            source: 'missing',
            version: null,
            desktopApp: null,
            degraded: true,
            reason: '本机尚未检测到 tavotto',
            installHints: [],
          }
        }
        return {
          installed: true,
          command,
          source: 'config',
          version: '0.21.3',
          desktopApp: null,
          degraded: false,
          reason: '',
          installHints: [],
        }
      },
      provisionRuntime: async () => {
        provisions += 1
        return { command, python: '/usr/bin/python3', layout: 'venv', reused: false, werdenPlot: null }
      },
    })

    try {
      const started = await sidecar.start({ figuresDir })
      expect(provisions).toBe(1)
      expect(started.state).toBe('running')
      expect(started.managed).toBe(true)
      expect(started.installSpec).toBe(PINNED_TAVOTTO_SPEC)
      expect(started.embedUrl).toContain('#dnonce=')
      const pid = started.pid
      await sidecar.dispose()
      expect(sidecar.snapshot().state).not.toBe('running')
      if (pid) {
        let alive = true
        try {
          process.kill(pid, 0)
        } catch (error) {
          void error
          alive = false
        }
        expect(alive).toBe(false)
      }
    } finally {
      await sidecar.dispose()
    }
  }, 15_000) // Covers the 5 s startup deadline plus bounded shutdown and cleanup.

  it('does not replace an explicit Tavotto command with the managed runtime', async () => {
    const figuresDir = mkdtempSync(join(tmpdir(), 'werden-tavotto-explicit-'))
    tempDirs.push(figuresDir)
    let provisions = 0
    const sidecar = new TavottoSidecarManager({
      tavottoCommand: '/opt/custom/tavotto',
      autoProvision: true,
      runtimeDir: figuresDir,
      probe: async () => ({
        installed: false,
        command: '/opt/custom/tavotto',
        source: 'config',
        version: null,
        desktopApp: null,
        degraded: true,
        reason: '无法执行 Tavotto（/opt/custom/tavotto）：ENOENT',
        installHints: [],
      }),
      provisionRuntime: async () => {
        provisions += 1
        throw new Error('should not provision')
      },
    })
    await expect(sidecar.start({ figuresDir })).rejects.toMatchObject({ code: 'TAVOTTO_NOT_INSTALLED' })
    expect(provisions).toBe(0)
    await sidecar.dispose()
  })

  it('runs full figure Object lifecycle: create, sourceObjectId binding, inspirationMaterialId injection, inspect, freeze, rollback, and Tavotto degraded fallback', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'werden-figobj-'))
    tempDirs.push(dataRoot)

    const ctx = new Context()
    const wsFiber = ctx.plugin(workspacePlugin, { dataRoot })
    await wsFiber.await()
    const ws = ctx.werdenWorkspace
    const objects = ctx.werdenObjects
    ws.upsertTopic({ id: 'topic-aero', slug: 'aero-cfd', title: '气动热流耦合', phase: 'experimenting', updatedAt: 1 })

    const engine = new Orchestrator(ws, {
      async create(req) {
        return req
      },
      async admit() {
        return 'absent'
      },
      async prompt() {},
      cancel() {},
    })
    ctx.provide('werdenAgents' as never, engine as never)

    const fiber = ctx.plugin(figureStudioPlugin, {
      tavottoCommand: 'nonexistent-tavotto-binary-for-test',
      preferredPort: 0,
      startupTimeoutMs: 2_000,
      autoProvision: false,
      tavottoSpec: PINNED_TAVOTTO_SPEC,
    })
    await fiber.await()

    try {
      // 1. Verify Orchestrator.domainFor automatically injects figure-studio tools into werden-figures & werden-experiment
      const figuresSpec = ws.agents.get('werden-figures')!
      const experimentSpec = ws.agents.get('werden-experiment')!
      const figuresDomain = engine.domainFor(figuresSpec)
      const expDomain = engine.domainFor(experimentSpec)
      expect(figuresDomain.tools.map(t => t.name)).toEqual([
        'werden_tavotto_status',
        'werden_tavotto_open',
        'werden_plot_catalog',
        'werden_plot_scaffold',
        'werden_figure_record_audit',
        'werden_figure_freeze',
        'werden_material_image_resolve',
        'werden_figure_generate_concept',
        'werden_figure_vectorize_svg',
        'werden_figure_setup_panels',
      ])
      expect(expDomain.tools.map(t => t.name)).toEqual([
        'werden_tavotto_status',
        'werden_tavotto_open',
        'werden_plot_catalog',
        'werden_plot_scaffold',
        'werden_figure_record_audit',
        'werden_figure_freeze',
      ])

      const byName = new Map<string, ToolDefinition>(figuresDomain.tools.map(t => [t.name, t]))
      const exec = { signal: new AbortController().signal } as Parameters<ToolDefinition['execute']>[1]

      // 2. Prepare @Dataset object with real measured CSV file under assets/
      const dataset = await objects.create('dataset', 'topic-aero', null)
      await objects.writeAsset(
        dataset.id,
        'latency.csv',
        new TextEncoder().encode('group,seed,latency_ms\na,1,1.2\na,2,1.4\nb,1,2.1\nb,2,2.3\n'),
        dataset.draftRevision,
      )

      const experiment = await objects.create('experiment', 'topic-aero', null)
      const resultBytes = new TextEncoder().encode('time_s,flux\n0,1.2\n1,1.8\n')
      const resultHash = createHash('sha256').update(resultBytes).digest('hex')
      await objects.writeDraft(experiment.id, 'results/table.csv', resultBytes, experiment.draftRevision)
      const experimentShell = await objects.inspect(experiment.id)
      await objects.writeStructuredDoc(experiment.id, 'experiment', {
        schemaVersion: 1,
        protocol: {
          kind: 'exploratory', objective: 'test result-table binding',
          variables: { independent: [], dependent: [], controlled: [] }, baselines: [],
          successAndKillCriteria: { primaryMetric: 'flux', expectedDirection: 'higher', killThreshold: 'none' },
          lock: { locked: false, postLockAmendments: [] },
        },
        repoRefs: [], runs: [],
        resultTables: [{
          tableId: 'result-table-1', title: 'Flux', kind: 'summary_table', filePath: 'draft/results/table.csv',
          format: 'csv', rowCount: 2, columns: [{ name: 'time_s', role: 'x_axis' }, { name: 'flux', role: 'y_metric' }],
          sourceRunIds: [], l1InputHash: 'a'.repeat(64), sha256: resultHash,
        }],
        evidenceChain: {
          evalIntegrityAudit: {
            auditorAgentId: 'test', overallStatus: 'pending',
            checks: {
              dataLeakage: { status: 'na', note: '' }, metricSemantics: { status: 'na', note: '' },
              alignmentAndEdgeCases: { status: 'na', note: '' }, formulaVsCode: { status: 'na', note: '' },
              conversionPenaltyChecks: [],
            },
          },
          claims: [], finalVerdict: { status: 'pending', summary: '' },
        },
      }, experimentShell.draftRevision)

      // 3. Prepare real library/ paper + evidence parse + material inspiration record with SourceAnchor
      const refPaper = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2505.01234',
          title: 'AeroHeat: Stagnation Flux Scaling in Hypersonic Flows',
          authors: ['Chen', 'Wang'],
          year: 2025,
          doi: null,
          arxiv: '2505.01234',
          pmid: null,
          url: 'https://arxiv.org/abs/2505.01234',
        },
        'topic-aero',
      )
      ws.evidence.saveParse({
        paperId: refPaper.paperId,
        parseId: 'parse-aero-1',
        quality: 'layout',
        blocks: [
          {
            kind: 'image',
            page: 4,
            bbox: [60, 120, 880, 520],
            text: 'Fig. 2. Measured stagnation heat flux versus Mach number across three geometries.',
          },
        ],
      })
      const parsedMat = ws.evidence.materialsForParse('parse-aero-1')[0]!
      const refMaterial = ws.materialGallery.upsertParsedFigure({
        materialId: parsedMat.materialId,
        anchorId: parsedMat.anchorId,
        paperId: refPaper.paperId,
        parseId: 'parse-aero-1',
        kind: 'figure',
        title: 'Fig. 2 Mach-heat flux scaling',
        caption: 'Measured stagnation heat flux versus Mach number across three geometries.',
        captionZh: '三种构型下驻点热流随马赫数演化曲线。',
        summaryTagZh: '双序列误差带趋势对比模板参考',
        paperType: 'method',
        figureTaxonomy: 'architecture',
        page: 4,
      })

      // 4. Scaffold into a topic without objectId -> auto-creates a kind='figure' Object under objects/<objectId>/draft/
      const scaffoldTool = byName.get('werden_plot_scaffold')!
      const scaffoldResult = (await scaffoldTool.execute(
        {
          templateId: 'dist.raincloud',
          filename: 'plot.py',
          journal: 'nature',
          palette: 'okabe_ito',
          topicId: 'topic-aero',
          sourceObjectId: dataset.id,
          inspirationMaterialId: refMaterial.materialId,
        },
        exec,
      )) as {
        objectId: string
        relativePath: string
        address: string
        sourceObjectId: string
        sourceDataFiles: string[]
        dataBindingMode: string
        l1InputHash: string
        figureDocumentWritten: boolean
        inspirationMaterialId: string
        inspirationAnchorId: string
        degraded: boolean
      }

      expect(scaffoldResult.objectId).toMatch(/^[a-f\d-]{36}$/i)
      expect(scaffoldResult.relativePath).toBe(`objects/${scaffoldResult.objectId}/draft/plot.py`)
      expect(scaffoldResult.address).toBe(`werden:figure/${scaffoldResult.objectId}`)
      expect(scaffoldResult.degraded).toBe(false)
      expect(scaffoldResult.dataBindingMode).toBe('live_bound')
      expect(scaffoldResult.figureDocumentWritten).toBe(true)
      expect(scaffoldResult.sourceObjectId).toBe(dataset.id)
      expect(scaffoldResult.sourceDataFiles).toEqual([`../../${dataset.id}/assets/latency.csv`])
      expect(scaffoldResult.inspirationMaterialId).toBe(refMaterial.materialId)
      expect(scaffoldResult.inspirationAnchorId).toBe(refMaterial.anchorId)

      const scaffoldMeta = scaffoldTool.output?.presentationMeta?.({}, scaffoldResult as never) as Record<string, unknown>
      expect(scaffoldMeta).toMatchObject({
        deliverable: true,
        deliverableKind: 'figure',
        kind: 'figure',
        address: `werden:figure/${scaffoldResult.objectId}`,
      })

      const scriptV1 = await objects.read(scaffoldResult.objectId, 'plot.py')
      expect(scriptV1).toContain(`../../${dataset.id}/assets/latency.csv`)
      expect(scriptV1).toContain('group, seed, latency_ms')
      expect(scriptV1).toContain('def load_source_table')
      expect(scriptV1).toContain(`INSPIRATION_MATERIAL_ID = ${JSON.stringify(refMaterial.materialId)}`)
      expect(scriptV1).toContain(`INSPIRATION_ANCHOR_ID = ${JSON.stringify(refMaterial.anchorId)}`)
      expect(scriptV1).toContain('AeroHeat: Stagnation Flux Scaling in Hypersonic Flows')
      expect(scriptV1).toContain('双序列误差带趋势对比模板参考')
      const figureDoc = JSON.parse(await objects.read(scaffoldResult.objectId, 'figure.json')) as {
        dataBindingMode: string
        dataBindings: Array<{ sourceKind: string; boundInputHash: string }>
        styling: { inheritedSemanticColorCharterRef?: string }
      }
      expect(figureDoc.dataBindingMode).toBe('live_bound')
      expect(figureDoc.dataBindings[0]?.sourceKind).toBe('dataset')
      expect(figureDoc.dataBindings[0]?.boundInputHash).toMatch(/^[a-f\d]{64}$/)

      // Resolve a registered experiment result table via ObjectStore and preserve its L1 hash.
      const experimentScaffold = (await scaffoldTool.execute({
        templateId: 'line.ci_band', filename: 'experiment_plot.py', journal: 'nature',
        topicId: 'topic-aero', sourceExperimentId: experiment.id, resultTableId: 'result-table-1',
        inheritedSemanticColorCharterRef: 'werden:manuscript/test#storyboard',
      }, exec)) as { objectId: string; sourceDataFiles: string[]; dataBindingMode: string; l1InputHash: string; figureDocumentWritten: boolean }
      expect(experimentScaffold.dataBindingMode).toBe('live_bound')
      expect(experimentScaffold.l1InputHash).toBe('a'.repeat(64))
      expect(experimentScaffold.figureDocumentWritten).toBe(true)
      expect(experimentScaffold.sourceDataFiles).toEqual([`../../${experiment.id}/draft/results/table.csv`])
      const experimentScript = await objects.read(experimentScaffold.objectId, 'experiment_plot.py')
      expect(experimentScript).toContain('result-table-1')
      expect(experimentScript).toContain('SOURCE_L1_INPUT_HASH = "' + 'a'.repeat(64) + '"')
      const experimentFigureDoc = JSON.parse(await objects.read(experimentScaffold.objectId, 'figure.json')) as {
        dataBindings: Array<{ sourceKind: string; resultTableId?: string; boundInputHash: string }>
        styling: { inheritedSemanticColorCharterRef?: string }
      }
      expect(experimentFigureDoc.dataBindings[0]).toMatchObject({
        sourceKind: 'experiment_result_table', resultTableId: 'result-table-1', boundInputHash: 'a'.repeat(64),
      })
      expect(experimentFigureDoc.styling.inheritedSemanticColorCharterRef).toBe('werden:manuscript/test#storyboard')
      // Standalone scaffold binding an experiment result table must connect source --derives--> figure and track upstream changes.
      expect(ws.topicObjectSnapshot('topic-aero').objectEdges).toEqual(expect.arrayContaining([
        expect.objectContaining({ fromObjectId: experiment.id, toObjectId: experimentScaffold.objectId, relation: 'derives' }),
      ]))
      expect(await objects.computeUpstreamStale(experimentScaffold.objectId, { topicId: 'topic-aero' })).toEqual([])
      await expect(scaffoldTool.execute({
        templateId: 'line.ci_band', filename: 'missing_table.py', topicId: 'topic-aero',
        sourceExperimentId: experiment.id, resultTableId: 'missing-table',
      }, exec)).rejects.toMatchObject({ code: 'RESULT_TABLE_NOT_FOUND' })

      // 4a. A TSV result table with no declared columns must infer real tab-separated headers.
      const tsvBytes = new TextEncoder().encode('time_s\tflux\n0\t1.2\n1\t1.8\n')
      const tsvHash = createHash('sha256').update(tsvBytes).digest('hex')
      let experimentCurrent = await objects.inspect(experiment.id)
      await objects.writeDraft(experiment.id, 'results/table.tsv', tsvBytes, experimentCurrent.draftRevision)
      experimentCurrent = await objects.inspect(experiment.id)
      const experimentDoc = JSON.parse(await objects.read(experiment.id, 'experiment.json')) as {
        resultTables: Array<Record<string, unknown>>
      }
      experimentDoc.resultTables.push({
        tableId: 'tsv-table', title: 'TSV flux', kind: 'summary_table', filePath: 'draft/results/table.tsv',
        format: 'csv', rowCount: 2, columns: [], sourceRunIds: [], l1InputHash: 'b'.repeat(64), sha256: tsvHash,
      })
      await objects.writeStructuredDoc(experiment.id, 'experiment', experimentDoc, experimentCurrent.draftRevision)
      const tsvScaffold = (await scaffoldTool.execute({
        templateId: 'line.ci_band', filename: 'tsv_plot.py', topicId: 'topic-aero',
        sourceExperimentId: experiment.id, resultTableId: 'tsv-table',
      }, exec)) as { objectId: string; figureDocumentWritten: boolean }
      expect(tsvScaffold.figureDocumentWritten).toBe(true)
      expect(await objects.read(tsvScaffold.objectId, 'tsv_plot.py')).toContain('# columns/keys: time_s, flux')
      // Updating the upstream experiment must mark the earlier standalone figure as stale via the auto-created derives edge.
      expect(await objects.computeUpstreamStale(experimentScaffold.objectId, { topicId: 'topic-aero' })).toEqual(
        expect.arrayContaining([expect.objectContaining({ upstreamObjectId: experiment.id, reason: 'content_changed', depth: 1 })]),
      )

      // 4b. Seed downstream links/audit/rhetorical brief fields; a later scaffold must merge rather than overwrite them.
      const linkedDoc = JSON.parse(await objects.read(scaffoldResult.objectId, 'figure.json')) as Record<string, unknown>
      const linkedShell = await objects.inspect(scaffoldResult.objectId)
      await objects.writeStructuredDoc(scaffoldResult.objectId, 'figure', {
        ...linkedDoc,
        slotLabel: '图 3a',
        brief: {
          ...(linkedDoc.brief as Record<string, unknown>),
          singleClaim: 'Storyboard 既定核心主张：热流峰值降低 12.4%',
          rhetoricalRole: 'results',
          lane: 'slow_design',
          linkedManuscriptObjectId: 'manuscript-1',
          linkedClaimIds: ['claim-1'],
        },
        styling: {
          ...(linkedDoc.styling as Record<string, unknown>),
          inheritedSemanticColorCharterRef: 'werden:manuscript/test#figure-3a',
        },
        qualityAudit: {
          visualSelfCheck: {
            checkedAt: '2026-12-10T00:00:00.000Z', noTextOverlap: true,
            honestAxisRange: true, noChartjunk: true, notes: 'preserve this audit',
          },
        },
      }, linkedShell.draftRevision)

      // 5. Empty dataset sourceObjectId explicitly marks degraded=true and refuses fabricated silent pass
      const emptyDataset = await objects.create('dataset', 'topic-aero', null)
      const emptyRes = (await scaffoldTool.execute(
        {
          templateId: 'bar.simple',
          filename: 'plot_empty.py',
          objectId: scaffoldResult.objectId,
          sourceObjectId: emptyDataset.id,
        },
        exec,
      )) as { degraded: boolean; reason: string; sourceDataFiles: string[] }
      expect(emptyRes.degraded).toBe(true)
      expect(emptyRes.sourceDataFiles).toEqual([])
      expect(emptyRes.reason).toContain(emptyDataset.id)
      const mergedFigureDoc = JSON.parse(await objects.read(scaffoldResult.objectId, 'figure.json')) as {
        slotLabel?: string
        brief: Record<string, unknown>
        styling: Record<string, unknown>
        qualityAudit: Record<string, unknown>
      }
      expect(mergedFigureDoc.slotLabel).toBe('图 3a')
      expect(mergedFigureDoc.brief).toMatchObject({
        singleClaim: 'Storyboard 既定核心主张：热流峰值降低 12.4%',
        rhetoricalRole: 'results',
        lane: 'slow_design',
        linkedManuscriptObjectId: 'manuscript-1',
        linkedClaimIds: ['claim-1'],
      })
      expect(mergedFigureDoc.brief.referenceMaterialIds).toContain(refMaterial.materialId)
      expect(mergedFigureDoc.styling.inheritedSemanticColorCharterRef).toBe('werden:manuscript/test#figure-3a')
      expect(mergedFigureDoc.qualityAudit).toEqual({
        visualSelfCheck: {
          checkedAt: '2026-12-10T00:00:00.000Z', noTextOverlap: true,
          honestAxisRange: true, noChartjunk: true, notes: 'preserve this audit',
        },
      })

      // 5b. A corrupted existing figure.json must surface an error rather than being silently overwritten.
      const corruptFig = await objects.create('figure', 'topic-aero', null)
      const corruptDraftDir = join(ws.pathFor('objectsRoot'), corruptFig.id, 'draft')
      writeFileSync(join(corruptDraftDir, 'figure.json'), '{not-valid-json', 'utf8')
      await expect(
        ctx.werdenFigureStudio.scaffoldTemplate({ templateId: 'bar.simple', filename: 'corrupt_check.py', objectId: corruptFig.id }),
      ).rejects.toThrow()
      expect(readFileSync(join(corruptDraftDir, 'figure.json'), 'utf8')).toBe('{not-valid-json')
      const emptyMeta = scaffoldTool.output?.presentationMeta?.({}, emptyRes as never) as Record<string, unknown>
      expect(emptyMeta.deliverable).toBe(false)
      expect(String(emptyMeta.degradedReason)).toContain(emptyDataset.id)

      // Re-bind live dataset before Step 6 preflight/freeze verification (Step 5 left figure in placeholder_skeleton)
      await scaffoldTool.execute(
        {
          templateId: 'dist.raincloud',
          filename: 'plot.py',
          journal: 'nature',
          palette: 'okabe_ito',
          objectId: scaffoldResult.objectId,
          sourceObjectId: dataset.id,
          inspirationMaterialId: refMaterial.materialId,
        },
        exec,
      )

      // 6. Write preflight.json, draft SVG, and high-DPI asset PNG into the figure Object, then inspect & freeze v1
      let current = await objects.inspect(scaffoldResult.objectId)
      await objects.writeDraft(
        scaffoldResult.objectId,
        'preflight.json',
        JSON.stringify({
          journal: 'nature',
          pass: true,
          geometry: { width_mm: 89, height_mm: 62, pass: true },
          fonts: { min_pt: 6.5, max_pt: 8.0, fonttype: 42, pass: true },
          lines: { min_pt: 0.8, max_pt: 1.35, pass: true },
          color: { palette: 'okabe_ito', cvd_status: 'pass_all', pass: true },
          warnings: [],
          errors: [],
        }),
        current.draftRevision,
      )
      current = await objects.inspect(scaffoldResult.objectId)
      await objects.writeDraft(
        scaffoldResult.objectId,
        'plot.svg',
        '<svg xmlns="http://www.w3.org/2000/svg" width="89mm" height="62mm"></svg>',
        current.draftRevision,
      )
      current = await objects.inspect(scaffoldResult.objectId)
      await objects.writeAsset(
        scaffoldResult.objectId,
        'plot.png',
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        current.draftRevision,
      )

      const studio = ctx.werdenFigureStudio
      const inspected = await studio.inspectFigureObject(scaffoldResult.objectId)
      expect(inspected.preflight?.pass).toBe(true)
      expect(inspected.primaryPreviewUrl).toBe(
        `/werden/api/figure-studio/object/${scaffoldResult.objectId}/preview/plot.png`,
      )
      expect(inspected.scripts.some(s => s.filename === 'plot.py')).toBe(true)
      expect(inspected).not.toHaveProperty('body')

      const auditTool = byName.get('werden_figure_record_audit')!
      const auditResult = (await auditTool.execute({
        objectId: scaffoldResult.objectId,
        noTextOverlap: true, honestAxisRange: true, noChartjunk: true, notes: 'visual pass',
      }, exec)) as { draftRevision: number; preflightStatus: string; visualCheckRecorded: boolean; degraded: boolean }
      expect(auditResult).toMatchObject({ preflightStatus: 'pass', visualCheckRecorded: true, degraded: false })
      const auditedDoc = JSON.parse(await objects.read(scaffoldResult.objectId, 'figure.json')) as {
        qualityAudit: { preflight?: { actualWidthMm: number; actualHeightMm: number; fontType42: boolean; cvdGrade: string }; visualSelfCheck?: { noTextOverlap: boolean } }
      }
      expect(auditedDoc.qualityAudit.preflight).toMatchObject({ actualWidthMm: 89, actualHeightMm: 62, fontType42: true, cvdGrade: 'pass' })
      expect(auditedDoc.qualityAudit.visualSelfCheck).toMatchObject({ noTextOverlap: true })
      await expect(auditTool.execute({ objectId: dataset.id }, exec)).rejects.toMatchObject({ code: 'OBJECT_KIND_MISMATCH' })

      const resolvedPng = await studio.resolveFigureObjectAsset(scaffoldResult.objectId, 'plot.png')
      expect(resolvedPng?.contentType).toBe('image/png')
      const resolvedSvg = await studio.resolveFigureObjectAsset(scaffoldResult.objectId, 'plot.svg')
      expect(resolvedSvg?.contentType).toContain('image/svg+xml')
      expect(await studio.resolveFigureObjectAsset(scaffoldResult.objectId, '../object.json')).toBeNull()

      // Freeze v1 via werden_figure_freeze tool (and verify optional werdenRetriever.indexObject hook)
      const indexedObjects: string[] = []
      ctx.provide('werdenRetriever' as never, {
        indexObject: async (id: string) => {
          indexedObjects.push(id)
          return { degraded: false, reason: null }
        },
      } as never)
      const freezeTool = byName.get('werden_figure_freeze')!
      const freezeShell = await objects.inspect(scaffoldResult.objectId)
      await expect(freezeTool.execute(
        { objectId: scaffoldResult.objectId, expectedDraftRevision: freezeShell.draftRevision + 1 },
        exec,
      )).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
      const frozenV1 = (await freezeTool.execute(
        { objectId: scaffoldResult.objectId, expectedDraftRevision: freezeShell.draftRevision, note: '首版通过 Nature 预检' },
        exec,
      )) as { version: number; versions: number[]; draftFiles: string[]; preflightPass: string; address: string }
      expect(frozenV1.version).toBe(1)
      expect(indexedObjects).toContain(scaffoldResult.objectId)
      expect(frozenV1.versions).toEqual([1])
      expect(frozenV1.draftFiles).toContain('plot.py')
      expect(frozenV1.draftFiles).toContain('preflight.json')
      expect(frozenV1.draftFiles).toContain('plot.svg')
      expect(frozenV1.preflightPass).toBe('pass')
      expect(frozenV1.address).toBe(`werden:figure/${scaffoldResult.objectId}`)
      // The fixture links to a missing manuscript. The snapshot remains available.
      expect(frozenV1).toMatchObject({ degraded: true, reason: expect.stringContaining('未找到') })

      const freezeMeta = freezeTool.output?.presentationMeta?.({}, frozenV1 as never) as Record<string, unknown>
      expect(freezeMeta).toMatchObject({
        deliverable: true,
        degradedReason: expect.stringContaining('未找到'),
        deliverableKind: 'figure',
        kind: 'figure',
        version: 1,
        address: `werden:figure/${scaffoldResult.objectId}`,
      })

      // Update draft -> freeze v2 -> rollback to v1 -> verify v1 content restored
      const beforeV2 = await objects.inspect(scaffoldResult.objectId)
      await objects.writeDraft(scaffoldResult.objectId, 'plot.py', '# updated v2 draft\n', beforeV2.draftRevision)
      const v2Shell = await objects.inspect(scaffoldResult.objectId)
      const primary = { topicId: 'topic-aero', expectedDraftRevision: v2Shell.draftRevision }
      const secondary = { topicId: 'topic-shared', expectedDraftRevision: v2Shell.draftRevision }
      ws.upsertTopic({ id: secondary.topicId, slug: 'shared', title: 'Shared', phase: 'writing', updatedAt: 1 })
      ws.shareObject(secondary.topicId, scaffoldResult.objectId)
      await expect(studio.freezeFigureObject(scaffoldResult.objectId, secondary)).rejects.toMatchObject({ code: 'OBJECT_READ_ONLY' })
      await expect(studio.rollbackFigureObject(scaffoldResult.objectId, 1, secondary)).rejects.toMatchObject({ code: 'OBJECT_READ_ONLY' })
      await studio.freezeFigureObject(scaffoldResult.objectId, { note: 'v2', ...primary })
      await expect(studio.rollbackFigureObject(scaffoldResult.objectId, 1, primary)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
      expect(await objects.read(scaffoldResult.objectId, 'plot.py')).toBe('# updated v2 draft\n')
      const rolled = await studio.rollbackFigureObject(scaffoldResult.objectId, 1, {
        topicId: 'topic-aero', expectedDraftRevision: v2Shell.draftRevision + 1,
      })
      expect(rolled.currentVersion).toBe(3)
      expect(await objects.read(scaffoldResult.objectId, 'plot.py')).toBe(scriptV1)

      // 6b. Draft and immutable-version writes must carry the caller's turn provenance.
      const provenance = {
        topicId: 'topic-aero', sessionId: 'session-provenance', turnSeq: 7,
        agentId: 'werden-figures', createdAt: 1_700_000_000_000,
      }
      const provenanceScaffold = await studio.scaffoldTemplate({
        templateId: 'bar.simple', filename: 'provenance_plot.py', topicId: 'topic-aero', provenance,
      })
      expect(provenanceScaffold.objectId).toBeTruthy()
      const provenanceShell = await objects.inspect(provenanceScaffold.objectId!)
      expect(provenanceShell.provenance).toEqual(provenance)
      await studio.freezeFigureObject(provenanceScaffold.objectId!, {
        expectedDraftRevision: provenanceShell.draftRevision, provenance,
      })
      expect((await objects.inspect(provenanceScaffold.objectId!)).versionProvenance?.[1]).toEqual(provenance)

      const unchecked = await objects.create('figure', 'topic-aero')
      await objects.writeDraft(unchecked.id, 'preflight.json', '{"pass":"yes"}', 0)
      expect(await studio.inspectFigureObject(unchecked.id)).toMatchObject({ preflight: null, preflightError: expect.any(String) })
      const objectScope = { topicId: 'topic-aero' }
      const amend = { ...objectScope, objectId: unchecked.id, filename: 'plot.py', templateId: 'bar.simple' }
      await expect(studio.scaffoldTemplate({ ...amend, expectedDraftRevision: 0 })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
      await expect(studio.scaffoldTemplate({ ...amend, ...secondary })).rejects.toMatchObject({ code: 'OBJECT_READ_ONLY' })
      const amended = await studio.scaffoldTemplate({ ...amend, expectedDraftRevision: 1 })
      expect(amended.objectId).toBe(unchecked.id)
      const amendedRevision = (await objects.inspect(unchecked.id)).draftRevision
      await objects.writeDraft(unchecked.id, 'same.svg', '<svg>draft</svg>', amendedRevision)
      await objects.writeAsset(unchecked.id, 'same.svg', Buffer.from('<svg>asset</svg>'), amendedRevision + 1)
      const duplicate = await studio.inspectFigureObject(unchecked.id)
      expect(duplicate.previews).toMatchObject([{ filename: 'same.svg', location: 'assets' }])
      expect(String(await objects.readFigurePreview(unchecked.id, 'same.svg', duplicate.draftRevision, objectScope))).toBe('<svg>asset</svg>')
      await expect(objects.readFigurePreview(unchecked.id, 'same.svg', amendedRevision, objectScope)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
      await expect(objects.readFigurePreview(unchecked.id, '../plot.svg', duplicate.draftRevision, objectScope)).rejects.toMatchObject({ code: 'INVALID_NAME' })
      await objects.archive(unchecked.id, duplicate.draftRevision)
      expect(await studio.resolveFigureObjectAsset(unchecked.id, 'preflight.json')).toBeNull()

      // Symlink rejection in resolveFigureObjectAsset
      const linkPath = join(inspected.draftDir, 'evil.svg')
      try {
        symlinkSync(join(inspected.draftDir, 'plot.svg'), linkPath)
        expect(await studio.resolveFigureObjectAsset(scaffoldResult.objectId, 'evil.svg')).toBeNull()
        rmSync(linkPath, { force: true })
      } catch (error) {
        // Windows without Developer Mode may forbid creating symlinks (EPERM); ignore only that OS privilege case
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
        if (code !== 'EPERM' && code !== 'EACCES') throw error
      }

      // 7. Tavotto unavailable -> explicit degraded response targeting objects/<objectId>/draft
      const openTool = byName.get('werden_tavotto_open')!
      const openResult = (await openTool.execute({ objectId: scaffoldResult.objectId }, exec)) as {
        state: string
        degraded: boolean
        reason: string
        figuresDir: string
        address: string
      }
      expect(openResult.degraded).toBe(true)
      expect(openResult.state).toBe('degraded')
      expect(openResult.address).toBe(`werden:figure/${scaffoldResult.objectId}`)
      expect(openResult.figuresDir.replace(/\\/g, '/')).toContain(`objects/${scaffoldResult.objectId}/draft`)
      const openMeta = openTool.output?.presentationMeta?.({}, openResult as never) as Record<string, unknown>
      expect(openMeta.deliverable).toBe(false)
      expect(openMeta.degradedReason).toBeTruthy()

      // 7.5 Verify werden_plot_catalog compact grouped render + optional section/limit filter while preserving full schema
      const catalogTool = byName.get('werden_plot_catalog')!
      const fullCatalog = (await catalogTool.execute({}, exec)) as {
        templateCount: number
        paletteCount: number
        journalLayoutCount: number
        repoCount: number
        templates: string[]
      }
      expect(fullCatalog.templateCount).toBeGreaterThanOrEqual(50)
      const fullRendered = catalogTool.output?.render?.({}, fullCatalog as never) as Array<{ type: string; text: string }>
      expect(fullRendered[0]!.text).toContain('模板分组：')
      expect(Buffer.byteLength(fullRendered[0]!.text, 'utf8')).toBeLessThan(2000)
      const palettesOnly = (await catalogTool.execute({ section: 'palettes', limit: 3 }, exec)) as {
        templateCount: number
        paletteCount: number
        palettes: string[]
      }
      expect(palettesOnly.templateCount).toBe(0)
      expect(palettesOnly.paletteCount).toBe(3)
      expect(palettesOnly.palettes).toHaveLength(3)

      // 8. Disposing figure-studio (simulating disabled: true) leaves zero sidecar residue and lets werden-figures degrade gracefully
      await fiber.dispose()
      expect(engine.domainFor(figuresSpec).tools).toEqual([])
      expect(engine.domainFor(experimentSpec).tools).toEqual([])
    } finally {
      await fiber.dispose()
      await engine.dispose()
      await wsFiber.dispose()
    }
  }, 15_000)
})
