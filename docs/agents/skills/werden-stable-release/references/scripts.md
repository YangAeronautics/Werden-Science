# Stable 发版脚本目录

先跑：

```powershell
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs list
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs check-catalog
```

仓库脚本仍以 `scripts/`、`installer/windows/` 和 workflow 为源。技能里的 `scripts/catalog.mjs` 是目录源数据，`scripts/run-stable-release.mjs` 按目录调用仓库脚本，不复制一份会漂移的脚本。

`kind`：`gate` 门禁，`cli` 命令行，`check` 验收检查，`test` 测试，`shared` 共享代码，`installer` 安装包文件，`workflow` GitHub Actions。

## 门禁

| id | 路径 | 作用 |
| --- | --- | --- |
| `gate-preflight` | `scripts/gate-preflight.mjs` | Node、pnpm PATH、`TZ=UTC`、`node_modules`、版本锁步 |
| `gate` | `scripts/dsh-gate.mjs` / `pnpm run gate` | 六道门禁 |
| `gate-static` | `pnpm run gate:static` | 不含 pipeline 的静态门禁 |
| `gate-git` | `pnpm run gate:git` | 密钥、分支、提交、测试同提交 |
| `gate-drift` | `pnpm run gate:drift` | 构建产物零漂移 |
| `typecheck` | `pnpm run typecheck` | `tsc -b` |

六道门禁细节见 [gates.md](gates.md)。

## 发版 CLI

| id | 路径 | 作用 |
| --- | --- | --- |
| `release-blockers` | `scripts/release-blockers.mjs` | 有未关闭 P0 / release-blocker 则失败 |
| `release-version` | `scripts/release-version.mjs` | 根与全部子包锁步升版本 |
| `release-changelog` | `scripts/release-changelog.mjs` | 生成 CHANGELOG 和 Release 说明草稿 |
| `release-check` | `scripts/release-preflight.mjs` | 公开包清单与发布闭包 |
| `release-pack` | `scripts/release-preflight.mjs --pack` | 打出 `dist/release/<version>/` |
| `release-pack-d` | `scripts/release-pack-d.mjs` | pack、审计分发提交 D、输入未变则跳过 |
| `release-artifacts` | `scripts/release-artifacts.mjs` | 校验 pack 目录和 GitHub Release 附件 |
| `plugin-bundle-archive` | `scripts/plugin-bundle-archive.mjs` | 核对公开 tag 归档与 release manifest |
| `install-instructions` | `scripts/install-instructions.mjs` | 生成四条安装路径的命令和提示词 |
| `receipt` | `scripts/stable-release-receipt.mjs` | 写回执、掉线后续跑 |
| `npm-publish-plan` | `scripts/npm-publish-plan.mjs` | 公开包名单与 npm 字节一致性计划；用户未要求发 npm 时跳过 |
| `github-bundle-distribute` | `scripts/github-bundle-distribute.mjs` | 构建审计后的预构建分发提交 D |
| `validate-github-bundle-tool` | `scripts/validate-github-bundle-tool.mjs` | 预构建分发工具的正反校验 |
| `installer-build` | `scripts/installer-build.mjs` | 用公开插件归档打 Windows 安装包 |
| `obs-presign` | `scripts/obs-presign.mjs` | 解开密封的 OBS PUT |
| `hwc-oidc-sts` | `scripts/hwc-oidc-sts.mjs` | GitHub OIDC 换华为云 STS，OBS workflow 使用 |

## 检查

| id | 路径 | 作用 |
| --- | --- | --- |
| `smoke-science-host` | `scripts/smoke-science-host.mjs` | 脚本冒烟，不替代真机 |
| `web-acceptance` | `scripts/web-acceptance.mjs` | 真实浏览器验收 |
| `desktop-acceptance` | `scripts/desktop-acceptance.mjs` | 真实 Desktop 验收与干净退出 |
| `update-acceptance` | `scripts/update-acceptance.mjs` | 铃铛一键更新，按 updater journal 判定 |
| `installer-payload-preflight` | `scripts/installer-payload-preflight.mjs` | QA 前检查 payload |
| `qa-preflight` | `scripts/qa-preflight.mjs` | 标准账户、非管理员、Desktop 已退出、exe 哈希 |
| `qa-installer-receipt` | `scripts/qa-installer-receipt.mjs` | 安装/卸载回执 |
| `audit-prebuilt` | `scripts/audit-prebuilt.mjs` | 审计预构建分发树 |

## 共享代码

这些文件给上面的 CLI 和测试复用，通常不单独当验收命令跑。

