import { expect, vi } from 'vitest'

/** Poll only in tests: an enqueue receipt is not parse evidence. */
export async function awaitParsedPaper(run: (name: string, args: Record<string, unknown>) => Promise<unknown>, paperId: string) {
  const receipt = await run('werden_paper_parse', { paperId }) as { jobId: string; queued: boolean }
  expect(receipt).toMatchObject({ jobId: expect.any(String), queued: true })
  return vi.waitFor(async () => {
    const result = await run('werden_paper_parse_status', { jobId: receipt.jobId }) as { status: string; parseId: string; reason: string | null }
    expect(result.status, result.reason ?? '').toMatch(/^(completed|degraded)$/)
    expect(result.parseId).toEqual(expect.any(String))
    return result
  }, { timeout: 30_000 })
}
