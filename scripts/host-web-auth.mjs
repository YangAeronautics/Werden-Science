import assert from 'node:assert/strict'

/**
 * Resolve the isolated host's browser login URL.
 *
 * Current DSH hosts no longer expose `ctx.connection.authenticatedUrl`. The
 * official collection point is the `webserver/entry-url` event: Token appends
 * `{ label, url, open }` with the process launch token (H84). Older hosts that
 * still expose `authenticatedUrl` remain accepted so unit fixtures keep working.
 *
 * @param {object} ctx
 * @param {string} [origin]
 * @returns {string}
 */
export function hostAuthenticatedUrl(ctx, origin = ctx?.webServer?.getOrigin?.()) {
  assert.equal(typeof origin, 'string', 'Host webServer origin is required')
  if (typeof ctx?.connection?.authenticatedUrl === 'function') {
    return ctx.connection.authenticatedUrl(origin)
  }
  assert.equal(typeof ctx?.emit, 'function', 'Host context cannot collect webserver/entry-url')
  assert.equal(typeof ctx?.webServer, 'object', 'Host webServer is required')
  const entries = []
  ctx.emit(ctx.webServer, 'webserver/entry-url', origin, entries)
  const entry = entries.find(item => item?.open === true && typeof item.url === 'string' && /[?&]token=/.test(item.url))
    ?? entries.find(item => typeof item?.url === 'string' && /[?&]token=/.test(item.url))
  assert(entry, 'Host did not contribute an authenticated Web entry URL')
  return entry.url
}