| id | 路径 | 作用 |
| --- | --- | --- |
| `host-web-auth` | `scripts/host-web-auth.mjs` | H84 登录 URL |
| `scripted-science-model` | `scripts/scripted-science-model.mjs` | 离线脚本模型，不是真实模型对话 |
| `github-bundle-delivery` | `scripts/github-bundle-delivery.mjs` | pack/D 分发辅助 |
| `github-bundle-vendor` | `scripts/github-bundle-vendor.mjs` | 预构建 vendor 缓存 |
| `github-bundle-runtime` | `scripts/github-bundle-runtime.mjs` | 预构建运行时闭包 |
| `github-bundle-unpack` | `scripts/github-bundle-unpack.py` | 预构建包解包辅助 |
| `github-bundle-license-supplements` | `scripts/github-bundle-license-supplements.json` | 预构建包许可证补充 |
| `github-bundle-license-review` | `scripts/github-bundle-license-review.md` | 预构建包许可证审查说明 |
| `github-bundle-delivery-readme` | `scripts/README-github-bundle-delivery.md` | pack/D 如何构建和审计预构建分发 |
| `ui-distribution-notices` | `scripts/ui-distribution-notices.mjs` | pack 使用的分发声明 |
| `build-client-bundles` | `scripts/build-client-bundles.mjs` | gate pipeline 与 pack 的客户端构建 |
| `dsh-compatibility` | `packages/core/contracts/src/dsh-compatibility.ts` | 声明范围与已验证范围 |
| `fetch-safe-ports` | `scripts/test-support/fetch-safe-ports.ts` | 测试用本地端口辅助 |
| `dsh-gate` 导出 | `scripts/dsh-gate.mjs` | `listPackageEntries`、`readJsonOrJsonc` 等被发版 CLI 复用 |

## 测试

`skill-tests` 一次跑这些文件：

- `scripts/tests/stable-release-skill.spec.ts`
- `scripts/tests/stable-release-receipt.spec.ts`
- `scripts/tests/gate-preflight.spec.ts`
- `scripts/tests/gate-python-deps.spec.ts`
- `scripts/tests/dsh-gate.spec.ts`
- `scripts/tests/release-preflight.spec.ts`
- `scripts/tests/release-tooling.spec.ts`
- `scripts/tests/release-pack-d.spec.ts`
- `scripts/tests/release-workflow-jobs.spec.ts`
- `scripts/tests/plugin-bundle-archive.spec.ts`
- `scripts/tests/install-instructions.spec.ts`
- `scripts/tests/web-acceptance.spec.ts`
- `scripts/tests/desktop-acceptance.spec.ts`
- `scripts/tests/update-acceptance.spec.ts`
- `scripts/tests/installer-build.spec.ts`
- `scripts/tests/installer-payload-preflight.spec.ts`
- `scripts/tests/qa-preflight.spec.ts`
- `scripts/tests/qa-installer-receipt.spec.ts`
- `scripts/tests/obs-presign.spec.ts`
- `scripts/tests/hwc-oidc-sts.spec.ts`
- `scripts/tests/smoke-science-host.spec.ts`
- `scripts/tests/github-bundle-delivery.spec.ts`
- `scripts/tests/npm-publish.spec.ts`
- `scripts/tests/script-args-double-dash.spec.ts`
- `scripts/tests/runtime-dependency-closure.spec.ts`
- `scripts/tests/build-client-bundles.spec.ts`
- `scripts/tests/fetch-safe-ports.spec.ts`
- `scripts/tests/scripted-science-model.spec.ts`
- `scripts/tests/ui-distribution-notices.spec.ts`
- `packages/core/bridge/tests/announcements.spec.ts`
- `installer/windows/tests/WerdenInstaller.Tests.ps1`（Pester，需在 Windows 上单独跑）

## 安装包与 workflow

| id | 路径 |
| --- | --- |
| `installer-payload` | `installer/windows/build/New-InstallerPayload.ps1` |
| `installer-smoke-payload` | `installer/windows/build/New-SmokePayload.ps1` |
| `installer-install` | `installer/windows/scripts/Install-WerdenScience.ps1` |
| `installer-uninstall` | `installer/windows/scripts/Uninstall-WerdenScience.ps1` |
| `installer-module` | `installer/windows/scripts/WerdenInstaller.psm1` |
| `installer-clear-links` | `installer/windows/scripts/Clear-WerdenPayloadLinks.ps1` |
| `installer-pins` | `installer/windows/pins.json` |
| `installer-nsis` | `installer/windows/nsis/WerdenScienceSetup.nsi` |
| `installer-nsh` | `installer/windows/nsis/zh-CN.nsh` |
| `installer-qa-checklist` | `installer/windows/T15-qa-checklist.md` |
| `installer-readme` | `installer/windows/README.md` |
| `installer-pester` | `installer/windows/tests/WerdenInstaller.Tests.ps1` |
| `skill-tests` | `scripts/tests/stable-release-skill.spec.ts` 及上表测试文件 |
| `workflow-stable-release` | `.github/workflows/stable-release.yml` |
| `workflow-release-tooling` | `.github/workflows/release-tooling.yml` |
| `workflow-windows-installer` | `.github/workflows/windows-installer.yml` |
| `workflow-windows-installer-publish` | `.github/workflows/windows-installer-publish.yml` |
| `workflow-windows-installer-release` | `.github/workflows/windows-installer-release.yml` |

运行示例：

```powershell
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run gate
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run skill-tests
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run release-pack-d -- --root . --receipt <receipts>/pack-d.json --dsh <latest-official> --compile-baseline <baseline>
```
