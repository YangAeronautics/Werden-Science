import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import type { ManagedRunRecord } from '@werden-science/dsh-contracts'
import { SqlManagedRunStore } from '../src/index.ts'

function runRecord(runId: string): ManagedRunRecord {
  const now = Date.now()
  return {
    runId,
    objectId: 'exp-1',
    topicId: 't1',
    targetId: 'algolab',
    label: runId,
    role: 'main',
    state: 'queued',
    gpuCount: 1,
    allocatedGpuIds: [4],
    command: { executable: 'python3', args: ['run.py'] },
    params: {},
    assetIds: [],
    handle: { runId, targetId: 'algolab', targetKind: 'ssh', runDir: `/tmp/${runId}`, processToken: 'tok' },
    createdAt: now,
    updatedAt: now,
  }
}

it('carries the unknown-start marker through updates until it is stamped or cleared', () => {
  const db = new DatabaseSync(':memory:')
  try {
    const store = new SqlManagedRunStore(db, fn => fn())
    store.reserveRun(runRecord('run-marker'), 1)
    expect(store.get('run-marker')!.startOutcomeUnknownAt).toBeUndefined()

    // A start command went out but never came back: the marker says the answer is still open.
    const stamped = store.update('run-marker', { startOutcomeUnknownAt: 1234, errorTail: '启动结果未知' })
    expect(stamped.startOutcomeUnknownAt).toBe(1234)

    // An unrelated update must not drop it, or a later status check would treat absence as proof.
    expect(store.update('run-marker', { state: 'queued' }).startOutcomeUnknownAt).toBe(1234)

    // A status check that found a record at the target settles it, and only then is the marker cleared.
    const cleared = store.update('run-marker', { state: 'running', startOutcomeUnknownAt: null })
    expect(cleared.startOutcomeUnknownAt).toBeUndefined()
    expect(cleared.state).toBe('running')
    // Clearing it is not the same as leaving it alone.
    expect(store.update('run-marker', { state: 'running' }).startOutcomeUnknownAt).toBeUndefined()
  } finally {
    db.close()
  }
})

it('clears an explanation that no longer applies, and keeps one that was not mentioned', () => {
  const db = new DatabaseSync(':memory:')
  try {
    const store = new SqlManagedRunStore(db, fn => fn())
    store.reserveRun(runRecord('run-explanation'), 1)

    const explained = store.update('run-explanation', { state: 'running', errorTail: '仍有进程在执行' })
    expect(explained.errorTail).toBe('仍有进程在执行')
    // An update that says nothing about the explanation leaves it as it is.
    expect(store.update('run-explanation', { state: 'running' }).errorTail).toBe('仍有进程在执行')

    // The run settled without a reason of its own: the earlier explanation is stale and must go.
    const settled = store.update('run-explanation', { state: 'completed', errorTail: null, exitCode: 0 })
    expect(settled.errorTail).toBeUndefined()
    expect(settled.exitCode).toBe(0)
    expect(store.get('run-explanation')!.errorTail).toBeUndefined()

    // A run that ended with a reason keeps it.
    store.update('run-explanation', { state: 'failed', errorTail: '脚本断言失败' })
    expect(store.update('run-explanation', { state: 'failed', exitCode: 3 }).errorTail).toBe('脚本断言失败')
  } finally {
    db.close()
  }
})
