import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearchPage } from '../public/web/search-page.mjs';
import { notify } from '../public/web/ui.mjs';

const pageOf = (title, nextCursor = null) => ({
  results: [{ id: title, title, hash: 'hash-' + title }],
  diagnostics: { mode: 'keyword' },
  nextCursor,
});

async function harness(t, respond) {
  const requests = [];
  const mode = { value: 'semantic', options: ['keyword', 'semantic', 'hybrid'].map(value => ({ value })) };
  const cloud = { checked: false };
  const form = {
    elements: { mode, cloud, q: { value: '' } },
    requestSubmit() {
      return this.submit({ q: this.elements.q.value, cloud: cloud.checked ? 'on' : undefined });
    },
  };
  const paginationHTML = '<button class="text-button" data-more>加载下一页</button>';
  const more = { setAttribute() {}, removeAttribute() {}, remove() { results.innerHTML = results.innerHTML.replace(paginationHTML, ''); } };
  const results = {
    innerHTML: '',
    isConnected: true,
    inert: false,
    querySelector(selector) {
      assert.equal(selector, '[data-more]');
      return this.innerHTML.includes(paginationHTML) ? more : null;
    },
    insertAdjacentHTML(position, html) {
      assert.equal(position, 'beforeend');
      this.innerHTML += html;
    },
  };
  const browser = {
    sequence: 1, navigation: true, mounted: true, practiceId: '', version: 0, revision: 0,
    notes: [{ id: 'source', title: '合成原文', kind: 'source', hash:'source-hash' }, { id: 'note', title: '合成知识', kind: 'knowledge' }],
  };
  const toast = { textContent: '', hidden: true, classList: { toggle() {} } };
  const document = { querySelector: selector => ({
    '#parity-search': browser.mounted ? form : null,
    '#parity-results': results,
    '#toast': toast,
  })[selector] };
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
  t.after(() => {
    clearTimeout(notify.timer);
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  });
  const search = createSearchPage({
    api: { getContext: () => ({ version:browser.version, revision:browser.revision, practiceId:browser.practiceId }), get: path => {
      if (path === '/api/notes?view=versions') return { notes:browser.current ?? browser.notes };
      const url = new URL(path, 'http://localhost');
      assert.equal(url.pathname, '/api/search');
      const query = Object.fromEntries(url.searchParams);
      requests.push(query);
      return respond(query);
    } },
    getNotes: () => browser.notes,
    getSequence: () => browser.sequence,
    go: async route => {
      assert.equal(route, 'search');
      return browser.navigation;
    },
    submit: (boundForm, handler) => {
      assert.equal(boundForm, form);
      form.submit = handler;
    },
  });
  const page = await search.page();
  page.bind();
  return { search, page, form, mode, cloud, more, results, requests, browser, toast };
}

test('closing semantic consent disables both modes, resets the selection and submits locally', async t => {
  const h = await harness(t, () => pageOf('合成结果'));
  assert.match(h.page.html, /<option value="source" >合成原文<\/option>/);
  assert.doesNotMatch(h.page.html, /合成知识/);
  assert.deepEqual(h.mode.options.map(option => option.disabled), [false, true, true]);
  h.cloud.checked = true;
  h.cloud.onchange();
  assert.deepEqual(h.mode.options.map(option => option.disabled), [false, false, false]);
  h.mode.value = 'hybrid';
  await h.form.submit({ q: '合成查询', cloud: 'on', source: 'source' });
  h.cloud.checked = false;
  h.cloud.onchange();
  assert.equal(h.mode.value, 'keyword');
  assert.deepEqual(h.mode.options.map(option => option.disabled), [false, true, true]);
  await h.form.submit({ q: '合成查询', mode: 'hybrid', cloud: 'on', source: 'source' });
  assert.deepEqual(h.requests, [
    { q: '合成查询', mode: 'hybrid', privacy: 'cloud', limit: '20', source: 'source' },
    { q: '合成查询', mode: 'keyword', privacy: 'local', limit: '20', source: 'source' },
  ]);
});

