import { existsSync, globSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

const rootDir = import.meta.dirname

/**
 * Resolve workspace package bare and `/client` specifiers directly to `src/` so unit
 * tests never accidentally load stale built `lib/` singletons (DSH test policy).
 */
function buildWorkspaceSourceAliases(): Record<string, string> {
  const aliases: Record<string, string> = {
    '@deepseek-ai/cordis': resolve(rootDir, 'node_modules/@deepseek-ai/cordis/src/index.ts'),
  }
  for (const manifestRel of globSync('packages/*/*/package.json', { cwd: rootDir })) {
    const pkgDir = dirname(manifestRel)
    const manifest = JSON.parse(readFileSync(resolve(rootDir, manifestRel), 'utf8')) as { name?: string }
    if (manifest.name) {
      const clientSrcTsx = resolve(rootDir, pkgDir, 'src/client/index.tsx')
      const clientSrcTs = resolve(rootDir, pkgDir, 'src/client/index.ts')
      if (existsSync(clientSrcTsx)) {
        aliases[`${manifest.name}/client`] = clientSrcTsx
      } else if (existsSync(clientSrcTs)) {
        aliases[`${manifest.name}/client`] = clientSrcTs
      }
      aliases[manifest.name] = resolve(rootDir, pkgDir, 'src/index.ts')
    }
  }
  return aliases
}

export default defineConfig({
  resolve: {
    alias: buildWorkspaceSourceAliases(),
  },
  test: {
    include: [
      'packages/*/*/tests/**/*.spec.ts',
      'scripts/tests/**/*.spec.ts',
    ],
    // Windows integration suites launch Git, SQLite, Python and esbuild workers themselves.
    // Serialize test files to avoid timing out independent subprocess fixtures under load.
    ...(process.platform === 'win32' ? { maxWorkers: 1 } : {}),
    environment: 'node',
    // Strip host model / service credentials (ANTHROPIC_*, OPENAI_*, MINERU_*, ...) so
    // "not configured" paths never pick up the developer's or agent session's provider.
    setupFiles: ['./scripts/test-support/vitest-setup-credential-env.ts'],
    coverage: {
      provider: 'v8',
      include: ['packages/*/*/src/**/*.ts'],
      exclude: ['**/*.d.ts'],
    },
  },
})
