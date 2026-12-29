import type { Context } from '@deepseek-ai/cordis'
import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { AccountOidcState, AccountSnapshotSummary } from '@werden-science/dsh-contracts'
import { resolveAccountConfig, type AccountConfig } from './config.ts'
import { AccountCredentialStore } from './credentials.ts'
import { OidcAccountClient, type OidcClientLibrary } from './oidc.ts'

export class AccountError extends HarnessError {
  constructor(
    readonly status: number,
    code: string,
    message: string,
    cause?: unknown,
  ) {
    super(message, code, { cause })
    this.name = 'AccountError'
  }
}

export interface WerdenAccountServiceDeps {
  /** Test seams for the OIDC client; production uses openid-client and the OS browser. */
  readonly oidcLibrary?: OidcClientLibrary
  readonly openBrowser?: (url: string) => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    werdenAccount: WerdenAccountService
  }
}

/**
 * Research account service: owns the standard OIDC Authorization Code + PKCE client
 * and exposes a read-only, token-free snapshot to the host and renderer.
 */
export class WerdenAccountService {
  readonly ctx: Context
  readonly config: AccountConfig
  readonly credentials: AccountCredentialStore
  readonly oidc: OidcAccountClient | undefined = undefined
  private readonly lifetime = new AbortController()

  constructor(ctx: Context, rawConfig?: Partial<AccountConfig>, deps: WerdenAccountServiceDeps = {}) {
    this.ctx = ctx
    this.config = resolveAccountConfig(rawConfig)
    this.credentials = new AccountCredentialStore(
      () => ctx.get('credentials' as never) as CredentialProvider | undefined,
    )
    if (this.config.oidcEnabled) {
      this.oidc = new OidcAccountClient({
        credentials: this.credentials,
        config: this.config,
        ...(deps.oidcLibrary ? { library: deps.oidcLibrary } : {}),
        ...(deps.openBrowser ? { openBrowser: deps.openBrowser } : {}),
      })
    }
  }

  dispose(): void {
    this.lifetime.abort()
    this.oidc?.dispose()
  }

  /** Synchronous read-only OIDC state (four states + read-only account summary, no tokens). */
  getOidcState(): AccountOidcState | undefined {
    return this.oidc?.snapshot()
  }

  private requireOidc(): OidcAccountClient {
    if (!this.oidc) {
      throw new AccountError(503, 'OIDC_NOT_CONFIGURED', '当前宿主未启用科研账号 OIDC 登录')
    }
    return this.oidc
  }

  private buildSnapshot(): AccountSnapshotSummary {
    const state = this.oidc?.snapshot()
    if (state?.phase === 'authenticated' && state.user) {
      const derivedId = state.user.email || state.user.username || 'oidc-account'
      return {
        status: 'authenticated',
        apiConfigured: true,
        user: {
          id: derivedId,
          email: state.user.email,
          username: state.user.displayName,
          emailVerified: state.user.emailVerified,
        },
        oidc: state,
      }
    }
    return {
      status: 'unauthenticated',
      apiConfigured: Boolean(this.oidc),
      ...(state ? { oidc: state } : {}),
    }
  }

  /** Read-only snapshot for the renderer; triggers a single-flight refresh inside the skew window. */
  async getSnapshotSummary(_signal?: AbortSignal): Promise<AccountSnapshotSummary> {
    await this.oidc?.ready()
    this.oidc?.refreshIfNeeded()
    return this.buildSnapshot()
  }

  /** Starts (or joins) the loopback Authorization Code + PKCE login; returns the four-state snapshot. */
  async beginOidcLogin(): Promise<AccountSnapshotSummary> {
    const oidc = this.requireOidc()
    await oidc.beginLogin()
    return this.buildSnapshot()
  }

  /**
   * Starts (or joins) the PKCE registration flow against the IdP registrations endpoint. It reuses the login
   * pending state, loopback callback, timeout, cancellation and code exchange; returns the four-state snapshot.
   */
  async beginOidcRegistration(): Promise<AccountSnapshotSummary> {
    const oidc = this.requireOidc()
    await oidc.beginRegistration()
    return this.buildSnapshot()
  }

  /** Cancels a pending browser login (cancelled error state); returns the four-state snapshot. */
  async cancelOidcLogin(): Promise<AccountSnapshotSummary> {
    const oidc = this.requireOidc()
    await oidc.cancelLogin()
    return this.buildSnapshot()
  }

  /** Forces a single-flight refresh of the stored OIDC tokens (used by tests/ops; UI polls state). */
  async refreshOidcSession(): Promise<AccountSnapshotSummary> {
    const oidc = this.requireOidc()
    await oidc.ensureFreshAccessToken({ force: true })
    return this.buildSnapshot()
  }

  /**
   * Logout: cancels any pending flow, best-effort revokes the refresh token, clears the
   * credential record, returns to unauthenticated and (system browser mode) opens the
   * RP-initiated end-session URL.
   */
  async logout(): Promise<{ loggedOut: true; oidcLoggedOut?: boolean }> {
    let oidcLoggedOut = false
    if (this.oidc) {
      await this.oidc.logout()
      oidcLoggedOut = true
    }
    return { loggedOut: true, ...(oidcLoggedOut ? { oidcLoggedOut: true } : {}) }
  }
}
