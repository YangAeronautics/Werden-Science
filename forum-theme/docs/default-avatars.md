# 论坛默认头像映射规范（v1）

> 2026-12-25，科研智能体负责人定稿（W245）。Flarum 独立站 `community.werdenai.com` 与应用内原生论坛壳共用这一份规则。改规则要升版本号（v2），不能原地改 v1，否则所有人的头像会一起变。

## 素材

- 来源：Agent-UI `registry-web/public/assets/research-agent-avatars/`（manifest `version 1.0.1`，第一方素材），墨线风 16 张，PNG 128 / 256 两档。
- 全部 16 张都用，顺序固定如下（序号就是映射结果）：

| 序号 | 文件名 | 序号 | 文件名 |
| --- | --- | --- | --- |
| 0 | coordinator | 8 | ideation |
| 1 | paper-reading | 9 | evidence-verification |
| 2 | literature-search | 10 | math-reasoning |
| 3 | academic-writing | 11 | presentation |
| 4 | code-development | 12 | project-planning |
| 5 | data-analysis | 13 | knowledge-curation |
| 6 | experiment-design | 14 | chart-visualization |
| 7 | peer-review | 15 | academic-translation |

## 分配算法

- 键：**Flarum 用户 id**（整数，十进制字符串）。不用用户名，因为用户名可以改，改了头像就会跳。
- 输入串：`werden-forum-avatar:v1:<userId>`，按 UTF-8 编码。
- 哈希：32 位 FNV-1a（offset `0x811c9dc5`，prime `0x01000193`，每步结果截成无符号 32 位）。
- 序号：`hash % 16`。
- 1 万个连续 id 的分布：每张 608–642 次，足够均匀。

测试向量（两端实现都必须对上）：

| userId | hash（十进制） | 序号 | 头像 |
| --- | --- | --- | --- |
| 1 | 2595240228 | 4 | code-development |
| 2 | 2645573085 | 13 | knowledge-curation |
| 3 | 2628795466 | 10 | math-reasoning |
| 5 | 2528129752 | 8 | ideation |
| 42 | 593651739 | 11 | presentation |

## 优先级

1. 用户在论坛上传的头像（Flarum `avatar_url` 非空）。以后科研账号若提供头像并写入 `avatar_url`，也算这一级。
2. 上面算出来的默认头像。
3. 字母占位：只在头像图片加载失败、或用户已删除时出现。

## 实现约束

- **只在读取时计算，不写数据库，不回填用户表。** 这样不会覆盖任何已有头像，规则升级也不用迁移数据。
- 独立站：由主题扩展 `werden-science/theme` 在 API 输出 `avatarUrl` 时补默认值，同时输出一个布尔字段说明当前是不是默认头像，方便前端区分（例如设置页不要对默认头像显示「移除」）。
- 图片随扩展发布，同源 https 地址：`/assets/extensions/werden-science-theme/avatars/v1/{128,256}/<文件名>.png`。`avatarUrl` 用 256 档。
- 管理员要换某张图：替换同名文件即可，映射不变。以后要让用户自选默认头像：在用户偏好里存一个序号，优先级排在第 1 级和第 2 级之间，不影响这份规则。
- 原生论坛壳：直接用 Flarum API 返回的 `avatarUrl`；API 取不到时，用同一算法在本地算出同一张图。
