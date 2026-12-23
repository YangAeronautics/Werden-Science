import fs from 'node:fs';
import path from 'node:path';
import { evaluateReceiptRows, evaluateScienceChecks } from './desktop-cdp-pure.mjs';
import { readScienceRoot } from './desktop-science.mjs';

const cfgPath = process.argv[2];
const outName = process.argv[3] || 'run-verify.json';
if (!cfgPath) {
  console.error('usage: verify-desktop-run.mjs <desktop-config.json> [run-verify.json|run-verify-restart.json]');
  process.exit(2);
}
if (!/^run-verify(?:-restart)?\.json$/.test(outName)) {
  console.error('unexpected output name');
  process.exit(2);
}
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const receiptPath = cfg.receipt;
const lines = fs.existsSync(receiptPath) ? fs.readFileSync(receiptPath, 'utf8').split(/\r?\n/).filter(Boolean) : [];
let parseErrors = 0;
const rows = [];
for (const line of lines) {
  try {
    rows.push(JSON.parse(line));
  } catch {
    parseErrors++;
    rows.push({ event: 'PARSE_ERROR' });
  }
}
const receipt = evaluateReceiptRows(rows, cfg);
receipt.checks.noParseErrors = parseErrors === 0;
receipt.allPass = Object.values(receipt.checks).every(Boolean);

const scienceRoot = readScienceRoot(cfg.dataRoot);
const science = evaluateScienceChecks(scienceRoot);
const out = {
  schema: 'werden-desktop-run-verify-v1',
  surface: 'Desktop',
  dshVersion: cfg.dshVersion,
  receipt: {
    checks: receipt.checks,
    eventCount: receipt.eventCount,
    confirmGapEvents: receipt.confirmGapEvents,
    errorEventCount: receipt.errorEventCount,
    missingEvents: receipt.missingEvents,
    parseErrors,
    scriptedModelTagged: receipt.checks.scriptedModelTagged,
  },
  science: {
    checks: science.checks,
    reportSha256: scienceRoot.reports.filter((r) => r.version === '1').map((r) => r.sha256),
    surveyDraftSha256: scienceRoot.surveys.filter((s) => s.version === 'draft').map((s) => s.sha256),
    surveyVersion1Sha256: scienceRoot.surveys.filter((s) => s.version === '1').map((s) => s.sha256),
    digest: scienceRoot.digest,
  },
  allPass: receipt.allPass && science.allPass,
};
fs.mkdirSync(cfg.audit, { recursive: true });
fs.writeFileSync(path.join(cfg.audit, outName), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ schema: out.schema, surface: out.surface, receiptChecks: out.receipt.checks, scienceChecks: out.science.checks, digest: out.science.digest, allPass: out.allPass }));
process.exit(out.allPass ? 0 : 1);
