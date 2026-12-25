import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  CN_STATUTORY_HOLIDAYS_2026,
  MICRO_CNY_PER_YUAN,
  computeChannelMarginMicroCny,
  computeMicroCnyCost,
  formatMicroCny,
  isBeijingPeakWindow,
  type AccountOidcError,
  type AccountOidcPhase,
  type AccountOidcState,
  type AccountOidcUser,
  type AccountPricingRule,
  type AccountSnapshotSummary,
  type BridgeSnapshot,
  type UpstreamChannelCostRule,
} from '../src/index.ts'

describe('Werden Cloud CNY micro-unit pricing & margin contracts', () => {
  it('exposes optional account snapshot summary on BridgeSnapshot without requiring dsh-account', () => {
    expectTypeOf<BridgeSnapshot['account']>().toEqualTypeOf<AccountSnapshotSummary | null | undefined>()
  })

  it('exposes the optional four-state OIDC snapshot with a read-only user summary and no token fields', () => {
    expectTypeOf<AccountSnapshotSummary['oidc']>().toEqualTypeOf<AccountOidcState | undefined>()
    expectTypeOf<AccountOidcState['phase']>().toEqualTypeOf<AccountOidcPhase>()
    expectTypeOf<AccountOidcState['user']>().toEqualTypeOf<AccountOidcUser | undefined>()
    expectTypeOf<AccountOidcState['error']>().toEqualTypeOf<AccountOidcError | undefined>()
  expectTypeOf<AccountOidcState['registrationEnabled']>().toEqualTypeOf<boolean | undefined>()
    expectTypeOf<'accessToken' | 'refreshToken' | 'idToken' | 'codeVerifier'>().not.toMatchTypeOf<keyof AccountOidcState>()
    const phases: readonly AccountOidcPhase[] = ['unauthenticated', 'pending', 'authenticated', 'error']
    expect(phases).toHaveLength(4)
    const cancelled: AccountOidcError = { code: 'OIDC_CANCELLED', message: '已取消登录。', cancelled: true }
    expect(cancelled.cancelled).toBe(true)
  })

  it('evaluates DeepSeek official Beijing peak/off-peak windows including weekends and 2026 statutory holidays', () => {
    const windows = [
      { start: '09:30', end: '18:30' },
      { start: '20:30', end: '23:30' },
    ]
    // Wednesday 2026-06-10 10:00 Beijing (02:00 UTC) -> peak
    expect(isBeijingPeakWindow(new Date('2026-06-10T02:00:00Z'), windows)).toBe(true)
    // Wednesday 2026-06-10 19:00 Beijing (11:00 UTC) -> off-peak gap
    expect(isBeijingPeakWindow(new Date('2026-06-10T11:00:00Z'), windows)).toBe(false)
    // Wednesday 2026-06-10 21:00 Beijing (13:00 UTC) -> evening peak
    expect(isBeijingPeakWindow(new Date('2026-06-10T13:00:00Z'), windows)).toBe(true)
    // Saturday 2026-06-13 10:00 Beijing (02:00 UTC) -> weekend all-day off-peak
    expect(isBeijingPeakWindow(new Date('2026-06-13T02:00:00Z'), windows)).toBe(false)
    // National Day 2026-10-01 10:00 Beijing -> statutory holiday all-day off-peak
    expect(CN_STATUTORY_HOLIDAYS_2026.includes('2026-10-01')).toBe(true)
    expect(isBeijingPeakWindow(new Date('2026-10-01T02:00:00Z'), windows)).toBe(false)
  })

  it('computes DeepSeek official TOU pricing at full peak rate and 50% off-peak rate, while keeping non-DeepSeek flat', () => {
    const deepseekTou: AccountPricingRule = {
      kind: 'token_tou',
      peak: {
        inputPer1mYuan: 2,
        cacheReadPer1mYuan: 0.2,
        outputPer1mYuan: 3,
      },
      offPeakDiscount: 0.5,
      timezone: 'Asia/Shanghai',
      peakWindows: [
        { start: '09:30', end: '18:30' },
        { start: '20:30', end: '23:30' },
      ],
      providerNote: 'DeepSeek 官方峰谷定价',
    }
    const usage = { inputTokens: 500_000, cacheReadTokens: 500_000, outputTokens: 100_000 }
    // Peak: 0.5*2 + 0.5*0.2 + 0.1*3 = 1.0 + 0.1 + 0.3 = 1.4 CNY = 1,400,000 micro_cny
    const peakQuote = computeMicroCnyCost('deepseek-chat', deepseekTou, usage, new Date('2026-06-10T02:00:00Z'))
    expect(peakQuote.billedMicroCny).toBe(1_400_000)
    expect(peakQuote.pricingTier).toBe('peak')
    expect(peakQuote.cacheSavedMicroCny).toBe(900_000)

    // Off-peak: 50% off -> 700,000 micro_cny
    const offPeakQuote = computeMicroCnyCost('deepseek-chat', deepseekTou, usage, new Date('2026-06-10T11:00:00Z'))
    expect(offPeakQuote.billedMicroCny).toBe(700_000)
    expect(offPeakQuote.pricingTier).toBe('off-peak')

    // Flat Claude rule does NOT apply DeepSeek off-peak discount even at 03:00 Beijing time
    const claudeFlat: AccountPricingRule = {
      kind: 'token_flat',
      inputPer1mYuan: 36,
      cacheReadPer1mYuan: 3.6,
      cacheWritePer1mYuan: 45,
      outputPer1mYuan: 180,
    }
    const flatQuote = computeMicroCnyCost(
      'claude-opus-5-5-thinking',
      claudeFlat,
      { inputTokens: 100_000, cacheReadTokens: 200_000, cacheWriteTokens: 50_000, outputTokens: 10_000 },
      new Date('2026-06-10T19:00:00Z'),
    )
    // 3.6 + 0.72 + 2.25 + 1.8 = 8.37 CNY = 8,370,000 micro_cny
    expect(flatQuote.billedMicroCny).toBe(8_370_000)
    expect(flatQuote.pricingTier).toBe('flat')
  })

  it('supports long-context tiering (MiniMax-M3 >512k), per-call image tiers, and zero charge on empty responses', () => {
    const tieredRule: AccountPricingRule = {
      kind: 'token_context_tiered',
      thresholdTokens: 512_000,
      base: { inputPer1mYuan: 2.5, cacheReadPer1mYuan: 0.25, outputPer1mYuan: 10 },
      longContext: { inputPer1mYuan: 5, cacheReadPer1mYuan: 0.5, outputPer1mYuan: 20 },
    }
    const shortTurn = computeMicroCnyCost('MiniMax-M3', tieredRule, { inputTokens: 200_000, outputTokens: 100_000 })
    expect(shortTurn.billedMicroCny).toBe(1_500_000) // 0.5 + 1.0 CNY
    expect(shortTurn.pricingTier).toBe('flat')

    const longTurn = computeMicroCnyCost('MiniMax-M3', tieredRule, { inputTokens: 600_000, outputTokens: 100_000 })
    expect(longTurn.billedMicroCny).toBe(5_000_000) // 3.0 + 2.0 CNY
    expect(longTurn.pricingTier).toBe('long-context')

    const imageRule: AccountPricingRule = {
      kind: 'per_call_tiered',
      tiersYuan: { default: 0.45, '1k': 0.25, '2k': 0.45, '4k': 0.85 },
    }
    expect(
      computeMicroCnyCost('gemini-4-pro-image-preview', imageRule, { inputTokens: 0, outputTokens: 0, callTier: '4k' })
        .billedMicroCny,
    ).toBe(850_000)
    expect(
      computeMicroCnyCost('gemini-4-pro-image-preview', imageRule, { inputTokens: 0, outputTokens: 0 }).billedMicroCny,
    ).toBe(450_000)

    // Empty upstream response MUST charge 0 micro_cny
    const zeroQuote = computeMicroCnyCost('MiniMax-M3', tieredRule, {
      inputTokens: 600_000,
      outputTokens: 0,
      isEmptyResponse: true,
    })
    expect(zeroQuote.billedMicroCny).toBe(0)
    expect(zeroQuote.pricingTier).toBe('waived-empty')
    expect(formatMicroCny(zeroQuote.billedMicroCny)).toBe('¥0.00')
  })

  it('separates retail CNY price from multi-relay procurement cost and computes healthy vs negative margin', () => {
    const retailRule: AccountPricingRule = {
      kind: 'token_flat',
      inputPer1mYuan: 10,
      cacheReadPer1mYuan: 1,
      outputPer1mYuan: 0,
    }
    const usage = { inputTokens: 1_000_000, outputTokens: 0 }

    // CoreCode relay billed in CNY at 0.72 discount on a ¥9/1M base -> ¥6.48 cost, ¥3.52 margin (35.2%)
    const corecodeChannel: UpstreamChannelCostRule = {
      channelId: 'corecode-claude-external',
      vendorKind: 'relay',
      currency: 'CNY',
      discountMultiplier: 0.72,
      baseRule: { kind: 'token_flat', inputPer1mYuan: 9, cacheReadPer1mYuan: 0.9, outputPer1mYuan: 0 },
    }
    const cnyMargin = computeChannelMarginMicroCny('claude-sonnet-5', retailRule, corecodeChannel, usage)
    expect(cnyMargin.billedMicroCny).toBe(10 * MICRO_CNY_PER_YUAN)
    expect(cnyMargin.costMicroCny).toBe(6_480_000)
    expect(cnyMargin.marginMicroCny).toBe(3_520_000)
    expect(cnyMargin.marginRatio).toBeCloseTo(0.352, 4)

    // Official USD failover billed at $2/1M * 7.25 = ¥14.50 against ¥10.00 retail -> negative margin detected!
    const officialUsdChannel: UpstreamChannelCostRule = {
      channelId: 'anthropic-official-failover',
      vendorKind: 'official',
      currency: 'USD',
      usdExchangeRate: 7.25,
      discountMultiplier: 1.0,
      baseRule: { kind: 'token_flat', inputPer1mYuan: 2, cacheReadPer1mYuan: 0.2, outputPer1mYuan: 0 },
    }
    const usdFailover = computeChannelMarginMicroCny('claude-sonnet-5', retailRule, officialUsdChannel, usage)
    expect(usdFailover.costMicroCny).toBe(14_500_000)
    expect(usdFailover.marginMicroCny).toBe(-4_500_000)
    expect(usdFailover.marginRatio).toBeLessThan(0)

    expect(formatMicroCny(12_345_000)).toBe('¥12.35')
    expect(formatMicroCny(-500_000)).toBe('-¥0.50')
    expect(formatMicroCny(1_234_567, { digits: 4 })).toBe('¥1.2346')
  })
})
