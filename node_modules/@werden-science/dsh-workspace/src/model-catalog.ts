import type { Context } from '@deepseek-ai/cordis'

/** Minimal service lookup surface (Cordis Context or a focused test double). */
export type OptionalServiceLookup = Pick<Context, 'get'>

/** Official DSH 0.3.x settings-controller service: `ctx.modelController.catalog()`. */
export interface HostModelControllerLike<T = unknown> {
  catalog?(): Promise<T>
}

/** Legacy DSH 0.2.x session controller surface: `ctx.sessionController.modelCatalog()`. */
export interface HostSessionModelCatalogLike<T = unknown> {
  modelCatalog?(): Promise<T>
}

export interface HostModelCatalogSource<T = unknown> {
  readonly service: 'modelController' | 'sessionController'
  read(): Promise<T>
}

/**
 * Resolve the host model catalog without adding `modelController` to any plugin's static
 * `inject` list: old hosts do not provide it. The official 0.3.x service is preferred;
 * hosts that still expose `sessionController.modelCatalog()` keep working; when neither is
 * available this returns undefined so callers can preserve their explicit unavailable path.
 */
export function resolveHostModelCatalog<T = unknown>(
  ctx: OptionalServiceLookup | undefined,
  sessionHost?: HostSessionModelCatalogLike<T> | undefined,
): HostModelCatalogSource<T> | undefined {
  const lookup = ctx as unknown as { get(name: string): unknown } | undefined
  const modelController = lookup?.get('modelController') as HostModelControllerLike<T> | undefined
  if (typeof modelController?.catalog === 'function') {
    return {
      service: 'modelController',
      read: () => modelController.catalog!(),
    }
  }
  if (typeof sessionHost?.modelCatalog === 'function') {
    return {
      service: 'sessionController',
      read: () => sessionHost.modelCatalog!(),
    }
  }
  return undefined
}
