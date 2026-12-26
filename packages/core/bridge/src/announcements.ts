import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'

/**
 * 静态公告与版本更新源（`assets/announcements.json`）。
 *
 * 内容由内容与物料维护、事实由发布与运维确认；随包的是已核实 feed（0.2.1：`release-v0.2.0` 置顶 +
 * `r5`/`r4`/`r3`、3 条公开链接与论坛公告 `announcement-24`，无 next 条目），无已核实内容时 `items: []`
 * 保持空态契约，研发不代写公告。客户端解析与校验见 Agent-UI `registry/lib/research-announcement.ts`。
 */
export const ANNOUNCEMENTS_ASSET_PATH = fileURLToPath(new URL('../assets/announcements.json', import.meta.url))

function isAnnouncementManifest(value: unknown): value is { items: unknown[] } | unknown[] {
  if (Array.isArray(value)) return true
  return value !== null && typeof value === 'object' && Array.isArray((value as { items?: unknown }).items)
}

function replyJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.destroyed || res.writableEnded) return
  const payload = Buffer.from(JSON.stringify(body), 'utf8')
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.byteLength,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(payload)
}

/**
 * Serve the static announcement feed at `GET/HEAD /werden/api/announcements`.
 *
 * - 200: 静态 JSON 原样返回；空 `items` 合法（客户端显示空态）。
 * - 503 `ANNOUNCEMENTS_UNAVAILABLE`: 资产缺失/不可读。
 * - 503 `ANNOUNCEMENTS_INVALID`: 不是合法 JSON，或顶层既不是数组也没有 `items` 数组（客户端进入失败态而不是误报空态）。
 *
 * Returns true when the route matched (including error responses), false otherwise.
 * `assetPath` 仅测试注入使用。
 */
export async function serveAnnouncements(
  route: string,
  req: IncomingMessage,
  res: ServerResponse,
  signal: AbortSignal,
  assetPath: string = ANNOUNCEMENTS_ASSET_PATH,
): Promise<boolean> {
  if (route !== 'announcements') return false

  let text: string
  try {
    signal.throwIfAborted()
    text = await readFile(assetPath, 'utf8')
    signal.throwIfAborted()
  } catch {
    if (signal.aborted) return true
    replyJson(res, 503, { code: 'ANNOUNCEMENTS_UNAVAILABLE', message: '公告源暂不可用' })
    return true
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    replyJson(res, 503, { code: 'ANNOUNCEMENTS_INVALID', message: '公告源格式无效' })
    return true
  }
  if (!isAnnouncementManifest(parsed)) {
    replyJson(res, 503, { code: 'ANNOUNCEMENTS_INVALID', message: '公告源格式无效' })
    return true
  }

  const payload = Buffer.from(text, 'utf8')
  if (res.destroyed || res.writableEnded) return true
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.byteLength,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(req.method === 'HEAD' ? undefined : payload)
  return true
}
