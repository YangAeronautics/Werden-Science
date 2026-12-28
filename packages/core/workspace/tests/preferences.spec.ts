import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { PreferencesStore, WerdenWorkspaceService } from '../src/index.ts'

describe('PreferencesStore & topic-to-node binding upgrade', () => {
  it('persists preferences and researcher profile atomically and rejects unknown fields or corrupt JSON', () => {
    const dir = mkdtempSync(join(tmpdir(), 'werden-prefs-'))
    try {
      const prefsPath = join(dir, 'preferences.json')
      const profilePath = join(dir, 'profile.json')
      const store = new PreferencesStore(prefsPath, profilePath)

      expect(store.getPreferences()).toMatchObject({ skin: 'studio', colorMode: 'system', density: 'default', autoAuditEvidence: true })
      expect(store.getProfile()).toMatchObject({ name: '', interests: [], updatedAt: 0 })

      const nextPrefs = store.putPreferences({ skin: 'caffeine', colorMode: 'dark', defaultModel: 'deepseek-reasoner' })
      expect(nextPrefs).toMatchObject({ skin: 'caffeine', colorMode: 'dark', defaultModel: 'deepseek-reasoner', autoAuditEvidence: true })

      store.putPreferences({ autoIngest: false, allowCloudUpload: false, digupDownloadSource: 'hf-mirror', mineruChannel: 'local' })
      expect(new PreferencesStore(prefsPath, profilePath).getPreferences()).toMatchObject({ autoIngest: false, mineruChannel: 'local' })
      expect(() => store.putPreferences({ MINERU_API_KEY: 'unwanted' })).toThrowError(/无效字段/)
      expect(() => store.putPreferences({ digupDownloadSource: 'arbitrary-url' })).toThrowError(/无效字段/)

      const nextProfile = store.putProfile({ name: '林清远', role: '博士生', headline: '科学发现与文献综述', interests: ['LLM', '文献计量'] })
      expect(nextProfile.name).toBe('林清远')
      expect(nextProfile.interests).toEqual(['LLM', '文献计量'])
      expect(nextProfile.updatedAt).toBeGreaterThan(0)
      expect(nextProfile.revision).toBe(1)
      const reopened = new PreferencesStore(prefsPath, profilePath)
      expect(reopened.putProfile({ name: '' })).toMatchObject({ name: '', interests: ['LLM', '文献计量'], revision: 2 })
      expect(() => reopened.putProfile({ revision: 500 })).toThrowError(/修订/)
      expect(store.getProfile().revision).toBe(2)

      expect(() => store.putPreferences({ unknownField: true })).toThrowError(/无效字段/)
      expect(() => store.putProfile({ interests: [123] })).toThrowError(/无效字段/)

      writeFileSync(prefsPath, '{corrupt', 'utf8')
      expect(() => store.getPreferences()).toThrowError(/无法读取/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('drops retired unknown preference keys when reading older files while PUT stays strict', () => {
    const dir = mkdtempSync(join(tmpdir(), 'werden-prefs-migrate-'))
    try {
      const prefsPath = join(dir, 'preferences.json')
      const profilePath = join(dir, 'profile.json')
      writeFileSync(prefsPath, JSON.stringify({
        skin: 'caffeine', readingScale: 'large', maxSearchResults: 35,
        legacyRetiredField: 'old-value', legacyRetiredEndpoint: 'https://legacy.example.edu/v1',
      }), 'utf8')
      const store = new PreferencesStore(prefsPath, profilePath)
      const loaded = store.getPreferences()
      expect(loaded).toMatchObject({ skin: 'caffeine', readingScale: 'large', maxSearchResults: 35, autoAuditEvidence: true })
      expect('legacyRetiredField' in loaded).toBe(false)
      expect('legacyRetiredEndpoint' in loaded).toBe(false)
      // The next save rewrites the file without the retired keys.
      store.putPreferences({ skin: 'studio' })
      const raw = JSON.parse(readFileSync(prefsPath, 'utf8')) as Record<string, unknown>
      expect(raw.skin).toBe('studio')
      expect(raw).not.toHaveProperty('legacyRetiredField')
      expect(raw).not.toHaveProperty('legacyRetiredEndpoint')
      // Retired/unknown fields are still rejected on PUT, and corrupt known values still fail closed.
      expect(() => store.putPreferences({ legacyRetiredField: 'new-value' })).toThrowError(/无效字段/)
      writeFileSync(prefsPath, JSON.stringify({ skin: 'not-a-skin' }), 'utf8')
      expect(() => store.getPreferences()).toThrowError(/无法读取/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('keeps appearance to nine skins × light/dark and retires the frame-mode field', () => {
    const dir = mkdtempSync(join(tmpdir(), 'werden-prefs-appearance-'))
    try {
      const prefsPath = join(dir, 'preferences.json')
      const profilePath = join(dir, 'profile.json')
      const store = new PreferencesStore(prefsPath, profilePath)

      expect(store.getPreferences()).toMatchObject({ skin: 'studio', colorMode: 'system' })
      expect(store.getPreferences()).not.toHaveProperty('frameMode')

      // A file saved by a release that still had frame modes stays readable; the retired key is dropped
      // on read and the next save rewrites the document without it.
      writeFileSync(prefsPath, JSON.stringify({ skin: 'caffeine', colorMode: 'dark', frameMode: 'charcoal' }), 'utf8')
      expect(store.getPreferences()).toMatchObject({ skin: 'caffeine', colorMode: 'dark' })
      expect(store.getPreferences()).not.toHaveProperty('frameMode')
      const next = store.putPreferences({ skin: 'ocean', colorMode: 'light' })
      expect(next).toMatchObject({ skin: 'ocean', colorMode: 'light' })
      expect(JSON.parse(readFileSync(prefsPath, 'utf8'))).not.toHaveProperty('frameMode')
      expect(new PreferencesStore(prefsPath, profilePath).getPreferences().skin).toBe('ocean')

      expect(() => store.putPreferences({ skin: 'neon' })).toThrowError(/无效字段/)
      expect(() => store.putPreferences({ colorMode: 'sepia' })).toThrowError(/无效字段/)
      // Writers may no longer set the retired axis.
      expect(() => store.putPreferences({ frameMode: 'deep-frame' })).toThrowError(/无效字段/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('validates the extended research control panel fields and persists the profile institution', () => {
    const dir = mkdtempSync(join(tmpdir(), 'werden-prefs-extended-'))
    try {
      const prefsPath = join(dir, 'preferences.json')
      const profilePath = join(dir, 'profile.json')
      const store = new PreferencesStore(prefsPath, profilePath)

      expect(store.getPreferences()).toMatchObject({
        readingScale: 'normal', canvasCreatePolicy: 'propose', citationStyle: 'apa',
        notifyApprovals: true, notifySound: false, reducedMotion: false, maxSearchResults: 20,
      })

      const saved = store.putPreferences({
        readingScale: 'large', canvasCreatePolicy: 'draft-only', citationStyle: 'gbt7714',
        notifyApprovals: false, notifySound: true, reducedMotion: true,
        defaultStartAgentId: 'werden-literature', defaultJournalPreset: 'nature',
        defaultPlotPalette: 'okabe-ito', scholarMailto: 'researcher@example.edu', maxSearchResults: 50,
        localMineruCommand: '/opt/mineru/bin/mineru',
        pythonCommand: '/usr/bin/python3', leanCommand: '/opt/lean/bin/lean', lakeProjectDir: '/srv/mathlib',
        tavottoCommand: 'tavotto', reasoningModel: 'deepseek-reasoner', fastModel: 'deepseek-chat',
      })
      expect(saved).toMatchObject({
        readingScale: 'large', citationStyle: 'gbt7714', maxSearchResults: 50, scholarMailto: 'researcher@example.edu',
        localMineruCommand: '/opt/mineru/bin/mineru', lakeProjectDir: '/srv/mathlib',
      })
      expect(() => store.putPreferences({ legacyRetiredField: 'bogus' })).toThrowError(/无效字段/)
      expect(new PreferencesStore(prefsPath, profilePath).getPreferences()).toMatchObject({ reducedMotion: true, lakeProjectDir: '/srv/mathlib' })

      expect(() => store.putPreferences({ readingScale: 'huge' })).toThrowError(/无效字段/)
      expect(() => store.putPreferences({ citationStyle: 'mla' })).toThrowError(/无效字段/)
      expect(() => store.putPreferences({ maxSearchResults: 0 })).toThrowError(/无效字段/)
      expect(() => store.putPreferences({ maxSearchResults: 101 })).toThrowError(/无效字段/)
      expect(() => store.putPreferences({ canvasCreatePolicy: 'auto-bind' })).toThrowError(/无效字段/)

      const instSaved = store.putPreferences({
        institutionAllowInteractive: true,
        institutionMethod: 'ezproxy',
        institutionSchoolId: '  清华大学  ',
        institutionEntry: '  https://ezproxy.example.edu/login  ',
      })
      expect(instSaved).toMatchObject({
        institutionAllowInteractive: true,
        institutionMethod: 'ezproxy',
        institutionSchoolId: '清华大学',
        institutionEntry: 'https://ezproxy.example.edu/login',
      })
      expect(() => store.putPreferences({ institutionMethod: 'socks5' })).toThrowError(/无效字段/)
      expect(() => store.putPreferences({ institutionEntry: 'http://ezproxy.example.edu/login' })).toThrowError(/无效字段/)
      expect(() => store.putPreferences({ institutionEntry: 'https://ezproxy.example.edu/login?token=secret' })).toThrowError(/无效字段/)
      expect(() => store.putPreferences({ institutionEntry: 'https://user:pass@ezproxy.example.edu/login' })).toThrowError(/无效字段/)
      expect(() => store.putPreferences({ institutionEntry: 'https://ezproxy.example.edu:8443/login' })).toThrowError(/无效字段/)
      expect(store.putPreferences({ institutionEntry: '' }).institutionEntry).toBe('')

      const profile = store.putProfile({ name: '陈予安', institution: '北京航空航天大学 · 气动热力学实验室', interests: [], headline: '', role: '硕士研究生' })
      expect(profile).toMatchObject({ institution: '北京航空航天大学 · 气动热力学实验室' })
      expect(new PreferencesStore(prefsPath, profilePath).getProfile().institution).toBe('北京航空航天大学 · 气动热力学实验室')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('keeps specialist sessions in their admitted topic and rejects legacy node attachments', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'werden-topic-binding-'))
    const ctx = new Context()
    const fiber = ctx.plugin(WerdenWorkspaceService, { dataRoot: dir })
    await fiber.await()
    try {
      const ws = ctx.get('werdenWorkspace')
      // Empty stores report 0 instead of throwing, so the settings panel can show honest index counters.
      expect(ws.materialGallery.count()).toBe(0)
      expect(ws.textLibrary.count()).toBe(0)
      ws.upsertTopic({ id: 't1', slug: 'topic-one', title: '课题一', phase: 'surveying', updatedAt: 1 })
      ws.upsertTopic({ id: 't2', slug: 'topic-two', title: '课题二', phase: 'surveying', updatedAt: 1 })
      const binding = { sessionId: 'spec-1', presetId: 'werden-literature', topicId: 't1', state: 'active' as const, title: '文献分身' }
      const admitted = ws.bindSession(binding)
      expect(admitted).toMatchObject({ topicId: 't1', revision: 1 })
      expect(admitted).not.toHaveProperty('nodeId')
      expect(admitted).not.toHaveProperty('role')
      expect(ws.bindSession(binding)).toEqual(admitted)
      const obsolete = { ...binding, nodeId: 'n1', role: 'node' }
      expect(() => ws.bindSession(obsolete)).toThrow(expect.objectContaining({ code: 'INVALID_BINDING' }))
      expect(() => ws.bindSession({ ...binding, topicId: 't2' })).toThrow(expect.objectContaining({ code: 'SESSION_ALREADY_BOUND' }))
    } finally {
      await ctx.fiber.dispose()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
