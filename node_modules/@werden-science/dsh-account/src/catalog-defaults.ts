import type {
  AccountModelCatalogItem,
  AccountModelFamily,
  AccountWireProtocol,
} from '@werden-science/dsh-contracts'

const STANDARD_EFFORTS = [
  { id: 'low', name: '低', description: '快速响应，适合轻量检索与整理' },
  { id: 'medium', name: '中', description: '均衡深度与速度' },
  { id: 'high', name: '高', description: '深度推理，适合数学证明与复杂科研分析' },
] as const

const DEEPSEEK_TOU_WINDOWS = [
  { start: '09:00', end: '12:00' },
  { start: '14:00', end: '18:00' },
] as const

/**
 * Canonical 7-family model catalog blueprint aligned with multi-relay aggregation
 * (including CoreCode and official direct APIs). At runtime, `/api/v1/models` from the
 * configured Werden Cloud control plane is authoritative and overrides these defaults.
 */
export const DEFAULT_CLOUD_MODEL_CATALOG: readonly AccountModelCatalogItem[] = Object.freeze([
  // ── Anthropic Claude ───────────────────────────────────────────────────────
  {
    id: 'claude-opus-5-5',
    family: 'claude',
    name: 'Claude Opus 5.5',
    description: '旗舰研究与写作模型，支持高命中 Prompt Cache、深度思考与多模态读图。',
    wireProtocol: 'anthropic-messages',
    cacheSupport: 'explicit-breakpoints',
    contextWindow: 1_000_000,
    maxTokens: 64_000,
    inputModalities: ['text', 'image'],
    reasoning: { efforts: STANDARD_EFFORTS, defaultEffort: 'high' },
    pricing: {
      kind: 'token_flat',
      inputPer1mYuan: 29.2,
      cacheReadPer1mYuan: 1.46,
      cacheWritePer1mYuan: 36.5,
      outputPer1mYuan: 146,
    },
    badge: { text: { zh: '旗舰', en: 'Flagship' }, tone: 'info' },
  },
  {
    id: 'claude-sonnet-5-5',
    family: 'claude',
    name: 'Claude Sonnet 5.5',
    description: '均衡主力科研 Agent 模型，兼顾工具调用稳定性、长文精读与多模态图表分析。',
    wireProtocol: 'anthropic-messages',
    cacheSupport: 'explicit-breakpoints',
    contextWindow: 1_000_000,
    maxTokens: 64_000,
    inputModalities: ['text', 'image'],
    reasoning: { efforts: STANDARD_EFFORTS, defaultEffort: 'medium' },
    pricing: {
      kind: 'token_flat',
      inputPer1mYuan: 14.6,
      cacheReadPer1mYuan: 0.73,
      cacheWritePer1mYuan: 18.25,
      outputPer1mYuan: 73,
    },
    badge: { text: { zh: '推荐', en: 'Recommended' }, tone: 'success' },
  },
  {
    id: 'claude-haiku-5-5',
    family: 'claude',
    name: 'Claude Haiku 5.5',
    description: '高速轻量模型，适合文献筛选、元数据归纳与批量预处理。',
    wireProtocol: 'anthropic-messages',
    cacheSupport: 'explicit-breakpoints',
    contextWindow: 200_000,
    maxTokens: 16_384,
    inputModalities: ['text', 'image'],
    pricing: {
      kind: 'token_flat',
      inputPer1mYuan: 7.3,
      cacheReadPer1mYuan: 0.73,
      cacheWritePer1mYuan: 9.125,
      outputPer1mYuan: 36.5,
    },
  },
  // ── OpenAI GPT ─────────────────────────────────────────────────────────────
  {
    id: 'gpt-6.2-sol',
    family: 'openai',
    name: 'GPT-6.2 Sol',
    description: '高阶数理推演与代码实验模型，经 OpenAI Responses 协议原生传输推理强度。',
    wireProtocol: 'openai-responses',
    cacheSupport: 'automatic',
    contextWindow: 400_000,
    maxTokens: 128_000,
    inputModalities: ['text', 'image'],
    reasoning: { efforts: STANDARD_EFFORTS, defaultEffort: 'high' },
    pricing: {
      kind: 'token_flat',
      inputPer1mYuan: 18,
      cacheReadPer1mYuan: 1.8,
      outputPer1mYuan: 72,
    },
    badge: { text: { zh: '推理强', en: 'Reasoning' }, tone: 'info' },
  },
  {
    id: 'gpt-6.1-sol',
    family: 'openai',
    name: 'GPT-6.1 Sol',
    description: '全能工程与科研主力模型，实测缓存命中高，适合长程实验迭代。',
    wireProtocol: 'openai-responses',
    cacheSupport: 'automatic',
    contextWindow: 400_000,
    maxTokens: 128_000,
    inputModalities: ['text', 'image'],
    reasoning: { efforts: STANDARD_EFFORTS, defaultEffort: 'medium' },
    pricing: {
      kind: 'token_flat',
      inputPer1mYuan: 12,
      cacheReadPer1mYuan: 1.2,
      outputPer1mYuan: 48,
    },
  },
  {
    id: 'gpt-6.1-terra',
    family: 'openai',
    name: 'GPT-6.1 Terra',
    description: '低延迟高性价比 GPT 线路，适合高频文献问答与脚本调试。',
    wireProtocol: 'openai-responses',
    cacheSupport: 'automatic',
    contextWindow: 400_000,
    maxTokens: 64_000,
    inputModalities: ['text', 'image'],
    pricing: {
      kind: 'token_flat',
      inputPer1mYuan: 5,
      cacheReadPer1mYuan: 0.5,
      outputPer1mYuan: 20,
    },
  },
  // ── Google Gemini ──────────────────────────────────────────────────────────
  {
    id: 'gemini-4-neon',
    family: 'gemini',
    name: 'Gemini 4 Neon',
    description: '超长上下文与多模态图表理解旗舰，适合整篇 PDF 综述与跨文献对照。',
    wireProtocol: 'openai-chat',
    cacheSupport: 'automatic',
    contextWindow: 1_000_000,
    maxTokens: 65_536,
    inputModalities: ['text', 'image'],
    reasoning: { efforts: STANDARD_EFFORTS, defaultEffort: 'high' },
    pricing: {
      kind: 'token_context_tiered',
      thresholdTokens: 200_000,
      base: { inputPer1mYuan: 14, cacheReadPer1mYuan: 1.4, outputPer1mYuan: 70 },
      longContext: { inputPer1mYuan: 28, cacheReadPer1mYuan: 2.8, outputPer1mYuan: 105 },
    },
  },
  {
    id: 'gemini-3.8-flash',
    family: 'gemini',
    name: 'Gemini 3.8 Flash',
    description: '快速多模态视觉与批量摘要模型。',
    wireProtocol: 'openai-chat',
    cacheSupport: 'automatic',
    contextWindow: 1_000_000,
    maxTokens: 65_536,
    inputModalities: ['text', 'image'],
    pricing: {
      kind: 'token_flat',
      inputPer1mYuan: 3.5,
      cacheReadPer1mYuan: 0.35,
      outputPer1mYuan: 18,
    },
  },
  // ── DeepSeek (Official Native TOU) ─────────────────────────────────────────
  {
    id: 'deepseek-chat',
    family: 'deepseek',
    name: 'DeepSeek-Chat',
    description: '1M 上下文高性价比主力模型，支持图片输入；遵循 DeepSeek 官方峰谷计价（闲时半价）。',
    wireProtocol: 'openai-chat',
    cacheSupport: 'automatic',
    contextWindow: 1_048_576,
    maxTokens: 393_216,
    inputModalities: ['text', 'image'],
    reasoning: { efforts: STANDARD_EFFORTS, defaultEffort: 'medium' },
    pricing: {
      kind: 'token_tou',
      peak: { inputPer1mYuan: 2, cacheReadPer1mYuan: 0.04, outputPer1mYuan: 8 },
      offPeakDiscount: 0.5,
      timezone: 'Asia/Shanghai',
      peakWindows: DEEPSEEK_TOU_WINDOWS,
      providerNote: 'DeepSeek 官方峰谷价：工作日北京时间 09:00–12:00、14:00–18:00 为标准价，其余时段及周末/节假日为官方 5 折。',
    },
    badge: { text: { zh: '高性价比', en: 'Value' }, tone: 'success' },
  },
  {
    id: 'deepseek-reasoner',
    family: 'deepseek',
    name: 'DeepSeek-Reasoner',
    description: '1M 上下文深度推理旗舰，纯文本输入，适合复杂理论推演与长文审稿。',
    wireProtocol: 'openai-chat',
    cacheSupport: 'automatic',
    contextWindow: 1_048_576,
    maxTokens: 393_216,
    inputModalities: ['text'],
    reasoning: { efforts: STANDARD_EFFORTS, defaultEffort: 'high' },
    pricing: {
      kind: 'token_tou',
      peak: { inputPer1mYuan: 9, cacheReadPer1mYuan: 0.3, outputPer1mYuan: 27 },
      offPeakDiscount: 0.5,
      timezone: 'Asia/Shanghai',
      peakWindows: DEEPSEEK_TOU_WINDOWS,
      providerNote: 'DeepSeek 官方峰谷价：工作日北京时间 09:00–12:00、14:00–18:00 为标准价，其余时段及周末/节假日为官方 5 折。',
    },
  },
  // ── Zhipu GLM ──────────────────────────────────────────────────────────────
  {
    id: 'glm-5.3',
    family: 'glm',
    name: 'GLM-5.3',
    description: '智谱官方旗舰模型，中文学术表达自然、长文本性价比突出。',
    wireProtocol: 'openai-chat',
    cacheSupport: 'automatic',
    contextWindow: 256_000,
    maxTokens: 64_000,
    inputModalities: ['text', 'image'],
    pricing: {
      kind: 'token_flat',
      inputPer1mYuan: 4,
      cacheReadPer1mYuan: 0.4,
      outputPer1mYuan: 16,
    },
  },
  // ── xAI Grok ───────────────────────────────────────────────────────────────
  {
    id: 'grok-4.7',
    family: 'grok',
    name: 'Grok 4.7',
    description: '跨视角审稿与开放假设探索模型。',
    wireProtocol: 'openai-chat',
    cacheSupport: 'automatic',
    contextWindow: 256_000,
    maxTokens: 64_000,
    inputModalities: ['text', 'image'],
    pricing: {
      kind: 'token_flat',
      inputPer1mYuan: 20,
      cacheReadPer1mYuan: 5,
      outputPer1mYuan: 95,
    },
  },
  // ── MiniMax ────────────────────────────────────────────────────────────────
  {
    id: 'MiniMax-M4',
    family: 'minimax',
    name: 'MiniMax-M4',
    description: '长文本低成本模型，适合大批量论文初筛与结构化抽取。',
    wireProtocol: 'openai-chat',
    cacheSupport: 'automatic',
    contextWindow: 512_000,
    maxTokens: 64_000,
    inputModalities: ['text'],
    pricing: {
      kind: 'token_flat',
      inputPer1mYuan: 3,
      cacheReadPer1mYuan: 0.3,
      outputPer1mYuan: 12,
    },
  },
  {
    id: 'MiniMax-M3',
    family: 'minimax',
    name: 'MiniMax-M3',
    description: '超长上下文模型，输入超过 512k token 时触发长上下文阶梯单价。',
    wireProtocol: 'openai-chat',
    cacheSupport: 'automatic',
    contextWindow: 1_000_000,
    maxTokens: 64_000,
    inputModalities: ['text'],
    pricing: {
      kind: 'token_context_tiered',
      thresholdTokens: 512_000,
      base: { inputPer1mYuan: 2, cacheReadPer1mYuan: 0.2, outputPer1mYuan: 8 },
      longContext: { inputPer1mYuan: 4, cacheReadPer1mYuan: 0.4, outputPer1mYuan: 16 },
    },
  },
])

export function inferWireProtocolForModel(
  modelId: string,
  catalog: readonly AccountModelCatalogItem[] = DEFAULT_CLOUD_MODEL_CATALOG,
): AccountWireProtocol {
  const hit = catalog.find(item => item.id === modelId)
  if (hit) return hit.wireProtocol
  const lower = modelId.toLowerCase()
  if (lower.startsWith('claude-')) return 'anthropic-messages'
  if (/^(?:gpt-|o[1-9]|codex-)/.test(lower)) return 'openai-responses'
  return 'openai-chat'
}

export function inferFamilyForModel(modelId: string): AccountModelFamily {
  const lower = modelId.toLowerCase()
  if (lower.startsWith('claude-')) return 'claude'
  if (/^(?:gpt-|o[1-9]|codex-)/.test(lower)) return 'openai'
  if (lower.startsWith('gemini-')) return 'gemini'
  if (lower.startsWith('deepseek-')) return 'deepseek'
  if (lower.startsWith('glm-')) return 'glm'
  if (lower.startsWith('grok-')) return 'grok'
  if (lower.startsWith('minimax-')) return 'minimax'
  return 'other'
}
