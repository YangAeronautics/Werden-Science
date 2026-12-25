import { describe, expect, it } from 'vitest'
import { mergeLiveAccount } from '../src/client/research-account-merge.ts'
import type { ResearchAccountState, ResearchOidcState } from '../src/client/registry/blocks/agent-ui/research-workbench/research-types.ts'

const CONSOLE_URL = 'https://accounts.werdenai.com/realms/werden/account/'
const USER = { displayName: '林夏', email: 'lin@lab.edu.cn', emailVerified: true, username: 'linxia' }
const AUTH_OIDC: ResearchOidcState = {
  phase: 'authenticated',
  user: USER,
  registrationEnabled: false,
  accountConsoleUrl: CONSOLE_URL,
}
const CANCELLED_OIDC: ResearchOidcState = {
  phase: 'error',
  error: { code: 'OIDC_CANCELLED', message: '登录已取消，可随时重新登录。', cancelled: true },
  registrationEnabled: false,
  accountConsoleUrl: CONSOLE_URL,
}

function account(oidc: ResearchOidcState | undefined, extra: Partial<ResearchAccountState> = {}): ResearchAccountState {
  return {
    status: oidc?.phase === 'authenticated' ? 'authenticated' : 'unauthenticated',
    apiConfigured: false,
    providerId: 'werden-cloud',
    ...(oidc?.phase === 'authenticated' && oidc.user
      ? { user: { id: 'oidc-researcher', email: oidc.user.email, username: oidc.user.displayName, accountTier: 'regular' as const, emailVerified: oidc.user.emailVerified } }
      : {}),
    ...(oidc ? { oidc } : {}),
    ...extra,
  }
}

describe('live account snapshot merge (F1)', () => {
  it('keeps an authenticated OIDC identity through snapshot refreshes, including snapshots without oidc', () => {
    const live = account(AUTH_OIDC)
    // Snapshot carrying the same authenticated OIDC state (the fixed mapSnapshotAccount path).
    expect(mergeLiveAccount(live, account(AUTH_OIDC))?.oidc).toMatchObject({ phase: 'authenticated', user: USER })
    // Refresh from an older host / partial snapshot that omits oidc must not log the user out.
    const stripped = account(undefined, { status: 'unauthenticated' })
    expect(mergeLiveAccount(live, stripped)).toMatchObject({
      status: 'unauthenticated',
      oidc: { phase: 'authenticated', user: USER },
    })
  })

  it('never overwrites a neutral cancelled state with an unauthenticated snapshot lacking oidc', () => {
    const cancelled = account(CANCELLED_OIDC)
    const incomingStripped = account(undefined, { status: 'unauthenticated' })
    expect(mergeLiveAccount(cancelled, incomingStripped)?.oidc).toEqual(CANCELLED_OIDC)
    // Cancelling from an authenticated live state updates to the cancelled snapshot (incoming oidc is authoritative).
    expect(mergeLiveAccount(account(AUTH_OIDC), account(CANCELLED_OIDC))?.oidc).toEqual(CANCELLED_OIDC)
  })

  it('honors registrationEnabled=true from the very first snapshot so first screen can show registration affordance', () => {
    const first = account({ phase: 'unauthenticated', registrationEnabled: true, accountConsoleUrl: CONSOLE_URL })
    const merged = mergeLiveAccount(undefined, first)
    expect(merged?.oidc).toMatchObject({ phase: 'unauthenticated', registrationEnabled: true })
    // A subsequent snapshot that explicitly says registration is off wins (capability is authoritative).
    const off = account({ phase: 'unauthenticated', registrationEnabled: false, accountConsoleUrl: CONSOLE_URL })
    expect(mergeLiveAccount(merged, off)?.oidc).toMatchObject({ registrationEnabled: false })
  })

  it('adopts explicit logout and preserves other account snapshot fields', () => {
    const live = account(AUTH_OIDC)
    const loggedOut = account({ phase: 'unauthenticated', registrationEnabled: false, accountConsoleUrl: CONSOLE_URL })
    expect(mergeLiveAccount(live, loggedOut)?.oidc).toMatchObject({ phase: 'unauthenticated' })
    expect(mergeLiveAccount(live, null)).toBeNull()
    expect(mergeLiveAccount(live, undefined)).toBe(live)
    const refreshedWallet = account(undefined, {
      wallet: { promoMicroCny: 1_000_000, planMicroCny: 0, cashMicroCny: 2_000_000, totalMicroCny: 3_000_000, invoiceableMicroCny: 2_000_000 },
    })
    expect(mergeLiveAccount(live, refreshedWallet)).toMatchObject({
      oidc: { phase: 'authenticated' },
      wallet: { totalMicroCny: 3_000_000 },
    })
  })
})
