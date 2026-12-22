import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildRemoteScript, REMOTE_STATUS_PY, REMOTE_STOP_PY, REMOTE_SUPERVISOR_PY } from '../src/ssh-runner.ts'

// Run the production drivers locally, without an SSH client, credentials, tmux or a GPU.
describe.runIf(process.platform !== 'win32')('remote Python drivers on POSIX', () => {
  let dir: string
  const processToken = 'fixture'
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'werden-driver-')) })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

  function driver(source: string) {
    const input = buildRemoteScript(source, JSON.stringify({ remoteRunDir: dir, processToken }))
    return JSON.parse(execFileSync('python3', ['-I', '-'], { cwd: dir, input, encoding: 'utf8', timeout: 4000 }))
  }

  it('distinguishes an absent record from a queued launch with no PIDs', () => {
    expect(driver(REMOTE_STOP_PY)).toMatchObject({ stopped: false, absent: true })
    const queued = JSON.stringify({ processToken, state: 'queued', updatedAt: Date.now() })
    writeFileSync(join(dir, 'status.json'), queued)
    expect(driver(REMOTE_STATUS_PY)).toMatchObject({ starting: true })
    expect(driver(REMOTE_STOP_PY)).toMatchObject({ stopped: false, state: 'queued' })
    expect(readFileSync(join(dir, 'status.json'), 'utf8')).toBe(queued)
  })

  it('never signals a live PID in an old terminal record, or erases exit facts', () => {
    const old = JSON.stringify({ processToken, state: 'completed', supervisorPid: process.pid, finishedAt: 1, exitCode: 0 })
    writeFileSync(join(dir, 'status.json'), old)
    expect(driver(REMOTE_STATUS_PY)).toMatchObject({ leftover: true })
    expect(driver(REMOTE_STOP_PY)).toMatchObject({ stopped: false, state: 'running' })
    expect(readFileSync(join(dir, 'status.json'), 'utf8')).toBe(old)
  })

  it('keeps a run live when only the child is visible', () => {
    writeFileSync(join(dir, 'status.json'), JSON.stringify({ processToken, state: 'running', pid: process.pid }))
    expect(driver(REMOTE_STATUS_PY)).toMatchObject({ alive: true })
  })

  it.each(['normal exit', 'walltime with inherited stdout'])('cleans up the TERM-ignoring group member: %s', mode => {
    const timeout = mode !== 'normal exit'
    // In the timeout case the leaf holds the log pipe open after TERM kills the leader.
    const leaf = `
import os, signal, time
signal.signal(signal.SIGTERM, signal.SIG_IGN)
with open('ready.tmp', 'w') as f:
    f.write(str(os.getpgrp()))
os.replace('ready.tmp', 'ready')
time.sleep(20)
`
    const leader = `
import os, subprocess, sys, time
subprocess.Popen([sys.executable, '-I', '-c', ${JSON.stringify(leaf)}], stdout=${timeout ? 'None' : 'subprocess.DEVNULL'}, stderr=subprocess.DEVNULL)
for _ in range(200):
    if os.path.exists('ready'):
        break
    time.sleep(.01)
with open('ready') as f:
    pgid = int(f.read())
assert pgid == os.getpid() == os.getpgrp() and pgid > 1
time.sleep(${timeout ? 20 : 0})
`
    writeFileSync(join(dir, '.supervisor-spec.json'), JSON.stringify({ processToken, executable: 'python3', args: ['-I', '-c', leader], walltimeMinutes: timeout ? 0.08 : 1 }))
    writeFileSync(join(dir, 'supervisor.py'), REMOTE_SUPERVISOR_PY)
    // Linux subreaper: collect the orphan ourselves, even in containers where PID 1 does not reap zombies.
    const harness = `
import ctypes, json, os, signal, subprocess, sys, time
linux = sys.platform.startswith('linux')
if linux:
    assert ctypes.CDLL(None).prctl(36, 1, 0, 0, 0) == 0  # PR_SET_CHILD_SUBREAPER
supervisor = subprocess.Popen([sys.executable, '-I', 'supervisor.py', os.getcwd()])
group = None
try:
    deadline = time.monotonic() + 4
    while not os.path.exists('ready') and time.monotonic() < deadline:
        time.sleep(.02)
    with open('ready') as f:
        reported = int(f.read())
    with open('status.json') as f:
        started = json.load(f)
    assert reported > 1 and reported == started['pid'] and reported != os.getpgrp()
    assert started['supervisorPid'] == supervisor.pid
    group = reported
    assert supervisor.wait(timeout=11) == 0
    with open('status.json') as f:
        status = json.load(f)
    deadline = time.monotonic() + 2
    while True:
        if linux:
            try:
                os.waitpid(-group, os.WNOHANG)
            except ChildProcessError:
                pass
        try:
            os.killpg(group, 0)
        except ProcessLookupError:
            break
        if time.monotonic() >= deadline:
            raise AssertionError('orphan survived the production supervisor')
        time.sleep(.02)
    print(json.dumps(status))
except BaseException:
    if group is not None:
        try:
            os.killpg(group, signal.SIGKILL)
        except ProcessLookupError:
            pass
    if supervisor.poll() is None:
        supervisor.kill()
        supervisor.wait()
    raise
`
    const output = execFileSync('python3', ['-I', '-'], { cwd: dir, input: harness, encoding: 'utf8', timeout: 18_000 })
    const facts = timeout ? { state: 'failed', errorTail: expect.stringContaining('超出最大运行时间') } : { state: 'completed', exitCode: 0 }
    expect(JSON.parse(output)).toMatchObject({ ...facts, processToken })
    expect(driver(REMOTE_STOP_PY)).toMatchObject({ ...facts, stopped: true })
  }, 24_000)
})
