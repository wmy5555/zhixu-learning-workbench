import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { notify } from '../public/web/ui.mjs';
import { createReadingFeed, readingFeedPage } from '../public/web/reading-feed.mjs';

const snapshot = (...items) => ({ items, sources:{ aihot:{}, x:{} } });
const news = { id:'a1', source:'aihot', title:'示例标题', url:'https://example.org/info', reason:'推荐缘由' };
const post = { id:'x1', source:'x', body:'合成帖子', title:'合成…', author:'作者', url:'https://example.org/post' };

async function mount(t, data, request) {
  const list = { innerHTML:'', appends:0, insertAdjacentHTML(position, html) {
    assert.equal(position, 'beforeend');
    this.innerHTML += html;
    this.appends++;
  }};
  const tail = { isConnected:true }, status = {}, header = { setAttribute(){} }, note = {};
  const root = {
    isConnected:true,
    get innerHTML(){ return status.innerHTML + list.innerHTML + tail.innerHTML; },
    querySelector(selector) {
      return ({'[data-feed="refresh"]':header, '.feed-status':status, '.feed-list':list, '.feed-tail':tail, '.feed-note':note})[selector];
    },
    querySelectorAll(selector) {
      if (selector !== 'article[data-id]') return [];
      return Array.from(list.innerHTML.matchAll(/<article\b[^>]*data-id="([^"]+)"[\s\S]*?<\/article>/g), ([markup,id]) => ({
        dataset:{id}, set outerHTML(html){list.innerHTML=list.innerHTML.replace(markup,html);},
        remove(){list.innerHTML=list.innerHTML.replace(markup,'');}, querySelector(){},
      }));
    },
  };
  const toast = { classList:{toggle(){}} };
  const original = globalThis.document;
  const previous = globalThis.IntersectionObserver;
  let nearEnd, visibility, onPage;
  const previousWindow = globalThis.window;
  globalThis.window = { addEventListener:(_,fn) => { onPage = fn; }, removeEventListener(){} };
  globalThis.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(target){ nearEnd = () => this.callback([{isIntersecting:true, target}]); }
    disconnect(){ nearEnd = () => {}; }
  };
  globalThis.document = {
    querySelector:selector => selector === '#toast' ? toast : root,
    removeEventListener(){},
    addEventListener:(event, fn) => { if(event === 'visibilitychange') visibility=fn; },
  };
  t.after(() => {
    clearTimeout(notify.timer);
    if (previousWindow) globalThis.window = previousWindow;
    else delete globalThis.window;
    if (previous) globalThis.IntersectionObserver = previous;
    else delete globalThis.IntersectionObserver;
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
  async function visit(){
    const page = await feed.page();
    list.innerHTML = page.html.match(/<div class="feed-list">([\s\S]*?)<\/div>\s*<div class="feed-tail"/)[1];
    page.bind();
  }
  await visit();
  function click(action, id) {
    const button = { dataset:{feed:action}, closest:() => ({dataset:{id}}) };
    return root.onclick({target:{closest:() => button}});
  }
  return { root, list, click, requests, visit, nearEnd:()=>nearEnd(), leave:()=>{root.isConnected=false;onPage();}, visibility:()=>visibility(), bootUpdates:() => bootUpdates };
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

function existing(cursor) { return { cursor, hasMore:true, lastSuccessAt:new Date().toISOString() }; }
const rows = n => Array.from({ length:n }, (_, i) => ({...post, id:'x' + i, body:'第' + i + '条'}));

test('连续追加本地内容，保留已读位置，切换来源不循环也不强制更新', async t => {
  const data = snapshot(news, ...rows(26));
  const {root, list, click, requests, nearEnd, visit} = await mount(t, data, () => { throw Error('请先登录 X'); });
  click('x');
  assert.doesNotMatch(root.innerHTML, /示例标题|第12条/);
  assert.match(root.innerHTML, /第11条/);
  const prefix = list.innerHTML;
  nearEnd();
  assert.ok(list.innerHTML.startsWith(prefix));
  assert.match(root.innerHTML, /第23条/);
  assert.doesNotMatch(root.innerHTML, /第24条/);
  const old = list.innerHTML;
  click('all');
  click('x');
  assert.equal(list.innerHTML,old);
  await visit();
  assert.equal(list.innerHTML, old);
  click('more');
  assert.match(root.innerHTML, /第25条/);
  assert.match(root.innerHTML, /最后一条/);
  assert.doesNotMatch(root.innerHTML, /加载更多|换一批/);
  nearEnd();
  assert.equal((list.innerHTML.match(/<article/g) || []).length, 26);
  assert.deepEqual(requests, []);
  click('refresh');
  await setImmediate();
  assert.match(root.innerHTML, /请先登录 X/);
  assert.match(root.innerHTML, /第0条/);
  assert.deepEqual(requests, [['/api/reading-feed/refresh', { source:'x' }]]);
});

test('接近尾部才读取已启用的来源，游标串行推进，去重后保留日期分组和原列表', async t => {
  const data = snapshot({ ...news, discoveredAt:'2026-11-08T06:00:00Z', publishedAt:'2026-10-31T06:00:00Z' });
  data.sources.aihot = existing('first');
  const wait = Promise.withResolvers();
  const { root, list, requests, nearEnd, click, visibility } = await mount(t, data, () => wait.promise);
  const first = list.innerHTML;
  assert.match(first, /11月[78]日/);
  assert.doesNotMatch(first, /10月/);
  document.hidden = true;
  nearEnd();
  assert.deepEqual(requests, []);
  document.hidden = false;
  visibility();
  nearEnd();
  nearEnd();
  click('more');
  assert.deepEqual(requests, [['/api/reading-feed/more', {source:'aihot', cursor:'first'}]]);
  const late = { ...news, id:'a2', title:'第二条', publishedAt:'2026-11-07T06:00:00Z' };
  wait.resolve({ sources:{aihot:{...existing('second'), hasMore:false}}, items:[news, late, late] });
  await setImmediate();
  assert.ok(list.innerHTML.startsWith(first));
  assert.equal(list.appends, 1);
  assert.equal((list.innerHTML.match(/class="feed-day"/g) || []).length, 2);
  assert.equal((list.innerHTML.match(/第二条/g) || []).length, 1);
  assert.match(root.innerHTML, /最后一条/);
  nearEnd();
  assert.equal(requests.length, 1);
});

test('合并两路翻页以时间排序，只追加新节点，离开页面后停止触发', async t => {
  const data = snapshot(news,post);
  data.sources = {aihot:existing('story'),x:existing('post')};
  const slow = Promise.withResolvers();
  const recent = {...post, id:'x-recent', body:'较新的帖子', publishedAt:'2026-11-10T12:00:00Z'};
  const older = {...news, id:'a-old', title:'较早的新闻', discoveredAt:'2026-11-08T11:00:00Z'};
  const {list,requests,nearEnd,leave,visit,click} = await mount(t, data, ({source}) => source === 'x'
    ? slow.promise : {sources:{aihot:existing('next-story')},items:[older]});
  const before = list.innerHTML;
  nearEnd();
  await setImmediate();
  assert.equal(list.innerHTML, before);
  slow.resolve({sources:{x:existing('next-post')},items:[recent]});
  await setImmediate();
  assert.ok(list.innerHTML.startsWith(before));
  assert.equal(list.appends,1);
  assert.ok(list.innerHTML.indexOf('较新的帖子') < list.innerHTML.indexOf('较早的新闻'));
  const rendered = list.innerHTML;
  data.items.push(recent,older);
  await visit();
  assert.equal(list.innerHTML,rendered);
  leave();
  nearEnd();
  click('more');
  assert.equal(requests.length,2);
});

test('单个来源失败不吞掉另一个来源，手动重试，过期游标要求更新', async t => {
  const data = snapshot(news, post);
  data.sources = { aihot:existing('a'), x:existing('b') };
  let attempts = 0;
  const { root, click, requests, nearEnd } = await mount(t, data, ({source}) => {
    if (source === 'aihot') return { sources:{aihot:{...existing('end'), hasMore:false}}, items:[{...news,id:'a2',title:'后续内容'}] };
    if (!attempts++) throw Error('暂时无法获取');
    throw Object.assign(Error('stale'), { code:'FEED_CURSOR' });
  });
  nearEnd();
  await setImmediate();
  assert.match(root.innerHTML, /后续内容/);
  assert.match(root.innerHTML, /重试加载/);
  nearEnd();
  assert.equal(requests.length, 2);
  click('more');
  await setImmediate();
  assert.equal(requests.length, 3);
  assert.match(root.innerHTML, /请点更新/);
  assert.doesNotMatch(root.innerHTML, /data-feed="more"/);
  assert.match(root.innerHTML, /合成帖子/);
});

test('空页不会自动消耗后续页，手动可继续新游标，切换来源时晚到的响应不会插入当前列表', async t => {
  const data = snapshot(post, news);
  data.sources.x = existing('a');
  const wait = Promise.withResolvers();
  const { root, click, nearEnd, requests } = await mount(t, data, ({cursor}) =>
    cursor === 'a' ? { sources:{x:existing('b')}, items:[] } : wait.promise);
  nearEnd();
  await setImmediate();
  nearEnd();
  assert.equal(requests.length, 1);
  click('more');
  assert.equal(requests[1][1].cursor,'b');
  click('aihot');
  wait.resolve({ sources:{x:{...existing('end'),hasMore:false}}, items:[{...post,id:'x3',body:'晚到的回复'}] });
  await setImmediate();
  assert.doesNotMatch(root.innerHTML,/晚到的回复/);
  click('x');
  assert.match(root.innerHTML,/晚到的回复/);
});

test('展开长帖后追加和返回仍保留正文，隐藏仅移除该项', async t => {
  const data = snapshot({...post, id:'long', body:'正文'.repeat(300) + '最后的内容'}, ...rows(15));
  const {list, click, visit, requests} = await mount(t, data, () => ({ok:true}));
  assert.doesNotMatch(list.innerHTML, /最后的内容/);
  click('expand', 'long');
  assert.match(list.innerHTML, /最后的内容/);
  click('more');
  await visit();
  assert.match(list.innerHTML, /最后的内容/);
  await click('hide', 'long');
  assert.doesNotMatch(list.innerHTML, /最后的内容/);
  assert.match(list.innerHTML, /第14条/);
  assert.deepEqual(requests, [['/api/reading-feed/hide',{id:'long'}]]);
});

test('底部重试已失效的游标只更新对应来源，不启动其他未启用来源', async t => {
  const data = snapshot(news);
  data.sources.aihot = existing('a');
  const {click, nearEnd, requests, root} = await mount(t, data, ({cursor}) => {
    if (cursor) throw Object.assign(Error('expired'),{code:'FEED_CURSOR'});
    return snapshot(news);
  });
  nearEnd();
  await setImmediate();
  assert.match(root.innerHTML,/重试更新/);
  click('retry');
  await setImmediate();
  assert.deepEqual(requests, [
    ['/api/reading-feed/more',{source:'aihot',cursor:'a'}],
    ['/api/reading-feed/refresh',{source:'aihot'}],
  ]);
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
  assert.match(root.innerHTML, /X 为你推荐 更新中/);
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


test('进入长列表前先等待样式可用，避免从阅读返回时高度不足导致滚动位置被截断', async t => {
  const before = globalThis.document;
  t.after(()=>{ if (before) globalThis.document=before; else delete globalThis.document; });
  const added=[];
  globalThis.document={ createElement:()=>({}), head:{append:element=>added.push(element)} };
  const api = {getContext:()=>({}), get:async()=>snapshot(...rows(80))};
  let mounted = false;
  const first = readingFeedPage(api).then(page=>{mounted=true;return page;});
  await setImmediate();
  assert.equal(added.length,1);
  assert.equal(added[0].rel,'stylesheet');
  assert.equal(mounted,false);
  added[0].onload();
  assert.match((await first).html,/feed-item/);
  await readingFeedPage(api);
  assert.equal(added.length,1);
});

test('原站评分、作者、引用和互动内容只显示真实的安全文本', async () => {
  const api={ getContext:()=>({}), get:async()=>snapshot(
    {...news,score:0,category:'ai-products',reason:'一个理由'},
    {...post,displayName:'测试人物',mediaKind:'quote',quoteText:'<img onerror=1>',replyCount:'<input>',repostCount:'4',likeCount:'13'}
  )};
  const {html}=await createReadingFeed(api).page();
  assert.match(html,/产品/);
  assert.match(html,/AI 评分 <b>0<\/b>/);
  assert.match(html,/测试人物/);
  assert.match(html,/&lt;img onerror=1&gt;/);
  assert.match(html,/&lt;input&gt; 回复/);
  assert.doesNotMatch(html,/<img|<input/);
});

test('长帖子按首屏分批排版，继续加载和切回来源都保持已读前缀',async t=>{
  const posts=rows(17).map(item=>({...item,body:item.body+'𠮷'.repeat(430)}));
  const {list,nearEnd,click,requests}=await mount(t,snapshot(...posts));
  click('x');
  const count=()=>list.innerHTML.match(/<article\b/g)?.length;
  assert.equal(count(),4);
  assert.match(list.innerHTML,/𠮷…/u);
  assert.doesNotMatch(list.innerHTML,/[\ud800-\udfff]/u);
  const first=list.innerHTML;
  nearEnd();
  assert.ok(list.innerHTML.startsWith(first));
  assert.equal(count(),8);
  const read=list.innerHTML;
  click('all');click('x');
  assert.equal(list.innerHTML,read);
  nearEnd();nearEnd();nearEnd();
  assert.equal(count(),17);
  assert.deepEqual(requests,[]);
});

test('迟到的动态请求不能覆盖再次进入页面时收到的新帖子',async()=>{
  const slow=Promise.withResolvers();
  let reads=0;
  const api={getContext:()=>({}),get:()=>++reads===1?slow.promise:snapshot({...news,id:'new',title:'新帖'})};
  const feed=createReadingFeed(api,()=>{});
  const earlier=feed.page();
  const current=await feed.page();
  assert.match(current.html,/新帖/);
  slow.resolve(snapshot({...news,id:'old',title:'旧帖'}));
  assert.equal((await earlier).html,'');
});
