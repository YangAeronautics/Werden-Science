# Git、Worktree 与 PR 协作手册

本手册提供日常开发、冲突消解与预合并验收的标准 Git 命令流。核心目标：**保证 `main` 分支始终可构建、可安装、可回滚；每次变更有明确来源、有同步测试、有可复核证据。**

Stable 发布不要从落后的 `main` 直接复用冒烟或安装包脚本；按 [`skills/werden-stable-release/SKILL.md`](skills/werden-stable-release/SKILL.md) 从当前发布线开工。

---

## 1. 分支规范

1. **`main` 分支受保护**：只接受通过门禁的 PR **squash** 合并；禁止直接向 `main` 推送提交，禁止对 `main` 执行任何历史改写。
2. **分支命名格式**：
   `feat/<topic>` | `fix/<topic>` | `docs/<topic>` | `chore/<topic>` | `refactor/<topic>` | `test/<topic>`
   - `<topic>` 使用英文小写字母、数字与连字符（kebab-case），例如 `feat/paper-search-seam`、`fix/job-cancel-leak`。
   - 临时备份分支统一使用 `backup/<topic>`，保留不超过 7 天。
   - 云端智能体可使用平台强制格式 `cursor/<kebab-topic>-<id>`；门禁按同一 kebab 规则放行。
3. **单一职责生命周期**：始终从最新 `origin/main` 切出分支，**一个分支只做一件事，对应一个 PR**。
4. **安全改写与及时清理**：
   - 已推送的个人开发分支在 rebase 后如需更新远端，**只允许使用显式 `--force-with-lease`**：
     ```bash
     git push --force-with-lease=refs/heads/<branch>:<expected-remote-sha> origin <branch>
     ```
     严禁使用裸 `--force`。
   - PR 合并后 24 小时内删除本地与远端分支并清理陈旧引用：
     ```bash
     git branch -d <branch>
     git push origin --delete <branch>
     git fetch --prune
     ```

---

## 2. 提交（Commit）规范

1. **Conventional Commits 格式**：
   ```text
   <type>(<scope>): <concise summary>

   Why:
   - <说明为什么要做这次变更，解决什么问题>

   Verification:
   - Command: pnpm run gate
   - Exit code: 0
   ```
   - `type` 取值：`feat`、`fix`、`docs`、`chore`、`refactor`、`test`、`perf`、`build`、`ci`。
   - `scope` 填写受影响的子包短名或模块名（如 `science`、`gate`、`workspace`、`literature`）。
2. **行为变更与测试同提交**：修改 `packages/*/*/src/**` 的行为逻辑时，对应的 `packages/*/*/tests/**` 测试必须在**同一个提交**内完成；仅改注释或纯类型文档时，可在提交说明中显式标注 `[no-behavior-change]`。
3. **显式路径暂存（禁用全量盲加）**：
   - 暂存前先运行 `git status --short` 检查未跟踪文件与目录大小。
   - **优先显式指定文件路径暂存**，避免执行盲目的 `git add .`、`git add -A` 或 `git commit -a`：
     ```bash
     git add packages/bundle/science/src/index.ts packages/bundle/science/tests/bundle-smoke.spec.ts
     ```
4. **严禁入库清单**：
   - 任何密钥、API Key、`.env`、`*credentials*.json`、`*.pem` / `*.key` 私钥。
   - 本地运行时目录（`.dsh-home/`、`tmp/`、`.tmp/`）与临时 worktree 目录（`.agents/worktrees/`）。
   - 编译输出与缓存（`lib/`、`dist/`、`*.tsbuildinfo`、`*.tgz`）及超过 2 MiB 的大二进制文件。

---

## 3. Worktree 多线隔离工作流（可选）

当需要并行处理多个任务时，可使用独立 git worktree 保持工作目录隔离：

```bash
# 在主检出更新远端最新 main
git fetch origin --prune
git checkout main
git pull --ff-only origin main

# 创建独立工作树与新分支（例如 feat/citation-parser）
git worktree add -b feat/citation-parser ../Werden-Science-worktrees/feat-citation-parser origin/main
cd ../Werden-Science-worktrees/feat-citation-parser
pnpm install
```

同步主干与消解冲突：

```bash
git fetch origin --prune
git rebase origin/main
pnpm run gate
```

收线与清理（PR 合入 `main` 后）：

```bash
cd ../Werden-Science
git worktree remove ../Werden-Science-worktrees/feat-citation-parser
git branch -d feat/citation-parser
git fetch origin --prune
```

---

## 4. 预合并树（Pre-Merge Tree）验收流程

分支开发期间 `main` 可能已经前进，分支自身的旧红绿结果不能代表合入后的真实状态。验收方可在干净的预合并树上复核：

```bash
# 1. 基于最新 origin/main 创建临时分离头工作树
git fetch origin --prune
git worktree add --detach ../Werden-Science-worktrees/_premerge-verify origin/main

# 2. 在预合并树上试合并待审分支（squash 效果等价）
cd ../Werden-Science-worktrees/_premerge-verify
git merge --squash origin/<feature-branch>

# 3. 安装依赖并运行全量硬性门禁（PowerShell 需显式检查 $LASTEXITCODE -eq 0）
pnpm install --frozen-lockfile
pnpm run gate

# 4. 验收完毕后无论红绿均移除临时预合并树及未跟踪依赖目录（在主检出执行）
cd ../..
git worktree remove --force ../Werden-Science-worktrees/_premerge-verify
# Windows PowerShell 若残留 node_modules 目录：Remove-Item -Recurse -Force <目标目录>
git worktree prune
```

- **预合并树爆红处置**：因主干演进导致的编译错误或测试失败，一律退回开发线基于最新 `main` 重写并补齐断言；严禁通过删测试、放宽断言阈值或 `--force-exit` 掩盖失败。

---

## 5. 发布与回滚约定

1. **版本与 Tag**：根 `package.json` 与所有 `@werden-science/*` 子包共享统一 SemVer 版本号；发版时仅对通过全部门禁的 `main` 提交打 `v<major>.<minor>.<patch>` 标签。
2. **原子回滚**：线上或主干发现回归时，按整个 Squash PR（`git revert <commit-sha>`）或发版 Tag 回滚，严禁手工挑单文件回退导致跨包契约撕裂。
