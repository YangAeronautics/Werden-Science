import { afterEach, describe, expect, it, vi } from 'vitest'
import { uploadWithProgress } from '../src/client/upload.ts'

class FakeXMLHttpRequest {
  open = vi.fn()
  setRequestHeader = vi.fn()
  send = vi.fn()
  upload: { onprogress?: (event: { loaded: number; total: number; lengthComputable: boolean }) => void } = {}
  onload?: () => void
  onloadend?: () => void
  onabort?: () => void
  status = 0
  response: unknown
  abort = vi.fn(() => {
    this.onabort?.()
    this.onloadend?.()
  })

  respond(status: number, response: unknown) {
    this.status = status
    this.response = response
    this.onload?.()
    this.onloadend?.()
  }
}

function startUpload() {
  const xhr = new FakeXMLHttpRequest()
  vi.stubGlobal('XMLHttpRequest', class { constructor() { return xhr } })
  const controller = new AbortController()
  const report = vi.fn()
  const file = new File(['abc'], 'notes.txt', { type: 'text/plain' })
  const result = uploadWithProgress('/upload', file, controller.signal, report)
  return { xhr, controller, report, result, file }
}

afterEach(() => vi.unstubAllGlobals())

describe('uploadWithProgress', () => {
  it('reports computable byte percentages and reserves completion for a receipt', async () => {
    const { xhr, controller, report, result, file } = startUpload()
    expect(xhr.open).toHaveBeenCalledWith('POST', '/upload')
    expect(xhr.send).toHaveBeenCalledWith(file)
    xhr.upload.onprogress?.({ loaded: 1, total: 3, lengthComputable: false })
    xhr.upload.onprogress?.({ loaded: 0, total: 0, lengthComputable: true })
    xhr.upload.onprogress?.({ loaded: 2, total: 3, lengthComputable: true })
    xhr.upload.onprogress?.({ loaded: 3, total: 3, lengthComputable: true })
    expect(report.mock.calls).toEqual([[66], [99]])
    xhr.respond(201, { receiptId: 'receipt-1' })
    await expect(result).resolves.toBe('receipt-1')
    controller.abort()
    expect(xhr.abort).not.toHaveBeenCalled()
  })

  it.each([
    [503, { receiptId: 'ignored' }, '503'],
    [200, { receiptId: '  ' }, '宿主未返回附件回执'],
  ] as const)('rejects after the last byte when the response is %s', async (status, response, message) => {
    const { xhr, report, result } = startUpload()
    xhr.upload.onprogress?.({ loaded: 3, total: 3, lengthComputable: true })
    xhr.respond(status, response)
    await expect(result).rejects.toThrow(message)
    expect(report.mock.calls).toEqual([[99]])
  })

  it('aborts an in-flight transfer with the caller’s reason', async () => {
    const { xhr, controller, result } = startUpload()
    const reason = new DOMException('Session closed', 'AbortError')
    controller.abort(reason)
    expect(xhr.abort).toHaveBeenCalledOnce()
    await expect(result).rejects.toBe(reason)
  })
})
