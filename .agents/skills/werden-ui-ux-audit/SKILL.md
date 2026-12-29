---
name: werden-ui-ux-audit
description: >-
  Run the Werden Science full-interface read-only coverage tour and automated UI/UX
  aesthetic + accessibility audit against a running dev web workbench, inspect paged
  contact-sheet boards (never one unreadably tall image), triage findings, apply fixes
  with tests in the same change, rebuild/restart, and re-verify. Use when asked to walk
  all screens/dialogs/menus/settings/first-run flows, run UI or visual regression
  review, check WCAG/ui-ux-pro-max accessibility rules, generate contact sheets, or
  diagnose workbench UI issues.
---

# Werden Science · 全界面遍历与 UI/UX 自动审查 Skill

把「全界面只读遍历 + 8 条设计原则 + ui-ux-pro-max 10 类可访问性/UX 规则」做成可重复执行的闭环：启动/确认开发实例 → 静态预检 → 真机遍历 → 真机严格审查 → 看**分册拼图板**定位问题 → 修复并补测试 → 重建重启复验 → 归档与门禁。

> 本地 web 科研智能体开发环境（唯一入口、一人一 profile、端口规则、`dev-run` 工具链、`doctor`、清理）的唯一权威说明见 [docs/dev/README.md](../../../docs/dev/README.md)。每个 worktree / Bot 用 `werden-dev-<name>` profile，本 skill 的巡检脚本带相同 `--profile`；不要在 worktree 里用主实例共享的 `werden-dev`。

## 适用场景

- 用户要求「走遍所有界面 / 弹窗 / 菜单 / 按钮」「清点所有设置页与首启页」。
- 用户要求做 UI 审美审查、视觉回归、可访问性（WCAG AA / 焦点陷阱 / 24×24 目标）审查。
- 修改了 `packages/client/ui-kit` 或工作台界面后需要做全量验收。
- 需要把多张截图整理成可快速浏览又能准确定位的拼图板（分册板 + 编号索引）。

## 关键原则与安全约束

1. **只读遍历，不污染开发数据**：脚本会拦截 `/werden/api/preferences*`、`/werden/api/first-run*`、`/werden/api/settings/engines*` 的非 GET 写入并在浏览器本地回显；不得点击发送消息、删除、确认导入/安装、创建课题、退出登录、OIDC 登录注册等副作用按钮。首启最后一步只核验「创建课题」按钮存在，不点击。
2. **分册拼图板，不用一张巨图**：单张拼图过大会被人眼和视觉模型缩放，反而无法定位小字与控件。默认按模块分组输出多张 `board-XX.jpg`（每板 ≤6 屏、2 列 × 3 行、单板最长边 ≤1568px），并输出 `contact-sheet-index.md/.json`（全局编号 `#01…#NN` → 原始截图文件名/标签）。**先看分册板定位编号，再按索引打开对应单张原图或裁剪局部复核**，不要试图只盯一张超长总览图。
3. **审查结论必须可复现**：每条问题带「页面/位置 + 违反条目编号（P1–P8 / UX 优先级）+ 截图文件 + 实测值 + 具体改法」；未跑的项如实标 `NOT_RUN`，外部依赖标 `EXTERNAL_REQUIRED`。
4. **测试同提交**：改动 `src/` 行为必须同步更新对应 `tests/*.spec.ts`；改动 `packages/client/ui-kit/src/client/registry/**` 后仅更新 `ui-sync.lock.json` 中变更文件的 `synced` 哈希（保留上游基线）。
5. **样式约束**：客户端样式包在 `[data-werden-ui]` 作用域内、只用 OKLCH 语义令牌、禁 hex/rgba、禁 `!important`；不使用 Emoji 充当结构性图标。

## 快速执行

在仓库根目录运行（从 `--profile` 指定 profile 的 `web.out.log` 读取最新带 token 地址，默认 `werden-dev`；worktree 用 `werden-dev-<name>`）：

```bash
# 一键全流程：静态预检 → 真机严格审查 → 全界面遍历（不含自动改代码）
node .agents/skills/werden-ui-ux-audit/scripts/run-ui-review.mjs --profile werden-dev-<name> --mode all

# 分步执行（推荐首次排查或需要单独复跑时）
node scripts/ui-aesthetic-audit.mjs --static-only --out .tmp/ui-audit-static
node scripts/ui-aesthetic-audit.mjs --profile werden-dev-<name> --out .tmp/ui-audit --strict
node scripts/ui-coverage-tour.mjs --profile werden-dev-<name> --out .tmp/ui-tour

# 只把已有截图重拼为分册拼图板（不重新打开浏览器遍历）
node scripts/ui-contact-sheet.mjs --report .tmp/ui-audit/report.json
node scripts/ui-contact-sheet.mjs --report .tmp/ui-tour/report.json
```

如果开发实例未启动（启动、端口、`dev-run` 工具链与 `doctor` 见 [docs/dev/README.md](../../../docs/dev/README.md)）：

```bat
scripts\dev-profile.cmd start -Profile werden-dev-<name> -Fast
:: 查看状态 / 停掉本 profile / 环境体检
scripts\dev-profile.cmd status -Profile werden-dev-<name>
scripts\dev-profile.cmd stop -Profile werden-dev-<name>
scripts\dev-profile.cmd doctor -Profile werden-dev-<name>
```

