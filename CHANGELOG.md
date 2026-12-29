# Changelog

## [0.3.1] - 2026-12-29

- Channel: Stable
- Supported DSH: `>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1`
- DSH prerequisite: DSH must satisfy the declared engines.dsh range above. Below its lower bound the host disables this plugin before its UI can show upgrade guidance; use a complete installer or upgrade DSH first.

### Features

- **dev:** isolate dev profiles and add unified toolchain wrapper + doctor (#76) (`d270613`)

### Fixes

- **installer:** migrate profiles left by earlier offline-store installers (`28b3cb1`)
- **bridge:** name the package in manual archive recovery commands (`617010b`)
- **bridge:** name tarball specs so fallback skips the old download host (`fc8951b`)
- **installer:** install the prebuilt bundle with an updatable source (`3cfc373`)
- **bridge:** update from GitHub archives and the OBS plugin mirror (`f2a22ad`)
- **installer:** retry closing Desktop after first launch (`55a5bf5`)

## [0.3.0] - 2026-12-29

- Channel: Stable
- Supported DSH: `>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1`
- DSH prerequisite: DSH must satisfy the declared engines.dsh range above. Below its lower bound the host disables this plugin before its UI can show upgrade guidance; use a complete installer or upgrade DSH first.

### Features

- **ui-kit:** sync new Werden Science logo into workbench chrome (#68) (`c27364a`)
- **forum-theme:** sync official new logo lockups and header sizing (W741, v1.5.2) (#67) (`059d40b`)
- **forum-theme:** add admin daily summary and convert-post-to-wish (W738, v1.5.0) (#65) (`060389f`)
- **forum:** allow Chinese usernames end to end (W736) (#63) (`f800fd4`)
- **forum-theme:** show wishes/progress only on forum home (v1.4.1) (#61) (`f5fe002`)
- **forum-theme:** add AI pre-publication compliance review (v1.4.0) (#60) (`f26a3ba`)
- **forum-theme:** 愿望清单与开发进度（v1.3.0，管理台在 /admin） (#58) (`9f8ff30`)
- **ui-kit:** collapse appearance to skin x light/dark and sync pending work (#51) (`6c297da`)
- **ui-kit:** add plugin use and settings on the capability market (#30) (`268b803`)
- **plugin-market:** add confirm-install orchestrator and bridge routes (#27) (`8ef3865`)
- **workspace:** accept pinned werden-plugin.v2 manifests (#24) (`e8b1921`)
- **calc:** make dsh-calc an independently installable bundle (#25) (`0fec4ef`)
- **account:** add registration entry, phone placeholder and refresh (W665) (#42) (`f51a8fc`)
- **forum:** add account registration entry to guest login guide and session refresh (W665) (#43) (`ac33f6e`)
- **forum:** add write flows, social features and tag-permission gating (F2+F3) (#38) (`c306f60`)
- **forum:** add read-only forum shell, bridge DTOs and workbench entry (F1) (#37) (`c32c02e`)

### Fixes

- **updater:** allow in-app updates from npm and GitHub installs (`a7fe6df`)
- **forum-theme:** count only leaf nodes in progress summary (W739, v1.5.1) (#66) (`4bf72df`)
- **forum-theme:** escape CSS min() for LESS and pin admin nav entry to top (#59) (`8df52ba`)
- **installer:** keep the publish summary step from failing a successful run (#48) (`0991880`)
- **community:** gate OIDC signup with registration token on allow_sign_up=0 (theme v1.2.8) (#29) (`fd115d1`)
- **community:** track forum theme/auth sources; fix bfcache guest login & reply back-loop (theme v1.2.6) (#10) (`108fed1`)
- **installer:** create the obsutil config file before obsutil config writes it (#41) (`5542925`)
- **ci:** let the setup-node NODE_AUTH_TOKEN placeholder through the npm guard (#36) (`3573ca5`)
- **scripts:** accept the `--` pnpm forwards to release and lab scripts (#34) (`5d87ad0`)
- **ci:** pin gate Python deps and hold tampered-token run active (#33) (`a48af01`)
- **ci:** use gate-compliant kebab release branch name (#19) (`a33cc73`)
- **ci:** install dependencies before release version validation (#18) (`6175bb0`)

### Other Changes

- **brand:** sync new Werden Science lockup, README hero and logo assets (#69) (`3e05261`)
- **onboarding:** refresh first-run GIFs and posters (#62) (`16b722d`)
- **plugin-market:** finish phase-1 tests and market docs (#47) (`3e3630b`)
- **architecture:** record plugin-market host install evidence (#26) (`df6036d`)
- **installer:** publish installers to OBS behind a fixed latest URL (#46) (`1d3e2cc`)
- **release:** remove the Next Release schedule trigger (#45) (`60539bf`)
- **ui-kit:** neutralize auth-card refresh JSDoc and drop W459 exception (#44) (`3c9521c`)
- **installer:** add the OBS dry-run probe with GitHub OIDC to Huawei Cloud STS (#40) (`9fcb7a3`)
- **release:** build the prebuilt distribution on a Windows job (#35) (`a8f03d9`)
- **release:** publish npm automatically from stable-release with OIDC trusted publishing (#21) (`d6e1eec`)
- **release:** record RELEASE_BOT_TOKEN expiry and dry-run findings (#17) (`de0d910`)
- **release:** add R1/R2/R7/R8 runbook and 13-role README wording (#14) (`dbeba79`)
- **release:** update public docs for v0.2.0 (#13) (`9713948`)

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
