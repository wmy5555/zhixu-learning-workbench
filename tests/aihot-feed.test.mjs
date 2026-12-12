import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { createAihotReader } from '../src/aihot-feed.mjs';

function story(id, original = 'https://example.org/report') {
  return {
    id, selected: true, title: '测试标题', summary: '测试摘要', source: { name: '测试刊物' },
    links: { aihot: 'https://aihot.news/items/' + id, original },
    publishedAt: '2026-01-01T10:30:00+08:00', reason: '测试理由',
    originalTitle: 'Sample headline', category: 'ai-products', score: 80, discoveredAt: '2026-01-01T11:00:00+08:00',
  };
}
function page(items, nextCursor = null) {
  return { schemaVersion: 1, query: { mode: 'selected' }, items, page: { count: items.length, hasMore: !!nextCursor, nextCursor } };
}
function response(data, status = 200, extra = {}) {
  return {
    status, body: gzipSync(JSON.stringify(data)),
    headers: new Headers({ 'content-type': 'application/json', 'content-encoding': 'gzip', ...extra }),
  };
}
const resolve = async url => ({ url: new URL(url) });

test('AIHOT 请求只发给固定地址，保留来源，合并重复和并发，用 ETag 续期', async () => {
  let clock = 0, requests = 0;
  const request = async (target, options, maxBytes) => {
    requests++;
    assert.equal(target.url.href, 'https://aihot.news/api/v1/items?mode=selected&limit=30');
    assert.equal(options.method, 'GET');
    assert.equal(options.body, undefined);
    assert.equal(options.headers['accept-encoding'], 'gzip');
    assert.ok(options.signal instanceof AbortSignal && maxBytes < 1_000_000);
    if (requests === 1) {
      assert.equal(options.headers['if-none-match'], undefined);
      return response(page([story('1'), story('1'), story('2')]), 200, { etag: '"one"', 'cache-control': 's-maxage=90' });
    }
    assert.equal(options.headers['if-none-match'], '"one"');
    return response(null, 304);
  };
  const read = createAihotReader({ request, resolve, now: () => clock });
  const [a, b] = await Promise.all([read(), read()]);
  assert.deepEqual(a.items.map(item => item.id), ['1', '2']);
  assert.equal(a.nextCursor, '');
  assert.deepEqual(a.items[0], {
    id: '1', title: '测试标题', body: '测试摘要', author: '测试刊物', reason: '测试理由',
    publishedAt: '2026-01-01T02:30:00.000Z', sourceUrl: 'https://aihot.news/items/1', url: 'https://example.org/report',
    originalTitle: 'Sample headline', category: 'ai-products', score: 80, discoveredAt: '2026-01-01T03:00:00.000Z',
  });
  a.items[0].title = '外部改动';
  clock += 89_000;
  assert.deepEqual(await read(), b);
  assert.equal(requests, 1);
  clock += 1_000;
  assert.deepEqual(await read(), b);
  assert.equal(requests, 2);
});

test('AIHOT 跳过伪造来源，不展示不安全链接，不虚构发布时间', async () => {
  const unsafe = ['http://example.org', 'javascript:alert(1)', 'https://127.0.0.1/', 'https://abc@example.org', 'https://site.local'];
  const items = unsafe.map((u, i) => ({ ...story(String(i), u), publishedAt: null }));
  items.push({ ...story('3a'), selected: false }, story('../path'), { ...story('4a'), links: { aihot: 'https://example.org/' } }, null);
  const read = createAihotReader({ resolve, request: async () => response(page(items)) });
  const { items: result } = await read();
  assert.equal(result.length, unsafe.length);
  assert.ok(result.every(item => item.url === item.sourceUrl && item.publishedAt === ''));
});

