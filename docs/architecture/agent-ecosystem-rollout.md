# 智能体生态落地决断与验收边界

2026-12-20 更新：科研能力市场扩展到 **Skill、智能体、插件** 三类统一视图，流程见 [`docs/community/README.md`](../community/README.md)。Skill 使用 `werden-skill.v1` 便携包，智能体使用 `werden-agent-bundle.v1` 数据包（均为版本化、最大 180 KiB，不自动执行包内代码或包含 MCP），插件接受 `werden-plugin.v1`（只展示）与 `werden-plugin.v2`（确认后由市场编排器按宿主契约安装并探测）。社区索引 `schemaVersion: 2` 带 `kind`；旧的 `schemaVersion: 1` Agent 索引向后兼容读取。导入必须经过预览、权限/来源/密钥核对和一次性确认票据；Skill 保存到用户私有 Skill 区，Agent 安装后保持不可变并绑定版本修订。

社区仓库：`https://github.com/YangAeronautics/werden-science-community`

2026-12-09，维护者确认三项产品决策：

1. 社区生态使用 GitHub 仓库 `YangAeronautics/werden-science-community`，V1 只读取该仓库 `main` 分支的正式索引。自有 GitHub 仓库或兼容的 HTTP Registry Endpoint 是后续规划，目前不能在设置中切换。
2. Claude Code 优先双向 `stream-json`，Codex 优先 `app-server` JSON-RPC 2.0；不引入 `node-pty`。旧版单向协议只在能保持权限边界时降级，不承诺运行中审批。
3. 数学证明探索者与数学独立审稿人属于数学研究分身，仅在团队名录内折叠展示，不进入顶栏。所有内置成员锁定 DSH 原生底座；可编辑岗位说明书，若需外部底座则另建或克隆自定义成员，不改原成员。

## Wave A：成员关系和原生派发

- 成员修订保存父级、可见性与派发设置；无声明的旧普通成员按顶层解释，旧内置数学子角色按固定父级解释。不覆盖历史修订。
- 派发针对当前有效层级授权，实际会话指令仍按该会话绑定的成员修订执行。领域代码中的旧白名单只兼容无显式归属的旧子成员，不可越过明确父级，也不会因继承领域工具而获得其他领域的派发权。
- 名录返回完整层级；直接对话和顶栏不开放 L2。名录的折叠控件与底座选择控件属于 Wave D。
- `runtimeConfig` 与 `packageMeta` 在本阶段为数据契约，不意味着外部续接、隔离档位、远端注册表或并发控制已生效。

## 后续阶段的执行边界

- Wave B：外部底座能力必须单独验收。当前安装版 Host Inspect 的 `subprocess` 合约支持 `stdin: 'pipe'` 和可写 `SubprocessHandle.stdin`；这只是签名证据，不代替沙箱内挂载或真实 CLI 联调。审批或工作目录本身不提供硬隔离；未验证写保护则只读或拒绝启动，不用课题导出目录承载常驻运行状态。
- Wave C：本地包导入与社区安装走同一预览/确认闸门；发布不得静默上传。
- Wave D：团队树和界面改动先走 Agent-UI 上游，再按锁定提交同步；不能用本阶段的接口测试冒充桌面界面验收。
