import fs from 'node:fs';
import path from 'node:path';
import { evaluateScienceChecks, evaluateUninstallChecks } from './desktop-cdp-pure.mjs';
import { readScienceRoot } from './desktop-science.mjs';

const cfgPath = process.argv[2];
const expectedDigest = process.argv[3] || '';
if (!cfgPath) {
  console.error('usage: verify-desktop-uninstalled.mjs <desktop-config.json> <expected-science-digest>');
  process.exit(2);
}
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const pdir = path.join(cfg.dshHome, 'profiles', cfg.profile);
const pkg = JSON.parse(fs.readFileSync(path.join(pdir, 'package.json'), 'utf8'));
let patch = '';
try { patch = fs.readFileSync(path.join(pdir, 'cordis.patch.yml'), 'utf8'); } catch { patch = ''; }
const deps = pkg.dependencies ?? {};
const bundles = Array.isArray(pkg.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles : [];
const entryDir = path.join(pdir, 'node_modules', '@werden-science', 'dsh-science');
let entryResidue = { exists: false, isSymbolicLink: false };
try {
  const stat = fs.lstatSync(entryDir);
  entryResidue = { exists: true, isSymbolicLink: stat.isSymbolicLink() };
} catch {
  entryResidue = { exists: false, isSymbolicLink: false };
}
const fixtureDir = path.join(pdir, 'node_modules', ...cfg.fixturePackage.split('/'));
const fixtureIgnoredDir = path.join(pdir, 'node_modules', '.ignored', ...cfg.fixturePackage.split('/'));
const scienceRoot = readScienceRoot(cfg.dataRoot);
const scienceChecks = evaluateScienceChecks(scienceRoot).checks;
const anySurvey = scienceRoot.surveys.length > 0;
const allOpps = scienceRoot.surveys.flatMap((s) => s.opportunities || []);
const checks = {
  dependencyRemoved: !Object.prototype.hasOwnProperty.call(deps, '@werden-science/dsh-science'),
  bundleRemoved: !bundles.includes('@werden-science/dsh-science'),
  entryPackageRemoved: !entryResidue.exists,
  fixtureDirRemoved: !fs.existsSync(fixtureDir),
  fixtureIgnoredDirRemoved: !fs.existsSync(fixtureIgnoredDir),
  fixtureRefRemoved: !patch.includes(cfg.fixturePackage),
  dataRootPatchKept: patch.includes(cfg.dataRoot),
  importsPatchKept: patch.includes(cfg.imports),
  scienceReportRetained: scienceChecks.version1ReportPresent && scienceChecks.reportHasAnchorAndQuote,
  surveyDocumentRetained: anySurvey,
  g1ApprovalRetained: allOpps.some((o) => o.id === 'g1' && o.ownership === 'user_confirmed'),
  g2DeniedRetained: allOpps.some((o) => o.id === 'g2' && o.ownership === 'ai_suggested'),
  citationAuditZeroInVersion1: scienceChecks.citationAuditZeroInVersion1,
  dataDigestMatches: Boolean(expectedDigest) && scienceRoot.digest === expectedDigest,
};
const allPass = evaluateUninstallChecks(checks);
const out = {
  schema: 'werden-desktop-uninstall-verify-v1',
  surface: 'Desktop',
  dshVersion: cfg.dshVersion,
  bundles,
  entryResidue,
  reportSha256: scienceRoot.reports.filter((r) => r.version === '1').map((r) => r.sha256),
  surveyDraftSha256: scienceRoot.surveys.filter((s) => s.version === 'draft').map((s) => s.sha256),
  scienceDigest: scienceRoot.digest,
  expectedDigest: expectedDigest || null,
  checks,
  allPass,
};
fs.mkdirSync(cfg.audit, { recursive: true });
fs.writeFileSync(path.join(cfg.audit, 'uninstall-verify.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ schema: out.schema, surface: out.surface, checks, allPass }));
process.exit(allPass ? 0 : 1);
