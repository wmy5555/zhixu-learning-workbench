import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fail, hash } from './core.mjs';

const run = promisify(execFile);
const home = 'https://x.com/home';
const following = /^(正在关注|關注中|关注中|跟隨中|Following|フォロー中)$/i;
const recommended = /^(为你推荐|為你推薦|For you|おすすめ)$/i;
const unavailable = '请在指定的 Chrome 中登录 X，确认“为你推荐”能显示帖子，再试一次。';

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

// Read rendered profile link only to reject a different account on resume.
// It stays local and is never used as a navigation destination.
function currentTab() {
  if (location.href !== 'https://x.com/home') return null;
  return {
    tab: document.querySelector('main [role="tab"][aria-selected="true"]')?.innerText.trim(),
    profile: document.querySelector('a[data-testid="AppTabBar_Profile_Link"]')?.pathname,
  };
}

// Apply the same allowlist in the tab and at the reader boundary. Do not
// return blob URLs, query signatures, credentials, playlists or tracking data.
export function mediaUrl(value, video = false) {
  if (typeof value !== 'string' || !value.startsWith('https://') || value.length > 1024) return '';
  let url;
  try { url = new URL(value); } catch { return ''; }
  if (url.username || url.password || url.port || url.hash) return '';
  if (video) {
    if (url.hostname !== 'video.twimg.com' ||
        !/^\/(?:ext_tw_video|amplify_video|tweet_video)\/(?:[\w-]+\/)*[\w-]+\.mp4$/i.test(url.pathname)) return '';
  } else if (url.hostname !== 'pbs.twimg.com' ||
      !/^\/(?:media|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb|video_thumb)\/(?:[\w-]+\/)*[\w-]+(?:\.(?:jpe?g|png|webp|gif))?$/i.test(url.pathname)) return '';
  for (const [key, val] of url.searchParams) {
    if (video && key === 'tag' && /^\d{1,6}$/.test(val)) continue;
    if (!video && key === 'format' && /^(?:jpe?g|png|webp|gif)$/.test(val)) continue;
    if (!video && key === 'name' && /^(?:orig|small|medium|large|thumb|\d{1,4}x\d{1,4})$/.test(val)) continue;
    return '';
  }
  return url.href;
}

// Profile images never share the post-media URL namespace. Only the exact
// public, unsigned avatar URL shown in the author's profile link is accepted.
export function profileImageUrl(value) {
  return typeof value === 'string' && /^https:\/\/pbs\.twimg\.com\/profile_images\/\d{1,22}\/[\w-]{1,128}\.(?:jpe?g|png|webp|gif)$/i.test(value)
    ? value : '';
}

