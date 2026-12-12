import { escape as e, safeLink, codePointPrefix } from './markdown.mjs';
import { icon, routeButton as link } from './ui.mjs';

export const excerptLength = { aihot:320, x:420 };

const types = new Map(Object.entries({
  'ai-models':'模型', 'ai-products':'产品', industry:'行业', paper:'论文', tip:'教程', opinion:'观点'
}));
const media = new Map([['image','查看图片'], ['quote','查看引用'], ['video','观看视频']]);
const clock = new Intl.DateTimeFormat('zh-CN', {hour:'2-digit', minute:'2-digit', hour12:false});
function stamp(value) {
  return value && Number.isFinite(Date.parse(value)) ? '<time datetime="' + e(value) + '">' + clock.format(new Date(value)) + '</time>' : '';
}

function original(url, text, css = '') {
  const href = safeLink(url);
  if (!href) return '';
  const { username, password } = new URL(href);
  if (username || password) return '';
  return `<a href="${e(href)}" target="_blank" rel="noreferrer noopener" class="${css}">${text}</a>`;
}

function related(match) {
  if (!match) return '';
  const reason = match.focus ? '你关注的' : '共同提到';
  const target = match.note ? link(e(match.note.title) + ' ↗', 'read/' + match.note.id, 'feed-related-link') : '';
  return `<div class="feed-related"><span>${reason}「${e(match.label)}」</span>${target}</div>`;
}

function paragraph(text, expanded, css, limit) {
  if (!text) return '';
  const sample = codePointPrefix(text,limit);
  const long = text.length > sample.length;
  const excerpt = !expanded && long ? sample + '…' : text;
  return `<p dir="auto" class="${css}">${e(excerpt)}</p>` + (long ?
    `<button type="button" class="feed-expand" data-feed="expand" aria-expanded="${expanded}">${expanded ? '收起' : '展开'}</button>` : '');
}

function actions(item, pending, metrics = '') {
  const { savedId, url } = item;
  const save = savedId ? link('已存入 · 阅读 ↗', 'read/' + savedId, 'text-button feed-saved')
    : `<button type="button" class="text-button feed-save" data-feed="save" ${pending ? 'disabled' : ''}>${icon('plus')} ${pending === 'save' ? '正在保存…' : '存入知序'}</button>`;
  const think = item.body || (item.source!=='x' && item.title) ? link('想一想','story/post-'+item.id,'text-button feed-think') : '';
  const hide = `<button type="button" class="text-button" data-feed="hide" title="仅在知序隐藏这条动态" ${pending ? 'disabled' : ''}>不感兴趣</button>`;
  return item.source === 'x'
    ? `<footer>${metrics}<div class="feed-local">${save}${think}${hide}</div></footer>`
    : `<footer>${original(url, '打开原文 ↗')}${save}${think}${hide}</footer>`;
}

function news(item, expanded) {
  const { title, body, sourceUrl, reason, author, score, category } = item;
  const name = author && author !== 'AIHOT' ? '<strong>' + e(author) + '</strong>' : '';
  const number = Number.isFinite(score) ? '<span class="feed-score">AI 评分 <b>' + e(score) + '</b></span>' : '';
  const badge = types.get(category);
  const summary = body?.trim() === title ? '' : body;
  return `<header>${name}${original(sourceUrl,'AIHOT','feed-via') || 'AIHOT'}${badge ? '<span class="feed-category">'+badge+'</span>' : ''}${number}</header>
    <h3>${original(item.url,e(title)) || e(title)}</h3>
    ${paragraph(summary,expanded,'feed-body',excerptLength.aihot)}
    ${reason && reason !== body && reason !== title ? '<p class="feed-reason"><b>推荐理由</b>'+e(reason)+'</p>' : ''}`;
}

function attachments(item) {
  if (!Array.isArray(item.media) || !/^x-\d{1,22}$/.test(item.id)) return '';
  const html = item.media.slice(0,4).map((asset,index) => {
    const path = '/api/reading-feed/media/' + item.id + '/' + index + '/';
    const picture = (type, alt) => `<img src="${path + type}" alt="${e(alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer">`;
    const unavailable = original(item.url, '前往 X 查看 ↗', 'feed-asset-fallback');
    let content;
    if (asset.type === 'image' && asset.url) {
      content = '<a class="feed-photo" href="' + path + 'image" target="_blank" rel="noopener noreferrer">' + picture('image',asset.alt || '查看帖子图片 ' + (index+1)) + '</a>';
    } else if (asset.type === 'video' && asset.url) {
      content = `<video controls playsinline preload="none" aria-label="播放帖子视频" ${asset.poster ? 'poster="' + path + 'poster"' : ''} src="${path}video"></video>`;
    } else if (asset.type === 'video' && asset.poster) {
      content = original(item.url, picture('poster',asset.alt || '') + '<span>在 X 播放 ↗</span>', 'feed-poster');
    }
    return content ? '<div class="feed-asset">' + content + unavailable + '</div>' : '';
  }).filter(Boolean);
  return html.length ? '<div class="feed-assets media-' + html.length + '">' + html.join('') + '</div>' : '';
}

