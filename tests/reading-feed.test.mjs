import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../src/server.mjs';
import { hash } from '../src/core.mjs';

async function fixture(t, feedProviders) {
  const temp = path.resolve(import.meta.dirname, '../.tmp');
  await mkdir(temp, { recursive: true });
  const root = await mkdtemp(path.join(temp, 'reading-feed-'));
  const app = createApp({ dataDir: path.join(root, 'data'), vaultDir: path.join(root, 'vault'), scheduler: false, feedProviders });
  t.after(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const base = 'http://127.0.0.1:' + app.server.address().port + '/api/';
  const session = await fetch(base + 'session');
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const auth = { cookie, 'x-csrf-token': (await session.json()).csrf };
  async function call(route, body, expected = 200, headers = auth, method = body ? 'POST' : 'GET') {
    const response = await fetch(base + route, {
      method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, expected, method + ' ' + route + ': ' + (result.error || response.status));
    return result;
  }
  return { app, call, cookie };
}

const item = { id: '12', title: '合成动态', body: '原文', url: 'https://example.org/post', author: '测试作者', publishedAt: '2026-01-01T00:00:00Z' };

test('关注动态只允许正式会话按指定来源主动刷新，练习库无法读取或写入', async t => {
  const read = t.mock.fn(async () => ({items:[item], nextCursor:''}));
  const { app, call, cookie } = await fixture(t, { aihot: read, x: read });
  const route = 'reading-feed/refresh';
  await call('reading-feed', undefined, 401, {});
  assert.equal((await call('reading-feed/media/x-12/0/image', undefined, 401, {})).code, 'SESSION_REQUIRED');
  assert.equal((await call('reading-feed/media/x-12/0/avatar', undefined, 401, {})).code, 'SESSION_REQUIRED');
  await call(route, { source: 'x' }, 401, {});
  await call(route, { source: 'aihot' }, 403, { cookie });
  for (const source of [undefined, 'constructor', ['x'], 'https://example.org/']) await call(route, { source }, 400);
  assert.deepEqual((await call('reading-feed')).items, []);
  assert.equal(read.mock.callCount(), 0);

  await call(route, { source: 'x' });
  assert.equal((await call('reading-feed/media/x-12/0/avatar?url=https://example.org/avatar', undefined, 404)).code, 'MEDIA_UNAVAILABLE');
  assert.equal((await call('reading-feed/media/x-12/1/avatar', undefined, 404)).code, 'NOT_FOUND');
  app.service.updateSettings({ ai: { enabled: true } });
  app.onboarding.tested('model'); // Synthetic readiness so practice writes reach route selection.
  const { practiceId } = await call('onboarding/start', {});
  const practice = 'practice/' + practiceId + '/reading-feed';
  await call(practice, undefined, 404);
  await call(practice + '/refresh', { source: 'x' }, 404);
  await call(practice + '/save', { id: 'x-12' }, 404);
  assert.equal(read.mock.callCount(), 1);
  assert.equal(app.service.store.list().length, 0);
});

test('X 推荐只继承旧关注流的隐藏记录，刷新和重开保留推荐顺序', async t => {
  const older = { ...item, id: '13', publishedAt: '2025-01-01T00:00:00Z' };
  const newer = { ...item, id: '14' };
  const first = [older, item, newer];
  const read = t.mock.fn(async () => ({ items: first, nextCursor: '' }));
  const { app, call } = await fixture(t, { x: read });
  const { dataDir, vaultDir } = app.service.store;
  const dir = path.join(dataDir, 'reading-feed', hash(vaultDir));
  const old = JSON.stringify({ items: [{ ...item, id: 'x-11', source: 'x' }], hidden: ['x-12'],
    lastSuccessAt: '2026-01-01T00:00:00Z', nextCursor: 'x1.old-position' });
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'x.json'), old);
  const initial = await call('reading-feed');
  assert.deepEqual(initial.items, []);
  assert.equal(initial.sources.x.cursor, '');
  assert.equal(initial.sources.x.lastSuccessAt, '');
  await call('reading-feed/save', { id: 'x-11' }, 404);
  const refresh = () => call('reading-feed/refresh', { source: 'x' });
  assert.deepEqual((await refresh()).items.map(row => row.id), ['x-13', 'x-14']);
  assert.deepEqual(read.mock.calls[0].arguments, ['']);
  first.reverse();
  await refresh();
  assert.deepEqual((await call('reading-feed')).items.map(row => row.id), ['x-14', 'x-13']);
  assert.equal(await readFile(path.join(dir, 'x.json'), 'utf8'), old);
});

