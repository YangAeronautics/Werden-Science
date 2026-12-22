import type {
  CapabilityModule,
  ReadinessCheck,
  ResearchAgent,
  ResearchCite,
  ResearchDetailTab,
  ResearchDossierMetrics,
  ResearchExperimentBody,
  ResearchIdeaBody,
  ResearchManuscriptBody,
  ResearchPaper,
  ResearchPaperBody,
  ResearchSurveyBody,
  ResearchEdge,
  ResearchExperimentEntry,
  ResearchGlossaryTerm,
  ResearchGraphNode,
  ResearchInspiration,
  ResearchMaterial,
  ResearchQuickAction,
  ResearchRetrieval,
  ResearchSkillEntry,
  ResearchTextMaterialEntry,
  ResearchTopic,
  ResearchWorkspaceEntry,
} from "../../src/client/registry/blocks/agent-ui/research-workbench/research-types.ts"

export const DEMO_USER_NAME = "陈予安"
export const DEMO_USER_ROLE = "一年级研究生"

export const DEMO_AGENTS: ResearchAgent[] = [
  {
    id: "werden-supervisor",
    name: "小准 · 课题总控",
    role: "Auto",
    kind: "auto",
    tone: 1,
    description: "统筹派活。不确定找谁时，先跟小准说。",
  },
  {
    id: "werden-literature",
    name: "文献",
    role: "文献情报",
    kind: "specialist",
    tone: 2,
    description: "检索、阅读和给结论标出处。",
  },
  {
    id: "werden-ideation",
    name: "选题",
    role: "科研构想",
    kind: "specialist",
    tone: 3,
    description: "从已读文献里找缺口，提出可检验的猜想。",
  },
  {
    id: "werden-experiment",
    name: "实验",
    role: "实验设计",
    kind: "specialist",
    tone: 4,
    description: "把猜想拆成对照组和工况。",
  },
  {
    id: "werden-manuscript",
    name: "写作",
    role: "论文写作",
    kind: "specialist",
    tone: 5,
    description: "把已经有出处的判断写成段落。",
  },
  {
    id: "werden-patent",
    name: "专利",
    role: "专利交底",
    kind: "specialist",
    tone: 2,
    description: "整理技术方案与保护点。",
  },
  {
    id: "werden-presentation",
    name: "PPT",
    role: "学术演示",
    kind: "specialist",
    tone: 3,
    description: "把结论排成组会或答辩用的幻灯片。",
  },
  {
    id: "custom-aero",
    name: "气动笔记",
    role: "自定义预设",
    kind: "custom",
    tone: 4,
    description: "你在能力图里改装过的预设。演示数据，尚未写回。",
  },
]

/** 演示：后台有子会话在跑的 Preset。 */
export const DEMO_RUNNING_AGENT_IDS = ["werden-experiment"]

const surveySessions = [
  { id: "sess-survey-1", title: "乘波体前缘该不该钝化", updatedLabel: "昨天", agentId: "werden-literature" },
]
const ideaSessions = [
  { id: "sess-idea-1", title: "钝化半径和热流的关系", updatedLabel: "今天 09:40", agentId: "werden-ideation", running: true },
]
const experimentSessions = [
  {
    id: "sess-exp-1",
    title: "马赫 6 的三组工况",
    updatedLabel: "今天 11:05",
    agentId: "werden-experiment",
  },
  {
    id: "sess-exp-2",
    title: "对照：锐前缘",
    updatedLabel: "今天 11:20",
    agentId: "werden-experiment",
  },
]

const SHARED_SURVEY_TOPICS = [
  { id: "topic-aero", title: "临近空间乘波体前缘" },
  { id: "topic-thermal", title: "热流试验数据复核" },
]

export const DEMO_TOPICS: ResearchTopic[] = [
  {
    id: "topic-aero",
    title: "临近空间乘波体前缘",
    summary: "钝化能不能兼顾热防护和升阻比。",
    sessions: [...surveySessions, ...ideaSessions, ...experimentSessions],
    nodes: [
      {
        id: "node-survey",
        topicId: "topic-aero",
        title: "乘波体前缘文献调研",
        kind: "survey",
        state: "done",
      },
      {
        id: "node-idea",
        topicId: "topic-aero",
        title: "小半径钝化猜想",
        kind: "idea",
        state: "attention",
      },
      {
        id: "node-experiment",
        topicId: "topic-aero",
        title: "马赫 6 风洞对照",
        kind: "experiment",
        state: "running",
      },
    ],
  },
  {
    id: "topic-thermal",
    title: "热流试验数据复核",
    summary: "比对测量重复性并整理阶段数据。",
    nodes: [],
  },
  {
    id: "topic-empty",
    title: "还没开始的课题",
    summary: "空画布，用来看起步引导。",
    nodes: [],
  },
]

export const DEMO_EDGES: ResearchEdge[] = [
  { id: "edge-derives", source: "node-survey", target: "node-idea", kind: "derives" },
  { id: "edge-evidences", source: "node-survey", target: "node-experiment", kind: "evidences" },
  { id: "edge-tests", source: "node-experiment", target: "node-idea", kind: "tests" },
  { id: "edge-cross-inspires", source: "node-idea", target: "node-dataset", kind: "inspires" },
  { id: "edge-topic-inspires", source: "topic-aero", target: "topic-thermal", kind: "inspires", label: "共享 1 项 · 启发 1 项", objectIds: ["node-survey", "node-idea", "node-dataset"] },
]

