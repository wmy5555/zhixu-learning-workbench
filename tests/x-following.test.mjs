import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchFollowing, parseFollowing } from '../src/x-following.mjs';

const origin = 'https://x.com/home';
const row = { url:'https://x.com/Example/status/123', publishedAt:'2026-01-01T02:00:00.000Z', body:'一条合成内容' };
test('仅接受正在关注、带有可信永久链接和时间的帖子，按帖子去重，保留媒体帖原文入口', () => {
  assert.throws(() => parseFollowing({ tab:'For you', rows:[row] }), { code:'X_TAB' });
  const items = parseFollowing({ tab:'正在关注', rows:[
    row, row, { ...row, url:'https://x.com.evil.test/Example/status/1' },
    { ...row, url:'https://x.com/Example/status/2', publishedAt:'' },
    { ...row, url:'https://x.com/Example/status/456', body:'' },
    { ...row, url:'https://x.com/Example/status/789', body:'🔎'.repeat(100) }
  ] });
  assert.deepEqual(items.map(i => i.id), ['123','456','789']);
  assert.equal(items[0].author, '@Example');
  assert.equal(items[1].title, '媒体帖');
  assert.equal(items[2].title, '🔎'.repeat(66) + '…');
});

test('从推荐切换后若仍是推荐页则不采集；失败也恢复最初选项并关闭自己的会话', async () => {
  const calls = [];
  const command = async (op, script) => {
    calls.push([op,script]);
    if (op !== 'eval') return {};
    if (script.includes('visiblePosts')) return { origin, result:{ tab:'为你推荐', rows:[row] } };
    if (script.includes('tab.click')) return { origin, result:true };
    return { origin, result:'为你推荐' };
  };
  await assert.rejects(fetchFollowing(command), {code:'X_TAB'});
  assert.deepEqual(calls[0], ['open','--new-tab']);
  assert.ok(calls.at(-2)[1].includes('For you'));
  assert.equal(calls.at(-1)[0], 'done');
});

test('已在关注页则不改变选项，登录跳转或空内容不能冒充成功', async () => {
  const inputs = [];
  async function simulate(url, rows) {
    return fetchFollowing(async (op, script) => {
      if (op !== 'eval') return {};
      inputs.push(script);
      if (script.includes('visiblePosts')) return { origin:url, result:{ tab:'Following',rows } };
      return { origin:url, result:script.includes('morePosts') ? false : 'Following' };
    });
  }
  await assert.rejects(simulate('https://x.com/i/flow/login',[row]), {code:'X_PAGE'});
  await assert.rejects(simulate(origin,[]), {code:'X_EMPTY'});
  assert.equal((await simulate(origin,[row])).length, 1);
  assert.ok(inputs.every(script => !script.includes('tab.click')));
});
