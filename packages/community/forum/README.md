# @werden-science/dsh-forum

## Overview

`@werden-science/dsh-forum` is an independently toggleable DeepSeek Harness (DSH) Cordis plugin that bridges the native forum shell to the Flarum backend without exposing tokens to the renderer. It is owner-only: every route under `/werden/api/forum` is registered with `webServer.register({ kind: 'prefix', path: '/werden/api/forum', auth: 'required' })` and additionally requires the authenticated peer to be `owner`.

- **Session exchange**: `POST /werden/api/forum/session` reads the host-held Keycloak access token from `ctx.credentials` (`FORUM_KEYCLOAK_ACCESS_TOKEN`), exchanges it at the Flarum auth adapter (`POST /api/werden/forum/session`) for a scoped `werden-forum` API token, verifies it through the protected `GET /api/werden/forum/me` probe, and stores the Flarum token only in `ctx.credentials` (`FORUM_FLARUM_TOKEN`); the session user summary is cached in `FORUM_SESSION_USER`. No token is ever returned to the renderer.
- **Read/write**: `GET /bootstrap`, `GET /session`, `GET /me`, `GET /discussions`, `GET /discussions/:id`, `POST /discussions`, `POST /discussions/:id/posts`, `POST /logout`. JSON:API responses are validated and mapped to stable DTOs/error codes.
- **Session resilience**: Flarum public `GET` endpoints silently downgrade invalid tokens to guest access, so cached tokens are validated with the protected `/me` probe; a 401 triggers a single-flight token re-exchange and one retry.
- **Write cooldown**: creating discussions and replying share a default 10 s cooldown (`defaultWriteCooldownMs`) mirroring Flarum's `PostCreationThrottler`; within the window the bridge answers `429 FORUM_RATE_LIMITED` with `retryAfterSeconds` and a `Retry-After` header without calling the upstream. Upstream 429 responses reuse their `Retry-After` when present.
- **Config**: Schemastery `Config` (`resolveForumConfig`) validates `flarumBaseUrl`, the Keycloak/Flarum API base URLs, credential ref names (`keycloakCredentialRef`, `flarumTokenCredentialRef`, `sessionUserCredentialRef`, distinct and non-empty), request timeout, `defaultWriteCooldownMs`, and adapter path overrides. Every side effect is registered through `ctx.effect` and released on dispose.

Related deployment artifacts (Flarum auth adapter package `werden/forum-auth` and the isolated host smoke scripts) live in `deliverables/forum-account-20261225/p1/` of this repository and are not part of the npm package.

## Model Experience

The bridge does not call an LLM and does not register tools or prompts; it only exposes owner-only HTTP endpoints consumed by the native forum shell. Tool/model behavior is unaffected when the plugin is disabled, and no forum content is injected into model context. Errors surface as stable codes (`FORUM_NOT_CONFIGURED`, `FORUM_CREDENTIALS_UNAVAILABLE`, `FORUM_AUTH_FAILED`, `FORUM_FORBIDDEN`, `FORUM_NOT_FOUND`, `FORUM_CONFLICT`, `FORUM_RATE_LIMITED`, `FORUM_UPSTREAM_MALFORMED`, `FORUM_UPSTREAM_UNAVAILABLE`, etc.) without leaking credentials.

## Known Limitations and Deferred Work

- The package is not yet wired into `packages/bundle/science/cordis.patch.yml`; bundle registration, release package-list inclusion (current public release baseline counts 24 packages) and UI integration of the native forum shell are planned for P2. Until then the package is marked `"private": true` so `pnpm run release:check` / `release:pack` keep covering the existing 24-package public release baseline; remove `private` and update the release list/docs/bundle together in P2.
- `contentHtml` sanitization/allowlisting and rich content rendering are deferred to the UI phase; the bridge returns the host-validated content fields only.
- Discussion list pagination currently uses offset/limit with `page.total` left `null`; full pagination metadata is a P2 follow-up.
- Automatic session refresh is triggered by the 401 probe path; proactive refresh based on the Flarum token's `expiresIn` is not implemented yet.
- Real DSH Desktop acceptance is pending (P1 host evidence covers DSH 0.3.0-rc.4 Web; Desktop uses the same host APIs and is planned for P4 two-end acceptance).
