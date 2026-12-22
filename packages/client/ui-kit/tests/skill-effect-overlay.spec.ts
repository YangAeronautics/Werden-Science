// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mapSessionToThreadProps } from '../src/client/dsh-dialogue-mapper.ts'
import type { LiveSession } from '../src/client/session-client.ts'
import {
  SKILL_EFFECTS,
  SkillEffectOverlay,
  detectSkillActivations,
  phaseLabelForTime,
  skillEffectBeatForTime,
} from '../src/client/skill-effect-overlay.tsx'

function makeSession(parts: LiveSession['messages'][number]['parts'], running = true): LiveSession {
  return {
    binding: { sessionId: 'sess-whale-1', presetId: 'werden-supervisor', title: '小准 · 课题总控', topicId: 'topic-1' },
    running,
    messages: [{ id: 'm-1', role: 'assistant', parts }],
  }
}

function mockMedia() {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  return { play, pause }
}

describe('skill-effect-overlay detection & rendering', () => {
  beforeEach(() => {
    // jsdom has no 2D canvas; the overlay must degrade to beat tracking without drawing.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
    vi.useRealTimers()
    Reflect.deleteProperty(window, 'matchMedia')
  })

  it('detects paper-whale (and legacy whale-ingest) from model skill tool calls and user /paper-whale invocations', () => {
    const toolSession = makeSession([
      { type: 'tool', name: 'skill', callId: 'call-1', status: 'preparing', input: { name: 'paper-whale' } },
      { type: 'tool', name: 'skill', callId: 'call-2', status: 'completed', input: { name: 'literature-review' } },
      { type: 'tool', name: 'skill', callId: 'call-legacy', status: 'completed', input: { name: 'whale-ingest' } },
    ])
    expect(detectSkillActivations(toolSession)).toEqual([
      { key: 'sess-whale-1:tool:call-1', effectId: 'paper-whale', skillName: 'paper-whale', active: true },
      { key: 'sess-whale-1:tool:call-legacy', effectId: 'paper-whale', skillName: 'whale-ingest', active: false },
    ])

    const ctxSession = makeSession([
      {
        type: 'context-injection',
        key: '9:0',
        kind: 'skill-invocation',
        source: 'skill-invocation',
        form: 'instructions',
        producer: 'paper-whale',
        summary: '激活技能：paper-whale',
        details: [],
      },
    ])
    expect(detectSkillActivations(ctxSession)).toEqual([
      { key: 'sess-whale-1:ctx:9:0', effectId: 'paper-whale', skillName: 'paper-whale', active: true },
    ])

    // Dialogue mapper shows localized title for paper-whale skill tool calls.
    const mapped = mapSessionToThreadProps(
      makeSession([{ type: 'tool', name: 'skill', callId: 'call-3', status: 'completed', input: { name: 'paper-whale' } }], false),
    )
    const firstPart = mapped.messages[0]?.parts[0]
    expect(firstPart?.type).toBe('tool-call')
    if (firstPart?.type === 'tool-call') {
      expect(firstPart.title).toBe('激活技能 · 鲸吞法（paper-whale）')
    }
  })

  it('resolves progressive phase captions and beat indices across the ultimate timeline', () => {
    const cfg = SKILL_EFFECTS['paper-whale']
    expect(phaseLabelForTime(cfg, 0.5)).toContain('技能激活')
    expect(phaseLabelForTime(cfg, 1.6)).toContain('潜渊降临')
    expect(phaseLabelForTime(cfg, 2.5)).toContain('巨口鲸吞')
    expect(phaseLabelForTime(cfg, 2.5)).toContain('实际篇数以工具回执为准')
    expect(phaseLabelForTime(cfg, 4.4)).toContain('奇点坍缩')
    expect(phaseLabelForTime(cfg, 5.8)).toContain('知识成球')

    expect([0, 1.15, 2.6, 4.0, 5.5].map(t => skillEffectBeatForTime(cfg, t))).toEqual([0, 1, 2, 3, 4])
    // Past the last boundary clamps to the final beat instead of going negative.
    expect(skillEffectBeatForTime(cfg, 10_000)).toBe(cfg.phases.length - 1)
  })

  it('renders video overlay inside portal, handles skip and unmounts cleanly without residue', () => {
    mockMedia()
    const host = document.createElement('div')
    const mount = document.createElement('div')
    document.body.append(host, mount)
    const onDone = vi.fn()
    const root = createRoot(mount)

    act(() => {
      root.render(
        createElement(SkillEffectOverlay, {
          effect: { triggerKey: 'sess-whale-1:tool:call-1', effectId: 'paper-whale' },
          portalTarget: host,
          colorMode: 'light',
          onDone,
        }),
      )
    })

    const video = host.querySelector('video')
    expect(video?.getAttribute('src')).toBe('/werden/api/skill-effects/paper-whale')
    expect(host.querySelector('[data-slot="skill-effect-badge"]')?.textContent).toContain('鲸吞法')

    const skip = host.querySelector<HTMLButtonElement>('[data-slot="skill-effect-skip"]')
    expect(skip).not.toBeNull()
    vi.useFakeTimers()
    act(() => {
      skip!.click()
      vi.advanceTimersByTime(500)
    })
    vi.useRealTimers()
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[data-slot="skill-effect-overlay"]')?.getAttribute('data-closing')).toBe('true')

    act(() => {
      root.unmount()
    })
    expect(host.innerHTML).toBe('')
  })

  it('renders a fullscreen ultimate cut-in (no boxed card) and advances beats from the video clock', () => {
    mockMedia()
    const host = document.createElement('div')
    const mount = document.createElement('div')
    document.body.append(host, mount)
    const root = createRoot(mount)

    act(() => {
      root.render(
        createElement(SkillEffectOverlay, {
          effect: { triggerKey: 'sess-whale-1:tool:call-9', effectId: 'whale-ingest' },
          portalTarget: host,
          colorMode: 'dark',
          onDone: () => undefined,
        }),
      )
    })

    const overlay = host.querySelector<HTMLElement>('[data-slot="skill-effect-overlay"]')
    expect(overlay?.classList.contains('skill-ult')).toBe(true)
    expect(host.querySelector('.skill-fx-stage')).toBeNull()
    expect(overlay?.getAttribute('data-beat')).toBe('0')
    expect(overlay?.getAttribute('data-docked')).toBe('false')
    expect(host.querySelectorAll('.skill-ult-bar')).toHaveLength(2)
    expect(host.querySelector('.skill-ult-title')?.textContent).toBe('鲸吞法')
    expect(host.querySelector('.skill-ult-hero')?.getAttribute('aria-hidden')).toBe('true')
    expect(host.querySelector('canvas.skill-ult-canvas')?.getAttribute('aria-hidden')).toBe('true')
    expect(host.querySelector('.skill-ult-reticle')).not.toBeNull()
    expect(host.querySelector('[data-slot="skill-effect-caption"]')?.textContent).toContain('技能激活')

    const video = host.querySelector('video')!
    Object.defineProperty(video, 'currentTime', { configurable: true, value: 2.6 })
    act(() => {
      video.dispatchEvent(new Event('timeupdate'))
    })
    expect(overlay?.getAttribute('data-beat')).toBe('2')
    expect(overlay?.getAttribute('data-docked')).toBe('true')
    expect(host.querySelector('[data-slot="skill-effect-caption"]')?.textContent).toContain('巨口鲸吞')
    expect(host.querySelectorAll('.skill-ult-meter-seg[data-lit="true"]')).toHaveLength(3)

    act(() => {
      root.unmount()
    })
    expect(host.innerHTML).toBe('')
  })

  it('toggles pause/mute labels without aria-pressed and closes on Escape', () => {
    const { play, pause } = mockMedia()
    const host = document.createElement('div')
    const mount = document.createElement('div')
    document.body.append(host, mount)
    const onDone = vi.fn()
    const root = createRoot(mount)

    act(() => {
      root.render(
        createElement(SkillEffectOverlay, {
          effect: { triggerKey: 'sess-whale-1:tool:call-10', effectId: 'whale-ingest' },
          portalTarget: host,
          colorMode: 'dark',
          onDone,
        }),
      )
    })

    const pauseBtn = host.querySelector<HTMLButtonElement>('[data-slot="skill-effect-pause"]')!
    const muteBtn = host.querySelector<HTMLButtonElement>('[data-slot="skill-effect-mute"]')!
    expect(pauseBtn.hasAttribute('aria-pressed')).toBe(false)
    expect(muteBtn.hasAttribute('aria-pressed')).toBe(false)
    expect(pauseBtn.textContent).toContain('暂停')

    act(() => {
      pauseBtn.click()
    })
    expect(pause).toHaveBeenCalled()
    expect(pauseBtn.textContent).toContain('继续')
    expect(host.querySelector('[data-slot="skill-effect-overlay"]')?.getAttribute('data-paused')).toBe('true')

    const playsBefore = play.mock.calls.length
    act(() => {
      pauseBtn.click()
    })
    expect(play.mock.calls.length).toBe(playsBefore + 1)
    expect(pauseBtn.textContent).toContain('暂停')

    act(() => {
      muteBtn.click()
    })
    expect(muteBtn.textContent).toContain('开启音效')

    vi.useFakeTimers()
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      vi.advanceTimersByTime(500)
    })
    vi.useRealTimers()
    expect(onDone).toHaveBeenCalledTimes(1)

    act(() => {
      root.unmount()
    })
    expect(host.innerHTML).toBe('')
  })

  it('respects prefers-reduced-motion by showing a calm static banner with opt-in video button', () => {
    const matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('reduce'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: matchMedia })
    mockMedia()

    const host = document.createElement('div')
    const mount = document.createElement('div')
    document.body.append(host, mount)
    const root = createRoot(mount)

    act(() => {
      root.render(
        createElement(SkillEffectOverlay, {
          effect: { triggerKey: 'sess-whale-1:tool:call-2', effectId: 'whale-ingest' },
          portalTarget: host,
          colorMode: 'dark',
          onDone: () => undefined,
        }),
      )
    })

    expect(host.querySelector('[data-slot="skill-effect-reduced-banner"]')).not.toBeNull()
    expect(host.querySelector('video')).toBeNull()
    expect(host.querySelector('canvas')).toBeNull()

    const optIn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent?.includes('播放鲸吞动效'))
    act(() => {
      optIn!.click()
    })
    expect(host.querySelector('[data-slot="skill-effect-overlay"]')).not.toBeNull()
    expect(host.querySelector('video')).not.toBeNull()

    act(() => {
      root.unmount()
    })
    expect(host.innerHTML).toBe('')
  })
})
