/**
 * Mounts the real science-backend plugins in one Cordis context so activation tests and
 * domain E2E tests share the same session/domain/tool surface as the shipped bundle.
 *
 * This is intentionally source-level (Vitest resolves `src` through the workspace). The
 * built-artifact equivalent lives in `backend-built-smoke.mjs`.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as agents from '@werden-science/dsh-agents'
import {
  BUILTIN_PRESET_IDS,
  BUILTIN_SUBAGENT_PARENTS,
  isBuiltinSubagentPreset,
  type BuiltinPresetId,
} from '@werden-science/dsh-contracts'
import * as experiment from '@werden-science/dsh-experiment'
import * as figureStudio from '@werden-science/dsh-figure-studio'
import * as ideation from '@werden-science/dsh-ideation'
import * as literature from '@werden-science/dsh-literature'
import * as manuscript from '@werden-science/dsh-manuscript'
import * as workspace from '@werden-science/dsh-workspace'

export type BackendPluginId = 'literature' | 'ideation' | 'experiment' | 'manuscript' | 'figure-studio'

export interface BackendHarnessOptions {
  /** Skip these real plugins entirely, equivalent to a disabled bundle component. */
  readonly disabledPlugins?: readonly BackendPluginId[]
  /** Reuse an existing data root; the harness then leaves it in place on dispose. */
  readonly root?: string
  /** Extra real plugins mounted after the science backend, for future acceptance slices. */
  readonly extraPlugins?: readonly { readonly id: string; readonly plugin: unknown; readonly config?: unknown }[]
}

export interface ActivatedSession {
  readonly sessionId: string
  readonly topicId: string
  readonly presetId: string
  readonly parentSessionId?: string
}

export interface BackendHarness {
  readonly ctx: Context
  readonly root: string
  readonly activePlugins: readonly BackendPluginId[]
  readonly presetIds: readonly BuiltinPresetId[]
  activatePreset(presetId: string, topicId?: string): ActivatedSession
  toolsFor(presetId: string): readonly ToolDefinition[]
  toolNamesFor(presetId: string): readonly string[]
  hasTool(presetId: string, toolName: string): boolean
  domainIds(): readonly string[]
  callTool(
    presetId: string,
    toolName: string,
    input: unknown,
    options?: { readonly sessionId?: string; readonly signal?: AbortSignal; readonly fixtureToolOutcome?: 'allowed-once' | 'rejected' },
  ): Promise<unknown>
  dispose(): Promise<void>
}

const PLUGIN_ORDER: readonly BackendPluginId[] = ['literature', 'ideation', 'experiment', 'manuscript', 'figure-studio']

const moduleFor: Readonly<Record<BackendPluginId, { readonly name: string; readonly apply: (...args: never[]) => unknown }>> = {
  literature: literature as never,
  ideation: ideation as never,
  experiment: experiment as never,
  manuscript: manuscript as never,
  'figure-studio': figureStudio as never,
}

const configFor: Readonly<Record<BackendPluginId, Record<string, unknown>>> = {
  literature: { autoOrganize: false, importDirectory: '' },
  ideation: {},
  experiment: {},
  manuscript: {},
  'figure-studio': { autoProvision: false },
}

const TOPIC_PHASE = 'surveying' as const

function sessionIdFor(presetId: string, topicId: string): string {
  return `sess-${presetId}-${topicId.replace(/[^A-Za-z0-9_.-]+/gu, '_')}`
}

/**
 * Creates the harness. It never mocks core services: workspace storage, orchestrator,
 * session bindings and every enabled domain plugin are the real implementations.
 */
