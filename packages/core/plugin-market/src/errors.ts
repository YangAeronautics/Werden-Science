import { HarnessError } from '@deepseek-ai/dsh-error'

export type PluginMarketCode =
  | 'INVALID_ARGS'
  | 'REVIEW_REQUIRED'
  | 'PLUGIN_MARKET_DISPOSED'
  | 'PLUGIN_MANAGER_UNAVAILABLE'
  | 'PLUGIN_SPEC_INVALID'
  | 'PLUGIN_NOT_INSTALLABLE'
  | 'PLUGIN_HOST_INSTALL_UNAVAILABLE'
  | 'PLUGIN_INSTALL_FAILED'
  | 'PLUGIN_PROBE_FAILED'
  | 'PLUGIN_STATE_INVALID'

export class PluginMarketError extends HarnessError {
  constructor(message: string, code: PluginMarketCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'PluginMarketError'
  }
}

export function isAbortError(cause: unknown): boolean {
  return cause instanceof Error && cause.name === 'AbortError'
}

export function rethrowAbort(cause: unknown, signal?: AbortSignal): void {
  signal?.throwIfAborted()
  if (isAbortError(cause)) throw cause
}
