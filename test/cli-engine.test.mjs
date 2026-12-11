import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createNcmApi } from '../src/ncm/api-client.js';
import { configureRequestClient } from '../src/ncm/request.js';
import { createEngine, selection } from '../src/cli/engine.js';
import { createState } from '../src/cli/state.js';
import { readJson, writeJson } from '../src/cli/files.js';

async function fixture(t, signal) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ncm-engine-'));
  const lists = { '10': ['1', '2', '3'], '20': ['5'] };
  const names = { '1': 'Charlie', '2': 'Alpha', '3': 'Beta', '4': 'Delta', '5': 'Echo' };
  const song = id => ({ id: String(id), name: names[id] || 'Song ' + id,
    ar: [{ id: '1', name: 'Artist' }], al: { id: 7, name: 'Album' }, no: Number(id),
    publishTime: Number(id) * 1000, popularity: Number(id) * 10 });
  const events = [];
  const state = createState(directory, '42');
  const failures = { kind: null };
  const post = async (url, data, options = {}) => {
    if (options.signal?.aborted) throw new Error("injected aborted request");
    if (url === '/api/v6/playlist/detail') {
      const ids = lists[data.id];
      if (!ids) return { code: 404 };
      return { code: 200, playlist: { id: data.id, name: 'Playlist ' + data.id, trackCount: ids.length,
        trackIds: ids.map(id => ({ id })), tracks: ids.map(song) } };
    }
    if (url === '/api/v3/song/detail') return { code: 200, songs: JSON.parse(data.c).map(x => song(x.id)) };
    if (url.startsWith('/api/v1/album')) return { code: 200, album: { publishTime: 100 }, songs: [song('4')] };
    if (url === '/api/song/red/count') return { code: 200, data: { count: Number(data.songId) } };
    if (url === '/api/resource/commentInfo/list') return { code: 200, data: JSON.parse(data.resourceIds).map(id => ({ resourceId: id, commentCount: Number(id) })) };
    if (url === '/api/playlist/manipulate/tracks') {
      events.push({ ...data }); const ids = JSON.parse(data.trackIds).map(String);
      if (failures.kind === data.op) throw new Error('injected failure');
      if (data.op === 'update') { lists[data.pid] = ids; failures.afterUpdate?.(); }
      if (data.op === 'add') lists[data.pid].push(...ids);
      if (data.op === 'del') lists[data.pid] = lists[data.pid].filter(id => !ids.includes(id));
      return { code: 200 };
    }
    throw new Error('Unexpected fixture endpoint');
  };
  configureRequestClient(post);
  t.after(async () => { configureRequestClient(null); await fs.rm(directory, { recursive: true, force: true }); });
  const engine = createEngine({ api: createNcmApi(post), state, signal });
  return { engine, state, lists, events, failures, directory };
}

