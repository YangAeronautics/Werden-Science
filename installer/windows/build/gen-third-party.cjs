// Writes THIRD-PARTY-LICENSES.txt for the offline installer from a pnpm v10 store closure.
// Usage: node gen-third-party.cjs <pnpm-lock.yaml> <store-dir> <out.txt>. Reads the store only; prints {packages, missing}.
const fs=require('fs'),path=require('path'),os=require('os'),cp=require('child_process');
const [lockPath, storeDir, out] = process.argv.slice(2);
const lock=fs.readFileSync(lockPath,'utf8');
const sec=lock.split(/\npackages:\n/)[1].split(/\nsnapshots:\n/)[0];
const keys=[...sec.matchAll(/^  '?((?:@[^/]+\/)?[^@'\s]+)@([^':\s]+)'?:/gm)].map(m=>({name:m[1],version:m[2]})).filter(k=>!k.name.startsWith('@werden-science/'));
const idx=path.join(storeDir,'v10','index');
// pnpm v10 store: index/<2>/<hash>-<name>@<ver>.json maps files -> content hashes in files/.
const indexFiles=[];(function walk(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);e.isDirectory()?walk(p):indexFiles.push(p)}})(idx);
const lines=['THIRD-PARTY SOFTWARE NOTICES — Werden Science offline installer','Generated from the offline pnpm store closure (win32-x64). Werden Science packages are listed in NOTICE-WerdenScience.txt.',''];
let missing=[];
for(const k of keys.sort((a,b)=>(a.name+a.version).localeCompare(b.name+b.version))){
  const f=indexFiles.find(p=>p.endsWith(`-${k.name.replace('/','+')}@${k.version}.json`));
  if(!f){missing.push(`${k.name}@${k.version} (no store index)`);continue}
  const ix=JSON.parse(fs.readFileSync(f,'utf8'));const files=ix.files||{};
  const read=rel=>{const e=files[rel];if(!e)return null;const h=Buffer.from(e.integrity.replace(/^sha512-/,''),'base64').toString('hex');const fp=path.join(storeDir,'v10','files',h.slice(0,2),h.slice(2)+(e.mode&0o111?'-exec':''));return fs.existsSync(fp)?fs.readFileSync(fp,'utf8'):null};
  const pkg=JSON.parse(read('package.json')||'{}');
  const licName=Object.keys(files).find(n=>/^(licen[cs]e|copying)(\.(md|txt|rst))?$/i.test(n));
  const text=licName?read(licName):null;
  lines.push('='.repeat(78),`${k.name}@${k.version}`,`License: ${pkg.license||'(not declared)'}`,`Repository: ${(pkg.repository&&(pkg.repository.url||pkg.repository))||'-'}`,'');
  if(text)lines.push(text.trim(),''); else {lines.push('(No license file in package; see declared license above.)','');missing.push(`${k.name}@${k.version} (no license file)`)}
}
fs.writeFileSync(out,lines.join('\n'));
console.log(JSON.stringify({packages:keys.length,missing}));
