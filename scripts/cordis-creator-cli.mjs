#!/usr/bin/env node
/**
 * Official Werden-Science DSH Creation Mode (`preset: cordis`) CLI Driver.
 *
 * Dynamically materializes `werden-creator-guide` from `@werden-science/dsh-agents`
 * and drives `dsh --profile headless --patch cordis-creator-cli.patch.yml` in a
 * workspace-write sandbox, supporting stateful `--session-id` multi-turn authoring.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildCreatorGuideSkill } from '../packages/core/agents/lib/index.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const PATCH_FILE = join(HERE, 'cordis-creator-cli.patch.yml')

function parseArgs(argv) {
  const opts = {
    workspace: process.cwd(),
    dshBin: process.env.WERDEN_DSH_BIN || '',
    sessionId: '',
    promptFile: '',
    promptText: '',
    outFile: '',
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--workspace') opts.workspace = resolve(argv[++i])
    else if (arg === '--dsh-bin') opts.dshBin = resolve(argv[++i])
    else if (arg === '--session-id') opts.sessionId = argv[++i]
    else if (arg === '--prompt-file') opts.promptFile = resolve(argv[++i])
    else if (arg === '--prompt') opts.promptText = argv[++i]
    else if (arg === '--out') opts.outFile = resolve(argv[++i])
  }
  if (!opts.promptText && opts.promptFile) {
    opts.promptText = readFileSync(opts.promptFile, 'utf8')
  }
  if (!opts.dshBin) {
    try {
      opts.dshBin = createRequire(import.meta.url).resolve('@deepseek-ai/dsh/lib/bin.js')
    } catch {
      throw new Error('Missing --dsh-bin (or set WERDEN_DSH_BIN to the DSH bin.js entry)')
    }
  }
  if (!opts.promptText.trim()) {
    throw new Error('Missing --prompt or --prompt-file')
  }
  return opts
}

function resolveDshPresetSkillsDir(dshBin) {
  try {
    const req = createRequire(dshBin)
    const pkgPath = req.resolve('@deepseek-ai/dsh-agent-preset/package.json')
    const skillsDir = join(dirname(pkgPath), 'skills')
    return existsSync(skillsDir) ? skillsDir : ''
  } catch {
    return ''
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const tempSkillRoot = mkdtempSync(join(tmpdir(), 'werden-creator-skill-'))
  try {
    const skillDef = buildCreatorGuideSkill({
      dataRoot: '<UserScienceRoot>',
      pathFor(key) {
        if (key === 'workshopRoot') return 'workshop'
        if (key === 'libraryDatasets') return 'library/datasets'
        if (key === 'skillsRoot') return 'skills'
        return '.'
      },
    })
    const guideDir = join(tempSkillRoot, skillDef.name)
    mkdirSync(guideDir, { recursive: true })
    writeFileSync(
      join(guideDir, 'SKILL.md'),
      `---\nname: ${skillDef.name}\ndescription: ${skillDef.description}\n---\n\n${skillDef.content}\n`,
      'utf8',
    )

    const presetSkillsDir = resolveDshPresetSkillsDir(opts.dshBin)
    const dshArgs = [
      opts.dshBin,
      '--profile',
      'headless',
      '--patch',
      PATCH_FILE,
      '--permission-mode',
      'workspace-write',
      '--approval-policy',
      'never',
      '--json',
      ...(opts.sessionId ? ['--session-id', opts.sessionId] : []),
      '-',
    ]

    const child = spawn(process.execPath, dshArgs, {
      cwd: opts.workspace,
      env: {
        ...process.env,
        WERDEN_CREATOR_SKILL_DIR: tempSkillRoot,
        ...(presetSkillsDir ? { WERDEN_DSH_PRESET_SKILL_DIR: presetSkillsDir } : {}),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })

    child.stdin.write(opts.promptText, 'utf8')
    child.stdin.end()

    const rawLines = []
    let stdoutBuf = ''
    let detectedSessionId = opts.sessionId
    let finalResultText = ''
    const loadedSkills = []
    const toolCalls = []

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      stdoutBuf += chunk
      let nl
      while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, nl).trim()
        stdoutBuf = stdoutBuf.slice(nl + 1)
        if (!line) continue
        rawLines.push(line)
        try {
          const evt = JSON.parse(line)
          if (evt.sessionId && !detectedSessionId) {
            detectedSessionId = evt.sessionId
            console.log(`[creator-cli] session=${detectedSessionId}`)
          }
          if (evt.type === 'tool_call' || evt.type === 'tool/call') {
            const name = evt.toolName ?? evt.name ?? evt.data?.name ?? 'tool'
            toolCalls.push(name)
            const rawInput = JSON.stringify(evt.input ?? evt.args ?? evt.data?.args ?? {})
            if (name === 'skill') {
              loadedSkills.push(rawInput)
            }
            console.log(`[creator-cli] tool=${name} ${rawInput.slice(0, 140)}`)
          }
          if (evt.type === 'result' && typeof evt.result === 'string') {
            finalResultText = evt.result
          } else if (evt.type === 'assistant' && typeof evt.text === 'string') {
            finalResultText = evt.text
          } else if (evt.type === 'error') {
            console.error(`[creator-cli] ERROR event: ${JSON.stringify(evt)}`)
          }
        } catch {
          // Non-JSON line
        }
      }
    })

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', chunk => {
      for (const line of chunk.split(/\r?\n/)) {
        if (line.startsWith('dsh: skipping profile bundle')) continue
        if (line.trim()) process.stderr.write(`${line}\n`)
      }
    })

    const exitCode = await new Promise((resolveExit, rejectExit) => {
      child.on('error', rejectExit)
      child.on('close', code => resolveExit(code ?? 1))
    })

    if (stdoutBuf.trim()) rawLines.push(stdoutBuf.trim())
    if (opts.outFile) {
      mkdirSync(dirname(opts.outFile), { recursive: true })
      writeFileSync(opts.outFile, rawLines.join('\n') + '\n', 'utf8')
    }

    console.log(
      JSON.stringify(
        {
          exitCode,
          sessionId: detectedSessionId,
          toolCallCount: toolCalls.length,
          loadedSkills,
          finalPreview: finalResultText.slice(0, 500),
        },
        null,
        2,
      ),
    )
    process.exitCode = exitCode
  } finally {
    rmSync(tempSkillRoot, { recursive: true, force: true })
  }
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
