# Werden Science — Architecture & Workspace Index

This document indexes the internal architecture specs, DeepSeek Harness (DSH) host contracts, agent protocols, and all 26 monorepo packages in **Werden Science**.

For the open-source overview, installation, and feature tour, see the root [README.md](../README.md) ([中文版](readme/README.zh-CN.md)).

---

## Core Governance & Architecture Docs

| Document | Purpose |
| --- | --- |
| [`AGENTS.md`](../AGENTS.md) | **Workspace master rules** (orchestration, single data root, UI sandbox, Cordis contracts, hard acceptance gates, Git workflow) |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md) | Contributor setup, CLI cheatsheet, package addition flow, and PR template |
| [`docs/architecture/object-topic-canvas-architecture.md`](architecture/object-topic-canvas-architecture.md) | **Unified Object–Topic–Canvas–Session architecture** (8 Object kinds, Tier 1/2 boundary, dual-mode cross-topic graph) |
| [`docs/architecture/product-and-agent-architecture.md`](architecture/product-and-agent-architecture.md) | Product roadmap, agent orchestration, `<UserScienceRoot>` layout, and component split |
| [`docs/architecture/ui-framework-and-slots.md`](architecture/ui-framework-and-slots.md) | Self-drawn Kimi-style workbench shell, reversible DSH entry, and `[data-werden-ui]` OKLCH style sandbox |
| [`docs/architecture/research-workbench-contract.md`](architecture/research-workbench-contract.md) | Research workbench screen & component contracts (`block-research-workbench`) |
| [`docs/architecture/dsh-host-contract.md`](architecture/dsh-host-contract.md) | **DSH host contract cheat sheet** (evidence-backed source of truth for all DSH host extension points) |
| [`docs/architecture/ecosystem-roadmap.md`](architecture/ecosystem-roadmap.md) | 4-tier plugin ecosystem (L0–L3), external open-source adoption matrix, and 8-step vertical plugin SOP |
| [`docs/architecture/forum-and-community.md`](architecture/forum-and-community.md) | Flarum 论坛与社区基线：主题源码与预览、统一 OIDC 直接登录、`forum-auth` 适配器、原生论坛壳状态与本地验证 |
| [`docs/architecture/workspace-spec.md`](architecture/workspace-spec.md) | Two-level monorepo topology (`packages/<group>/<pkg>`) and Host/Client dual-target build pipeline |
| [`docs/architecture/science-storage-layout.md`](architecture/science-storage-layout.md) | Physical storage layout and SQLite WAL fact database conventions |
| [`docs/architecture/experiment-runner-and-asset-registry.md`](architecture/experiment-runner-and-asset-registry.md) | Managed experiment runner, protocol locking, and asset registry |
| [`docs/architecture/python-plotting-ecosystem.md`](architecture/python-plotting-ecosystem.md) | `werden_plot` scientific plotting ecosystem & Tavotto refinement pipeline |
| [`docs/agents/acceptance-standards.md`](agents/acceptance-standards.md) | Hard acceptance gate matrix (`pnpm run gate`) and evidence classification |
| [`docs/agents/science-host-smoke.md`](agents/science-host-smoke.md) | Isolated real-DSH host smoke verification guide (build baseline `0.3.0-rc.4`; current public Stable `v0.3.1`; declared range `>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1`) |
| [`docs/operations/publishing.md`](operations/publishing.md) | **DSH release and installation runbook**: current public install source is the GitHub tag archive for `v0.3.1`; npm was skipped for 0.3.1; OBS installer was read back as 0.3.1 on 2026-12-30 (rebuilt 403,419,467-byte exe, SHA-256 `0d4b8a2b…e501`); build baseline `0.3.0-rc.4` |
| [`docs/operations/release-runbook.md`](operations/release-runbook.md) | **Release & acceptance SOP (R1/R2/R7/R8)**: pre-approved payloads & approval externalization, serialized heavy gates / long-turn checkpoints, post-release sync targets (site ≤30 min, forum ≤60 min, README ≤30 min, announcement entries ≤4h), post-acceptance cleanup checklist |
| [`docs/agents/git-workflow.md`](agents/git-workflow.md) | Git branch, optional worktree isolation, and pre-merge verification handbook |
| [`docs/community/README.md`](community/README.md) | **社区科研能力市场**：Skill、智能体与插件的导出、预览/确认、v2 钉扎安装与恢复 |

---

## Workspace Packages (26 Packages)

Every package follows the strict two-level layout `packages/<group>/<pkg>` and is assembled into `@werden-science/dsh-science` (`packages/bundle/science/cordis.patch.yml`) with stable per-component `id` entries.

