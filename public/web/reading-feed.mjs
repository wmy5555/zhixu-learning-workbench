import { escape as e, safeLink } from './markdown.mjs';
import { empty, icon, notify, routeButton as link } from './ui.mjs';

import { createConnections } from './reading-connections.mjs';

const endpoint = '/api/reading-feed';
const labels = { all:'全部', aihot:'AIHOT', x:'X 正在关注' };
const sources = ['aihot', 'x'];
const size = 5;
const date = new Intl.DateTimeFormat('zh-CN', { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' });
const when = value => value && Number.isFinite(Date.parse(value)) ? date.format(new Date(value)) : '';

function original(url, text) {
  const href = safeLink(url);
  if (!href) return '';
  const { username, password } = new URL(href);
  if (username || password) return '';
  return `<a href="${e(href)}" target="_blank" rel="noreferrer noopener">${text}</a>`;
}

function related(match) {
  if (!match) return '';
  const reason = match.focus ? '你关注的' : '共同提到';
  const target = match.note ? link(e(match.note.title) + ' ↗', 'read/' + match.note.id, 'feed-related-link') : '';
  return `<div class="feed-related"><span>${reason}「${e(match.label)}」</span>${target}</div>`;
}

function article(item, expanded, pending, match) {
  const { source, title, body, author, publishedAt, savedId, url, sourceUrl, reason } = item;
  const via = source === 'aihot' ? original(sourceUrl, 'AIHOT') || 'AIHOT' : 'X';
  const post = source === 'x';
  const text = (body || '').trim();
  const showTitle = title && (!post || !text || title === '媒体帖');
  const showBody = text && (!showTitle || text !== title);
  const more = showBody && text.length > (post ? 165 : 120);
  const excerpt = more && !expanded ? Array.from(text).slice(0, post ? 155 : 110).join('') + '…' : text;
  const save = savedId ? link('已存入 · 阅读 ↗', 'read/' + savedId, 'text-button feed-saved')
    : `<button type="button" class="text-button feed-save" data-feed="save" ${pending ? 'disabled' : ''}>${icon('plus')} ${pending === 'save' ? '正在保存…' : '存入知序'}</button>`;
  return `<article class="feed-item" data-id="${e(item.id)}" aria-busy="${Boolean(pending)}">
    <header><span class="feed-via">${via}</span>${author && author !== 'AIHOT' ? `<span>${e(author)}</span>` : ''}<span>${when(publishedAt)}</span></header>
    ${showTitle ? `<h2>${e(title)}</h2>` : ''}
    ${showBody ? `<p dir="auto" class="${post ? 'feed-post' : 'feed-body'}">${e(excerpt)}</p>` : ''}
    ${more ? `<button type="button" class="feed-expand" data-feed="expand" aria-expanded="${expanded}">${expanded ? '收起' : '展开'}</button>` : ''}
    ${source === 'aihot' && reason && reason !== text && reason !== title ? `<p class="feed-reason"><b>AIHOT 推荐理由</b>${e(reason)}</p>` : ''}
    ${related(match)}
    <footer>${original(url, '打开原文 ↗')}${save}<button type="button" class="text-button" data-feed="hide" ${pending ? 'disabled' : ''}>不感兴趣</button></footer>
  </article>`;
}

export function createReadingFeed(api, refreshBoot, getBoot = () => ({})) {
  let connections;
  let data, host, filter = 'all', offset = 0;
  const expanded = new Set();
  const updating = new Map();
  const writing = new Map();
  const included = () => filter === 'all' ? sources : [filter];
  const visible = () => data.items.filter(item => filter === 'all' || filter === item.source);

  function render() {
    const rows = connections.prioritize(visible());
    if (offset >= rows.length) offset = 0;
    const scope = included();
    const loading = scope.some(key => updating.has(key));
    const warning = scope.includes('x') ? '<p class="feed-note">打开本页时按需更新。X 通过浏览器后台读取“正在关注”的部分帖子，跳过转帖。</p>' : '';
    const status = scope.map(key => {
      const { lastSuccessAt, error } = data.sources[key];
      const label = labels[key];
      if (updating.has(key)) return `<span>${label} 更新中…</span>`;
      if (error) return `<span class="feed-error">${label} · ${e(error)}${when(lastSuccessAt) ? '（上次更新 ' + when(lastSuccessAt) + '）' : ''}</span>`;
      return `<span>${label} · ${when(lastSuccessAt) || '尚未更新'}</span>`;
    }).join('');
    const update = loading ? '更新中…' : filter === 'all' ? '更新全部' : '更新 ' + (filter === 'x' ? 'X' : 'AIHOT');
    const batch = rows.slice(offset, offset + size);
    const list = batch.map(row => article(row, expanded.has(row.id), writing.get(row.id), connections.find(row))).join('');
    const blank = list ? '' : loading ? '<div class="page-loading" role="status"><span></span>正在获取动态…</div>' :
      empty('暂无动态', scope.some(key => data.sources[key].lastSuccessAt || data.sources[key].error)
        ? '可以稍后更新，或切换来源。' : '点「' + update + '」获取最近的内容。');
    return `<header class="page-heading"><div><div class="eyebrow">FOLLOWING</div><h1>关注动态</h1></div>
      <button type="button" data-feed="refresh" class="primary" aria-busy="${loading}" ${loading ? 'disabled' : ''}>${update}</button></header>
      <div class="feed-toolbar">
        <div class="segmented" role="group" aria-label="动态来源">${Object.entries(labels).map(([key, label]) => `<button type="button" data-feed="${key}" aria-pressed="${filter === key}">${label}</button>`).join('')}</div>
        ${rows.length > size ? '<button type="button" class="text-button" data-feed="next">换一批 ↻</button>' : ''}
      </div>
      <div class="feed-status" role="status">${status}</div>${warning}
      <div class="feed-list">${list || blank}</div>`;
  }

  function draw() {
    if (!host?.isConnected || api.getContext().practiceId) return;
    const focus = host.contains(document.activeElement) ? document.activeElement : null;
    const index = focus && [...host.querySelectorAll('article')].indexOf(focus.closest('article'));
    const id = focus?.closest('article')?.dataset.id;
    host.innerHTML = render();
    if (!focus) return;
    const articles = [...host.querySelectorAll('article')];
    const container = id ? articles.find(row => row.dataset.id === id) || articles[index] || articles.at(-1) : host;
    const next = [...(container?.querySelectorAll('button:not(:disabled)') || [])].find(button => button.dataset.feed === focus.dataset.feed && button.dataset.action === focus.dataset.action);
    (next || container?.querySelector('a,button:not(:disabled)') || host.querySelector('[aria-pressed="true"]'))?.focus({preventScroll:true});
  }

  async function update(source) {
    const edits = new Map();
    updating.set(source, edits);
    try {
      const result = await api.post(endpoint + '/refresh', { source });
      // Two requests can finish in either order. Adopt only this source, retaining
      // saves and dismissals made while the browser was fetching its timeline.
      data.sources[source] = result.sources[source];
      const fresh = result.items.filter(row => row.source === source && edits.get(row.id) !== null)
        .map(row => edits.has(row.id) ? { ...row, savedId:edits.get(row.id) } : row);
      data.items = [...fresh, ...data.items.filter(row => row.source !== source)]
        .sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0));
    } catch (error) {
      data.sources[source].error = error.message;
    } finally {
      updating.delete(source);
      draw();
    }
  }

  async function change(item, action) {
    const { id, source } = item;
    writing.set(id, action);
    draw();
    try {
      const { noteId } = await api.post(endpoint + '/' + action, { id });
      if (action === 'hide') {
        data.items = data.items.filter(row => row.id !== id);
        expanded.delete(id);
        updating.get(source)?.set(id, null);
      } else {
        const row = data.items.find(value => value.id === id);
        if (row) row.savedId = noteId;
        updating.get(source)?.set(id, noteId);
        notify('已存入本地知识库。');
        await refreshBoot();
      }
    } catch (error) {
      notify(error.message, true);
    } finally {
      writing.delete(id);
      draw();
    }
  }

  function click(event) {
    const button = event.target.closest('[data-feed]');
    if (!button || button.disabled || api.getContext().practiceId) return;
    const action = button.dataset.feed;
    if (Object.hasOwn(labels, action)) {
      filter = action;
      offset = 0;
    } else if (action === 'refresh') {
      offset = 0;
      for (const source of included()) if (!updating.has(source)) void update(source);
    } else if (action === 'next') {
      offset += size;
    } else {
      const id = button.closest('article').dataset.id;
      const item = data.items.find(row => row.id === id);
      if (!item || writing.has(id)) return;
      if (action === 'expand') {
        if (expanded.has(id)) expanded.delete(id);
        else expanded.add(id);
      } else if (action === 'hide' || action === 'save') {
        return change(item, action);
      }
    }
    draw();
  }

  async function page() {
    if (api.getContext().practiceId) return { html:empty('关注动态仅在正式库开放', '退出练习后即可使用。') };
    if (!updating.size && !writing.size) data = await api.get(endpoint);
    connections = createConnections(getBoot());
    return {
      html:'<link rel="stylesheet" href="/web/reading-feed.css"><section class="reading-feed">' + render() + '</section>',
      bind() {
        host = document.querySelector('#main .reading-feed');
        host.onclick = click;
        // Visiting the page refreshes sources previously activated here. Do not
        // start an authenticated browser from the dashboard or a fresh install.
        let started = false;
        for (const source of included()) {
          const time = Date.parse(data.sources[source].lastSuccessAt);
          if (!updating.has(source) && Date.now() - time > 30 * 60_000) {
            started = true;
            void update(source);
          }
        }
        if (started) draw();
      },
    };
  }
  return { page };
}

let feed;
export function readingFeedPage(api, refreshBoot, getBoot) {
  feed ??= createReadingFeed(api, refreshBoot, getBoot);
  return feed.page();
}
