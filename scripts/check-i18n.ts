// Lists the texts passed to t() that have no French translation, and the unused translations (npm run i18n:check).
// Texts translated through a variable (t(label)) must be listed in DYNAMIC.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fr } from '../services/i18n.fr';

const DYNAMIC: string[] = [
  // Outcomes and signature checks (components/hook-ui.tsx), periods (CallsTab.tsx), reasons of api/_lib/sourcing.ts.
  'Stock point selected',
  'No stock point available',
  'No candidate received',
  'Error: candidates returned',
  'Error: no candidate returned',
  'Rejected (signature)',
  'Invalid request',
  'Valid',
  'Invalid',
  'Expired',
  'Missing',
  'Not checked',
  'Last hour',
  'Last 24 hours',
  'Last 7 days',
  'Last 30 days',
  'First stock point with every item available',
  'First stock point with availability',
  'No stock point available: candidates returned unchanged',
  'No stock point available: no candidate returned',
];
const files: string[] = [];
const walk = (d: string) => readdirSync(d).forEach((f) => { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(p) && files.push(p); });
['App.tsx', 'components', 'services'].forEach((x) => (x.endsWith('.tsx') ? files.push(x) : walk(x)));
const keys = new Set<string>(DYNAMIC);
const re = /\bt\(\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g;
for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(re)) keys.add(eval(m[1]));
const missing = [...keys].filter((k) => !(k in fr));
const unused = Object.keys(fr).filter((k) => !keys.has(k));
console.log(`${keys.size} texts, ${missing.length} missing, ${unused.length} unused`);
missing.forEach((k) => console.log('missing:', k));
unused.forEach((k) => console.log('unused:', k));
if (missing.length) process.exit(1);
