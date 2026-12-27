import type { Context } from '@deepseek-ai/cordis'
import { resolveHostModelCatalog } from '@werden-science/dsh-workspace'

/**
 * DSH-hosted model access for literature enrichment.
 *
 * Every auxiliary model call routes through the host `ctx.llm.prepareCall`
 * runtime with a model resolved from the live DSH model catalog. The plugin
 * never reads model credentials, never keeps endpoint overrides, and never
 * registers a provider-specific runtime. Images are stored through the host
 * `ctx.attachments.saveImage` service and passed as durable image blocks.
 */

export interface HostCatalogModelMeta {
  readonly id: string
  readonly name?: string | undefined
  readonly supportsVision?: boolean | undefined
  readonly vision?: boolean | undefined
  readonly multimodal?: boolean | undefined
  readonly inputModalities?: readonly string[] | undefined
  readonly modalities?: readonly string[] | undefined
  readonly capabilities?: {
    readonly vision?: boolean | undefined
    readonly imageInput?: boolean | undefined
    readonly multimodal?: boolean | undefined
  } | undefined
}

export interface HostCatalogGroupLike {
  readonly id: string
  readonly name?: string | undefined
  readonly models?: readonly HostCatalogModelMeta[] | undefined
}

export interface HostCatalogLike {
  readonly default?: { readonly provider: string; readonly model: string; readonly reasoningEffort?: string | undefined } | undefined
  readonly routableProviders?: readonly string[] | undefined
  readonly groups?: readonly HostCatalogGroupLike[] | undefined
}

export interface HostModelSelection {
  readonly provider: string
  readonly model: string
  readonly activeModel: string
  readonly supportsImage: boolean
}

export type HostLlmFailureCode =
  | 'NO_MODEL_CONFIGURED'
  | 'HOST_IMAGE_MODEL_UNAVAILABLE'
  | 'MODEL_UNAVAILABLE'
  | 'MODEL_CALL_FAILED'
  | 'MODEL_EMPTY_RESPONSE'
  | 'MODEL_ABORTED'

export interface HostModelResolution {
  readonly ok: boolean
  readonly selection?: HostModelSelection | undefined
  readonly reason: '' | HostLlmFailureCode
  readonly guidanceZh: string
}

export interface HostImageInput {
  readonly data: Buffer
  readonly name?: string | undefined
}

export interface HostLlmRequest {
  readonly ctx?: Context | undefined
  readonly signal: AbortSignal
  readonly system?: string | undefined
  /** Prior turns and/or the current prompt. Plain text; images attach to the final user turn. */
  readonly messages?: readonly { readonly role: 'user' | 'assistant'; readonly content: string }[] | undefined
  readonly prompt?: string | undefined
  readonly images?: readonly HostImageInput[] | undefined
  readonly requiresImage?: boolean | undefined
  readonly maxTokens?: number | undefined
  readonly purpose?: string | undefined
}

export interface HostLlmResult {
  readonly ok: boolean
  readonly text: string
  readonly provider: string
  readonly model: string
  readonly activeModel: string
  readonly degraded: boolean
  readonly reason: string
  readonly capabilityReason: string
  readonly fallbackUsed: boolean
  readonly guidanceZh: string
}

interface HostLlmCall {
  readonly config: Record<string, unknown>
  stream(options: Record<string, unknown>): AsyncIterable<{
    readonly type?: string | undefined
    readonly text?: string | undefined
    readonly reason?: { readonly kind?: string | undefined; readonly failure?: { readonly code?: string | undefined } | undefined } | undefined
  }>
}

interface HostLlmService {
  prepareCall(config: Record<string, unknown>, signal: AbortSignal): Promise<HostLlmCall>
}

interface ImageAttachmentRefLike {
  readonly attachmentId?: string | undefined
  readonly mediaType?: string | undefined
  readonly bytes?: number | undefined
  readonly width?: number | undefined
  readonly height?: number | undefined
}

