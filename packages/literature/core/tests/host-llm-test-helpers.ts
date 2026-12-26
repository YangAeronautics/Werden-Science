import type { Context } from '@deepseek-ai/cordis'

export interface TestHostCatalogOptions {
  readonly provider?: string
  readonly textModel?: string
  readonly imageModel?: string | null
  readonly routable?: boolean
}

export function testHostCatalog(options: TestHostCatalogOptions = {}) {
  const provider = options.provider ?? 'deepseek'
  const textModel = options.textModel ?? 'deepseek-chat'
  const imageModel = options.imageModel === undefined ? 'deepseek-vl' : options.imageModel
  const models: Record<string, unknown>[] = [{ id: textModel, name: textModel }]
  if (imageModel) models.push({ id: imageModel, name: imageModel, supportsVision: true })
  return {
    default: { provider, model: textModel },
    routableProviders: options.routable === false ? [] : [provider],
    groups: [{ id: provider, name: 'DeepSeek', models }],
  }
}

export interface HostTestCall {
  readonly provider: string
  readonly model: string
  readonly system: string
  readonly promptText: string
  readonly userTurns: number
  readonly imageCount: number
  readonly roles: readonly string[]
  readonly assistantTexts: readonly string[]
  readonly conversationText: string
}

export interface HostTestResponse {
  readonly text?: string
  readonly finishCode?: string
  readonly hang?: boolean
}

export interface HostTestOptions {
  readonly catalog?: unknown
  readonly respond?: (call: HostTestCall) => string | HostTestResponse | Promise<string | HostTestResponse>
  readonly hang?: boolean
}

export interface HostTestHandle {
  readonly calls: HostTestCall[]
  readonly savedImages: Array<{ mediaType: string; bytes: number; name?: string }>
  setRespond: (respond: HostTestOptions['respond']) => void
  setCatalog: (catalog: unknown) => void
}

function extractText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block): block is { type?: string; text?: string } => Boolean(block) && typeof block === 'object')
    .filter(block => block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text ?? '')
    .join('\n')
}

function countImages(content: unknown): number {
  if (!Array.isArray(content)) return 0
  return content.filter((block): block is { type?: string } =>
    Boolean(block) && typeof block === 'object' && (block as { type?: string }).type === 'image',
  ).length
}

/**
 * Install fake DSH host services (`sessionController.modelCatalog`, `llm.prepareCall`,
 * `attachments.saveImage`) on a Cordis context for literature tests.
 */
export function installHostTestLlm(ctx: Context, options: HostTestOptions = {}): HostTestHandle {
  let catalog = options.catalog ?? testHostCatalog()
  let respond = options.respond
  const calls: HostTestCall[] = []
  const savedImages: HostTestHandle['savedImages'] = []
  let imageSeq = 0

  const sessionController = ctx.get('sessionController') as Record<string, unknown> | undefined
  const modelCatalog = async () => catalog
  if (sessionController && typeof sessionController === 'object') sessionController.modelCatalog = modelCatalog
  else ctx.provide('sessionController', { modelCatalog } as never)

  const llm = {
    async prepareCall(config: Record<string, unknown>, signal: AbortSignal) {
      signal.throwIfAborted()
      return {
        config,
        async *stream(request: Record<string, unknown>) {
          const messages = Array.isArray(request.messages) ? request.messages as Array<Record<string, unknown>> : []
          const userMessages = messages.filter(message => message.role === 'user')
          const lastUser = userMessages[userMessages.length - 1]
          const promptText = extractText(lastUser?.content)
          const imageCount = userMessages.reduce((sum, message) => sum + countImages(message.content), 0)
          const call: HostTestCall = {
            provider: String(request.provider ?? config.provider ?? ''),
            model: String(request.model ?? config.model ?? ''),
            system: typeof request.system === 'string' ? request.system : '',
            promptText,
            userTurns: userMessages.length,
            imageCount,
            roles: messages.map(message => String(message.role ?? '')),
            assistantTexts: messages
              .filter(message => message.role === 'assistant')
              .map(message => extractText(message.content)),
            conversationText: messages.map(message => extractText(message.content)).join('\n'),
          }
          calls.push(call)
          if (options.hang) {
            await new Promise((_resolve, reject) => {
              const abort = () => reject(signal.reason ?? new DOMException('aborted', 'AbortError'))
              if (signal.aborted) abort()
              else signal.addEventListener('abort', abort, { once: true })
            })
          }
          const raw = respond
            ? await respond(call)
            : (options.hang ? '' : '{}')
          const reply: HostTestResponse = typeof raw === 'string' ? { text: raw } : raw
          if (reply.hang) {
            await new Promise((_resolve, reject) => {
              const abort = () => reject(signal.reason ?? new DOMException('aborted', 'AbortError'))
              if (signal.aborted) abort()
              else signal.addEventListener('abort', abort, { once: true })
            })
          }
          if (reply.finishCode) {
            yield { type: 'finish', reason: { kind: 'error', failure: { code: reply.finishCode, message: reply.finishCode } } }
            return
          }
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: reply.text ?? '' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
  const existingLlm = ctx.get('llm') as Record<string, unknown> | undefined
  if (existingLlm && typeof existingLlm === 'object') Object.assign(existingLlm, llm)
  else ctx.provide('llm', llm as never)

  const attachments = {
    async saveImage(input: { data: Uint8Array; mediaType: string; name?: string }) {
      savedImages.push({ mediaType: input.mediaType, bytes: input.data.byteLength, ...(input.name ? { name: input.name } : {}) })
      imageSeq += 1
      return { attachmentId: `test-attachment-${imageSeq}`, mediaType: input.mediaType, bytes: input.data.byteLength }
    },
  }
  const existingAttachments = ctx.get('attachments') as Record<string, unknown> | undefined
  if (existingAttachments && typeof existingAttachments === 'object') Object.assign(existingAttachments, attachments)
  else ctx.provide('attachments', attachments as never)

  return {
    calls,
    savedImages,
    setRespond(next) { respond = next },
    setCatalog(next) { catalog = next },
  }
}
