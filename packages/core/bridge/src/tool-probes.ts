import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import type { BridgeToolProbeResult } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { discoverExecutable } from './runtime-bootstrap-scanners.ts'

const execFileAsync = promisify(execFile)

interface LiteratureServiceLike {
  checkPythonOcrHealth?: (signal?: AbortSignal) => Promise<{
    available?: boolean
    pythonCommand?: string | null
    pymupdf?: boolean
    pillow?: boolean
    paddleocr?: boolean
    ocrWarning?: string | null
  }>
}

export function isToolProbeRoute(route: string): boolean {
  return route === 'settings/python/probe' || route === 'settings/math/probe'
}

export async function probePythonOcr(
  ctx: Context,
  ws: WerdenWorkspaceService,
  input: Record<string, unknown>,
  signal: AbortSignal,
): Promise<BridgeToolProbeResult> {
  const started = Date.now()
  const override = typeof input.pythonCommand === 'string' ? input.pythonCommand.trim() : ''
  const prefs = ws.preferences.getPreferences()
  const literature = ctx.get('werdenLiterature' as never) as LiteratureServiceLike | undefined
  if (!override && typeof literature?.checkPythonOcrHealth === 'function') {
    try {
      const health = await literature.checkPythonOcrHealth(signal)
      const ready = Boolean(health.available && health.pymupdf)
      const parts = [
        health.pymupdf ? 'PyMuPDF ✓' : 'PyMuPDF 缺失',
        health.pillow ? 'Pillow ✓' : 'Pillow 未装',
        health.paddleocr ? 'PaddleOCR ✓' : 'PaddleOCR 未装（将降级文本层提取）',
      ]
      return {
        ready,
        degraded: !ready || !health.paddleocr,
        code: ready ? 'PYTHON_OCR_READY' : 'PYTHON_OCR_MISSING',
        detail: health.pythonCommand
          ? `${health.pythonCommand} · ${parts.join(' · ')}`
          : health.ocrWarning || parts.join(' · '),
        latencyMs: Date.now() - started,
        metadata: { ...health },
      }
    } catch (err) {
      signal.throwIfAborted()
      return {
        ready: false,
        degraded: true,
        code: 'PYTHON_PROBE_FAILED',
        detail: `Python 环境检测失败：${err instanceof Error ? err.message : String(err)}`,
        latencyMs: Date.now() - started,
      }
    }
  }

  const pyCmd = override || prefs.pythonCommand?.trim() || discoverExecutable(process.platform === 'win32' ? 'python' : 'python3') || ''
  if (!pyCmd) {
    return {
      ready: false,
      degraded: true,
      code: 'PYTHON_NOT_FOUND',
      detail: '未检测到 Python 3.11+，可点击「后台安装并继续」自动配置隔离环境。',
      latencyMs: Date.now() - started,
    }
  }
  try {
    const { stdout } = await execFileAsync(
      pyCmd,
      [
        '-c',
        'import json,sys,importlib.util as u; print(json.dumps({"ver":f"{sys.version_info[0]}.{sys.version_info[1]}.{sys.version_info[2]}","ok311":sys.version_info>=(3,11),"pymupdf":bool(u.find_spec("fitz")),"pillow":bool(u.find_spec("PIL")),"paddleocr":bool(u.find_spec("paddleocr")),"playwright":bool(u.find_spec("playwright"))}))',
      ],
      { signal, timeout: 10_000, windowsHide: true, maxBuffer: 256 * 1024 },
    )
    const info = JSON.parse(stdout.trim()) as {
      ver: string
      ok311: boolean
      pymupdf: boolean
      pillow: boolean
      paddleocr: boolean
      playwright: boolean
    }
    const ready = Boolean(info.ok311 && info.pymupdf)
    if (ready && override) {
      ws.preferences.putPreferences({ pythonCommand: override })
    }
    return {
      ready,
      degraded: !ready || !info.paddleocr,
      code: ready ? 'PYTHON_OCR_READY' : 'PYTHON_OCR_MISSING',
      detail: `Python ${info.ver} · PyMuPDF ${info.pymupdf ? '✓' : '缺失'} · OCR ${info.paddleocr ? '✓' : '未装（仅文本层）'}`,
      latencyMs: Date.now() - started,
      metadata: { pythonCommand: pyCmd, ...info },
    }
  } catch (err) {
    signal.throwIfAborted()
    return {
      ready: false,
      degraded: true,
      code: 'PYTHON_EXEC_FAILED',
      detail: `无法执行 ${pyCmd}：${err instanceof Error ? err.message : String(err)}`,
      latencyMs: Date.now() - started,
    }
  }
}

