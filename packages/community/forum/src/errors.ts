/**
 * Structured bridge error. `toJSON()` is safe to send to the renderer: it never
 * contains tokens, upstream headers or request bodies.
 */
export interface ForumErrorOptions {
  readonly cause?: unknown
  readonly reason?: string
  readonly upstreamStatus?: number
  readonly upstreamCode?: string
  readonly retryAfterSeconds?: number
}

export class ForumError extends Error {
  readonly status: number
  readonly code: string
  readonly reason: string | undefined
  readonly upstreamStatus: number | undefined
  readonly upstreamCode: string | undefined
  readonly retryAfterSeconds: number | undefined

  constructor(status: number, code: string, message?: string, options: ForumErrorOptions = {}) {
    super(message ?? code, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'ForumError'
    this.status = status
    this.code = code
    this.reason = options.reason
    this.upstreamStatus = options.upstreamStatus
    this.upstreamCode = options.upstreamCode
    this.retryAfterSeconds = options.retryAfterSeconds
  }

  toJSON(): Record<string, unknown> {
    return {
      code: this.code,
      message: this.message,
      ...(this.reason !== undefined ? { reason: this.reason } : {}),
      ...(this.upstreamStatus !== undefined ? { upstreamStatus: this.upstreamStatus } : {}),
      ...(this.upstreamCode !== undefined ? { upstreamCode: this.upstreamCode } : {}),
      ...(this.retryAfterSeconds !== undefined ? { retryAfterSeconds: this.retryAfterSeconds } : {}),
    }
  }
}