test('selection keeps original slots and validates explicit indexes', () => {
  assert.deepEqual(selection(['1','2','3','4'], { select: '1,3-4' }), ['1','3','4']);
  assert.deepEqual(selection(['1','2','3'], { 'song-ids': '3,1' }), ['1','3']);
  assert.throws(() => selection(['1'], { select: '1e2' }));
  assert.throws(() => selection(['1'], { select: '2' }));
});
test('sort defaults to preview; apply writes and persists mandatory history; no-change does not write', async t => {
  const f = await fixture(t);
  const preview = await f.engine.run('sort', null, { 'playlist-id':'10', by:'title' });
  assert.deepEqual(preview.plan.targetIds, ['2','3','1']);
  assert.equal(f.events.length, 0);
  const result = await f.engine.apply(preview.plan);
  assert.equal(result.status, 'completed');
  assert.deepEqual(f.lists['10'], ['2','3','1']);
  assert.equal((await f.state.history.list('10'))[0].status, 'completed');
  assert.equal((await f.engine.run('sort', null, { 'playlist-id':'10', by:'title', apply:true })).status, 'unchanged');
  assert.equal(f.events.length, 1);
});
test('selected sort only fills selected slots and explicit date rules operate on shared algorithms', async t => {
  const f = await fixture(t);
  assert.deepEqual((await f.engine.run('sort', null, { 'playlist-id':'10', by:'title', select:'1,3' })).plan.targetIds, ['3','2','1']);
  assert.deepEqual((await f.engine.run('sort', null, { 'playlist-id':'10', by:'date', direction:'desc' })).plan.targetIds, ['3','2','1']);
  for (const metric of ['popularity','red','comments']) {
    assert.deepEqual((await f.engine.run('sort', null, { 'playlist-id':'10', by:'heat', metric, direction:'desc' })).plan.targetIds, ['3','2','1']);
  }
});
test('reviewed plan rejects baseline drift and wrong account; sort cannot remove songs', async t => {
  const f = await fixture(t);
  const { plan } = await f.engine.run('sort', null, { 'playlist-id':'10', by:'title' });
  await assert.rejects(f.engine.apply({ ...plan, accountId:'99' }), /账号/);
  await assert.rejects(f.engine.apply({ ...plan, targetIds:['2'] }), /集合/);
  f.lists['10'].push('4');
  await assert.rejects(f.engine.apply(plan), /变化/);
  assert.equal(f.events.length, 0);
});
test('draft persists undo/redo across engine invocations and .nplc replay is deterministic', async t => {
  const f = await fixture(t), options = { 'playlist-id':'10' };
  await f.engine.run('draft','create',options);
  await f.engine.run('draft','edit',{ ...options, command:'move 2 3 0' });
  assert.deepEqual((await f.engine.run('draft','show',options)).draft.editor.snapshot.ids,['2','3','1']);
  await f.engine.run('draft','undo',options);
  assert.deepEqual((await f.engine.run('draft','show',options)).draft.editor.snapshot.ids,['1','2','3']);
  await f.engine.run('draft','redo',options);
  const output = path.join(f.directory,'replay.nplc');
  await f.engine.run('draft','export',{ ...options, kind:'replay',output });
  const original = await f.engine.run('draft','show',options);
  await f.engine.run('draft','edit',{ ...options, command:'clear' });
  await f.engine.run('draft','import',{ ...options,file:output });
  assert.deepEqual((await f.engine.run('draft','show',options)).draft.editor.snapshot.ids, original.draft.editor.snapshot.ids);
  assert.equal(f.events.length,0);
  await assert.rejects(f.engine.run('draft','edit',{ ...options, command:'clear','expected-revision':'stale' }), /版本/);
});
test('failed import leaves draft unchanged; noncontiguous removal and movement retain relative order', async t => {
  const f = await fixture(t), options = { 'playlist-id':'10' };
  await f.engine.run('draft','create',options);
  const before = await f.engine.run('draft','show',options);
  const file = path.join(f.directory,'invalid.nplc');
  await fs.writeFile(file,'clear\nunknown invalid');
  await assert.rejects(f.engine.run('draft','import',{ ...options,file }));
  assert.deepEqual((await f.engine.run('draft','show',options)).draft,before.draft);
  await f.engine.run('draft','edit',{ ...options, action:'move-selected',select:'1,3',target:'2' });
  assert.deepEqual((await f.engine.run('draft','show',options)).draft.editor.snapshot.ids,['2','1','3']);
  await f.engine.run('draft','edit',{ ...options, action:'remove-selected',select:'1,3' });
  assert.deepEqual((await f.engine.run('draft','show',options)).draft.editor.snapshot.ids,['1']);
});
test('failed write blocks subsequent task and explicit resume restores continuity', async t => {
  const f = await fixture(t);
  f.failures.kind='update';
  await assert.rejects(f.engine.run('sort',null,{ 'playlist-id':'10',by:'title',apply:true }));
  const record=(await f.state.history.list('10'))[0];
  assert.equal(record.status,'failed');
  await assert.rejects(f.engine.run('sort',null,{ 'playlist-id':'10',by:'date',apply:true }),{kind:'needs_recovery'});
  f.failures.kind=null;
  await f.engine.run('resume',null,{ 'playlist-id':'10','record-id':record.id,apply:true });
  assert.deepEqual(f.lists['10'],['2','3','1']);
  await f.engine.run('restore',null,{ 'playlist-id':'10','record-id':record.id,apply:true });
  assert.deepEqual(f.lists['10'],['1','2','3']);
});
test('external recovery changes require saved reviewed plan instead of force', async t => {
  const f=await fixture(t);
  await f.engine.run('sort',null,{ 'playlist-id':'10',by:'title',apply:true });
  const record=(await f.state.history.list('10'))[0];
  f.lists['10'].push('4');
  await assert.rejects(f.engine.run('restore',null,{ 'playlist-id':'10','record-id':record.id,apply:true }),{kind:'conflict'});
  const output=path.join(f.directory,'review.json');
  await f.engine.run('restore',null,{ 'playlist-id':'10','record-id':record.id,output });
  await f.engine.run('apply',null,{file:output,apply:true});
  assert.deepEqual(f.lists['10'],['1','2','3']);
});
test('transfer copies/moves with paired recovery and does not delete source after target failure',async t=>{
  const f=await fixture(t);
  f.failures.kind='add';
  await assert.rejects(f.engine.run('transfer',null,{'source-id':'10','destination-id':'20',mode:'move',select:'1',apply:true}));
  assert.deepEqual(f.lists['10'],['1','2','3']);
  const record=(await f.state.history.list('10'))[0];
  f.failures.kind=null;
  await f.engine.run('resume',null,{'playlist-id':'10','record-id':record.id,apply:true});
  assert.deepEqual(f.lists['10'],['2','3']);
  assert.deepEqual(f.lists['20'],['5','1']);
  await f.engine.run('restore',null,{'playlist-id':'10','record-id':record.id,apply:true});
  assert.deepEqual(f.lists['10'],['1','2','3']);
  assert.deepEqual(f.lists['20'],['5']);
});
test('task file cannot enable writes and is bound to account',async t=>{
  const f=await fixture(t),file=path.join(f.directory,'task.json');
  await writeJson(file,{format:'ncm-playlist-task',version:1,accountId:'42',command:'sort',options:{'playlist-id':'10',by:'title'}});
  assert.equal((await f.engine.run('run',null,{task:file})).status,'preview');
  assert.equal(f.events.length,0);
  const task=await readJson(file);task.options.apply='true';await writeJson(file,task);
  await assert.rejects(f.engine.run('run',null,{task:file,apply:true}),/选项/);
});
test('history exchange validates paired transfer records and preserves pending local work',async t=>{
  const f=await fixture(t);
  await f.engine.run('transfer',null,{'source-id':'10','destination-id':'20',mode:'copy',select:'1',apply:true});
  const exported=await f.engine.run('history','export',{'playlist-id':'10'});
  assert.ok(exported.histories['20']);
  const file=path.join(f.directory,'history.json');
  delete exported.histories['20'];await writeJson(file,exported);
  await assert.rejects(f.engine.run('history','import',{file}),/配对/);
});
test('draft apply advances its baseline and reload remains one undo step', async t => {
  const f=await fixture(t), opts={'playlist-id':'10'};
  await f.engine.run('draft','create',opts);
  await f.engine.run('draft','edit',{...opts,command:'sort title'});
  await f.engine.run('draft','apply',{...opts,apply:true});
  assert.equal((await f.engine.run('draft','apply',{...opts,apply:true})).status,'unchanged');
  f.lists['10'].push('4');
  await f.engine.run('draft','reload',opts);
  await f.engine.run('draft','undo',opts);
  assert.deepEqual((await f.engine.run('draft','show',opts)).draft.editor.snapshot.ids,['2','3','1']);
});
test('preview-only entrypoints reject apply and malformed sorting never mutates',async t=>{
  const f=await fixture(t);
  await assert.rejects(f.engine.run('sort',null,{'playlist-id':'10',command:'remove 1',apply:true}),/排序/);
  await assert.rejects(f.engine.run('plan',null,{'playlist-id':'10',command:'clear',apply:true}),/只生成/);
  await f.engine.run('draft','create',{'playlist-id':'10'});
  await assert.rejects(f.engine.run('draft','diff',{'playlist-id':'10',apply:true}),/只生成/);
  assert.equal(f.events.length,0);
});
test('restoring completed history makes a new backup of the current playlist',async t=>{
  const f=await fixture(t);
  await f.engine.run('sort',null,{'playlist-id':'10',by:'title',apply:true});
  const old=(await f.state.history.list('10'))[0];
  await f.engine.run('restore',null,{'playlist-id':'10','record-id':old.id,apply:true});
  const records=await f.state.history.list('10');
  assert.equal(records.length,2);
  assert.equal(records[0].id,old.id);
  assert.deepEqual(records[1].beforeIds,['2','3','1']);
  assert.deepEqual(records[1].targetIds,['1','2','3']);
  assert.equal(records[1].operation,'restore');
});
test('draft searching preserves absolute current draft positions',async t=>{
  const f=await fixture(t);
  await f.engine.run('draft','create',{'playlist-id':'10'});
  await f.engine.run('draft','edit',{'playlist-id':'10',command:'sort title'});
  const result=await f.engine.run('draft','show',{'playlist-id':'10',query:'Charlie'});
  assert.equal(result.items[0].position,3);
  assert.equal(String(result.items[0].id),'1');
});
test('write completion is independently read back after caller cancellation',async t=>{
  const controller=new AbortController();
  const f=await fixture(t,controller.signal);
  f.failures.afterUpdate=()=>controller.abort();
  const result=await f.engine.run('sort',null,{'playlist-id':'10',by:'title',apply:true});
  assert.equal(result.status,'completed');
  assert.deepEqual(f.lists['10'],['2','3','1']);
  assert.equal((await f.state.history.list('10'))[0].status,'completed');
});
test('draft can be created from a portable file and raw export preserves corrupt storage',async t=>{
  const f=await fixture(t),file=path.join(f.directory,'input.nplc');
  await fs.writeFile(file,'# ncm-playlist-command: 2\nclear\nsong 4\n');
  const created=await f.engine.run('draft','create',{'playlist-id':'10',file});
  assert.deepEqual(created.draft.editor.snapshot.ids,['4']);
  const rawPath=f.state.filename('drafts','10'),invalid='{broken-json';
  await fs.writeFile(rawPath,invalid);
  await assert.rejects(f.engine.run('draft','show',{'playlist-id':'10'}),{kind:'storage_error'});
  const result=await f.engine.run('draft','export',{'playlist-id':'10',raw:true});
  assert.equal(result.raw,invalid);
  assert.equal(await fs.readFile(rawPath,'utf8'),invalid);
});
test('file locks release after failure and reject a second writer',async t=>{
  const f=await fixture(t),other=createState(f.directory,'42');
  await f.state.withLock('10',async()=>{
    await assert.rejects(other.withLock('10',async()=>{}),{kind:'locked'});
    await other.withLock('20',async()=>{});
  });
  await assert.rejects(f.state.withLock('10',async()=>{throw new Error('injected');}),/injected/);
  await other.withLock('10',async()=>{});
});
