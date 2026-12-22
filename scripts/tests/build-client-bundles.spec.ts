import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it } from 'vitest'
import { buildClientBundles, extractClassNames, extractDesignClassLiterals, resolveExternals } from '../build-client-bundles.mjs'
import { compileScopedUtilities } from '../scope-client-css.mjs'

const WORKSPACE_ROOT = resolve(import.meta.dirname, '../..')
const UI_KIT_MODULES = join(WORKSPACE_ROOT, 'packages/client/ui-kit/node_modules')
const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

interface FixturePackage {
  dir: string
  name: string
  source: string
  dependencies?: Record<string, string>
  client?: Record<string, unknown>
  files?: Record<string, string>
}

function makeWorkspace(packages: FixturePackage[]): string {
  const root = mkdtempSync(join(tmpdir(), 'werden-bundle-test-'))
  tempDirs.push(root)
  mkdirSync(join(root, 'node_modules'), { recursive: true })
  for (const lib of ['react', 'react-dom']) {
    symlinkSync(realpathSync(join(UI_KIT_MODULES, lib)), join(root, 'node_modules', lib), process.platform === 'win32' ? 'junction' : 'dir')
  }
  for (const pkg of packages) {
    const pkgDir = join(root, 'packages/client', pkg.dir)
    mkdirSync(join(pkgDir, 'src/client'), { recursive: true })
    writeFileSync(
      join(pkgDir, 'package.json'),
      JSON.stringify({
        name: pkg.name,
        version: '0.1.0',
        dependencies: pkg.dependencies,
        dsh: { client: { platform: 'web', ...pkg.client } },
      }),
      'utf8',
    )
    writeFileSync(
      join(pkgDir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { jsx: 'react-jsx', module: 'esnext', target: 'es2022' } }),
      'utf8',
    )
    writeFileSync(join(pkgDir, 'src/client/index.tsx'), pkg.source, 'utf8')
    for (const [rel, content] of Object.entries(pkg.files ?? {})) {
      const target = join(pkgDir, rel)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, content, 'utf8')
    }
  }
  return root
}

function evaluateBundle(file: string, requireStub: (id: string) => unknown = () => ({})) {
  let spec: { id: string; factory: (req: (id: string) => unknown) => Record<string, unknown> } | undefined
  runInNewContext(readFileSync(file, 'utf8'), {
    window: {
      __ModuleLoader__: {
        load(next: typeof spec) {
          spec = next
        },
      },
    },
  })
  return { id: spec!.id, exports: spec!.factory(requireStub) }
}

const TOKENS = `
@theme inline { --color-primary: var(--primary); }
:root { --primary: oklch(0.2 0 0); }
`

const MOTION = `
@keyframes fx-demo { from { opacity: 0 } }
.fx-demo { animation: fx-demo 1s linear infinite; }
`

const THEMES = `
@theme inline { --color-accent: var(--accent); }
[data-werden-ui][data-theme="studio"] { --accent: oklch(0.965 0 0); }
`