interface HostAttachmentsService {
  saveImage(input: {
    readonly data: Uint8Array
    readonly mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
    readonly name?: string | undefined
  }): Promise<unknown>
}

/** True when a DSH catalog model declares or implies raster image input support. */
export function modelSupportsImageInput(model: HostCatalogModelMeta): boolean {
  const explicit = model.supportsVision ?? model.vision ?? model.multimodal
    ?? model.capabilities?.vision ?? model.capabilities?.imageInput ?? model.capabilities?.multimodal
  if (typeof explicit === 'boolean') return explicit
  for (const list of [model.inputModalities, model.modalities]) {
    if (Array.isArray(list) && list.length > 0) {
      return list.some(modality => modality.toLowerCase() === 'image' || modality.toLowerCase() === 'vision')
    }
  }
  return false
}

function lookupService<T>(ctx: Context | undefined, name: string): T | undefined {
  if (!ctx) return undefined
  try {
    return availableService(ctx, name) as T | undefined
  } catch (error) {
    if (error instanceof Error) return undefined
    return undefined
  }
}

function availableService(ctx: Context, name: string): unknown {
  const getter = (ctx as unknown as { get?: (key: string) => unknown }).get
  return typeof getter === 'function' ? getter.call(ctx, name) : undefined
}

async function readCatalog(ctx: Context | undefined, signal?: AbortSignal): Promise<HostCatalogLike | undefined> {
  const sessionHost = lookupService<{ modelCatalog?: () => Promise<HostCatalogLike> }>(ctx, 'sessionController')
  const source = resolveHostModelCatalog<HostCatalogLike>(ctx, sessionHost)
  if (!source) return undefined
  signal?.throwIfAborted()
  return source.read()
}

const NO_MODEL_GUIDANCE = 'DSH 当前没有可用模型。请在 DSH 设置中配置模型与凭据后重试。'
const NO_IMAGE_MODEL_GUIDANCE = 'DSH 当前没有可用的支持图像输入的多模态模型。请在 DSH 设置中配置支持图像输入的模型并确认凭据可用后重试。'

function failureResolution(reason: HostLlmFailureCode, guidanceZh: string): HostModelResolution {
  return { ok: false, selection: undefined, reason, guidanceZh }
}

/** Resolve an available DSH model (host catalog order; default first when routable). */
export async function resolveHostModel(
  ctx: Context | undefined,
  options: { readonly requiresImage?: boolean | undefined; readonly signal?: AbortSignal | undefined } = {},
): Promise<HostModelResolution> {
  options.signal?.throwIfAborted()
  let catalog: HostCatalogLike | undefined
  try {
    catalog = await readCatalog(ctx, options.signal)
  } catch (error) {
    options.signal?.throwIfAborted()
    void error
    catalog = undefined
  }
  if (!catalog) {
    return failureResolution(
      'NO_MODEL_CONFIGURED',
      '无法读取 DSH 模型目录。请在 DSH 设置中确认模型与凭据已配置，然后重试。',
    )
  }
  const groups = catalog.groups ?? []
  const routable = new Set(
    catalog.routableProviders && catalog.routableProviders.length > 0
      ? catalog.routableProviders
      : groups.map(group => group.id),
  )
  const orderedGroups = [
    ...(catalog.default?.provider ? groups.filter(group => group.id === catalog.default?.provider) : []),
    ...groups.filter(group => group.id !== catalog.default?.provider),
  ]
  const requiresImage = options.requiresImage === true

  for (const group of orderedGroups) {
    if (!routable.has(group.id)) continue
    const models = group.models ?? []
    const orderedModels = catalog.default?.provider === group.id
      ? [
          ...models.filter(model => model.id === catalog.default?.model),
          ...models.filter(model => model.id !== catalog.default?.model),
        ]
      : models
    for (const model of orderedModels) {
      const supportsImage = modelSupportsImageInput(model)
      if (requiresImage && !supportsImage) continue
      return {
        ok: true,
        selection: {
          provider: group.id,
          model: model.id,
          activeModel: `${group.id}/${model.id}`,
          supportsImage,
        },
        reason: '',
        guidanceZh: '',
      }
    }
  }
  return requiresImage
    ? failureResolution('HOST_IMAGE_MODEL_UNAVAILABLE', NO_IMAGE_MODEL_GUIDANCE)
    : failureResolution('NO_MODEL_CONFIGURED', NO_MODEL_GUIDANCE)
}

