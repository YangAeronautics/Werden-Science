/**
 * Shared runtime-safe contracts for the optional research account (standard OIDC)
 * state exposed to the renderer.
 *
 * Pure types only — safe for both Node Host and Web Client. Account snapshots never
 * contain tokens, PKCE verifiers, nonces or raw IdP errors.
 */

/** Standard OIDC client phase rendered by the account UI (four states). */
export type AccountOidcPhase = 'unauthenticated' | 'pending' | 'authenticated' | 'error'

/** Read-only account summary safe to hand to the renderer (never contains tokens). */
export interface AccountOidcUser {
  readonly displayName: string
  readonly email: string
  readonly emailVerified: boolean
  readonly username?: string | null
}

export interface AccountOidcError {
  readonly code: string
  readonly message: string
  readonly cancelled?: boolean
}

export interface AccountOidcState {
  readonly phase: AccountOidcPhase
  readonly user?: AccountOidcUser
  readonly error?: AccountOidcError
  /** Present only while a browser login is pending, so the UI can reopen the same authorization request. */
  readonly authorizationUrl?: string | null
  /**
   * Whether public self-registration is actually available in the IdP for this deployment. Defaults to false so the
   * UI never promises registration before Keycloak registration is enabled.
   */
  readonly registrationEnabled?: boolean
  readonly accountConsoleUrl?: string
  readonly issuer?: string
  readonly startedAt?: string | null
  readonly expiresAt?: string | null
}

/** Read-only identity summary derived from the validated OIDC ID token claims. */
export interface AccountUserSummary {
  readonly id: string
  readonly email: string
  readonly username: string | null
  readonly emailVerified: boolean
}

export interface AccountSnapshotSummary {
  readonly status: 'unauthenticated' | 'authenticated' | 'offline_degraded'
  readonly apiConfigured: boolean
  /** Optional host provider key retained for host-level bookkeeping; absent for OIDC-only snapshots. */
  readonly providerId?: string
  readonly user?: AccountUserSummary
  readonly degradedReason?: string | null
  /** DSH standard OIDC account state; absent when the host ran an older account plugin. */
  readonly oidc?: AccountOidcState
}
