# OpenScience 工作区、会话历史与用户数据

> 实施记录 · 2026-12-12。开发线已接入工作区启动判定与脱敏位置查询，**只对全新安装采用宿主数据目录，不搬迁现有库**。下文的路径树是默认布局示意，不代表已读取某台机器的配置；前端交互和真实宿主运行须独立验收。磁盘使用稳定的插件标识 `werden-science`，不随界面改名。

## 一、用户看到的三个位置

用户只需知道「在哪里做研究」「在哪里找原对话」「在哪里备份我的配置」。默认安装下三者共用 DSH 主目录，但只有科研工作区是 Werden 会话的工作目录。以下为示意；主目录跟随宿主解析结果（显式宿主配置优先于 `DSH_HOME`，再回退到 `~/.dsh`）。已经指定的科研数据根和历史后端不随示例变化。Windows 上 `~` 对应 `%USERPROFILE%`。

```text
~/.dsh/
├─ sessions/                              DSH 原生会话历史（默认 JSONL 后端）
├─ attachments/v1/                        DSH 默认本地附件，与会话正文分开
└─ data/werden-science/
   └─ workspace/                          唯一 UserScienceRoot，所有科研课题共用
      ├─ .werden/                         用户资料与系统数据，由插件管理
      │  ├─ manifest.json                 根身份 rootId、布局版本、数据库版本
      │  ├─ werden.db                     课题、会话绑定、预设修订、对象关系等
      │  ├─ profile.json、preferences.json 个人信息和偏好
      │  ├─ dossier/、agents/             科研画像和智能体定义
      │  ├─ runs/、insights/              科研执行轨迹和洞察，不是聊天原文
      │  ├─ plugins/                      科研能力市场插件安装状态（`SCIENCE_LAYOUT.pluginsRoot`）
      │  └─ indexes/                      检索索引，按类型确认后才可重建
      ├─ library/                         共用文献和素材；保留已有布局
      ├─ objects/<objectId>/              工作稿、版本和附件的唯一文件位置
      ├─ skills/、schedules/              科研技能与日程
      └─ topics/<slug>/                   仅在用户导出时生成可读交付包
```

| 设置项 | 界面示例 | 责任与边界 |
| --- | --- | --- |
| 工作区文件夹 | `~/.dsh/data/werden-science/workspace` | 仅将这一目录注册为 OpenScience 工作区。不要注册 `.dsh`、`data` 或 `sessions`。切换课题、会话、分身均不切换工作区。 |
| 会话历史 | 由 DSH 管理，未提供位置 | `~/.dsh/sessions` 只是默认 JSONL 后端的示意。`history: null` 表示宿主未证实当前后端的位置，不能按默认值、科研根或文件是否存在猜测。只通过授权的宿主接口读会话，不自行扫描或改写日志。 |
| 用户数据 | `~/.dsh/data/werden-science/workspace/.werden` | 账号偏好、画像、预设及课题绑定等。是工作区内的受管子目录，不再建一份 `user-data` 副本；隐藏目录不等于安全边界，工具不能自由写入。密钥只引用宿主凭据。 |

### 单个课题与会话实际发生什么

**会话的工作目录与会话的存档位置不同**：前者是智能体工作的起点，后者由宿主持久层管理。不为每个会话建立独立的工作目录，也不把研究文件写进会话存档。

创建 A、B 两个课题，只增加课题记录，不新建两个系统工作区。A 打开两个会话，得到两个真实 DSH Session；绑定按 `topicId`、`sessionId` 和 Preset 修订登记。界面据此列出 A 的两个会话，而非列出整棵 `sessions/`。原生聊天记录既不搬家，也不复制到 `.werden/`。运行日志不是会话备份。已有外部运行时的受管回合表与本机历史导入是两项能力，不把它们误报成原生会话。

给 A 关联「现场观测」目录，只增加只读引用；B 不自动继承。来源可能在 D 盘或其他已授权位置，不强迫移入 `.dsh`，也不替换工作区。新建课题不扫描全文、不上传；明确导入的资产才进入 `library/` 去重。关联时按实际目录身份去重，不拿同名目录当成同一个。源失效显示「需重新授权」或「目录不可用」。解除关联不删除原件，不删其他课题的引用。不接受整个宿主主目录、受管目录、其父目录或链接绕入的路径作为外部来源。

