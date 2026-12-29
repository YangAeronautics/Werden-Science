// Writes THIRD-PARTY-LICENSES.txt for the offline installer from the offline-store builder project.
// Usage: node gen-third-party.cjs <pnpm-lock.yaml> <project-dir> <out.txt>.
// Reads the packages installed under <project-dir>/node_modules/.pnpm, which hold the same closure as the
// store and do not depend on the pnpm store layout. Prints {packages, written, missing}.
const fs = require('fs'), path = require('path');
const [lockPath, projectDir, out] = process.argv.slice(2);
const lock = fs.readFileSync(lockPath, 'utf8');
const sec = lock.split(/\npackages:\n/)[1].split(/\nsnapshots:\n/)[0];
const keys = [...sec.matchAll(/^  '?((?:@[^/]+\/)?[^@'\s]+)@([^':\s]+)'?:/gm)].map(m => ({ name: m[1], version: m[2] })).filter(k => !k.name.startsWith('@werden-science/'));

const virtualStore = path.join(projectDir, 'node_modules', '.pnpm');
const installed = new Map();
for (const entry of fs.readdirSync(virtualStore)) {
  const nm = path.join(virtualStore, entry, 'node_modules');
  if (!fs.existsSync(nm)) continue;
  const dirs = [];
  for (const e of fs.readdirSync(nm)) {
    const p = path.join(nm, e);
    if (e.startsWith('@')) for (const s of fs.readdirSync(p)) dirs.push(path.join(p, s));
    else dirs.push(p);
  }
  for (const dir of dirs) {
    const st = fs.lstatSync(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) continue;
    const manifest = path.join(dir, 'package.json');
    if (!fs.existsSync(manifest)) continue;
    const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    installed.set(`${pkg.name}@${pkg.version}`, { dir, pkg });
  }
}

const lines = ['THIRD-PARTY SOFTWARE NOTICES — Werden Science offline installer', 'Generated from the offline pnpm store closure (win32-x64). Werden Science packages are listed in NOTICE-WerdenScience.txt.', ''];
const missing = [];
let written = 0;
for (const k of keys.sort((a, b) => (a.name + a.version).localeCompare(b.name + b.version))) {
  const id = `${k.name}@${k.version}`;
  const hit = installed.get(id);
  // Optional packages for other platforms are in the lockfile but are not shipped.
  if (!hit) { missing.push(`${id} (not installed)`); continue; }
  const { dir, pkg } = hit;
  const licName = fs.readdirSync(dir).find(n => /^(licen[cs]e|copying)(\.(md|txt|rst))?$/i.test(n));
  const text = licName ? fs.readFileSync(path.join(dir, licName), 'utf8') : null;
  lines.push('='.repeat(78), id, `License: ${pkg.license || '(not declared)'}`, `Repository: ${(pkg.repository && (pkg.repository.url || pkg.repository)) || '-'}`, '');
  if (text) lines.push(text.trim(), ''); else { lines.push('(No license file in package; see declared license above.)', ''); missing.push(`${id} (no license file)`); }
  written++;
}
if (keys.length > 0 && written === 0) throw new Error(`no lockfile packages found under ${virtualStore}`);
fs.writeFileSync(out, lines.join('\n'));
console.log(JSON.stringify({ packages: keys.length, written, missing }));
