import { isIP } from 'node:net';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { resolvePublicTarget } from './ai.mjs';
import { pinnedRequest } from './pinned-request.mjs';
import { fail } from './core.mjs';

const endpoint = 'https://aihot.news/api/v1/items?mode=selected&limit=30';
const maxBytes = 512 * 1024;
const decompress = promisify(gunzip);

function text(value, limit) {
  return typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim().slice(0, limit) : '';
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

async function decode(response) {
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
  const entries = new Map();
  for (const item of data.items.slice(0, 30)) {
    const id = item?.id;
    const title = text(item?.title, 320);
    if (item?.selected !== true || !title || typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id) || entries.has(id)) continue;
    const sourceUrl = 'https://aihot.news/items/' + id;
    if (item.links?.aihot !== sourceUrl) continue;
    const published = typeof item.publishedAt === 'string' ? Date.parse(item.publishedAt) : NaN;
    entries.set(id, {
      id, title, body: text(item.summary, 2500), author: text(item.source?.name, 160),
      url: originalLink(item.links.original) || sourceUrl, sourceUrl,
      publishedAt: Number.isFinite(published) ? new Date(published).toISOString() : '',
      reason: text(item.reason, 800),
    });
  }
  if (data.items.length && !entries.size) invalidFeed();
  return [...entries.values()];
}

// Public, anonymous feed. Respect the server cache and rate limits across requests.
export function createAihotReader({ resolve = resolvePublicTarget, request = pinnedRequest, now = Date.now } = {}) {
  let pending, etag, items, expires = 0, retryAt = 0;
  function throttled() {
    fail('AIHOT 暂时限制访问，请稍后刷新。', 'AIHOT_RATE_LIMIT', 503);
  }
  async function refresh() {
    const signal = AbortSignal.timeout(10_000);
    const headers = { accept: 'application/json', 'accept-encoding': 'gzip', 'user-agent': 'aihot-api/2.0.0' };
    if (etag) headers['if-none-match'] = etag;
    let response;
    try {
      const target = await resolve(endpoint, signal);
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
    if (status === 200) {
      items = await decode(response);
      etag = response.headers.get('etag');
    } else if (status !== 304 || !etag || !items) {
      fail('AIHOT 暂时不可用，请稍后刷新。', 'AIHOT_RESPONSE', 502);
    }
    const ttl = Number(response.headers.get('cache-control')?.match(/\bs-maxage=(\d+)/i)?.[1] || 60);
    expires = now() + Math.max(ttl, 60) * 1000;
    return items;
  }
  return async function fetchAihot() {
    if (now() < retryAt) throttled();
    if (now() < expires) return structuredClone(items);
    pending ??= refresh().finally(() => { pending = undefined; });
    return structuredClone(await pending);
  };
}

export const fetchAihot = createAihotReader();
