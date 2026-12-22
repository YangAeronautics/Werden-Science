import { describe, expect, it } from 'vitest'
import { attack, newFunnel, revise, scoreCandidates, selectWinners, upsertCandidates, winnerProposal } from '../src/funnel.ts'
import { candidates, card, winner } from './fixtures.ts'

const unsigned = (id: string) => ({ ...winner(id), l1ResearcherSignoff: { ...winner(id).l1ResearcherSignoff, confirmedByUser: false } })

describe('idea funnel domain rules',()=>{
  it('requires 10–20 raw, falsifiable and uniquely identified candidates and freezes the pool once review starts',()=>{
    expect(()=>upsertCandidates(newFunnel('Study treatment'),candidates.slice(0,9))).toThrow('10–20')
    expect(()=>upsertCandidates(newFunnel('Study treatment'),candidates.map((x,i)=>i?x:{...x,ifThenDraft:'We should build a product'}))).toThrow('if…then')
    expect(()=>upsertCandidates(newFunnel('Study treatment'),[...candidates,{...candidates[0],title:'duplicate'}])).toThrow('唯一')
    const doc=upsertCandidates(newFunnel('Study treatment'),candidates)
    expect(doc.candidates).toHaveLength(10)
    expect(upsertCandidates(doc,[{...candidates[0],title:'rewrite'}]).candidates).toHaveLength(10)
    expect(()=>upsertCandidates({...doc,context:{...doc.context,stage:'scoring'}},candidates)).toThrow('盲审开始后')
  })
  it('computes scores, forces an eligible wildcard, caps finalists, then enforces Steel-man and revision protocol',()=>{
    let doc=upsertCandidates(newFunnel('Study treatment'),candidates)
    doc=scoreCandidates(doc,candidates.map((_,i)=>card(i,i===9?'revise':'shortlist')))
    expect(doc.context.stage).toBe('scoring')
    expect(doc.scorecards[0]!.reviewerAgentId).toBe('werden-ideation-referee')
    expect(doc.scorecards[0]!.finer.average).toBe(4.4)
    expect(doc.candidates.filter(x=>['shortlisted','wildcard'].includes(x.status))).toHaveLength(5)
    expect(doc.candidates.filter(x=>x.status==='wildcard')).toHaveLength(1)
    expect(doc.candidates.find(x=>x.status==='wildcard')!.id).toBe('I0')
    const row={round:1,candidateId:'I0',steelMan:'The strongest causal account',attacks:[{id:'A1',severity:'MAJOR' as const,failureMode:'selection bias',critique:'Selection could explain the signal',defenseHint:'Randomize allocation'}]}
    doc=attack(doc,row)
    expect(doc.context.stage).toBe('iterating')
    expect(()=>winnerProposal(doc,[unsigned('I0')])).toThrow('对抗及回应')
    doc=revise(doc,'I0',1,{summaryOfChanges:'Added random assignment',addressedAttackIds:['A1'],remainingRisks:['small sample'],updatedIfThen:'If random assignment is used then outcome changes'})
    doc=attack(doc,{...row,round:2})
    expect(doc.iterations).toHaveLength(2)
  })
  it('deterministically eliminates L0/L2 collisions, blocks CRITICAL until R2 clears, and keeps dead_end closed',()=>{
    let doc=upsertCandidates(newFunnel('Study treatment'),candidates)
    doc=scoreCandidates(doc,candidates.map((_,i)=>card(i,'shortlist',i===0?'none':'object')))
    expect(doc.candidates[0]!.status).toBe('eliminated')
    const fatal={round:1,candidateId:'I1',steelMan:'Best case',attacks:[{id:'fatal',severity:'CRITICAL' as const,failureMode:'not measurable',critique:'Data contradict the mechanism',defenseHint:'Add control baseline'}]}
    doc=attack(doc,fatal)
    expect(doc.candidates.find(x=>x.id==='I1')!.status).toBe('iterating')
    expect(doc.candidates.find(x=>x.id==='I1')!.statusNote).toContain('Data contradict')
    doc=revise(doc,'I1',1,{summaryOfChanges:'Added equal-budget control baseline',addressedAttackIds:['fatal'],remainingRisks:['narrow scope'],updatedIfThen:'If controlled baseline is compared then effect isolates'})
    expect(()=>winnerProposal(doc,[unsigned('I1')])).toThrow('未熔断')
    const r2={round:2,candidateId:'I1',steelMan:'Controlled case holds',attacks:[{id:'minor1',severity:'MINOR' as const,failureMode:'scope',critique:'Clarify Mach range',defenseHint:'Limit to Ma 5-6.5'}]}
    doc=attack(doc,r2)
    doc=revise(doc,'I1',2,{summaryOfChanges:'Narrowed Mach range',addressedAttackIds:['minor1'],remainingRisks:[],updatedIfThen:'If Ma is in 5-6.5 then controlled effect holds'})
    expect(winnerProposal(doc,[unsigned('I1')]).winners).toHaveLength(1)
    const closed={...doc,candidates:doc.candidates.map(c=>c.id==='I2'?{...c,status:'dead_end' as const}:c)}
    expect(()=>revise(closed,'I2',1,{summaryOfChanges:'x',addressedAttackIds:['a'],remainingRisks:[],updatedIfThen:'If A then B'})).toThrow('尚未回应')
  })
  it('supports single-candidate refine mode without requiring a 10-candidate sea election or wildcard',()=>{
    let doc=upsertCandidates(newFunnel('Decouple peak heat flux and transition', 'refine'),[candidates[0]!])
    expect(doc.context.mode).toBe('refine')
    expect(doc.candidates).toHaveLength(1)
    const lowCard={...card(0,'shortlist'),finer:{...card(0,'shortlist').finer,novel:{score:3,reason:'focused'},interesting:{score:3,reason:'solid'}}}
    doc=scoreCandidates(doc,[lowCard])
    expect(doc.context.stage).toBe('scoring')
    doc=attack(doc,{round:1,candidateId:'I0',steelMan:'Focused mechanism',attacks:[{id:'R1A1',severity:'MAJOR' as const,failureMode:'crossflow',critique:'Check Mach 8',defenseHint:'Narrow range'}]})
    doc=revise(doc,'I0',1,{summaryOfChanges:'Scoped to Ma 5-6.5',addressedAttackIds:['R1A1'],remainingRisks:[],updatedIfThen:'If spanwise bluntness varies then transition shifts'})
    expect(winnerProposal(doc,[unsigned('I0')]).winners).toHaveLength(1)
  })
  it('requires researcher confirmation and the complete test contract before committing winners',()=>{
    let doc=upsertCandidates(newFunnel('Study treatment'),candidates)
    doc=scoreCandidates(doc,candidates.map((_,i)=>card(i,i<4?'shortlist':'revise')))
    const row={round:1,candidateId:'I0',steelMan:'Best',attacks:[{id:'A',severity:'MINOR' as const,failureMode:'small sample',critique:'Power risk',defenseHint:'Increase n'}]}
    doc=attack(doc,row)
    doc=revise(doc,'I0',1,{summaryOfChanges:'Increase sample',addressedAttackIds:['A'],remainingRisks:[],updatedIfThen:'If treatment is assigned then outcome changes'})
    expect(() => winnerProposal(doc,[winner('I0')])).toThrow('不得代替研究者确认')
    const w = unsigned('I0')
    expect(() => winnerProposal(doc, [{ ...w, hypothesisContract: { ...w.hypothesisContract, rivals: [] } }])).toThrow('竞争解释')
    expect(() => winnerProposal(doc, [{ ...w, hypothesisContract: { ...w.hypothesisContract, minimumDiscriminatingTest: '' } }])).toThrow('最小判别实验')
    expect(() => winnerProposal(doc, [{ ...w, hypothesisContract: { ...w.hypothesisContract, mainHypothesis: { ...w.hypothesisContract.mainHypothesis, mechanism: ' ' } } }])).toThrow('完整 H1')
    const proposal = winnerProposal(doc, [w])
    expect(proposal.winners[0]?.l1ResearcherSignoff.confirmedByUser).toBe(false)
    expect(proposal.summary).toContain('R1 回应')
    expect(() => selectWinners(doc, { ...proposal, status: 'pending' } as never)).toThrow('decision')
    expect(doc.context.stage).toBe('iterating')
  })
  it('rejects mismatched L0 verdicts and a review that leaves no eligible wildcard',()=>{
    const doc=upsertCandidates(newFunnel('Study treatment'),candidates)
    const gate={...card(0),id:'SX',l0QuestionGate:{canWriteIfThen:true,falsifiableByData:true,verdict:'solution_only' as const,note:'solution only'}}
    expect(()=>scoreCandidates(doc,[gate])).toThrow('L0')
    expect(()=>scoreCandidates(doc,[{ ...card(0), id: 'S2', round: 2 }, card(0)])).toThrow('轮次必须递增')
    const lows=candidates.map((_,i)=>({...card(i,'shortlist'),id:`L${i}`,finer:{...card(i,'shortlist').finer,novel:{score:2,reason:'incremental'}}}))
    expect(()=>scoreCandidates(doc,lows)).toThrow('黑马')
  })
})
