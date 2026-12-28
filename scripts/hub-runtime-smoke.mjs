import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile, realpath } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { hostAuthenticatedUrl } from './host-web-auth.mjs'

const presetId = 'werden-literature'
const oldSkill = 'bayesian-inference'
const newSkill = 'spectral-analysis'

// Validate model-visible data only. A marker in a user message cannot stand in for a role override.
export function assertHubRequest(request, expected, other) {
  const system = [request.system, ...request.messages.filter(m => ['system','developer'].includes(m.role)).flatMap(m => m.content.map(b => b.text))].filter(Boolean).join('\n')
  const visible = JSON.stringify([request.system, request.messages, request.tools])
  for (const item of [expected.prompt, expected.skill.id, expected.skill.name, expected.skill.description]) {
    assert(item && system.includes(item), `Missing role or index field: ${item}`)
  }
  assert(!visible.includes(other.prompt) && !visible.includes(other.skill.id), 'Request contains another revision')
  for (const {skill} of [expected, other]) {
    assert(skill.body?.length > 12)
    assert(!visible.includes(skill.body) && !visible.includes(skill.body.slice(0, 12)), `Skill body leaked: ${skill.id}`)
  }
  assert(request.tools.some(t => t.name === 'skill'), 'Scoped skill reader missing')
}

async function* reply(signal) {
  signal?.throwIfAborted()
  const text = 'hub-smoke-ok'
  yield {type:'block-start',index:0,blockType:'text'}
  yield {type:'text-delta',index:0,text}
  yield {type:'block-end',index:0,block:{type:'text',text}}
  yield {type:'finish',reason:{kind:'stop'}}
}

async function ownerApi(ctx, signal) {
  const origin = ctx.webServer.getOrigin()
  assert.equal(new URL(origin).hostname,'127.0.0.1')
  const login = await fetch(hostAuthenticatedUrl(ctx, origin),{redirect:'manual',signal})
  assert.equal(login.status,303)
  const cookie = login.headers.getSetCookie()[0]?.split(';')[0]
  assert(cookie,'Missing owner cookie')
  async function request(route,data,owner=true) {
    return fetch(`${origin}/werden/api/${route}`,{method:'POST', redirect:'error', headers:{'content-type':'application/json',origin,...(owner ? {cookie} : {})},body:JSON.stringify(data),signal})
  }
  const denied = await request('agents/get',{id:presetId},false)
  assert([401,403].includes(denied.status),`Missing owner admission for agents/get: HTTP ${denied.status} (${denied.headers.get('content-type')})`)
  const rpcId = randomUUID(), method = 'werden/agents/list'
  const rpc = await fetch(`${origin}/api/${method}`,{method:'POST',redirect:'error',headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify({type:'client-request',rpcId,method,payload:{}}),signal})
  assert.equal(rpc.status,200,'Owner roster RPC failed')
  const roster = await rpc.json()
  assert.equal(roster.type,'server-response'); assert.equal(roster.rpcId,rpcId)
  assert(roster.result.ok && roster.result.value.some(member => member.id === presetId),'Owner roster missing member')
  return async (route,data) => {
    const response = await request(route,data)
    const value = await response.json()
    assert.equal(response.status,200, `${route}: ${response.status} ${value?.code ?? ''} ${value?.message ?? ''}`)
    return value
  }
}

