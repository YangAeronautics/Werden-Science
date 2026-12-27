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
    expectTypeOf<AccountOidcState['phoneVerificationEnabled']>().toEqualTypeOf<boolean | undefined>()
    expectTypeOf<AccountSnapshotSummary['user']>().toEqualTypeOf<AccountUserSummary | undefined>()
    expectTypeOf<'accessToken' | 'refreshToken' | 'idToken' | 'codeVerifier'>().not.toMatchTypeOf<keyof AccountOidcState>()
    const phases: readonly AccountOidcPhase[] = ['unauthenticated', 'pending', 'authenticated', 'error']
    expect(phases).toHaveLength(4)
    const cancelled: AccountOidcError = { code: 'OIDC_CANCELLED', message: '已取消登录。', cancelled: true }
    expect(cancelled.cancelled).toBe(true)
  })

  it('exposes registration capability as a switch only; no static registration URL is part of the snapshot', () => {
    // Registration runs through the host PKCE flow (`POST oidc/register`); the snapshot carries only the
    // capability flag, never a clickable registration URL.
    expectTypeOf<'registrationUrl'>().not.toMatchTypeOf<keyof AccountOidcState>()
    const guest: AccountOidcState = { phase: 'unauthenticated', registrationEnabled: true, phoneVerificationEnabled: false }
    expect(guest.registrationEnabled).toBe(true)
    expect(guest.phoneVerificationEnabled).toBe(false)
    // Both capabilities are optional: older hosts may omit them without breaking the snapshot type.
    const minimal: AccountOidcState = { phase: 'pending' }
    expect(minimal.registrationEnabled).toBeUndefined()
    expect(minimal.phoneVerificationEnabled).toBeUndefined()
  })

  it('keeps the account snapshot to an explicit OIDC identity allow-list', () => {
    const snapshotKeys: Array<keyof AccountSnapshotSummary> = ['status', 'apiConfigured', 'user', 'degradedReason', 'oidc']
    expectTypeOf<keyof AccountSnapshotSummary>().toEqualTypeOf<(typeof snapshotKeys)[number]>()
    const userKeys: Array<keyof AccountUserSummary> = ['id', 'email', 'username', 'emailVerified']
    expectTypeOf<keyof AccountUserSummary>().toEqualTypeOf<(typeof userKeys)[number]>()
  })
})
