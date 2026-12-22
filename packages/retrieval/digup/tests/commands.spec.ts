import { describe, expect, it, vi } from 'vitest'
import { createDigupCommands, type DigupRun } from '../src/commands.ts'

const signal = new AbortController().signal
const handshake = (text_only: boolean) => JSON.stringify({ ready: true, info: {
  model: 'google/embeddinggemma-2', revision: '0123456789', runtime: 'llama.cpp-vectors1', dtype: 'text-q8_0+mmproj-q8_0', dim: 768, text_only, load_seconds: 0.5,
} })
const fingerprint = 'google/embeddinggemma-2@0123456 llama.cpp-vectors1 text-q8_0+mmproj-q8_0'
const bytes = Buffer.alloc(768 * 4)
bytes.writeFloatLE(-0.25, 4)
const reply = { id: 1, ok: true, count: 1, dim: 768, errors: [null], vectors: bytes.toString('base64') }

describe('DigUp CLI domain adapter', () => {
  it('probes the full worker then closes stdin at EOF', async () => {
    const run = vi.fn<DigupRun>().mockResolvedValue(handshake(false))
    expect(await createDigupCommands(run).status(signal)).toEqual({ tier: 'R2', mode: 'image', degraded: false, reason: null, fingerprint })
    expect(run.mock.calls).toEqual([[['worker'], '', signal]])
  })

  it('retains the multimodal failure when only text loads', async () => {
    const run = vi.fn<DigupRun>().mockResolvedValueOnce('{"ready":false,"error":"missing projector"}').mockResolvedValueOnce(handshake(true))
    expect(await createDigupCommands(run).status(signal)).toEqual({ tier: 'R1', mode: 'semantic', degraded: false, reason: 'missing projector', fingerprint })
    expect(run.mock.calls[1]).toEqual([['worker', '--text-only'], '', signal])
  })

  it('degrades when neither worker produces valid metadata', async () => {
    const run = vi.fn<DigupRun>().mockRejectedValueOnce(new Error('ENOENT')).mockResolvedValueOnce('{"ready":true,"info":{}}')
    expect(await createDigupCommands(run).status(signal)).toMatchObject({ tier: 'R0', mode: 'keyword', degraded: true, fingerprint: null, reason: expect.stringContaining('ENOENT') })
  })

  it('reports an actionable missing-executable reason when neither worker starts', async () => {
    const command = createDigupCommands(async () => { throw new Error('subprocess-local: command "digup" was not found on PATH') })
    await expect(command.status(signal)).resolves.toMatchObject({
      tier: 'R0',
      degraded: true,
      reason: expect.stringContaining('未找到 DigUp 可执行文件'),
    })
  })

  it.each([
    ['text', 'document', 'title: none | text: x\n"y"'],
    ['text', 'query', 'task: search result | query: x\n"y"'],
    ['image', 'document', 'x\n"y"'],
  ] as const)('encodes %s/%s in stdin and decodes little-endian f32', async (op, role, input) => {
    const run = vi.fn<DigupRun>().mockResolvedValue(`${handshake(op === 'text')}\r\n${JSON.stringify(reply)}\r\n`)
    const result = await createDigupCommands(run).embed(op, ['x\n"y"'], signal, role)
    expect(result).toMatchObject({ degraded: false, reason: null, fingerprint })
    expect(result.vectors[0]).toHaveLength(768)
    expect(result.vectors[0]?.[1]).toBe(-0.25)
    expect(run).toHaveBeenCalledWith(op === 'text' ? ['worker', '--text-only'] : ['worker'], JSON.stringify({ id: 1, op, inputs: [input] }) + '\n', signal)
  })

  it.each([{ id: 9 }, { count: 2 }, { dim: 384 }, { errors: ['decode failed'] }, { errors: [] }, { vectors: 'AA==' }, { vectors: '!'.repeat(4096) }, { ok: false }])('rejects bad embedding replies %j', async patch => {
    const cmd = createDigupCommands(async () => handshake(true) + '\n' + JSON.stringify({ ...reply, ...patch }))
    expect(await cmd.embed('text', ['x'], signal)).toMatchObject({ degraded: true, reason: expect.any(String), vectors: [], fingerprint: null })
  })

  it('requires a terminal download event and refuses unsupported mirrors before launch', async () => {
    const run = vi.fn<DigupRun>().mockResolvedValueOnce('{"event":"waiting"}\n{"event":"done","folder":"/models"}').mockResolvedValueOnce('{"event":"waiting"}').mockResolvedValueOnce('{"event":"error","message":"damaged"}')
    const cmd = createDigupCommands(run)
    expect(await cmd.download({ source: 'mirror' }, signal)).toMatchObject({ degraded: true, reason: expect.stringContaining('mirror') })
    expect(run).not.toHaveBeenCalled()
    expect(await cmd.download({ source: 'official' }, signal)).toEqual({ degraded: false, reason: null, folder: '/models' })
    expect(run).toHaveBeenCalledWith(['download-model'], undefined, signal)
    expect((await cmd.download({ source: 'official' }, signal)).degraded).toBe(true)
    expect((await cmd.download({ source: 'official' }, signal)).reason).toBe('damaged')
  })

  it('reports verified progress before the command completes and never replays it', async () => {
    const onProgress = vi.fn()
    const line = JSON.stringify({ event: 'progress', name: 'model', bytes: 4, total: 9, all_bytes: 6, all_total: 11 })
    const cmd = createDigupCommands(async (_args, _stdin, _signal, _env, onLine) => {
      onLine!(line)
      expect(onProgress).toHaveBeenCalledWith({ name: 'model', bytes: 4, total: 9, allBytes: 6, allTotal: 11 })
      return `${line}\n{"event":"done","folder":"/models"}`
    })
    expect((await cmd.download({ source: 'official' }, signal, onProgress)).degraded).toBe(false)
    expect(onProgress).toHaveBeenCalledTimes(1)
  })

  it('degrades malformed live counters without throwing into the runner', async () => {
    const onProgress = vi.fn()
    const line = '{"event":"progress","name":"model","bytes":4,"total":3,"all_bytes":4,"all_total":5}'
    const cmd = createDigupCommands(async (_args, _stdin, _signal, _env, onLine) => {
      expect(() => onLine!(line)).not.toThrow()
      return `${line}\n{"event":"done","folder":"/models"}`
    })
    expect(await cmd.download({ source: 'official' }, signal, onProgress)).toMatchObject({ degraded: true, reason: 'Invalid DigUp download progress' })
    expect(onProgress).not.toHaveBeenCalled()
  })

  it('returns measured seconds for each input and rejects malformed measurements', async () => {
    const seconds = { text: 1, picture: 2, screen: 3, frame: 4, sound: 5 }
    const run = vi.fn<DigupRun>().mockResolvedValueOnce(JSON.stringify({ event: 'speed', seconds })).mockResolvedValueOnce('{"event":"speed","seconds":{}}')
    const cmd = createDigupCommands(run)
    expect(await cmd.speed(signal)).toEqual({ degraded: false, reason: null, seconds })
    expect(run).toHaveBeenCalledWith(['speed', '--model', '--measure-only', '--json', '--index', '.'], undefined, signal)
    expect((await cmd.speed(signal)).degraded).toBe(true)
  })

  it('preserves runner AbortError and never retries a cancelled probe', async () => {
    const abort = new DOMException('stop', 'AbortError')
    const run = vi.fn<DigupRun>().mockRejectedValue(abort)
    const cmd = createDigupCommands(run)
    await expect(cmd.status(signal)).rejects.toBe(abort)
    expect(run).toHaveBeenCalledTimes(1)
    await expect(cmd.embed('text', ['x'], signal)).rejects.toBe(abort)
    await expect(cmd.speed(signal)).rejects.toBe(abort)
    await expect(cmd.download({ source: 'official' }, signal)).rejects.toBe(abort)
    await expect(cmd.download({ source: 'mirror' }, AbortSignal.abort(abort))).rejects.toBe(abort)
    expect(run).toHaveBeenCalledTimes(4)
  })
})
