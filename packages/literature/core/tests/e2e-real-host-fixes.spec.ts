import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseDshPiAiProvidersYaml } from '../src/dsh-custom-providers.ts'
import { maxPdf, ParseError } from '../src/fulltext.ts'
import { stripOcrDescenderSubTags } from '../src/mineru.ts'
import { resolveGlobalResearchLlm, resolveLiteratureLlmConfig } from '../src/llm-config.ts'
import { extractPdfFrontmatter } from '../src/paper-importer.ts'
import { parsePdf } from '../src/parse-tools.ts'
import { curatePaperTextMaterials } from '../src/text-curator.ts'

it('reads enabled multimodal providers from the lab JSON profile patch', () => {
  const provider = { baseURL: 'https://example.org/v1/', apiKeyEnv: 'MODEL_KEY', models: [{ id: 'group/model', input: ['text', 'image'] }] }
  const row = { id: 'llm-pi-ai', config: { providers: { relay: provider } } }
  expect(parseDshPiAiProvidersYaml(JSON.stringify([{ ...row, disabled: true }, row]))).toEqual([{
    id: 'relay', baseURL: 'https://example.org/v1', api: 'openai-completions', apiKeyEnv: 'MODEL_KEY',
    models: [{ id: 'group/model', supportsVision: true }],
  }])
  expect(parseDshPiAiProvidersYaml('[broken')).toEqual([])
})

function makeMinimalPdf(textLines: readonly string[]): Buffer {
  const stream = textLines
    .map((line, idx) => `BT /F1 12 Tf 60 ${760 - idx * 24} Td (${line.replace(/[()\\]/g, ' ')}) Tj ET`)
    .join('\n')
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  for (let i = 0; i < objs.length; i++) {
    offsets.push(pdf.length)
    pdf += `${i + 1} 0 obj\n${objs[i]}\nendobj\n`
  }
  const xref = pdf.length
  pdf +=
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf)
}

