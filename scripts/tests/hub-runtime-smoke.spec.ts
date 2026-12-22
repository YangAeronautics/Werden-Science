import { describe, expect, it } from 'vitest'
import { assertHubRequest } from '../hub-runtime-smoke.mjs'

const make = (n: string) => ({prompt:`role-${n}`,skill:{id:`id-${n}`,name:`name-${n}`,description:`desc-${n}`,body:`${n}-private-body-fulltext`}})
const current = make('current'), previous = make('previous')
const request = () => ({system:[current.prompt,current.skill.id,current.skill.name,current.skill.description].join('\n'),messages:[{role:'user',content:[{type:'text',text:'question'}]}],tools:[{name:'skill'}]})

describe('hub model request evidence',()=>{
  it('accepts compact selected index and scoped reader',()=>expect(()=>assertHubRequest(request(),current,previous)).not.toThrow())
  it.each([current.skill.body,previous.skill.body,previous.prompt,previous.skill.id])('rejects leaked or stale request data %s',text=>{
    const input=request(); input.messages[0]!.content[0]!.text=text
    expect(()=>assertHubRequest(input,current,previous)).toThrow()
  })
  it('requires the role and skill in the system context, not echoed user text',()=>{
    const input=request(); input.messages[0]!.content[0]!.text=input.system;input.system=''
    expect(()=>assertHubRequest(input,current,previous)).toThrow(/Missing role/)
  })
  it('rejects missing reader',()=>{
    const input=request();input.tools=[];expect(()=>assertHubRequest(input,current,previous)).toThrow(/reader/)
  })
})
