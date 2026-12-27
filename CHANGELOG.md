# Changelog

## [0.2.0] - 2026-12-26

- Channel: Stable
- Supported DSH: `>=0.3.0-rc.1 <0.4.0-0`
- DSH prerequisite: DSH must satisfy the declared engines.dsh range above. Below its lower bound the host disables this plugin before its UI can show upgrade guidance; use a complete installer or upgrade DSH first.

### Features

- **compat:** verify DSH 0.3.0-rc.5 and update release docs (`888afef`)
- **bridge:** ship verified announcements feed (3 stable releases + 3 links) (`e9313d7`)
- **ui-kit:** accept announcement version and sync verified feed contract (`8df7ae3`)
- **bridge:** serve static announcements feed from bundled JSON (`b51f901`)
- **ui-kit:** wire topbar announcement center to static JSON feed (`a85839c`)
- **ui-kit:** add About & Updates settings section with DSH preflight (W272) (`21871ab`)
- **updater:** add locked in-place plugin updater service and release discovery (W272) (`e789945`)
- **compat:** allow unverified DSH 0.3.x with strategy B runtime notice (`62a8b51`)
- **community:** add owner-only DSH forum bridge package (P1) (`d547cab`)
- **account:** add standard OIDC client and four-state account UI (`e173261`)

### Fixes

- **bridge:** wire /werden/api/announcements into the HTTP handler (`b931ad9`)
- **bridge:** sync verified forum link summary (no official announcements yet) (`7d24b83`)
- **ui-kit:** pick up Agent-UI announcement catch-binding fix (`7b439e2`)
- **release:** publish audited prebuilt distributions from release workflows (W280) (`9a1bc2f`)
- **updater:** accept prebuilt distribution root manifest (W279) (`1c12c85`)
- **release:** persist strategy B prebuilt tooling in CI (`fdb6f42`)
- **ui-kit:** OIDC-aware sidebar menu and scoped logout Escape (W264 F2-F5) (`138a06e`)
- **ui-kit:** preserve live OIDC state across snapshot refreshes (W264 F1) (`85ca7bb`)
- **workbench:** map OIDC account state from surface snapshots (W264 F1) (`5e40e5f`)
- **experiment:** fall back to native Windows termination when taskkill hangs (`a263592`)
- **ui-kit:** sync W239 account UI revisions (neutral cancel, logout confirm, login-only default) (`5736fbd`)
- **account:** user-facing OIDC copy, registration capability and subject-gated account fields (`9307681`)
- **literature:** keep table dialogue text-only when a table crop exists (`08a1252`)

### Other Changes

- **ui-kit:** wait for dialog focus restore in announcement spec (`ac3f1b6`)
- **ci:** stabilize two specs under full-suite load (`252c4c2`)
- **bridge:** avoid Node fetch blocked ephemeral ports in fixtures (W337) (`4bcda94`)
- **acceptance:** allow rc.5 in DSH smoke and lab tools (W324) (`95466f6`)
- **experiment:** retry Windows temp cleanup after cancelled launches (`3470cb6`)
- **release:** allow git-backed checks enough time under full gate (`48a70da`)
- **release:** document DSH lower-bound prerequisite and release note (W272) (`05e4f79`)
- **ui-kit:** refresh third-party notices after bundle audit (W264 F6) (`f20d6de`)
- **release:** normalize release docs and clarify scope (`d904ff4`)
- **release:** add Next and stable release workflows (`2acb98d`)
- **release:** record release channel feasibility and host contract (`ed60347`)
- **bridge:** avoid Node fetch blocked ephemeral ports in management fixture (`5b34cb3`)
- **community:** keep forum bridge package private until P2 release inclusion (`aaa2f50`)
- **community:** add README for the forum bridge package (`6685846`)