function sniffImageMediaType(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | undefined {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif'
  if (
    bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return 'image/webp'
  return undefined
}

function hostFailure(
  reason: HostLlmFailureCode,
  guidanceZh: string,
  resolved?: HostModelResolution,
): HostLlmResult {
  return {
    ok: false,
    text: '',
    provider: resolved?.selection?.provider ?? '',
    model: resolved?.selection?.model ?? '',
    activeModel: resolved?.selection?.activeModel ?? '',
    degraded: true,
    reason,
    capabilityReason: resolved?.reason ?? reason,
    fallbackUsed: false,
    guidanceZh,
  }
}

function failureGuidance(code: string | undefined): string {
  if (code === 'ACCOUNT_SIGN_IN_REQUIRED') return '当前 DSH 模型需要先完成账号登录，请在 DSH 设置中登录或切换已配置凭据的模型后重试。'
  if (code === 'MISSING_CREDENTIAL' || code === 'INVALID_CREDENTIAL' || code === 'AUTH' || code === 'NO_ADAPTER') {
    return '当前 DSH 模型缺少可用凭据，请在 DSH 设置中配置模型密钥或凭据后重试。'
  }
  return '模型调用失败。请在 DSH 设置中检查模型与凭据后重试。'
}

/**
 * Call a DSH-hosted model. Text-only requests use the host default/first
 * routable model; image requests require a DSH model that accepts image input
 * and store each image through `ctx.attachments.saveImage` first. Never throws
 * for expected model failures; callers inspect `ok`, `reason` and `guidanceZh`.
 */
export async function runHostLlm(request: HostLlmRequest): Promise<HostLlmResult> {
  request.signal.throwIfAborted()
  const ctx = request.ctx
  const llm = lookupService<HostLlmService>(ctx, 'llm')
  if (!llm || typeof llm.prepareCall !== 'function') {
    return hostFailure('NO_MODEL_CONFIGURED', NO_MODEL_GUIDANCE)
  }
  const images = request.images?.filter(image => image.data.length > 0) ?? []
  const requiresImage = request.requiresImage === true || images.length > 0
  const resolved = await resolveHostModel(ctx, { requiresImage, signal: request.signal })
  if (!resolved.ok || !resolved.selection) {
    return hostFailure(resolved.reason || 'NO_MODEL_CONFIGURED', resolved.guidanceZh, resolved)
  }
  const selection = resolved.selection
  if (requiresImage && !selection.supportsImage) {
    return hostFailure('HOST_IMAGE_MODEL_UNAVAILABLE', NO_IMAGE_MODEL_GUIDANCE, resolved)
  }

  const baseMessages = (request.messages?.length
    ? request.messages
    : request.prompt !== undefined
      ? [{ role: 'user' as const, content: request.prompt }]
      : []
  ).filter(message => message.content.trim().length > 0)
  if (baseMessages.length === 0) {
    return hostFailure('MODEL_EMPTY_RESPONSE', '模型请求内容为空。', resolved)
  }

  type HostContentBlock = { type: 'text'; text: string } | { type: 'image'; attachment: unknown }
  const messages: Array<{ role: 'user' | 'assistant'; content: string | HostContentBlock[] }> = baseMessages.map(message => ({
    role: message.role,
    content: [{ type: 'text', text: message.content }],
  }))

  if (images.length > 0) {
    const hasAttachment = images.length > 0
    if (!hasAttachment) return hostFailure('MODEL_EMPTY_RESPONSE', '图像内容为空。', resolved)
    const attachments = lookupService<HostAttachmentsService>(ctx, 'attachments')
    if (!attachments || typeof attachments.saveImage !== 'function') {
      return hostFailure('MODEL_UNAVAILABLE', 'DSH 附件服务不可用，无法处理图像。请在 DSH 设置中确认模型与附件存储后重试。', resolved)
    }
    const blocks: HostContentBlock[] = []
    const lastUserIndex = [...messages].reverse().findIndex(message => message.role === 'user')
    const targetIndex = lastUserIndex >= 0 ? messages.length - 1 - lastUserIndex : messages.length - 1
    const last = messages[targetIndex]
    if (last && Array.isArray(last.content)) {
      for (const block of last.content) blocks.push(block)
    }
    for (const image of images) {
      request.signal.throwIfAborted()
      const mediaType = sniffImageMediaType(image.data)
      if (!mediaType) {
        return hostFailure('MODEL_CALL_FAILED', '图像格式不受 DSH 附件服务支持（仅支持 PNG/JPEG/WebP/GIF）。', resolved)
      }
      try {
        const ref = (await attachments.saveImage({
          data: new Uint8Array(image.data),
          mediaType,
          ...(image.name ? { name: image.name } : {}),
        })) as ImageAttachmentRefLike
        blocks.push({ type: 'image', attachment: ref })
      } catch (error) {
        request.signal.throwIfAborted()
        return hostFailure(
          'MODEL_CALL_FAILED',
          `DSH 附件服务未能保存图像：${error instanceof Error ? error.message : '未知错误'}`,
          resolved,
        )
      }
    }
    if (last) messages[targetIndex] = { role: 'user', content: blocks }
  }

  const purpose = request.purpose ?? 'werden-literature'
  try {
    const call = await llm.prepareCall({
      provider: selection.provider,
      model: selection.model,
      maxTokens: request.maxTokens ?? 2048,
    }, request.signal)
    let text = ''
    let finishKind = ''
    let failureCode: string | undefined
    for await (const chunk of call.stream({
      ...call.config,
      messages,
      ...(request.system ? { system: request.system } : {}),
      signal: request.signal,
      purpose,
    })) {
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
      if (chunk.type === 'finish') {
        finishKind = chunk.reason?.kind ?? ''
        failureCode = chunk.reason?.failure?.code
      }
    }
    request.signal.throwIfAborted()
    if (finishKind === 'error' || finishKind === 'aborted') {
      return hostFailure(
        finishKind === 'aborted' ? 'MODEL_ABORTED' : ((failureCode as HostLlmFailureCode | undefined) ?? 'MODEL_CALL_FAILED'),
        failureGuidance(failureCode),
        resolved,
      )
    }
    const trimmed = text.trim()
    if (!trimmed) return hostFailure('MODEL_EMPTY_RESPONSE', '模型返回为空。请在 DSH 设置中检查模型后重试。', resolved)
    return {
      ok: true,
      text: trimmed,
      provider: selection.provider,
      model: selection.model,
      activeModel: selection.activeModel,
      degraded: false,
      reason: '',
      capabilityReason: '',
      fallbackUsed: false,
      guidanceZh: '',
    }
  } catch (error) {
    request.signal.throwIfAborted()
    const code = typeof (error as { code?: unknown } | null)?.code === 'string'
      ? (error as { code: string }).code
      : undefined
    const guidance = failureGuidance(code)
    return hostFailure((code as HostLlmFailureCode | undefined) ?? 'MODEL_CALL_FAILED', guidance, resolved)
  }
}

/** Parse the first JSON object from a model reply (fenced or raw). */
export function parseHostJsonObject(raw: string): Record<string, unknown> | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(raw)
  const candidate = (fenced?.[1] ?? raw).trim()
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed: unknown = JSON.parse(candidate.slice(start, end + 1))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
  } catch (error) {
    if (error instanceof SyntaxError) return null
    return null
  }
}
