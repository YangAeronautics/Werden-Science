# 团队修订的真实宿主冒烟

按[隔离宿主安装说明](./science-host-smoke.md)准备 Node 24、单独的 npm 安装前缀和 `@deepseek-ai/dsh@0.2.2-rc.5`，再从仓库运行：

```powershell
pnpm run build
node scripts/smoke-science-host.mjs --hub-runtime --backend-only
# 设好 WERDEN_SMOKE_BROWSER 且同一 npm 前缀安装 playwright-core 后，验证真实工作台：
node scripts/smoke-science-host.mjs --hub-runtime
```

入口拒绝 `WERDEN_SMOKE_API_KEY`。两次宿主进程共享一个临时 profile 和科研目录，DSH 服务只监听 loopback，最后统一清理。脚本签入取得临时 owner cookie，验证匿名请求被拒，通过 `agents/get`、`agents/save`、`catalog/skill`、`sessions` 及会话 prompt 路由执行操作。`--preset-probe` 可独立运行。

- `hub-first-turn` 修改文献成员，分别保存两版提示词并各选一个内置技能，每个修订各建一个会话。新会话在真实 `llm/stream` 上须收到所选技能名称、ID、简介及官方 `skill` 工具，且请求不可含技能正文或旧版提示词。脚本在该边界向宿主返回固定文本，也拦截辅助模型请求。
- `hub-cold-resume` 在第二个宿主进程确认旧会话尚未驻留。以原 UUID 续接已完成首轮的会话，在第二轮请求上检查旧修订、旧技能索引及脚本助手回复，同时确认当前成员仍是新版。
- `hub-browser` 通过临时 Chromium 上下文登录真实宿主，点击科研入口、团队、能力库，等待对应内容可见。`--backend-only` 时该项为 `NOT_RUN`。阶段 3 的页面待组件集成后补验。

单独执行 `pnpm exec vitest run scripts/tests/hub-runtime-smoke.spec.ts` 可测请求判断器。两次真实宿主收据和退出码才说明后端集成结果。

## 实测

2026-12-06，隔离 `0.2.2-rc.5`（Node `v24.14.0`）的 `--hub-runtime --backend-only` **两次宿主进程均退出 0**：

- `hub-first-turn` 通过。脚本把文献成员改为修订 3、选定 `spectral-analysis`，并以该修订开新会话 `11529b28-3260-41eb-a05c-121eae6dc820`。真实 `llm/stream` 收到的首轮请求只含技能名称、ID、简介与官方 `skill` 工具，不含技能正文或旧版提示词。
- `hub-cold-resume` 通过。第二个宿主进程确认旧会话未驻留后，以原 UUID 续接会话 `31cefb18-16ec-4931-b26d-a652fef7b719`；第二轮请求仍是修订 2 与 `bayesian-inference` 索引，同时当前成员保持修订 3。
- `hub-browser` 为 `NOT_RUN`（`--backend-only`）。浏览器内的团队页与能力库交互尚未取得实机收据。

同轮 `pnpm run gate` 六道门禁全绿（`pipeline` 含 `tsc`、`vitest`、`tsdown`、双端产物冒烟）。

修复记录：rc.5 的 `connection.rpc.handle` 在注册时报 `cannot get property "webServer" without inject`，团队操作改由 owner-only exact order 的 HTTP 路由承载；同步组件在上游补齐了 `exactOptionalPropertyTypes` 与 `noUncheckedIndexedAccess`（Agent-UI `e0d84ca`）。