function visiblePosts(mediaUrl, profileImageUrl) {
  const rows = [];
  for (const post of document.querySelectorAll('main article[data-testid="tweet"]')) {
    if (!post.getClientRects().length || post.closest('[data-testid="placementTracking"]')) continue;
    const social = post.querySelector('[data-testid="socialContext"]')?.innerText?.trim() || '';
    if (social && !/转帖|转推|轉發|轉貼|轉推|reposted|retweeted|リポスト/i.test(social)) continue;
    const own = selector => [...post.querySelectorAll(selector)].find(el =>
      !el.closest('[data-testid="nestedQuotePreview"],[role="link"]'));
    const stamp = [...post.querySelectorAll('time')].find(el => !el.closest('[data-testid="nestedQuotePreview"]'));
    const name = stamp?.closest('[data-testid="User-Name"]');
    const link = stamp?.closest('a');
    if (!link || !name) continue;
    const authorUrl = link.href.split('/status/')[0].toLowerCase();
    const avatar = [...post.querySelectorAll('[data-testid="Tweet-User-Avatar"] img,[data-testid^="UserAvatar-Container-"] img')]
      .find(img => img.getClientRects().length && !img.closest('[data-testid="nestedQuotePreview"],div[role="link"]') &&
        img.closest('a')?.href?.toLowerCase() === authorUrl);
    const verified = !!name.querySelector('svg[data-testid="icon-verified"]')?.getClientRects().length;
    const views = [...post.querySelectorAll('a[href$="/analytics"]')]
      .find(el => el.getClientRects().length && el.href === link.href + '/analytics');
    const body = own('[data-testid="tweetText"]');
    const quote = post.querySelector('[data-testid="nestedQuotePreview"]') ||
      post.querySelector('div[role="link"] [data-testid="tweetText"]')?.closest('div[role="link"]');
    const quoteName = quote?.querySelector('[data-testid="User-Name"]');
    const quoteAuthor = [...(quoteName?.querySelectorAll('[dir="ltr"]') || [])]
      .find(el => el.getClientRects().length && /^@[\w]{1,15}$/.test(el.innerText?.trim()))?.innerText.trim();
    const displayName = el => el?.querySelector('[dir="ltr"],[dir="auto"]')?.innerText?.trim().slice(0, 100);
    const media = [];
    for (const el of post.querySelectorAll('video, [data-testid="tweetPhoto"] img, [data-testid="videoPlayer"] img, [data-testid="videoComponent"] img')) {
      if (!el.getClientRects().length || el.closest('[aria-hidden="true"]')) continue;
      const player = el.tagName === 'VIDEO';
      const src = mediaUrl(el.currentSrc || el.src, player);
      const isVideo = player || src.includes('_thumb/');
      const poster = player ? mediaUrl(el.poster) : isVideo ? src : '';
      if (!player && !src) continue;
      const dup = media.find(m => poster ? m.poster === poster : src && m.url === src);
      if (dup) {
        if (player && src) dup.url = src;
        continue;
      }
      media.push({
        type: isVideo ? 'video' : 'image', url: isVideo && !player ? '' : src, poster,
        alt: (el.alt || el.getAttribute('aria-label') || '').slice(0, 500),
      });
      if (media.length === 4) break;
    }
    const mediaKind = quote ? 'quote' : media.some(m => m.type === 'video') || post.querySelector('[data-testid="videoPlayer"]') ? 'video' :
      media.length || post.querySelector('[data-testid="tweetPhoto"]') ? 'image' : '';
    if (!body && !mediaKind) continue;
    const count = selector => own(selector)?.innerText?.trim().slice(0, 20) || '';
    rows.push({
      url: link.href, publishedAt: stamp.dateTime,
      displayName: displayName(name), verified, viewCount: views?.innerText?.trim().slice(0, 20),
      avatarUrl: profileImageUrl(avatar?.currentSrc) || profileImageUrl(avatar?.src),
      body: body?.innerText?.trim().slice(0, 6000) || '', mediaKind,
      quoteText: quote?.querySelector('[data-testid="tweetText"]')?.innerText?.trim().slice(0, 1500) || '',
      quoteAuthor, quoteDisplayName: quoteAuthor ? displayName(quoteName) : '', media, repostedBy: social.slice(0, 160),
      replyCount: count('[data-testid="reply"]'), repostCount: count('[data-testid="retweet"],[data-testid="unretweet"]'),
      likeCount: count('[data-testid="like"],[data-testid="unlike"]'),
    });
  }
  return rows;
}

const shortText = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';

