// Adapts the deployment-level backup check for one run. The source under /DSH/24-PA/deployments still carries the
// rc.5 host path and rc.5 version metadata; this rewrites the host path, the backup root, the drill target, and
// makes the version metadata describe what is actually installed (read at run time from the profile's package).
// usage: node adapt-backup-check.mjs <source> <output> <backup-root> <drill-target>
// The drill target may contain a literal ${Date.now()} that the adapted script evaluates when it runs.
import { readFileSync, writeFileSync } from 'node:fs';
const [src, out, root, target] = process.argv.slice(2);
if (!src || !out || !root || !target) throw new Error('usage: adapt-backup-check.mjs <source> <output> <backup-root> <drill-target>');
let s = readFileSync(src, 'utf8');
const rep = (from, to) => {
  const count = typeof from === 'string' ? s.split(from).length - 1 : (s.match(new RegExp(from.source, 'gm')) ?? []).length;
  if (count !== 1) throw new Error(`expected exactly one match, found ${count}: ${String(from).slice(0, 70)}`);
  s = s.replace(from, to);
};
rep('deployments/dsh-0.2.1-rc.5/node_modules', 'deployments/dsh-0.2.3-alpha.3/node_modules');
rep(/^const root = .*$/m, `const root = \`${root}\`;`);
rep(/^const target = .*$/m, `const target = \`${target}\`;`);
rep("versions:{dsh:'0.2.1-rc.5',package:'0.2.1-rc.5.6',deploymentTarget:'36742bd7b87c0709e79d38fda3d11654e41d7ee9'}",
    "versions:{dsh:'0.2.3-alpha.3',package:JSON.parse(await readFile(`${pkg}/package.json`,'utf8')).version,node:process.version}");
if (/0\.2\.1-rc\.5|36742bd7/.test(s)) throw new Error('rc.5 values are still in the adapted script');
if (!/import \{[^}]*readFile[^}]*\} from 'node:fs\/promises'/.test(s)) throw new Error('the source no longer imports readFile; the version line would not work');
writeFileSync(out, s);
const shown = target.replace(/\$\{.*$/, '$' + '{…}');
console.log(`adapted ${out.replace(/^.*\//, '')}: backup root ${root}, drill target ${shown}, versions read from the installed package`);
