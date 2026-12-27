import { describe, expect, it } from 'vitest'

// Launched by credential-env.spec.ts with fake ANTHROPIC_* values in the parent environment.
// Matched by the root include pattern, so it is inert unless WERDEN_CREDENTIAL_PROBE=1 is set by that parent.
describe.runIf(process.env.WERDEN_CREDENTIAL_PROBE === '1')('credential env probe', () => {
  it('cannot read the injected fake Anthropic credentials', () => {
    expect(process.env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(process.env.ANTHROPIC_BASE_URL).toBeUndefined()
  })
})
