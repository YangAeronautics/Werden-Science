# 公告与版本更新静态源（`announcements.json`）

科研工作台顶栏「公告与版本更新」面板的数据源。宿主桥以 `GET /werden/api/announcements` 原样返回本文件；客户端解析失败或非 2xx 时显示「公告加载失败 + 重新加载」，`items: []` 才显示空态。

- **当前内容（0.2.1，2026-12-26；8 条）**：内容来源为内容与物料的 `announcements.v2.next.json`（与论坛交付快照 `deliverables/forum-account-20261225/v020-announcement-20261226/finalized-content/announcements.v2.next.json` 一致），事实由发布与运维确认：
  - 4 条 `release`（`channel: stable`）：`release-v0.2.0`（`version: 0.2.0`，置顶，`2026-12-26T00:36:48Z`）+ 历史 `v0.1.0-r5`（`pinned: false`）、`r4`、`r3`；
  - 3 条公开链接：下载与安装（已更新为 v0.2.0 安装方式与兼容矩阵）、进展页、社区论坛（摘要不再写「当前暂无官方公告」；均 https）；
  - 1 条 `announcement`：`announcement-24`，来自论坛官方公告 discussion 24 的真实标题 / canonical URL / 发布时间 `2026-12-26T05:05:14+00:00`（`pinned: false`，无 `channel` / `version`）；
  - `channels.stable` 指向 `v0.2.0`，`channels.next = null`，无 `next` 条目。
- **v0.2.0 已发布产物不动**：v0.2.0 tag/Release 中随包 feed 仍为 6 条（`r5` 置顶 + `r4`/`r3` + 3 链接，不含 `v0.2.0` 与 `announcement-24`；SHA-256 `9b502592560ea876037a0f24bf344e2dd9688199f7d09b531a353b34c0b7c4f5`），本文件是其后的 0.2.1 feed。
- **内容归属**：内容与物料维护 JSON；版本更新事实（tag、日期、链接、是否预发布、兼容范围与未验证边界）由发布与运维确认；官方公告来自论坛 `announcements` 版块公开帖（`announcement-<discussionId>`，论坛与社区研发确认公开、URL 可访问）。研发不代写公告正文。
- **空态契约**：没有经过核实的内容时保持 `items: []`，面板显示空态；不得把示例数据当正式内容。`channels.next === null` 时不伪造 Next 条目。
- **更新方式**：内容与物料按其交付的 JSON 更新内容，审核后同步到本文件并随版本发布；无需改客户端代码。
- **读取方**：`packages/client/ui-kit/src/client/research-surface.tsx` 注入的静态 JSON provider（`createStaticResearchAnnouncementSource`），组件实现见 Agent-UI 仓库 `registry/blocks/agent-ui/announcement-center` 与 `registry/lib/research-announcement.ts`。

## 文件结构

```json
{
  "schemaVersion": 1,
  "kind": "werden-research-announcements",
  "updatedAt": "2026-12-26",
  "source": "verified-static",
  "notes": "维护说明（不直接展示）",
  "channels": {
    "stable": {
      "label": "Stable",
      "latestTag": "v0.2.0",
      "latestVersion": "0.2.0",
      "url": "https://github.com/YangAeronautics/Werden-Science/releases/tag/v0.2.0"
    },
    "next": null
  },
  "items": [
    {
      "id": "release-v0.2.0",
      "type": "release",
      "channel": "stable",
      "version": "0.2.0",
      "title": "标题（必填）",
      "summary": "列表摘要（可选）",
      "body": "正文，可保留换行（可选；有正文时点击条目展开）",
      "publishedAt": "2026-12-26T00:36:48Z",
      "url": "https://github.com/YangAeronautics/Werden-Science/releases/tag/v0.2.0",
      "pinned": true
    },
    {
      "id": "link-download-install",
      "type": "link",
      "title": "下载与安装",
      "publishedAt": "2026-12-24",
      "url": "https://research.werdenai.com/download/"
    },
    {
      "id": "announcement-24",
      "type": "announcement",
      "title": "论坛官方公告标题",
      "publishedAt": "2026-12-26T05:05:14+00:00",
      "url": "https://community.werdenai.com/d/24"
    }
  ]
}
```

## 字段约束

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 全局唯一、稳定的字符串；已读状态与去重都按它记录。缺标题/日期/类型/重复 id 的条目会被客户端丢弃。 |
| `type` | 是 | `announcement`（公告）/ `release`（版本更新）/ `link`（外部链接）。 |
| `title` | 是 | 条目标题；非空。 |
| `publishedAt` | 是 | ISO 8601 日期（`YYYY-MM-DD`）或时间戳；列表按日期倒序，`pinned: true` 置顶。 |
| `summary` | 否 | 列表摘要，最多显示两行。 |
| `body` | 否 | 展开阅读的正文；纯文本，保留换行。 |
| `url` | 否 | 仅接受 `http://` / `https://`；其它协议会被丢弃，由系统浏览器打开。 |
| `pinned` | 否 | `true` 时置顶排序；仅最新 Stable 置顶（当前 `release-v0.2.0`，`r5` 已取消置顶）。 |
| `channel` | 否 | 仅 `release` 使用：`stable` → 显示 `Stable` 标识；`next` → 显示 `Next` 标识（由 GitHub Release `prerelease` 派生：false→stable，true→next）。其它值忽略（不丢弃整条）。 |
| `version` | 否 | 仅 `release` 使用，例如 `0.1.0-r5`；客户端保留在条目上（`data-version`），用于版本展示/排序。 |

顶层元数据（`schemaVersion` / `kind` / `updatedAt` / `source` / `notes` / `channels`）不参与列表渲染；`channels` 记录当前 Stable 最新版与 Next 状态（当前 `next: null`）。

## 校验

- 顶层可以是 `{ "items": [...] }`（可带上述元数据）或裸数组；其它结构按「损坏」处理并返回 503，客户端显示失败态（不会误报成空态）。
- 单条无效（缺字段、日期无法解析、重复 id、非法链接）会被客户端跳过，不影响同批其它条目。`version` 仅保留非空字符串；`channel` 仅接受 `stable` / `next`。
- 改完可在 worktree 根目录跑 `pnpm exec vitest run packages/core/bridge/tests/announcements.spec.ts` 校验资产：合法 JSON、4 条 stable 版本更新（`release-v0.2.0` 置顶，`r5`/`r4`/`r3` 非置顶）+ 3 条公开链接 + 1 条论坛公告 `announcement-24`、无 `next` 条目、无重复 id、外链均为 https。
