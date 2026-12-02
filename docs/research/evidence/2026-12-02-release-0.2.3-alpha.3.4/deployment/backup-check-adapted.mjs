import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { readFile, writeFile, mkdir, chmod } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
const base = '/DSH/24-PA';
const profile = `${base}/home/profiles/web`;
const pkg = `${profile}/node_modules/@benz-ai-x/dsh-24pa`;
const cliRequire = createRequire(`${base}/deployments/dsh-0.2.3-alpha.3/node_modules/@deepseek-ai/dsh/package.json`);
// Match Host's shared dependency resolution without starting its consumers.
registerHooks({ resolve(specifier, context, nextResolve) {
  try { return nextResolve(specifier, context); }
  catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || specifier.startsWith('.') || specifier.startsWith('/') || specifier.includes(':')) throw error;
    return { url: pathToFileURL(cliRequire.resolve(specifier)).href, shortCircuit: true };
  }
} });
const load = name => import(pathToFileURL(cliRequire.resolve(name)).href);
const { Context } = await load('@deepseek-ai/cordis');
const scope = new Context();
await scope.plugin((await load('@deepseek-ai/dsh-fs-local')).default, {});
const host = { get: name => name === 'loader' ? { import: load } : scope.get(name), fs: scope.get('fs') };
if (!host.fs) throw new Error('Native filesystem reader unavailable');
const { WorkspaceBackup } = await import(pathToFileURL(`${pkg}/lib/backup.js`).href);
const { SqliteDb } = await import(pathToFileURL(`${pkg}/lib/sqlite.js`).href);
const { inspectRecovery } = await import(pathToFileURL(`${pkg}/lib/backup-restore.js`).href);
if (process.argv.includes('--preflight')) {
  await load('@deepseek-ai/dsh-session-persistence-jsonl');
  await load('@deepseek-ai/dsh-attachment-local');
  console.log(JSON.stringify({preflight:'passed', nativeReaders:true}));
  await scope.fiber.dispose();
  process.exit(0);
}
if (spawnSync('systemctl',['is-active','pa24.service'],{encoding:'utf8'}).stdout.trim() === 'active') throw new Error('Stop Host before backup');
const root = `/DSH/24-PA/backups/pre-0.2.3-alpha.3.4-20261202/product-backup`;
await mkdir(root,{recursive:true,mode:0o700});
await chmod(root,0o700);
const sources = { workspace: `${base}/workspace`, stateDirectory: `${base}/home/24pa`, sessions: `${base}/home/sessions`, storages: `${base}/home/storages`, attachments: `${base}/home/attachments/v1` };
const db = new SqliteDb(`${base}/workspace/data/pa24.db`);
let backup, owner;
try {
  owner = (await db.query('select * from pa24.ledger_owner')).rows[0];
  backup = await new WorkspaceBackup(sources,db).create(root,{credentialReferences:['PA24_FEISHU_APP_ID','PA24_FEISHU_APP_SECRET','PA24_VOLC_TTS_KEY'],watermarks:{hostStopped:true},versions:{dsh:'0.2.3-alpha.3',package:JSON.parse(await readFile(`${pkg}/package.json`,'utf8')).version,node:process.version}});
} finally { await db.close(); }
if (!backup.complete) throw new Error('Backup incomplete');
await writeFile(`${root}/backup-summary.json`,JSON.stringify(backup,null,2),{mode:0o600});
const target = `/root/pa24-upgrade-20261202-a/restore-drill-${Date.now()}`;
const checked = await inspectRecovery({workspace:sources.workspace,workspaceId:owner.workspace_id,ownerOpenId:owner.owner_open_id,binding:'offline-deployment-check',host,sourceRoots:Object.values(sources)},backup.backupDir,target,false);
await writeFile(`${root}/restore-report.json`,JSON.stringify(checked,null,2),{mode:0o600});
console.log(JSON.stringify({backupDir:backup.backupDir,restoreDir:target,complete:checked.complete,productionReady:checked.productionReady,steps:checked.steps.map(s=>({id:s.id,status:s.status,...(['files','ledger','sessions','materials','skills','memory'].includes(s.id)?{evidence:s.id==='sessions'?s.evidence:undefined}:{}),...(s.status==='failed'||s.status==='not_checked'?{message:s.message}:{})}))}));
await scope.fiber.dispose();
if (!checked.complete) process.exitCode=2;
