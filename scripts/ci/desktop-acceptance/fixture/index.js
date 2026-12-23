// Test-only offline scripted model fixture for the rc Desktop acceptance path.
// It is a deterministic stand-in for an external model, never a real model or provider.
import { appendFileSync } from 'node:fs'
import { question, scienceReply, chunks, supervisorPrefix, quote, continueMarker } from './rc-pilot-science-model.mjs'

export const name = 'rc-pilot-scripted-model'
export const inject = ['llm']

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const SAFE_CODE = /^[A-Z0-9_]+$/
const safeErrorCode = (error, fallback) => {
  const code = error && typeof error.code === 'string' ? error.code : ''
  return SAFE_CODE.test(code) ? code : fallback
}

export function apply(ctx, config = {}) {
  const provider = config.provider ?? 'werden-rc-pilot-offline'
  const model = config.model ?? 'rc-pilot-scripted'
  const receipt = config.receipt
  const topicId = config.topicId
  const topicTitle = config.topicTitle ?? 'rc-pilot 离线脚本最小科研路径'
  const customPresetId = config.customPresetId ?? 'werden-rc-pilot-reviewer'
  const customPresetName = config.customPresetName ?? 'RC Pilot 自定义复核'
  let objectId
  let sessionId
  let wsRef
  let disposed = false
  try { ctx.effect(() => () => { disposed = true }) } catch { disposed = false }
  const log = (event, extra = {}) => {
    if (!receipt) return
    appendFileSync(receipt, JSON.stringify({ event, at: new Date().toISOString(), provider, model, topicId, objectId, sessionId, ...extra }) + '\n')
  }
  const produce = (options) => {
    try {
      const { messages, tools = [], sessionId: sid, signal } = options
      if (options.purpose) { log('aux'); return chunks({ type: 'text', text: '离线脚本辅助回复' }, signal) }
      const binding = wsRef?.getBinding?.(sid)
      const preset = binding?.presetId
      log(`stream:${preset ?? 'unknown'}`)
      if (preset !== 'werden-supervisor' && preset !== 'werden-literature') {
        return chunks({ type: 'text', text: '离线脚本模型：当前会话不在最小科研路径范围。' }, signal)
      }
      if (!objectId) throw new Error('fixture seed not ready')
      const role = preset === 'werden-supervisor' ? 'supervisor' : 'literature'
      const block = scienceReply(role, { messages, tools }, objectId)
      log(`reply:${block.name ?? 'text'}`)
      return chunks(block, signal)
    } catch (error) {
      log(`error:${safeErrorCode(error, 'STREAM_FAILED')}`)
      throw error
    }
  }
  const adapter = {
    providerInfo: (p) => ({ id: p, name: 'Werden RC Pilot 离线脚本模型（测试替身）' }),
    providerRetryPolicy: () => undefined,
    imageRequestPricing: () => undefined,
    imageRequestTarget: (_p, _m, image) => ({ width: image.width, height: image.height, maxImageBytes: image.bytes, imageTargetBytes: image.bytes }),
    listModels: async (p) => [{ provider: p, id: model, name: '离线脚本模型（测试替身，非外部模型）' }],
    resolveModel: async (p, m) => ({ provider: p, id: m, name: '离线脚本模型（测试替身，非外部模型）' }),
    prepareCall: async function (p, m, signal) {
      return { model: await this.resolveModel(p, m, signal), stream: (opts) => this.stream(opts) }
    },
    stream: (options) => produce(options),
  }
  ctx.inject(['llm'], (llmCtx) => {
    const release = llmCtx.llm.registerAdapter([provider], adapter)
    llmCtx.effect(() => () => release())
    log('adapter-registered')
  })
  const waitForBuiltinPreset = async (ws, presetId, timeoutMs = 90000) => {
    const deadline = Date.now() + timeoutMs
    while (!disposed && Date.now() < deadline) {
      try {
        const base = ws.agents.get(presetId)
        if (base) return base
      } catch {
        // built-in presets may still be registering; bounded retry below
      }
      await sleep(250)
    }
    return null
  }
  ctx.inject(['werdenWorkspace', 'werdenObjects', 'werdenAgents'], async (svc) => {
    try {
      const ws = svc.werdenWorkspace
      const objects = svc.werdenObjects
      const agents = svc.werdenAgents
      wsRef = ws
      let custom = ws.agents.list(true).find((row) => row.id === customPresetId)
      if (!custom) {
        const base = await waitForBuiltinPreset(ws, 'werden-ideation', 90000)
        if (!base) {
          log('seed-error', { code: 'BUILTIN_PRESET_MISSING', seeded: false })
          return
        }
        if (disposed) return
        custom = ws.agents.list(true).find((row) => row.id === customPresetId)
        if (!custom) {
          ws.agents.save({ ...base, id: customPresetId, kind: 'custom', name: customPresetName, systemPrompt: '复核证据与出处。' }, 0)
          log('custom-preset-saved', { customPresetId })
        }
      }
      ws.upsertTopic({ id: topicId, slug: 'rc-pilot', title: topicTitle, phase: 'surveying', updatedAt: Date.now() })
      const existing = await objects.list(topicId)
      const found = existing.find((row) => row.kind === 'survey') ?? existing[0]
      if (found) objectId = found.id ?? found.objectId
      else { const created = await objects.create('survey', topicId); objectId = created.id ?? created.objectId }
      const binding = ws.listBindings().find((b) => b.topicId === topicId && b.presetId === 'werden-supervisor')
      if (binding) sessionId = binding.sessionId
      else { const ensured = await agents.ensureSession({ topicId, presetId: 'werden-supervisor' }); sessionId = ensured.sessionId }
      log('seeded', { customPresetId, seeded: true })
    } catch (error) {
      // Never write raw error text/paths into the receipt; only a stable safe code/boolean.
      log('seed-error', { code: safeErrorCode(error, 'SEED_FAILED'), seeded: false })
    }
  })
  void question; void supervisorPrefix; void quote; void continueMarker
}
