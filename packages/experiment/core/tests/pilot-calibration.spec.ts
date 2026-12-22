import { expect, it } from 'vitest'
import type { PilotCalibration } from '@werden-science/dsh-contracts'
import { createEmptyExperimentDocument, transformExperiment } from '../src/engines.ts'

const valid: PilotCalibration = {
  required: true, baseline: 'A0', calibrationTaskIds: ['probe1', 'probe2'], attempted: 2, passed: 1,
  actionableFailures: 1, checkerValidated: true, holdoutIsolated: true, decision: 'pass', evidenceHash: 'a'.repeat(64),
}
function lock(changes: Partial<PilotCalibration>, maxCalls = 10) {
  const protocol = { objective: 'Test repair', calibration: { ...valid, ...changes }, apiBudget: { maxCalls, maxTokens: 5000 } }
  return transformExperiment('lock_protocol', createEmptyExperimentDocument(), { protocol }, async () => Buffer.alloc(0))
}
it('locks an actionable pilot and preserves calibration and budget', async () => {
  await expect(lock({})).resolves.toMatchObject({ protocol: { calibration: valid, apiBudget: { maxCalls: 10 }, lock: { locked: true } } })
})
it.each([
  { passed: 2, actionableFailures: 0 }, { passed: 0, actionableFailures: 0 }, { checkerValidated: false },
  { holdoutIsolated: false }, { calibrationTaskIds: ['same', 'same'] }, { decision: 'redesign' as const },
])('requires redesign for %o', async changes => {
  await expect(lock(changes)).rejects.toMatchObject({ code: 'CALIBRATION_REDESIGN' })
})
it('stops on inconclusive calibration or spent budget and requires an explicit exemption reason', async () => {
  await expect(lock({ decision: 'inconclusive' })).rejects.toMatchObject({ code: 'CALIBRATION_INCONCLUSIVE' })
  await expect(lock({}, 2)).rejects.toMatchObject({ code: 'API_BUDGET_EXHAUSTED' })
  await expect(lock({ required: false })).rejects.toThrow('notApplicableReason')
  await expect(lock({ required: false, notApplicableReason: 'External import' })).resolves.toBeDefined()
})