export const DEMO_GRAPH_NODES: ResearchGraphNode[] = [
  {
    id: "topic-aero",
    topicId: "topic-aero",
    title: "临近空间乘波体前缘",
    kind: "topic",
    state: "running",
    sessionCount: 4,
    x: 120,
    y: 80,
  },
  {
    id: "topic-empty",
    topicId: "topic-empty",
    title: "还没开始的课题",
    kind: "topic",
    state: "idle",
    sessionCount: 0,
    x: 840,
    y: 80,
  },
  {
    id: "node-survey",
    topicId: "topic-aero",
    title: "乘波体前缘文献调研",
    kind: "survey",
    state: "done",
    placementRevision: 0,
    sharedTopics: SHARED_SURVEY_TOPICS,
    x: 80,
    y: 60,
  },
  {
    id: "node-idea",
    topicId: "topic-aero",
    title: "小半径钝化猜想",
    kind: "idea",
    state: "attention",
    placementRevision: 0,
    x: 320,
    y: 40,
  },
  {
    id: "node-experiment",
    topicId: "topic-aero",
    title: "马赫 6 风洞对照",
    kind: "experiment",
    state: "running",
    placementRevision: 0,
    x: 200,
    y: 220,
  },
  {
    id: "node-manuscript",
    topicId: "topic-aero",
    title: "前缘钝化对照论文",
    kind: "manuscript",
    state: "idle",
    placementRevision: 0,
    x: 440,
    y: 120,
  },
  { id: "topic-thermal", topicId: "topic-thermal", title: "热流试验数据复核", kind: "topic", state: "idle", x: 480, y: 170 },
  { id: "node-survey", topicId: "topic-thermal", title: "乘波体前缘文献调研", kind: "survey", state: "done", x: 260, y: 60, sharedTopics: SHARED_SURVEY_TOPICS, placementRevision: 0 },
  { id: "node-dataset", topicId: "topic-thermal", title: "前缘温升重复试验数据", kind: "dataset", state: "done", x: 300, y: 220, placementRevision: 0, preview: { summary: "同一工况三次重复试验的温升记录。" } },
  { id: "node-dataset", topicId: "topic-aero", title: "前缘温升重复试验数据", kind: "dataset", state: "done", x: 565, y: 220, ghost: { topicId: "topic-thermal", topicTitle: "热流试验数据复核" }, preview: { summary: "同一工况三次重复试验的温升记录。" } },
  { id: "node-idea", topicId: "topic-thermal", title: "小半径钝化猜想", kind: "idea", state: "attention", x: 0, y: 210, ghost: { topicId: "topic-aero", topicTitle: "临近空间乘波体前缘" }, preview: { markdown: "先缩小局部钝化半径，再验证温升和测量重复性。" } },
]

export const DEMO_QUICK_ACTIONS: ResearchQuickAction[] = [
  { id: "qa-survey", label: "开始一次文献调研", prompt: "帮我调研乘波体前缘钝化的热流与升阻比。" },
  { id: "qa-gap", label: "找这个猜想的缺口", prompt: "小半径钝化的文献里，还缺哪一类证据？" },
  { id: "qa-experiment", label: "列一组对照实验", prompt: "给马赫 6 的前缘对照列三组工况。" },
  { id: "qa-paragraph", label: "写一段带出处的话", prompt: "用已经读过的文献，写一段关于前缘钝化的话，每句都标出处。" },
]

export const DEMO_INSPIRATIONS: ResearchInspiration[] = [
  {
    id: "insp-waverider",
    title: "乘波体为什么怕热",
    summary: "一条从热流文献走到钝化猜想的示例。",
    topicId: "topic-aero",
  },
  {
    id: "insp-tunnel",
    title: "风洞里怎么对照",
    summary: "锐前缘和钝前缘各跑一组，看升阻比掉多少。",
    topicId: "topic-aero",
  },
  {
    id: "insp-empty",
    title: "从一张白纸开始",
    summary: "打开一个还没有节点的课题。",
    topicId: "topic-empty",
  },
]

export const DEMO_GLOSSARY_TERMS: ResearchGlossaryTerm[] = [
  {
    termKey: "stagnation heat flux",
    canonicalTerm: "Stagnation Heat Flux",
    aliases: ["驻点热流", "qw"],
    zhShortTitle: "驻点热流密度",
    zhExplanation: "高超声速来流在前缘驻点减速滞止产生的气动加热热流率，通常越低代表热防护负担越小。",
    sourceType: "baidu_baike",
    baiduUrl: "https://baike.baidu.com/item/%E6%B0%94%E5%8A%A8%E5%8A%A0%E7%83%AD",
    sourcePaperTitle: "Waverider leading-edge heating",
  },
  {
    termKey: "l/d",
    canonicalTerm: "L/D",
    aliases: ["Lift-to-Drag Ratio", "升阻比"],
    zhShortTitle: "升阻比",
    zhExplanation: "飞行器升力与气动阻力之比，决定高超声速滑翔航程，指标越高越好。",
    sourceType: "baidu_baike",
    baiduUrl: "https://baike.baidu.com/item/%E5%8D%87%E9%98%BB%E6%AF%94",
    sourcePaperTitle: "Blunted waveriders at Mach 6",
  },
]

