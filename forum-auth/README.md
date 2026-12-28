# Werden Forum Auth (`werden/forum-auth`)

Flarum 2.1 extension for the **Werden native forum shell**. It is a thin
authentication adapter between the unified-account Keycloak realm and Flarum's
own authorisation system; it does **not** replace the `floxum-oidc` browser
login, and it does not implement an OIDC provider.

Version: `0.1.1` (W736 username CJK support; W223 P1 base) · Flarum extension ID: `werden-forum-auth`.

### Username policy (W736)

Keycloak's realm `werden` accepts Chinese usernames since W734 (Han U+4E00–U+9FFF, ASCII letters/digits, `. _ @ -`, min 2 chars). Since 0.1.1 the provisioning path keeps them:

- `AccountRules::usernameBase()` keeps **Han characters U+4E00–U+9FFF, ASCII letters/digits and `_ -`**, strips everything else (spaces, `<`, `>`, `.`, `@`, emoji …) and trims leading/trailing `_`/`-`; empty → `member`.
- Length is counted in **characters (mbstring)**: minimum **2** (so `张三`, `李四` stay as-is; single-char names are padded with `0`, e.g. `寒` → `寒0`), maximum **30** (`users.username` is `varchar(100)`; 30 Han characters = 90 UTF-8 bytes, always fits).
- First character is a Han character, ASCII letter or digit (matches Keycloak). `.`/`@` are allowed by Keycloak but intentionally not allowed in Flarum usernames (they clash with mention/email syntax) and are stripped on provisioning.
- Collision suffix logic is unchanged: `base`, then `base-xxxx` (room computed in characters so mixed/CJK bases stay ≤30 codepoints).
- `AccountRules::isValidUsername()` exposes the same pattern/length rule for tests; the Flarum browser path's matching validation is installed by `werden-science/theme` (v1.4.2+) on `UserResource::username`.
- Existing Flarum accounts are never renamed by this change (only newly provisioned users use the new rule).

## What it does

| Route | Auth | Behaviour |
| --- | --- | --- |
| `POST /api/werden/forum/session` | `Authorization: Bearer <Keycloak access token>` | Validates the JWT (JWKS/RS256, `iss`, `exp/nbf/iat`, `sub`, `azp` allow-list, required `aud`, required realm role, `typ=Bearer`), enforces per-IP/per-sub rate limits, resolves the Flarum user (existing `login_providers` mapping → auto-provision from verified email), and returns a scoped `werden-forum` Flarum token (default 3600s, sliding) plus a non-secret user DTO and `account` (`existing` / `linked` / `created`). |
| `GET /api/werden/forum/me` | `Authorization: Token <werden-forum token>` | Protected session probe; Flarum public GETs silently treat an invalid token as a guest, so the host bridge validates through this endpoint. |
| `POST /api/werden/forum/logout` | `Bearer` (revokes every `werden-forum` token of the mapped user) or `Token` (revokes that token) | Idempotent; never touches browser session tokens. |

### Auto-provisioning (first in-app login)

When a verified Keycloak subject has no `login_providers` row:

1. The email is trusted only under floxum's rule: `email_verified === true`
   (or `"true"`), or `email_verified` absent **and** `trust_unverified_email`
   enabled. Otherwise the request is denied with `409 FORUM_EMAIL_NOT_VERIFIED`.
2. If a Flarum account with that verified email exists, the `oidc-werden`
   mapping is linked to it (unless that account is already linked to another
   subject of the same provider → `409 FORUM_ACCOUNT_CONFLICT`).
3. Otherwise a Flarum user is created inside one DB transaction: sanitized
   unique username (from `preferred_username`), trusted email, random
   unguessable password (never disclosed), `is_email_confirmed=true`, join the
   `Members` group, and write the `login_providers` mapping.
4. Concurrent first logins are serialized by unique constraints
   (`login_providers(provider, identifier)`, `users.email`, `users.username`):
   the loser rolls back, re-resolves and reuses the winner; persistent
   conflicts return `409 FORUM_ACCOUNT_CONFLICT`.
5. `auto_provision=0` restores the P0 behaviour (`404 FORUM_ACCOUNT_NOT_LINKED`).

### Rate limits, 429 and audit