// Statistics are read-only. The two buttons next to them act on Zhixu only.
const counters = [
  ['replyCount','回复','M21 11.4c0 5-4.4 9-9.7 9H4l2.2-3A8.3 8.3 0 0 1 3 11.1C3 6.4 6.9 3 12 3s9 3.6 9 8.4Z'],
  ['repostCount','转帖','m2 9 4-4 4 4M6 5v11q0 3 3 3h4m9-4-4 4-4-4m4 4V8q0-3-3-3h-4'],
  ['likeCount','喜欢','M12 21C5 16.1 2.5 12.5 2.5 8.8a5.4 5.4 0 0 1 9.5-3.5 5.4 5.4 0 0 1 9.5 3.5C21.5 12.5 19 16.1 12 21Z'],
  ['viewCount','浏览','M4 20V10m5 10V3m5 17V7m5 13v-6'],
];
function postStats(item) {
  const stats = counters.map(([key,label,path]) => {
    const value = item[key];
    if (value == null || value === '') return '';
    const description = e(value) + ' ' + label;
    return `<span title="${description}" role="img" aria-label="${description}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>${e(value)}</span>`;
  }).join('');
  return stats ? '<div class="feed-metrics">' + stats + '</div>' : '';
}

function postTime(value) {
  const date = new Date(value);
  if (!value || !Number.isFinite(+date)) return '';
  const minutes = Math.floor((Date.now() - date) / 60000);
  const age = minutes >= 0 && minutes < 1440
    ? minutes < 1 ? '刚刚' : minutes < 60 ? minutes+'分钟' : Math.floor(minutes / 60)+'小时'
    : date.toLocaleDateString('zh-CN',{year:date.getFullYear()===new Date().getFullYear()?undefined:'numeric',month:'short',day:'numeric'});
  return `<time datetime="${date.toISOString()}" title="${e(date.toLocaleString('zh-CN'))}">· ${e(age)}</time>`;
}

function identity(displayName, author, verified) {
  const name = displayName || author || 'X';
  const badge = verified === true ? '<svg class="feed-verified" viewBox="0 0 20 20" role="img" aria-label="X 已认证"><path d="M10 0 13 2 16.6 2.6 17.8 6 20 10 17.8 14 16.6 17.4 13 18 10 20 7 18 3.4 17.4 2.2 14 0 10 2.2 6 3.4 2.6 7 2Z"/><path d="m5.6 10 3 3 5.8-6"/></svg>' : '';
  const handle = author && author !== name ? '<bdi class="feed-handle" title="' + e(author) + '">' + e(author) + '</bdi>' : '';
  const text = '<strong dir="auto" title="' + e(name) + '">' + e(name) + '</strong>' + badge + handle;
  return /^@\w{1,15}$/.test(author) ? original('https://x.com/'+author.slice(1),text,'feed-author') : '<span class="feed-author">'+text+'</span>';
}

function post(item, expanded, pending, match) {
  const { author, body, title, displayName, mediaKind, url, quoteText, quoteAuthor, quoteDisplayName } = item;
  const quoteName = quoteAuthor ? identity(quoteDisplayName,quoteAuthor) : '';
  const quoted = quoteText ? '<blockquote>'+quoteName+'<div dir="auto">'+e(quoteText)+'</div></blockquote>' : '';
  const attachment = attachments(item) || (media.has(mediaKind) && !quoted ? original(url,media.get(mediaKind)+' ↗','feed-media') : '');
  const repost = item.repostedBy ? '<div class="feed-repost" dir="auto">' + e(item.repostedBy) + '</div>' : '';
  const initial = (author || '').match(/^@([a-z0-9_])/i)?.[1]?.toUpperCase() || 'X';
  const picture = item.avatarUrl && /^x-\d{1,22}$/.test(item.id)
    ? `<img src="/api/reading-feed/media/${item.id}/0/avatar" width="40" height="40" loading="lazy" referrerpolicy="no-referrer" alt="">` : '';
  const open = original(url,'<span>X 原帖 ↗</span>','feed-original');
  return `${repost}<div class="feed-avatar" aria-hidden="true">${initial}${picture}</div>
    <div class="feed-copy"><header>${identity(displayName,author,item.verified)}${postTime(item.publishedAt)}${open}</header>
    ${paragraph(body || (!attachment && !quoted ? title : ''),expanded,'feed-post',excerptLength.x)}
    ${quoted}${attachment}${related(match)}${actions(item,pending,postStats(item))}</div>`;
}

export function article(item, expanded, pending, match) {
  const isPost = item.source === 'x';
  const content = isPost ? post(item,expanded,pending,match) :
    `<div class="feed-clock">${stamp(item.discoveredAt || item.publishedAt)}</div>
    <div class="feed-copy">${news(item,expanded)}${related(match)}${actions(item,pending)}</div>`;
  return `<article class="feed-item ${isPost ? 'feed-x' : 'feed-aihot'}" data-id="${e(item.id)}" aria-busy="${Boolean(pending)}">${content}</article>`;
}