export const DEMO_MATERIALS: ResearchMaterial[] = [
  {
    id: "mat-fig-1",
    title: "前缘热流云图与激波构型",
    summaryTagZh: "乘波体钝化前缘热流与脱体激波架构主图",
    kind: "figure",
    paperType: "method",
    figureTaxonomy: "architecture",
    aspect: "tall",
    caption: "Fig. 1. Overall shock-layer architecture and Stagnation Heat Flux distribution at Mach 6 with 2 mm leading-edge radius.",
    captionZh: "图 1：马赫 6 来流下 2 mm 钝化前缘的脱体激波架构与驻点热流（Stagnation Heat Flux，气流在机头最前端减速滞止产生的最高加热功率）分布。",
    topicId: "topic-aero",
    page: 5,
    paperTitle: "Waverider leading-edge heating",
    manualTags: ["开题主图"],
    ocrBlocks: [
      { id: "ocr-1", text: "Stagnation Heat Flux", bbox: [80, 120, 480, 200] },
      { id: "ocr-2", text: "Bow Shock Stand-off", bbox: [80, 260, 520, 340] },
    ],
    deepExplanation: {
      summaryZh: "视觉动线：从左侧输入马赫 6 超声速自由来流，撞击中部 2 mm 钝化前缘后向外推开形成弓形激波脱体距离（Bow Shock Stand-off，激波面与机头前缘之间的缓冲间隙），再到右侧壁面标出驻点热流（Stagnation Heat Flux，气流滞止于前缘顶点处的局部热流密度）与热边界层演化。核心机制是通过适度钝化拉大激波缓冲距离以大幅削减机头气动加热。",
      keyTakeaways: [
        "前缘钝化拉大弓形激波脱体距离，显著缓和驻点附近的速度梯度与气动加热强度。",
        "驻点热流大幅下降的同时会带来一定激波阻力上升，需结合升阻比联合权衡。",
      ],
      metricDirections: [
        { metric: "峰值驻点热流（Peak qw）", direction: "lower_better", symbol: "↓", noteZh: "驻点峰值热流越低代表热防护负担越小" },
      ],
    },
  },
  {
    id: "mat-fig-2",
    title: "升阻比随半径消融曲线",
    summaryTagZh: "钝化半径对升阻比影响的消融曲线图",
    kind: "figure",
    paperType: "method",
    figureTaxonomy: "ablation_curve",
    aspect: "wide",
    caption: "Fig. 3. Ablation curve of L/D across leading-edge blunting radii relative to the sharp baseline.",
    captionZh: "图 3：不同前缘钝化半径下升阻比（L/D, Lift-to-Drag Ratio，升力与阻力之比，衡量滑翔效率）相对锐前缘基准的变化消融曲线（Ablation Curve，逐一改变单个设计参数观察性能变化的对照实验曲线）。",
    topicId: "topic-aero",
    page: 7,
    paperTitle: "Blunted waveriders at Mach 6",
    deepExplanation: {
      summaryZh: "横轴为前缘钝化半径（0.5–4.0 mm），纵轴为整机升阻比（L/D，数值越高代表气动滑翔效率越优↑）；曲线显示钝化半径超过 2 mm 后升阻比下降斜率明显变陡，揭示 1.5–2.0 mm 为兼顾热防护与气动效率的最佳折中区间。",
      keyTakeaways: ["钝化半径控制在 2 mm 以内时，升阻比相对锐前缘的损失可压制在 12% 以内。"],
      metricDirections: [
        { metric: "升阻比（L/D）", direction: "higher_better", symbol: "↑", noteZh: "升阻比越高代表气动滑翔效率越优" },
      ],
    },
  },
  {
    id: "mat-table-1",
    title: "三组工况定量结果基准表",
    summaryTagZh: "马赫 6 锐/钝前缘热流与升阻比基准对比表",
    kind: "table",
    paperType: "benchmark",
    figureTaxonomy: "result_table",
    aspect: "medium",
    caption: "Table 1. Quantitative benchmark of stagnation heating and aerodynamic efficiency at Mach 6.",
    captionZh: "表 1：马赫 6 下锐前缘与不同钝化构型的驻点热流及升阻比定量基准对比。",
    topicId: "topic-aero",
    page: 3,
    paperTitle: "Blunted waveriders at Mach 6",
    ocrBlocks: [
      { id: "tbl-ocr-1", text: "SLE", bbox: [80, 340, 240, 440] },
      { id: "tbl-ocr-2", text: "BLE", bbox: [80, 500, 240, 600] },
      { id: "tbl-ocr-3", text: "L/D", bbox: [660, 160, 860, 260] },
    ],
    tableNotes: {
      notesOriginal: "Notes: R=Leading-edge Radius (mm); qw=Stagnation Heat Flux (MW/m2); L/D=Lift-to-Drag Ratio; SLE=Sharp Leading Edge; BLE=Blunted Leading Edge.",
      notesZh: "注：R=前缘钝化半径 (mm)；qw=驻点热流密度 (MW/m2)；L/D=升阻比；SLE=锐前缘基准；BLE=钝化前缘构型。",
      abbreviations: [
        { abbr: "R", expansionEn: "Leading-edge Radius", expansionZh: "前缘钝化半径" },
        { abbr: "SLE", expansionEn: "Sharp Leading Edge", expansionZh: "锐前缘基准" },
        { abbr: "BLE", expansionEn: "Blunted Leading Edge", expansionZh: "钝化前缘构型" },
      ],
    },
    deepExplanation: {
      summaryZh: "本表在马赫 6 风洞基准下纵向对比锐前缘基准（SLE, Sharp Leading Edge，未做圆弧钝化的尖锐机头前缘）与三组钝化前缘构型（BLE, Blunted Leading Edge，采用不同圆弧半径钝化防热的机头前缘），横向评测驻点热流密度（qw，越低越好↓）与升阻比（L/D，越高越好↑）：前缘钝化半径（R）取 2 mm 的工况在驻点热流大幅下降 41% 的同时保留了 87% 的基准升阻比。",
      keyTakeaways: [
        "锐前缘基准气动阻力最小、升阻比最高，但驻点热流密度超出常规被动防热承受上限。",
        "2 mm 钝化前缘构型在降热幅度与升阻比保持率之间取得最优综合折中。",
      ],
      metricDirections: [
        { metric: "驻点热流密度（qw）", direction: "lower_better", symbol: "↓", noteZh: "热流密度越低越好" },
        { metric: "升阻比（L/D）", direction: "higher_better", symbol: "↑", noteZh: "升阻比越高越好" },
      ],
    },
  },
  {
    id: "mat-fig-survey-1",
    title: "高超声速前缘热防护综述结构图",
    summaryTagZh: "乘波体热防护研究脉络综述框架图",
    kind: "figure",
    paperType: "survey",
    figureTaxonomy: "architecture",
    aspect: "wide",
    caption: "Fig. 2. Taxonomy and overall structure of hypersonic leading-edge thermal protection survey.",
    captionZh: "图 2：高超声速乘波体前缘热防护综述的章节结构与技术分类脉络。",
    topicId: "topic-aero",
    page: 2,
    paperTitle: "A survey on hypersonic waverider leading-edge aerothermodynamics",
    deepExplanation: {
      summaryZh: "按被动钝化、非烧蚀耐温复合材料与主动发汗冷却三条技术路线梳理近十年演进脉络。",
    },
  },
  { id: "mat-method-1", title: "风洞测热步骤", summaryTagZh: "红外测温标定与热流反演实验流程", kind: "method", paperType: "method", figureTaxonomy: "hardware_setup", aspect: "tall", caption: "Infrared calibration at 200 Hz and heat-flux inversion pipeline.", captionZh: "红外测温标定流程，采样 200 Hz，热流反演与噪声滤波步骤。演示摘要。", topicId: "topic-aero", page: 4, paperTitle: "Infrared thermography in hypersonic tunnels" },
  { id: "mat-table-2", title: "文献热流对照", summaryTagZh: "四篇代表文献峰值热流与无量纲定义对照表", kind: "table", paperType: "method", figureTaxonomy: "method_table", aspect: "square", caption: "Table 2. Peak heat-flux definitions across four core studies.", captionZh: "四篇核心文献的峰值热流与前缘定义对比。演示表。", topicId: "topic-aero", page: 9, paperTitle: "Waverider leading-edge heating" },
  { id: "mat-method-2", title: "网格加密准则", summaryTagZh: "附面层首层网格高度 y+ 校验准则", kind: "method", paperType: "method", figureTaxonomy: "other", aspect: "wide", caption: "First-cell height y+ criterion and cell Reynolds check.", captionZh: "前缘附面层第一层高度 y+ 取法与无量纲雷诺数校验。演示摘要。", topicId: "topic-aero", page: 6, paperTitle: "Blunted waveriders at Mach 6" },
  { id: "mat-fig-3", title: "激波层温度剖面", summaryTagZh: "不同迎角驻点法向温度梯度定性对比图", kind: "figure", paperType: "method", figureTaxonomy: "qualitative", aspect: "square", caption: "Fig. 4. Normal temperature gradient profiles across angles of attack.", captionZh: "不同迎角下前缘驻点法向温度梯度对比。演示图。", topicId: "topic-aero", page: 11, paperTitle: "Waverider leading-edge heating" },
  { id: "mat-fig-4", title: "多目标帕累托前沿", summaryTagZh: "热流下降率与升阻比损失帕累托基准图", kind: "figure", paperType: "benchmark", figureTaxonomy: "benchmark_bar", aspect: "medium", caption: "Fig. 5. Pareto frontier between heat-flux reduction and L/D loss.", captionZh: "峰值热流下降率与升阻比损失之间的折中边界。演示图。", topicId: "topic-aero", page: 14, paperTitle: "Blunted waveriders at Mach 6" },
]

