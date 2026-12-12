import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fail } from './core.mjs';

const run = promisify(execFile);
const home = 'https://x.com/home';
const following = /^(正在关注|關注中|关注中|跟隨中|Following|フォロー中)$/i;
const recommended = /^(为你推荐|為你推薦|For you|おすすめ)$/i;
const unavailable = '请在指定的 Chrome 中登录 X，确认“正在关注”能显示帖子，再试一次。';

// Only a browser chosen locally by the user. Neither the executable nor the
// browser, address, selectors or session name can be supplied by the web client.
async function createSession() {
  const base = process.env.LOCALAPPDATA;
  if (process.platform !== 'win32' || !base || !path.isAbsolute(base))
    fail('X 来源需要 Windows 上已连接的 Chrome。', 'X_PROFILE');
  const profile = (await readFile(path.join(base, 'Zhixu', 'x-browser.txt'), 'utf8').catch(() => '')).trim();
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(profile))
    fail('请先在本机为知序指定已登录 X 的 Chrome。', 'X_PROFILE');
  const binary = path.join(base, 'Programs', 'chrome-use', 'chrome-use.exe');
  const options = ['--browser', profile, '--session', 'zhixu-feed-' + randomUUID(), '--json'];
  const env = { AGENT_BROWSER_SETTLE_MS: '200', CHROME_USE_RELAY_DIR: path.join(homedir(), '.chrome-use') };
  for (const key of ['SystemRoot','USERPROFILE','LOCALAPPDATA','APPDATA','TEMP','TMP','PATH','PROGRAMDATA','ProgramFiles','ProgramFiles(x86)','COMSPEC']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return async (...args) => {
    let reply;
    try {
      const { stdout } = await run(binary, [...options, ...args], {
        windowsHide: true, env, timeout: 15_000, maxBuffer: 4 * 1024 * 1024
      });
      reply = JSON.parse(stdout);
    } catch {
      fail('未能连接指定的 Chrome，请检查浏览器和 chrome-use 是否可用。', 'X_BROWSER');
    }
    if (!reply?.success) fail(unavailable, 'X_LOAD');
    return reply.data;
  };
}

// The browser returns public-facing fields from rendered posts only. Do not
// inspect cookies, network responses, account settings or page state stores.
function visiblePosts() {
  const tab = document.querySelector('main [role="tab"][aria-selected="true"]');
  const rows = [];
  if (location.origin !== 'https://x.com' || location.pathname !== '/home') return null;
  for (const post of document.querySelectorAll('main article[data-testid="tweet"]')) {
    if (!post.getClientRects().length || post.closest('[data-testid="placementTracking"]') ||
        post.querySelector('[data-testid="socialContext"]')) continue;
    const time = post.querySelector('time');
    const link = time?.closest('a');
    if (!link || !link.closest('[data-testid="User-Name"]')) continue;
    const own = selector => [...post.querySelectorAll(selector)].find(el =>
      !el.closest('[data-testid="nestedQuotePreview"],[role="link"]'));
    const body = own('[data-testid="tweetText"]');
    const media = post.querySelector('[data-testid="tweetPhoto"],[data-testid="videoPlayer"],[data-testid="nestedQuotePreview"]');
    if (!body && !media) continue;
    rows.push({ url: link.href, publishedAt: time.dateTime, body: body?.innerText?.trim().slice(0, 6000) || '' });
  }
  return { tab: tab?.innerText.trim(), rows };
}

export function parseFollowing(view) {
  if (!following.test(view?.tab) || !Array.isArray(view.rows)) fail(unavailable, 'X_TAB');
  const items = new Map();
  for (const row of view.rows) {
    const match = /^https:\/\/x\.com\/([a-zA-Z0-9_]{1,15})\/status\/(\d{1,22})$/.exec(row?.url);
    if (!match || typeof row.body !== 'string' || !Number.isFinite(Date.parse(row.publishedAt))) continue;
    const [, name, id] = match;
    const body = row.body.trim().slice(0, 6000);
    const chars = Array.from(body.replace(/\s+/g, ' '));
    items.set(id, {
      id, url: row.url, author: '@' + name, publishedAt: new Date(row.publishedAt).toISOString(),
      title: chars.length ? chars.slice(0, 66).join('') + (chars.length > 66 ? '…' : '') : '媒体帖',
      body
    });
  }
  return [...items.values()];
}

// Pointer-based scrolling can time out in a minimized Chrome window. Touch
// only these timeline controls in our own background tab, without taking focus.
async function morePosts() {
  if (location.href !== 'https://x.com/home') return false;
  const root = document.querySelector('main');
  const stamps = () => [...root.querySelectorAll('article time')].map(t => t.dateTime);
  const before = new Set(stamps());
  return new Promise(resolve => {
    const finish = moved => { observer.disconnect(); clearTimeout(timer); resolve(moved); };
    const observer = new MutationObserver(() => {
      if (stamps().some(t => !before.has(t))) finish(true);
    });
    const timer = setTimeout(() => finish(false), 1800);
    observer.observe(root, { childList: true, subtree: true });
    window.scrollBy(0, Math.max(innerHeight, 1100));
  });
}

const choose = pattern => `(() => {
  if (location.href !== 'https://x.com/home') return false;
  const tab = [...document.querySelectorAll('main [role="tab"]')]
    .find(node => ${pattern}.test(node.innerText.trim()));
  if (!tab || !tab.getClientRects().length) return false;
  if (tab.getAttribute('aria-selected') !== 'true') tab.click();
  return true;
})()`;
const selection = 'document.querySelector(\'main [role="tab"][aria-selected="true"]\')?.innerText.trim()';
const ready = String(following) + '.test(' + selection + ') && !!document.querySelector(\'main article[data-testid="tweet"] time\')';

export async function fetchFollowing(command = null) {
  command ??= await createSession();
  let changed = false;
  try {
    await command('open', '--new-tab', home);
    await command('wait', 'main [role="tab"][aria-selected="true"]');
    const selected = await command('eval', selection);
    if (selected?.origin !== home) fail(unavailable, 'X_PAGE');
    if (!following.test(selected.result)) {
      if (!recommended.test(selected.result)) fail(unavailable, 'X_TAB');
      const change = await command('eval', choose(following));
      if (!change?.result) fail(unavailable, 'X_TAB');
      changed = true;
    }
    const posts = new Map();
    for (let i = 0; i < 3; i++) {
      await command('wait', '--fn', ready);
      const page = await command('eval', '(' + visiblePosts.toString() + ')()');
      if (page?.origin !== home) fail(unavailable, 'X_PAGE');
      const before = posts.size;
      for (const item of parseFollowing(page.result)) posts.set(item.id, item);
      if (i === 2 || posts.size >= 20 || (i && posts.size === before)) break;
      const moved = await command('eval', '(' + morePosts.toString() + ')()');
      if (!moved.result) break;
    }
    if (!posts.size) fail('暂时没能读到关注账户的帖子，已保留上次内容。请稍后再试。', 'X_EMPTY');
    return [...posts.values()].slice(0,20);
  } finally {
    try {
      if (changed) {
        await command('eval', choose(recommended));
      }
    } finally {
      await command('done');
    }
  }
}