describe('build-client-bundles', () => {
  it('extracts className strings from attributes, object keys and expressions', () => {
    expect(
      extractClassNames(
        [
          '<a className="p-4 flex" />',
          "<b className='gap-2' />",
          '<c className={cn("rounded", active && \'bg-primary\', `px-${n} text-sm`)} />',
          'const x = { className: "mt-1" }',
          'type T = { className?: string }',
        ].join('\n'),
      ).map(text => text.trim()),
    ).toEqual(['p-4 flex', 'gap-2', 'rounded', 'bg-primary', 'px-  text-sm', 'mt-1'].map(text => text.trim()))
  })

  it('keeps cva variants and class constants, and drops a sentence that only mentions one utility', async () => {
    const source = [
      'const rowClass = "flex min-w-0 rounded-md text-sidebar-foreground hover:bg-sidebar-accent"',
      'const buttonVariants = cva("inline-flex rounded-md", { variants: { variant: { ghost: "hover:bg-accent" } } })',
      'const prose = "Use flex for the layout of this sentence."',
    ].join('\n')
    const found = extractDesignClassLiterals(source).join(' ')
    expect(found).toContain('hover:bg-sidebar-accent')
    expect(found).toContain('hover:bg-accent')
    expect(found).toContain('text-sidebar-foreground')
    expect(found).not.toContain('sentence')

    const scoped = await compileScopedUtilities({ classNames: extractDesignClassLiterals(source), tokenCss: TOKENS })
    expect(scoped.css).toContain('[data-werden-ui] .flex')
    expect(scoped.css).toContain('[data-werden-ui] .inline-flex')
    expect(scoped.css).toContain('[data-werden-ui] .rounded-md')
  })

  it('emits scoped bubble foreground and background rules from child variants in a bundled stylesheet', async () => {
    const root = makeWorkspace([{
      dir: 'bubble', name: '@werden-science/dsh-fixture-bubble',
      files: { 'src/client/werden-tokens.css': TOKENS.replace('--color-primary:', '--color-primary-foreground: var(--fg); --color-primary:') },
      source: 'export const variants = { default: "*:data-[slot=bubble-content]:bg-primary *:data-[slot=bubble-content]:text-primary-foreground" }',
    }])
    await buildClientBundles(root)
    const css = String(evaluateBundle(join(root, 'packages/client/bubble/lib/client.js')).exports.werdenStylesheet)
    expect(css).toMatch(/\[data-werden-ui\][^{}]*bubble-content[^{}]*\{[^{}]*background-color:\s*var\(--primary\)/)
    expect(css).toMatch(/\[data-werden-ui\][^{}]*bubble-content[^{}]*\{[^{}]*\bcolor:\s*var\(--fg\)/)
  }, 30000)

  it('extracts and compiles Tailwind v4 child variants, quoted attribute selectors and long cva tokens', async () => {
    const source = [
      'const bubbleVariants = cva("group/bubble relative", { variants: { variant: {',
      '  default: "*:data-[slot=bubble-content]:bg-primary *:data-[slot=bubble-content]:text-primary-foreground [&>[data-slot=bubble-content]:is(button,a):hover]:bg-primary/80",',
      '  tinted: "dark:[&>[data-slot=bubble-content]:is(button,a):hover]:bg-[oklch(from_var(--primary)_0.35_calc(c*0.5)_h)]",',
      '} } })',
      'const iconVariants = cva("inline-flex [&_svg:not([class*=\'size-\'])]:size-6 *:[img]:aspect-square @container/stage")',
    ].join('\n')
    const extracted = extractDesignClassLiterals(source)
    const joined = extracted.join(' ')
    expect(joined).toContain('*:data-[slot=bubble-content]:bg-primary')
    expect(joined).toContain('*:data-[slot=bubble-content]:text-primary-foreground')
    expect(joined).toContain("[&_svg:not([class*='size-'])]:size-6")
    expect(joined).toContain('*:[img]:aspect-square')
    expect(joined).toContain('@container/stage')
    expect(joined).toContain('dark:[&>[data-slot=bubble-content]:is(button,a):hover]:bg-[oklch(from_var(--primary)_0.35_calc(c*0.5)_h)]')

    const tokens = `
      @theme inline { --color-primary: var(--primary); --color-primary-foreground: var(--primary-foreground); }
      :root { --primary: oklch(0.2 0 0); --primary-foreground: oklch(0.985 0 0); }
    `
    const scoped = await compileScopedUtilities({ classNames: extracted, tokenCss: tokens })
    expect(scoped.css).toContain('[data-slot="bubble-content"]')
    expect(scoped.css).toContain('background-color: var(--primary)')
    expect(scoped.css).toContain('color: var(--primary-foreground)')
  })

  it('externalizes host React for bridge packages and bundles it for packages that depend on react', () => {
    const bridge = resolveExternals({ dsh: { client: { platform: 'web', external: ['my-host-lib'], inject: ['@werden-science/dsh-ui-kit'] } } })
    expect(bridge).toEqual(
      expect.arrayContaining([
        'react',
        'react-dom',
        'react/jsx-runtime',
        'react-dom/client',
        '@deepseek-ai/cordis',
        'my-host-lib',
        '@werden-science/dsh-ui-kit',
        '@werden-science/dsh-ui-kit/client',
      ]),
    )
    const own = resolveExternals({ dependencies: { react: '19.3.1' }, dsh: { client: { platform: 'web' } } })
    expect(own).toContain('@deepseek-ai/cordis')
    for (const id of ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client']) expect(own).not.toContain(id)
  })

  it('bundles React into the ui-kit while the bridge package keeps requiring the host React', async () => {
    const root = makeWorkspace([
      {
        dir: 'kit',
        name: '@werden-science/dsh-fixture-kit',
        dependencies: { react: '19.3.1', 'react-dom': '19.3.1' },
        source: "import { createElement } from 'react'\nexport const kit = createElement('div')\nexport function apply() {}\n",
      },
      {
        dir: 'bridge',
        name: '@werden-science/dsh-fixture-bridge',
        client: { external: ['my-host-lib'] },
        source:
          "import { createElement } from 'react'\nimport { hostThing } from 'my-host-lib'\nexport const bridge = [createElement('div'), hostThing]\nexport function apply() {}\n",
      },
    ])
    expect(await buildClientBundles(root)).toEqual(['@werden-science/dsh-fixture-bridge', '@werden-science/dsh-fixture-kit'])

    const kitCode = readFileSync(join(root, 'packages/client/kit/lib/client.js'), 'utf8')
    expect(kitCode).not.toMatch(/require\(["']react/)
    expect(kitCode).toContain('window.__ModuleLoader__.load({')
    const kit = evaluateBundle(join(root, 'packages/client/kit/lib/client.js'), id => {
      throw new Error(`unexpected require("${id}")`)
    })
    expect(kit.id).toBe('@werden-science/dsh-fixture-kit')
    expect(kit.exports.kit).toMatchObject({ type: 'div' })

    const bridgeCode = readFileSync(join(root, 'packages/client/bridge/lib/client.js'), 'utf8')
    const requires = [...bridgeCode.matchAll(/\brequire\("([^"]+)"\)/g)].map(match => match[1])
    expect(requires.sort()).toEqual(['my-host-lib', 'react'])
  }, 30000)

  it('compiles a scoped werden.css and exports werdenStylesheet only for packages that use Tailwind classes', async () => {
    const root = makeWorkspace([
      {
        dir: 'styled',
        name: '@werden-science/dsh-fixture-styled',
        files: {
          'src/client/werden-tokens.css': TOKENS,
          'src/client/registry/styles/agent-ui-themes.css': THEMES,
          'src/client/registry/styles/agent-ui-motion.css': MOTION,
        },
        source:
          "export const view = { className: 'bg-primary bg-accent p-4 my-custom-widget' }\nexport function apply() {}\n",
      },
      {
        dir: 'plain',
        name: '@werden-science/dsh-fixture-plain',
        source: "export const view = { className: 'my-custom-widget other-widget' }\nexport function apply() {}\n",
      },
      {
        dir: 'bare',
        name: '@werden-science/dsh-fixture-bare',
        source: 'export function apply() {}\n',
      },
    ])
    await buildClientBundles(root)

    const css = readFileSync(join(root, 'packages/client/styled/lib/werden.css'), 'utf8')
    expect(css).toContain('[data-werden-ui] .bg-primary, [data-werden-ui].bg-primary {')
    expect(css).toContain('[data-werden-ui] .p-4, [data-werden-ui].p-4 {')
    // The workbench roots carry data-werden-ui themselves, so utilities need the compound form too.
    expect(css).toContain('[data-werden-ui].bg-primary')
    expect(css).toContain('[data-werden-ui].p-4')
    // The generated theme mapping is compiled in, so `bg-accent` resolves from the synced palette.
    expect(css).toContain('[data-werden-ui] .bg-accent')
    // Motion classes synced from the Agent-UI preview are compiled in and keyframes are prefixed.
    expect(css).toContain('[data-werden-ui] .fx-demo, [data-werden-ui].fx-demo {')
    expect(css).toContain('@keyframes werden-fx-demo')
    expect(css).toContain('animation: werden-fx-demo 1s linear infinite')
    expect(css).not.toContain('my-custom-widget')
    expect(css).not.toMatch(/(^|\n)\s*(html|body|\*|:root)[\s,{]/)

    const styled = evaluateBundle(join(root, 'packages/client/styled/lib/client.js'))
    expect(styled.exports.werdenStylesheet).toBe(css)
    expect(styled.exports.view).toEqual({ className: 'bg-primary bg-accent p-4 my-custom-widget' })

    for (const dir of ['plain', 'bare']) {
      expect(existsSync(join(root, `packages/client/${dir}/lib/werden.css`))).toBe(false)
      expect(evaluateBundle(join(root, `packages/client/${dir}/lib/client.js`)).exports).not.toHaveProperty('werdenStylesheet')
    }
  }, 30000)

  it('removes a stale werden.css when the classes disappear', async () => {
    const root = makeWorkspace([
      { dir: 'styled', name: '@werden-science/dsh-fixture-styled', files: { 'src/client/werden-tokens.css': TOKENS }, source: "export const v = { className: 'p-4' }\n" },
    ])
    await buildClientBundles(root)
    const cssPath = join(root, 'packages/client/styled/lib/werden.css')
    expect(existsSync(cssPath)).toBe(true)
    writeFileSync(join(root, 'packages/client/styled/src/client/index.tsx'), 'export const v = 1\n', 'utf8')
    await buildClientBundles(root)
    expect(existsSync(cssPath)).toBe(false)
  }, 30000)
})
