# @werden-science/dsh-account

## Overview

`@werden-science/dsh-account` is an independently toggleable L2 DeepSeek Harness (DSH) plugin providing an optional account service (`ctx.werdenAccount`) and a protocol-aware LLM provider adapter (`WerdenCloudLlmAdapter`).

The adapter registers the native DSH provider `werden-cloud` via `ctx.llm.registerAdapter` and `ctx.llm.registerConfigurableProviders`, supporting three wire protocols:

- `anthropic-messages` (`/v1/messages`)
- `openai-responses` (`/v1/responses`)
- `openai-chat` (`/v1/chat/completions`)

Disabling `werden-account` in `packages/bundle/science/cordis.patch.yml` leaves the core workbench and DSH native/BYOK models fully operational.

## Model Experience

`WerdenCloudLlmAdapter` maps HTTP and stream outcomes directly to DSH's first-party error taxonomy (`ACCOUNT_SIGN_IN_REQUIRED`, `ACCOUNT_TOKEN_INVALID`, `ACCOUNT_QUOTA`, `EMPTY_RESPONSE`, `RATE_LIMIT`, `CONTEXT_WINDOW_EXCEEDED`), and reports disjoint `TokenUsage` (`inputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `outputTokens`, `reasoningTokens`).

#### KV Cache effect

- **Anthropic Messages route (`anthropic-messages`)**: emits deterministic `cache_control: { type: 'ephemeral' }` breakpoints on the leading system prompt and trailing history turn without rewriting prior messages, preserving upstream prompt-cache hit rates on long literature sessions.
- **OpenAI Chat / Responses routes (`openai-chat`, `openai-responses`)**: forwards conversation prefixes unmodified with `stream_options: { include_usage: true }` and parses DeepSeek `prompt_cache_hit_tokens` as well as OpenAI/Gemini `cached_tokens` so cache hits are strictly separated from uncached input tokens.
- Short-lived gateway tokens are resolved per request from `ctx.credentials` and never enter model prompts or KV prefixes.

## Known Limitations and Deferred Work

- Browser OAuth 2.0 PKCE and RFC 8628 Device Code sign-in remain future work on top of the same credential grant record.
- Native DSH host runtime verification of third-party `ctx.llm.registerAdapter` + `ACCOUNT_QUOTA` propagation requires an isolated `@deepseek-ai/dsh` installation prefix (`scripts/smoke-science-host.mjs --account-probe`).
