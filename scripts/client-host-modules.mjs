/**
 * Modules the DSH web client shell seeds into `window.__ModuleLoader__`.
 * A client bundle may `require()` exactly these (plus its own `dsh.client.external` entries); everything else
 * has to be bundled into `lib/client.js`. Shared by the bundler (what to keep external) and gate G3 (what to allow).
 */
export const HOST_SEED_MODULES = Object.freeze([
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  'zod',
  '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-dockkit',
])

/** The React runtime specifiers; a package that lists `react` in `dependencies` bundles these instead. */
export const REACT_RUNTIME_MODULES = Object.freeze([
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'react-dom',
  'react-dom/client',
])