test('AIHOT 拒绝跳转、解压超限、错误响应及结构变化，合法空列表可显示', async () => {
  const request = async reply => createAihotReader({ resolve, request: async () => reply })();
  await assert.rejects(request(response(null, 302, { location: 'http://127.0.0.1/' })), { code: 'AIHOT_RESPONSE' });
  await assert.rejects(request(response(page([]), 304)), { code: 'AIHOT_RESPONSE' });
  for (const bad of [{}, page([null]), page([{ ...story('3'), summary: 'a'.repeat(600_000) }])]) {
    await assert.rejects(request(response(bad)), { code: 'AIHOT_FORMAT' });
  }
  assert.deepEqual(await request(response(page([]))), { items: [], nextCursor: '' });
  await assert.rejects(createAihotReader({ resolve: async () => { throw new Error('private details'); } })(), {
    code: 'AIHOT_NETWORK', message: '连接 AIHOT 失败，请检查网络后重试。',
  });
});

test('AIHOT 限流期间不反复请求，等待 Retry-After 后可以更新', async () => {
  let clock = 0, requests = 0;
  const read = createAihotReader({
    resolve, now: () => clock,
    request: async () => ++requests === 1 ? response({}, 429, { 'retry-after': '120' }) : response(page([story('new')])),
  });
  await assert.rejects(read(), { code: 'AIHOT_RATE_LIMIT' });
  clock += 119_000;
  await assert.rejects(read(), { code: 'AIHOT_RATE_LIMIT' });
  assert.equal(requests, 1);
  clock += 1_000;
  assert.equal((await read()).items[0].id, 'new');
  assert.equal(requests, 2);
});

test('AIHOT 续页与首屏按游标隔离缓存、并发和 ETag，保留站点顺序直到末页', async () => {
  let clock = 0;
  const cursor = 'it3.test-PAGE_two';
  const calls = [];
  const read = createAihotReader({
    resolve, now: () => clock,
    request: async ({ url }, { headers }) => {
      const token = url.searchParams.get('cursor');
      calls.push([token, headers['if-none-match']]);
      if (clock > 0) return response(null, 304);
      if (!token) return response(page([{ ...story('new'), score: 0 }, story('middle')], cursor), 200, { etag: '"new"' });
      return response(page([{ ...story('old'), score: null, originalTitle: null, category: null }]), 200, { etag: '"old"' });
    },
  });
  const first = await read();
  assert.equal(first.nextCursor, cursor);
  assert.deepEqual(first.items.map(item => item.score), [0, 80]);
  const [end, duplicate, head] = await Promise.all([read(first.nextCursor), read(first.nextCursor), read()]);
  assert.deepEqual(head, first);
  assert.deepEqual(duplicate, end);
  assert.equal(end.nextCursor, '');
  assert.equal(end.items[0].id, 'old');
  assert.equal(end.items[0].score, null);
  assert.equal(end.items[0].category, '');
  assert.equal(end.items[0].originalTitle, '');
  clock = 60_000;
  assert.deepEqual(await read(cursor), end);
  assert.deepEqual(await read(), first);
  assert.deepEqual(calls, [[null, undefined], [cursor, undefined], [cursor, '"old"'], [null, '"new"']]);
});

test('AIHOT 拒绝不安全游标、过期游标和不前进的翻页结果', async () => {
  let sent = 0;
  const read = createAihotReader({ resolve, request: async () => { sent++; return response({}, 400); } });
  for (const value of [null, ['x'], 7, 'a'.repeat(513), 'it3.test&mode=all', 'https://example.org/', '私密资料']) {
    await assert.rejects(read(value), { code: 'AIHOT_CURSOR' });
  }
  assert.equal(sent, 0);
  await assert.rejects(read('it3.expired'), { code: 'AIHOT_CURSOR' });
  assert.equal(sent, 1);
  for (const bad of [page([story('1')], 'it3.loop'), page([story('2')], '&token'), page([], 'it3.stall')]) {
    const reader = createAihotReader({ resolve, request: async () => response(bad) });
    await assert.rejects(reader('it3.loop'), { code: 'AIHOT_FORMAT' });
  }
});
