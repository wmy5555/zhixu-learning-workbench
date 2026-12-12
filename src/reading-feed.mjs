import fs from 'node:fs';
import path from 'node:path';
import { fail, hash, now } from './core.mjs';
import { atomicWrite } from './atomic-write.mjs';
import { getFeedMedia } from './feed-media.mjs';
import { fetchAihot } from './aihot-feed.mjs';
import { createRecommendationsReader } from './x-recommendations.mjs';

const sourceNames = ['aihot', 'x'];
const time = item => Date.parse(item.discoveredAt || item.publishedAt) || 0;
const recentFirst = (a, b) => time(b) - time(a);
const recentCache = 100;
const filename = source => source === 'x' ? 'x-recommended.json' : 'aihot.json';

// Only the cache knows the upstream cursor. An older page or another browser
// cannot turn a continuation into an arbitrary request.
function position(source, state) {
  return state.lastSuccessAt && state.nextCursor !== ''
    ? hash([source, state.lastSuccessAt, state.nextCursor || 'initial'].join(':')) : '';
}

function expired() {
  fail('内容已更新，请从最新位置重新浏览。', 'FEED_CURSOR', 409);
}

function readChannel(file) {
  if (!fs.existsSync(file)) {
    // A different timeline must never inherit posts or pagination positions.
    // Keep only explicit dismissals so a previously hidden post stays hidden.
    const prior = path.join(path.dirname(file),'x.json');
    const hidden = path.basename(file) === 'x-recommended.json' && fs.existsSync(prior)
      ? readChannel(prior).hidden : [];
    return { lastSuccessAt:'', items:[], hidden };
  }
  const channel = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(channel.items) || !Array.isArray(channel.hidden)) fail('动态缓存格式异常，请检查本机文件。', 'FEED_CACHE');
  return channel;
}

function publicError(error, source) {
  if (/^(AIHOT_|X_)/.test(error?.code)) return error.message;
  return source === 'x' ? '暂时无法读取 X 动态，请稍后再试。' : '暂时无法读取 AIHOT，请稍后再试。';
}

