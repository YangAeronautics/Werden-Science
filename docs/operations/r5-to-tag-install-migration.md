# 从 r5 固定提交安装迁移到版本 tag 轨道

> 适用对象：当前通过 `github:YangAeronautics/Werden-Science#<40 位提交>` 安装过 r5（或更早 r3/r4 固定提交）的用户。
> 状态（2026-12-26）：版本化 tag `v0.2.0` **已发布**（包内版本 `0.2.0`，annotated tag 指向预构建分发提交 `3287e7f00efeb41d9737ce38077d80c87752146d`，Release immutable/Latest）。r5 固定提交安装仍可访问（仅验证 rc.1–rc.4）；本文的迁移步骤现在可执行。
> 本轮不会也不会自动修改你本机的 profile、安装或 `$DSH_HOME`。

## 为什么需要重装一次

1. r5 的安装源是固定提交：`github:YangAeronautics/Werden-Science#def56ed3a5586e0cc363acd0f506e41ed30524ae`。
2. 参考 DS Bot 的 `sourceOf` 规则，只有能解析成版本号的 Git ref（例如 tag `v0.2.0`）才会被识别为自动更新来源；40 位提交没有可比较的版本号，因此**不会自动发现后续版本**。
3. 旧 `v0.1.0-rN` 是预发布后缀，且包版本长期是 `0.1.0`；按稳定通道 SemVer 规则它们既不构成可升级的更高版本，也不能作为稳定自动更新轨道。
4. DSH 0.3.0-rc.4 内置 `pluginManager.updateBundle` 只接受 registry 或固定 commit 源，不支持 tag 源；我们的自动更新由插件自己的更新器完成（参考 DS Bot，等研发工程落地）。因此需要先**手动把安装源改成版本 tag 一次**；之后的新 tag 才能被自动发现和升级。
5. 这是一次性的迁移操作；不会删除你的科研数据、会话或工作区文件，也不涉及卸载/重装 DSH 宿主。

## 迁移前确认

1. 确认下一次 Release 页已发布目标版本 tag（例如 `v0.2.0`），且不是仅有序号 tag 的 draft；首选稳定版 tag（`vX.Y.Z`）。如果你主动选择 Next 通道，则改用实际发布的 `vX.Y.Z-next.YYYYMMDD[.N]` tag。
2. 确认你实际使用的 profile 名称：Web/CLI 用户不要默认写 `web`；用你平时启动/检查的 profile。Desktop 用户使用官方 Desktop 的插件管理入口，不要改成 `--profile web` 或手工构造 desktop profile。
3. 关闭正在写入 profile 的 DSH/Desktop 进程后再执行 CLI；不要手工删除 `node_modules/@werden-science/dsh-science` 或先卸载旧版本（旧版本保持可用直到新版本校验并链接完成）。

## 迁移命令

### Web / CLI profile

把 `<profile>` 换成你实际使用的 profile 名，把 `<tag>` 换成 Release 页实际存在的版本 tag（例如发布后：`v0.2.0`）：

```powershell
dsh plugin --profile <profile> add "github:YangAeronautics/Werden-Science#<tag>"
```

示例（**仅当 `v0.2.0` 已在 Release 页发布后**）：

```powershell
dsh plugin --profile <profile> add "github:YangAeronautics/Werden-Science#v0.2.0"
```

注意事项：

- 使用你运行宿主时实际对应的 `dsh` 可执行文件；Desktop 自带 CLI 场景请用 Desktop 安装目录内的 `resources/runtime/cli/bin/dsh.cmd`（Windows）或对应 CLI。
- 如果 profile 正在运行，命令会等待/失败于 profile 写锁；先完全退出 DSH/Desktop 再执行。
- 新版本安装后，下一次启动 DSH 才会加载新代码。

### 官方 Desktop

- 推荐：打开官方 Desktop 的 **Plugins / 插件管理**页，用插件管理器安装同一 spec：

  `github:YangAeronautics/Werden-Science#<tag>`

  例如发布后的稳定 tag `v0.2.0`。插件管理器会在该 profile 内做版本/兼容检查与原子化包操作；不要在 Desktop 上把 profile 改成 `web`。
- 如果使用 Desktop 自带的命令行：完全退出 Desktop 后，用安装目录内的 CLI（Windows：`resources\runtime\cli\bin\dsh.cmd`），把 `<tag>` 换成实际 tag：

  ```powershell
  dsh plugin --profile desktop add "github:YangAeronautics/Werden-Science#<tag>"
  ```

  不要在未初始化 `desktop` profile（从未启动过 Desktop）时运行；CLI 会提示先启动一次官方 Desktop 并完全退出。不要手工伪造/删改 `$DSH_HOME/profiles/desktop`。
- 迁移完成后启动 Desktop，确认插件正常加载。

## 迁移后验证

1. 在插件管理页/对应 CLI 的列表里确认以下任一项：
   - 插件来源显示为 `github:YangAeronautics/Werden-Science#<tag>`（版本 tag，而不是 40 位提交）；
   - 插件版本号与 Release 备注中的版本一致（例如 `0.2.0`），且仍处于启用状态。
2. 重启 DSH/Desktop 一次，确认没有 `skipping profile bundle`、`disabling profile plugin`、`incompatible-version` 等宿主拒绝日志；运行一次你常用的科研流程/入口确认工作台正常。
3. 如果后续还有更高的稳定版/Next 版本，插件更新器将按所选通道（stable/Next）检查并提示；**安装更新仍需你确认**，新版本在下次启动生效。

## 常见问题与回退

- **找不到 tag 或 pnpm 报 404/无法解析**：确认 Release 已发布该 tag（`v` 前缀、SemVer 拼写正确）；不要用旧 `v0.1.0-rN` 或短提交代替。
- **迁移失败/提示版本不兼容**：不要删除旧包或使用 `--accept-risk` 绕过兼容检查。保留日志中的 profile 与版本信息，报告到仓库 issue（附插件/DSH/OS 版本、profile 名称、完整错误码）；旧版本通常会在事务失败时保留/修复。可重新运行同一命令，或等兼容版本发布。
- **迁移后想换通道**：先按新增版本的 Release notes 确认 Stable/Next 的差异；Stable 不安装预发布、不降级；从 Next 切回 Stable 只会落到同核心稳定版或更高稳定版（需要先有对应稳定版发布）。不要用降级绕过通道规则。
- **回退**：已发布的 tag/Release 不可变、不会移动；如新版本有问题，请安装下一个修复版本（或按 Release 说明中的上一版本 tag 重新安装一次，仍是一次显式重装），不要把 tag 移回旧提交。

## 参考

- 发布轨道与自动更新设计：[release-channels-feasibility-2026-12.md](release-channels-feasibility-2026-12.md)（§3）
- 发布自动化与版本规则：[release-automation.md](release-automation.md)
- 更新器实施计划：[updater-implementation-plan.md](updater-implementation-plan.md)
