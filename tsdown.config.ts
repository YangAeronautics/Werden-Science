import { existsSync, globSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { defineConfig } from 'tsdown'

const pkgDirs = globSync('packages/*/*/package.json', { cwd: import.meta.dirname })
  .map(manifestPath => dirname(manifestPath).replaceAll('\\', '/'))
  .sort()

export default defineConfig(
  pkgDirs.map(pkgDir => {
    const entries = ['src/index.ts']
    if (existsSync(join(import.meta.dirname, pkgDir, 'src/startup.ts'))) {
      entries.push('src/startup.ts')
    }
    return {
      cwd: join(import.meta.dirname, pkgDir),
      entry: entries,
      outDir: 'lib',
      format: ['esm'],
      platform: 'node',
      target: 'es2024',
      sourcemap: true,
      fixedExtension: false,
      dts: false,
      clean: false,
    }
  }),
)