export function createReadingFeed({ dataDir, service, providers = { aihot:fetchAihot, x:createRecommendationsReader() } }) {
  const pending = new Map();
  const errors = new Map();
  const directory = () => path.join(dataDir, 'reading-feed', hash(service.store.vaultDir));
  function view(source, file, state) {
    const cursor = position(source, state);
    return {lastSuccessAt: state.lastSuccessAt, error: errors.get(file) || '', cursor, hasMore: !!cursor};
  }

  function list() {
    const items = [], sources = {};
    for (const source of sourceNames) {
      const file = path.join(directory(), filename(source));
      const state = readChannel(file);
      sources[source] = view(source, file, state);
      for (const item of state.items) {
        if (item.savedId && !service.store.row(item.savedId)) delete item.savedId;
        items.push(item);
      }
    }
    return { sources, items };
  }

  async function load(source, file, more, prior) {
    let cursor = more ? prior.nextCursor || '' : '';
    const visible = new Set(prior.items.map(row => row.id));
    const hidden = new Set(prior.hidden);
    const incoming = new Map();
    try {
      // The first request from a pre-pagination cache, or a page that was
      // entirely hidden, can overlap. Advance only while we have no new rows.
      for (let n = 0; n < 4; n++) {
        const page = await providers[source](cursor);
        for (const entry of page.items) {
          const id = source + '-' + entry.id;
          if (!hidden.has(id)) incoming.set(id, { ...entry, id, source });
        }
        if (page.nextCursor && page.nextCursor === cursor) expired();
        cursor = page.nextCursor;
        if (!more || !cursor || [...incoming.keys()].some(id => !visible.has(id))) break;
      }
    } catch (error) {
      if (['FEED_CURSOR','AIHOT_CURSOR','X_CURSOR'].includes(error?.code)) expired();
      errors.set(file, publicError(error, source));
      return [];
    }

    // Re-read after awaiting the source: saves and dismissals win over late replies.
    const state = readChannel(file);
    const rows = new Map(state.items.map(item => [item.id, item]));
    const added = [];
    for (const entry of incoming.values()) {
      if (state.hidden.includes(entry.id)) continue;
      const existing = rows.get(entry.id);
      if (!existing) added.push(entry);
      rows.set(entry.id, { ...entry, savedId: existing?.savedId });
    }
    if (source === 'x') {
      const latest = [...incoming.keys()].map(id => rows.get(id)).filter(Boolean);
      const others = [...rows.values()].filter(row => !incoming.has(row.id));
      state.items = more ? [...rows.values()] : [...latest, ...others];
    } else {
      state.items = [...rows.values()].sort(recentFirst);
    }
    if (!more) {
      // Retain the active scrollback (including items that the user could
      // still save) until a new refresh starts a fresh reading session.
      state.items = state.items.slice(0, recentCache);
      state.lastSuccessAt = now();
    }
    state.nextCursor = cursor;
    atomicWrite(file, JSON.stringify(state));
    errors.delete(file);
    return added;
  }

  function change(action, id) {
    const source = typeof id === 'string' && id.split('-')[0];
    if (!sourceNames.includes(source)) fail('请选择一条动态。');
    const file = path.join(directory(), filename(source));
    const state = readChannel(file);
    const item = state.items.find(entry => entry.id === id);
    if (!item) fail('动态已更新，请重新打开关注动态。', 'NOT_FOUND', 404);
    if (action === 'hide') {
      state.hidden = [id, ...state.hidden].slice(0, 500);
      state.items = state.items.filter(entry => entry.id !== id);
      atomicWrite(file, JSON.stringify(state));
      return { ok: true };
    }
    const store = service.store;
    store.scan();
    if (item.savedId && store.row(item.savedId)) return { noteId: item.savedId };
    const prior = store.list().find(n => n.kind === 'source' && n.meta.readingFeedId === id);
    if (prior) item.savedId = prior.id;
    else {
      const origin = {
        platform: source === 'x' ? 'X' : 'AIHOT', author: item.author, url: item.url,
        date: item.publishedAt, locator: item.sourceUrl || item.url, acquiredAt: now()
      };
      const quote = item.quoteText && '> ' + item.quoteText.split('\n').join('\n> ');
      const body = [item.body || item.title, quote, item.url, item.sourceUrl !== item.url && item.sourceUrl].filter(Boolean).join('\n\n');
      const note = store.create({
        kind: 'source', title: item.title, body, exclusive: true,
        meta: { ...origin, origins: [origin], privacy: 'local', stage: 'reference', readingFeedId: id,
          fingerprint: hash(body), titleOrigin: 'manual', titlePending: false }
      });
      item.savedId = note.id;
    }
    atomicWrite(file, JSON.stringify(state));
    return { noteId: item.savedId };
  }

  async function route(method, parts, body) {
    if (parts.length === 2 && method === 'GET') return list();
    if (parts.length !== 3 || method !== 'POST') fail('动态接口不存在。', 'NOT_FOUND', 404);
    const action = parts[2];
    if (action === 'save' || action === 'hide') return change(action, body?.id);
    if (action !== 'refresh' && action !== 'more') fail('动态接口不存在。', 'NOT_FOUND', 404);
    const source = body?.source;
    if (!sourceNames.includes(source)) fail('请选择 AIHOT 或 X。');
    const file = path.join(directory(), filename(source));
    const more = action === 'more';
    const prior = readChannel(file);
    if (more && (!body.cursor || body.cursor !== position(source, prior))) expired();
    const key = more ? body.cursor : 'refresh';
    let request = pending.get(source);
    if (request && (request.file !== file || request.key !== key)) expired();
    if (!request) {
      const result = load(source, file, more, prior).finally(() => pending.delete(source));
      request = {file, key, result};
      pending.set(source, request);
    }
    const items = await request.result;
    if (file !== path.join(directory(), filename(source))) expired();
    if (!more) return list();
    const current = readChannel(file);
    return { items, sources: { [source]:view(source, file, current) } };
  }
  route.media = async (id, slot, kind, range) => {
    if (!/^x-\d{1,22}$/.test(id) || !/^[0-3]$/.test(slot) || (kind === 'avatar' && slot !== '0')) fail('媒体不存在。','NOT_FOUND',404);
    const state = readChannel(path.join(directory(), filename('x')));
    const post = state.items.find(item => item.id === id);
    const media = kind === 'avatar' ? { type:'avatar', url:post?.avatarUrl } : post?.media?.[Number(slot)];
    return getFeedMedia(media, kind, range);
  };
  route.close = async () => {
    await Promise.allSettled([...pending.values()].map(req => req.result));
    await providers.x?.close?.();
  };
  return route;
}