export async function probeMathLean(
  ws: WerdenWorkspaceService,
  input: Record<string, unknown>,
  signal: AbortSignal,
): Promise<BridgeToolProbeResult> {
  const started = Date.now()
  const prefs = ws.preferences.getPreferences()
  const leanInput = typeof input.leanCommand === 'string' ? input.leanCommand.trim() : ''
  const lakeDirInput = typeof input.lakeProjectDir === 'string' ? input.lakeProjectDir.trim() : ''
  const leanCmd = leanInput || prefs.leanCommand?.trim() || discoverExecutable('lean') || ''
  const lakeDir = lakeDirInput || prefs.lakeProjectDir?.trim() || ''

  if (!leanCmd) {
    return {
      ready: false,
      degraded: true,
      code: 'LEAN_NOT_FOUND',
      detail: '未检测到 Lean 4 内核，可按需后台安装 Elan 或降级使用静态门禁与符号核验。',
      latencyMs: Date.now() - started,
    }
  }
  if (lakeDir && !existsSync(lakeDir)) {
    return {
      ready: false,
      degraded: true,
      code: 'LAKE_PROJECT_MISSING',
      detail: `Lake 工程目录不存在：${lakeDir}`,
      latencyMs: Date.now() - started,
    }
  }
  try {
    const { stdout, stderr } = await execFileAsync(leanCmd, ['--version'], {
      signal,
      timeout: 10_000,
      windowsHide: true,
      maxBuffer: 256 * 1024,
    })
    const line = (stdout || stderr).trim().split(/\r?\n/)[0] ?? ''
    if (!/lean/i.test(line)) {
      return {
        ready: false,
        degraded: true,
        code: 'LEAN_VERSION_UNRECOGNIZED',
        detail: `${leanCmd} 未返回有效的 Lean 4 版本信息。`,
        latencyMs: Date.now() - started,
      }
    }
    const patch: Record<string, string> = {}
    if (leanInput) patch.leanCommand = leanInput
    if (lakeDirInput) patch.lakeProjectDir = lakeDirInput
    if (Object.keys(patch).length > 0) ws.preferences.putPreferences(patch)
    return {
      ready: true,
      degraded: false,
      code: 'LEAN_READY',
      detail: lakeDir ? `${line} · Lake 工程已绑定` : line,
      latencyMs: Date.now() - started,
      metadata: { leanCommand: leanCmd, lakeProjectDir: lakeDir || null, version: line },
    }
  } catch (err) {
    signal.throwIfAborted()
    return {
      ready: false,
      degraded: true,
      code: 'LEAN_EXEC_FAILED',
      detail: `无法运行 Lean 4（${leanCmd}）：${err instanceof Error ? err.message : String(err)}`,
      latencyMs: Date.now() - started,
    }
  }
}

export async function handleToolProbeRoute(
  ctx: Context,
  ws: WerdenWorkspaceService,
  route: string,
  method: string,
  readBody: () => Promise<Record<string, unknown>>,
  signal: AbortSignal,
): Promise<BridgeToolProbeResult> {
  if (method !== 'POST') {
    return { ready: false, degraded: true, code: 'METHOD_NOT_ALLOWED', detail: '仅支持 POST 探测' }
  }
  const data = await readBody()
  signal.throwIfAborted()
  if (route === 'settings/python/probe') return probePythonOcr(ctx, ws, data, signal)
  return probeMathLean(ws, data, signal)
}
