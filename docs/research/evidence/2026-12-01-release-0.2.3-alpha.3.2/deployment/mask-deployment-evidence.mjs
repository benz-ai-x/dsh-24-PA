// Masks production identifiers in the committed copies of the deployment evidence (the repository is public):
// the WeCom bot id and the server's egress address in help links, the host name in the journal, OAuth
// parameters in authorize links, resource ids in the panel's connection checks, and session ids down to a
// prefix. Server paths stay: they carry no secret.
// usage: node mask-deployment-evidence.mjs <evidence-dir>/deployment
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv.slice(2)[0];
if (!dir) throw new Error('usage: node mask-deployment-evidence.mjs <evidence-dir>/deployment');
const GUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g;
// Rules every file gets, then rules for the panel's connection checks only.
const everywhere = [
  [/aibotid=\d+/g, 'aibotid=[id]'],
  [/str_aibotid=[A-Za-z0-9_-]+/g, 'str_aibotid=[id]'],
  [/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, value => (/^(127\.|0\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(value) ? value : '[ip]')],
  [/\biZ[0-9A-Za-z]{8,40}\b/g, '[host]'],
  [/\b(pa24-(?:weixin|work-[a-z]+|skill)-)([0-9a-f]{8})(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '$1$2…'],
  [/\bsession-([0-9a-f]{8})(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, 'session-$1…'],
  [/\b(pa24-)([0-9a-f]{6})[0-9a-f]{6}-(feishu|local)\b/g, '$1$2…-$3'],
  [/\b(client_id|code_challenge|state)=[^&\s"']+/g, '$1=[cut]'],
];
const connectionChecks = [[GUID, '[id]']];
let changed = 0;
for (const name of readdirSync(dir).sort()) {
  if (name === 'mask-deployment-evidence.mjs') continue;
  const path = join(dir, name);
  const before = readFileSync(path, 'utf8');
  let after = before;
  for (const [pattern, replacement] of everywhere) after = after.replace(pattern, replacement);
  if (/^(?:before|after)-(connection|wecom)-check\.json$/.test(name)) for (const [pattern, replacement] of connectionChecks) after = after.replace(pattern, replacement);
  if (after !== before) { writeFileSync(path, after); changed++; console.log(`masked ${name}`); }
}
console.log(`${changed} files changed`);