## 二、界面交互契约

- **左侧 OpenScience**：悬停或键盘聚焦显示短卡片，给出工作区路径、共享范围和创建时间（仅在宿主确实提供时）。点击仍进入「全部课题」。收起时也可聚焦查看。不要以课题或浏览器首次打开时间冒充工作区创建时间。
- **设置 → 工作区与存储**：同一页依次列工作区、会话历史、用户数据；可展开了解内容和管理方。额外列出当前课题的外部源文件夹数量，提供回到本课题管理的入口。主题、命名或课题切换不改变三条路径。
- **位置状态**：方案预览 / 实际位置 / 自定义 / 沿用旧位置 / 未提供 / 不可用。路径默认以 `~/.dsh` 或 `$DSH_HOME` 表示。浏览器不猜本机用户名，不把远端主机目录当成本机路径；真实路径仅在有权限的本机环境按需展示。只有宿主确认能打开目录时才提供“打开文件夹”。不做不能兑现的路径选择、迁移或清空按钮。
- **本地 Demo**：只展示建议布局，实际数据仍在当前浏览器。设置里切换路径样式只改变示意文字，不访问用户文件，不迁移也不新建目录。

## 三、路径解析与升级

旧版默认值为 `~/WerdenScience`。现在 `dataRoot` 不再由配置 schema 注入默认值；缺省和明确选择旧位置是两种输入。工作区服务在创建 `Facts`、打开 SQLite 和注册宿主工作区之前只读预检。选择结果的 `root` 只在宿主进程内用作科研根和所有科研会话的 `cwd`，不得将整个结果直接序列化到客户端。

| 启动条件 | 决策 |
| --- | --- |
| 已有非空显式 `dataRoot` | `configured`：沿用指定位置，包括旧默认位置；相对路径仍按进程工作目录解析。只检查这个目标，不探测其他候选。拒绝空白值、文件系统根、用户主目录和进程工作目录本身。 |
| 未配置；仅旧根有可识别的库 | `legacy`：继续用 `~/WerdenScience`，保留 `rootId`、对象和会话绑定。不迁移，不创建第二个根。 |
| 未配置；仅宿主位置有库 | `host`：复用该库，不另建旧根。 |
| 未配置；两个候选均有库 | 抛出 `STORAGE_CONFLICT`，提示明确指定 `dataRoot`；不按时间猜、不合并、不删除。 |
| 全新且宿主提供路径能力 | `host`：按 H65 优先 `dshPath('data', 'werden-science', 'workspace')`，否则用 `dshHomePath('data', 'werden-science', 'workspace')`。只注册最终目录。 |
| 全新且宿主缺少两种路径能力 | `compatibility`：兼容 `~/WerdenScience`，显式报告 `degraded: true` 和原因。不读取环境变量来模拟宿主解析。 |
| 目录不可核实、路径服务返回非法结果、设备离线或权限不足 | 拒绝选择，给出 `INVALID_STORAGE_ROOT`、`STORAGE_UNAVAILABLE` 等可诊断错误。已存在但失败的服务不等同于缺少服务，禁止回退到另一位置。 |

**防止误建空库**：不通过启动 SQLite 探测候选。先检查可访问性、目录类型、清单与数据库文件；控制目录存在却缺主库、有历史文件却缺控制目录、链接、损坏清单、未知版本均不视作新安装。`INVALID_LAYOUT`、`INVALID_MANIFEST`、`UNSUPPORTED_SCHEMA` 不触发跨根重试。旧版 v1/v2 可以只有数据库；有明确配置时仍兼容不带清单和写租约文件的旧版导入。SQLite 文件头只做初筛，实际 WAL、schema 和 `WORKSPACE_WRITER_BUSY` 由 `Facts` 在选定根上核验；取得写租约后再次核对清单，复用有效的 `rootId`。预检不替代一致性检查，也无法识别文件系统完全不留痕迹的卸载或已删除目录。