export async function createBackendHarness(options: BackendHarnessOptions = {}): Promise<BackendHarness> {
  const disabled = new Set<BackendPluginId>(options.disabledPlugins ?? [])
  const activePlugins = PLUGIN_ORDER.filter(id => !disabled.has(id))
  const ownsRoot = options.root === undefined
  const root = options.root ?? mkdtempSync(join(tmpdir(), 'werden-backend-activation-'))
  const ctx = new Context()
  const sessions = new Map<string, ActivatedSession>()

  const workspaceRegistry = { create: async () => ({ id: 'harness-workspace' }) }
  const sessionController = {
    create: async (request: { sessionId: string; agentPreset?: string }) => request,
    prompt: async () => ({ ok: true }),
    cancel: async () => ({ ok: true }),
    state: async () => ({ running: false }),
    events: async () => ({ records: [], hasMore: false }),
    admit: async () => ({ kind: 'admitted' }),
  }

  try {
    ctx.provide('workspaceRegistry', workspaceRegistry as never)
    ctx.provide('sessionController', sessionController as never)
    ctx.provide('agents', { list: () => [] } as never)

    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    for (const id of activePlugins) {
      const mod = moduleFor[id]
      await ctx.plugin(mod as never, configFor[id] as never).await()
    }
    for (const extra of options.extraPlugins ?? []) {
      await ctx.plugin(extra.plugin as never, extra.config as never).await()
    }
  } catch (error) {
    await ctx.fiber.dispose().catch(() => {})
    if (ownsRoot) rmSync(root, { recursive: true, force: true })
    throw error
  }

  const ws = ctx.werdenWorkspace
  const ensureTopic = (topicId: string) => {
    if (ws.topicObjectSnapshot(topicId).topics.length === 0) {
      ws.upsertTopic({ id: topicId, slug: topicId, title: topicId, phase: TOPIC_PHASE, updatedAt: Date.now() })
    }
  }

  const provenanceEvents = (toolName: string, outcome?: 'allowed-once' | 'rejected') => [
    { type: 'turn/start', seq: 1, data: { turn: 1 } },
    { type: 'tool/call', seq: 2, data: { turn: 1, callId: 'root', name: toolName } },
    // Optional host-event fixture only; a tool permit is never a researcher's decision.
    ...(outcome ? [
      { type: 'approval/asked', seq: 3, data: { id: 'test-approval', toolName, callId: 'root' } },
      { type: 'approval/decided', seq: 4, data: { id: 'test-approval', outcome } },
    ] : []),
  ]

  const specFor = (presetId: string) => {
    const spec = ws.agents.get(presetId)
    if (!spec) throw new Error(`Unknown preset: ${presetId}`)
    return spec
  }

  const harness: BackendHarness = {
    ctx,
    root,
    activePlugins,
    presetIds: BUILTIN_PRESET_IDS,
    activatePreset(presetId: string, topicId = 'topic-harness'): ActivatedSession {
      const key = `${topicId}\u0000${presetId}`
      const cached = sessions.get(key)
      if (cached) return cached
      specFor(presetId)
      ensureTopic(topicId)
      const parent = isBuiltinSubagentPreset(presetId)
        ? harness.activatePreset(BUILTIN_SUBAGENT_PARENTS[presetId][0], topicId)
        : undefined
      const sessionId = sessionIdFor(presetId, topicId)
      ws.bindSession({
        sessionId,
        topicId,
        presetId,
        title: presetId,
        state: 'active',
        ...(parent ? { parentSessionId: parent.sessionId } : {}),
      })
      ws.activateBinding(sessionId)
      const activated: ActivatedSession = {
        sessionId,
        topicId,
        presetId,
        ...(parent ? { parentSessionId: parent.sessionId } : {}),
      }
      sessions.set(key, activated)
      return activated
    },
    toolsFor(presetId: string): readonly ToolDefinition[] {
      return ctx.werdenAgents.domainFor(specFor(presetId)).tools
    },
    toolNamesFor(presetId: string): readonly string[] {
      return harness.toolsFor(presetId).map(tool => tool.name)
    },
    hasTool(presetId: string, toolName: string): boolean {
      return harness.toolNamesFor(presetId).includes(toolName)
    },
    domainIds(): readonly string[] {
      return ctx.werdenAgents.listDomains().map(domain => domain.presetId).sort()
    },
    async callTool(presetId, toolName, input, callOptions = {}) {
      const definition = harness.toolsFor(presetId).find(tool => tool.name === toolName)
      if (!definition) {
        throw new Error(
          `Preset ${presetId} does not expose ${toolName}; available: ${harness.toolNamesFor(presetId).join(', ') || '(none)'}`,
        )
      }
      const sessionId = callOptions.sessionId ?? harness.activatePreset(presetId).sessionId
      // Provenance-aware tools read the root host turn from these synthetic events.
      const events = provenanceEvents(toolName, callOptions.fixtureToolOutcome)
      const runContext = {
        name: toolName,
        callId: 'root',
        rootCallId: 'root',
        agent: { id: sessionId, session: { snapshotEvents: () => events } },
        signal: callOptions.signal ?? new AbortController().signal,
      } as unknown as ToolRunContext
      return definition.execute(input as never, runContext)
    },
    async dispose() {
      await ctx.fiber.dispose()
      if (ownsRoot) rmSync(root, { recursive: true, force: true })
    },
  }

  return harness
}
