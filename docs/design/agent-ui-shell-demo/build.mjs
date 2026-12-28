import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, "..", "..", "..")
const uiKit = join(repo, "packages", "client", "ui-kit")

await build({
  entryPoints: [join(here, "entry.tsx")],
  outfile: join(here, "demo.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["chrome110"],
  jsx: "automatic",
  sourcemap: true,
  logLevel: "warning",
  nodePaths: [join(uiKit, "node_modules")],
  define: { "process.env.NODE_ENV": '"development"' },
  loader: { ".ts": "ts", ".tsx": "tsx" },
})

console.log("[demo] built", join(here, "demo.js"))