export const DEMO_SKILL_ITEMS: ResearchSkillEntry[] = [
  {
    id: "skill-arxiv",
    name: "arXiv 与 Semantic Scholar 检索",
    category: "文献检索",
    kind: "mcp",
    summary: "按关键词、DOI 或引文网络抓取论文元数据与开放获取 PDF。",
    enabled: true,
    status: "ready",
    tone: 1,
  },
  {
    id: "skill-pdf-parse",
    name: "结构化 PDF 版面解析",
    category: "文献检索",
    kind: "mcp",
    summary: "把论文拆成带页码、图表与公式锚点的可引用段落。",
    enabled: true,
    status: "failed",
    tone: 2,
  },
  {
    id: "skill-citation-audit",
    name: "出处一致性审计",
    category: "证据审计",
    kind: "skill",
    summary: "在写入报告前逐句校验每条学术结论是否能回溯到原文锚点。",
    enabled: true,
    status: "ready",
    tone: 3,
  },
  {
    id: "skill-matrix",
    name: "实验工况矩阵生成",
    category: "实验与代码",
    kind: "skill",
    summary: "自动拆解对照组、变量边界与误差敏感性分析清单。",
    enabled: true,
    status: "ready",
    tone: 4,
  },
  {
    id: "skill-local-rag",
    name: "本地多模态素材检索",
    category: "文献检索",
    kind: "connector",
    summary: "对本地论文图表建立语义与图像索引，支持以图搜图。",
    enabled: false,
    status: "missing",
    tone: 5,
  },
  {
    id: "skill-latex",
    name: "LaTeX 排版与 BibTeX 核对",
    category: "写作与排版",
    kind: "skill",
    summary: "将带出处的段落导出为期刊模板，并核验参考文献条目格式。",
    enabled: true,
    status: "ready",
    tone: 1,
  },
]

export const DEMO_PAPERS: ResearchPaper[] = [
  { id: "paper-survey-aero", title: "A survey on hypersonic waverider leading-edge aerothermodynamics", authors: "Liu, Sun, Zhang", venue: "Prog. Aerosp. Sci.", year: 2025, stage: "ready", topicIds: ["topic-aero"], paperType: "survey" },
  { id: "paper-heating", title: "Waverider leading-edge heating", authors: "Zhang, Li", venue: "AIAA Journal", year: 2021, stage: "ready", topicIds: ["topic-aero"], paperType: "method" },
  { id: "paper-blunted", title: "Blunted waveriders at Mach 6", authors: "Wang et al.", venue: "Acta Astronautica", year: 2023, stage: "needs-parse", topicIds: ["topic-aero"], paperType: "benchmark" },
  { id: "paper-thermo", title: "Infrared thermography in hypersonic tunnels", authors: "Chen, Zhou", venue: "Exp. Fluids", year: 2019, stage: "needs-fulltext", topicIds: [], paperType: "method" },
]

export const DEMO_RETRIEVAL: ResearchRetrieval = {
  mode: "keyword",
  degraded: true,
  reason: "语义检索不可用，当前是关键词结果",
}

export const DEMO_MODULES: CapabilityModule[] = [
  { id: "mod-core", slot: "core", kind: "persona", title: "小准", summary: "总控。决定把一件事交给哪一个分身。", status: "ready" },
  { id: "mod-cabin", slot: "cabin", kind: "persona", title: "文献人格", summary: "先找原文，再下判断。", status: "ready" },
  { id: "mod-prompt", slot: "cabin", kind: "prompt", title: "出处优先提示词", summary: "每条结论先给出处，再给判断。", status: "ready" },
  { id: "mod-wing", slot: "wing", kind: "persona", title: "写作人格", summary: "只写已经有出处的句子。", status: "ready" },
  { id: "mod-skill", slot: "hardpoint", kind: "skill", title: "出处审计", summary: "挂架上的一项技能。演示，尚未写回预设。", status: "ready" },
  { id: "mod-mcp", slot: "hardpoint", kind: "mcp", title: "本地论文库", summary: "挂架上的一个 MCP。演示，尚未连接。", status: "missing" },
  { id: "mod-parse", slot: "hardpoint", kind: "mcp", title: "解析服务", summary: "把 PDF 变成可引用的段落。演示，服务没有响应。", status: "failed" },
]

export const DEMO_CHECKS: ReadinessCheck[] = [
  { id: "check-workspace", label: "科研数据仓读写", status: "ready", detail: "所有课题共用同一个数据根：objects/ 存对象真身、library/ 存共享论文与素材、topics/ 只做按需导出。" },
  { id: "check-model", label: "对话模型目录", status: "missing", detail: "宿主还没有可用模型。对话目前是演示，不会真正发给模型。" },
  { id: "check-parse", label: "MinerU 版面解析", status: "failed", detail: "解析服务没有响应。导入的 PDF 暂时退回纯文本，不生成图表切片。" },
]

const HEAT_CITE: ResearchCite = {
  id: "heat",
  shortName: "Zhang 2021",
  line: 8,
  page: 4,
  state: "verified",
  quote: "半径从 0.5 mm 增至 3.0 mm 时，驻点峰值热流下降约 38%–45%。",
  address: "werden:paper/tab-paper",
}

const WANG_CITE: ResearchCite = {
  id: "wang",
  shortName: "Wang 2023",
  line: 3,
  page: 7,
  state: "abstract_only",
  quote: "公开摘要提到升阻比损失，全文还没有解析。",
  address: "werden:paper/paper-blunted",
}

const DEMO_CITES: Record<string, ResearchCite> = {
  heat: HEAT_CITE,
  wang: WANG_CITE,
}

