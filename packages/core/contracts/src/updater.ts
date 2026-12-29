import type { DshCompatibilityInfo } from './dsh-compatibility.ts'

/** Update channels supported by the in-app plugin updater. */
export type UpdaterChannel = 'stable' | 'next'

/** How the currently installed plugin package was installed. */
export type UpdaterSourceKind = 'tag' | 'legacy-commit' | 'local' | 'registry' | 'other-repo' | 'unknown'

/** User-visible updater state machine. */
export type UpdaterPhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up-to-date'
  | 'installing'
  | 'restart-required'
  | 'updated'
  | 'failed'
  | 'legacy-fixed-source'
  | 'channel-unavailable'
  | 'unavailable'

export type UpdaterProgressStep =
  | 'preparing'
  | 'snapshot'
  | 'locking'
  | 'installing'
  | 'verifying'
  | 'rolling-back'
  | 'repairing'
  | 'completed'
  | 'failed'

export interface UpdaterProgress {
  readonly step: UpdaterProgressStep
  readonly message: string
}

/** Result of comparing the candidate's engines.dsh with the running DSH host. */
export interface UpdaterDshCompatibility {
  readonly status:
    | 'compatible'
    | 'compatible-unverified'
    | 'needs-dsh'
    | 'incompatible-dsh'
    | 'unknown'
    | 'invalid-target'
  readonly currentDsh: string | null
  /** Exact engines.dsh range declared by the target release. */
  readonly requiredDshRange: string | null
  /** Lowest DSH version satisfying the target engines.dsh range, when computable. */
  readonly minimumDsh: string | null
  readonly message: string | null
  /** User-facing instructions for upgrading DSH when status is needs-dsh. */
  readonly upgradeMethod: string | null
}

/** Verified release tag candidate for the selected channel. */
export interface UpdaterCandidate {
  readonly version: string
  readonly tag: string
  /** Fixed official github: spec constructed by the host (never copied from remote input). */
  readonly spec: string
  readonly channel: UpdaterChannel
  readonly title: string
  /** Plain-text release notes sanitized host-side; never rendered as HTML. */
  readonly notes: string
  readonly publishedAt: string | null
  readonly htmlUrl: string
  readonly requiredDshRange: string
  readonly prerelease: boolean
  /** Where the version identity was discovered: github, npm or obs. */
  readonly discoverySource?: 'github' | 'npm' | 'obs'
  /** False when the version is known but GitHub Release notes could not be fetched. */
  readonly notesAvailable?: boolean
}

export interface UpdaterLegacyInfo {
  readonly sourceSpec: string
  /** Exact DSH CLI command using the actual profile name. */
  readonly command: string
  readonly message: string
  readonly migrationAvailable: boolean
}

export interface UpdaterLastUpdated {
  readonly fromVersion: string
  readonly toVersion: string
  readonly at: string
}

export interface UpdaterCheckState {
  readonly status: 'never' | 'ok' | 'failed'
  readonly checkedAt: string | null
  readonly errorCode: string | null
  readonly errorMessage: string | null
}

export interface UpdaterErrorInfo {
  readonly code: string
  readonly message: string
  readonly profileName: string | null
  readonly fromVersion: string | null
  readonly toVersion: string | null
  readonly recoveryCommand: string | null
}

/** Snapshot of the updater service returned by GET /werden/api/updater. */
export interface UpdaterStatus {
  readonly phase: UpdaterPhase
  readonly channel: UpdaterChannel
  readonly defaultChannel: UpdaterChannel
  readonly currentVersion: string | null
  readonly currentSource: string | null
  readonly sourceKind: UpdaterSourceKind
  readonly profileName: string | null
  readonly dsh: DshCompatibilityInfo
  readonly candidate: UpdaterCandidate | null
  readonly compatibility: UpdaterDshCompatibility | null
  readonly legacy: UpdaterLegacyInfo | null
  readonly progress: UpdaterProgress | null
  readonly error: UpdaterErrorInfo | null
  readonly check: UpdaterCheckState
  /** Present only for the first status after an update took effect following a restart. */
  readonly lastUpdated: UpdaterLastUpdated | null
  readonly message: string | null
}

export interface UpdaterChannelRequest {
  readonly channel: UpdaterChannel
}

export interface UpdaterInstallRequest {
  readonly channel?: UpdaterChannel
  /** Candidate version the user saw; the host refuses if a fresh check now points at another version. */
  readonly expectedVersion?: string
  /** Explicit opt-in for the one-time legacy commit -> version tag migration flow. */
  readonly migration?: boolean
}
