import { escape as e, safeLink } from './markdown.mjs';
import { icon, routeButton as link } from './ui.mjs';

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
  const chars = Array.from(text);
  const long = chars.length > limit;
  const excerpt = !expanded && long ? chars.slice(0,limit).join('') + '…' : text;
  return `<p dir="auto" class="${css}">${e(excerpt)}</p>` + (long ?
    `<button type="button" class="feed-expand" data-feed="expand" aria-expanded="${expanded}">${expanded ? '收起' : '展开'}</button>` : '');
}

function actions(item, pending) {
  const { savedId, url } = item;
  const save = savedId ? link('已存入 · 阅读 ↗', 'read/' + savedId, 'text-button feed-saved')
    : `<button type="button" class="text-button feed-save" data-feed="save" ${pending ? 'disabled' : ''}>${icon('plus')} ${pending === 'save' ? '正在保存…' : '存入知序'}</button>`;
  return `<footer>${original(url, '打开原文 ↗')}${save}<button type="button" class="text-button" data-feed="hide" ${pending ? 'disabled' : ''}>不感兴趣</button></footer>`;
}

function news(item, expanded) {
  const { title, body, sourceUrl, reason, author, score, category } = item;
  const name = author && author !== 'AIHOT' ? '<strong>' + e(author) + '</strong>' : '';
  const number = Number.isFinite(score) ? '<span class="feed-score">AI 评分 <b>' + e(score) + '</b></span>' : '';
  const badge = types.get(category);
  const summary = body?.trim() === title ? '' : body;
  return `<header>${name}${original(sourceUrl,'AIHOT','feed-via') || 'AIHOT'}${badge ? '<span class="feed-category">'+badge+'</span>' : ''}${number}</header>
    <h3>${original(item.url,e(title)) || e(title)}</h3>
    ${paragraph(summary,expanded,'feed-body',320)}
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

function post(item, expanded) {
  const { author, body, title, displayName, mediaKind, url, quoteText } = item;
  const name = displayName || author || 'X';
  const handle = name !== author && author ? '<span>'+e(author)+'</span>' : '';
  const counts = [['回复',item.replyCount],['转帖',item.repostCount],['喜欢',item.likeCount]]
    .filter(([,value])=>value).map(([label,value])=>e(value)+' '+label).join('　');
  const quoted = quoteText ? '<blockquote dir="auto">'+e(quoteText)+'</blockquote>' : '';
  const attachment = attachments(item) || (media.has(mediaKind) && !quoted ? original(url,media.get(mediaKind)+' ↗','feed-media') : '');
  const repost = item.repostedBy ? '<p class="feed-repost">' + e(item.repostedBy) + '</p>' : '';
  const posted = Number.isFinite(Date.parse(item.publishedAt)) ? '<span>' + new Date(item.publishedAt).toLocaleDateString('zh-CN',{month:'short',day:'numeric'}) + '</span>' : '';
  const initial = (author || '').match(/^@([a-z0-9_])/i)?.[1]?.toUpperCase();
  const avatar = initial ? '<span class="feed-avatar" aria-hidden="true">' + e(initial) + '</span>' : '';
  return `${repost}<header>${avatar}<strong>${e(name)}</strong>${handle}${posted}<span class="feed-x-label">X</span></header>
    ${paragraph(body || (!attachment && !quoted ? title : ''),expanded,'feed-post',420)}
    ${quoted}${attachment}${counts ? '<p class="feed-metrics">'+counts+'</p>' : ''}`;
}

export function article(item, expanded, pending, match) {
  const isPost = item.source === 'x';
  const time = stamp(item.discoveredAt || item.publishedAt);
  return `<article class="feed-item ${isPost ? 'feed-x' : 'feed-aihot'}" data-id="${e(item.id)}" aria-busy="${Boolean(pending)}">
    <div class="feed-clock">${time}</div>
    <div class="feed-copy">${isPost ? post(item,expanded) : news(item,expanded)}${related(match)}${actions(item,pending)}</div>
  </article>`;
}