export async function runHubRuntime(ctx, root, resume) {
  assert.match(basename(root),/^werden-smoke-[\w-]+$/)
  assert.equal(await realpath(ctx.profileContext.home),join(root,'dsh'))
  assert(!process.env.DEEPSEEK_API_KEY)
  const signal = AbortSignal.timeout(40000)
  const api = await ownerApi(ctx,signal)
  const statePath = join(root,'hub-receipt.json')
  const state = resume ? JSON.parse(await readFile(statePath,'utf8')) : {topicId:randomUUID(),oldPrompt:`hub-old-${randomUUID()}`,newPrompt:`hub-new-${randomUUID()}`}
  const old = {prompt:state.oldPrompt,skill:await api('catalog/skill',{id:oldSkill})}
  const fresh = {prompt:state.newPrompt,skill:await api('catalog/skill',{id:newSkill})}
  const calls = new Map()
  const off = ctx.on('llm/stream', options => {
    if (!options.purpose) {
      const rows = calls.get(options.sessionId) ?? []
      rows.push(structuredClone({system:options.system, messages:options.messages, tools:options.tools}))
      calls.set(options.sessionId,rows)
    }
    return reply(options.signal) // Terminal handler also covers auxiliary requests.
  })
  const expectTurn = async (binding,expected,other, priorTurns = 0) => {
    const question = `请简短确认 ${randomUUID()}`
    await api(`sessions/${binding.sessionId}/prompt`,{text:question})
    const session = () => ctx.agents.get(binding.sessionId)?.session
    while ((session()?.snapshotEvents().filter(e => e.type === 'turn/end').length ?? 0) <= priorTurns) {
      signal.throwIfAborted(); await delay(50)
    }
    assert.equal(session().header.agentPreset,presetId)
    const requests = calls.get(binding.sessionId) ?? []
    assert.equal(requests.length,1,'Expected one primary model request')
    assert(JSON.stringify(requests[0].messages.filter(m => m.role === 'user')).includes(question),'Model missed current prompt')
    assertHubRequest(requests[0],expected,other)
    assert(session().deriveMessages().some(m => m.role === 'assistant' && m.content.some(b => b.text === 'hub-smoke-ok')))
  }
  try {
    if (!resume) {
      ctx.werdenWorkspace.upsertTopic({id:state.topicId,slug:'hub-smoke',title:'Hub smoke',phase:'surveying',updatedAt:Date.now()})
      const save = (row,variant) => api('agents/save',{expectedRevision:row.revision,spec:{...row,systemPrompt:variant.prompt,skills:[variant.skill.id]}})
      const open = () => api('sessions',{presetId,topicId:state.topicId,fresh:true})
      const oldRevision = await save(await api('agents/get',{id:presetId}),old)
      state.old = await open(); assert.equal(state.old.agentRevision,oldRevision.revision)
      await expectTurn(state.old,old,fresh)
      const newRevision = await save(oldRevision,fresh)
      state.fresh = await open(); assert.equal(state.fresh.agentRevision,newRevision.revision)
      assert.equal(newRevision.revision,oldRevision.revision+1)
      assert.notEqual(state.old.sessionId,state.fresh.sessionId)
      await expectTurn(state.fresh,fresh,old)
      await writeFile(statePath,JSON.stringify(state),{flag:'wx'})
    } else {
      // Previous worker exited. Verify a persisted first turn and an actual second model call.
      assert(!ctx.agents.get(state.old.sessionId),'Old agent unexpectedly live before reopening')
      const binding = await api('sessions',{presetId,topicId:state.topicId,sessionId:state.old.sessionId})
      assert.equal(binding.sessionId,state.old.sessionId); assert.equal(binding.agentRevision,state.old.agentRevision)
      assert.equal((await api('agents/get',{id:presetId})).revision,state.fresh.agentRevision)
      await expectTurn(binding,old,fresh,1)
    }
    return {model:'scripted',sessionId:(resume ? state.old : state.fresh).sessionId,revision:(resume ? state.old : state.fresh).agentRevision,skill:(resume ? old : fresh).skill.id,indexOnly:true,coldResume:resume}
  } finally { off() }
}

export async function checkHubPage(ctx,load,browserPath) {
  const playwright = await load('playwright-core')
  const {chromium} = playwright.default ?? playwright
  const browser = await chromium.launch({executablePath:browserPath,headless:true})
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(15000)
    await page.goto(hostAuthenticatedUrl(ctx))
    const entry = page.locator('[data-werden-entry]')
    await entry.waitFor()
    const overlay = page.getByRole('dialog').filter({hasText:/预览版|preview/i})
    // A first run shows a preview notice behind a full-stage mask; its own buttons are the only way through.
    for (let attempt = 0; attempt < 5; attempt++) {
      const visible = await overlay.first().isVisible().catch(() => false)
      if (!visible) break
      const buttons = overlay.first().getByRole('button')
      const count = await buttons.count()
      const buttonInfo = []
      for (let probe = 0; probe < count; probe++) {
        const candidate = buttons.nth(probe)
        buttonInfo.push({ text: await candidate.innerText().catch(() => ''), aria: await candidate.getAttribute('aria-label').catch(() => null), disabled: await candidate.isDisabled().catch(() => true) })
      }
      console.error(`[hub-browser] notice ${attempt + 1}: ${count} button(s) ${JSON.stringify(buttonInfo)}`)
      let clicked = false
      for (let index = 0; index < count; index++) {
        const button = buttons.nth(index)
        if (!(await button.isVisible().catch(() => false)) || !(await button.isEnabled().catch(() => false))) continue
        await button.click({timeout:3000}).catch(error => console.error(`[hub-browser] button ${index}: ${error.message.split('\n')[0]}`))
        clicked = true
        break
      }
      if (!clicked) break
      await page.waitForTimeout(400)
    }
    if (await overlay.first().isVisible().catch(() => false)) {
      const text = await overlay.first().innerText().catch(() => '')
      throw new Error(`宿主预览版说明未被自身按钮关闭：${text.replace(/\s+/g,' ').slice(0,200)}`)
    }
    await entry.click()
    const ui = page.locator('[data-werden-ui]')
    const member = ctx.werdenWorkspace.agents.get(presetId).name
    await ui.getByRole('button',{name:'智能体',exact:true}).click()
    await ui.getByText(member,{exact:true}).first().waitFor()
    await ui.getByRole('button',{name:'科研能力库',exact:true}).click()
    await ui.getByText('证据摘录与核对',{exact:true}).first().waitFor()
    return {teamMember:member,catalogSkill:'证据摘录与核对'}
  } finally { await browser.close() }
}
