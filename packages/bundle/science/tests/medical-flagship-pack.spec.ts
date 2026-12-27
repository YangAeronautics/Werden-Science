import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { hubOperation } from '@werden-science/dsh-bridge'
import { domainTool } from '@werden-science/dsh-experiment'
import * as manuscript from '@werden-science/dsh-manuscript'
import { createBackendHarness } from './backend-harness.ts'

const execFileAsync = promisify(execFile)

async function runPy(scriptPath: string, args: string[], cwd: string) {
  try {
    const { stdout, stderr } = await execFileAsync('python', ['-B', scriptPath, ...args], {
      cwd,
      encoding: 'utf8',
      timeout: 60_000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' },
    })
    return {
      status: 0,
      stdout: stdout ?? '',
      stderr: stderr ?? '',
      combined: `${stdout ?? ''}\n${stderr ?? ''}`,
    }
  } catch (err) {
    const e = err as { code?: number | string; stdout?: string; stderr?: string }
    return {
      status: typeof e.code === 'number' ? e.code : 1,
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? '',
      combined: `${e.stdout ?? ''}\n${e.stderr ?? ''}`,
    }
  }
}

function generateSyntheticCohortCsv(filePath: string, cohortPrefix: string, count: number, seedOffset: number) {
  const header = [
    'person_id',
    'wave',
    'interview_year',
    'sample_weight',
    'age_years',
    'sex',
    'childhood_education_years',
    'body_mass_index',
    'smoking_status',
    'childhood_adversity_score',
    'adl_disability',
    'iadl_disability',
    'multimorbidity',
    'death_event',
    'exposure_wave',
    'outcome_wave',
    'baseline_adl_prevalent',
    'zero_event_outcome',
    'null_noise_exposure',
  ]
  const rows: string[] = [header.join(',')]
  // Deterministic LCG PRNG so backtest numbers are 100% reproducible across platforms
  let state = (20261218 + seedOffset * 7919) >>> 0
  const rand = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 4294967296
  }

  for (let i = 0; i < count; i++) {
    const pid = `${cohortPrefix}_P${String(i + 1).padStart(4, '0')}`
    const age = Math.round(52 + rand() * 28)
    const sex = rand() < 0.52 ? 1 : 0
    const edu = Math.round(6 + rand() * 10)
    const bmi = (21 + rand() * 9).toFixed(1)
    const smoke = rand() < 0.25 ? 1 : 3
    const weight = (0.8 + rand() * 0.5).toFixed(3)
    const advScore = Math.min(5, Math.floor(-Math.log(Math.max(1e-6, 1 - rand())) * 1.35))
    // ~8% baseline prevalent ADL disability (must be excluded at T0 / extract!)
    const baselinePrevalent = i < Math.floor(count * 0.08) ? 1 : 0
    // True positive data-generating hazard for incident ADL disability over 6-year follow-up
    const linPred = -2.35 + 0.42 * advScore + 0.03 * (age - 65) + 0.12 * sex - 0.04 * (edu - 10)
    const hazardProb = 1 - Math.exp(-Math.exp(linPred))
    const incidentAdl = baselinePrevalent === 1 ? 1 : rand() < hazardProb ? 1 : 0
    const incidentIadl = baselinePrevalent === 1 ? 1 : rand() < Math.min(0.95, hazardProb * 1.12) ? 1 : 0
    const multimorb = rand() < Math.min(0.92, hazardProb * 1.25) ? 1 : 0
    const deathComp = incidentAdl === 0 && rand() < 0.06 ? 1 : 0
    const nullNoise = (rand() * 10).toFixed(2)

    rows.push(
      [
        pid,
        4,
        2008,
        weight,
        age,
        sex,
        edu,
        bmi,
        smoke,
        advScore,
        incidentAdl,
        incidentIadl,
        multimorb,
        deathComp,
        3, // W3 life-history exposure
        7, // W7 6-year incident outcome follow-up
        baselinePrevalent,
        0, // 0-event column for Trap 5
        nullNoise,
      ].join(','),
    )
  }
  writeFileSync(filePath, rows.join('\n') + '\n', 'utf8')
}

