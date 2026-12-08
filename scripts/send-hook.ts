// Sends a signed call to the sourcing hook, like OneStock (npm run hook:send -- [options]):
//   --url http://localhost:3001/v1/sourcing_candidates?env=qualif   (default)
//   --site c00                 site ID put in the example payload
//   --secret <hash key>        signs the body (Onestock-Signature), as configured in the Configuration tab
//   --file payload.json        sends this payload instead of the example
//   --hook my_hook             Onestock-Hook-Name header
import { readFileSync } from 'node:fs';
import { sign } from '../api/_lib/sourcing.js';
import { samplePayload } from '../services/hook-sample.js';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1] ?? '');
const url = args.get('url') || 'http://localhost:3001/v1/sourcing_candidates?env=qualif';
const body = args.get('file') ? readFileSync(args.get('file')!, 'utf8') : JSON.stringify(samplePayload(args.get('site') || 'c00'));
const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Onestock-Hook-Name': args.get('hook') || 'first_available' };
if (args.get('secret')) headers['Onestock-Signature'] = sign(body, args.get('secret')!);

const start = performance.now();
const res = await fetch(url, { method: 'POST', headers, body });
const text = await res.text();
console.log(`HTTP ${res.status} in ${Math.round(performance.now() - start)} ms`);
try {
  console.log(JSON.stringify(JSON.parse(text), null, 2));
} catch {
  console.log(text);
}