**显示边界**：`GET /werden/api/storage/locations` 仅投影 `origin`、`workspace`、`user`、`history`、`degraded` 和 `reason`。按来源以 `~/.dsh`、`$DSH_HOME`、`~/WerdenScience` 或 `$DATA_ROOT` 显示；`$DATA_ROOT` 只是显式配置的脱敏标签，不是新环境变量。客户端不拼接绝对路径。当前位置接口不提供工作区创建时间、附件目录和原生日志地址。

### 如果用户主动迁移（需单独批准，本次不执行）

1. 先检查工作区有无活动会话、写任务、未知目录链接、目标非空、空间不足和写入限制。停止写入并获取一致快照；不可只复制正在写入的 SQLite 主文件而遗漏 WAL。
2. 将科研根复制到临时目标，保留 `rootId`，校验数据库完整性、绑定、对象版本和引用；按需重建可再生索引。原工作区仍保留，不改第三方历史和源目录。
3. 切换前必须验证宿主已有 Session 能以原身份恢复，特别是旧 cwd 与工作区 ID。没有可靠的宿主迁移路径时禁止切换。不得改写 SessionHeader、日志文件或 DSH 工作区表。
4. 重启、只读核对、再恢复写入。失败回到原配置，保留旧根。变更全局 `DSH_HOME` 会影响其他插件，不能当作单个科研工作区的迁移按钮。

**备份边界**：科研备份包含工作区中的 `.werden` 事实库、画像、资料和科研对象等；只排除明确可再生的数据和运行锁。恢复完整对话另需宿主会话、附件与工作区信息，遵循宿主备份策略。外部源目录需单独备份。归档课题不删除文件，清缓存不动原始资料、正式对象与历史会话。

## 四、验收清单

目录策略和写租约回归使用临时用户主目录、临时 DSH 服务与真实本地 SQLite。只读错误以确定性故障注入覆盖，不宣称完成设备拔插或各平台 ACL 实测。

```sh
pnpm exec vitest run packages/core/workspace/tests/storage-locations.spec.ts packages/core/workspace/tests/migration.spec.ts packages/core/workspace/tests/durability.spec.ts
```

1. 新安装、显式根、旧根、双根冲突、权限失败及临时离线各有明确结果；测试使用隔离环境，绝不读真实历史。
2. 多课题共享同一工作区；同一课题多个 Session 分别可恢复；课题改名、归档、解关联不改变文件位置。
3. Windows 与 POSIX 展示遵循同一约定；自定义宿主不泄露本机绝对路径。非默认会话后端不展示猜测地址。
4. 真实接线另验两条宿主基线、插件停用和重启、迁移失败回滚；Demo 不构成宿主验收。

## 依据

- [宿主契约 H65–H67](dsh-host-contract.md#宿主目录与工作区身份)：新增目录按用途分类，原生历史由 DSH 管理。[H68–H72](dsh-host-contract.md#只读来源与模型目录) 覆盖目录选择、历史访问、模型及工具边界。
- [DS Bot 的默认团队目录与注册](https://github.com/YangAeronautics/DS-Bot/blob/75ad7f7bd45573c1ed2c9b58dcd41f790c9eb104/ds-bot/src/host/folders.js#L50-L57) · [插件数据与备份](https://github.com/YangAeronautics/DS-Bot/blob/75ad7f7bd45573c1ed2c9b58dcd41f790c9eb104/ds-bot/README.md#L221-L232)：只借鉴工作区识别与分工，不沿用其每个成员单独切换目录的模式。
- [本仓单一根模型](object-topic-canvas-architecture.md#21-文件系统目录分工) · [路径映射与启动判定](../../packages/core/workspace/src/storage-locations.ts) · [工作区入口](../../packages/core/workspace/src/index.ts) · [根清单](../../packages/core/workspace/src/root-manifest.ts) · [单写租约与会话绑定](../../packages/core/workspace/src/facts.ts) · [共享 cwd](../../packages/core/agents/src/orchestrator.ts) · [宿主工作区注册](../../packages/core/agents/src/host-session.ts) · [脱敏位置查询](../../packages/core/bridge/src/topic-intake.ts) · [隔离回归](../../packages/core/workspace/tests/storage-locations.spec.ts)。
