import {
  credentialKey,
  type CredentialProvider,
  type CredentialRecord,
  type GrantRecord,
} from '@deepseek-ai/dsh-credentials'

/** OIDC token grant: tokens live only inside `ctx.credentials`, never in snapshots or logs. */
export const ACCOUNT_OIDC_KEY = credentialKey('werden-account', 'oidc')
export const OIDC_GRANT_VERSION = 1

/** Read-only OIDC identity summary derived from the validated ID token claims. */
export interface StoredOidcUser {
  readonly displayName: string
  readonly email: string
  readonly emailVerified: boolean
  readonly username?: string | null
}

export interface StoredOidcSession {
  readonly version: number
  readonly issuer: string
  readonly clientId: string
  readonly subject: string
  readonly user: StoredOidcUser
  readonly accessToken: string
  readonly refreshToken?: string
  readonly idToken?: string
  /** Epoch milliseconds when the access token expires. */
  readonly expiresAt: number
  readonly updatedAt: string
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

export function parseOidcGrant(record: CredentialRecord | undefined): StoredOidcSession | undefined {
  if (!record || record.kind !== 'grant' || !isObject(record.payload)) return undefined
  const p = record.payload
  if (p.version !== OIDC_GRANT_VERSION) return undefined
  const issuer = nonEmptyString(p.issuer)
  const clientId = nonEmptyString(p.clientId)
  const subject = nonEmptyString(p.subject)
  const accessToken = nonEmptyString(p.accessToken)
  const updatedAt = nonEmptyString(p.updatedAt)
  const expiresAt = typeof p.expiresAt === 'number' && Number.isFinite(p.expiresAt) ? p.expiresAt : undefined
  const user = isObject(p.user) ? p.user : undefined
  const displayName = nonEmptyString(user?.displayName)
  const email = typeof user?.email === 'string' ? user.email : undefined
  if (!issuer || !clientId || !subject || !accessToken || !updatedAt || expiresAt === undefined || !user || !displayName || email === undefined) {
    return undefined
  }
  const refreshToken = nonEmptyString(p.refreshToken)
  const idToken = nonEmptyString(p.idToken)
  const username = typeof user.username === 'string' && user.username.trim().length > 0 ? user.username.trim() : null
  return {
    version: OIDC_GRANT_VERSION,
    issuer,
    clientId,
    subject,
    user: { displayName, email, emailVerified: user.emailVerified === true, username },
    accessToken,
    ...(refreshToken ? { refreshToken } : {}),
    ...(idToken ? { idToken } : {}),
    expiresAt,
    updatedAt,
  }
}

export class AccountCredentialStore {
  constructor(private readonly getCredentials: () => CredentialProvider | undefined) {}

  isAvailable(): boolean {
    return this.getCredentials() !== undefined
  }

  async readOidcSession(): Promise<StoredOidcSession | undefined> {
    const provider = this.getCredentials()
    if (!provider) return undefined
    return parseOidcGrant(await provider.readRecord(ACCOUNT_OIDC_KEY))
  }

  async writeOidcSession(session: Omit<StoredOidcSession, 'version'>): Promise<StoredOidcSession> {
    const provider = this.getCredentials()
    if (!provider) {
      throw new Error('DSH credentials service is unavailable; cannot persist OIDC session')
    }
    const stored: StoredOidcSession = { version: OIDC_GRANT_VERSION, ...session }
    await provider.modifyRecord(ACCOUNT_OIDC_KEY, async () => ({
      kind: 'grant',
      payload: stored,
    } satisfies GrantRecord))
    return stored
  }

  async clearOidcSession(): Promise<void> {
    const provider = this.getCredentials()
    if (!provider) return
    await provider.deleteRecord(ACCOUNT_OIDC_KEY)
  }
}