test('两来源同号独立去重，失败保留旧内容，隐藏和人工改写跨刷新生效', async t => {
  const sourceUrl = 'https://aihot.news/items/12';
  let failX = false, revision = 0;
  const { app, call } = await fixture(t, {
    aihot: async () => ({items:[{ ...item, sourceUrl, body: '摘要 ' + (++revision) }],nextCursor:''}),
    x: async () => {
      if (failX) throw new Error('synthetic internal details');
      return { items:[item, item], nextCursor:'' };
    },
  });
  const { store } = app.service;
  const refresh = source => call('reading-feed/refresh', { source });
  const save = () => call('reading-feed/save', { id: 'aihot-12' });
  const first = await refresh('x');
  assert.deepEqual(first.items.map(post => post.id), ['x-12']);
  failX = true;
  const failed = await refresh('x');
  assert.deepEqual(failed.items, first.items);
  assert.equal(failed.sources.x.lastSuccessAt, first.sources.x.lastSuccessAt);
  assert.ok(failed.sources.x.error && !failed.sources.x.error.includes('internal details'));
  const combined = await refresh('aihot');
  assert.deepEqual(combined.items.map(post => post.id).sort(), ['aihot-12', 'x-12']);
  assert.equal(combined.sources.aihot.error, '');
  assert.equal(store.list().length, 0);

  await call('reading-feed/hide', { id: 'x-12' });
  failX = false;
  const recovered = await refresh('x');
  assert.equal(recovered.sources.x.error, '');
  assert.deepEqual(recovered.items.map(post => post.id), ['aihot-12']);
  const { noteId } = await save();
  const note = store.read(noteId);
  assert.equal(note.kind, 'source');
  assert.equal(note.meta.privacy, 'local');
  assert.equal(note.meta.stage, 'reference');
  assert.ok(note.body.includes('摘要 1') && note.body.includes(item.url) && note.body.includes(sourceUrl));
  await call('notes/' + noteId, { expectedHash: note.hash, body: '我的改写' }, 200, undefined, 'PUT');
  const next = await refresh('aihot');
  assert.deepEqual(next.items.map(post => [post.id, post.body, post.savedId]), [['aihot-12', '摘要 2', noteId]]);
  assert.equal((await save()).noteId, noteId);
  assert.equal(store.read(noteId).body, '我的改写');
  assert.equal(store.list().length, 1);
  assert.deepEqual(store.records('jobs'), []);
  assert.deepEqual(store.records('calls'), []);
});


test('连续读取沿用本地位置，跳过全重叠页，深处仍能保存或隐藏，真实到尾时停止', async t => {
  const calls = [];
  const page = start => Array.from({length:30},(_,i) => ({
    ...item,id:String(start+i),title:'第'+(start+i)+'条',url:'https://example.org/'+(start+i)
  }));
  const {call, app} = await fixture(t,{aihot:async cursor=>{
    calls.push(cursor);
    if(!cursor)return {items:page(0), nextCursor:'private-0'};
    const start=Number(cursor.slice(8));
    return {items:page(start), nextCursor:start<120?'private-'+(start+30):''};
  }});
  const initial = await call('reading-feed/refresh',{source:'aihot'});
  const more = (cursor,status) => call('reading-feed/more',{source:'aihot',cursor},status);
  assert.equal(initial.items.length,30);
  const first = initial.sources.aihot.cursor;
  assert.ok(first && !JSON.stringify(initial).includes('private-'));
  assert.equal((await more('private-0',409)).code,'FEED_CURSOR');
  assert.equal((await more('https://example.org',409)).code,'FEED_CURSOR');
  assert.deepEqual(calls,['']);
  const next = await more(first);
  assert.deepEqual(calls,['','private-0','private-30']);
  assert.equal(next.items.length,30);
  await more(first,409);
  const unique = new Set(initial.items.concat(next.items).map(x=>x.id));
  let state = next.sources.aihot;
  while (state.hasMore && calls.length < 8) {
    const batch = await more(state.cursor);
    for(const row of batch.items) {
      assert.ok(!unique.has(row.id)); unique.add(row.id);
    }
    state = batch.sources.aihot;
  }
  assert.equal(unique.size,150);
  assert.equal(state.hasMore,false);
  await more(state.cursor,409);
  const saved = await call('reading-feed/save',{id:'aihot-145'});
  assert.equal(app.service.store.read(saved.noteId).title,'第145条');
  await call('reading-feed/hide',{id:'aihot-140'});
  const back = await call('reading-feed');
  assert.equal(back.items.length,149);
  assert.ok(!back.items.some(x=>x.id==='aihot-140'));
  assert.equal(back.items.find(x=>x.id==='aihot-145').savedId,saved.noteId);
});

test('续页错误保留当前位置，重试时不吞掉用户刚隐藏的内容，旧位置不能操作别的来源', async t => {
  const started = Promise.withResolvers(), response = Promise.withResolvers();
  let firstAttempt = true;
  const {call,app} = await fixture(t,{x:async cursor=>{
    if (!cursor) return {items:[item],nextCursor:'private'};
    if(firstAttempt) {firstAttempt=false;throw Error('内部详情');}
    started.resolve();return response.promise;
  }});
  const initial=await call('reading-feed/refresh',{source:'x'});
  const cursor = initial.sources.x.cursor;
  await call('reading-feed/more',{source:'aihot',cursor},409);
  const more=()=>call('reading-feed/more',{source:'x',cursor});
  const failed=await more();
  assert.equal(failed.sources.x.cursor,cursor);
  assert.ok(failed.sources.x.error && !failed.sources.x.error.includes('内部详情'));
  const loading=more();
  await started.promise;
  await call('reading-feed/hide',{id:'x-12'});
  response.resolve({items:[item,{...item,id:'13',quoteText:'引用材料'}],nextCursor:''});
  const page=await loading;
  assert.deepEqual(page.items.map(row=>row.id),['x-13']);
  assert.deepEqual((await call('reading-feed')).items.map(row=>row.id),['x-13']);
  const {noteId}=await call('reading-feed/save',{id:'x-13'});
  assert.match(app.service.store.read(noteId).body,/> 引用材料/);
});