describe('E2E real-host literature fixes', () => {
  const isolatedEnvKeys = [
    'DSH_HOME',
    'VISION_API_KEY',
    'VISION_API_BASE',
    'VISION_BASE_URL',
    'WERDEN_LLM_API_KEY',
    'DEEPSEEK_API_KEY',
    'DEEPSEEK_API_BASE',
    'DEEPSEEK_BASE_URL',
    'OPENAI_API_KEY',
    'OPENAI_API_BASE',
    'OPENAI_BASE_URL',
    'ANTHROPIC_API_KEY',
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'OPENROUTER_API_KEY',
    'DASHSCOPE_API_KEY',
    'ZHIPU_API_KEY',
    'SILICONFLOW_API_KEY',
  ] as const
  const savedEnv = new Map<string, string | undefined>()
  const tempDirs: string[] = []

  beforeEach(() => {
    for (const key of isolatedEnvKeys) {
      savedEnv.set(key, process.env[key])
      delete process.env[key]
    }
  })

  afterEach(() => {
    for (const key of isolatedEnvKeys) {
      const prev = savedEnv.get(key)
      if (prev === undefined) delete process.env[key]
      else process.env[key] = prev
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
    }
  })

  it('discovers custom llm-pi-ai gateway (e.g. relay) from DSH_HOME/settings.yaml for vision & text LLM calls', async () => {
    const dshHome = mkdtempSync(join(tmpdir(), 'werden-dsh-home-'))
    tempDirs.push(dshHome)
    writeFileSync(
      join(dshHome, 'settings.yaml'),
      [
        'llm-pi-ai:',
        '  providers:',
        '    relay:',
        '      displayName: Relay',
        '      apiKeyEnv: TEST_CUSTOM_GATEWAY_KEY',
        '      api: openai-completions',
        '      baseURL: https://gateway.example/v1',
        '      models:',
        '        - id: workbuddy/minimax-m4',
        '          name: MiniMax-M4',
        '          input: [text, image]',
        '    relay-anthropic:',
        '      apiKeyEnv: TEST_CUSTOM_GATEWAY_KEY',
        '      api: anthropic-messages',
        '      baseURL: https://gateway.example',
      ].join('\n'),
      'utf8',
    )
    writeFileSync(join(dshHome, '.env'), 'TEST_CUSTOM_GATEWAY_KEY=test-local-gateway-token\n', 'utf8')
    process.env.DSH_HOME = dshHome

    const parsed = parseDshPiAiProvidersYaml(
      [
        'llm-pi-ai:',
        '  providers:',
        '    relay:',
        '      apiKeyEnv: TEST_CUSTOM_GATEWAY_KEY',
        '      api: openai-completions',
        '      baseURL: https://gateway.example/v1/',
        '      models:',
        '        - id: auto/gpt-6.3-astra',
        '          input: [text, image]',
      ].join('\n'),
    )
    expect(parsed).toHaveLength(1)
    expect(parsed[0]).toMatchObject({
      id: 'relay',
      baseURL: 'https://gateway.example/v1',
      apiKeyEnv: 'TEST_CUSTOM_GATEWAY_KEY',
    })
    expect(parsed[0]?.models[0]?.supportsVision).toBe(true)

    const ctx = new Context()
    try {
      const globalVision = await resolveGlobalResearchLlm(ctx, {
        requiresVision: true,
        preferences: { defaultModel: 'relay/workbuddy/minimax-m4' },
      })
      expect(globalVision.ok).toBe(true)
      expect(globalVision.provider).toBe('relay')
      expect(globalVision.activeModel).toBe('workbuddy/minimax-m4')
      expect(globalVision.endpoint).toBe('https://gateway.example/v1')
      expect(globalVision.supportsVision).toBe(true)

      const litCfg = await resolveLiteratureLlmConfig(ctx)
      expect(litCfg.apiKey).toBe('test-local-gateway-token')
      expect(litCfg.endpoint).toBe('https://gateway.example/v1')
      expect(litCfg.model).toBe('workbuddy/minimax-m4')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('discovers custom llm-pi-ai gateway from DSH 0.2.2-rc.5 profiles/desktop/cordis.patch.yml and settings.yaml.imported', async () => {
    const dshHome = mkdtempSync(join(tmpdir(), 'werden-dsh-rc5-'))
    tempDirs.push(dshHome)
    const desktopProfile = join(dshHome, 'profiles', 'desktop')
    mkdirSync(desktopProfile, { recursive: true })
    writeFileSync(
      join(desktopProfile, 'cordis.patch.yml'),
      [
        '- id: llm-pi-ai # relay',
        '  name: "@deepseek-ai/dsh-llm-pi-ai"',
        '  config:',
        '    providers:',
        '      relay:',
        '        displayName: Relay',
        '        apiKeyEnv: TEST_RC5_GATEWAY_KEY',
        '        api: openai-completions',
        '        baseURL: https://gateway.example/v1',
        '        models:',
        '          - id: auto/gpt-6.3-astra',
        '            name: GPT-6.3 Astra',
        '            input: [text, image]',
      ].join('\n'),
      'utf8',
    )
    writeFileSync(join(dshHome, '.env'), 'TEST_RC5_GATEWAY_KEY=rc5-profile-token\n', 'utf8')
    delete process.env.DSH_HOME

    const ctx = new Context()
    ctx.provide('profileContext' as never, { home: dshHome, dir: desktopProfile, name: 'desktop' } as never)
    try {
      const resolved = await resolveGlobalResearchLlm(ctx, { requiresVision: true })
      expect(resolved.ok).toBe(true)
      expect(resolved.provider).toBe('relay')
      expect(resolved.activeModel).toBe('auto/gpt-6.3-astra')
      expect(resolved.endpoint).toBe('https://gateway.example/v1')
      expect(resolved.apiKey).toBe('rc5-profile-token')
      expect(resolved.supportsVision).toBe(true)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('raises maxPdf to 128 MiB and degrades gracefully to pdfjs-basic when MinerU reports FILE_TOO_LARGE', async () => {
    expect(maxPdf).toBeGreaterThanOrEqual(128 * 1024 * 1024)
    const pdf = makeMinimalPdf([
      '3D Gaussian Splatting for Real-Time Radiance Field Rendering',
      'We achieve real-time 1080p rendering at 135 FPS on Mip-NeRF 360.',
    ])
    const res = await parsePdf(
      pdf,
      {
        fetch: async () => {
          throw new ParseError('FILE_TOO_LARGE', '远端文件超过大小限制')
        },
      },
      'dummy-mineru-token',
      new AbortController().signal,
    )
    expect(res.out.extractor).toBe('pdfjs-basic')
    expect(res.reason).toBe('MINERU_FILE_TOO_LARGE')
    expect(res.out.blocks.length).toBeGreaterThan(0)
  })

  it('prefers arXiv ID and filename year (2024) over stray current-year numbers on Page 1 and filters #In stopword tags', async () => {
    const pdf = makeMinimalPdf([
      'Downloaded in 2026 from mirror archive',
      'arXiv:2401.03890v2 [cs.CV]',
      'A Survey on 3D Gaussian Splatting',
      'In this paper, we review 3DGS methods and SLAM benchmarks in detail.',
    ])
    const meta = await extractPdfFrontmatter(
      pdf,
      'Chen和Wang - 2024 - A survey on 3D gaussian splatting.pdf',
      new AbortController().signal,
    )
    expect(meta.year).toBe(2024)
    expect(meta.arxiv).toBe('2401.03890')

    const root = mkdtempSync(join(tmpdir(), 'werden-lit-tags-'))
    tempDirs.push(root)
    process.env.DSH_HOME = root
    const ctx = new Context()
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: '3dgs-topic', slug: '3dgs-topic', title: '3DGS', phase: 'surveying', updatedAt: 0 })
      const paper = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2401.03890',
          title: 'A Survey on 3D Gaussian Splatting',
          authors: ['G. Chen', 'W. Wang'],
          year: 2024,
          doi: null,
          arxiv: '2401.03890',
          pmid: null,
          url: 'https://arxiv.org/abs/2401.03890',
        },
        '3dgs-topic',
      )
      ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'p-1',
        sourceSha256: 'a'.repeat(64),
        extractor: 'pdfjs-basic',
        quality: 'text-only',
        blocks: [
          {
            blockId: 'b-1',
            kind: 'text',
            page: 1,
            bbox: null,
            text: 'In this paper, we present a comprehensive survey on 3DGS rendering and SLAM tracking.',
          },
        ],
      })
      const curated = await curatePaperTextMaterials(ws, paper.paperId, { parseId: 'p-1' })
      expect(curated.entries.length).toBeGreaterThan(0)
      for (const entry of curated.entries) {
        expect(entry.topicTags).not.toContain('In')
        expect(entry.topicTags).not.toContain('We')
      }
      expect(stripOcrDescenderSubTags('We achieve hi<sub>g</sub>h-<sub>q</sub>ualit<sub>y</sub> rendering for H<sub>2</sub>O and x<sub>j</sub>.')).toBe(
        'We achieve high-quality rendering for H<sub>2</sub>O and x<sub>j</sub>.',
      )
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
