import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { TavottoSidecarManager } from '../src/tavotto-sidecar.ts'

it('re-probes Tavotto live when tavottoCommand preference changes and forwards pythonCommand during provisioning', async () => {
  const root = mkdtempSync(join(tmpdir(), 'figure-studio-live-prefs-'))
  let prefTavotto = ''
  let prefPython = ''
  const probedCommands: Array<string | undefined> = []
  let seenPythonCandidates: readonly string[] | undefined

  const sidecar = new TavottoSidecarManager({
    runtimeDir: join(root, 'runtime'),
    autoProvision: true,
    resolveTavottoCommand: () => prefTavotto || undefined,
    resolvePythonCommand: () => prefPython || undefined,
    probe: async ({ configuredCommand } = {}) => {
      probedCommands.push(configuredCommand)
      if (configuredCommand === '/custom/bin/tavotto') {
        return {
          installed: true,
          source: 'config',
          command: '/custom/bin/tavotto',
          version: '0.21.3',
          desktopApp: null,
          degraded: false,
          reason: '',
          installHints: [],
        }
      }
      return {
        installed: false,
        source: null,
        command: null,
        version: null,
        desktopApp: null,
        degraded: true,
        reason: '未找到 Tavotto',
        installHints: [],
      }
    },
    provisionRuntime: async opts => {
      seenPythonCandidates = opts.pythonCandidates
      throw new Error('PROVISION_STOPPED_FOR_TEST')
    },
  })

  try {
    // Initially unconfigured -> degraded.
    const first = await sidecar.status()
    expect(first.installed).toBe(false)
    expect(first.degraded).toBe(true)
    expect(probedCommands).toEqual([undefined])

    // Update tavottoCommand live -> status() invalidates cache and re-probes with new command!
    prefTavotto = '/custom/bin/tavotto'
    const second = await sidecar.status()
    expect(second.installed).toBe(true)
    expect(second.degraded).toBe(false)
    expect(second.command).toBe('/custom/bin/tavotto')
    expect(probedCommands).toEqual([undefined, '/custom/bin/tavotto'])

    // Clear tavottoCommand and set pythonCommand -> provisioning prioritizes user's pythonCommand!
    prefTavotto = ''
    prefPython = '/opt/custom/bin/python3.12'
    await expect(sidecar.start({ figuresDir: join(root, 'figs') })).rejects.toThrow('PROVISION_STOPPED_FOR_TEST')
    expect(seenPythonCandidates?.[0]).toBe('/opt/custom/bin/python3.12')
  } finally {
    await sidecar.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

it('provisions managed Tavotto in background without starting an idle sidecar process', async () => {
  const root = mkdtempSync(join(tmpdir(), 'figure-studio-bg-provision-'))
  let provisionedCmd = ''
  const sidecar = new TavottoSidecarManager({
    runtimeDir: join(root, 'runtime'),
    autoProvision: true,
    probe: async ({ configuredCommand } = {}) => {
      if (configuredCommand && configuredCommand === provisionedCmd) {
        return {
          installed: true,
          source: 'config',
          command: configuredCommand,
          version: '0.21.3',
          desktopApp: null,
          degraded: false,
          reason: '',
          installHints: [],
        }
      }
      return {
        installed: false,
        source: null,
        command: null,
        version: null,
        desktopApp: null,
        degraded: true,
        reason: '未找到 Tavotto',
        installHints: [],
      }
    },
    provisionRuntime: async opts => {
      provisionedCmd = join(opts.runtimeDir, 'bin', 'tavotto')
      return {
        command: provisionedCmd,
        python: '/usr/bin/python3',
        layout: 'venv',
        reused: false,
        werdenPlot: null,
      }
    },
  })
  try {
    const snap = await sidecar.provision()
    expect(snap.installed).toBe(true)
    expect(snap.state).toBe('stopped')
    expect(snap.command).toBe(provisionedCmd)
  } finally {
    await sidecar.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