test('a failed fresh search leaves the previous result page and its query and cursor available', async t => {
  const h = await harness(t, async ({ q, cursor }) => {
    if (q === '失效的检索') throw Error('合成错误');
    return cursor ? pageOf('第二页') : pageOf('第一页', 'fixed-cursor');
  });
  const filters = { q: '原查询', kind: 'knowledge', stage: 'candidate', topic: '主题', from: '2026-01-01', to: '2026-02-01' };
  await h.form.submit(filters);
  await assert.rejects(h.form.submit({ q: '失效的检索' }), /合成错误/);
  assert.match(h.results.innerHTML, /第一页/);
  assert.equal(h.results.inert, false);
  await h.more.onclick({ currentTarget: h.more });
  assert.deepEqual(h.requests.at(-1), { ...filters, mode: 'keyword', privacy: 'local', limit: '20', cursor: 'fixed-cursor' });
  assert.match(h.results.innerHTML, /第一页[\s\S]*第二页/);
  assert.doesNotMatch(h.results.innerHTML, /data-more/);
});

test('superseded queries and answers arriving after navigation cannot write results', async t => {
  const first = Promise.withResolvers(), departed = Promise.withResolvers();
  const h = await harness(t, ({ q }) => q === '旧查询' ? first.promise : q === '离开前' ? departed.promise : pageOf('新结果'));
  const older = h.form.submit({ q: '旧查询' });
  await h.form.submit({ q: '新查询' });
  first.resolve(pageOf('旧结果'));
  await older;
  assert.match(h.results.innerHTML, /新结果/);
  const beforeLeave = h.form.submit({ q: '离开前' });
  h.browser.sequence++;
  departed.resolve(pageOf('离开后的结果'));
  await beforeLeave;
  assert.match(h.results.innerHTML, /新结果/);
  assert.doesNotMatch(h.results.innerHTML, /旧结果|离开后的结果/);
});

test('previous results cannot start pagination while a new search is pending', async t => {
  const fresh = Promise.withResolvers();
  const h = await harness(t, ({ q, cursor }) => q === '新查询' ? fresh.promise : cursor ? pageOf('旧第二页') : pageOf('旧第一页', 'old-cursor'));
  await h.form.submit({ q: '旧查询' });
  const pending = h.form.submit({ q: '新查询' });
  assert.equal(h.results.inert, true);
  await h.more.onclick({ currentTarget: h.more });
  fresh.resolve(pageOf('新结果'));
  await pending;
  assert.equal(h.results.inert, false);
  assert.equal(h.requests.length, 2);
  assert.match(h.results.innerHTML, /新结果/);
  assert.doesNotMatch(h.results.innerHTML, /旧第一页|旧第二页/);
});

test('pagination failures notify only when their search still belongs to the visible page', async t => {
  for (const interruption of ['new search', 'navigation', 'no interruption']) {
    await t.test(interruption, async subtest => {
      const next = Promise.withResolvers();
      const h = await harness(subtest, ({ q, cursor }) => cursor ? next.promise : q === '新查询' ? pageOf('新结果') : pageOf('旧结果', 'cursor'));
      await h.form.submit({ q: '旧查询' });
      const pending = h.more.onclick({ currentTarget: h.more });
      if (interruption === 'new search') await h.form.submit({ q: '新查询' });
      if (interruption === 'navigation') h.browser.sequence++;
      next.reject(Error('合成分页失败'));
      await pending;
      assert.equal(h.toast.textContent, interruption === 'no interruption' ? '合成分页失败' : '');
      assert.equal(h.more.disabled, false);
    });
  }
});

test('a sidebar topic submits only after search navigation succeeds and the form is mounted', async t => {
  const h = await harness(t, async ({ q }) => pageOf(q));
  await h.search.openQuery('侧栏合成主题');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.form.elements.q.value, '侧栏合成主题');
  assert.deepEqual(h.requests, [{ q: '侧栏合成主题', mode: 'keyword', privacy: 'local', limit: '20' }]);
  h.browser.navigation = false;
  await h.search.openQuery('被拦住的主题');
  h.browser.navigation = true;
  h.browser.mounted = false;
  await h.search.openQuery('尚未挂载的主题');
  assert.equal(h.requests.length, 1);
});

