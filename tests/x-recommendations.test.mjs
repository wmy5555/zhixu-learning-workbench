import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createRecommendationsReader, parseRecommendations } from '../src/x-recommendations.mjs';
import { getFeedMedia } from '../src/feed-media.mjs';

const origin = 'https://x.com/home';
const row = { url:'https://x.com/Example/status/123', publishedAt:'2026-01-01T02:00:00.000Z', body:'一条合成内容' };
const avatarUrl = 'https://pbs.twimg.com/profile_images/123/avatar_normal.jpg';
test('仅接受为你推荐、带有可信永久链接和时间的帖子，按帖子去重，保留媒体帖原文入口', () => {
  assert.throws(() => parseRecommendations({ tab:'Following', rows:[row] }), { code:'X_TAB' });
  const items = parseRecommendations({ tab:'为你推荐', rows:[
    row, row, { ...row, url:'https://x.com.evil.test/Example/status/1' },
    { ...row, url:'https://x.com/Example/status/2', publishedAt:'' },
    { ...row, url:'https://x.com/Example/status/456', body:'', displayName:'示例', mediaKind:'quote', quoteText:'引用', likeCount:'3K' },
    { ...row, url:'https://x.com/Example/status/789', body:'🔎'.repeat(100) }
  ] });
  assert.deepEqual(items.map(i => i.id), ['123','456','789']);
  assert.equal(items[0].author, '@Example');
  assert.equal(items[0].avatarUrl, '');
  assert.equal(items[0].verified, false);
  assert.equal(items[0].viewCount, '');
  assert.equal(items[1].title, '媒体帖');
  assert.equal(items[1].mediaKind, 'quote');
  assert.equal(items[1].displayName, '示例');
  assert.equal(items[1].quoteText, '引用');
  assert.equal(items[1].likeCount, '3K');
  assert.equal(items[2].title, '🔎'.repeat(66) + '…');
});

const posts = (start, count) => Array.from({ length: count }, (_, i) => ({ ...row, url: 'https://x.com/Example/status/' + (start + i) }));

test('推荐页只读主作者头像、认证和浏览量，保留转帖、图片与视频海报，排除隐藏媒体和 blob', async () => {
  const visible = { getClientRects: () => [{}] };
  const name = { querySelector: selector => selector.includes('icon-verified') ? visible : { innerText: '测试用户' } };
  const link = { href: row.url };
  const stamp = {
    dateTime: row.publishedAt,
    closest: selector => selector.includes('User-Name') ? name : selector.includes('role=') || selector === 'a' ? link : null,
  };
  const photo = { currentSrc: 'https://pbs.twimg.com/media/test?format=jpg&name=medium', alt: '示例图片', tagName: 'IMG',
    closest: () => null, getClientRects: () => [{}] };
  const video = { ...photo, tagName: 'VIDEO', alt: '示例视频', currentSrc: 'blob:https://x.com/test', poster: 'https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/v.jpg' };
  const hidden = { ...photo, currentSrc: 'https://pbs.twimg.com/media/other.jpg', getClientRects: () => [] };
  const avatars = ['Quoted', 'Example'].map(handle => ({
    ...visible, closest: selector => selector === 'a' ? { href: 'https://x.com/' + handle } : null,
    currentSrc: handle === 'Quoted' ? avatarUrl.replace('123','456') : avatarUrl,
  }));
  const analytics = [
    { ...visible, href: 'https://x.com/Quoted/status/456/analytics', innerText: '2M' },
    { ...visible, href: row.url + '/analytics', innerText: '8.2万' },
  ];
  const article = {
    getClientRects: () => [{}], closest: () => null,
    querySelector: selector => selector.includes('socialContext') ? { innerText: '某位用户 已转帖' } : null,
    querySelectorAll: selector => selector === 'time' ? [stamp] : selector.includes('tweetPhoto') ? [photo, hidden, video] :
      selector.includes('UserAvatar-Container') ? avatars : selector.includes('analytics') ? analytics : [],
  };
  const context = {
    URL, location: { href: origin },
    document: {
      querySelector: selector => selector.includes('Profile_Link') ? { pathname: '/Tester' } : { innerText: 'For you' },
      querySelectorAll: () => [article],
    },
  };
  const read = createRecommendationsReader({ openSession: async () => async (op, script) => {
    if (op !== 'eval') return {};
    if (script.includes('morePosts')) return { origin, result: { tab: 'For you', profile: '/Tester', rows: [], moved: false } };
    return { origin, result: await runInNewContext(script, context) };
  } });
  const result = await read();
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].displayName, '测试用户');
  assert.equal(result.items[0].verified, true);
  assert.equal(result.items[0].avatarUrl, avatarUrl);
  assert.equal(result.items[0].viewCount, '8.2万');
  assert.equal(result.items[0].mediaKind, 'video');
  assert.equal(result.items[0].repostedBy, '某位用户 已转帖');
  assert.deepEqual(result.items[0].media, [
    { type: 'image', url: photo.currentSrc, poster: '', alt: '示例图片' },
    { type: 'video', url: '', poster: video.poster, alt: '示例视频' },
  ]);
  const quotedName = {
    querySelector: () => ({ innerText: '被引用者' }),
    querySelectorAll: () => [{ ...visible, innerText: '@Quoted' }],
  };
  const quote = { querySelector: sel => sel.includes('User-Name') ? quotedName : { innerText: '引用正文' } };
  article.querySelector = sel => sel.includes('nestedQuotePreview') ? quote : null;
  avatars.pop();
  const [quoted] = (await read()).items;
  assert.deepEqual([quoted.avatarUrl, quoted.quoteAuthor, quoted.quoteDisplayName, quoted.quoteText], ['', '@Quoted', '被引用者', '引用正文']);
});