运行前确认 `scripts/ui-aesthetic-audit.mjs`、`scripts/ui-coverage-tour.mjs` 与 `scripts/ui-a11y-audit.mjs` 存在；若目标实例不按 profile 日志查找（例如 DS Bot shell 里 `DSH_HOME` 指向 `.ds-bot`），传 `--dsh-home "%USERPROFILE%\.dsh"`，或用 `--url "http://127.0.0.1:PORT/?token=..."` 显式传入。

## 标准闭环步骤

### 1. 静态预检（秒级，无需浏览器）

```bash
node scripts/ui-aesthetic-audit.mjs --static-only --out .tmp/ui-audit-static
```

要求 `0` 项：检查色值纯净度、`[data-werden-ui]` 作用域、`!important`、`prefers-reduced-motion` 声明与源码可见文案黑话/内部枚举。有命中先修复再进入真机。

### 2. 真机严格审查（`.tmp/ui-audit/`）

```bash
node scripts/ui-aesthetic-audit.mjs --profile werden-dev-<name> --out .tmp/ui-audit --strict
```

产出与必看项：
- `summary.md`：判定、8 条原则得分、参考 ui-ux-pro-max 的 10 类 UX 覆盖表、发现清单（每条含级别/原则/页面/位置/截图/实测/改法）、四类负面清单、外部依赖与未执行项。
- `report.json`：`findings`、`screens`、`settingsTabsCoverage`（11/11）、`firstRunCoverage`（4 阶段 7/10/9/3）、`a11yAudit`、`focusTraps`、`contactSheets`、`runtime`。
- `contact-sheet-index.md`：分册拼图板索引（先看索引再按板看图）。
- 退出码：`P0/P1 > 0` 返回 `1`；仅剩 P2 返回 `0`（仍需逐条记录去向）。

### 3. 全界面遍历与覆盖核验（`.tmp/ui-tour/`）

```bash
node scripts/ui-coverage-tour.mjs --profile werden-dev-<name> --out .tmp/ui-tour
```

退出码 `0` 必须同时满足：38/38 检查点 PASS、左栏入口 7/7、素材库页签 4/4、设置页签 11/11、首启 4 阶段 7/10/9/3、`pageErrors=0`。同时查看 `summary.md`、`report.json` 与 `contact-sheets/board-*.jpg`。

### 4. 浏览分册拼图板并定位问题

1. 打开 `.tmp/ui-audit/contact-sheet-index.md`（或 `.tmp/ui-tour/contact-sheet-index.md`），先按模块板图快速扫一遍：
   - 每板 2×3=6 屏左右，`#NN` 是全局连续编号，板图最长边 ≤1568px；
   - 板头写明「第 X/Y 板 · 分组」。
2. 发现可疑点（对比度低、裁切、折行、错位、文案黑话、假控件）时，记下红色编号 `#NN`，在索引「逐屏编号对照」中查出原始截图文件名。
3. 打开对应原始截图（或裁剪问题区域）复核细节；问题写入 finding/记录，不要凭模糊缩略图猜。

### 5. 审查判定与修复闭环

- **P0/P1 必须清零**；P2 逐条决定立即修或写入残余清单并说明原因。
- 对每条问题对照 `references/design-principles.md` 与 `references/ui-ux-pro-max-checklist.md` 给出改法；排除误报前先核对 `references/coverage-and-triage.md`。
- 修复 `packages/client/ui-kit` 后：
  1. 同一变更补/改 `packages/client/ui-kit/tests/*.spec.ts`（覆盖正常路径、失败边界与卸载清理）；
  2. 若改动命中 `packages/client/ui-kit/src/client/registry/**`，只更新 `ui-sync.lock.json` 对应 `synced` 哈希并运行 `node scripts/sync-shadcn-ui.mjs --check`；
  3. 运行定向 vitest（**单进程串行**），再 `pnpm run build`；
  4. 重启本 profile 的开发实例（`scripts\dev-profile.cmd stop -Profile werden-dev-<name>` 后启动，或 `start -Profile werden-dev-<name> -Fast`）并重跑第 2、3 步；
  5. 归档代表截图（单张 ≤2 MiB）到 `docs/design/assets/workbench-ui-plan/`，更新 `docs/design/workbench-ui-design-and-review-guide.md` 与 `docs/design/workbench-ui-optimization-plan.md`；
  6. 运行静态门禁 `hierarchy,manifests,cordis,docs-tests,git-hygiene`。

## 参考资料

- [设计原则与审查判据 8 条](./references/design-principles.md)
- [ui-ux-pro-max 10 类自动化 UX/WCAG 检查清单](./references/ui-ux-pro-max-checklist.md)
- [38 检查点覆盖清单、拼图板索引与误报排除](./references/coverage-and-triage.md)
- 本地开发环境（唯一权威）：[docs/dev/README.md](../../../docs/dev/README.md)
- 仓库指南：`docs/design/workbench-ui-design-and-review-guide.md`
- 优化历史：`docs/design/workbench-ui-optimization-plan.md`
