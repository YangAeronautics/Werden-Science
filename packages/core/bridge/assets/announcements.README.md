# 公告与版本更新静态源（`announcements.json`）

科研工作台顶栏「公告与版本更新」面板的数据源。宿主桥以 `GET /werden/api/announcements` 原样返回本文件；客户端解析失败或非 2xx 时显示「公告加载失败 + 重新加载」，空 `items` 才显示空态。

- **内容归属**：内容与物料 + 发布与运维负责提供与维护 `items`，研发不代写公告正文。
- **默认空源**：仓库内默认 `items: []`，桌面与 Web 首次安装看到的是空态，不显示任何示例公告。
- **更新方式**：替换 `items` 后随版本发布；无需改客户端代码。
- **读取方**：`packages/client/ui-kit/src/client/research-surface.tsx` 注入的静态 JSON provider（`createStaticResearchAnnouncementSource`），组件实现见 Agent-UI 仓库 `registry/blocks/agent-ui/announcement-center` 与 `registry/lib/research-announcement.ts`。

## 文件结构

```json
{
  "version": 1,
  "items": [
    {
      "id": "v0-2-0-release",
      "type": "release",
      "channel": "stable",
      "title": "标题（必填）",
      "summary": "列表摘要（可选）",
      "body": "正文，可保留换行（可选；有正文时点击条目展开）",
      "publishedAt": "2026-12-26",
      "url": "https://example.com/notes",
      "pinned": false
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
| `pinned` | 否 | `true` 时置顶排序。 |
| `channel` | 否 | `stable` → 显示 `Stable` 标识；`next` → 显示 `Next` 标识；其它值忽略（不丢弃整条）。版本更新建议标注。 |

## 校验

- 顶层可以是 `{ "version": 1, "items": [...] }` 或裸数组；其它结构按「损坏」处理并返回 503，客户端显示失败态（不会误报成空态）。
- 单条无效（缺字段、日期无法解析、重复 id、非法链接）会被跳过，不影响同批其它条目。
- 改完可在仓库根目录跑 `pnpm --filter @werden-science/dsh-bridge exec vitest run tests/announcements.spec.ts` 验证资产仍是合法 JSON 且 `items` 是数组。
