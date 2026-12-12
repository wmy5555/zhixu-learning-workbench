import { resolvePublicTarget } from './ai.mjs';
import { pinnedRequest } from './pinned-request.mjs';
import { mediaUrl, profileImageUrl } from './x-recommendations.mjs';
import { fail } from './core.mjs';

const imageTypes = new Set(['image/jpeg','image/png','image/gif','image/webp']);
const chunk = 2 * 1024 * 1024;

function rangeHeader(range) {
  const match = /^bytes=(\d{1,12})-(\d{0,12})$/.exec(range);
  if (!match || (match[2] && +match[2] < +match[1])) fail('视频片段范围无效。','INVALID_RANGE',416);
  const first = +match[1], last = Math.min(match[2] ? Number(match[2]) : Infinity, first + chunk - 1);
  return { first, last, header:'bytes=' + first + '-' + last };
}

// Only fixed CDN paths found in the cached post are valid. No arbitrary URL,
// browser headers, credentials or redirects are accepted by this endpoint.
export async function getFeedMedia(media, kind, range, { resolve = resolvePublicTarget, request = pinnedRequest } = {}) {
  const video = kind === 'video', avatar = kind === 'avatar';
  const source = kind === 'poster' && media?.type === 'video' ? media.poster :
    kind === media?.type && (kind === 'image' || video || avatar) ? media.url : '';
  const url = avatar ? profileImageUrl(source) : mediaUrl(source,video);
  if (!url) fail('这条媒体请在 X 原帖查看。', 'MEDIA_UNAVAILABLE',404);
  const partial = video && range ? rangeHeader(range) : null;
  const signal = AbortSignal.timeout(12_000);
  const headers = { accept:video ? 'video/mp4' : 'image/webp,image/png,image/jpeg,image/gif' };
  if (partial) headers.range = partial.header;
  let result;
  try {
    const endpoint = await resolve(url,signal);
    const maxBytes = avatar ? 512 * 1024 : partial ? chunk : 12 * 1024 * 1024;
    result = await request(endpoint, { method:'GET', headers, signal }, maxBytes);
  } catch {
    fail('未能加载这条媒体，请在 X 查看。','MEDIA_NETWORK',502);
  }
  const invalid = () => fail('原帖暂时没有可显示的媒体。','MEDIA_FORMAT',502);
  const type = result.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (!result.body?.length || (video ? type !== 'video/mp4' : !imageTypes.has(type))) invalid();
  const output = {
    'Content-Type':type, 'Content-Length':result.body.length, 'Cache-Control':'private, max-age=300',
    'X-Content-Type-Options':'nosniff', 'Cross-Origin-Resource-Policy':'same-origin',
    'Content-Security-Policy':"default-src 'none'; sandbox; frame-ancestors 'none'",
  };
  if (result.status === 206 && partial) {
    const segment = /^bytes (\d{1,12})-(\d{1,12})\/(\d{1,12})$/.exec(result.headers.get('content-range'));
    if (!segment || +segment[1] !== partial.first || +segment[2] > partial.last ||
        +segment[3] <= +segment[2] || +segment[2] - partial.first + 1 !== result.body.length) invalid();
    output['Content-Range'] = segment[0];
  } else if (result.status !== 200) invalid();
  if (video) output['Accept-Ranges']='bytes';
  return { status:result.status, headers:output, body:result.body };
}