- Per-IP (`rate_limit_ip_per_minute`, default 60) and per-subject
  (`rate_limit_sub_per_minute`, default 20) fixed windows on session exchange;
  per-IP on logout. Buckets are SHA-256 hashes — raw IPs/subjects are not
  written to the cache.
- `429` responses carry `retryAfterSeconds` and a `Retry-After` header.
- Audit events are logged through Flarum's logger with prefix
  `werden.forum_auth.` (`session_issued`, `session_denied`, `session_rejected`,
  `rate_limited`, `logout`) containing outcome/code/user id/`azp`/hashed
  sub+IP only — no tokens, emails, authorization headers or post content.

## Settings (Flarum `settings` table / defaults in `extend.php`)

| Key | Default | Notes |
| --- | --- | --- |
| `werden-forum-auth.issuer` | `https://accounts.werdenai.com/realms/werden` | Keycloak realm issuer |
| `werden-forum-auth.provider` | `werden` | floxum provider name (`login_providers.provider = oidc-werden`) |
| `werden-forum-auth.allowed_clients` | `dsh-web,dsh-desktop` | Keycloak `azp` allow-list |
| `werden-forum-auth.audience` | `werden-forum` | Required `aud`; add the audience mapper to `dsh-web`/`dsh-desktop` |
| `werden-forum-auth.required_role` | `werden_user` | Required realm role (empty disables) |
| `werden-forum-auth.jwks_uri` | (derived) | Override only for non-standard realms |
| `werden-forum-auth.auto_provision` | `1` | Create/link on first in-app login |
| `werden-forum-auth.trust_unverified_email` | `0` | floxum's `trust_unverified_email` rule |
| `werden-forum-auth.username_claim` | `preferred_username` | Claim used for the username suggestion |
| `werden-forum-auth.email_claim` | `email` | Claim used for the trusted email |
| `werden-forum-auth.member_group_id` | `0` | 0 = look up group `Members` |
| `werden-forum-auth.rate_limit_sub_per_minute` | `20` | 0 disables |
| `werden-forum-auth.rate_limit_ip_per_minute` | `60` | 0 disables |

## Install / rollback (production notes)

The package itself has no VCS repositories: `composer.json` requires only
`flarum/core` and `lcobucci/jwt` + `lcobucci/clock` (already installed with
`floxum-oidc`). Build the deployable zip from this directory (see
`../scripts/build-extension.sh` or `../dist/werden-forum-auth-0.1.0.zip`).

On the Flarum host:

```bash
# 0) backup composer.json, composer.lock and a DB dump first (root-only)
cd /opt/flarum
composer config repositories.werden-forum-auth artifact /opt/werden-p1/dist
composer require werden/forum-auth:0.1.0 --no-interaction
php flarum extension:enable werden-forum-auth
```

> Known host quirk (P0 finding): Flarum's root `composer.json` contains a
> `vcs` repository for `floxum/flarum-ext-oidc` that needs GitHub credentials
> for any Composer metadata refresh. The P1 deploy script therefore temporarily
> removes that repository entry during `composer require` (after backing up
> `composer.json`/`composer.lock`) and restores it afterwards. Configure
> Composer auth or move floxum to an artifact repository for permanent
> deployments.

Rollback: `php flarum extension:disable werden-forum-auth`, `composer remove
werden/forum-auth`, restore `composer.json`/`composer.lock` + `composer
dump-autoload`, delete `werden-forum-auth.%` settings, and remove any test
users/mappings/discussions created during verification. The extension adds no
database tables or migrations.

## Tests

- PHPUnit (pure rules): `vendor/bin/phpunit -c phpunit.xml` with
  `FLARUM_AUTOLOAD=/opt/flarum/vendor/autoload.php`.
- JWT verifier against a real Keycloak token:
  `W219_KC_TOKEN_FILE=... W219_ALLOWED_CLIENTS=... W219_AUDIENCE=werden-forum php tests/verify-standalone.php`.
- PHP lint: `php -l` every file under `src/`.

## Security boundaries

- No token, email, authorization header or post content is written to logs.
- The Keycloak token is verified offline; the realm's 5-minute access-token
  lifetime bounds revocation latency. A future revision may add introspection.
- The adapter never accepts ID tokens (`typ=Bearer` required), never trusts
  unverified email for linking/creation unless explicitly opted in, and never
  auto-links a provider account already bound to another subject.
