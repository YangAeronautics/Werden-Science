// Prepare the isolated Desktop profile patch and offline scripted-model fixture.
// Phases: "data" keeps only dataRoot/imports; "full" additionally enables the
// scripted-model fixture and copies the synthetic PDF into the temp imports dir.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const cfgPath = process.argv[2];
const phase = process.argv[3] || 'data';
if (!cfgPath) {
  console.error('usage: prepare-desktop-profile.mjs <desktop-config.json> <data|full>');
  process.exit(2);
}
if (!['data', 'full'].includes(phase)) {
  console.error('unknown phase');
  process.exit(2);
}
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const pdir = path.join(cfg.dshHome, 'profiles', cfg.profile);
fs.mkdirSync(pdir, { recursive: true });
fs.mkdirSync(cfg.imports, { recursive: true });

// Synthetic single-page PDF reused from the W137 fixture. The bytes are
// embedded so the CI tree needs no binary fixture file.
const SCRIPTED_PDF_BASE64 = 'JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9Db3VudCAxIC9LaWRzIFszIDAgUl0gPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA2NTAgMTAwXSAvUmVzb3VyY2VzIDw8IC9Gb250IDw8IC9GMSA0IDAgUiA+PiA+PiAvQ29udGVudHMgNSAwIFIgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL1R5cGUgL0ZvbnQgL1N1YnR5cGUgL1R5cGUxIC9CYXNlRm9udCAvSGVsdmV0aWNhID4+CmVuZG9iago1IDAgb2JqCjw8IC9MZW5ndGggODUgPj4Kc3RyZWFtCkJUIC9GMSAxMiBUZiAyMCA1MCBUZCAoVGhlIGNpdGVkIG9ic2VydmF0aW9uIGJlbG9uZ3MgdG8gb25lIGltbXV0YWJsZSB2ZXJzaW9uLikgVGogRVQKZW5kc3RyZWFtCmVuZG9iagp4cmVmCjAgNgowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1OCAwMDAwMCBuIAowMDAwMDAwMTE1IDAwMDAwIG4gCjAwMDAwMDAyNDEgMDAwMDAgbiAKMDAwMDAwMDMxMSAwMDAwMCBuIAp0cmFpbGVyCjw8IC9TaXplIDYgL1Jvb3QgMSAwIFIgPj4Kc3RhcnR4cmVmCjQ0NgolJUVPRgo=';
const SCRIPTED_PDF_SHA256 = '450d6c2cee4631f7fd27b70dc426941f15c15deedbf33e86feb9898026cd0f6d';

const lines = [
  '- id: werden-workspace',
  '  config:',
  `    dataRoot: '${cfg.dataRoot}'`,
  '- id: werden-literature',
  '  config:',
  `    importDirectory: '${cfg.imports}'`,
  '    allowCloudUpload: false',
];
if (phase === 'full') {
  lines.push(
    '- id: agent-default-model',
    '  config:',
    `    provider: '${cfg.provider}'`,
    `    model: '${cfg.model}'`,
    '- insert:',
    `    - id: ${cfg.fixtureModule}`,
    `      name: '${cfg.fixturePackage}'`,
    '      config:',
    `        provider: '${cfg.provider}'`,
    `        model: '${cfg.model}'`,
    `        receipt: '${cfg.receipt}'`,
    `        topicId: '${cfg.topicId}'`,
    `        topicTitle: '${cfg.topicTitle}'`,
    `        customPresetId: '${cfg.customPresetId}'`,
    `        customPresetName: '${cfg.customPresetName}'`,
  );
}
lines.push(
  '- id: ui-settings-general',
  '  name: "@deepseek-ai/dsh-client-ui-settings-general"',
  '  config:',
  '    welcomeNoticeVersion: 2026-09-28.1',
);
fs.writeFileSync(path.join(pdir, 'cordis.patch.yml'), lines.join('\n') + '\n');

const fixtureParts = cfg.fixturePackage.split('/');
const dest = path.join(pdir, 'node_modules', ...fixtureParts);
const ignoredDest = path.join(pdir, 'node_modules', '.ignored', ...fixtureParts);
fs.rmSync(ignoredDest, { recursive: true, force: true });
const ignoredParent = path.join(pdir, 'node_modules', '.ignored', fixtureParts[0]);
if (fs.existsSync(ignoredParent) && fs.readdirSync(ignoredParent).length === 0) {
  fs.rmdirSync(ignoredParent);
}
const pdfBytes = Buffer.from(SCRIPTED_PDF_BASE64, 'base64');
if (crypto.createHash('sha256').update(pdfBytes).digest('hex') !== SCRIPTED_PDF_SHA256) {
  throw new Error('embedded synthetic PDF digest mismatch');
}

if (phase === 'full') {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(cfg.fixtureSrc, dest, { recursive: true });
  const pdfDest = path.join(cfg.imports, 'scripted.pdf');
  if (!fs.existsSync(pdfDest)) fs.writeFileSync(pdfDest, pdfBytes);
  const ok = ['index.js', 'package.json', 'rc-pilot-science-model.mjs'].every((name) => fs.existsSync(path.join(dest, name)));
  if (!ok) throw new Error('fixture files incomplete');
  console.log(JSON.stringify({ phase, fixtureInstalled: true, fixturePdf: true, dataRootPatch: true }));
} else {
  fs.rmSync(dest, { recursive: true, force: true });
  console.log(JSON.stringify({ phase, fixtureRefRemoved: true, dataRootPatch: true }));
}