export function parseRecommendations(view) {
  if (!recommended.test(view?.tab) || !Array.isArray(view.rows)) fail(unavailable, 'X_TAB');
  const items = new Map();
  for (const row of view.rows) {
    const match = /^https:\/\/x\.com\/([a-zA-Z0-9_]{1,15})\/status\/(\d{1,22})$/.exec(row?.url);
    if (!match || typeof row.body !== 'string' || !Number.isFinite(Date.parse(row.publishedAt))) continue;
    const [, name, id] = match;
    const body = shortText(row.body, 6000);
    const chars = Array.from(body.replace(/\s+/g, ' '));
    const media = [];
    for (const entry of Array.isArray(row.media) ? row.media.slice(0, 4) : []) {
      const type = entry?.type;
      if (type !== 'image' && type !== 'video') continue;
      const url = mediaUrl(entry.url, type === 'video');
      const poster = type === 'video' ? mediaUrl(entry.poster) : '';
      if (type === 'image' && !url) continue;
      media.push({ type, url, poster, alt: shortText(entry.alt, 500) });
    }
    const mediaKind = ['image', 'video', 'quote'].includes(row.mediaKind) ? row.mediaKind : media[0]?.type || '';
    const quoteAuthor = mediaKind === 'quote' && typeof row.quoteAuthor === 'string' && /^@\w{1,15}$/.test(row.quoteAuthor) ? row.quoteAuthor : '';
    const views = shortText(row.viewCount, 20);
    items.set(id, {
      id, url: row.url, author: '@' + name, publishedAt: new Date(row.publishedAt).toISOString(),
      title: chars.length ? chars.slice(0, 66).join('') + (chars.length > 66 ? '…' : '') : '媒体帖',
      body, displayName: shortText(row.displayName, 100), mediaKind, media, repostedBy: shortText(row.repostedBy, 160),
      avatarUrl: profileImageUrl(row.avatarUrl), verified: row.verified === true,
      viewCount: /^\d[\d.,\s]*[kmb万萬亿億]?$/i.test(views) ? views : '',
      quoteAuthor, quoteDisplayName: quoteAuthor ? shortText(row.quoteDisplayName, 100) : '',
      quoteText: mediaKind === 'quote' ? shortText(row.quoteText, 1500) : '',
      replyCount: shortText(row.replyCount, 20), repostCount: shortText(row.repostCount, 20), likeCount: shortText(row.likeCount, 20),
    });
  }
  return [...items.values()];
}

// Scroll only our own background tab, checking the timeline before and after.
async function morePosts() {
  const root = document.querySelector('main');
  const stamps = () => [...root.querySelectorAll('article time')].map(t => t.dateTime);
  const before = new Set(stamps()), top = scrollY;
  return new Promise(resolve => {
    const finish = moved => { observer.disconnect(); clearTimeout(timer); resolve(moved); };
    const observer = new MutationObserver(() => {
      if (stamps().some(t => !before.has(t))) finish(true);
    });
    const timer = setTimeout(() => finish(scrollY > top), 1500);
    observer.observe(root, { childList: true, subtree: true });
    window.scrollBy(0, Math.max(innerHeight, 1000));
  });
}

function chooseTab(pattern) {
  if (location.href !== 'https://x.com/home') return false;
  const tab = [...document.querySelectorAll('main [role="tab"]')].find(node => pattern.test(node.innerText.trim()));
  if (!tab?.getClientRects().length) return false;
  if (tab.getAttribute('aria-selected') !== 'true') tab.click();
  return true;
}

const selection = '(' + currentTab + ')()';
const choose = pattern => '(' + chooseTab + ')(' + pattern + ')';
const ready = String(recommended) + '.test(' + selection + '?.tab) && !!document.querySelector(\'main article[data-testid="tweet"] time\')';

// Scripts contain only constants, never browser-provided IDs or request values.
const screen = advance => '(async () => {' +
  'const before = ' + selection + '; if (!' + recommended + '.test(before?.tab)) return before;' +
  'const moved = ' + (advance ? 'await (' + morePosts + ')()' : 'true') + ';' +
  'const after = ' + selection + '; if (!' + recommended + '.test(after?.tab)) return after;' +
  'return {...after, moved, rows: (' + visiblePosts + ')(' + mediaUrl + ',' + profileImageUrl + ')}; })()';

function invalidCursor() {
  fail('X 推荐内容已经变化，请刷新后重试。', 'X_CURSOR', 409);
}
function account(view) {
  if (!/^\/[A-Za-z0-9_]{1,15}$/.test(view?.profile)) fail(unavailable, 'X_ACCOUNT');
  return hash(view.profile.toLowerCase()).slice(0, 16);
}
function checkAccount(view, expected) {
  const actual = account(view);
  if (expected && expected !== actual) fail('X 账号发生变化，已暂停读取。请切回先前的账号。', 'X_ACCOUNT', 409);
  return actual;
}
async function evaluate(command, script) {
  const page = await command('eval', script);
  if (page?.origin !== home || !page.result) fail(unavailable, 'X_PAGE');
  return page.result;
}

