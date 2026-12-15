// Run after building packages/24pa. Compare the four entry points with the
// installation guide without imposing identical prose or navigation.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { deepStrictEqual, ok } from 'node:assert/strict';

const root = resolve(import.meta.dirname, '..');
const pkg = resolve(root, 'packages/24pa');
const read = path => readFileSync(path, 'utf8');
const { name, version, engines, repository } = JSON.parse(read(resolve(pkg, 'package.json')));
const [bundle] = JSON.parse(execFileSync('npm', ['pack', '--ignore-scripts', '--dry-run', '--json'], { cwd: pkg }));
const packed = new Set(bundle.files.filter(file => file.size > 0).map(file => file.path));
for (const entry of ['lib/index.js', 'lib/tools.js', 'client.js', 'cordis.patch.yml', 'README.md', 'README.zh.md']) {
  ok(packed.has(entry), `Missing or empty in npm package — ${entry}`);
}

// Match the version columns, including ranges. The guide lists unsupported
// hosts in the table. Both languages of the README group them below it.
const versionRows = text => text.matchAll(/^\| (`\d+\.[^|]+?) \| (.+)\|$/gm);
const guide = read(resolve(root, 'docs/24PA-初始化指南.md'));
const supported = new Map();
const unavailable = [];
const versions = line => [...line.matchAll(/`(\d+\.[^`]+)`/g)].map(match => match[1]);
const support = (pin, cell) => ({ pin, current: /当前发布|current release/.test(cell), frozen: /停更于|冻结|line frozen here/.test(cell) });
for (const [, host, description] of versionRows(guide)) {
  if (description.includes('无对应')) unavailable.push(...versions(host));
  else {
    const pin = description.split('`')[1];
    ok(pin?.startsWith(name + '@'), `Unexpected installation guide entry — ${host}`);
    supported.set(host, support(pin.slice(name.length + 1), description));
  }
}
deepStrictEqual(supported.get('`' + engines.dsh + '`'), { pin: version, current: true, frozen: false }, 'Installation guide differs from package.json');

const github = repository.url.replace(/^git\+|\.git$/g, '');
const prefixes = [github + '/blob/main/', github + '/tree/main/', github.replace('github.com', 'raw.githubusercontent.com') + '/main/'];
function checkLinks(file, text) {
  for (const [, href] of text.matchAll(/\]\(([^)]+)\)/g)) {
    const prefix = prefixes.find(url => href.startsWith(url));
    if (!prefix && /^https?:/.test(href)) continue;
    const [path, anchor] = decodeURIComponent(href.slice(prefix?.length ?? 0)).split('#');
    const target = path ? resolve(prefix ? root : dirname(file), path) : file;
    const label = relative(root, file) + ' → ' + href;
    ok(!relative(root, target).startsWith('..') && existsSync(target), 'Missing repository link — ' + label);
    if (!prefix && dirname(file) === pkg) ok(packed.has(relative(pkg, target)), 'Unpacked link target — ' + label);
    if (anchor) {
      const md = read(target);
      const headings = [...md.matchAll(/^#+ (.+)$/gm)].map(m => m[1].toLowerCase().replaceAll(' ', '-'));
      ok(headings.includes(anchor) || md.includes(`id="${anchor}"`), 'Missing section — ' + label);
    }
  }
}

for (const dir of [root, pkg]) for (const filename of ['README.md', 'README.zh.md']) {
  const file = resolve(dir, filename);
  const label = relative(root, file);
  const text = read(file);
  const rows = [...versionRows(text)];
  deepStrictEqual(rows.length, supported.size, label + ' — version row count');
  const pins = new Map(rows.map(([, host, cell]) => [host, support(cell.split('`')[1], cell)]));
  deepStrictEqual(pins, supported, label + ' — host/plugin versions or release status');
  const warning = text.match(/^DSH `\d+\..+$/m)?.[0] ?? '';
  ok(warning.includes(filename === 'README.md' ? 'have no matching 24PA release' : '没有对应的24私助发布包'), label + ' — unsupported hosts');
  deepStrictEqual(versions(warning).sort(), unavailable.toSorted(), label + ' — unsupported host versions');

  for (const [, runtime, pin] of text.replace(warning, '').matchAll(/(Node\.js|dsh) `([^`]+)`/gi)) {
    deepStrictEqual(pin, runtime === 'Node.js' ? engines.node : engines.dsh, label + ' — ' + runtime);
  }
  const required = [`**${version}**`, `/badge/node-${encodeURIComponent(engines.node)}-`, `/badge/dsh-${engines.dsh.replaceAll('-', '--')}-`,
    `${name}@${version} `, `@deepseek-ai/dsh@${engines.dsh}\n`, `@deepseek-ai/dsh-feishu@${engines.dsh} `];
  if (dir === root) required.push(`[\`v${version}\`](${github}/releases/tag/v${version})`);
  for (const token of required) ok(text.includes(token), label + ' — expected ' + token);
  checkLinks(file, text);
}
console.log(`Verified ${name}@${version}, four READMEs, ${supported.size} version pairs and ${unavailable.length} unsupported hosts.`);
