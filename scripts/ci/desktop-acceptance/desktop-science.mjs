// Read the isolated science root and summarize objects/reports/surveys.
// No absolute paths or free-text excerpts are returned for public output.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { computeScienceDigest } from './desktop-cdp-pure.mjs';

const QUOTE = 'The cited observation belongs to one immutable version.';

export function readScienceRoot(dataRoot) {
  const reports = [];
  const surveys = [];
  const shells = [];
  const objectsDir = path.join(dataRoot, 'objects');
  const rel = (full) => path.relative(dataRoot, full).replace(/\\/g, '/');
  if (fs.existsSync(objectsDir)) {
    for (const objectId of fs.readdirSync(objectsDir).sort()) {
      const objDir = path.join(objectsDir, objectId);
      let isDir = false;
      try { isDir = fs.statSync(objDir).isDirectory(); } catch { isDir = false; }
      if (!isDir) continue;
      const shellPath = path.join(objDir, 'object.json');
      if (fs.existsSync(shellPath)) {
        try {
          const shell = JSON.parse(fs.readFileSync(shellPath, 'utf8'));
          shells.push({ id: shell.id ?? objectId, kind: shell.kind ?? null, currentVersion: shell.currentVersion ?? null, draftRevision: shell.draftRevision ?? null });
        } catch {
          shells.push({ id: objectId, kind: null, currentVersion: null, draftRevision: null });
        }
      }
      const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
            continue;
          }
          const parentName = path.basename(path.dirname(full));
          const grandParentName = path.basename(path.dirname(path.dirname(full)));
          const version = grandParentName === 'versions' ? parentName : 'draft';
          if (entry.name === 'report.md') {
            const buf = fs.readFileSync(full);
            const text = buf.toString('utf8');
            reports.push({
              objectId,
              version,
              relativePath: rel(full),
              size: buf.length,
              sha256: crypto.createHash('sha256').update(buf).digest('hex').toUpperCase(),
              anchor: (text.match(/\[\[cite:([0-9a-f-]{36})\]\]/) || [])[1] ?? null,
              containsQuote: text.includes(QUOTE),
            });
          } else if (entry.name === 'survey.json') {
            const buf = fs.readFileSync(full);
            let doc = null;
            try { doc = JSON.parse(buf.toString('utf8')); } catch { doc = null; }
            const opps = Array.isArray(doc?.cognition?.insights?.opportunities) ? doc.cognition.insights.opportunities : [];
            surveys.push({
              objectId,
              version,
              relativePath: rel(full),
              sha256: crypto.createHash('sha256').update(buf).digest('hex').toUpperCase(),
              citationAudit: doc?.citationAudit ?? null,
              opportunities: opps.map((o) => ({ id: o.id, ownership: o.ownership, title: o.title })),
            });
          }
        }
      };
      walk(objDir);
    }
  }
  return { shells, reports, surveys, digest: computeScienceDigest({ shells, reports, surveys }) };
}
