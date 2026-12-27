/**
 * Test isolation for model / service credential environment variables.
 *
 * Agent sessions and developer shells often export provider credentials
 * (ANTHROPIC_API_KEY, OPENAI_BASE_URL, MINERU_API_KEY, ...). Without isolation,
 * code paths that expect "not configured / degraded" pick up the host's real
 * provider and the suite becomes machine-dependent. Specs that need a credential
 * must set it explicitly (for example `vi.stubEnv`).
 */

/** Exact variable names that carry model or parsing-service credentials or endpoints. */
export const CREDENTIAL_ENV_NAMES: readonly string[] = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
  'OPENAI_API_BASE',
  'OPENAI_ORG_ID',
  'AZURE_OPENAI_API_KEY',
  'AZURE_OPENAI_ENDPOINT',
  'DEEPSEEK_API_KEY',
  'DEEPSEEK_BASE_URL',
  'DEEPSEEK_API_BASE',
  'OPENROUTER_API_KEY',
  'OPENROUTER_BASE_URL',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'DASHSCOPE_API_KEY',
  'MOONSHOT_API_KEY',
  'ZHIPUAI_API_KEY',
  'SILICONFLOW_API_KEY',
  'MISTRAL_API_KEY',
  'GROQ_API_KEY',
  'XAI_API_KEY',
  'MINERU_API_KEY',
  'MINERU_API_TOKEN',
]

/**
 * Prefixes for provider families whose variables are all credential-like. This also covers the retired
 * plugin-owned model variables (WERDEN_LLM, VISION, IMAGE_GEN families); they are no longer read by any
 * source, but a developer shell may still export them, so tests strip the whole family.
 */
const CREDENTIAL_ENV_PREFIXES: readonly string[] = ['ANTHROPIC_', 'OPENROUTER_', 'MINERU_', 'WERDEN_LLM_', 'VISION_', 'IMAGE_GEN_']

export function isCredentialEnvName(name: string): boolean {
  const upper = name.toUpperCase()
  return CREDENTIAL_ENV_NAMES.includes(upper) || CREDENTIAL_ENV_PREFIXES.some(prefix => upper.startsWith(prefix))
}

/**
 * Removes credential-like variables from `env` in place and returns the removed
 * names (never values), sorted for stable reporting.
 */
export function stripCredentialEnv(env: NodeJS.ProcessEnv): string[] {
  const removed: string[] = []
  for (const name of Object.keys(env)) {
    if (isCredentialEnvName(name)) {
      delete env[name]
      removed.push(name)
    }
  }
  return removed.sort()
}