| Layer | Path | Package | Description |
| --- | --- | --- | --- |
| **Bundle** | [`packages/bundle/science`](../packages/bundle/science/) | `@werden-science/dsh-science` | Top-level installable DSH plugin bundle (`dsh.bundle` + `cordis.patch.yml`) |
| **L1 Core** | [`packages/core/contracts`](../packages/core/contracts/) | `@werden-science/dsh-contracts` | Pure contracts, 5 domain primitives, Object/Bridge types, and canonical personas |
| **L1 Core** | [`packages/core/workspace`](../packages/core/workspace/) | `@werden-science/dsh-workspace` | Single `<UserScienceRoot>` layout, SQLite WAL facts, multi-topic & canvas graph |
| **L1 Core** | [`packages/core/agents`](../packages/core/agents/) | `@werden-science/dsh-agents` | Bounded multi-agent orchestrator (`depth <= 2`), domain dispatch, and external delegation |
| **L1 Core** | [`packages/core/bridge`](../packages/core/bridge/) | `@werden-science/dsh-bridge` | Owner-authenticated HTTP/SSE bridge routes and managed session turn projection |
| **L1 Core** | [`packages/core/plugin-market`](../packages/core/plugin-market/) | `@werden-science/dsh-plugin-market` | Community v2 plugin preview, confirm-install, host probe, and `.werden/plugins` state |
| **L1 Core** | [`packages/core/skills`](../packages/core/skills/) | `@werden-science/dsh-skills` | Hash-locked, reviewed OpenScience research skills catalog |
| **L1 Core** | [`packages/core/topic-sources`](../packages/core/topic-sources/) | `@werden-science/dsh-topic-sources` | Read-only topic source links and tiered history reader |
| **L1 Core** | [`packages/core/resume-session`](../packages/core/resume-session/) | `@werden-science/dsh-resume-session` | Import Claude Code or Codex history into a DSH session and continue |
| **L1 Client** | [`packages/client/ui-kit`](../packages/client/ui-kit/) | `@werden-science/dsh-ui-kit` | Scoped OKLCH (`studio`/`caffeine`/`mono`) tokens, React 19 island, and UI primitives |
| **L1 Client** | [`packages/client/workbench`](../packages/client/workbench/) | `@werden-science/dsh-workbench` | Reversible DSH surface controller (`sidebar.footer.action` + `main` panel) and bridge |
| **L1 Client** | [`packages/client/insights-view`](../packages/client/insights-view/) | `@werden-science/dsh-insights-view` | Workbench UI contributions for local research insights |
| **L1 Community** | [`packages/community/forum`](../packages/community/forum/) | `@werden-science/dsh-forum` | Owner-only host bridge for the native forum shell and `/werden/api/forum/*` |
| **L2 Infra** | [`packages/retrieval/digup`](../packages/retrieval/digup/) | `@werden-science/dsh-retrieval-digup` | Optional DigUp local multimodal material retrieval sidecar |
| **L2 Global** | [`packages/global/calc`](../packages/global/calc/) | `@werden-science/dsh-calc` | Standalone exact rational arithmetic, unit conversion, and date plugin for any DSH session |
| **L2 Global** | [`packages/global/insights`](../packages/global/insights/) | `@werden-science/dsh-insights` | Local research session telemetry and trajectory insights |
| **L2 Global** | [`packages/global/knowledge`](../packages/global/knowledge/) | `@werden-science/dsh-knowledge` | Local cross-paper domain knowledge, contribution cards, and living research threads |
| **L2 Account** | [`packages/account/core`](../packages/account/core/) | `@werden-science/dsh-account` | Optional research account service (standard OIDC sign-in) |
| **L3 Domain** | [`packages/literature/core`](../packages/literature/core/) | `@werden-science/dsh-literature` | Literature search, citation verification, evidence audit, and shared library catalog |
| **L3 Domain** | [`packages/literature/scansci`](../packages/literature/scansci/) | `@werden-science/dsh-scansci` | Authorized institutional ScanSci PDF acquisition and library ingestion |
| **L3 Domain** | [`packages/ideation/core`](../packages/ideation/core/) | `@werden-science/dsh-ideation` | Role-isolated idea generation, FINER blind review, adversarial attack, and hypothesis contracts |
| **L3 Domain** | [`packages/math/core`](../packages/math/core/) | `@werden-science/dsh-math` | Multi-branch mathematical discovery, static anti-gaming gate, Protocol v3, and 3-tier Lean 4 verifier |
| **L3 Domain** | [`packages/experiment/core`](../packages/experiment/core/) | `@werden-science/dsh-experiment` | Dataset hygiene, protocol locking, managed experiment runs, and independent audits |
| **L3 Domain** | [`packages/experiment/compute-ssh`](../packages/experiment/compute-ssh/) | `@werden-science/dsh-compute-ssh` | Optional Linux SSH GPU compute runner with `tmux` supervision |
| **L3 Domain** | [`packages/experiment/figure-studio`](../packages/experiment/figure-studio/) | `@werden-science/dsh-figure-studio` | `werden_plot` 58-archetype vector plotting catalog and Tavotto sidecar integration |
| **L3 Domain** | [`packages/manuscript/core`](../packages/manuscript/core/) | `@werden-science/dsh-manuscript` | Evidence-mapped drafting, LaTeX templates/compilation, meaning-risk diffs, and rebuttal spawning |

---

## Common Developer Commands

```bash
# 1. Install dependencies and local Git hooks
pnpm install
pnpm run hooks:install

# 2. Run all 6 hard acceptance gates (hierarchy, manifests, cordis/CSS sandbox, docs-tests, git-hygiene, build+smoke+drift)
pnpm run gate

# 3. Fast static-only checks (seconds)
pnpm run gate:static

# 4. Sync UI components/themes from upstream Agent-UI registry
pnpm run ui:sync -- --list

# 5. Scaffold a compliant packages/<group>/<pkg> package
pnpm run scaffold -- --group <group> --name <pkg-name> --role <plugin|service|provider|tool|bundle>

# 6. Run isolated real-DSH host smoke verification (requires Node ^24.22.3 || >=26.13.1)
pnpm run smoke:science-host

# 7. Validate release metadata for the declared host range and pack every public package against the build baseline (does not publish)
pnpm run release:check -- --dsh 0.3.0-rc.5
pnpm run release:check -- --dsh 0.3.0-rc.4
pnpm run release:check -- --dsh 0.3.0-rc.3
pnpm run release:check -- --dsh 0.3.0-rc.2
pnpm run release:check -- --dsh 0.3.0-rc.1
pnpm run release:pack -- --dsh 0.3.0-rc.4
```