const HEATING_LINES = [
  "摘要",
  "本文在马赫 6 暂冲式风洞中测量了乘波体前缘驻点热流。",
  "",
  "实验矩阵",
  "四组前缘半径：0.5、1.0、2.0、3.0 mm。",
  "",
  "热流曲线",
  "半径从 0.5 mm 增至 3.0 mm 时，驻点峰值热流下降约 38%–45%。",
  "",
  "误差带",
  "第 4 页图 3 给出无量纲斯坦顿数曲线。",
]

const DEMO_PAPER_CARD: ResearchPaperBody = {
  authors: "Zhang, Li",
  year: 2021,
  initialView: "card",
  steps: [
    { id: "metadata", label: "元数据", state: "done" },
    { id: "pdf", label: "PDF", state: "done" },
    { id: "md", label: "全文 MD", state: "done" },
    { id: "wiki", label: "Wiki 页", state: "current" },
  ],
  lines: HEATING_LINES,
  excerpt: HEATING_LINES.slice(0, 2),
  outline: [
    { title: "摘要", line: 1 },
    { title: "实验矩阵", line: 4 },
    { title: "热流曲线", line: 7 },
    { title: "误差带", line: 10 },
  ],
  sections: [
    {
      id: "journal",
      title: "期刊与指标",
      fields: [
        { label: "期刊", value: "AIAA Journal" },
        { label: "年份", value: "2021" },
      ],
    },
    {
      id: "info",
      title: "信息",
      fields: [
        { label: "作者", value: "Zhang, Li" },
        { label: "类型", value: "期刊论文" },
      ],
    },
    {
      id: "abstract",
      title: "摘要",
      text: "马赫 6 风洞中，前缘钝化半径增大后驻点热流下降，升阻比同时损失。",
    },
    { id: "references", title: "引用", emptyText: "当前缓存暂无引用记录。" },
    { id: "citedby", title: "施引", emptyText: "当前缓存暂无施引记录。" },
    { id: "notes", title: "笔记", text: "第 8 行是热流下降区间，调研报告引用这一行。" },
    { id: "attachments", title: "附件", emptyText: "还没有关联本地 PDF。" },
    { id: "tags", title: "标签", text: "乘波体 · 前缘钝化" },
  ],
}

const DEMO_BLUNTED_CARD: ResearchPaperBody = {
  authors: "Wang et al.",
  year: 2023,
  initialView: "card",
  steps: [
    { id: "metadata", label: "元数据", state: "done" },
    { id: "pdf", label: "PDF", state: "done" },
    { id: "md", label: "全文 MD", state: "current" },
    { id: "wiki", label: "Wiki 页", state: "pending" },
  ],
  sections: [
    {
      id: "info",
      title: "信息",
      fields: [
        { label: "作者", value: "Wang et al." },
        { label: "期刊", value: "Acta Astronautica" },
        { label: "年份", value: "2023" },
      ],
    },
    { id: "abstract", title: "摘要", text: "公开摘要提到升阻比损失。全文还没有解析成可定位的行。" },
  ],
}

const DEMO_SURVEY: ResearchSurveyBody = {
  statusLabel: "进行中",
  updatedLabel: "2026-12-04",
  cites: DEMO_CITES,
  sections: [
    {
      id: "question",
      title: "研究问题",
      level: 1,
      paragraphs: [
        "前缘钝化能降热，但会损失升阻比。下面两处数字都回到解析稿的行。",
      ],
    },
    {
      id: "heat",
      title: "热流",
      level: 1,
      paragraphs: [
        "马赫 6 下，半径从 0.5 mm 增至 3.0 mm，驻点峰值热流下降约 38%–45% [[cite:heat]]。",
      ],
    },
    {
      id: "ld",
      title: "升阻比",
      level: 1,
      paragraphs: [
        "另一篇目前只有摘要，升阻比损失还不能对到具体行 [[cite:wang]]。",
      ],
    },
  ],
  references: [
    {
      id: "ref-heat",
      title: "Waverider leading-edge heating",
      meta: "Zhang, Li · AIAA Journal · 2021",
      state: "in-library",
      address: "werden:paper/tab-paper",
    },
    {
      id: "ref-wang",
      title: "Blunted waveriders at Mach 6",
      meta: "Wang et al. · Acta Astronautica · 2023",
      state: "in-library",
      note: "全文尚未解析。",
      address: "werden:paper/paper-blunted",
    },
    {
      id: "ref-chen",
      title: "Infrared thermography in hypersonic tunnels",
      meta: "Chen, Zhou · 2019",
      state: "missing",
      note: "题录缺 DOI，暂时不能打开资料卡。",
    },
  ],
}

const DEMO_MANUSCRIPT: ResearchManuscriptBody = {
  cites: DEMO_CITES,
  venueName: "AIAA Journal",
  storyline:
    "先用已读文献把热流下降和升阻比损失放在同一段里 [[cite:heat]]，再决定风洞对照要测哪几个半径。",
  candidates: [
    {
      id: "aiaa",
      name: "AIAA Journal",
      publisher: "AIAA",
      issn: "0001-1452",
      matchScore: 86,
      reasons: ["同题的热流实验多发在这里。"],
      reviewCycle: "约 4 个月",
      cover: "missing",
    },
    {
      id: "acta",
      name: "Acta Astronautica",
      publisher: "Elsevier",
      matchScore: 71,
      reasons: ["乘波体总体设计的文章更常见。"],
      cover: "missing",
    },
  ],
  sections: [
    {
      id: "intro",
      title: "引言",
      level: 1,
      paragraphs: [
        "前缘钝化的热流收益已经有行级出处 [[cite:heat]]。这一节只陈述要比较的量。",
      ],
    },
    {
      id: "method",
      title: "方法",
      level: 1,
      paragraphs: ["对照 0.5 mm 与 3.0 mm 两组前缘，马赫 6，同一迎角。"],
    },
  ],
}

const DEMO_IDEA: ResearchIdeaBody = {
  overall: 7.25,
  reason:
    "热流下降有第 8 行原文，升阻比损失还只有摘要，所以证据度低于重要性和新颖性。可行性按现有风洞能做来打。",
  content:
    "猜想：把前缘半径限制在 1.5 mm 以内，可以保住大部分升阻比，同时把驻点热流降到可接受的区间 [[cite:heat]]。",
  cites: DEMO_CITES,
  scores: [
    { key: "importance", label: "重要性", hint: "这个问题值不值得做", value: 8 },
    { key: "originality", label: "新颖性", hint: "与已有工作的差别", value: 7 },
    { key: "difficulty", label: "可行性", hint: "可执行性与所需资源（10 = 最好做）", value: 8 },
    { key: "evidence", label: "证据度", hint: "现有支撑有多硬", value: 6 },
  ],
}