test('X 头像仅取已验证的公开头像，不能借该入口获取正文图片或签名地址', async () => {
  const targets = [];
  const deps = {
    resolve: async url => { targets.push(url); return url; },
    request: async (url, { headers }, max) => {
      assert.deepEqual(Object.keys(headers), ['accept']);
      assert.equal(max, 512 * 1024);
      return { status: 200, headers: new Headers({ 'content-type': 'image/jpeg' }), body: Buffer.from('demo') };
    },
  };
  const wrong = ['https://pbs.twimg.com/media/item.jpg', 'https://pbs.twimg.com.evil.test/profile_images/123/a.jpg',
    avatarUrl + '?token=private', avatarUrl.replace('123/', '123/../'), avatarUrl.replace('.jpg','.svg'), 'http://127.0.0.1'];
  for (const url of wrong) {
    await assert.rejects(getFeedMedia({ type:'avatar', url }, 'avatar', null, deps), { code:'MEDIA_UNAVAILABLE' });
  }
  await assert.rejects(getFeedMedia({ type:'image', url:avatarUrl }, 'image', null, deps), { code:'MEDIA_UNAVAILABLE' });
  assert.deepEqual(targets, []);
  const result = await getFeedMedia({ type:'avatar', url:avatarUrl }, 'avatar', null, deps);
  assert.deepEqual(targets, [avatarUrl]);
  assert.equal(result.headers['Content-Type'], 'image/jpeg');
  const [post] = parseRecommendations({ tab:'For you', rows:[
    { ...row, avatarUrl:wrong[0], verified:'false', viewCount:'最近查看', quoteAuthor:'@random', quoteDisplayName:'其他人' },
  ] });
  assert.deepEqual([post.avatarUrl,post.verified,post.viewCount,post.quoteAuthor,post.quoteDisplayName], ['',false,'','','']);
});

