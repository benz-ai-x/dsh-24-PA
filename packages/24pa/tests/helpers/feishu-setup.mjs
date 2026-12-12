import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { join, dirname } from 'node:path';

/** The same isolated CLI is used by the runtime and by the real host.
 * Its JSON file represents Feishu, outside the SQLite workspace. */
export async function installSetupCli(root, path = join(root, 'lark-cli')) {
  const file = join(root, 'platform.json');
  const read = async () => JSON.parse(await readFile(file, 'utf8'));
  const write = async state => writeFile(file, JSON.stringify(state));
  const initial = {
    user: { userName: '李明', openId: 'ou_friend', available: true, verified: true, status: 'valid' }, appId: 'cli_app', tenantKey: 'tenant',
    writes: [], folders: [{ type: 'folder', token: 'folder1', name: '笔记' }, { type: 'folder', token: 'folder2', name: '笔记' }],
    lists: [{ guid: 'guid1', name: '清单', owner: { id: 'ou_friend', type: 'user' } }],
  };
  await write(initial);
  await mkdir(dirname(path), { recursive: true });
  const program = `#!/usr/bin/env node
const fs = process.getBuiltinModule("node:fs");
const file = ${JSON.stringify(file)};
const state = JSON.parse(fs.readFileSync(file));
const args = process.argv.slice(2), has = flag => args.includes(flag), arg = flag => has(flag) ? args[args.indexOf(flag)+1] : '';
const ok = data => { console.log(JSON.stringify({ok:true,data})); process.exit(0); };
const fail = (code, message) => { console.error(JSON.stringify({ok:false,error:{code,message}})); process.exit(1); };
if (has('--version')) { console.log('lark-cli version 1.0.100'); process.exit(0); }
if (has('auth') && has('--verify')) {
  if (state.timeout) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4000);
  if (state.error) fail(401, "secret-raw-authorization-link");
  ok({appId:state.appId, tenantKey:state.tenantKey, identities:{user:state.user}});
}
if (!has('--json') || arg('--as') !== 'user') fail(1, 'identity');
const cal = {calendar_id:'cal1', summary:'我的日历', role:'owner', type:'primary'};
if (has('calendars')) {
  if (has('list')) ok({calendar_list:[cal, {...cal,calendar_id:'gone',is_deleted:true}],has_more:false});
  if (has('primary')) ok({calendars:[{user_id:state.user.openId,calendar:cal}]});
  if (has('get')) ok(cal);
}
if (has('create_folder') || has('create')) {
  const body = JSON.parse(arg('--data'));
  state.writes.push(body);
  const object = has('create_folder') ? {type:'folder',name:body.name,token:'new-folder',parent_token:body.folder_token}
    : {name:body.name,guid:'new-list',owner:{id:state.user.openId,type:'user'}};
  if (!state.dropObject) (has('create_folder') ? state.folders : state.lists).push(object);
  fs.writeFileSync(file,JSON.stringify(state));
  if (state.lost) process.exit(1);
  ok(has('create_folder') ? {token:object.token} : {tasklist:object});
}
if (has('tasklists')) {
  if (state.denied) fail(1470403,'permission denied');
  if (has('list')) ok({items:state.lists,has_more:false});
  const target = state.lists.find(row=>row.guid===arg('--tasklist-guid'));
  if(!target) fail(1470404,'not found');
  ok({tasklist:target});
}
if (has('files') && has('list')) {
  const parent = arg('--folder-token');
  if (parent && !state.folders.some(row=>row.token===parent)) fail(404,'deleted');
  const rows = state.folders.filter(row=>(row.parent_token || '')===parent);
  if(state.broken) ok({files:[],has_more:true});
  if(state.pages && !arg('--page-token')) ok({files:rows.slice(0,1),has_more:true,next_page_token:'second'});
  ok({files:rows.slice(arg('--page-token')==='second'?1:0),has_more:false});
}
fail(1,'unexpected');
`;
  await writeFile(path + '.fixture', program, { mode: 0o755 });
  await rename(path + '.fixture', path);
  return { path, read, change: async patch => write({ ...await read(), ...patch }), initial };
}

export const confirmation = (view, token = view.token) => ({ token, ticket: view.preview.ticket, impactVersion: view.preview.impact?.version, confirm: true });
