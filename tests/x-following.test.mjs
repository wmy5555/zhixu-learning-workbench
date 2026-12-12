import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createFollowingReader, parseFollowing } from '../src/x-following.mjs';

const origin = 'https://x.com/home';
const row = { url:'https://x.com/Example/status/123', publishedAt:'2026-01-01T02:00:00.000Z', body:'一条合成内容' };
test('仅接受正在关注、带有可信永久链接和时间的帖子，按帖子去重，保留媒体帖原文入口', () => {
  assert.throws(() => parseFollowing({ tab:'For you', rows:[row] }), { code:'X_TAB' });
  const items = parseFollowing({ tab:'正在关注', rows:[
    row, row, { ...row, url:'https://x.com.evil.test/Example/status/1' },
    { ...row, url:'https://x.com/Example/status/2', publishedAt:'' },
    { ...row, url:'https://x.com/Example/status/456', body:'', displayName:'示例', mediaKind:'quote', quoteText:'引用', likeCount:'3K' },
    { ...row, url:'https://x.com/Example/status/789', body:'🔎'.repeat(100) }
  ] });
  assert.deepEqual(items.map(i => i.id), ['123','456','789']);
  assert.equal(items[0].author, '@Example');
  assert.equal(items[1].title, '媒体帖');
  assert.equal(items[1].mediaKind, 'quote');
  assert.equal(items[1].displayName, '示例');
  assert.equal(items[1].quoteText, '引用');
  assert.equal(items[1].likeCount, '3K');
  assert.equal(items[2].title, '🔎'.repeat(66) + '…');
});

const posts = (start, count) => Array.from({ length: count }, (_, i) => ({ ...row, url: 'https://x.com/Example/status/' + (start + i) }));

test('X 原帖时间与图片嵌在链接内仍可读取，不需要图片地址', async () => {
  const name = { querySelector: () => ({ innerText: '测试用户' }) };
  const link = { href: row.url };
  const stamp = {
    dateTime: row.publishedAt,
    closest: selector => selector.includes('User-Name') ? name : selector.includes('role=') || selector === 'a' ? link : null,
  };
  const photo = { closest: () => link };
  const article = {
    getClientRects: () => [{}], closest: () => null,
    querySelector: selector => selector.includes('tweetPhoto') ? photo : null,
    querySelectorAll: selector => selector === 'time' ? [stamp] : [],
  };
  const context = {
    location: { href: origin },
    document: {
      querySelector: selector => selector.includes('Profile_Link') ? { pathname: '/Tester' } : { innerText: 'Following' },
      querySelectorAll: () => [article],
    },
  };
  const read = createFollowingReader({ openSession: async () => async (op, script) => {
    if (op !== 'eval') return {};
    if (script.includes('morePosts')) return { origin, result: { tab: 'Following', profile: '/Tester', rows: [], moved: false } };
    return { origin, result: await runInNewContext(script, context) };
  } });
  const result = await read();
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].displayName, '测试用户');
  assert.equal(result.items[0].mediaKind, 'image');
});

function fixture(pages, tab = 'For you') {
  const calls = [];
  const view = { profile: '/Current', tab, origin };
  const read = createFollowingReader({ openSession: async () => {
    let index = 0;
    return async (op, arg, url) => {
      calls.push(op === 'open' ? url : op);
      if (op !== 'eval') return {};
      if (arg.includes('chooseTab')) {
        view.tab = arg.includes('For you') ? 'For you' : 'Following';
        calls.push(view.tab);
        return { origin: view.origin, result: true };
      }
      const result = { profile: view.profile, tab: view.tab };
      if (arg.includes('visiblePosts')) {
        const scroll = arg.includes('morePosts');
        result.moved = !scroll || index + 1 < pages.length;
        if (scroll && result.moved) index++;
        result.rows = pages[index];
        result.tab = view.timeline ?? view.tab;
      }
      return { origin: view.origin, result };
    };
  } });
  return { read, calls, view };
}

test('X 翻页复用同一后台标签，保留未展示项，过滤相邻屏重复，到尾恢复推荐选项', async () => {
  const { read, calls } = fixture([posts(1, 7), posts(6, 8), posts(12, 10), posts(20, 5)]);
  const first = await read();
  const second = await read(first.nextCursor);
  assert.equal(first.items.length, 10);
  assert.equal(second.items.length, 10);
  assert.ok(second.nextCursor);
  assert.deepEqual(calls.filter(op => op === origin || op === 'done'), [origin]);
  const last = await read(second.nextCursor);
  assert.equal(last.nextCursor, '');
  assert.deepEqual([...first.items, ...second.items, ...last.items].map(item => item.id),
    Array.from({ length: 24 }, (_, i) => String(i + 1)));
  await read.close();
  assert.deepEqual(calls.filter(op => op !== 'eval'), [origin, 'wait', 'Following', 'wait', 'For you', 'done']);
});

test('X 空闲时归还标签，重新打开后从旧位置继续，不返回期间插入的新帖', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pages = [posts(1, 12), posts(10, 13)];
  const { read, calls } = fixture(pages, 'Following');
  const first = await read();
  t.mock.timers.tick(20_000);
  assert.equal(calls.at(-1), 'done');
  pages.unshift(posts(100, 5));
  const second = await read(first.nextCursor);
  assert.equal(second.items[0].id, '11');
  assert.equal(calls.filter(op => op === origin).length, 2);
  await read.close();
  assert.equal(calls.filter(op => op === 'done').length, 2);
  assert.ok(!calls.includes('For you'));
});

test('X 无法定位原帖、账号变化或游标异常时不从头循环', async () => {
  const { read, calls, view } = fixture([posts(1, 12)], 'Following');
  await assert.rejects(read('https://example.org/'), { code: 'X_CURSOR' });
  assert.deepEqual(calls, []);
  const first = await read();
  await read.close();
  const other = fixture([posts(20, 15)]);
  await assert.rejects(other.read(first.nextCursor), { code: 'X_CURSOR' });
  assert.equal(other.calls.at(-1), 'done');
  view.profile = '/Other';
  await assert.rejects(read(first.nextCursor), { code: 'X_ACCOUNT' });
  assert.equal(calls.at(-1), 'done');
});

test('推荐页和登录跳转不可读取，出错关闭自己的会话，空白不冒充成功', async () => {
  const bad = fixture([posts(1, 20)]);
  bad.view.timeline = '为你推荐';
  await assert.rejects(bad.read(), { code: 'X_TAB' });
  assert.deepEqual(bad.calls.slice(-2), ['For you', 'done']);
  const login = fixture([posts(1, 5)]);
  login.view.origin = 'https://x.com/i/flow/login';
  await assert.rejects(login.read(), { code: 'X_PAGE' });
  assert.equal(login.calls.at(-1), 'done');
  await assert.rejects(fixture([[]]).read(), { code: 'X_EMPTY' });
});
