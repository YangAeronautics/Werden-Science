# Werden-Science 科研能力库与智能体市场 (`werden-science-agents`)

本仓库是 `Werden-Science` 科研工作台的开放能力市场标准模板（默认对应 `YangAeronautics/werden-science-agents`），统一收纳三大类跨学科科研资产：

1. **通用科研数据库项目（`packs/<pack-id>/datasets/<dataset-id>/`）**：
   - 采用极简的 **「`dataset.json` + `README.md` + 直接存储文件 `files/` + 可选控制命令 `cli/`」** 范式；
   - 严禁混入 `.dta / .sav / .sas7bdat / .xpt` 受限个体级原始微数据；受限公共数据库仅存放真实变量字典、表型定义配方、跨库和谐化矩阵与本地只读控制 CLI。
2. **多层级科研智能体团队（`packs/<pack-id>/agents/*.md`）**：
   - 支持 `L1 领域研究总控 + L2 专职子智能体`（层级深度 `<= 2`）；
   - **硬性安全红线**：凡包含实验或统计探索子智能体的团队，必须配对至少 1 名默认权限为 `restrict`（物理只读）的独立质量审计子智能体（ID 以 `-auditor` 或 `-referee` 结尾）。
3. **学科科研技能（`packs/<pack-id>/skills/<skill-id>/SKILL.md`）**：
   - 单行标量 Frontmatter + Markdown 规程 + 可选确定性 Python/R 脚本（`scripts/`）。

## 目录结构

```text
market-template/
├── packs/                      # 各学科标准资产包源码（由 DSH 创造模式生成或社区贡献）
├── dist/                       # build-catalog.mjs 自动构建的确定性脱敏离线包 (<pack-id>.zip)
├── scripts/
│   ├── validate-market.mjs     # PR 自动安检门禁（SPDX 许可证、密钥扫描、隐私微数据拦截、只读审计配对）
│   └── build-catalog.mjs       # 编译总货架索引 catalog.json 与 dist/*.zip
└── catalog.json                # 工作台「科研能力库 -> 外部收编」读取的总目录清单
```

## 本地校验与构建命令

```bash
node scripts/validate-market.mjs
node scripts/build-catalog.mjs
```
