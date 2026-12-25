<p align="center">
  <a href="https://github.com/YangAeronautics/Werden-Science"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/lockup/werden-science-lockup-dark-theme.png" /><img src="docs/assets/brand/lockup/werden-science-lockup-light-theme.png" alt="Werden Science" width="400" /></picture></a>
</p>

<p align="center">
  <strong>Your open-source multi-agent research lab inside DeepSeek Harness.</strong><br />
  Talk to one coordinator on a visual canvas while 14 built-in roles run literature, blind review, math, GPU experiments, figures, and manuscripts in one local folder — every claim cited, every fallback honest.
</p>

<p align="center">
  <a href="#what-you-can-do"><img src="https://img.shields.io/badge/%E2%9C%A6%20AI%20Research%20Lab-6e40c9?style=flat" alt="AI Research Lab" /></a>
  <a href="#compatibility"><img src="https://img.shields.io/badge/DSH-0.3.0--rc.1--rc.5-7c5cff?style=flat" alt="Verified on DeepSeek Harness 0.3.0-rc.1 through 0.3.0-rc.5 (Windows x64)" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-1f6feb?style=flat" alt="License: MIT" /></a>
  <a href="#wechat"><img src="https://img.shields.io/badge/WeChat-Scan%20to%20Join-2da44e?style=flat&amp;logo=wechat&amp;logoColor=white" alt="Join the Werden Science WeChat group" /></a>
</p>

<p align="center">
  <strong>English</strong> &nbsp;·&nbsp; <a href="docs/readme/README.zh-CN.md">简体中文</a>
</p>

<!-- Hero: final selection 15B (Aureate Cobalt — Cobalt Engraving) from docs/assets/readme/hero/README.md -->
<p align="center"><a href="docs/assets/readme/hero.png"><img src="docs/assets/readme/hero.png" alt="Werden Science hero: the official blue-gradient orbit-and-rising-nib logo beside the Werden Science wordmark, with the tagline and cobalt-blue engraved orbital linework on deep ink blue" width="920" /></a></p>

<p align="center"><sub><a href="#install-in-deepseek-harness">Install &amp; Source</a> · <a href="#compatibility">Compatibility</a> · <a href="docs/README.md">Architecture Docs</a> · <a href="packages/core/bridge/assets/onboarding/G01.gif">Watch canvas demo (GIF) ↗</a> · DSH <code>0.3.0-rc.1–rc.5</code> · Windows x64 verified (Web &amp; Desktop) · npm not yet published</sub></p>

## What You Can Do

### 01 · Super Agent — One coordinator, a team of specialists

Ask **Xiaozhun**, the research coordinator, whether a new idea is worth testing. One specialist can check prior work while another proposes a controlled experiment. An independent reviewer then challenges the proposal. The timeline shows who is working, what came back, and which decisions need your approval.

<p align="center">
  <a href="docs/assets/readme/features/f2-light.gif"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/features/f2-dark.gif" />
    <img src="docs/assets/readme/features/f2-light.gif" alt="The coordinator assigns a literature search and an idea review in parallel. The timeline shows replies and decisions awaiting approval." width="100%" />
  </picture></a>
</p>

<details>
<summary>Inspect the team and watch how it delegates work</summary>

Each specialist works in a separate DeepSeek Harness session. Open the team settings to inspect and edit its system instructions, skills, and tool permissions.

<p align="center">
  <a href="docs/assets/readme/features/f1-light.png"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/features/f1-dark.png" />
    <img src="docs/assets/readme/features/f1-light.png" alt="The literature specialist’s system instructions, enabled skills and tool settings in DeepSeek Harness" width="100%" />
  </picture></a>
</p>

[Timeline replay](packages/core/bridge/assets/onboarding/G02.gif) · [Parallel tasks](packages/core/bridge/assets/onboarding/G03.gif) · [Claude Code and Codex](packages/core/bridge/assets/onboarding/G04.gif) · [Team settings](packages/core/bridge/assets/onboarding/G05.gif)

