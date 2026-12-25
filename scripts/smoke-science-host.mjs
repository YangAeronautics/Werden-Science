import assert from 'node:assert/strict'
import { fork, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync, globSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { DSH_BUILD_BASELINE } from '../packages/core/contracts/src/dsh-compatibility.ts'

const script = fileURLToPath(import.meta.url)
const repo = dirname(dirname(script))
const objectMode = ['--object-detail', '--object-detail-visual', '--object-detail-content'].find(mode => process.argv.includes(mode))
const objectReceipt = objectMode && `${objectMode.slice(2)}-browser`
export const version = DSH_BUILD_BASELINE
/** Acceptance-tool acceptance host version; real Web+Desktop acceptance made rc.5 part of the verified range via dsh-compatibility.ts. */
export const RC5_ACCEPTANCE_RELEASE = '0.3.0-rc.5'
/** Smoke modes may target the build baseline or the rc.5 acceptance candidate. */
export const supportedReleases = Object.freeze([version, RC5_ACCEPTANCE_RELEASE])
export function isSupportedRelease(release = version) {
  return supportedReleases.includes(release)
}
const json = file => JSON.parse(readFileSync(file, 'utf8'))
export function isolatedEnv(root, source, { mineruLive = false, digupLive = false, digupImport = false } = {}) {
  const env = {}
  for (const [key, value] of Object.entries(source)) {
    if (/^(?:PATH|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|LANG)$/i.test(key)) env[key] = value
  }
  return { ...env, HOME: root, USERPROFILE: root, APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'),
    TEMP: join(root, 'tmp'), TMP: join(root, 'tmp'), TMPDIR: join(root, 'tmp'), DSH_HOME: join(root, 'dsh'),
    DSH_TELEMETRY_DISABLED: '1', ...(source.WERDEN_SMOKE_API_KEY ? { DEEPSEEK_API_KEY: source.WERDEN_SMOKE_API_KEY } : {}),
    ...(mineruLive ? { MINERU_API_KEY: source.WERDEN_SMOKE_MINERU_API_KEY,
      WERDEN_SMOKE_KNOWLEDGE_STRONG_MODEL: source.WERDEN_SMOKE_KNOWLEDGE_STRONG_MODEL ?? '',
      WERDEN_SMOKE_PUBLIC_PDF: source.WERDEN_SMOKE_PUBLIC_PDF, WERDEN_SMOKE_PUBLIC_TITLE: source.WERDEN_SMOKE_PUBLIC_TITLE ?? 'Public MinerU acceptance paper' } : {}),
    ...((mineruLive || digupLive || digupImport) && source.WERDEN_SMOKE_DIGUP_EXE ? { WERDEN_SMOKE_DIGUP_EXE: source.WERDEN_SMOKE_DIGUP_EXE } : {}),
    ...(digupImport ? { DIGUP_MODELS: join(root, 'empty-models'), WERDEN_SMOKE_DIGUP_IMPORT: source.WERDEN_SMOKE_DIGUP_MODELS }
      : (mineruLive || digupLive) && source.WERDEN_SMOKE_DIGUP_MODELS ? { DIGUP_MODELS: source.WERDEN_SMOKE_DIGUP_MODELS } : {}) }
}
export function verifyInstall(prefix, expected=version) {
  assert(isSupportedRelease(expected), 'Unsupported smoke target')
  const manifest = join(resolve(prefix), 'node_modules/@deepseek-ai/dsh/package.json')
  const pkg = json(manifest)
  assert.equal(pkg.name, '@deepseek-ai/dsh'); assert.equal(pkg.version, expected, 'Wrong DSH release')
  return createRequire(manifest)
}
const mark = (check, status, evidence) => console.log('SMOKE ' + JSON.stringify({ check, status, evidence }))

// On Windows/Node 24.14, recursive cpSync can abort on the worktree's path.
// Copy ordinary build files directly, and never follow links out of the package.
function copyRuntimeEntry(src, dst) {
  const entry = lstatSync(src)
  if (entry.isDirectory()) {
    mkdirSync(dst, { recursive: true })
    for (const name of readdirSync(src)) copyRuntimeEntry(join(src, name), join(dst, name))
  } else {
    assert(entry.isFile(), `Expected a regular package file: ${src}`)
    mkdirSync(dirname(dst), { recursive: true })
    copyFileSync(src, dst)
  }
}

// Materialize package runtime files only, not the workspace node_modules: all DSH peers must resolve from this installation.
function installBundle(dir) {
  for (const file of globSync('packages/*/*/package.json', { cwd: repo })) {
    const src = dirname(join(repo, file)); const pkg = json(join(src, 'package.json'))
    if (process.argv.includes('--library')) mark('library-install', 'INFO', pkg.name)
    const dst = join(dir, 'node_modules', pkg.name); mkdirSync(dst, { recursive: true })
    for (const entry of new Set(['package.json', ...globSync(pkg.files ?? [], { cwd: src })])) {
      if (/^src(?:[/\\]|$)/.test(entry)) continue
      copyRuntimeEntry(join(src, entry), join(dst, entry))
    }
    // Link only third-party runtime dependencies declared by this package. Never shadow host singleton peers.
    for (const dep of Object.keys(pkg.dependencies ?? {})) {
      if(dep.startsWith('@werden-science/') || dep.startsWith('@deepseek-ai/'))continue
      const origin=join(src,'node_modules',dep),target=join(dst,'node_modules',dep);mkdirSync(dirname(target),{recursive:true});symlinkSync(realpathSync(origin),target,process.platform==='win32'?'junction':'dir')
    }
    if (pkg.main) assert(existsSync(join(dst, pkg.main)), `Missing built ${pkg.name}/${pkg.main}; run pnpm build`)
  }
  const manifest = join(dir, 'package.json'); const profile = json(manifest)
  profile.dsh.profile.bundles.push('@werden-science/dsh-science'); profile.dependencies['@werden-science/dsh-science'] = '*'
  writeFileSync(manifest, JSON.stringify(profile));
}
async function ui(ctx, load, browserPath, root) {
  const mod = await load('playwright-core'); const { chromium } = mod.default ?? mod; const browser = await chromium.launch({ executablePath: browserPath, headless: true })
  try {
    const page = await browser.newPage(); page.setDefaultTimeout(18000)
    await page.goto(ctx.connection.authenticatedUrl(ctx.webServer.getOrigin()))
    const entry = page.locator('[data-werden-entry]'); await entry.waitFor()
    const remnants = page.locator('[data-werden-ui], [data-werden-style], [data-werden-host]')
    assert.equal(await remnants.count(), 0);
    await page.keyboard.press('Escape'); // dismiss the native first-launch modal when cancellable
    const dialog=page.getByRole('dialog'); if (await dialog.count()) mark('host-dialog','INFO',(await dialog.first().innerText()).slice(0,600))
    await entry.click(); await page.locator('[data-werden-ui] [aria-label="返回 DSH"]').click()
    await remnants.first().waitFor({ state: 'detached' }); await entry.waitFor({ state:'visible' }); assert.equal(await entry.count(), 1)
    mark('ui-enter-exit', 'PASS', { entries: 1, remainingRootsStylesAndSlots: await remnants.count() })
  } finally { await browser.close() }
}
async function child(prefix, browserPath, baseline) {
  const root = realpathSync(process.cwd()); assert(/^werden-smoke-[\w-]+$/.test(basename(root))); assert.equal(resolve(process.env.DSH_HOME), join(root, 'dsh')); assert.equal(resolve(process.env.HOME), root)
  const release = process.env.WERDEN_SMOKE_RELEASE ?? version; const require = verifyInstall(prefix, release); const load = spec => import(pathToFileURL(require.resolve(spec)).href)
  const { initializeProfileFromDefault, runProfile } = await load('@deepseek-ai/dsh/profile-boot')
  const { createLaunchEnvironmentSnapshot } = await load('@deepseek-ai/dsh-launch-environment')
  const name = 'science-smoke'; const resumeHub = process.argv.includes('--resume-hub'); const resumeSkills = process.argv.includes('--skills-resume')
  const intakeUi = process.argv.includes('--topic-intake-ui')
  const intake = intakeUi || process.argv.includes('--topic-intake')
  const resumeIntake = process.argv.includes('--resume-intake')
  const intakeTest = intake ? await import('./topic-intake-host-smoke.mjs') : undefined
  const resume = resumeHub || resumeSkills || resumeIntake
  if (!resume) initializeProfileFromDefault(name, 'web', process.env.DSH_HOME)
  const dir = join(process.env.DSH_HOME, 'profiles', name); const science = join(root, 'science'); mkdirSync(science, { recursive: true })
  const mineruLive = process.argv.includes('--mineru-public-pdf')
  if (!baseline && !resume) {
    symlinkSync(join(prefix, 'node_modules'), join(root, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
    installBundle(dir)
    const patches = [
      { id:'werden-workspace', config:{ dataRoot:science } },
      { id:'werden-literature', config:{ importDirectory:join(root,'imports'), allowCloudUpload:mineruLive } },
    ]
    if (mineruLive) patches.push({ id:'werden-knowledge', config:{ distillThreshold:1 } })
    if (intake) {
      // Pin the official browse pair per dsh-web-app/cordis.patch.yml; never open a native OS chooser.
      patches.push({ id:'agent-default-model', config:intakeTest.scriptedRoute })
      patches.push({ id:'directory-picker', disabled:true }, { insert:[
        { id:'smoke-directory-picker', name:'@deepseek-ai/dsh-host-directory-picker-browse' },
        { id:'smoke-directory-picker-ui', name:'@deepseek-ai/dsh-client-ui-directory-picker-browse' },
      ] })
    }
    writeFileSync(join(dir, 'cordis.patch.yml'), JSON.stringify(patches))
  }
  if (process.argv.includes('--library')) mark('library-profile', 'INFO', 'Isolated profile prepared; starting host')
  const { ctx, shutdown } = await runProfile({ profile: name, patchFiles: [], environment: createLaunchEnvironmentSnapshot([{ source:'process', values: process.env }]), args:['--host','127.0.0.1','--port','0','--no-open'] })
  let failed = false, intakeWire
  if (!baseline && !mineruLive && !objectMode && !process.argv.includes('--library') && !process.argv.includes('--hub-runtime') && !process.argv.includes('--settings-live-digup') && !process.argv.includes('--settings-digup-import') && !process.env.DEEPSEEK_API_KEY) mark('live-model-report','EXTERNAL_REQUIRED','No dedicated WERDEN_SMOKE_API_KEY; dispatch and UI remain independently testable')
  async function check(name, fn) { try { await fn() } catch (error) { failed = true; mark(name,'FAIL',error.message) } }
  try {
    assert.equal(ctx.profileContext.home, process.env.DSH_HOME); assert.equal(realpathSync(ctx.profileContext.dir), realpathSync(dir)); assert.equal(new URL(ctx.webServer.getOrigin()).hostname, '127.0.0.1')
    mark('host', 'PASS', { version:release, node:process.version, profile:name, baseline, origin:ctx.webServer.getOrigin() })
    if (intake) intakeWire = intakeTest.installWire(ctx, await load('@deepseek-ai/dsh-llm'), intakeUi)
    if (process.argv.includes('--preset-probe')) {
      await check('preset-revision-probe', async () => {
        const id = `probe-${randomUUID()}`
        const definition = { id, name: 'Isolated revision probe', plugins: [] }
        const unregister = await ctx.agentPresets.register(definition)
        try {
          await assert.rejects(ctx.agentPresets.register(definition), /Duplicate agent preset/)
          const roster = await ctx.agentPresets.list()
          assert(roster.some(row => row.id === id))
        } finally { await unregister() }
        assert(!(await ctx.agentPresets.list()).some(row => row.id === id))
        mark('preset-revision-probe','PASS',{duplicateRejected:true,rosterVisible:true,removedOnDispose:true})
      })
    }
    if (process.argv.includes('--native-job-probe')) {
      await check('native-job-delivery', async () => {
        const { probeNativeJobDelivery } = await import('./native-job-delivery-smoke.mjs')
        mark('native-job-delivery', 'PASS', await probeNativeJobDelivery(ctx, science))
      })
    }
    if (process.argv.includes('--account-probe')) {
      await check('account-host-probe', async () => {
        const { LlmAdapter } = await load('@deepseek-ai/dsh-llm')
        const { credentialKey } = await load('@deepseek-ai/dsh-credentials')
        const providerId = `werden-account-probe-${randomUUID().slice(0, 8)}`
        class ProbeAdapter extends LlmAdapter {
          providerInfo(provider) { return { id: provider, name: 'Werden Account Probe' } }
          async listModels(provider) { return [{ provider, id: 'probe-model-1', name: 'Probe Model 1' }] }
          async *stream() { throw new Error('probe-only') }
        }
        const releaseAdapter = ctx.llm.registerAdapter([providerId], new ProbeAdapter())
        try {
          const catalogBefore = await ctx.sessionController.modelCatalog()
          assert(catalogBefore.routableProviders.includes(providerId), 'Registered custom LlmAdapter missing from routableProviders')
          assert(catalogBefore.groups.some(g => g.id === providerId && g.models.some(m => m.id === 'probe-model-1')), 'Registered custom provider models missing from modelCatalog groups')
        } finally {
          releaseAdapter()
        }
        const catalogAfter = await ctx.sessionController.modelCatalog()
        assert(!catalogAfter.routableProviders.includes(providerId), 'Disposed custom LlmAdapter remained in routableProviders')

        const probeKey = credentialKey('werden-account', `probe-${randomUUID().slice(0, 8)}`)
        const written = await ctx.credentials.modifyRecord(probeKey, async () => ({
          kind: 'grant',
          payload: { version: 2, marker: 'account-probe' },
        }))
        assert.equal(written?.kind, 'grant')
        const readBack = await ctx.credentials.readRecord(probeKey)
        assert.equal(readBack?.payload?.marker, 'account-probe')
        await ctx.credentials.deleteRecord(probeKey)
        assert.equal(await ctx.credentials.readRecord(probeKey), undefined)
        mark('account-host-probe', 'PASS', {
          providerVisibleInModelCatalog: true,
          providerRemovedOnDispose: true,
          grantRecordModifyReadDelete: true,
        })
      })
    }
    if (!intakeUi) {
      const ids = [randomUUID(), randomUUID()]
      for (const sessionId of ids) {
        const handle = await ctx.agents.create({ sessionId, meta: { cwd: science } }); assert(ctx.agents.get(sessionId)); await handle.dispose()
        const restored = await ctx.agents.resume({ resumeSessionId:sessionId }); assert(ctx.agents.get(sessionId)); await restored.dispose()
      }
      assert.notEqual(...ids); mark('native-sessions','PASS',{ createdAndResumed:ids })
    }
    if (!baseline) {
      if (ctx.get('werdenWorkspace')?.dataRoot !== science) {
        mark('science-bundle','FAIL','Workspace service missing or not using the temporary science root; see host compatibility diagnostics')
        for (const name of objectMode ? [objectReceipt] : ['managed-dispatch','worker-evidence-report','ui-enter-exit']) mark(name,'NOT_RUN','Science bundle did not activate')
        if (intake) mark('topic-intake', 'BLOCKED', 'Science bundle did not activate')
        failed=true; return 1
      }
      mark('science-bundle','PASS','Mounted workspace uses temporary science root')
      if (intake) {
        if (intakeUi) await check('topic-intake-ui', () => intakeTest.serveTopicIntake(ctx, root, intakeWire))
        else {
          mark('ui-enter-exit', 'NOT_RUN', '--backend-only')
          const phase = resumeIntake ? 'topic-intake-cold-resume' : 'topic-intake-seed'
          await check(phase, async () => mark(phase, 'PASS', await intakeTest.runTopicIntake(ctx, root, resumeIntake, mark, intakeWire)))
        }
        return failed ? 1 : 0
      }
      if (process.argv.includes('--skills-seed') || resumeSkills) {
        await check('preset-skill-catalog', async () => mark('preset-skill-catalog','PASS', await presetSkillCatalog(ctx, science, resumeSkills)))
        return failed ? 1 : 0
      }
      if (process.argv.includes('--settings-digup-import')) {
        await check('settings-digup-import', async () => {
          const target = join(root, 'empty-models')
          assert.equal(process.env.DIGUP_MODELS, target)
          assert(!existsSync(target) || readdirSync(target).length === 0, 'Expected an empty model destination')
          const importReceipt = await checkOfflineDigupImport(ctx, process.env.WERDEN_SMOKE_DIGUP_IMPORT, join(root, 'absent'))
          const { modelManifest } = await import('../packages/retrieval/digup/src/download.ts')
          const { createHash } = await import('node:crypto')
          const { createReadStream } = await import('node:fs')
          for (const file of modelManifest) {
            const path = join(target, file.name)
            const stat = lstatSync(path)
            assert(stat.isFile() && stat.size === file.bytes, 'Imported file size mismatch')
            const hash = createHash('sha256')
            for await (const buf of createReadStream(path)) hash.update(buf)
            assert.equal(hash.digest('hex'), file.sha256, 'Imported digest mismatch')
          }
          const probe = await checkLiveDigupSettings(ctx, process.env.WERDEN_SMOKE_DIGUP_EXE, join(root, 'missing-digup.exe'))
          mark('settings-digup-import', 'PASS', { ...importReceipt, ...probe, emptyDestination: true, digestsMatched: true, networkDownload: false })
        })
        return failed ? 1 : 0
      }
      if (process.argv.includes('--settings-live-digup')) {
        await check('settings-live-digup', async () => {
          const selected = await checkLiveDigupSettings(ctx, process.env.WERDEN_SMOKE_DIGUP_EXE, join(root, 'missing-digup.exe'))
          mark('settings-live-digup', 'PASS', selected)
        })
        return failed ? 1 : 0
      }
      if (process.argv.includes('--settings-live-model')) {
        try {
          await checkLiveModelSettings(ctx, mark)
        } catch (error) {
          failed = true
          mark('settings-live-model', 'FAIL', redactSecrets(error.message, process.env))
        }
        return failed ? 1 : 0
      }
      if (mineruLive) {
        const { checkMineruIngest } = await import('./mineru-host-smoke.mjs')
        try {
          if (!await checkMineruIngest(ctx, load, process.env.WERDEN_SMOKE_PUBLIC_PDF, process.env.WERDEN_SMOKE_PUBLIC_TITLE, mark)) failed = true
        } catch (error) {
          failed = true
          mark('mineru-live-chain','FAIL',redactSecrets(error.message, process.env))
        }
        return failed ? 1 : 0
      }
      if (objectMode) {
        await check(objectReceipt, async () => {
          const { checkObjectDetailPage } = await import('./object-detail-host-smoke.mjs')
          const result = await checkObjectDetailPage(ctx, load, browserPath, objectMode, makePdf)
          if (result.status === 'EXTERNAL_REQUIRED') {
            failed = true
            mark(objectReceipt, 'EXTERNAL_REQUIRED', result)
          } else {
            mark(objectReceipt, 'PASS', result)
            if (objectMode === '--object-detail-visual') {
              const { issues } = result
              if (issues.length) failed = true
              mark('object-detail-visual-targets', issues.length ? 'FAIL' : 'PASS', issues)
            }
          }
        })
        return failed ? 1 : 0
      }
      if (process.argv.includes('--library')) {
        const { checkLibraryPage } = await import('./library-host-smoke.mjs')
        await check('library-browser', async () => mark('library-browser', 'PASS', await checkLibraryPage(ctx, load, browserPath)))
        return failed ? 1 : 0
      }
      if (process.argv.includes('--hub-runtime')) {
        const { runHubRuntime, checkHubPage } = await import('./hub-runtime-smoke.mjs')
        const label = resumeHub ? 'hub-cold-resume' : 'hub-first-turn'
        await check(label, async () => mark(label, 'PASS', await runHubRuntime(ctx, root, resumeHub)))
        if (resumeHub) {
          if (process.argv.includes('--backend-only')) mark('hub-browser','NOT_RUN','--backend-only')
          else if (browserPath) await check('hub-browser', async () => mark('hub-browser','PASS',await checkHubPage(ctx, load, browserPath)))
          else { failed = true; mark('hub-browser','EXTERNAL_REQUIRED','Set WERDEN_SMOKE_BROWSER') }
        }
        return failed ? 1 : 0
      }
      if (process.argv.includes('--insights')) {
        const { checkInsightsCapture } = await import('./insights-host-smoke.mjs')
        await check('insights-native-capture', async () => mark('insights-native-capture','PASS',await checkInsightsCapture(ctx, science)))
        // Keep the UI/analyst fixtures at exactly one trace. The backend-only scenario also
        // proves a separate, real native delegation through the owner-authenticated ledger.
        if (process.argv.includes('--backend-only') && !process.argv.includes('--analyst')) {
          await check('insights-contribution-ledger', async () => {
            const { checkContributionLedger } = await import('./insights-host-smoke.mjs')
            const owner = await ownerRoutes(ctx, fetch, 45_000)
            mark('insights-contribution-ledger', 'PASS', await checkContributionLedger(ctx, owner))
          })
        }
        if (process.argv.includes('--analyst')) {
          const { checkNativeAnalyst, checkAnalystSuggestions } = await import('./insights-host-smoke.mjs')
          await check('insights-native-analyst', async () => mark('insights-native-analyst','PASS',await checkNativeAnalyst(ctx, dir)))
          await check('insights-native-suggestions', async () => mark('insights-native-suggestions','PASS',await checkAnalystSuggestions(ctx)))
        }
        if (process.argv.includes('--backend-only') || process.argv.includes('--analyst')) mark('insights-browser','NOT_RUN','backend scenario')
        else if (browserPath) {
          const { checkInsightsPage } = await import('./insights-host-smoke.mjs')
          await check('insights-browser', async () => mark('insights-browser','PASS',await checkInsightsPage(ctx, load, browserPath)))
        } else { failed = true; mark('insights-browser','EXTERNAL_REQUIRED','Set WERDEN_SMOKE_BROWSER to installed Chromium') }
        return failed ? 1 : 0
      }
      if (process.argv.includes('--math-smoke')) {
        mark('live-lean4-kernel', 'EXTERNAL_REQUIRED', 'Local Lean 4 / Lake binary not configured; validating Tier 1 + P7 degradation path offline')
        await check('scripted-math-cycle', async () => {
          const { runScriptedMathCycle } = await import('./scripted-math-model.mjs')
          mark('scripted-math-cycle', 'PASS', await runScriptedMathCycle(ctx))
        })
        return failed ? 1 : 0
      }
      if (process.argv.includes('--research-chain') || process.argv.includes('--research-chain-unlocked')) {
        await check('research-chain-host',async()=>{
          const {runResearchChain}=await import('./research-chain-host-smoke.mjs')
          const unlocked = process.argv.includes('--research-chain-unlocked')
          const result = await runResearchChain(ctx, unlocked ? { startLocked: true } : {})
          // A real host approval request is a human gate: report it, never answer it.
          mark('research-chain-host', result.status === 'EXTERNAL_REQUIRED' ? 'EXTERNAL_REQUIRED' : 'PASS', result)
        })
      }
      if (process.argv.includes('--scripted-model')) {
        await check('scripted-model-cycle',async()=>{
          const {runScriptedScienceCycle}=await import('./scripted-science-model.mjs')
          mark('scripted-model-cycle','PASS',await runScriptedScienceCycle(ctx,makePdf))
        })
      } else await check('managed-backend', () => managed(ctx, science));
      if (process.argv.includes('--backend-only')) mark('ui-enter-exit','NOT_RUN','--backend-only')
      else if (browserPath) await check('ui-enter-exit', () => ui(ctx, load, browserPath, root))
      else { failed = true; mark('ui-enter-exit','EXTERNAL_REQUIRED','Set WERDEN_SMOKE_BROWSER to Chromium executable and install playwright-core in test prefix') }
    }
  } finally {
    try { intakeWire?.off() } finally { await shutdown.shutdown(failed ? 1 : 0) }
  }
  return failed ? 1 : 0
}
export function makePdf(text) {
  assert.match(text,/^[a-zA-Z0-9 .-]+$/)
  const stream=`BT /F1 12 Tf 20 50 Td (${text}) Tj ET`
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 1 /Kids [3 0 R] >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 650 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`]
  let pdf='%PDF-1.4\n'; const offsets=[]
  for (const [index,obj] of objects.entries()) { offsets.push(pdf.length); pdf+=`${index+1} 0 obj\n${obj}\nendobj\n` }
  const xref=pdf.length; pdf+='xref\n0 6\n0000000000 65535 f \n'+offsets.map(x=>`${String(x).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`; return Buffer.from(pdf,'ascii')
}
export function eventReader(ws, after, predicate) {
  return () => { for (;;) { const page=ws.eventsSince(after,250); const hit=page.find(predicate); if(hit)return hit; if(page.length)after=page.at(-1).seq; if(page.length<250)return undefined } }
}
async function presetSkillCatalog(ctx, science, resume) {
  const text = value => ({type:'text', text:value})
  const messageText = m => m.content.filter(b => b.type === 'text').map(b => b.text).join('\n')
  async function* chunks(block, signal) {
    signal?.throwIfAborted()
    const tool = block.type === 'tool-call'
    yield {type:'block-start', index:0, blockType:block.type}
    yield tool ? {type:'tool-call-delta', index:0, id:block.id, name:block.name, argumentsDelta:block.arguments} : {type:'text-delta', index:0, text:block.text}
    yield {type:'block-end', index:0, block}
    yield {type:'usage', usage:{inputTokens:1, outputTokens:1}}
    yield {type:'finish', reason:{kind: tool ? 'tool-calls' : 'stop'}}
  }
  const {listBundledSkills} = await import(pathToFileURL(join(repo, 'packages/core/skills/lib/index.js')).href)
  const werden = new Set(listBundledSkills().map(row => row.name))
  const expected = ['acceptance-checks','delegation','evidence-discipline','project-manager','research-playbook'].sort()
  const sessionFile = join(process.cwd(), 'skills-session.txt')
  let state
  const off = ctx.on('llm/stream', options => {
    if (options.purpose) return chunks(text('Scripted auxiliary reply'), options.signal)
    assert(state && options.sessionId === state.sessionId, 'Unexpected scripted skill session')
    const catalog = options.messages.filter(m => m.role === 'user').map(messageText)
      .filter(body => body.includes('<available_skills>')).at(-1) ?? ''
    state.skills = [...catalog.matchAll(/^- `([^`]+)`/gm)].map(match => match[1])
    if (state.expectRead && !state.requested) {
      state.requested = true
      return chunks({type:'tool-call', id:'smoke-skill-read', name:'skill', arguments:JSON.stringify({name:'research-playbook'})}, options.signal)
    }
    if (state.expectRead) {
      const result = options.messages.findLast(m => m.role === 'tool' && m.toolCallId === 'smoke-skill-read')
      assert(result && !result.isError, 'skill tool did not return research-playbook')
      state.read = messageText(result)
    }
    state.done = true
    return chunks(text('scripted skill reply'), options.signal)
  })
  const turn = async (sessionId, expectRead) => {
    state = {sessionId, expectRead, done:false}
    await ctx.sessionController.prompt({sessionId, requestId:randomUUID(), mode:'queue', content:[text('列出并加载总控的科研技能。')]}, AbortSignal.timeout(15000))
    const until = Date.now() + 15000
    while (!state.done) { assert(Date.now() < until, 'Scripted skill turn timed out'); await delay(50) }
    return state.skills.filter(name => werden.has(name)).sort()
  }
  try {
    if (!resume) {
      const {sessionId} = await ctx.sessionController.create({cwd:science, agentPreset:'werden-supervisor'})
      assert.deepEqual(await turn(sessionId, true), expected, 'Supervisor catalog does not expose the research skills')
      assert(state.read.includes('先判下一项决策'), 'research-playbook content is missing from the skill read')
      writeFileSync(sessionFile, sessionId)
      return {phase:'seed', sessionId, catalog:expected, readChars:state.read.length}
    }
    const sessionId = readFileSync(sessionFile, 'utf8')
    const resolved = await ctx.sessionController.resolveAgent(sessionId)
    const agent = resolved.session ? resolved : resolved.agent
    assert.equal(agent?.id, sessionId, 'Supervisor session did not resume')
    assert.equal(agent.session.header.agentPreset, 'werden-supervisor')
    assert.deepEqual(await turn(sessionId, false), expected, 'Resumed session lost its research skill catalog')
    return {phase:'resume', sessionId, catalog:expected}
  } finally { off() }
}
async function workerEvidence(ctx, a, b, child, settled, inbox, wait) {
  const signal=AbortSignal.timeout(45000), tool=async(name,args)=>{ const def=ctx.tools.get(name,b); assert(def,`Missing worker tool: ${name}`); return def.execute(args,{agent:b,signal}) }
  const quote='Synthetic smoke evidence. Version binding matters.'; const imports=join(process.cwd(),'imports'); mkdirSync(imports,{recursive:true}); writeFileSync(join(imports,'fixture.pdf'),makePdf(quote))
  const {paper}=await tool('werden_paper_import',{paper:{title:'Synthetic smoke fixture',authors:[],doi:null,arxiv:null,pmid:null,source:'crossref',sourceId:'local-fixture',url:'https://example.invalid/fixture',year:null}})
  const {paperId}=paper; await tool('werden_paper_fetch_fulltext',{paperId,filename:'fixture.pdf'})
  const receipt=await tool('werden_paper_parse',{paperId}); assert(receipt.queued && receipt.jobId)
  const parse=await wait(async()=>{
    const status=await tool('werden_paper_parse_status',{jobId:receipt.jobId})
    assert.notEqual(status.status,'failed',JSON.stringify(status))
    return ['completed','degraded'].includes(status.status) && status.parseId && status
  },'durable parse completion',40000)
  const read=await tool('werden_paper_read',{parseId:parse.parseId}); assert.equal(read.paperId,paperId); assert.equal(read.text,quote)
  const {anchorId}=read.anchors[0]; assert.equal(read.anchors[0].page,1)
  // Direct tool execution has no host turn, so a provenance-stamped write cannot pass here, and
  // werden_evidence_audit is object-scoped (no object exists without a write), so this path proves
  // only read tools. Real-turn coverage: --scripted-model (v1 -> v2 pinned reads) and --research-chain.
  mark('worker-evidence-report','NOT_RUN',{worker:b.session.id,supervisor:a.session.id,paperId,parseId:parse.parseId,quality:parse.parseQuality,degraded:parse.degraded,reason:parse.reason,anchorId,readOnlyTools:true,modelGenerated:false,uncoveredBy:'direct execution lacks turn/start+tool/call and an object scope; covered by scripted/chain real turns'})
}
async function managed(ctx, science) {
  const ws = ctx.werdenWorkspace, service = ctx.werdenAgents, topicId = randomUUID(), token = randomUUID()
  const inbox = []; const off = ctx.on('agent/inbox/inserted', ({agent,message}) => inbox.push({id:agent.session.id, text:JSON.stringify(message)}))
  const wait = async (fn, label, ms=15000) => { const until = Date.now()+ms; while (Date.now()<until) { const value = await fn(); if(value)return value; await delay(100) } throw new Error(`Timed out: ${label}`) }
  const settled = async opId => { const op = await wait(() => { const x=ws.getOperation(opId); return x && !['pending','dispatching'].includes(x.status) && x }, `delivery ${opId}`); assert.equal(op.status,'completed',JSON.stringify(op.result)) }
  try {
    ws.upsertTopic({id:topicId,slug:'smoke',title:'Smoke',phase:'surveying',updatedAt:Date.now()})
    const parent = await service.ensureSession({presetId:'werden-supervisor',topicId})
    const task = `隔离验收 ${token}。本次由验收程序执行证据工具，请勿写文件、调用工具或汇报。`
    const child = service.dispatch(parent.sessionId,{task,presetId:'werden-literature',topicId,nodeTitle:'Smoke survey'}); await settled(child.opId)
    const a = ctx.agents.get(parent.sessionId), b = ctx.agents.get(child.sessionId); assert(a && b); assert.notEqual(a.session.id,b.session.id)
    for (const [agent,preset] of [[a,'werden-supervisor'],[b,'werden-literature']]) { assert.equal(agent.session.header.cwd, science); assert.equal(agent.session.header.agentPreset,preset) }
    await wait(() => inbox.some(x=>x.id===b.session.id && x.text.includes(token)), 'specialist inbox')
    assert(ctx.tools.get('literature_save_survey_note',b)); assert(!ctx.tools.get('literature_save_survey_note',a)); assert(!ctx.tools.get('literature_save_survey_note'))
    mark('managed-dispatch','PASS',{parent:a.session.id,child:b.session.id,opId:child.opId,node:child.nodeId,childInbox:true})
    await workerEvidence(ctx,a,b,child,settled,inbox,wait)
    if (process.env.DEEPSEEK_API_KEY) {
      const survey = await ctx.werdenObjects.create('survey', topicId)
      const address = `werden:survey/${survey.id}`
      const marker = `Smoke ${randomUUID()}`
      const task = `隔离验收。请调用 literature_save_survey_note，objectId=${survey.id}，expectedDraftRevision=${survey.draftRevision}，标题和正文须包含 ${marker}，将正文标明为未经核验的测试笔记。保存成功后调用 werden_report_to_supervisor，status=completed，summary 包含 ${marker}，artifacts 填 ["${address}"]。`
      const cursor = ws.latestEventSeq()
      const live = service.dispatch(parent.sessionId, { topicId, presetId: 'werden-literature', objectId: survey.id, task })
      await settled(live.opId)
      const report = await wait(eventReader(ws, cursor, e => e.type === 'specialist-report' && e.payload.sessionId === live.sessionId && e.payload.status === 'completed'), 'model report', 120000)
      assert(report.payload.artifacts.includes(address), 'Report did not reference the scoped survey')
      assert(report.payload.summary.includes(marker), 'Report did not include the test marker')
      const events = () => ctx.agents.get(live.sessionId)?.session.snapshotEvents() ?? []
      const receipt = await wait(() => savedNoteReceipt(events(), survey.id), 'durable literature_save_survey_note receipt')
      const note = await ctx.werdenObjects.read(survey.id, receipt.file)
      assert(note.includes(marker), 'Stored tool output did not include the test marker')
      await wait(() => inbox.some(x => x.id === a.session.id && x.text.includes(marker)), 'model report received')
      mark('live-model-report', 'PASS', { parent: a.session.id, child: live.sessionId, address, tool: 'literature_save_survey_note', file: receipt.file, draftRevision: receipt.draftRevision, supervisorInbox: true })
    }
  } finally {off()}
}
export function savedNoteReceipt(events, objectId) {
  const calls = new Map(events.filter(e => e.type === 'tool/call' && e.data.name === 'literature_save_survey_note')
    .map(e => [e.data.callId, e.seq]))
  for (const event of events) {
    if (event.type !== 'tool/result' || event.data.error || event.data.message?.isError) continue
    const callSeq = calls.get(event.data.message?.toolCallId)
    const meta = event.data.meta
    if (callSeq === undefined || callSeq >= event.seq || meta?.objectId !== objectId || meta.degraded !== false) continue
    if (typeof meta.file !== 'string' || !/^note-\d+-\d+\.md$/.test(meta.file) || !Number.isSafeInteger(meta.draftRevision) || meta.draftRevision < 1) continue
    return { file: meta.file, draftRevision: meta.draftRevision }
  }
}

async function ownerRoutes(ctx, request, timeoutMs) {
  const origin = ctx.webServer.getOrigin()
  const signal = AbortSignal.timeout(timeoutMs)
  const signed = await request(ctx.connection.authenticatedUrl(origin), { redirect: 'manual', signal })
  const cookie = signed.headers.getSetCookie()[0]?.split(';')[0]
  assert(signed.status === 303 && cookie, 'Isolated DSH did not issue owner credentials')
  return async function call(route, method = 'GET', payload) {
    const headers = { cookie, origin, ...(payload ? { 'content-type': 'application/json' } : {}) }
    const response = await request(new URL(`/werden/api/${route}`, origin), {
      method, headers, ...(payload ? { body: JSON.stringify(payload) } : {}), signal, redirect: 'error',
    })
    assert.equal(response.status, 200, `${method} ${route} failed`)
    return response.json()
  }
}

export async function checkOfflineDigupImport(ctx, directory, missing, request = fetch) {
  const call = await ownerRoutes(ctx, request, 120_000)
  const bad = await call('models/digup/import-local', 'POST', { directory: missing })
  assert(bad.verified === false && bad.degraded === true, 'Missing source not rejected')
  const result = await call('models/digup/import-local', 'POST', { directory })
  const code = ['DIGUP_LOCAL_INVALID', 'DIGUP_LOCAL_MISSING', 'DIGUP_LOCAL_BUSY', 'DIGUP_LOCAL_INTEGRITY', 'DIGUP_LOCAL_FAILED'].includes(result.reason) ? result.reason : 'UNKNOWN'
  assert(result.verified === true && result.degraded === false && result.reason === null, `Local install not confirmed: ${code}`)
  assert(Array.isArray(result.packages) && result.packages.length === 2 && ['text', 'media'].every(id => result.packages.some(p =>
    p.id === id && p.state === 'ready' && Number.isSafeInteger(p.total) && p.total > 0 && p.bytes === p.total)), 'Incomplete package receipt')
  assert(!(await call('preferences')).digupCommand, 'Import silently set a command')
  return { verifiedPackages: 2, missingSourceRejected: true }
}

export async function checkLiveDigupSettings(ctx, executable, invalidExecutable, request = fetch) {
  const call = await ownerRoutes(ctx, request, 130_000)
  const saved = await call('models/digup/probe', 'POST', { command: executable })
  assert(saved.verified === true && saved.degraded === false, 'DigUp did not return a verified embedding')
  assert(saved.tier === 'R1' || saved.tier === 'R2', 'DigUp downgraded to keyword retrieval')
  assert.equal(saved.embeddingDimensions, 768, 'Expected a validated 768-dimensional text vector')
  assert.equal(saved.command, executable, 'DigUp acknowledged a different command')
  assert((await call('preferences')).digupCommand === executable, 'Verified command was not saved')
  const rejected = await call('models/digup/probe', 'POST', { command: invalidExecutable })
  assert(rejected.verified === false && rejected.degraded === true, 'Missing executable was not rejected')
  assert((await call('preferences')).digupCommand === executable, 'Failed check overwrote the verified command')
  return { tier: saved.tier, embeddingDimensions: saved.embeddingDimensions, savedPathReadBack: true, badPathRejected: true }
}

// Independent backend scenario for the same settings endpoints used by the workbench.
export async function checkLiveModelSettings(ctx, receipt, request = fetch) {
  const call = await ownerRoutes(ctx, request, 100_000)
  const catalog = await call('models')
  const initial = catalog.default
  const group = catalog.groups.find(group => catalog.routableProviders.includes(group.id) && group.id === initial.provider)
  const available = group?.models ?? []
  const model = available.find(row => row.id !== initial.model) ?? available.find(row => row.id === initial.model)
  assert(group && model, 'No routable model in the isolated host default provider')
  const input = { provider: group.id, model: model.id }
  const { selected } = await call('models/default', 'PUT', input)
  assert.equal(selected?.provider, input.provider)
  assert.equal(selected?.model, input.model)
  const { default: saved } = await call('models')
  assert.equal(saved?.provider, input.provider)
  assert.equal(saved?.model, input.model)
  receipt('settings-model-persistence', 'PASS', { selected: input, changed: initial.model !== input.model })
  const operation = await call('models/test', 'POST', input)
  const failure = typeof operation.reason === 'string' && /^[A-Z_]{2,64}$/.test(operation.reason) ? operation.reason : 'MODEL_PROBE_FAILED'
  assert(operation.verified === true && operation.degraded === false && operation.reason === null, `Provider did not return a verified completion: ${failure}`)
  assert.deepEqual(operation.selection, input)
  receipt('settings-live-model', 'PASS', { selected: input, completedNonemptyReply: true })
}

export function redactSecrets(text, env) {
  return [env.DEEPSEEK_API_KEY, env.MINERU_API_KEY].filter(Boolean).reduce((value, secret) => value.replaceAll(secret, '[redacted]'), text)
}
// UI-only worker: no inherited host banner/logs (they may carry an owner URL). Only expose the origin.
async function launchIntakeUi(prefix, cwd, env) {
  const worker = fork(script, ['--worker', resolve(prefix), '', '--topic-intake-ui'], {
    cwd, env, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
  })
  const input = createInterface({ input: process.stdin })
  let ready = false, stopping = false
  const stop = () => {
    stopping = true
    if (ready && worker.connected) worker.send('stop')
  }
  input.on('line', line => { if (line.trim() === 'stop') stop() })
  process.once('SIGINT', stop); process.once('SIGTERM', stop)
  worker.on('message', value => {
    if (typeof value !== 'string' || !/^http:\/\/127\.0\.0\.1:\d+$/.test(value)) return
    ready = true
    if (stopping) return stop()
    mark('topic-intake-ui', 'INFO', { origin:value, model:'scripted', stop:'Type stop and press Enter' })
  })
  try {
    const status = await new Promise((resolve, reject) => {
      worker.once('error', reject)
      worker.once('close', code => resolve(code ?? 1))
    })
    if (!ready || status !== 0) mark('topic-intake-ui', 'FAIL', 'Isolated worker failed; verify the backend scenario first')
    return ready ? status : 1
  } finally {
    input.close()
    process.off('SIGINT', stop); process.off('SIGTERM', stop)
  }
}
async function launch() {
  const intakeUi = process.argv.includes('--topic-intake-ui')
  const intake = process.argv.includes('--topic-intake')
  if (intakeUi || intake) {
    const args = process.argv.slice(2)
    const allowed = intakeUi ? ['--topic-intake-ui','--topic-intake','--scripted-model'] : ['--topic-intake','--backend-only','--scripted-model']
    assert(!process.env.WERDEN_SMOKE_API_KEY && !process.env.WERDEN_SMOKE_MINERU_API_KEY, 'Topic intake requires an offline fixture environment')
    assert(args.every(arg => allowed.includes(arg)) && (intakeUi || allowed.every(arg => args.includes(arg))),
      'Use --backend-only --scripted-model --topic-intake or --topic-intake-ui alone')
  }
  const digupLive = process.argv.includes('--settings-live-digup')
  const digupImport = process.argv.includes('--settings-digup-import')
  if (digupLive || digupImport) {
    const scenario = digupImport ? '--settings-digup-import' : '--settings-live-digup'
    assert.deepEqual(process.argv.slice(2), [scenario], `${scenario} is a standalone backend scenario`)
    if (!process.env.WERDEN_SMOKE_DIGUP_EXE || !process.env.WERDEN_SMOKE_DIGUP_MODELS) {
      mark(scenario.slice(2), 'EXTERNAL_REQUIRED', 'Set WERDEN_SMOKE_DIGUP_EXE and WERDEN_SMOKE_DIGUP_MODELS')
      return 1
    }
  }
  if (process.argv.includes('--settings-live-model')) {
    assert.deepEqual(process.argv.slice(2), ['--settings-live-model'], '--settings-live-model is a standalone backend scenario')
    if (!process.env.WERDEN_SMOKE_API_KEY) {
      mark('settings-live-model', 'EXTERNAL_REQUIRED', 'Set dedicated WERDEN_SMOKE_API_KEY')
      return 1
    }
  }
  const mineruLive = process.argv.includes('--mineru-public-pdf')
  if (mineruLive) {
    assert.deepEqual(process.argv.slice(2), ['--mineru-public-pdf'], '--mineru-public-pdf is a standalone opt-in to upload the specified public PDF')
    if (!process.env.WERDEN_SMOKE_MINERU_API_KEY || !process.env.WERDEN_SMOKE_PUBLIC_PDF) {
      mark('mineru-live-chain','EXTERNAL_REQUIRED','Set WERDEN_SMOKE_MINERU_API_KEY and WERDEN_SMOKE_PUBLIC_PDF to an approved public PDF')
      return 1
    }
  }
  if (process.argv.includes('--insights')) {
    assert(process.argv.slice(2).every(option => option === '--insights' || option === '--backend-only' || option === '--analyst'), '--insights is a standalone offline host scenario')
    assert(!process.env.WERDEN_SMOKE_API_KEY, '--insights runs offline')
  }
  if (process.argv.includes('--scripted-model') || process.argv.includes('--math-smoke')) {
    assert(!process.env.WERDEN_SMOKE_API_KEY, 'Do not combine --scripted-model / --math-smoke and WERDEN_SMOKE_API_KEY')
    assert(!process.argv.includes('--baseline'), '--scripted-model / --math-smoke requires the science bundle')
  }
  const skills = process.argv.includes('--skills')
  if (skills) {
    assert(!process.env.WERDEN_SMOKE_API_KEY, '--skills runs offline')
    assert(!process.argv.includes('--baseline'), '--skills requires the science bundle')
    assert(isSupportedRelease(process.env.WERDEN_SMOKE_RELEASE ?? version), `--skills requires a supported DSH release (${supportedReleases.join(', ')})`)
  }
  const hub = process.argv.includes('--hub-runtime')
  if (hub) {
    assert(!process.env.WERDEN_SMOKE_API_KEY, '--hub-runtime requires an offline scripted model')
    assert(!process.argv.includes('--baseline') && !process.argv.includes('--scripted-model'), '--hub-runtime is a standalone science-bundle scenario')
    assert(isSupportedRelease(process.env.WERDEN_SMOKE_RELEASE ?? version), `--hub-runtime requires a supported DSH release (${supportedReleases.join(', ')})`)
  }
  const prefix = process.env.WERDEN_SMOKE_INSTALL
  if (process.argv.includes('--library') || objectMode) {
    const mode = objectMode ?? '--library'
    const options = process.argv.slice(objectMode && process.argv[2] === '--' ? 3 : 2)
    assert.deepEqual(options, [mode], `${mode} is a standalone real-browser scenario`)
    assert(!process.env.WERDEN_SMOKE_API_KEY, `${mode} runs offline`)
    if (objectMode) assert(isSupportedRelease(process.env.WERDEN_SMOKE_RELEASE ?? version), `${mode} requires a supported DSH release (${supportedReleases.join(', ')})`)
    try {
      assert(prefix, 'Set WERDEN_SMOKE_INSTALL to a supported standalone npm prefix')
      verifyInstall(prefix, process.env.WERDEN_SMOKE_RELEASE ?? version).resolve('playwright-core')
      assert(process.env.WERDEN_SMOKE_BROWSER && existsSync(process.env.WERDEN_SMOKE_BROWSER), 'Set WERDEN_SMOKE_BROWSER to the Chromium executable')
    } catch (error) { mark(`${mode.slice(2)}-browser`, 'EXTERNAL_REQUIRED', error.message); return 1 }
  }
  const release = process.env.WERDEN_SMOKE_RELEASE ?? version
  if (!prefix) throw new Error(`Set WERDEN_SMOKE_INSTALL to a separate npm prefix containing @deepseek-ai/dsh@${release}`)
  verifyInstall(prefix,release)
  let screenshots
  if (objectMode && objectMode !== '--object-detail' && process.env.WERDEN_SMOKE_SCREENSHOTS) {
    const requested = process.env.WERDEN_SMOKE_SCREENSHOTS
    assert(isAbsolute(requested), 'Use a fresh absolute screenshot directory outside the repository')
    screenshots = join(realpathSync(dirname(requested)), basename(requested))
    const local = relative(realpathSync(repo), screenshots)
    assert(isAbsolute(local) || /^\.\.[/\\]/.test(local), 'Never write screenshots to the repository')
    mkdirSync(screenshots, { mode: 0o700 }) // no overwriting older evidence
  }
  const temp = realpathSync(tmpdir()); const root = mkdtempSync(join(temp, 'werden-smoke-')); const env = isolatedEnv(root, process.env, { mineruLive, digupLive, digupImport })
  if (screenshots) env.WERDEN_SMOKE_SCREENSHOTS = screenshots
  env.WERDEN_SMOKE_RELEASE = release
  for (const dir of [env.APPDATA, env.LOCALAPPDATA, env.TEMP]) mkdirSync(dir)
  try {
    if (intakeUi) return await launchIntakeUi(prefix, root, env)
    const options = process.argv.slice(2).filter(option=>['--baseline','--backend-only','--native-job-probe','--account-probe','--scripted-model','--math-smoke','--preset-probe','--hub-runtime','--library','--object-detail','--object-detail-visual','--object-detail-content','--insights','--analyst','--mineru-public-pdf','--research-chain','--research-chain-unlocked','--topic-intake','--settings-live-model','--settings-live-digup','--settings-digup-import'].includes(option))
    const phases = intake ? [[], ['--resume-intake']] : hub ? [[], ['--resume-hub']] : skills ? [['--skills-seed'], ['--skills-resume']] : [[]]
    for (const phase of phases) {
    const result = spawnSync(process.execPath, [script,'--worker',resolve(prefix),process.env.WERDEN_SMOKE_BROWSER ?? '',...options,...phase], { cwd:root,env,encoding:'utf8',timeout:mineruLive ? 780000 : 240000,maxBuffer:8*1024*1024,windowsHide:true })
    // DSH may print an authenticated URL on stdout. Emit only our receipts; redact all query/fragment strings in diagnostics.
    for (const line of (result.stdout || '').split(/\r?\n/)) if (line.startsWith('SMOKE ')) console.log(line)
    if (result.error) throw result.error
    if (result.status !== 0) console.error(redactSecrets((result.stderr || '').replace(/([?#])[^\s]+/g,'$1[redacted]'), env).slice(-5000))
    if (result.status !== 0) return result.status ?? 1
    }
    return 0
  } finally { assert.equal(dirname(realpathSync(root)),temp); assert(/^werden-smoke-[\w-]+$/.test(basename(root))); rmSync(root,{recursive:true,force:true,maxRetries:4,retryDelay:250}) }
}
if (process.argv[1] && resolve(process.argv[1]) === script) {
  try { process.exitCode = process.argv[2] === '--worker' ? await child(process.argv[3], process.argv[4], process.argv.includes('--baseline')) : await launch() }
  catch (error) { console.error(error.message); process.exitCode = 1 }
}
