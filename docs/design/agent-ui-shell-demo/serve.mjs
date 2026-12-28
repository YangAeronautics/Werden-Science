import { createReadStream, existsSync, statSync } from "node:fs"
import { createServer } from "node:http"
import { dirname, join, normalize, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, "..", "..", "..")
const uiKitCss = join(repo, "packages", "client", "ui-kit", "lib", "werden.css")
const port = Number(process.env.DEMO_PORT ?? 8791)

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
}

function resolveFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split("?")[0])
  if (clean === "/" || clean === "/index.html") return join(here, "index.html")
  if (clean === "/werden.css") return uiKitCss
  const target = normalize(join(here, clean))
  if (!target.startsWith(here)) return null
  return existsSync(target) && statSync(target).isFile() ? target : null
}

createServer((req, res) => {
  const file = resolveFile(req.url ?? "/")
  if (!file) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" })
    res.end("not found")
    return
  }
  const ext = file.slice(file.lastIndexOf("."))
  res.writeHead(200, {
    "content-type": TYPES[ext] ?? "application/octet-stream",
    "cache-control": "no-store",
  })
  createReadStream(file).pipe(res)
}).listen(port, "127.0.0.1", () => {
  console.log(`[demo] http://127.0.0.1:${port}`)
})