[Orchestration](docs/architecture/product-and-agent-architecture.md) · [External agents](docs/architecture/agent-ecosystem-hierarchy-and-external-runtimes.md) · [Design reference: DSH Super Agent](https://github.com/deepseek-ai/dsh-superagent-prototype)

</details>

### 02 · Research canvas — Trace a decision back to its evidence

A question can lead to several lines of inquiry. Follow the links on the canvas to see which papers, experiments, and figures informed each one. A new direction starts as a draft you can accept, edit, or send back.

<p align="center">
  <a href="docs/assets/readme/features/f3-light.gif"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/features/f3-dark.gif" />
    <img src="docs/assets/readme/features/f3-light.gif" alt="A researcher follows a question through the canvas and opens a linked research artifact." width="100%" />
  </picture></a>
</p>

[Watch a draft become a canvas node](packages/core/bridge/assets/onboarding/G01.gif) · [Canvas and version history](docs/architecture/object-topic-canvas-architecture.md)

### 03 · Research workflow — From a question to a manuscript

Keep the source of each finding and spell out what would disprove a hypothesis. Plot the results from the experiment table and bring the figures and supporting evidence into the draft. If the results contradict the claim, return to the hypothesis and revise the controls.

<p align="center">
  <a href="docs/assets/readme/features/f4-light.png"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/features/f4-dark.png" />
    <img src="docs/assets/readme/features/f4-light.png" alt="Workflow from a research question through literature review, hypothesis testing and experiments to figures and a manuscript, with a path back to revise the plan" width="100%" />
  </picture></a>
</p>

<details>
<summary>Explore independent review, proof checking, experiments, figures, and writing</summary>

[Blind review](packages/core/bridge/assets/onboarding/G11.gif) · [Lean 4 verification](packages/core/bridge/assets/onboarding/G12.gif) · [Local and remote runs](packages/core/bridge/assets/onboarding/G13.gif) · [Figure Studio](packages/core/bridge/assets/onboarding/G14.gif) · [Manuscript review](packages/core/bridge/assets/onboarding/G15.gif)

- **Independent checks:** The author and reviewer work in separate sessions. A proof counts as formally verified only after a local Lean 4 build passes with no `sorry` placeholders.
- **Experiments and reporting:** Set data splits and metrics before running locally or on a remote GPU. Revisit affected figures and manuscript numbers when the underlying code or data changes.

[Ideation](packages/ideation/core/README.md) · [Math](packages/math/core/README.md) · [Experiments](docs/architecture/experiment-runner-and-asset-registry.md) · [Figures](packages/experiment/figure-studio/README.md) · [Writing](packages/manuscript/core/README.md)

</details>

### 04 · Knowledge library — Find a figure even if you forgot the title

Describe the ablation table you remember. Once **DigUp** has indexed your local collection, you can search across projects for matching figures, tables, and passages. Follow a page reference, when available, to check the original.

<p align="center">
  <a href="docs/assets/readme/features/f6-light.gif"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/features/f6-dark.gif" />
    <img src="docs/assets/readme/features/f6-light.gif" alt="A DigUp search moves from the query to matching paper excerpts, figures and experimental results." width="100%" />
  </picture></a>
</p>

<details>
<summary>See how papers become a shared library of figures, experiments, and writing examples</summary>

Import PDFs you have or retrieve full text through **ScanSci** where you have access. **MinerU** extracts text, equations, figures, and tables from the page layout. Specialists organize the evidence by topic and flag abstract-only records separately from full-text checks.

<p align="center">
  <a href="docs/assets/readme/features/f5-light.png"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/features/f5-dark.png" />
    <img src="docs/assets/readme/features/f5-light.png" alt="How PDF text, figures and tables become searchable material with links back to the source" width="100%" />
  </picture></a>
</p>

[Literature survey](packages/core/bridge/assets/onboarding/G06.gif) · [Authorized PDF access](packages/core/bridge/assets/onboarding/G07.gif) · [Citation history](packages/core/bridge/assets/onboarding/G08.gif) · [Local search](packages/core/bridge/assets/onboarding/G09.gif)

[Inspect figures](packages/core/bridge/assets/onboarding/G10a.gif) · [Compare experiments](packages/core/bridge/assets/onboarding/G10b.gif) · [Find layout references](packages/core/bridge/assets/onboarding/G10c.gif) · [Find passages by section](packages/core/bridge/assets/onboarding/G10d.gif)

[Literature tools](packages/literature/core/README.md) · [Library design](docs/architecture/material-library-v3-spec.md) · Upstream projects: [ScanSci](https://github.com/Rimagination/scansci-pdf) · [MinerU](https://github.com/opendatalab/MinerU) · [DigUp](https://github.com/ARahim3/DigUp)

</details>

### 05 · Open ecosystem — Build a specialist for your field

Choose **a role and permissions, research methods, tools, and collaborators**. A math specialist can use Lean 4 to check proofs; an experiment specialist can check data and metrics against your lab’s protocol. Research tools stay out of everyday DSH chats.

<p align="center">
  <a href="docs/assets/readme/features/f7-light.png"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/features/f7-dark.png" />
    <img src="docs/assets/readme/features/f7-light.png" alt="A specialist combines a role and permissions, research methods, tools and collaborators." width="100%" />
  </picture></a>
</p>

<details>
<summary>Preview the community roadmap and see how the workbench fits into DSH</summary>

**Roadmap preview:** The illustration shows a proposed way to install plugins and share specialists. The community catalog is not live yet. See [installation instructions](#install-in-deepseek-harness) for how to try the workbench today.

<p align="center">
  <a href="docs/assets/readme/features/f8-light.png"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/features/f8-dark.png" />
    <img src="docs/assets/readme/features/f8-light.png" alt="Concept preview of installing, customizing and sharing a research assistant. The community catalog is planned." width="100%" />
  </picture></a>
</p>

[Enter and exit the workbench](packages/core/bridge/assets/onboarding/G17.gif) · [Community roadmap](packages/core/bridge/assets/onboarding/G16.gif) · [Contribute](CONTRIBUTING.md) · [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)

</details>

---

## Design Principles

- **Evidence-first:** Every claim and number traces back to a source PDF or saved script, and counterexamples are reported plainly.
- **Honest fallback:** Missing full text, PDF parsers, theorem provers, or GPU hosts are surfaced clearly — never faked as verified.
- **Clean &amp; reversible:** Never modifies DeepSeek Harness itself — uninstalling restores everything cleanly without touching ordinary chats.
- **Researcher stays in charge:** Research direction, final hypothesis sign-off, target venue, edits that could alter scientific meaning, and rebuttal framing always wait for you.

## Built-in Research Team

Werden Science ships **14 built-in agent roles (Presets)** structured as **1 coordinator → 8 domain specialists → 4 independent reviewers** (plus a setup helper), keeping all research tools and playbooks scoped strictly to your research workspace:

- **Coordinator (1):** Xiaozhun · Topic Coordinator
- **Domain Specialists (8):** Literature Intelligence · Research Ideation · Math Reasoning · Experiment Design · Figure Studio · Manuscript Writing · Patent Disclosure · Academic Slides
- **Independent Reviewers &amp; Explorers (4):** Math Proof Explorer · Math Referee · Ideation Blind Referee · Evidence &amp; Submission Auditor
- **Setup &amp; Integrations:** Topic Intake Helper · External Agents (Claude Code, Codex) · Optional Engines (MinerU PDF parser, DigUp local search, Lean 4, Linux SSH GPU + `tmux`, Tavotto vector editor, LaTeX)

**Also included:** [Exact Rational Calculator](packages/global/calc/README.md) (works standalone in vanilla DSH too), [Resume Claude Code / Codex Sessions](packages/core/resume-session/README.md), [Read-Only Topic Intake](packages/core/topic-sources/README.md), and [Local Research Insights](packages/global/insights/README.md).

---

## Install in DeepSeek Harness

> **Release status (2026-12-26):** The `@werden-science/*` packages are not yet published to npm. The current public distribution revision is still **v0.1.0-r5** (package version `0.1.0`, distribution commit `def56ed3a5586e0cc363acd0f506e41ed30524ae`, source commit `f9500e48c7f570dc15eee1ee7dc19e5a500895d0`, tag / Release `v0.1.0-r5`), verified on `@deepseek-ai/dsh@0.3.0-rc.1` through `0.3.0-rc.4` on Windows x64. The **next, not-yet-published candidate** (package version still `0.1.0`) declares `engines.dsh: ">=0.3.0-rc.1 <0.4.0-0"`; its rc.5 Web + Desktop acceptance evidence is based on source `4bcda948dc3e39dd9ada8bfdd18b5dfbad546a7a` and temporary distribution `b7a2b8cb3be8c07cab931f43ae0712bd22be0d32`. Its verified range is updated to `0.3.0-rc.1`–`0.3.0-rc.5`; the announcement branch is merged and final `D3_final` re-validation is pending before release. Older `v0.1.0-r4` (rc.2–rc.4) and `v0.1.0-r3` (rc.4) remain accessible and are not retroactively changed. Real external models, npm/post-npm install, in-place upgrades, `0.3.0` stable (declared-loadable, unverified, shows a non-blocking warning), `0.4.0-alpha.1`, the 0.2 line, `0.3.0-alpha.*` below rc.1, TUI/headless, and other OS/architectures are not verified or supported.

**Prerequisites:** [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) `0.3.0-rc.1` through `0.3.0-rc.5` (verified host range for the next candidate; the current published r5 remains verified on rc.1–rc.4 only) on Windows x64, Node.js `^24.22.3 || >=26.13.1`, and `pnpm >= 10.0.0` (DSH `0.3.0-rc.4` bundles pnpm 11.x; build baseline remains `0.3.0-rc.4`).

> **DSH version prerequisite:** DSH enforces the plugin's `engines.dsh` range before loading it. If the running DSH is below the declared minimum for the plugin version being installed, DSH disables the plugin, so its UI (including the in-app updater) cannot show an upgrade prompt. A complete installer/release package must therefore ensure the DSH version satisfies the declared range; upgrade DSH through official DSH channels before installing a plugin version that requires a newer host. When the plugin is already running, the in-app updater (**Settings → About & Updates**) checks the target version's `engines.dsh` against the current DSH and refuses updates that require a higher DSH, showing the current/required versions and upgrade guidance. See [docs/operations/plugin-updater.md](docs/operations/plugin-updater.md).

**1. Isolated contributor smoke (target `0.3.0-rc.4`):** `smoke:science-host` runs against an isolated temporary install of `@deepseek-ai/dsh@0.3.0-rc.4` (requires Node.js `^24.22.3 || >=26.13.1`, `pnpm >= 10`, and local Chromium/Edge for UI — or pass `--backend-only --scripted-model` with **no LLM API key** and **no changes to your daily DSH profile**; full setup commands in [docs/agents/science-host-smoke.md](docs/agents/science-host-smoke.md)). The next candidate has been verified in real Web and Desktop hosts on `0.3.0-rc.1` through `0.3.0-rc.5` (Windows x64) using an offline scripted-model fixture (Web via official GitHub pinned install; Desktop via official Windows x64 installer matrix), including the non-blocking unverified notice on rc.5 before the verified-range update; the published r5 remains verified only on rc.1–rc.4. Real external models are not verified. This contributor smoke is not a public install path:

```bash
git clone https://github.com/YangAeronautics/Werden-Science.git && cd Werden-Science
pnpm install && pnpm run build && pnpm run smoke:science-host
```

**2. Link locally into a scratch DSH profile** — use the profile name you actually run, or a new scratch name (contributor workflow, not a public install path):

```bash
dsh plugin --profile <scratch-profile> add ./packages/bundle/science
```

<details>
<summary>Current release install (single-repository release branch) and planned npm install</summary>

The current **v0.1.0-r5** bundle (package version `0.1.0`) is distributed from this repository's release branch as a prebuilt, self-contained DSH bundle at the pinned commit `def56ed3a5586e0cc363acd0f506e41ed30524ae` (tag / Release `v0.1.0-r5`). The next candidate (package version `0.1.0`; rc.5 Web + Desktop evidence baseline `4bcda948…` / temporary `b7a2b8cb…`, announcement branch merged) has rc.1–rc.5 Web + Desktop evidence and an updated verified range, but **D3_final re-validation and publication are pending**; it is not a public install source yet. The previous `v0.1.0-r4` revision remains accessible, declares `0.3.0-rc.2` through `0.3.0-rc.4` only, and does not auto-upgrade; `v0.1.0-r3` remains accessible, declares `0.3.0-rc.4` only, and does not auto-upgrade; older `v0.1.0` and `v0.1.0-r2` revisions are no longer provided in this repository. The repository root itself is the 24-package monorepo and is **not** directly installable as a DSH plugin:

```bash
dsh plugin --profile <actual-profile> add github:YangAeronautics/Werden-Science#def56ed3a5586e0cc363acd0f506e41ed30524ae
```

On DSH Desktop, install the same pinned source from the **Plugins** page or via the host `plugin_manager`. A release attachment or a single entry tarball is not an offline one-file installer.

Once the 24 packages are published to npm, the entry package **`@werden-science/dsh-science@<version>`** will install all 23 companion packages automatically:

```bash
dsh plugin --profile <actual-profile> add @werden-science/dsh-science@<version>
```

Do not expect `@werden-science/dsh-science` on npm until that release completes; see [docs/operations/publishing.md](docs/operations/publishing.md).

</details>

### First-Run Flow (4 Steps)

1. **Enter cleanly:** Click **Research Workbench** in DSH's bottom-left footer (return to native DSH anytime from the top-right).
2. **Pick one local folder &amp; defaults:** Choose one folder for all topics and papers, then confirm your chat model, PDF parser (**MinerU** layout parser or local text-only), and search mode (keyword or **DigUp**).
3. **Start your first topic:** Begin blank, or point the Topic Intake Helper at an existing folder or past session (read-only) to draft your opening question with citations.
4. **Steer on the canvas:** Chat with **Xiaozhun · Coordinator**, approve or edit pending draft cards on the canvas, and inspect versioned research artifacts on the right.

---

## Compatibility

| Item | Verified Baseline |
| --- | --- |
| Bundle | `@werden-science/dsh-science` (`0.1.0`, 24 packages · 14 roles · 110 tools · 34 playbooks) |
| Compiled / build baseline | **`@deepseek-ai/dsh@0.3.0-rc.4`** — all 24 packages are built and packed against this single baseline |
| Supported DSH Host | **`@deepseek-ai/dsh@0.3.0-rc.1` through `0.3.0-rc.5` on Windows x64** — verified range for the next candidate (S3/D3; package version `0.1.0`), with real Web &amp; Desktop acceptance on all five hosts using an offline scripted-model fixture; current published **v0.1.0-r5** remains verified only on rc.1–rc.4 |
| Previous revisions | **`v0.1.0-r4`** remains accessible, declares `0.3.0-rc.2`–`0.3.0-rc.4` only, and does not auto-upgrade; **`v0.1.0-r3`** remains accessible, declares `0.3.0-rc.4` only, and does not auto-upgrade; old ranges are not retroactively changed |
| Other DSH Releases | Declared-loadable but unverified (non-blocking warning): `0.3.0` stable and later 0.3.x. Not declared / host-disabled: `0.4.0-alpha.1`, the 0.2 line (including `0.2.2-rc.5`, `0.2.3-alpha.3`), `0.3.0-alpha.*` below rc.1. Also unverified: other OS/architectures, in-place upgrades, real external models, npm install, and TUI/headless; see [publishing status](docs/operations/publishing.md) |
| Node.js | `^24.22.3 || >=26.13.1` (matches DSH `0.3.0-rc.4` build baseline) |

### Roadmap

- **Available today on `main`:** Reversible DSH workbench, visual research canvas &amp; live team timeline, 14 built-in roles, Broad Survey / Targeted Novelty Check literature &amp; ScanSci, three reusable material libraries + DigUp search, blind-reviewed ideation, multi-branch math + Lean 4, local &amp; SSH GPU experiments, Figure Studio + Tavotto, and evidence-checked manuscripts.
- **In progress:** Open adapter protocol for external execution clusters (beyond Claude Code and Codex, e.g. OpenMathOS) and direct-refinement flow for mature hypotheses.
- **Planned:** Field-wide trend analytics across large ingested corpora and a community research plugin catalog.

<details>
<summary>Toggle individual modules on/off (10 optional plugins)</summary>

Every module in [`packages/bundle/science/cordis.patch.yml`](packages/bundle/science/cordis.patch.yml) carries a stable `id`. Disabling any optional module leaves the core workbench and all other domains running cleanly:

| Module `id` | Package | Optional Capability |
| --- | --- | --- |
| `werden-literature` | `@werden-science/dsh-literature` | Literature search, citation verification, evidence audit &amp; shared library |
| `werden-scansci` | `@werden-science/dsh-scansci` | Authorized institutional PDF acquisition |
| `werden-math` | `@werden-science/dsh-math` | Multi-branch math reasoning, static anti-cheating checks &amp; Lean 4 verifier |
| `werden-compute-ssh` | `@werden-science/dsh-compute-ssh` | Remote Linux SSH GPU experiment runner (`tmux`) |
| `werden-figure-studio` | `@werden-science/dsh-figure-studio` | Vector plotting catalog &amp; Tavotto editor integration |
| `werden-retrieval-digup` | `@werden-science/dsh-retrieval-digup` | Local semantic multimodal search (DigUp) |
| `werden-account` | `@werden-science/dsh-account` | Optional account &amp; multi-protocol model relay |
| `werden-calc` | `@werden-science/dsh-calc` | Standalone exact rational arithmetic &amp; unit conversion |
| `werden-resume-session` | `@werden-science/dsh-resume-session` | Import Claude Code / Codex history into DSH |
| `werden-insights` / `werden-insights-view` | `@werden-science/dsh-insights*` | Local research trajectory insights &amp; workbench panels |

</details>

<details>
<summary>Optional tools &amp; graceful fallback behavior (MinerU, Lean 4, DigUp, SSH GPU, Tavotto)</summary>

| Optional Tool | When Available | When Missing (Honest Fallback) |
| --- | --- | --- |
| **MinerU** (PDF layout parser) | Full layout-aware PDF parsing (figures, tables, page regions) | Falls back to local text-only PDF parsing with a clear fallback notice |
| **Lean 4 / Lake** | Formal machine-checked proof compilation | Stays at static review or symbolic checks and never marks proofs formally verified |
| **DigUp** (local semantic search) | Natural-language search across figures, tables, and passages | Falls back to local full-text keyword search with a visible banner |
| **SSH Linux GPU** | Remote `tmux`-supervised experiment runs | Runs locally only; remote compute stays cleanly disabled |
| **Tavotto / Python plotting** | Editable layered SVG &amp; publication PDF/PNG rendering | Reported clearly in Figure Studio's readiness checklist |

</details>

<details>
<summary>Under the hood: architecture, storage &amp; security (for developers)</summary>

- **Plugin architecture:** Composable `@deepseek-ai/cordis` bundle (`packages/bundle/science/cordis.patch.yml`) organized into a 4-tier unidirectional dependency graph (`L0–L3`) with 24 packages, 110 `defineTool` research tools, and 34 hash-locked OpenScience skills scoped to Werden sessions.
- **Single local storage root:** Structured facts (`.werden/werden.db` via SQLite WAL), deduplicated papers &amp; parsed blocks (`library/`), formal versioned Objects (`objects/`), and working notes/debug logs (`working/`) live inside one `<UserScienceRoot>` folder. Working files pass linear-time secret scanning before write.
- **UI &amp; style isolation:** Client bundles render inside an isolated React 19 root with scoped `[data-werden-ui]` OKLCH theme tokens (`studio`, `caffeine`, `mono`) and zero host binary patching (`Resources/app` untouched).
- **Optional multi-protocol relay:** `@werden-science/dsh-account` supports Anthropic Messages, OpenAI Responses, and OpenAI Chat protocols alongside native DSH providers.

</details>

---

## Community &amp; Support

<a id="wechat"></a>

- **WeChat Group:** Scan the QR code below to join the Werden Science community group.

  <img src="docs/assets/readme/wechat-qr.jpg" alt="WeChat QR code for the Werden Science community group" width="160" />

- **Bug Reports &amp; Feature Requests:** Open an issue on [GitHub Issues](https://github.com/YangAeronautics/Werden-Science/issues).
- **Discipline Plugins &amp; Workflows:** Share ideas and custom plugins in [GitHub Discussions](https://github.com/YangAeronautics/Werden-Science/discussions).
- **Show Support:** [Star](https://github.com/YangAeronautics/Werden-Science) this repository to follow upcoming releases.

## Developing

See [CONTRIBUTING.md](CONTRIBUTING.md), the [Architecture &amp; 24-Package Index](docs/README.md), [AGENTS.md](AGENTS.md) (for AI coding agents), and the [vertical plugin SOP](docs/architecture/ecosystem-roadmap.md) (`pnpm run scaffold`).

```bash
pnpm install && pnpm run hooks:install
pnpm run gate:static   # Fast static checks (topology, manifests, Cordis/CSS sandbox, docs)
pnpm run gate          # Full 6-stage acceptance gate (typecheck, tests, builds, artifact smoke)
```

<a href="https://github.com/YangAeronautics/Werden-Science/graphs/contributors"><img src="https://contrib.rocks/image?repo=YangAeronautics/Werden-Science&amp;max=200&amp;columns=20" alt="Werden Science contributors" /></a>

## License

Werden Science is free and open source under the [MIT License](LICENSE). See [TRADEMARK.md](TRADEMARK.md) for the separate brand and trademark policy.
