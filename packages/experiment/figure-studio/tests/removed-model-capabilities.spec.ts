import { describe, expect, it } from 'vitest'
import { createFigureStudioTools } from '../src/tools.ts'

describe('figure studio model-capability boundary', () => {
  it('registers only plotting, audit, material-image and panel tools; image generation and SVG decomposition are deferred', () => {
    const names = createFigureStudioTools({} as never).map(tool => tool.name)
    expect(names).toEqual([
      'werden_tavotto_status',
      'werden_tavotto_open',
      'werden_plot_catalog',
      'werden_plot_scaffold',
      'werden_figure_record_audit',
      'werden_figure_freeze',
      'werden_material_image_resolve',
      'werden_figure_setup_panels',
    ])
  })

  it('does not expose plugin-owned model settings in the config surface', async () => {
    const mod = await import('../src/index.ts') as Record<string, unknown>
    const configText = JSON.stringify(mod.Config ?? null)
    expect(configText).not.toMatch(/imageGen|figureVectorize|apiKey|endpoint/i)
    expect(typeof mod.resolveMaterialReferenceImage).toBe('function')
  })
})