async function start(session, expected) {
  const { command } = session;
  await command('open', '--new-tab', home);
  await command('wait', 'main [role="tab"][aria-selected="true"]');
  const selected = await evaluate(command, selection);
  session.owner = checkAccount(selected, expected);
  if (!recommended.test(selected.tab)) {
    if (!following.test(selected.tab)) fail(unavailable, 'X_TAB');
    session.changed = true;
    await evaluate(command, choose(recommended));
  }
  await command('wait', '--fn', ready);
}
async function release({ command, changed, owner }) {
  try {
    if (changed) {
      const view = await evaluate(command, selection);
      if (recommended.test(view.tab) && account(view) === owner) await evaluate(command, choose(following));
    }
  } finally {
    await command('done');
  }
}

const pageSize = 10;
const cursorPattern = /^x2\.([0-9a-f]{16})\.(\d{1,22}(?:,\d{1,22}){0,29})$/;

// For You can reshuffle on a new tab. Resume by skipping recently delivered
// posts rather than depending on one exact anchor still being in the feed.
async function nextPage(session) {
  const { command, seen, buffer, recent } = session;
  const deadline = Date.now() + 20_000;
  let end = false;
  const limit = recent.length && !buffer.length ? 18 : 8;
  for (let i = 0; i < limit && Date.now() < deadline; i++) {
    const view = await evaluate(command, screen(i > 0));
    if (!recommended.test(view.tab)) fail(unavailable, 'X_TAB');
    checkAccount(view, session.owner);
    for (const item of parseRecommendations(view)) {
      // X can mount a row before its avatar. Reuse the rendered image if
      // that same pending post is still visible on the next scroll.
      if (seen.has(item.id)) {
        const queued = buffer.find(entry => entry.id === item.id);
        if (queued && !queued.avatarUrl) queued.avatarUrl = item.avatarUrl;
        continue;
      }
      seen.add(item.id);
      buffer.push(item);
    }
    if (!view.moved) { end = true; break; }
    if (buffer.length > pageSize) break;
  }
  if (!buffer.length && (!end || !session.cursor)) {
    fail('本轮未读到新的推荐帖子，已保留原有内容。请稍后刷新。', 'X_EMPTY');
  }
  const items = buffer.splice(0, pageSize);
  session.recent = [...recent, ...items.map(item => item.id)].slice(-30);
  const nextCursor = end && !buffer.length ? '' : 'x2.' + session.owner + '.' + session.recent.join(',');
  session.cursor = nextCursor;
  return { items, nextCursor };
}

export function createRecommendationsReader({ openSession = createSession, idleMs = 18_000 } = {}) {
  let current, owner, timer, closing;
  function close() {
    clearTimeout(timer);
    if (current) {
      closing = release(current).finally(() => { closing = undefined; });
      current = undefined;
    }
    return closing;
  }
  async function read(cursor = '') {
    const match = typeof cursor === 'string' && cursorPattern.exec(cursor);
    if (cursor !== '' && !match) invalidCursor();
    if (cursor && owner && owner !== match[1]) invalidCursor();
    clearTimeout(timer);
    if (closing) await closing;
    if (current && (!cursor || current.cursor !== cursor)) await close();
    try {
      if (!current) {
        const recent = match?.[2].split(',') || [];
        current = { command: await openSession(), seen: new Set(recent), recent, buffer: [], cursor };
        await start(current, owner || match?.[1]);
        owner = current.owner;
      }
      const result = await nextPage(current);
      if (result.nextCursor) {
        timer = setTimeout(() => close()?.catch(() => console.error('X 后台标签页清理失败。')), idleMs);
        timer.unref();
      } else await close();
      return result;
    } catch (error) {
      await close();
      throw error;
    }
  }
  read.close = close;
  return read;
}
