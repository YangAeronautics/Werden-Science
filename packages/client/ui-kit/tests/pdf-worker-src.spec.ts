import { describe, expect, it, vi } from 'vitest'
import { PDF_WORKER_ROUTE, installPdfWorkerSource } from '../src/client/pdf-worker-src.ts'

describe('pdf.js worker source mapping', () => {
  it('maps the synced static worker path onto the bridge-served blob', async () => {
    vi.stubGlobal('URL', Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:worker'),
      revokeObjectURL: vi.fn(),
    }))
    const options = { workerSrc: '' }
    const load = vi.fn(async () => new Blob(['worker'], { type: 'text/javascript' }))
    const installed = installPdfWorkerSource(options, load)
    await installed.ready
    expect(load).toHaveBeenCalledTimes(1)

    options.workerSrc = '/pdf.worker.min.mjs'
    expect(options.workerSrc).toBe('blob:worker')
    // Any other source is left untouched, so a future host asset keeps working.
    options.workerSrc = 'https://example.invalid/other.mjs'
    expect(options.workerSrc).toBe('https://example.invalid/other.mjs')

    installed.dispose()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:worker')
  })

  it('keeps the bridge route stable and degrades when the worker is unavailable', async () => {
    expect(PDF_WORKER_ROUTE).toBe('/werden/api/pdf-worker')
    const options = { workerSrc: '/original.mjs' }
    const installed = installPdfWorkerSource(options, async () => undefined)
    await installed.ready
    options.workerSrc = '/pdf.worker.min.mjs'
    // No bytes: report an empty source rather than a URL that 404s as a fake worker.
    expect(options.workerSrc).toBe('')
    installed.dispose()
    expect(options.workerSrc).toBe('/original.mjs')
  })
})
