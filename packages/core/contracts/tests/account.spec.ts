import { describe, expect, expectTypeOf, it } from 'vitest'
import type {
  AccountOidcError,
  AccountOidcPhase,
  AccountOidcState,
  AccountOidcUser,
  AccountSnapshotSummary,
  AccountUserSummary,
  BridgeSnapshot,
} from '../src/index.ts'

describe('research account OIDC contracts', () => {
  it('exposes the optional account snapshot on BridgeSnapshot without requiring dsh-account', () => {
    expectTypeOf<BridgeSnapshot['account']>().toEqualTypeOf<AccountSnapshotSummary | null | undefined>()
  })

  it('exposes the optional four-state OIDC snapshot with a read-only user summary and no token fields', () => {
    expectTypeOf<AccountSnapshotSummary['oidc']>().toEqualTypeOf<AccountOidcState | undefined>()
    expectTypeOf<AccountOidcState['phase']>().toEqualTypeOf<AccountOidcPhase>()
    expectTypeOf<AccountOidcState['user']>().toEqualTypeOf<AccountOidcUser | undefined>()
    expectTypeOf<AccountOidcState['error']>().toEqualTypeOf<AccountOidcError | undefined>()
    expectTypeOf<AccountOidcState['registrationEnabled']>().toEqualTypeOf<boolean | undefined>()
    expectTypeOf<AccountSnapshotSummary['user']>().toEqualTypeOf<AccountUserSummary | undefined>()
    expectTypeOf<'accessToken' | 'refreshToken' | 'idToken' | 'codeVerifier'>().not.toMatchTypeOf<keyof AccountOidcState>()
    const phases: readonly AccountOidcPhase[] = ['unauthenticated', 'pending', 'authenticated', 'error']
    expect(phases).toHaveLength(4)
    const cancelled: AccountOidcError = { code: 'OIDC_CANCELLED', message: '已取消登录。', cancelled: true }
    expect(cancelled.cancelled).toBe(true)
  })

  it('keeps the account snapshot free of billing, wallet and model-catalog fields', () => {
    expectTypeOf<keyof AccountSnapshotSummary>().not.toMatchTypeOf<'wallet' | 'orgs' | 'activeOrg' | 'paymentCapabilities' | 'usageSyncedAt'>()
    expectTypeOf<keyof AccountUserSummary>().not.toMatchTypeOf<'accountTier' | 'passwordHash'>()
  })
})
