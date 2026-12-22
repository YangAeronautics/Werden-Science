import type { IdeaDocument } from '@werden-science/dsh-contracts'

export const lenses = ['problem_vs_solution','abstraction_ladder','tension_hunting','cross_pollination','what_changed','failure_boundary','simplicity_test','stakeholder_rotation','compose_decompose','two_sentence_test'] as const
export const candidates = Array.from({length:10},(_,i)=>({id:`I${i}`,title:`Idea ${i}`,lens:lenses[i%10]!,originMode:'problem_first' as const,ifThenDraft:`If treatment ${i} is applied then outcome ${i} changes`,summary:'A sufficiently distinct research mechanism',status:'raw' as const}))
export const card = (i:number, rec:'shortlist'|'wildcard'|'revise'|'eliminate'='shortlist', axis:'object'|'none'='object') => ({
  id:`S${i}`, candidateId:`I${i}`, round:1, reviewerAgentId:'forged',
  l0QuestionGate:{canWriteIfThen:true,falsifiableByData:true,verdict:'pass' as const,note:'falsifiable'},
  finer:Object.fromEntries(['feasible','interesting','novel','ethical','relevant'].map(d=>[d,{score:d==='interesting'||d==='novel'?5:4,reason:'Specific argument'}])),
  l2Novelty:{kind:'mechanism_shift' as const,closestPriorWorks:[1,2,3].map(n=>({title:`Prior ${n}`,differingAxis:axis,diffNote:'Mechanism differs'})),retrievalVerified:true},
  l1ImportancePrompts:{whoHurtsHint:'Patients',decisionChangedHint:'Choose treatment'},
  feasibility:{lifecycleMonths:'6',computeRisk:'green' as const,dataRisk:'green' as const,engineeringRisk:'yellow' as const,timelineRisk:'green' as const},
  recommendation:rec,
})
export const winner = (id:string): IdeaDocument['selected'][number] => ({
  candidateId:id, title:`Winner ${id}`, contributionType:'novel_method',
  twoSentenceStory:{problemAndConsequence:'A real problem matters',methodAndWhyItWorks:'A new mechanism explains it'},
  l1ResearcherSignoff:{whoHurts:'Patients',whoseDecisionChanges:'Clinicians',stillCareIn3Years:true,confirmedByUser:true},
  hypothesisContract:{subkind:'empirical',mainHypothesis:{statement:'If A then B',scopeConditions:'In scope',mechanism:'Mechanism',predictedOutcome:'B rises'},
    rivals:[{label:'H0',kind:'null',statement:'No effect',contrastingPrediction:'No change'}],killCriterion:'If no effect',minimumDiscriminatingTest:'Randomized test'},
  outcomeState:'ready_to_test',
})