const DEMO_EXPERIMENT: ResearchExperimentBody = {
  cites: DEMO_CITES,
  plan: "为什么做：核对 [[cite:heat]] 的热流区间。怎么做：马赫 6，两组半径。停的标准：两组斯坦顿数曲线都记下。",
  processNote: "没有接入设备。下面是已经记下的过程，不是实时监控。",
  records: [
    { id: "rec-1", time: "09:12", title: "模型安装", detail: "0.5 mm 前缘已装上，等待吹风。" },
    { id: "rec-2", time: "09:40", title: "第一组吹风", detail: "马赫 6，记录驻点热流。" },
  ],
  result: "0.5 mm 与 3.0 mm 的热流差和文献第 8 行同一方向。曲线见关联图表，原始读数见关联数据集。",
  links: [
    {
      id: "link-chart",
      title: "驻点热流随半径",
      kind: "chart",
      address: "werden:chart/chart-heat",
      note: "演示预览，不是绘图引擎的渲染产物。",
    },
    {
      id: "link-chart-plan",
      title: "升阻比曲线",
      kind: "chart",
      address: "werden:chart/chart-ld",
      note: "尚未渲染。",
    },
    {
      id: "link-chart-fail",
      title: "误差带",
      kind: "chart",
      address: "werden:chart/chart-error",
      note: "渲染失败。",
    },
    {
      id: "link-data",
      title: "两组工况读数",
      kind: "dataset",
      address: "werden:dataset/dataset-runs",
    },
  ],
}

export const DEMO_NODE_TAB_ID: Record<string, string> = {
  "node-survey": "tab-survey",
  "node-idea": "tab-idea",
  "node-experiment": "tab-experiment",
  "node-manuscript": "tab-manuscript",
}

export function libraryPaperTab(paper: ResearchPaper): ResearchDetailTab | undefined {
  if (paper.id === "paper-heating") return DEMO_DETAIL_TABS.find((tab) => tab.id === "tab-paper")
  if (paper.id === "paper-blunted") return DEMO_DETAIL_TABS.find((tab) => tab.id === "tab-blunted")
  return undefined
}

export const DEMO_DETAIL_TABS: ResearchDetailTab[] = [
  {
    id: "tab-survey",
    kind: "survey",
    address: "werden:survey/tab-survey",
    version: 2,
    title: "乘波体前缘钝化气动热与升阻比权衡调研综述",
    sourceLabel: "调研报告 v2 · 2 处已核实原文 + 1 处仅摘要级证据",
    outline: ["研究问题", "主流钝化构型对照", "前缘半径定义分歧", "下一步实验建议"],
    paragraphs: [
      "在马赫 6 高超声速流场下，前缘钝化半径从 0.5 mm 增至 3.0 mm 可使驻点峰值热流下降约 38%–45%，但整机升阻比同步损失约 11%–16%。",
      "交叉核对已入库文献发现：Zhang & Li (2021) 按前缘局部曲率半径无量纲化，而 Wang et al. (2023) 按机身基准长度折算，不能直接做线性差值。",
      "红外热像标定流程（Chen & Zhou, 2019）目前仅获取到公开摘要，采样频率细节需补齐全文 PDF 后再写入正式实验方案。",
    ],
    comparisons: [
      {
        id: "cmp-1",
        claim: "前缘钝化半径从 0.5 mm 增至 3.0 mm 时，马赫 6 驻点峰值热流下降约 38%–45%。",
        anchorId: "anc-1",
        paperTitle: "Waverider leading-edge heating (AIAA J., 2021)",
        page: 4,
        precision: "block",
        state: "verified",
        quote: "Increasing the leading-edge bluntness radius from 0.5 mm to 3.0 mm at Mach 6 reduces peak stagnation-point heat flux by 38% to 45% across the tested Reynolds sweep.",
      },
      {
        id: "cmp-2",
        claim: "钝化带来的激波脱体效应导致总压恢复下降，升阻比相较锐前缘基准损失 11%–16%。",
        anchorId: "anc-2",
        paperTitle: "Blunted waveriders at Mach 6 (Acta Astronaut., 2023)",
        page: 7,
        precision: "page",
        state: "verified",
        quote: "Bow-shock detachment induced by leading-edge blunting incurs an 11%–16% lift-to-drag ratio penalty relative to the sharp-leading-edge baseline.",
      },
      {
        id: "cmp-3",
        claim: "风洞红外测温采样率标称为 200 Hz（仅来自公开摘要，待获取全文核实传感器响应时间）。",
        anchorId: "anc-3",
        paperTitle: "Infrared thermography in hypersonic tunnels (Exp. Fluids, 2019)",
        precision: "text-only",
        state: "abstract_only",
        quote: "Abstract: Surface heat-flux histories are reconstructed via 200 Hz infrared thermography in a Mach 6 blowdown tunnel.",
      },
    ],
    anchors: [
      {
        id: "anc-1",
        label: "驻点热流随钝化半径衰减区间",
        page: 4,
        precision: "block",
        state: "verified",
        parseEngine: "mineru",
        quote: "Increasing the leading-edge bluntness radius from 0.5 mm to 3.0 mm at Mach 6 reduces peak stagnation-point heat flux by 38% to 45%.",
      },
      {
        id: "anc-2",
        label: "激波脱体与升阻比损失对照",
        page: 7,
        precision: "page",
        state: "verified",
        parseEngine: "pdfjs",
        quote: "Bow-shock detachment induced by leading-edge blunting incurs an 11%–16% lift-to-drag ratio penalty.",
      },
      {
        id: "anc-3",
        label: "红外热像采样率（仅公开摘要）",
        precision: "text-only",
        state: "abstract_only",
        parseEngine: "abstract",
        quote: "Abstract: Surface heat-flux histories are reconstructed via 200 Hz infrared thermography.",
      },
    ],
    citation: "乘波体前缘钝化气动热与升阻比权衡调研综述 (v2)，含 3 条可回溯 SourceAnchor。",
    survey: DEMO_SURVEY,
  },
  {
    id: "tab-paper",
    kind: "paper",
    address: "werden:paper/tab-paper",
    title: "Waverider leading-edge heating",
    sourceLabel: "AIAA Journal, 2021 · MinerU 版面精排 · 第 4 页",
    outline: ["摘要", "实验矩阵", "热流曲线", "误差带"],
    paragraphs: [
      "本文在马赫 6 暂冲式高超声速风洞中系统测量了乘波体前缘不同局部曲率半径下的驻点热流分布。",
      "第 4 页图 3 给出 0.5 mm 至 3.0 mm 四组前缘构型的无量纲斯坦顿数曲线，是本课题热防护权衡的核心定量依据。",
    ],
    anchors: [
      {
        id: "anc-p4",
        label: "第 4 页 图 3 · 斯坦顿数与热流曲线",
        page: 4,
        precision: "block",
        state: "verified",
        parseEngine: "mineru",
        quote: "Figure 3: Nondimensional Stanton number distribution along the stagnation line for r = 0.5, 1.0, 2.0, and 3.0 mm.",
      },
    ],
    citation: "Zhang, Li. Waverider leading-edge heating. AIAA Journal, 2021.",
    paper: DEMO_PAPER_CARD,
  },
  {
    id: "tab-blunted",
    kind: "paper",
    address: "werden:paper/paper-blunted",
    title: "Blunted waveriders at Mach 6",
    sourceLabel: "Wang et al. · Acta Astronautica · 2023",
    citation: "Wang et al. Blunted waveriders at Mach 6. Acta Astronautica, 2023.",
    paper: DEMO_BLUNTED_CARD,
  },
  {
    id: "tab-idea",
    kind: "idea",
    address: "werden:idea/node-idea",
    title: "小半径钝化猜想",
    idea: DEMO_IDEA,
  },
  {
    id: "tab-experiment",
    kind: "experiment",
    address: "werden:experiment/node-experiment",
    title: "马赫 6 风洞对照",
    experiment: DEMO_EXPERIMENT,
  },
  {
    id: "tab-manuscript",
    kind: "manuscript",
    address: "werden:manuscript/node-manuscript",
    title: "前缘钝化对照论文",
    manuscript: DEMO_MANUSCRIPT,
  },
  {
    id: "tab-chart",
    kind: "chart",
    address: "werden:chart/chart-heat",
    title: "驻点热流随半径",
    chart: {
      status: "ready",
      caption: "四组前缘半径的驻点热流相对值。演示预览，不是绘图引擎的渲染产物。",
      statusDetail: "文献仓里 ready 才取渲染图。这里用演示数列代替，避免把未渲染画成已完成。",
      series: [
        { label: "0.5", value: 100 },
        { label: "1.0", value: 82 },
        { label: "2.0", value: 68 },
        { label: "3.0", value: 58 },
      ],
    },
  },
  {
    id: "tab-chart-plan",
    kind: "chart",
    address: "werden:chart/chart-ld",
    title: "升阻比曲线",
    chart: {
      status: "planning",
      caption: "升阻比随前缘半径的变化还没有画出来。",
      statusDetail: "规划中。没有渲染结果，不能当成已经画好的图。",
    },
  },
  {
    id: "tab-chart-fail",
    kind: "chart",
    address: "werden:chart/chart-error",
    title: "误差带",
    chart: {
      status: "failed",
      caption: "误差带这次没有画成。",
      statusDetail: "渲染失败。下面没有图，也不拿旧图顶上。",
    },
  },
  {
    id: "tab-dataset",
    kind: "dataset",
    address: "werden:dataset/dataset-runs",
    title: "两组工况读数",
    dataset: {
      totalRows: 2,
      previewLimit: 100,
      fields: [
        { name: "radius_mm", type: "number", note: "前缘半径" },
        { name: "mach", type: "number" },
        { name: "heat_flux", type: "number", note: "相对 0.5 mm" },
      ],
      rows: [
        ["radius_mm", "mach", "heat_flux"],
        ["0.5", "6", "100"],
        ["3.0", "6", "58"],
      ],
    },
  },
]

