import type { AgentPermission, AgentRuntimeId, WerdenAgentSpec } from './agent-spec.ts'

export const AGENT_PACKAGE_SCHEMA = 'werden-agent-bundle.v1' as const
export type AgentPackageKind = 'agent' | 'bundle'

export interface AgentPackageArtifact {
  path: string
  sha256: string
  bytes: number
}

export interface AgentPackageCompatibility {
  dsh?: string
  werden?: string
  os?: string[]
  runtimes?: AgentRuntimeId[]
}

export interface AgentPackagePermissions {
  dataScopes: string[]
  write: AgentPermission
  network: 'none' | 'allowlist' | 'unrestricted'
  subprocess: boolean
  credentials: string[]
}

export interface AgentPackageManifest {
  schemaVersion: typeof AGENT_PACKAGE_SCHEMA
  id: string
  kind: AgentPackageKind
  name: string
  version: string
  publisher: { id: string; displayName: string }
  license: string
  description: string
  entryAgentId: string
  artifacts: AgentPackageArtifact[]
  compatibility: AgentPackageCompatibility
  dependencies: { skills: string[]; plugins: string[]; mcp: string[] }
  permissions: AgentPackagePermissions
  provenance: { source: 'local' | 'community' | 'official'; repository?: string; commit?: string }
}

export interface AgentPackagePreview {
  manifest: AgentPackageManifest
  agents: WerdenAgentSpec[]
  skills: Array<{ id: string; content: string; sha256: string; bytes: number }>
  findings: Array<{ code: string; severity: 'error' | 'warning'; message: string; path?: string }>
  canConfirm: boolean
  archiveBase64?: string
  previewToken?: string
  sha256?: string
  filename?: string
  conflicts?: string[]
}
