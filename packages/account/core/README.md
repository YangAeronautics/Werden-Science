# @werden-science/dsh-account

## Overview

`@werden-science/dsh-account` is an independently toggleable L2 DeepSeek Harness (DSH) plugin providing an optional account service (`ctx.werdenAccount`) and a protocol-aware LLM provider adapter (`WerdenCloudLlmAdapter`).

The adapter registers the native DSH provider `werden-cloud` via `ctx.llm.registerAdapter` and `ctx.llm.registerConfigurableProviders`, supporting three wire protocols:

- `anthropic-messages` (`/v1/messages`)
- `openai-responses` (`/v1/responses`)
- `openai-chat` (`/v1/chat/completions`)

Disabling `werden-account` in `packages/bundle/science/cordis.patch.yml` leaves the core workbench and DSH native/BYOK models fully operational.

### DSH standard OIDC account client

`WerdenAccountService.oidc` implements Authorization Code + PKCE (S256) through the mature `openid-client` package with a fixed loopback callback on `127.0.0.1`:

- **Endpoints (owner-only `/werden/api/account`, DSH 0.3 `auth: 'required'`)**: `POST oidc/login`, `POST oidc/cancel`, `POST oidc/refresh`, `POST logout`; `GET state` / `GET ''` include the four-state snapshot `status.oidc` (`phase: unauthenticated | pending | authenticated | error`, read-only `user` summary or `error`, `authorizationUrl` only while pending, `registrationEnabled` capability, `accountConsoleUrl`).
- **Tokens**: stored only in `ctx.credentials` as the grant record `werden-account/oidc` (`accessToken`, optional `refreshToken` / `idToken`, expiry, validated subject and read-only user summary). Snapshots, logs and error messages never contain tokens, PKCE verifiers, nonces or raw IdP errors. Default client is public with `ClientAuth = None()` (no secret).
- **Refresh**: single-flight `ensureFreshAccessToken()`; a rejected refresh clears the record and reports `OIDC_REFRESH_FAILED`. `refreshIfNeeded()` runs when a snapshot is assembled inside the refresh skew window.
- **Logout**: cancels any pending flow, best-effort revokes the refresh token at the IdP, clears the credential record and (system browser mode) opens the RP-initiated end-session URL.
- **Config (`AccountConfig` / Schemastery `Config`)**: `oidcEnabled` (true), `oidcIssuer` (`https://accounts.werdenai.com/realms/werden`), `oidcClientId` (`dsh-web`), `oidcCallbackPort` (`43120`), `oidcCallbackPath` (`/oidc/callback`), `oidcScope` (`openid profile email`), `oidcAccountConsoleUrl`, `oidcRegistrationEnabled` (default `false`; only flip to `true` when Keycloak `registrationAllowed` + SMTP are live so the UI does not promise registration), `oidcLoginTimeoutMs`, `oidcBrowser` (`system` | `none`; `none` leaves the auth URL pending for tests/manual reopening), `oidcRefreshSkewMs`. Desktop hosts use the formal `dsh-desktop` client with `oidcClientId: 'dsh-desktop'` and `oidcCallbackPort: 43121`.
- **UI**: `ResearchAccountState.oidc` mirrors the snapshot; Agent-UI's `OidcAccountCard` renders the four states in settings, the account dialog and the first-run account step. Cancellation (`error.cancelled === true`) is a neutral result (`data-phase="cancelled"`, `role="status"`), failures use user-facing copy mapped from `OIDC_*` codes, and logout goes through a confirmation dialog describing its scope. The old `/account/login|register` routes and email/password UI were removed from the account UI and remain only as legacy host compatibility endpoints.
- **Error copy**: host error messages are user language (`登录未完成，请重试。`, `科研账号服务暂时不可用，请稍后重试。`, `等待登录超时，请重试。`, `登录已取消，可随时重新登录。`, etc.); technical codes remain only in `error.code` for diagnostics, and callback HTML pages never expose protocol parameters or ports.

## Model Experience

`WerdenCloudLlmAdapter` maps HTTP and stream outcomes directly to DSH's first-party error taxonomy (`ACCOUNT_SIGN_IN_REQUIRED`, `ACCOUNT_TOKEN_INVALID`, `ACCOUNT_QUOTA`, `EMPTY_RESPONSE`, `RATE_LIMIT`, `CONTEXT_WINDOW_EXCEEDED`), and reports disjoint `TokenUsage` (`inputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `outputTokens`, `reasoningTokens`).

#### KV Cache effect

- **Anthropic Messages route (`anthropic-messages`)**: emits deterministic `cache_control: { type: 'ephemeral' }` breakpoints on the leading system prompt and trailing history turn without rewriting prior messages, preserving upstream prompt-cache hit rates on long literature sessions.
- **OpenAI Chat / Responses routes (`openai-chat`, `openai-responses`)**: forwards conversation prefixes unmodified with `stream_options: { include_usage: true }` and parses DeepSeek `prompt_cache_hit_tokens` as well as OpenAI/Gemini `cached_tokens` so cache hits are strictly separated from uncached input tokens.
- Short-lived gateway tokens are resolved per request from `ctx.credentials` and never enter model prompts or KV prefixes.

## Known Limitations and Deferred Work

- Wallet/control-plane APIs still authenticate with the legacy cloud session token; binding wallets to the OIDC `sub` is a backend follow-up. Until then, OIDC-only accounts show the read-only account card and an honest “云钱包尚未接入” note; wallet/redeem sections remain available when the host provides wallet data.
- **Same-subject gate**: when OIDC is authenticated, legacy cloud `wallet` / `orgs` / `activeOrg` / `usageSyncedAt` and the legacy user id/email/tier are carried over **only when the legacy cloud user's email matches the OIDC identity email (case-insensitive)**. A different email yields an OIDC-only snapshot with the legacy wallet, orgs and email stripped, so another identity's wallet/email cannot appear on the new OIDC account screen. Email matching is the conservative gate available before wallets are bound to the OIDC `sub` on the backend.
- Desktop hosts must set `oidcClientId: 'dsh-desktop'` and `oidcCallbackPort: 43121` (matching the registered redirect URI); the package default targets `dsh-web` / `43120`. Real Desktop UI acceptance is still pending; the OIDC flow itself was verified against the real DSH 0.3.0-rc.4 Web host for both formal client ids.
- Legacy `/account/login`, `/account/register` and cloud password login methods remain in the host package for backward compatibility; the Agent-UI no longer renders any self-built email/password/forgot-password form.
- Native DSH host runtime verification of third-party `ctx.llm.registerAdapter` + `ACCOUNT_QUOTA` propagation requires an isolated `@deepseek-ai/dsh` installation prefix (`scripts/smoke-science-host.mjs --account-probe`).
