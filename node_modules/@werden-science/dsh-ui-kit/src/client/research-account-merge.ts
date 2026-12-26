import type { ResearchAccountState } from './registry/blocks/agent-ui/research-workbench/research-types.ts'

/**
 * Merge a freshly loaded surface snapshot's account into the live account state.
 *
 * - `null` means the host has no account plugin (hide the account UI); `undefined` means no account data yet, so
 *   keep whatever live state already exists.
 * - A snapshot that carries `oidc` is authoritative — it reflects login, pending, cancellation, logout and the
 *   host's `registrationEnabled` capability.
 * - Older hosts / partial snapshots that omit `oidc` must never erase the last known OIDC state (for example an
 *   authenticated identity or a neutral cancelled result). Only the non-account snapshot fields are adopted.
 */
export function mergeLiveAccount(
  previous: ResearchAccountState | null | undefined,
  incoming: ResearchAccountState | null | undefined,
): ResearchAccountState | null | undefined {
  if (incoming === null) return null
  if (incoming === undefined) return previous
  if (previous === null || previous === undefined) return incoming
  if (incoming.oidc !== undefined) return incoming
  if (previous.oidc === undefined) return incoming
  return { ...incoming, oidc: previous.oidc }
}
