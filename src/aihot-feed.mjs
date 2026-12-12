import { isIP } from 'node:net';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { resolvePublicTarget } from './ai.mjs';
import { pinnedRequest } from './pinned-request.mjs';
import { fail } from './core.mjs';

const endpoint = 'https://aihot.news/api/v1/items?mode=selected&limit=30';
const maxBytes = 512 * 1024;
const maxCachedPages = 16;
const decompress = promisify(gunzip);

function text(value, limit) {
  return typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim().slice(0, limit) : '';
}

function isoDate(value) {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : '';
}

function validCursor(value) {
  return typeof value === 'string' && /^[\w-][\w.-]{0,511}$/.test(value);
}

function invalidCursor() {
  fail('AIHOT 的分页位置已失效，请刷新后重新浏览。', 'AIHOT_CURSOR', 409);
}

// A display link only. The server never follows links supplied in an item.
function originalLink(value) {
  if (typeof value !== 'string' || value.length > 4096) return '';
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return '';
  const host = url.hostname.replace(/\.$/, '');
  if (!host.includes('.') || isIP(host) || /\.(?:local|localhost)$/i.test(host)) return '';
  return url.href;
}

function invalidFeed() {
  fail('AIHOT 返回的精选内容格式异常，请稍后再试。', 'AIHOT_FORMAT', 502);
}

async function decode(response, cursor) {
  if (!/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')) invalidFeed();
  let data;
  try {
    const encoding = response.headers.get('content-encoding');
    const bytes = encoding === 'gzip' ? await decompress(response.body, { maxOutputLength: maxBytes }) : response.body;
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    invalidFeed();
  }
  if (data?.schemaVersion !== 1 || data.query?.mode !== 'selected' || !Array.isArray(data.items)) invalidFeed();
  const { page, items } = data;
  if (typeof page?.hasMore !== 'boolean' || page.count !== items.length || items.length > 30) invalidFeed();
  if (page.hasMore && (!items.length || !validCursor(page.nextCursor) || page.nextCursor === cursor)) invalidFeed();
  if (!page.hasMore && page.nextCursor != null && page.nextCursor !== '') invalidFeed();
  const entries = new Map();
  for (const item of items) {
    const id = item?.id;
    const title = text(item?.title, 320);
    if (item?.selected !== true || !title || typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id) || entries.has(id)) continue;
    const sourceUrl = 'https://aihot.news/items/' + id;
    if (item.links?.aihot !== sourceUrl) continue;
    entries.set(id, {
      id, title, body: text(item.summary, 2500), author: text(item.source?.name, 160),
      url: originalLink(item.links.original) || sourceUrl, sourceUrl,
      publishedAt: isoDate(item.publishedAt), discoveredAt: isoDate(item.discoveredAt),
      originalTitle: text(item.originalTitle, 320), reason: text(item.reason, 800),
      category: text(item.category, 64),
      score: Number.isFinite(item.score) && item.score >= 0 && item.score <= 100 ? item.score : null,
    });
  }
  if (items.length && !entries.size) invalidFeed();
  return { items: [...entries.values()], nextCursor: page.hasMore ? page.nextCursor : '' };
}

// Public, anonymous feed. Respect the server cache and rate limits across requests.
export function createAihotReader({ resolve = resolvePublicTarget, request = pinnedRequest, now = Date.now } = {}) {
  const pages = new Map(), pending = new Map();
  let retryAt = 0;
  function throttled() {
    fail('AIHOT 暂时限制访问，请稍后刷新。', 'AIHOT_RATE_LIMIT', 503);
  }
  async function refresh(cursor, cached) {
    const signal = AbortSignal.timeout(10_000);
    const headers = { accept: 'application/json', 'accept-encoding': 'gzip', 'user-agent': 'aihot-api/2.0.0' };
    if (cached?.etag) headers['if-none-match'] = cached.etag;
    const url = new URL(endpoint);
    if (cursor) url.searchParams.set('cursor', cursor);
    let response;
    try {
      const target = await resolve(url.href, signal);
      response = await request(target, { method: 'GET', headers, signal }, maxBytes);
    } catch (error) {
      if (error?.code === 'SSRF_BLOCKED' || error?.code === 'RESPONSE_TOO_LARGE') throw error;
      fail('连接 AIHOT 失败，请检查网络后重试。', 'AIHOT_NETWORK', 502);
    }
    const { status } = response;
    if ([429, 503, 566, 567].includes(status)) {
      const retry = response.headers.get('retry-after') ?? '';
      const until = /^\d+$/.test(retry) ? now() + Number(retry) * 1000 : Date.parse(retry);
      retryAt = Number.isFinite(until) ? until : now() + (status >= 566 ? 3600_000 : 60_000);
      throttled();
    }
    if (status === 400 && cursor) invalidCursor();
    if (status === 200) {
      cached = { page: await decode(response, cursor), etag: response.headers.get('etag') };
    } else if (status !== 304 || !cached?.etag) {
      fail('AIHOT 暂时不可用，请稍后刷新。', 'AIHOT_RESPONSE', 502);
    }
    const ttl = Number(response.headers.get('cache-control')?.match(/\bs-maxage=(\d+)/i)?.[1] || 60);
    cached.expires = now() + Math.max(ttl, 60) * 1000;
    pages.delete(cursor);
    pages.set(cursor, cached);
    if (pages.size > maxCachedPages) pages.delete(pages.keys().next().value);
    return cached.page;
  }
  return async function fetchAihot(cursor = '') {
    if (cursor !== '' && !validCursor(cursor)) invalidCursor();
    const cached = pages.get(cursor);
    if (cached?.expires > now()) return structuredClone(cached.page);
    if (now() < retryAt) throttled();
    if (!pending.has(cursor)) pending.set(cursor, refresh(cursor, cached).finally(() => pending.delete(cursor)));
    return structuredClone(await pending.get(cursor));
  };
}

export const fetchAihot = createAihotReader();