async function returnFromReader(h, edit = () => {}) {
  h.results.onclick({target:{closest:selector => selector === '.result-title'}});
  h.browser.sequence += 2;
  h.results.innerHTML = '';
  h.form.elements.q.value = '';
  h.cloud.checked = false;
  h.mode.value = 'keyword';
  edit(h.browser);
  (await h.search.page()).bind();
}

test('阅读后可回到同一检索与翻页位置，不继承外发授权，也不重新请求语义检索', async t => {
  const h = await harness(t, ({cursor}) => cursor ? pageOf('第二页','next') : pageOf('第一页','cursor'));
  h.browser.current = [...h.browser.notes, ...pageOf('第一页').results, ...pageOf('第二页').results];
  h.cloud.checked = true;
  h.cloud.onchange();
  h.mode.value = 'semantic';
  h.form.elements.topic = {value:''};
  await h.form.submit({q:'合成关键词',topic:'测试'});
  await h.more.onclick({currentTarget:h.more});
  h.cloud.checked = false;
  h.cloud.onchange();
  assert.equal(h.more.disabled,true);
  await h.more.onclick({currentTarget:h.more});
  await returnFromReader(h);
  assert.equal(h.form.elements.q.value,'合成关键词');
  assert.equal(h.form.elements.topic.value,'测试');
  assert.match(h.results.innerHTML,/第一页[\s\S]*第二页/);
  assert.equal(h.cloud.checked,false);
  assert.equal(h.mode.value,'keyword');
  assert.equal(h.more.disabled,true);
  await h.more.onclick({currentTarget:h.more});
  assert.equal(h.requests.length,2);
  h.cloud.checked = true;
  h.cloud.onchange();
  assert.equal(h.more.disabled,true);
  h.mode.value = 'semantic';
  h.mode.onchange();
  assert.equal(h.more.disabled,false);
  h.cloud.checked = false;
  h.cloud.onchange();
  await h.form.submit({q:'改成关键词查找'});
  assert.equal(h.requests[2].privacy,'local');
  assert.equal(h.requests[2].mode,'keyword');
});

test('切换空间、进入引导、刷新资料或编辑删除后不显示先前的检索内容', async t => {
  const invalidations = {
    '切换空间': b=>b.version++,
    '进入练习': b=>{ b.practiceId='example'; },
    '本页写入': b=>b.revision++,
    '资料重载': b=>{ b.notes=[...b.notes]; },
    '其他窗口修改': b=>{ b.current=[{id:'旧标题', hash:'new'}]; },
    '其他窗口删除': b=>{ b.current=[]; },
  };
  for (const [name,edit] of Object.entries(invalidations)) {
    await t.test(name, async subtest => {
      const h=await harness(subtest,()=>pageOf('旧标题'));
      h.browser.current=pageOf('旧标题').results;
      await h.form.submit({q:'原来的问题'});
      await returnFromReader(h,edit);
      assert.equal(h.form.elements.q.value,'');
      assert.equal(h.results.innerHTML,'');
      assert.equal(h.requests.length,1);
    });
  }
});

test('结果用标题、章节与行号说明位置，用实际检索方式标明来源', async t => {
  const h = await harness(t, () => ({
    results:[
      { id:'a', title:'第一份', kind:'source', via:['keyword'], meta:{platform:'X 推荐'},
        location:{field:'title',type:'exact',path:'private-path',hash:'private-hash'} },
      { id:'b', title:'第二份', kind:'knowledge', via:['keyword','semantic'],
        location:{field:'body',type:'semantic',heading:'<核对步骤>',line:32,offset:7} },
    ],
  }));
  await h.form.submit({q:'核对'});
  assert.match(h.results.innerHTML,/原始资料 · X 推荐 · 标题匹配 · 本地文字/);
  assert.match(h.results.innerHTML,/知识 · 《&lt;核对步骤&gt;》 第 32 行附近 · 本地文字 \+ 语义/);
  assert.doesNotMatch(h.results.innerHTML,/private-path|private-hash|<核对步骤>|offset/);
});
