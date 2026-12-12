import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { createAihotReader } from '../src/aihot-feed.mjs';

function story(id, original = 'https://example.org/report') {
  return {
    id, selected: true, title: '测试标题', summary: '测试摘要', source: { name: '测试刊物' },
    links: { aihot: 'https://aihot.news/items/' + id, original },
    publishedAt: '2026-01-01T10:30:00+08:00', reason: '测试理由',
  };
}
function page(items) {
  return { schemaVersion: 1, query: { mode: 'selected' }, items };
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
  assert.deepEqual(a.map(item => item.id), ['1', '2']);
  assert.deepEqual(a[0], {
    id: '1', title: '测试标题', body: '测试摘要', author: '测试刊物', reason: '测试理由',
    publishedAt: '2026-01-01T02:30:00.000Z', sourceUrl: 'https://aihot.news/items/1', url: 'https://example.org/report',
  });
  a[0].title = '外部改动';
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
  const result = await read();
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
  assert.deepEqual(await request(response(page([]))), []);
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
  assert.equal((await read())[0].id, 'new');
  assert.equal(requests, 2);
});
