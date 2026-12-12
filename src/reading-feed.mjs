import fs from 'node:fs';
import path from 'node:path';
import { fail, hash, now } from './core.mjs';
import { atomicWrite } from './atomic-write.mjs';
import { fetchAihot } from './aihot-feed.mjs';
import { fetchFollowing } from './x-following.mjs';

const readers = { aihot: fetchAihot, x: fetchFollowing };
const recentFirst = (a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0);
const cacheSize = 100;

function readChannel(file) {
  if (!fs.existsSync(file)) return { lastSuccessAt: '', items: [], hidden: [] };
  const channel = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(channel.items) || !Array.isArray(channel.hidden)) fail('动态缓存格式异常，请检查本机文件。', 'FEED_CACHE');
  return channel;
}

function publicError(error, source) {
  if (/^(AIHOT_|X_)/.test(error?.code)) return error.message;
  return source === 'x' ? '暂时无法读取 X 动态，请稍后再试。' : '暂时无法读取 AIHOT，请稍后再试。';
}

export function createReadingFeed({ dataDir, service, providers = readers }) {
  const pending = new Map();
  const errors = new Map();
  const directory = () => path.join(dataDir, 'reading-feed', hash(service.store.vaultDir));
  function list() {
    const items = [], sources = {};
    for (const source of Object.keys(readers)) {
      const file = path.join(directory(), source + '.json');
      const state = readChannel(file);
      sources[source] = { lastSuccessAt: state.lastSuccessAt, error: errors.get(file) || '' };
      for (const item of state.items) {
        if (item.savedId && !service.store.row(item.savedId)) delete item.savedId;
        items.push(item);
      }
    }
    return { sources, items: items.sort(recentFirst) };
  }

  async function refresh(source, file) {
    let incoming;
    try {
      incoming = await providers[source]();
    } catch (error) {
      errors.set(file, publicError(error, source));
      return;
    }
    // Re-read after the network wait so dismissals and saves made in the meantime win.
    const state = readChannel(file);
    const hidden = new Set(state.hidden);
    const rows = new Map(state.items.map(item => [item.id, item]));
    for (const entry of incoming) {
      const id = source + '-' + entry.id;
      if (hidden.has(id)) continue;
      rows.set(id, { ...entry, id, source, savedId: rows.get(id)?.savedId });
    }
    state.items = [...rows.values()].sort(recentFirst).slice(0, cacheSize);
    state.lastSuccessAt = now();
    atomicWrite(file, JSON.stringify(state));
    errors.delete(file);
  }

  function change(action, id) {
    const source = typeof id === 'string' && id.split('-')[0];
    if (!Object.hasOwn(readers, source)) fail('请选择一条动态。');
    const file = path.join(directory(), source + '.json');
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
      const body = [item.body || item.title, item.url, item.sourceUrl !== item.url && item.sourceUrl].filter(Boolean).join('\n\n');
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

  return async function route(method, parts, body) {
    if (parts.length === 2 && method === 'GET') return list();
    if (parts.length !== 3 || method !== 'POST') fail('动态接口不存在。', 'NOT_FOUND', 404);
    const action = parts[2];
    if (action === 'save' || action === 'hide') return change(action, body?.id);
    if (action !== 'refresh') fail('动态接口不存在。', 'NOT_FOUND', 404);
    const source = body?.source;
    if (typeof source !== 'string' || !Object.hasOwn(readers, source)) fail('请选择 AIHOT 或 X。');
    const file = path.join(directory(), source + '.json');
    if (!pending.has(file)) pending.set(file, refresh(source, file).finally(() => pending.delete(file)));
    await pending.get(file);
    return list();
  };
}
