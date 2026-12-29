import type { Context } from '@deepseek-ai/cordis'
import { isBuiltinPreset, type AgentRevision } from '@werden-science/dsh-contracts'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { nativePresetId, type Orchestrator } from './orchestrator.ts'
import { isReviewerRevision } from './role-tools.ts'

interface PresetPluginEntry {
  id: string
  name: string
  group?: boolean
  isolate?: Record<string, boolean>
  disabled?: boolean
  config?: unknown
}

const MINIMAL_CUSTOM_PLUGINS: PresetPluginEntry[] = [
  { id: 'tool-skill', name: '@deepseek-ai/dsh-tool-skill', config: { catalogDescriptionMaxLength: 1200 } },
  { id: 'tool-todo', name: '@deepseek-ai/dsh-tool-todo', config: { allowParallelInProgress: true } },
]

function buildResearchCustomPlugins(spec: AgentRevision): PresetPluginEntry[] {
  // Partial mock revisions without permissions keep the minimal two-plugin baseline.
  if (!spec.permissions) return MINIMAL_CUSTOM_PLUGINS
  const readOnly = isReviewerRevision(spec) || spec.permissions.default === 'restrict' || spec.permissions.default === 'deny'
  const isWin = process.platform === 'win32'
  return [
    {
      id: 'tool-fs',
      name: '@deepseek-ai/dsh-tool-fs',
      config: { read: true, readImage: true, write: !readOnly, edit: !readOnly, applyPatch: false },
    },
    {
      id: 'tool-fs-search',
      name: '@deepseek-ai/dsh-tool-fs-search',
      config: { sampleOverCapGlobResults: false },
    },
    {
      id: 'tool-todo',
      name: '@deepseek-ai/dsh-tool-todo',
      config: { allowParallelInProgress: true },
    },
    {
      id: 'tool-web',
      name: '@deepseek-ai/dsh-tool-web',
      config: { fetch: true, searchTimeoutMs: 60_000 },
    },
    { id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' },
    {
      id: 'shell',
      name: 'cordis:group',
      group: true,
      isolate: { shell: true },
      config: isWin
        ? [
            { id: 'pwsh-sandbox', name: '@deepseek-ai/dsh-pwsh-sandbox' },
            { id: 'tool-pwsh', name: '@deepseek-ai/dsh-tool-pwsh' },
          ]
        : [
            { id: 'bash-sandbox', name: '@deepseek-ai/dsh-bash-sandbox' },
            { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash' },
          ],
    },
    { id: 'tool-jobs', name: '@deepseek-ai/dsh-tool-jobs' },
    { id: 'tool-present', name: '@deepseek-ai/dsh-tool-present' },
    {
      id: 'tool-skill',
      name: '@deepseek-ai/dsh-tool-skill',
      config: { catalogDescriptionMaxLength: 1200 },
    },
  ]
}

/** A custom identity has one native declaration. Its session-local contributions use the pinned fact. */
export async function installCustomPresets(ctx:Context, service:Orchestrator) {
  const registry=ctx.get('agentPresets') as undefined | {
    register(def:{id:string;name:string;description:string;plugins:PresetPluginEntry[]}):Promise<()=>Promise<void>>
    resolve(id:string):Promise<{broken?:string}>
    select(agent:unknown,id:string):Promise<string>
  }
  if(!registry) return
  const loads=new Map<string,Promise<void>>()
  const releases:Array<()=>Promise<void>>=[]
  let closed=false
  async function registerWithFallback(id: string, spec: AgentRevision): Promise<() => Promise<void>> {
    const primary = buildResearchCustomPlugins(spec)
    const off = await registry!.register({ id, name: spec.name, description: spec.role, plugins: primary })
    const meta = await registry!.resolve(id).catch(async error => { await off(); throw error })
    if (!meta.broken) return off
    await off()
    if (primary === MINIMAL_CUSTOM_PLUGINS) throw new HarnessError(meta.broken, 'PRESET_UNAVAILABLE')
    const fallbackOff = await registry!.register({ id, name: spec.name, description: spec.role, plugins: MINIMAL_CUSTOM_PLUGINS })
    const fallbackMeta = await registry!.resolve(id).catch(async error => { await fallbackOff(); throw error })
    if (fallbackMeta.broken) {
      await fallbackOff()
      throw new HarnessError(fallbackMeta.broken, 'PRESET_UNAVAILABLE')
    }
    return fallbackOff
  }
  function prepare(spec:AgentRevision) {
    const id=nativePresetId(spec.id)
    if(closed) return Promise.reject(new HarnessError('预设服务已卸载','PRESET_UNAVAILABLE'))
    const old=loads.get(id)
    if(old) return old
    const load=registerWithFallback(id, spec).then(off => {
      releases.push(off)
    }).catch(error=>{loads.delete(id);throw error})
    loads.set(id,load)
    return load
  }
  service.prepareCustomPreset=prepare
  ctx.effect(()=>async()=>{
    closed=true
    delete service.prepareCustomPreset
    await Promise.allSettled(loads.values())
    for(const off of releases.reverse()) await off()
    loads.clear()
  })
  // Cold resume must also work after the logical role was archived or switched runtime.
  const saved=[...service.ws.agents.list(),...service.ws.listBindings().filter(b=>b.state!=='archived').map(b=>service.pinned(b))]
  for(const spec of saved) {
    if(!isBuiltinPreset(spec.id)&&spec.runtime==='dsh-native') await prepare(spec).catch(error=>service.ws.appendEvent('preset-rejected',{id:spec.id,reason:String(error)}))
  }
  const pending=new Set<string>()
  const hooks=ctx as unknown as {on(name:'agent-preset/selected',fn:(id:string,preset:string)=>void):void}
  hooks.on('agent-preset/selected',(id,actual)=>{
    const b=service.ws.getBinding(id)
    if(!b||b.state==='archived'||pending.has(id)) return
    const target=nativePresetId(b.presetId)
    if(target===actual) return
    const runtime=ctx.get('agents')
    const agent=runtime?.get(id as Parameters<NonNullable<typeof runtime>['get']>[0])
    if(!agent) return
    pending.add(id)
    void registry!.select(agent,target).catch((error:Error)=>service.ws.appendEvent('preset-correction-failed',{sessionId:id,message:error.message})).finally(()=>pending.delete(id))
  })
}
