import { describe, it, expect } from 'vitest'
import { lookupSelection, mcpServers, modelKey, modelProviders, type ModelCatalog } from '../src/client/composer-catalog.ts'

describe('host model and MCP catalogs', () => {
  const catalog: ModelCatalog = {default:{provider:'p',model:'m'},routableProviders:['p','p2'], groups:[
    {id:'p',name:'First',models:[{id:'m',name:'M',reasoning:{efforts:[{id:'think-more',name:'高'}]}}]},
    {id:'p2',name:'Second',models:[{id:'m',name:'M2'}]}, {id:'offline',name:'Offline',models:[]},
  ]}
  it('routes duplicate model names by provider and retains string effort ids without manufacturing levels', () => {
    const [first,second] = modelProviders(catalog)
    expect(first?.models[0]?.id).not.toEqual(second?.models[0]?.id)
    expect(modelProviders(catalog)).toHaveLength(2)
    expect(lookupSelection(catalog,modelKey(catalog.default),'think-more')).toEqual({...catalog.default,reasoningEffort:'think-more'})
    expect(() => lookupSelection(catalog,modelKey(catalog.default),'high')).toThrow()
    expect(() => lookupSelection(null,'pretend')).toThrow()
  })
  it('does not advertise a connected MCP or known tool count without a host fact', () => {
    expect(mcpServers(null)).toEqual([])
    expect(mcpServers({servers:[{name:'offline',configured:true,state:'disabled'}, {name:'restarting',configured:true,state:'reconnecting'}]})).toMatchObject([{status:'idle',enabled:false},{status:'connecting'}])
    expect(mcpServers({servers:[{name:'offline',configured:true,state:'disabled'}]})[0]).not.toHaveProperty('toolCount')
  })
})
