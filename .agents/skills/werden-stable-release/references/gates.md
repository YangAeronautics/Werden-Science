# Stable 发版门禁

完整门禁命令：

```powershell
$env:TZ = 'UTC'
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run gate-preflight
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run gate
```

`pnpm run gate` 会先跑 `scripts/gate-preflight.mjs`，再跑 `scripts/dsh-gate.mjs check`。预检失败立即停。不要削弱门禁，不要用未验证结果冒充通过。

| 门禁 | 检查什么 | 失败 |
| --- | --- | --- |
| `hierarchy` | 两层 `packages/<group>/<pkg>` 拓扑 | 目录越界或未纳入 TS project |
| `manifests` | `@werden-science/*`、版本锁步、exports、peer/dev 镜像、`workspace:*` | 字段缺失或版本漂移 |
| `cordis` | 显式 `.ts` 后缀、Host/Client 边界、空 catch、`waterfall` 必须 `next()`、`[data-werden-ui]` 与 OKLCH | 命中反模式 |
| `docs-tests` | 子包 README 章节和 `tests/*.spec.ts` | 缺文档或缺测试 |
| `git-hygiene` | 密钥、运行时目录、构建产物、超大文件、分支名、Conventional Commits、测试同提交 | 违规即失败 |
| `pipeline` | typecheck、vitest、tsdown、client bundle、产物冒烟、零构建漂移 | 任一阶段非零 |

日常可先跑：

```powershell
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run gate-static
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run typecheck
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run skill-tests
```

合并或发布前必须跑完整 `gate`。Python 需在 PATH 上，否则 ScanSci 相关测试会失败。本机若 `python` 不在 PATH，把 Python 3.12 目录加进 PATH 后再跑。

硬性验收标准全文见仓库 `docs/agents/acceptance-standards.md`。
