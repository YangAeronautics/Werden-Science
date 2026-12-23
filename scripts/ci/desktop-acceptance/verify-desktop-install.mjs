import fs from 'node:fs';
import path from 'node:path';

const cfgPath = process.argv[2];
if (!cfgPath) {
  console.error('usage: verify-desktop-install.mjs <desktop-config.json>');
  process.exit(2);
}
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const pdir = path.join(cfg.dshHome, 'profiles', cfg.profile);
const pkg = JSON.parse(fs.readFileSync(path.join(pdir, 'package.json'), 'utf8'));
const runtimePath = path.join(cfg.rcRoot, 'resources', 'runtime', 'primary-runtime', 'runtime.json');
const runtime = JSON.parse(fs.readFileSync(runtimePath, 'utf8'));
const depSpec = pkg.dependencies?.['@werden-science/dsh-science'] ?? null;
const bundles = Array.isArray(pkg.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles : [];
const entry = path.join(pdir, 'node_modules', '@werden-science', 'dsh-science');
let entryPresent = false;
let entryIsLink = false;
try {
  const stat = fs.lstatSync(entry);
  entryPresent = true;
  entryIsLink = stat.isSymbolicLink();
} catch {
  entryPresent = false;
}
const entryPkgPath = path.join(entry, 'package.json');
const entryPkg = entryPresent && fs.existsSync(entryPkgPath) ? JSON.parse(fs.readFileSync(entryPkgPath, 'utf8')) : null;
const srcPath = path.join(entry, 'github-bundle-source.json');
let src = null;
try {
  src = fs.existsSync(srcPath) ? JSON.parse(fs.readFileSync(srcPath, 'utf8')) : null;
} catch {
  src = null;
}
let patch = '';
try {
  patch = fs.readFileSync(path.join(pdir, 'cordis.patch.yml'), 'utf8');
} catch {
  patch = '';
}
const fixtureDir = path.join(pdir, 'node_modules', ...cfg.fixturePackage.split('/'));
const checks = {
  runtimeVersionMatches: runtime.desktopVersion === cfg.dshVersion,
  dependencyPresent: Boolean(depSpec),
  specMatches: typeof depSpec === 'string' && depSpec === cfg.spec,
  distCommitMatches: typeof depSpec === 'string' && depSpec.endsWith('#' + cfg.distCommit) && cfg.distCommit === cfg.spec.split('#')[1],
  bundlesContainsScience: bundles.includes('@werden-science/dsh-science'),
  entryName: entryPkg?.name === '@werden-science/dsh-science',
  entryVersion: entryPkg?.version === '0.1.0',
  entryNotSymlink: entryPresent && !entryIsLink,
  sourcePresent: Boolean(src?.source?.commit),
  sourceRepositorySingle: typeof src?.source?.repository === 'string' && src.source.repository.includes('Werden-Science') && !src.source.repository.includes('Werden-Science-Distribution'),
  sourceCommitMatches: src?.source?.commit === cfg.sourceCommit,
  buildTargetRecorded: Boolean(src?.dsh),
  dataRootPatchTemp: patch.includes(cfg.dataRoot),
  importsPatchTemp: patch.includes(cfg.imports),
  fixtureEnabledNow: patch.includes(cfg.fixturePackage),
  fixtureInstalled: fs.existsSync(path.join(fixtureDir, 'index.js')),
  fixtureModelConfigured: patch.includes(`provider: '${cfg.provider}'`) && patch.includes(`model: '${cfg.model}'`),
};
const out = {
  schema: 'werden-desktop-install-verify-v1',
  surface: 'Desktop',
  dshVersion: cfg.dshVersion,
  spec: depSpec,
  source: src ? { repository: src.source.repository, commit: src.source.commit, buildDshTarget: src.dsh } : null,
  entry: entryPkg ? `${entryPkg.name}@${entryPkg.version}` : null,
  bundles,
  checks,
  allPass: Object.values(checks).length > 0 && Object.values(checks).every(Boolean),
};
fs.mkdirSync(cfg.audit, { recursive: true });
fs.writeFileSync(path.join(cfg.audit, 'install-verify.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ schema: out.schema, surface: out.surface, dshVersion: out.dshVersion, entry: out.entry, sourceCommit: out.source?.commit ?? null, buildDshTarget: out.source?.buildDshTarget ?? null, checks, allPass: out.allPass }));
process.exit(out.allPass ? 0 : 1);