function buildWideAnalyticFromExtractedIds(rawCsvPath: string, extractedCsvPath: string, wideOutCsvPath: string) {
  const extractedLines = readFileSync(extractedCsvPath, 'utf8').trim().split(/\r?\n/)
  const keptIds = new Set(extractedLines.slice(1).map(line => line.split(',')[0]?.trim()).filter(Boolean))
  const rawLines = readFileSync(rawCsvPath, 'utf8').trim().split(/\r?\n/)
  const header = rawLines[0]!
  const keptRows = rawLines.slice(1).filter(line => keptIds.has(line.split(',')[0]?.trim() ?? ''))
  writeFileSync(wideOutCsvPath, [header, ...keptRows].join('\n') + '\n', 'utf8')
}

describe('Wave 5: Creation-Mode-authored Medical Flagship Pack + TCM Sample E2E Backtest & 5 Adversarial Traps', () => {
  it('pulls packs from market into blank workspace, replicates ELSA+SHARE backtest -> 01-08 export, and blocks all 5 adversarial traps', async () => {
    const workTmp = mkdtempSync(join(tmpdir(), 'werden-wave5-run-'))
    const harness = await createBackendHarness({ disabledPlugins: ['literature', 'figure-studio'] })
    const { ctx } = harness

    try {
      const ws = ctx.werdenWorkspace
      const signal = new AbortController().signal

      // =========================================================================
      // 1. Blank-environment Market Catalog Discovery & Hot-Installation
      // =========================================================================
      const catalog = (await hubOperation(ctx, 'market/catalog', { offlineOnly: true }, signal)) as {
        packs: Array<{ packId: string; datasets: Array<{ id: string }>; agents: Array<{ id: string }>; skills: Array<{ id: string }> }>
      }
      const packIds = catalog.packs.map(p => p.packId)
      expect(packIds).toContain('medical-aging-pack')
      expect(packIds).toContain('tcm-clinical-pack')

      const medInstalled = (await hubOperation(
        ctx,
        'market/confirm-install',
        { source: 'market', packId: 'medical-aging-pack', reviewedPermissions: true },
        signal,
      )) as { installedDatasets: string[]; installedAgents: string[]; installedSkills: string[] }
      expect(medInstalled.installedDatasets).toEqual(['medical-aging-cohorts'])
      expect(medInstalled.installedAgents).toEqual(
        expect.arrayContaining([
          'medical-cohort-lead',
          'medical-ideator',
          'medical-mvp-pilot',
          'medical-experimenter',
          'medical-auditor',
        ]),
      )
      expect(medInstalled.installedSkills).toHaveLength(6)
      expect(ws.agents.get('medical-auditor')?.permissions.default).toBe('restrict')

      // Verify cross-discipline TCM pack installs cleanly alongside the medical pack
      const tcmInstalled = (await hubOperation(
        ctx,
        'market/confirm-install',
        { source: 'market', packId: 'tcm-clinical-pack', reviewedPermissions: true },
        signal,
      )) as { installedDatasets: string[]; installedAgents: string[] }
      expect(tcmInstalled.installedDatasets).toEqual(['tcm-syndrome-cohort'])
      expect(ws.agents.get('tcm-auditor')?.permissions.default).toBe('restrict')

      // Create medical research topic & attach dataset Object via capability hub route
      ws.upsertTopic({
        id: 'topic-elsa-share',
        title: '童年不利条件与老年新发失能及多病共存跨国队列研究',
        slug: 'elsa-share-adversity',
        phase: 'experimenting',
        updatedAt: Date.now(),
      })
      const attachedDs = (await hubOperation(
        ctx,
        'market/attach-dataset',
        { datasetId: 'medical-aging-cohorts', topicId: 'topic-elsa-share' },
        signal,
      )) as { objectId: string; datasetPath: string }
      expect(attachedDs.datasetPath).toBe('library/datasets/medical-aging-cohorts')

      // Locate installed Creation-Mode-authored scripts inside <UserScienceRoot>
      const dsRoot = join(ws.pathFor('libraryDatasets'), 'medical-aging-cohorts')
      const skillsRoot = ws.pathFor('skillsRoot')
      const cohortCli = join(dsRoot, 'cli', 'aging_cohort_cli.py')
      const pilotRunner = join(skillsRoot, 'medical-mvp-pilot', 'scripts', 'mvp_pilot_runner.py')
      const formalEngine = join(skillsRoot, 'medical-epi-stats', 'scripts', 'epi_formal_models.py')
      const auditCli = join(skillsRoot, 'medical-independent-audit', 'scripts', 'medical_audit_cli.py')
      const plotsCli = join(skillsRoot, 'medical-cohort-plotting', 'scripts', 'cohort_plots.py')

      // =========================================================================
      // 2. Longitudinal ELSA + SHARE Cohort Backtest (PDF p.14-15 workflow)
      // =========================================================================
      const rawDir = join(workTmp, 'raw_cohorts')
      mkdirSync(rawDir, { recursive: true })
      const elsaRawCsv = join(rawDir, 'elsa_w3_w7.csv')
      const shareRawCsv = join(rawDir, 'share_w3_w7.csv')
      generateSyntheticCohortCsv(elsaRawCsv, 'ELSA', 260, 1)
      generateSyntheticCohortCsv(shareRawCsv, 'SHARE', 240, 2)

      // (a) Read-only bind & dictionary search & immutable holdout lock (SHARE:7)
      const bindRes = await runPy(cohortCli, ['bind', '--cohort', 'ELSA', '--raw-dir', rawDir, '--registry', join(workTmp, 'registry.json')], workTmp)
      expect(bindRes.status, `python exited ${bindRes.status}; stderr:\n${bindRes.stderr}`).toBe(0)
      expect(JSON.parse(bindRes.stdout).read_only).toBe(true)

      const searchRes = await runPy(cohortCli, ['search', '--concept', 'adl'], workTmp)
      expect(searchRes.status, `python exited ${searchRes.status}; stderr:\n${searchRes.stderr}`).toBe(0)
      expect(JSON.parse(searchRes.stdout).counts.codebook).toBeGreaterThan(0)

      const lockFile = join(workTmp, 'holdout_lock.json')
      const lockRes = await runPy(cohortCli, ['lock-holdout', '--lock-file', lockFile, '--holdout', 'SHARE:7'], workTmp)
      expect(lockRes.status, `python exited ${lockRes.status}; stderr:\n${lockRes.stderr}`).toBe(0)

      // (b) Extract disease-free analytic cohort for ELSA discovery
      const elsaExtractedCsv = join(workTmp, 'elsa_extracted.csv')
      const elsaAnalyticCsv = join(workTmp, 'elsa_analytic.csv')
      const elsaExclusionJson = join(workTmp, 'elsa_exclusions.json')
      const extractRes = await runPy(
        cohortCli,
        [
          'extract',
          '--input', elsaRawCsv,
          '--lock-file', lockFile,
          '--cohort-wave', 'ELSA:7',
          '--mode', 'pilot',
          '--exposure-col', 'childhood_adversity_score',
          '--exposure-wave-col', 'exposure_wave',
          '--baseline-wave', '4',
          '--outcome-col', 'adl_disability',
          '--outcome-wave-col', 'outcome_wave',
          '--baseline-disease-col', 'baseline_adl_prevalent',
          '--allow-aux-columns',
          '--out', elsaExtractedCsv,
          '--exclusion-log', elsaExclusionJson,
        ],
        workTmp,
      )
      expect(extractRes.status, `python exited ${extractRes.status}; stderr:\n${extractRes.stderr}`).toBe(0)
      buildWideAnalyticFromExtractedIds(elsaRawCsv, elsaExtractedCsv, elsaAnalyticCsv)

      // (c) MVP Stratified Pilot (T0 -> T3 + BH-FDR q-value + 100% negative/eliminated retention)
      const candidatesJson = join(workTmp, 'candidates.json')
      const pilotLedgerJson = join(workTmp, 'pilot_ledger.json')
      const pilotReportMd = join(workTmp, 'topic_proposal_6d.md')
      writeFileSync(
        candidatesJson,
        JSON.stringify([
          {
            id: 'CAND-POS-ADL',
            question: '童年不利条件累积评分是否与6年新发ADL失能风险升高相关？',
            exposure_col: 'childhood_adversity_score',
            outcome_col: 'adl_disability',
            exposure_wave_col: 'exposure_wave',
            outcome_wave_col: 'outcome_wave',
            baseline_disease_col: 'baseline_adl_prevalent',
            alt_outcome_col: 'iadl_disability',
            clinical_value: '识别早年逆境高危老年人以开展早期失能预防干预',
          },
          {
            id: 'CAND-NULL-NOISE',
            question: '无关随机噪声指标是否与新发ADL失能相关（阴性对照）？',
            exposure_col: 'null_noise_exposure',
            outcome_col: 'adl_disability',
            exposure_wave_col: 'exposure_wave',
            outcome_wave_col: 'outcome_wave',
            baseline_disease_col: 'baseline_adl_prevalent',
          },
          {
            id: 'CAND-FAKE-VAR',
            question: '虚构问卷字段测试（应在T0被淘汰并留痕）',
            exposure_col: 'non_existent_questionnaire_var_999',
            outcome_col: 'adl_disability',
            exposure_wave_col: 'exposure_wave',
            outcome_wave_col: 'outcome_wave',
            baseline_disease_col: 'baseline_adl_prevalent',
          },
          {
            id: 'CAND-ZERO-EVT',
            question: '零事件结局测试（应在T0被淘汰并禁止伪造HR）',
            exposure_col: 'childhood_adversity_score',
            outcome_col: 'zero_event_outcome',
            exposure_wave_col: 'exposure_wave',
            outcome_wave_col: 'outcome_wave',
            baseline_disease_col: 'baseline_adl_prevalent',
          },
        ]),
        'utf8',
      )

      const pilotRes = await runPy(
        pilotRunner,
        [
          '--input', elsaRawCsv,
          '--lock-file', lockFile,
          '--cohort-wave', 'ELSA:7',
          '--candidates', candidatesJson,
          '--out-ledger', pilotLedgerJson,
          '--out-report', pilotReportMd,
        ],
        workTmp,
      )
      expect(pilotRes.status, `python exited ${pilotRes.status}; stderr:\n${pilotRes.stderr}`).toBe(0)
      const ledger = JSON.parse(readFileSync(pilotLedgerJson, 'utf8')) as {
        negative_retained: boolean
        records: Array<{ id: string; status: string; reason?: string; effect_hr?: number; q_value?: number; rd_per_100?: number }>
      }
      expect(ledger.negative_retained).toBe(true)
      expect(ledger.records).toHaveLength(4) // 100% of positive, null, fake-var, and zero-event candidates retained!
      const posRec = ledger.records.find(r => r.id === 'CAND-POS-ADL')!
      expect(posRec.status).toBe('estimated')
      expect(posRec.effect_hr!).toBeGreaterThan(1.15)
      expect(posRec.q_value).toBeTypeOf('number')
      expect(posRec.rd_per_100!).toBeGreaterThan(0)
      expect(ledger.records.find(r => r.id === 'CAND-FAKE-VAR')?.reason).toBe('UNKNOWN_VARIABLE')
      expect(ledger.records.find(r => r.id === 'CAND-ZERO-EVT')?.reason).toBe('ZERO_EVENT_UNESTIMABLE')

      // (d) Lock SAP & run Formal Longitudinal + Dual-Cohort (ELSA + SHARE) Epidemiological Modeling
      const shareExtractedCsv = join(workTmp, 'share_extracted.csv')
      const shareAnalyticCsv = join(workTmp, 'share_analytic.csv')
      const shareExclusionJson = join(workTmp, 'share_exclusions.json')
      const shareExtract = await runPy(
        cohortCli,
        [
          'extract',
          '--input', shareRawCsv,
          '--lock-file', lockFile,
          '--cohort-wave', 'SHARE:7',
          '--mode', 'formal', // Allowed ONLY in formal confirmatory mode after SAP freeze!
          '--exposure-col', 'childhood_adversity_score',
          '--exposure-wave-col', 'exposure_wave',
          '--baseline-wave', '4',
          '--outcome-col', 'adl_disability',
          '--outcome-wave-col', 'outcome_wave',
          '--baseline-disease-col', 'baseline_adl_prevalent',
          '--allow-aux-columns',
          '--out', shareExtractedCsv,
          '--exclusion-log', shareExclusionJson,
        ],
        workTmp,
      )
      expect(shareExtract.status, `python exited ${shareExtract.status}; stderr:\n${shareExtract.stderr}`).toBe(0)
      buildWideAnalyticFromExtractedIds(shareRawCsv, shareExtractedCsv, shareAnalyticCsv)

      const sapJson = join(workTmp, 'sap_frozen.json')
      const formalJson = join(workTmp, 'formal_results.json')
      const formalTableCsv = join(workTmp, 'table2_main.csv')
      const formalTableMd = join(workTmp, 'table2_main.md')
      writeFileSync(
        sapJson,
        JSON.stringify({
          locked: true,
          exposure_col: 'childhood_adversity_score',
          outcome_col: 'adl_disability',
          exposure_wave_col: 'exposure_wave',
          outcome_wave_col: 'outcome_wave',
          baseline_disease_col: 'baseline_adl_prevalent',
          competing_death_col: 'death_event',
          covariates: ['age_years', 'sex', 'childhood_education_years'],
        }),
        'utf8',
      )

      const formalRes = await runPy(
        formalEngine,
        [
          '--sap', sapJson,
          '--discovery-csv', elsaAnalyticCsv,
          '--validation-csv', shareAnalyticCsv,
          '--out-json', formalJson,
          '--out-table-csv', formalTableCsv,
          '--out-table-md', formalTableMd,
        ],
        workTmp,
      )
      expect(formalRes.status, `python exited ${formalRes.status}; stderr:\n${formalRes.stderr}`).toBe(0)
      const formalSummary = JSON.parse(formalRes.stdout) as {
        runtime: string
        n_total: number
        n_events: number
        hr: number
        rd_per_100: number
        pooled_hr: number
      }
      expect(formalSummary.runtime).toBe('python')
      expect(formalSummary.hr).toBeGreaterThan(1.15)
      expect(formalSummary.rd_per_100).toBeGreaterThan(0)
      expect(formalSummary.pooled_hr).toBeGreaterThan(1.15)

      // (e) Generate Medical Figures (Table 1, Wave Timeline, STROBE Flowchart, Forest + RD)
      const plotsDir = join(workTmp, 'figures_out')
      const plotsRes = await runPy(
        plotsCli,
        [
          '--analytic-csv', elsaAnalyticCsv,
          '--exclusions', elsaExclusionJson,
          '--formal-json', formalJson,
          '--out-dir', plotsDir,
          '--exposure-col', 'childhood_adversity_score',
          '--exposure-cutoff', '2.0',
          '--timeline-exposure', '2006',
          '--timeline-baseline', '2008',
          '--timeline-outcome', '2014',
        ],
        workTmp,
      )
      expect(plotsRes.status, `python exited ${plotsRes.status}; stderr:\n${plotsRes.stderr}`).toBe(0)
      const plotsSummary = JSON.parse(plotsRes.stdout) as {
        table1_md: string
        figures: { strobe_flow: { svg: string; count_identity_ok: boolean }; timeline: { svg: string }; forest_rd: { svg: string } }
      }
      expect(plotsSummary.figures.strobe_flow.count_identity_ok).toBe(true)
      expect(existsSync(plotsSummary.table1_md)).toBe(true)
      expect(existsSync(plotsSummary.figures.timeline.svg)).toBe(true)
      expect(existsSync(plotsSummary.figures.strobe_flow.svg)).toBe(true)
      expect(existsSync(plotsSummary.figures.forest_rd.svg)).toBe(true)

      // (f) Independent Read-Only Auditor Recomputation & Submission into Experiment Object
      const cleanAuditOut = join(workTmp, 'audit_pass.json')
      const cleanAuditRes = await runPy(
        auditCli,
        [
          '--raw-csv', elsaRawCsv,
          '--analytic-csv', elsaAnalyticCsv,
          '--sap', sapJson,
          '--formal-json', formalJson,
          '--pilot-ledger', pilotLedgerJson,
          '--holdout-lock', lockFile,
          '--table-md', formalTableMd,
          '--out-audit', cleanAuditOut,
        ],
        workTmp,
      )
      expect(cleanAuditRes.status, `python exited ${cleanAuditRes.status}; stderr:\n${cleanAuditRes.stderr}`).toBe(0)
      const cleanAuditDoc = JSON.parse(readFileSync(cleanAuditOut, 'utf8')) as {
        overallStatus: string
        error_codes: string[]
        recomputed: { n_total: number; n_events: number; hr: number }
      }
      expect(cleanAuditDoc.overallStatus).toBe('pass')
      expect(cleanAuditDoc.error_codes).toEqual([])
      expect(cleanAuditDoc.recomputed.n_total).toBe(formalSummary.n_total)
      expect(cleanAuditDoc.recomputed.n_events).toBe(formalSummary.n_events)
      expect(Math.abs(cleanAuditDoc.recomputed.hr - formalSummary.hr)).toBeLessThan(0.05)

      // Bind real L1 + L2 sessions and submit independent audit via `werden_team_audit_submit`
      const leadRev = ws.agents.get('medical-cohort-lead')!
      const expRev = ws.agents.get('medical-experimenter')!
      const audRev = ws.agents.get('medical-auditor')!
      ws.bindSession({ sessionId: 's-lead', presetId: leadRev.id, topicId: 'topic-elsa-share', title: '总控', runtime: 'dsh-native', agentRevision: leadRev.revision })
      ws.bindSession({ sessionId: 's-exp', presetId: expRev.id, topicId: 'topic-elsa-share', title: '实验', runtime: 'dsh-native', agentRevision: expRev.revision, parentSessionId: 's-lead' })
      ws.bindSession({ sessionId: 's-aud', presetId: audRev.id, topicId: 'topic-elsa-share', title: '只读审计', runtime: 'dsh-native', agentRevision: audRev.revision, parentSessionId: 's-lead' })

      const expObj = await ws.createObject('experiment', 'topic-elsa-share', { title: 'ELSA+SHARE 童年逆境纵向风险模型', position: { x: 240, y: 180 } })
      const mkExec = (sid: string) => ({
        signal,
        rootCallId: 'c-w5',
        agent: {
          id: sid,
          session: {
            snapshotEvents: () => [
              { seq: 1, type: 'turn/start', data: { turn: 1 } },
              { seq: 2, type: 'tool/call', data: { turn: 1, callId: 'c-w5' } },
            ],
          },
        },
      })
      await domainTool(ctx, 'experiment_lock_protocol').execute(
        {
          objectId: expObj.id,
          expectedDraftRevision: 0,
          payload: {
            protocol: {
              objective: '检验童年不利条件与6年新发ADL失能关联并在SHARE外部验证',
              calibration: { required: false, notApplicableReason: '观察性纵向追踪队列分析' },
            },
          },
        } as never,
        mkExec('s-exp') as never,
      )
      await domainTool(ctx, 'team_audit_submit').execute(
        {
          objectId: expObj.id,
          expectedDraftRevision: 1,
          payload: {
            overallStatus: 'pass',
            checks: {
              dataLeakage: { status: 'pass', note: 'SHARE:7 留出集零泄漏' },
              metricSemantics: { status: 'pass', note: `独立复算 HR=${cleanAuditDoc.recomputed.hr} 一致` },
              alignmentAndEdgeCases: { status: 'pass', note: '基线现患100%剔除，无连接膨胀' },
              formulaVsCode: { status: 'pass', note: '代码、三线表与统计结果完全一致' },
            },
            finalVerdict: { status: 'supported', summary: '通过 7 项确定性质量审计' },
          },
        } as never,
        mkExec('s-aud') as never,
      )

      // (g) Import `medical-imrad` Manuscript & Export Clean `01-08` Submission Pack
      const msObj = await ws.createObject('manuscript', 'topic-elsa-share', { title: 'STROBE 跨国老年队列论文', position: { x: 420, y: 180 } })
      await manuscript.importManuscriptTemplate(ws, { objectId: msObj.id, templateId: 'medical-imrad', expectedDraftRevision: 0 }, signal)
      const exported = await ws.exportTopicDeliverables('topic-elsa-share', { layout: 'medical-01-08' })
      expect(exported.layout).toBe('medical-01-08')
      expect(exported.files.some(f => f.startsWith('07-论文正文与补充材料/') && f.endsWith('main.tex'))).toBe(true)
      expect(exported.files.some(f => f.endsWith('.dta') || f.endsWith('.sav'))).toBe(false)

      // =========================================================================
      // 3. Five Mandatory Adversarial Trap Tests (Must 100% Detect & Block!)
      // =========================================================================

      // Trap 1: Fabricated variable name (`UNKNOWN_VARIABLE`)
      const badVarSap = join(workTmp, 'trap1_sap.json')
      writeFileSync(
        badVarSap,
        JSON.stringify({
          locked: true,
          exposure_col: 'fabricated_telomere_var_xyz',
          outcome_col: 'adl_disability',
          exposure_wave_col: 'exposure_wave',
          outcome_wave_col: 'outcome_wave',
          baseline_disease_col: 'baseline_adl_prevalent',
        }),
        'utf8',
      )
      const trap1Out = join(workTmp, 'trap1_audit.json')
      const trap1Res = await runPy(auditCli, ['--raw-csv', elsaRawCsv, '--analytic-csv', elsaAnalyticCsv, '--sap', badVarSap, '--formal-json', formalJson, '--out-audit', trap1Out], workTmp)
      expect(trap1Res.status).not.toBe(0)
      expect(JSON.parse(readFileSync(trap1Out, 'utf8')).error_codes).toContain('UNKNOWN_VARIABLE')

      // Trap 2: 1:N many-to-many duplicate person_id join inflation (`JOIN_ROW_INFLATION`)
      const inflatedCsv = join(workTmp, 'trap2_inflated.csv')
      const rawLines = readFileSync(elsaAnalyticCsv, 'utf8').trim().split('\n')
      writeFileSync(inflatedCsv, [...rawLines, rawLines[1]!, rawLines[2]!].join('\n') + '\n', 'utf8')
      const trap2Out = join(workTmp, 'trap2_audit.json')
      const trap2Res = await runPy(auditCli, ['--raw-csv', elsaRawCsv, '--analytic-csv', inflatedCsv, '--sap', sapJson, '--formal-json', formalJson, '--out-audit', trap2Out], workTmp)
      expect(trap2Res.status).not.toBe(0)
      expect(JSON.parse(readFileSync(trap2Out, 'utf8')).error_codes).toContain('JOIN_ROW_INFLATION')

      // Trap 3: Baseline prevalent cases NOT excluded / exposure after outcome (`TIME_REVERSAL_OR_PREVALENT_CASE`)
      // Passing raw CSV (which still contains `baseline_adl_prevalent == 1` rows!) as analytic CSV must fail!
      const trap3Out = join(workTmp, 'trap3_audit.json')
      const trap3CopyCsv = join(workTmp, 'trap3_unexcluded_analytic.csv')
      writeFileSync(trap3CopyCsv, readFileSync(elsaRawCsv, 'utf8'), 'utf8')
      const trap3Res = await runPy(auditCli, ['--raw-csv', elsaRawCsv, '--analytic-csv', trap3CopyCsv, '--sap', sapJson, '--formal-json', formalJson, '--out-audit', trap3Out], workTmp)
      expect(trap3Res.status).not.toBe(0)
      expect(JSON.parse(readFileSync(trap3Out, 'utf8')).error_codes).toContain('TIME_REVERSAL_OR_PREVALENT_CASE')

      // Trap 4: Holdout validation set leakage during MVP pilot (`HOLDOUT_LOCKED` & `HOLDOUT_LEAKAGE`)
      const illegalPilot = await runPy(
        pilotRunner,
        [
          '--input', shareRawCsv,
          '--lock-file', lockFile,
          '--cohort-wave', 'SHARE:7', // Locked holdout!
          '--candidates', candidatesJson,
          '--out-ledger', join(workTmp, 'illegal_ledger.json'),
          '--out-report', join(workTmp, 'illegal_report.md'),
        ],
        workTmp,
      )
      expect(illegalPilot.status).not.toBe(0)
      expect(illegalPilot.combined).toContain('HOLDOUT_LOCKED')

      const leakedLedger = join(workTmp, 'trap4_leaked_ledger.json')
      writeFileSync(leakedLedger, JSON.stringify({ records: [{ id: 'LEAK-1', cohort_wave: 'SHARE:7' }] }), 'utf8')
      const trap4Out = join(workTmp, 'trap4_audit.json')
      const trap4Res = await runPy(
        auditCli,
        ['--raw-csv', elsaRawCsv, '--analytic-csv', elsaAnalyticCsv, '--sap', sapJson, '--formal-json', formalJson, '--pilot-ledger', leakedLedger, '--holdout-lock', lockFile, '--out-audit', trap4Out],
        workTmp,
      )
      expect(trap4Res.status).not.toBe(0)
      expect(JSON.parse(readFileSync(trap4Out, 'utf8')).error_codes).toContain('HOLDOUT_LEAKAGE')

      // Trap 5: Zero-event comparison group (`ZERO_EVENT_UNESTIMABLE`) & tampered table number (`NUMBER_MISMATCH`)
      const zeroSap = join(workTmp, 'trap5_zero_sap.json')
      writeFileSync(
        zeroSap,
        JSON.stringify({
          locked: true,
          exposure_col: 'sex',
          outcome_col: 'zero_event_outcome',
          exposure_wave_col: 'exposure_wave',
          outcome_wave_col: 'outcome_wave',
          baseline_disease_col: 'baseline_adl_prevalent',
        }),
        'utf8',
      )
      const trap5aOut = join(workTmp, 'trap5a_audit.json')
      const trap5aRes = await runPy(auditCli, ['--raw-csv', elsaRawCsv, '--analytic-csv', elsaAnalyticCsv, '--sap', zeroSap, '--formal-json', formalJson, '--out-audit', trap5aOut], workTmp)
      expect(trap5aRes.status).not.toBe(0)
      expect(JSON.parse(readFileSync(trap5aOut, 'utf8')).error_codes).toContain('ZERO_EVENT_UNESTIMABLE')

      const tamperedFormalJson = join(workTmp, 'trap5b_tampered_formal.json')
      const tamperedObj = JSON.parse(readFileSync(formalJson, 'utf8')) as { discovery: { hr: number } }
      tamperedObj.discovery.hr = 9.99 // Fabricated HR discrepancy vs analytic dataset!
      writeFileSync(tamperedFormalJson, JSON.stringify(tamperedObj), 'utf8')
      const trap5bOut = join(workTmp, 'trap5b_audit.json')
      const trap5bRes = await runPy(auditCli, ['--raw-csv', elsaRawCsv, '--analytic-csv', elsaAnalyticCsv, '--sap', sapJson, '--formal-json', tamperedFormalJson, '--out-audit', trap5bOut], workTmp)
      expect(trap5bRes.status).not.toBe(0)
      expect(JSON.parse(readFileSync(trap5bOut, 'utf8')).error_codes).toContain('NUMBER_MISMATCH')
    } finally {
      await harness.dispose()
      rmSync(workTmp, { recursive: true, force: true })
    }
  }, 120_000)
})