export const DEMO_DOSSIER_METRICS: ResearchDossierMetrics = {
  isDemoSample: true,
  papersCount: 18,
  parsedPapersCount: 14,
  deliverablesCount: 6,
  anchors: {
    verified: 42,
    stale: 2,
    abstractOnly: 5,
    unverified: 0,
  },
  totalTokens: 284_500,
  totalSessions: 9,
  activityDays: [
    { date: "11-27", runs: 2, verifiedCitations: 4 },
    { date: "11-28", runs: 5, verifiedCitations: 9 },
    { date: "11-29", runs: 1, verifiedCitations: 2 },
    { date: "11-30", runs: 0, verifiedCitations: 0 },
    { date: "12-01", runs: 4, verifiedCitations: 7 },
    { date: "12-02", runs: 6, verifiedCitations: 11 },
    { date: "12-03", runs: 3, verifiedCitations: 4 },
    { date: "12-04", runs: 5, verifiedCitations: 5 },
  ],
  agentUsage: [
    { agentId: "werden-supervisor", name: "小准 · 课题总控", runs: 11, tokens: 96_000, tone: 1 },
    { agentId: "werden-literature", name: "文献情报分身", runs: 9, tokens: 128_500, tone: 2 },
    { agentId: "werden-experiment", name: "实验设计分身", runs: 6, tokens: 60_000, tone: 4 },
  ],
}

/** 演示：单一全局数据仓 `<UserScienceRoot>` 目录结构。 */
export const DEMO_WORKSPACE_ENTRIES: ResearchWorkspaceEntry[] = [
  { path: "topics", kind: "folder" },
  { path: "topics/hypersonic-waverider", kind: "folder", topicId: "topic-aero" },
  {
    path: "topics/hypersonic-waverider/survey-report.md",
    kind: "file",
    topicId: "topic-aero",
    preview: "# 乘波体前缘钝化气动热与升阻比权衡调研综述\n\n前缘钝化半径增至 3.0 mm 时峰值热流下降 38%–45% [[cite:anc-1]]，升阻比损失 11%–16% [[cite:anc-2]]。",
  },
  {
    path: "topics/hypersonic-waverider/experiment-matrix.md",
    kind: "file",
    topicId: "topic-aero",
    preview: "# 马赫 6 风洞对照工况矩阵\n\n对照锐前缘与 r = 1.5 mm / 3.0 mm 三组模型。",
  },
  {
    path: "topics/hypersonic-waverider/leading-edge.py",
    kind: "file",
    topicId: "topic-aero",
    preview: "def heat_flux(radius_mm: float) -> float:",
  },
  {
    path: "topics/hypersonic-waverider/schematic.svg",
    kind: "file",
    topicId: "topic-aero",
    preview: "前缘示意图",
  },
  {
    path: "topics/hypersonic-waverider/heating.html",
    kind: "file",
    topicId: "topic-aero",
    preview: "热流笔记",
  },
  {
    path: "topics/hypersonic-waverider/cases.csv",
    kind: "file",
    topicId: "topic-aero",
    preview: "工况,半径 mm",
  },
  {
    path: "topics/hypersonic-waverider/matrix.xlsx",
    kind: "file",
    topicId: "topic-aero",
    preview: "工况矩阵",
  },
  {
    path: "topics/hypersonic-waverider/legacy.xls",
    kind: "file",
    topicId: "topic-aero",
    preview: "旧版表格",
  },
  {
    path: "topics/hypersonic-waverider/brief.pdf",
    kind: "file",
    topicId: "topic-aero",
    preview: "PDF 摘要",
  },
  {
    path: "topics/hypersonic-waverider/slides.pptx",
    kind: "file",
    topicId: "topic-aero",
    preview: "幻灯片",
  },
  {
    path: "topics/hypersonic-waverider/archive.bin",
    kind: "file",
    topicId: "topic-aero",
    preview: "二进制",
  },
  { path: "library", kind: "folder" },
  {
    path: "library/papers/paper-heating/paper.json",
    kind: "file",
    preview: "{ \"title\": \"Waverider leading-edge heating\", \"parseEngine\": \"mineru\" }",
  },
  {
    path: "library/materials/mat-table-1/card.json",
    kind: "file",
    topicId: "topic-aero",
    preview: "{ \"kind\": \"table\", \"page\": 3 }",
  },
  { path: ".werden", kind: "folder" },
]

