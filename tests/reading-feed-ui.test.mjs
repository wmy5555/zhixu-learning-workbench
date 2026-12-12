import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { notify } from '../public/web/ui.mjs';
import { createReadingFeed } from '../public/web/reading-feed.mjs';

const snapshot = (...items) => ({ items, sources:{ aihot:{}, x:{} } });
const news = { id:'a1', source:'aihot', title:'示例标题', url:'https://example.org/info', reason:'推荐缘由' };
const post = { id:'x1', source:'x', body:'合成帖子', title:'合成…', author:'作者', url:'https://example.org/post' };

async function mount(t, data, request) {
  const root = { isConnected:true, contains:() => false };
  const toast = { classList:{toggle(){}} };
  const original = globalThis.document;
  globalThis.document = { querySelector:selector => selector === '#toast' ? toast : root };
  t.after(() => {
    clearTimeout(notify.timer);
    if (original) globalThis.document = original;
    else delete globalThis.document;
  });
  const requests = [];
  let bootUpdates = 0;
  const api = {
    getContext:() => ({}),
    get:async url => { assert.equal(url, '/api/reading-feed'); return structuredClone(data); },
    post:async (url, body) => { requests.push([url, body]); return request(body); },
  };
  const feed = createReadingFeed(api, () => { bootUpdates++; });
  const page = await feed.page();
  root.innerHTML = page.html;
  page.bind();
  function click(action, id) {
    const button = { dataset:{feed:action}, closest:() => ({dataset:{id}}) };
    return root.onclick({target:{closest:() => button}});
  }
  return { root, click, requests, bootUpdates:() => bootUpdates };
}

test('practice never reads the real feed, and external text and links cannot create active markup', async () => {
  const practice = createReadingFeed({getContext:() => ({practiceId:'sample'})});
  assert.match((await practice.page()).html, /仅在正式库/);
  const api = {
    getContext:() => ({}),
    get:async () => snapshot({ ...news, title:'<i>标题</i>', reason:'<img>', sourceUrl:'javascript:alert(1)' },
      { ...post, author:'<b>', body:'<script>bad</script>', url:'https://user@example.org/' }),
  };
  const { html } = await createReadingFeed(api).page();
  assert.doesNotMatch(html, /<script|<img|<i>|javascript:|user@/);
  assert.match(html, /&lt;script&gt;bad/);
  assert.match(html, /href="https:\/\/example.org\/info" target="_blank" rel="noreferrer noopener"/);
});

test('switching or rotating batches never refreshes a source, and failed refresh retains existing entries', async t => {
  const rows = Array.from({ length:6 }, (_, i) => ({...post, id:'x' + i, body:'第' + i + '条'}));
  const {root, click, requests} = await mount(t, snapshot(news, ...rows), () => { throw Error('请先登录 X'); });
  click('x');
  assert.doesNotMatch(root.innerHTML, /示例标题|第5条/);
  click('next');
  assert.match(root.innerHTML, /第5条/);
  click('next');
  assert.match(root.innerHTML, /第0条/);
  assert.deepEqual(requests, []);
  click('refresh');
  await setImmediate();
  assert.match(root.innerHTML, /请先登录 X/);
  assert.match(root.innerHTML, /第0条/);
  assert.deepEqual(requests, [['/api/reading-feed/refresh', { source:'x' }]]);
});

test('concurrent source snapshots cannot undo a more recent update, hide or save', async t => {
  const x = Promise.withResolvers(), aihot = Promise.withResolvers();
  const other = { ...post, id:'x2', body:'暂时不感兴趣的话题' };
  const { root, click, requests, bootUpdates } = await mount(t, snapshot(news, post, other), ({ source, id }) => {
    if (id) return id === 'x1' ? {noteId:'new-note'} : {ok:true};
    return source === 'x' ? x.promise : aihot.promise;
  });
  click('refresh');
  aihot.resolve(snapshot({...news, title:'新的精选'}));
  await setImmediate();
  assert.match(root.innerHTML, /新的精选/);
  assert.match(root.innerHTML, /X 正在关注 更新中/);
  await click('hide', 'x2');
  await click('save', 'x1');
  x.resolve(snapshot(news, post, other));
  await setImmediate();
  assert.equal(bootUpdates(), 1);
  assert.deepEqual(requests.slice(2), [['/api/reading-feed/hide', { id:'x2' }], ['/api/reading-feed/save', { id:'x1' }]]);
  assert.match(root.innerHTML, /新的精选/);
  assert.match(root.innerHTML, /data-route="read\/new-note"/);
  assert.doesNotMatch(root.innerHTML, /暂时不感兴趣的话题|更新中/);
});

test('重新打开关注动态只更新已用过且过期的来源，不自动访问未启用的账户', async t => {
  const data = snapshot(news);
  data.sources.aihot.lastSuccessAt = new Date(Date.now() - 31 * 60_000).toISOString();
  const { requests } = await mount(t, data, () => snapshot(news));
  await setImmediate();
  assert.deepEqual(requests, [['/api/reading-feed/refresh', { source:'aihot' }]]);
  data.sources.x.lastSuccessAt = data.sources.aihot.lastSuccessAt = new Date().toISOString();
  const fresh = await mount(t, data, () => snapshot(news));
  assert.deepEqual(fresh.requests, []);
});

test('只根据已有标题和主题优先展示一条有依据的动态，不把英文单词片段、失效来源当成关联', async () => {
  const data = snapshot({ ...post, body:'chair', title:'chair' }, { ...news, title:'什么是知识迁移？' });
  const api = { get:async()=>structuredClone(data), getContext:()=>({}) };
  const boot = {settings:{focusTopics:['AI']}, notes:[
    {id:'valid', kind:'knowledge',title:'学以致用 <方法>',meta:{topic:'知识迁移'}},
    {id:'missing',kind:'knowledge',title:'chair',sourceBindingInvalid:true},
  ]};
  const {html} = await createReadingFeed(api,null,()=>boot).page();
  assert.ok(html.indexOf('什么是知识迁移') < html.indexOf('chair'));
  assert.match(html,/共同提到「知识迁移」/);
  assert.match(html,/学以致用 &lt;方法&gt;/);
  assert.match(html,/data-route="read\/valid"/);
  assert.doesNotMatch(html,/read\/missing|你关注的「AI」/);
});
