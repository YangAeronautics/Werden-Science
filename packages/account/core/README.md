# @werden-science/dsh-account

## Overview

`@werden-science/dsh-account` is an independently toggleable L2 DeepSeek Harness (DSH) plugin providing an optional research account service (`ctx.werdenAccount`). It is a **standard OIDC client only**: Authorization Code + PKCE (S256) through the mature `openid-client` package with a fixed loopback callback on `127.0.0.1`.

This package only provides account sign-in/sign-out and account state; it registers no model provider.

Disabling `werden-account` in `packages/bundle/science/cordis.patch.yml` leaves the core workbench and DSH host models fully operational.

### DSH standard OIDC account client

`WerdenAccountService.oidc` implements Authorization Code + PKCE (S256):

- **Endpoints (owner-only `/werden/api/account`, DSH 0.3 `auth: 'required'`)**: `POST oidc/login`, `POST oidc/register`, `POST oidc/cancel`, `POST oidc/refresh`, `POST logout`; `GET state` / `GET ''` return the snapshot: `status`, `apiConfigured`, read-only `user` summary and `oidc` four-state state (`phase: unauthenticated | pending | authenticated | error`, read-only `user` or `error`, `authorizationUrl` only while pending, `registrationEnabled` capability, `phoneVerificationEnabled` reserved switch, `accountConsoleUrl`). **Registration** is not a static URL: `POST oidc/register` runs `beginRegistration()`, which reuses the login PKCE/state/nonce, loopback callback, pending state, timeout, cancellation and code exchange, but builds the authorization URL against the IdP registrations endpoint (`/protocol/openid-connect/registrations`) with `client_id`, `response_type=code`, `scope`, `redirect_uri`, `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`. The snapshot never exposes the registration endpoint as a clickable URL. With `verifyEmail=true` the IdP may stop at email verification instead of returning to the loopback callback.
- **Tokens**: stored only in `ctx.credentials` as the grant record `werden-account/oidc` (`accessToken`, optional `refreshToken` / `idToken`, expiry, validated subject and read-only user summary). Snapshots, logs and error messages never contain tokens, PKCE verifiers, nonces or raw IdP errors. Default client is public with `ClientAuth = None()` (no secret).
- **Refresh**: single-flight `ensureFreshAccessToken()`; a rejected refresh clears the record and reports `OIDC_REFRESH_FAILED`. `refreshIfNeeded()` runs when a snapshot is assembled inside the refresh skew window.
- **Logout**: cancels any pending flow, best-effort revokes the refresh token at the IdP, clears the credential record and (system browser mode) opens the RP-initiated end-session URL.
- **Config (`AccountConfig` / Schemastery `Config`)**: `enabled`, `oidcEnabled` (true), `oidcIssuer` (`https://accounts.werdenai.com/realms/werden`), `oidcClientId` (`dsh-web`), `oidcCallbackPort` (`43120`), `oidcCallbackPath` (`/oidc/callback`), `oidcScope` (`openid profile email`), `oidcAccountConsoleUrl`, `oidcRegistrationEnabled` (default `true`: the production realm has `registrationAllowed=true` + email verification; set `false` when IdP registration is closed so the UI hides the register entry and the copy no longer promises registration), `oidcRegistrationUrl` (internal registration endpoint base, default Keycloak `…/protocol/openid-connect/registrations`; PKCE parameters are appended per request; empty string derives it from `oidcIssuer`; never exposed as a clickable URL), `oidcPhoneVerificationEnabled` (default `false`; reserved for phone-code registration/login, hidden when false and rendered disabled when true), `oidcLoginTimeoutMs`, `oidcBrowser` (`system` | `none`; `none` leaves the auth URL pending for tests/manual reopening), `oidcRefreshSkewMs`. Desktop hosts use the formal `dsh-desktop` client with `oidcClientId: 'dsh-desktop'` and `oidcCallbackPort: 43121`.
- **UI**: `ResearchAccountState.oidc` mirrors the snapshot; Agent-UI's `OidcAccountCard` renders the four states in settings, the account dialog and the first-run account step. Cancellation (`error.cancelled === true`) is a neutral result (`data-phase="cancelled"`, `role="status"`), failures use user-facing copy mapped from `OIDC_*` codes, and logout goes through a confirmation dialog describing its scope.
- **Error copy**: host error messages are user language (`登录未完成，请重试。`, `科研账号服务暂时不可用，请稍后重试。`, `等待登录超时，请重试。`, `登录已取消，可随时重新登录。`, etc.); technical codes remain only in `error.code` for diagnostics, and callback HTML pages never expose protocol parameters or ports.

## Model Experience

`@werden-science/dsh-account` contributes no model-visible prompt section or tool schema. Its OIDC account state is consumed only by the workbench UI and the owner-only account route; it does not register a model provider or inject credentials into model calls. Model choices and model credentials remain in DSH settings.

#### KV Cache effect

No dynamic account state is injected into model-visible prompts or tool schemas, preserving reusable prompt prefixes.

## Known Limitations and Deferred Work

- Desktop hosts must set `oidcClientId: 'dsh-desktop'` and `oidcCallbackPort: 43121` (matching the registered redirect URI); the package default targets `dsh-web` / `43120`. Real Desktop UI acceptance is still pending; the OIDC flow itself was verified against the real DSH 0.3.0-rc.4 Web host for both formal client ids.
- Sign-out is per-application plus the IdP browser session behaviour described above; cross-application immediate sign-out is not promised.
- The account snapshot carries only identity and OIDC state; it exposes no extra account or catalog data.