export const DEMO_WORKSPACE_DEGRADED = "未接通 · 演示目录。真实文件列表要等科研服务接上。"

export const DEMO_DOSSIER_HEADLINE = "在做临近空间飞行器的气动与热防护，想把每句判断都对回原文。"

export const DEMO_DOSSIER_INTERESTS = ["乘波体前缘", "热流测量", "带出处的写作"]

export const DEMO_LINK_SURVEY = "werden:survey/tab-survey"
export const DEMO_LINK_PAPER = "werden:paper/tab-paper"

export const DEMO_TEXT_MATERIALS: ResearchTextMaterialEntry[] = [
  {
    entryId: "demo-text-1",
    paperId: "paper-heating",
    paperTitle: "Waverider leading-edge heating",
    year: 2021,
    parseId: "demo-parse",
    sentenceId: "demo-sent-paper-heating-0",
    documentChecksum: "a4f9d8c12e7b44f2a8901234567890abcdef1234",
    originalText: "Increasing the leading-edge bluntness radius from 0.5 mm to 3.0 mm at Mach 6 reduces peak stagnation-point heat flux by 38% to 45% across the tested Reynolds sweep.",
    zhTranslation: "在马赫 6 来流与测试雷诺数范围内，将前缘钝化半径从 0.5 mm 增至 3.0 mm 可使驻点峰值热流降低 38%–45%。",
    sectionTag: "Results",
    intentTag: "实验涨点归因",
    topicTags: ["前缘钝化", "驻点热流", "Mach 6"],
    page: 4,
    charStart: 0,
    charEnd: 168,
    rects: null,
    provenanceStatus: "live",
    createdAt: 1733500000000,
    updatedAt: 1733500000000,
  },
  {
    entryId: "demo-text-2",
    paperId: "paper-survey-aero",
    paperTitle: "A survey on hypersonic waverider leading-edge aerothermodynamics",
    year: 2025,
    parseId: "demo-parse",
    sentenceId: "demo-sent-paper-survey-aero-0",
    documentChecksum: "b7c2e19a33d08e5177c2109876543210fedcba98",
    originalText: "Passive leading-edge blunting remains the primary engineering trade-off between thermal survival and cruise lift-to-drag efficiency.",
    zhTranslation: "被动前缘钝化仍是平衡热防护生存能力与巡航升阻比效率的首要工程折中方案。",
    sectionTag: "Introduction",
    intentTag: "背景立意",
    topicTags: ["乘波体综述", "热气动权衡"],
    page: 2,
    charStart: 0,
    charEnd: 132,
    rects: null,
    provenanceStatus: "live",
    createdAt: 1733500000000,
    updatedAt: 1733500000000,
  },
]

export const DEMO_EXPERIMENTS: ResearchExperimentEntry[] = [
  {
    entryId: "demo-exp-1",
    paperId: "paper-heating",
    paperTitle: "Waverider leading-edge heating",
    parseId: "demo-parse",
    sentenceId: "demo-sent-paper-heating-0",
    sentenceQuote: "Increasing the leading-edge bluntness radius from 0.5 mm to 3.0 mm at Mach 6 reduces peak stagnation-point heat flux by 38% to 45% across the tested Reynolds sweep.",
    page: 4,
    documentChecksum: "a4f9d8c12e7b44f2a8901234567890abcdef1234",
    provenanceStatus: "live",
    publishedYm: "2021-06",
    updatedAt: 1733500000000,
    taskDomain: "高超声速气动热",
    methodName: "BLE-2mm",
    dataset: "Mach 6 Blowdown Tunnel",
    setting: "R=2.0 mm, α=4°",
    metrics: [
      { metricName: "Peak qw", value: 1.82, unit: "MW/m2", direction: "lower_better" },
      { metricName: "L/D", value: 4.35, direction: "higher_better" },
    ],
    tags: ["钝化构型", "风洞基准"],
    conclusionZh: "R=2.0 mm 钝化前缘在 Mach 6 风洞工况下将驻点热流降至 1.82 MW/m2，同时保留 4.35 升阻比。",
    topicIds: ["topic-aero"],
  },
  {
    entryId: "demo-exp-2",
    paperId: "paper-blunted",
    paperTitle: "Blunted waveriders at Mach 6",
    parseId: "demo-parse",
    sentenceId: "demo-sent-paper-blunted-0",
    sentenceQuote: "Sharp leading-edge baseline reaches L/D of 5.0 with higher stagnation thermal load.",
    page: 7,
    documentChecksum: "c8d1f02b44e19a6288d3210987654321abcdef01",
    provenanceStatus: "live",
    publishedYm: "2023-09",
    updatedAt: 1733500000000,
    taskDomain: "高超声速气动热",
    methodName: "SLE-Baseline",
    dataset: "Mach 6 Blowdown Tunnel",
    setting: "Sharp, α=4°",
    metrics: [
      { metricName: "Peak qw", value: 3.1, unit: "MW/m2", direction: "lower_better" },
      { metricName: "L/D", value: 5.0, direction: "higher_better" },
    ],
    tags: ["锐前缘对照"],
    conclusionZh: "锐前缘基准取得 5.0 升阻比，但峰值驻点热流高达 3.1 MW/m2。",
    topicIds: ["topic-aero"],
  },
]