test('推荐媒体只接受限定公开图片和 MP4 直链，每条最多四份，拒绝签名、凭据和跨域地址', () => {
  const rows = posts(1, 4);
  const photo = 'https://pbs.twimg.com/media/demo.jpg';
  const clip = 'https://video.twimg.com/ext_tw_video/123/pu/vid/avc1/480x360/demo.mp4?tag=12';
  rows[0].media = Array.from({ length: 5 }, (_, i) => ({ type: 'image', url: photo.replace('demo', 'sample' + i) }));
  rows[1].media = [photo + '?token=private', 'https://pbs.twimg.com.evil.test/media/1.jpg',
    'https://bad@pbs.twimg.com/media/demo.jpg', 'https://pbs.twimg.com/profile_images/1.jpg'].map(url => ({ type: 'image', url }));
  rows[2].media = [clip, clip + '&signature=private', clip.replace('.mp4', '.m3u8'), 'blob:https://x.com/test']
    .map(url => ({ type: 'video', url, poster: photo + '?sig=private' }));
  rows[3].media = [{ type: 'video', url: 'https://pbs.twimg.com/media/test.mp4' }];
  const cards = parseRecommendations({ tab: 'For you', rows });
  assert.equal(cards[0].media.length, 4);
  assert.deepEqual(cards[1].media, []);
  assert.deepEqual(cards[2].media.map(m => m.url), [clip, '', '', '']);
  assert.ok(cards[2].media.every(m => !m.poster));
  assert.equal(cards[3].media[0].url, '');
});

function fixture(pages, tab = 'Following') {
  const calls = [];
  const view = { profile: '/Current', tab, origin };
  const read = createRecommendationsReader({ openSession: async () => {
    let index = 0;
    return async (op, arg, url) => {
      calls.push(op === 'open' ? url : op);
      if (op !== 'eval') return {};
      if (arg.includes('chooseTab')) {
        view.tab = arg.includes('Following') ? 'Following' : 'For you';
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

test('X 翻页复用同一后台标签，保留未展示项，过滤相邻屏重复，到尾恢复关注选项', async () => {
  const overlap = posts(6, 8);
  overlap[0].avatarUrl = avatarUrl;
  const { read, calls } = fixture([posts(1, 7), overlap, posts(12, 10), posts(20, 5)]);
  const first = await read();
  assert.equal(first.items[5].avatarUrl, avatarUrl);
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
  assert.deepEqual(calls.filter(op => op !== 'eval'), [origin, 'wait', 'For you', 'wait', 'Following', 'done']);
});

test('X 空闲时归还标签，重新打开后允许推荐流重排和新帖插入，跳过最近已展示内容', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pages = [posts(1, 12), posts(10, 13)];
  const { read, calls } = fixture(pages, 'For you');
  const first = await read();
  assert.match(first.nextCursor, /^x2\./);
  t.mock.timers.tick(20_000);
  assert.equal(calls.at(-1), 'done');
  pages.splice(0, pages.length, [...posts(100, 5), ...posts(2, 8).reverse()], posts(11, 15));
  const second = await read(first.nextCursor);
  assert.deepEqual(second.items.map(item => item.id), ['100','101','102','103','104','11','12','13','14','15']);
  assert.equal(calls.filter(op => op === origin).length, 2);
  await read.close();
  assert.equal(calls.filter(op => op === 'done').length, 2);
  assert.ok(!calls.includes('Following'));
});

test('X 不接受旧关注流游标、账号变化或伪造请求，同账号重启后按已读记录去重', async () => {
  const { read, calls, view } = fixture([posts(1, 12)], 'For you');
  await assert.rejects(read('https://example.org/'), { code: 'X_CURSOR' });
  await assert.rejects(read('x1.' + 'a'.repeat(16) + '.123'), { code: 'X_CURSOR' });
  assert.deepEqual(calls, []);
  const first = await read();
  await read.close();
  const other = fixture([posts(1, 10)]);
  assert.deepEqual(await other.read(first.nextCursor), { items: [], nextCursor: '' });
  assert.equal(other.calls.at(-1), 'done');
  view.profile = '/Other';
  await assert.rejects(read(first.nextCursor), { code: 'X_ACCOUNT' });
  assert.equal(calls.at(-1), 'done');
});

test('关注页和登录跳转不可读取，出错关闭自己的会话，空白不冒充成功', async () => {
  const bad = fixture([posts(1, 20)]);
  bad.view.timeline = '正在关注';
  await assert.rejects(bad.read(), { code: 'X_TAB' });
  assert.deepEqual(bad.calls.slice(-2), ['Following', 'done']);
  const login = fixture([posts(1, 5)]);
  login.view.origin = 'https://x.com/i/flow/login';
  await assert.rejects(login.read(), { code: 'X_PAGE' });
  assert.equal(login.calls.at(-1), 'done');
  await assert.rejects(fixture([[]]).read(), { code: 'X_EMPTY' });
});
