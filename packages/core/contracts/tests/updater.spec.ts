import { describe, expect, it } from 'vitest'
import type {
  UpdaterCandidate,
  UpdaterChannel,
  UpdaterDshCompatibility,
  UpdaterSourceKind,
  UpdaterStatus,
} from '../src/updater.ts'

describe('updater contracts', () => {
  it('declares the channel, source and compatibility DTOs used by the updater UI/host seam', () => {
    const channels: readonly UpdaterChannel[] = ['stable', 'next']
    const sourceKinds: readonly UpdaterSourceKind[] = ['tag', 'legacy-commit', 'local', 'registry', 'other-repo', 'unknown']
    const compatibility: UpdaterDshCompatibility = {
      status: 'needs-dsh',
      currentDsh: '0.3.0-rc.2',
      requiredDshRange: '>=0.3.0-rc.3 <0.4.0-0',
      minimumDsh: '0.3.0-rc.3',
      message: '需要先升级 DeepSeek Harness',
      upgradeMethod: '请升级 DSH',
    }
    const candidate: UpdaterCandidate = {
      version: '0.2.0',
      tag: 'v0.2.0',
      spec: 'github:YangAeronautics/Werden-Science#v0.2.0',
      channel: 'stable',
      title: 'v0.2.0',
      notes: 'Notes',
      publishedAt: '2026-12-25T00:00:00.000Z',
      htmlUrl: 'https://github.com/YangAeronautics/Werden-Science/releases/tag/v0.2.0',
      requiredDshRange: '>=0.3.0-rc.1 <0.4.0-0',
      prerelease: false,
    }
    const status: UpdaterStatus = {
      phase: 'available',
      channel: 'stable',
      defaultChannel: 'stable',
      currentVersion: '0.1.0',
      currentSource: 'github:YangAeronautics/Werden-Science#v0.1.0',
      sourceKind: 'tag',
      profileName: 'web',
      dsh: {
        status: 'verified',
        version: '0.3.0-rc.4',
        declaredRange: '>=0.3.0-rc.1 <0.4.0-0',
        verifiedRange: '>=0.3.0-rc.1 <=0.3.0-rc.5',
        verifiedLabel: '0.3.0-rc.1 ～ 0.3.0-rc.5、0.4.0-alpha.1 ～ 0.4.0-alpha.2、0.4.0-rc.1',
        verifiedVersions: ['0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5'],
        buildBaseline: '0.3.0-rc.4',
        notice: null,
      },
      candidate,
      compatibility,
      legacy: null,
      progress: null,
      error: null,
      check: { status: 'ok', checkedAt: '2026-12-25T00:00:00.000Z', errorCode: null, errorMessage: null },
      lastUpdated: null,
      message: null,
    }
    expect(channels).toEqual(['stable', 'next'])
    expect(sourceKinds).toContain(status.sourceKind)
    expect(status.candidate?.spec).toBe('github:YangAeronautics/Werden-Science#v0.2.0')
    expect(status.compatibility?.status).toBe('needs-dsh')
    expect(status.dsh.declaredRange).toBe('>=0.3.0-rc.1 <0.4.0-0')
    // The safe status contract has no token/verifier fields.
    expect(JSON.stringify(status)).not.toMatch(/accessToken|refreshToken|idToken|codeVerifier/)
  })
})
