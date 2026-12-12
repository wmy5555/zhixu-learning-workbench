import { play, selectTab } from './switch-motion.mjs';
import { channel } from './navigation.mjs';
import { escape as e } from './markdown.mjs';
import { empty, notify } from './ui.mjs';
import { article, excerptLength } from './feed-article.mjs';
import { createConnections } from './reading-connections.mjs';

const endpoint = '/api/reading-feed';
const labels = { all:'全部', aihot:'AIHOT', x:'X 为你推荐' };
const sources = ['aihot', 'x'];
const pageSize = 12;
const date = new Intl.DateTimeFormat('zh-CN', { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' });
const weekday = new Intl.DateTimeFormat('zh-CN', { weekday:'long' });
const when = value => value && Number.isFinite(Date.parse(value)) ? date.format(new Date(value)) : '';
const time = row => Date.parse(row.discoveredAt) || Date.parse(row.publishedAt) || 0;

function day(row) {
  const value = row && time(row);
  if (!value) return '';
  const d = new Date(value);
  const key = [d.getFullYear(), d.getMonth()+1, d.getDate()].map(n => String(n).padStart(2,'0')).join('-');
  return `<h2 class="feed-day"><time datetime="${key}">${d.getMonth()+1}月${d.getDate()}日</time><span>${weekday.format(d)}</span></h2>`;
}

export function createReadingFeed(api, refreshBoot, getBoot = () => ({})) {
  let connections, data, host, observer, visit = 0;
  let rows = [], shown = 0, filter = 'all';
  const positions = new Map(), scrolls = new Map();
  // Only reuse small, unchanged lists during this visit. Never keep playing
  // media, a writing state or an arbitrarily long scrollback alive offscreen.
  const panels = new Map();
  const expanded = new Set(), stale = new Set(), blocked = new Set();
  const updating = new Map(), writing = new Map();
  const included = () => filter === 'all' ? sources : [filter];
  const mounted = () => host?.isConnected && !host.closest?.('[data-navigating]') && !api.getContext().practiceId;
  const pending = () => included().some(key => updating.has(key));
  const available = source => {
    const state = data.sources[source];
    return state.lastSuccessAt && state.hasMore !== false && !stale.has(source);
  };
  const automatic = key => available(key) && !data.sources[key].error && !blocked.has(key);
  const updateLabel = () => filter === 'all' ? '更新全部' : filter === 'x' ? '更新 X' : '更新 AIHOT';

  function visible() {
    if (filter === 'x') return data.items.filter(item => item.source === 'x');
    const sorted = data.items.filter(row => filter === 'all' || row.source === filter)
      .sort((a, b) => time(b) - time(a));
    // Keep the relevant opener within the first day, without splitting older dates.
    const firstDay = day(sorted[0]);
    const first = sorted.slice(0, 15).filter(row => day(row) === firstDay);
    return connections.prioritize(first).concat(sorted.slice(first.length));
  }
  function remember() {
    positions.set(filter, rows.slice(0,shown).map(row => row.id));
  }
  // Lay out up to twelve short items or about four long excerpts at a time.
  // The near-end observer appends another batch if the screen is still empty.
  function batchEnd(start) {
    const limit=Math.min(rows.length,start+pageSize);
    let text=0;
    for(let i=start;i<limit;i++){
      const row=rows[i];
      const limitForRow=excerptLength[row.source];
      text+=row.media?.length ? limitForRow : Math.min(row.body?.length || row.title?.length || 0,limitForRow);
      if(i-start>=3 && text>=4*excerptLength.aihot)return i+1;
    }
    return limit;
  }
  // The router restores scrollY after mounting. Keep each filter's loaded
  // prefix in its original order, including on the way back from the reader.
  function restore() {
    const ordered = visible();
    const byId = new Map(ordered.map(row => [row.id, row]));
    const retained = (positions.get(filter) || []).map(id => byId.get(id)).filter(Boolean);
    const rendered = new Set(retained.map(row => row.id));
    rows = retained.concat(ordered.filter(row => !rendered.has(row.id)));
    shown = Math.max(batchEnd(0),retained.length);
  }
  function card(row) {
    return article(row, expanded.has(row.id), writing.get(row.id), connections.find(row));
  }
  function renderRows(start, end) {
    let previous = day(rows[start-1]), markup = '';
    for (const row of rows.slice(start, end)) {
      const heading = filter === 'x' ? '' : day(row);
      if (heading !== previous) markup += heading;
      markup += card(row);
      previous = heading;
    }
    return markup;
  }
  function status() {
    return included().map(key => {
      const { lastSuccessAt, error } = data.sources[key];
      const label = labels[key];
      if (updating.has(key)) return `<span>${label} ${updating.get(key).more ? '加载中' : '更新中'}…</span>`;
      if (error) return `<span class="feed-error">${label} · ${e(error)}${when(lastSuccessAt) ? '（上次更新 ' + when(lastSuccessAt) + '）' : ''}</span>`;
      return `<span>${label} · ${when(lastSuccessAt) || '尚未更新'}</span>`;
    }).join('');
  }
  function tail() {
    const scope = included();
    if (pending()) return '<span>正在获取动态…</span>';
    const local = shown < rows.length;
    const retry = !local && scope.some(key => available(key) && data.sources[key].error);
    const failure = scope.filter(key => data.sources[key].error)
      .map(key => `<span class="feed-error">${labels[key]} · ${e(data.sources[key].error)}</span>`).join('');
    if (local || scope.some(available)) {
      return (local ? '' : failure) + `<button type="button" class="text-button" data-feed="more">${retry ? '重试加载' : '加载更多'}</button>`;
    }
    if (failure) return failure + '<button type="button" class="text-button" data-feed="retry">重试更新</button>';
    return rows.length ? '<span>已看到最后一条</span>' : empty('暂无动态', '点「' + updateLabel() + '」获取最近的内容。');
  }

  function controls() {
    const button = host.querySelector('[data-feed="refresh"]');
    const refreshing = included().some(key => updating.has(key) && !updating.get(key).more);
    button.disabled = pending();
    button.setAttribute('aria-busy', String(refreshing));
    button.textContent = refreshing ? '更新中…' : updateLabel();
    host.querySelector('.feed-status').innerHTML = status();
    host.querySelector('.feed-tail').innerHTML = tail();
  }

  function observe() {
    observer?.disconnect();
    if (!mounted() || document.hidden || pending()) return;
    const auto = included().some(automatic);
    if (shown >= rows.length && !auto) return;
    observer?.observe(host.querySelector('.feed-tail'));
  }

  function leave() {
    if (mounted()) return;
    panels.clear();
    observer?.disconnect();
    document.removeEventListener('visibilitychange', observe);
    window.removeEventListener('zhixu:web-page', leave);
    host = null;
  }

  function append(focusNew) {
    const start = shown;
    shown = batchEnd(start);
    const list = host.querySelector('.feed-list');
    if (shown > start) list.insertAdjacentHTML('beforeend', renderRows(start, shown));
    controls();
    if (focusNew) {
      const first = list.querySelectorAll('article')[start];
      const target = first?.querySelector('a,button:not(:disabled)') || host.querySelector('.feed-tail button');
      target?.focus();
    }
    observe();
  }

  function reset() {
    panels.clear();
    restore();
    host.querySelector('.feed-list').innerHTML = renderRows(0, shown);
    controls();
    observe();
  }

  function more(manual) {
    if (!mounted() || pending() || (!manual && document.hidden)) return;
    const focused = manual && document.activeElement?.dataset?.feed === 'more';
    if (shown < rows.length) return append(focused);
    const wanted = included().filter(manual ? available : automatic);
    if (wanted.length) request(wanted, true, focused);
  }

  async function update(source, more) {
    const edits = new Map();
    updating.set(source, { edits, more });
    const cursor = data.sources[source].cursor || '';
    try {
      const result = more ? await api.post(endpoint + '/more', { source, cursor }) :
        await api.post(endpoint + '/refresh', { source });
      const state = result.sources[source];
      data.sources[source] = state;
      if (state.error) return;
      stale.delete(source);
      blocked.delete(source);
      // Adopt just this response's source. A late page cannot undo a save or
      // dismissal made while the browser was fetching the other timeline.
      const incoming = result.items.filter(row => row.source === source && edits.get(row.id) !== null)
        .map(row => edits.has(row.id) ? { ...row, savedId:edits.get(row.id) } : row);
      if (more) {
        const known = new Set(data.items.map(row => row.id));
        const fresh = incoming.filter(row => !known.has(row.id) && known.add(row.id));
        data.items.push(...fresh);
        if (!fresh.length || cursor === state.cursor) blocked.add(source);
      } else {
        data.items = incoming.concat(data.items.filter(row => row.source !== source));
      }
    } catch (error) {
      const expired = error.code === 'FEED_CURSOR';
      if (expired) stale.add(source);
      data.sources[source].error = expired ? '内容已变化，请点更新。' : error.message;
    } finally {
      if (!more) {
        updating.delete(source);
        if (mounted() && included().includes(source)) {
          if (data.sources[source].error) {
            controls();
            observe();
          } else {
            if ((globalThis.scrollY || 0) > 160) remember();
            else positions.delete(filter);
            reset();
          }
        }
      }
    }
  }

  async function request(keys, more, focused = false) {
    panels.clear();
    const origin = host;
    const scope = filter;
    observer?.disconnect();
    const active = keys.filter(key => !updating.has(key));
    const jobs = active.map(key => update(key, more));
    controls();
    await Promise.all(jobs);
    if (!more) return;
    active.forEach(key => updating.delete(key));
    if (!mounted() || !active.some(key => included().includes(key))) return;
    // Mix both providers only after their page settles. Never move an article
    // already on screen, even when the slower provider returns newer posts.
    const known = new Set(rows.map(row => row.id));
    const fresh = data.items.filter(row => included().includes(row.source) && !known.has(row.id));
    rows.push(...(filter === 'x' ? fresh : fresh.sort((a,b) => time(b) - time(a))));
    append(focused && origin === host && filter === scope && document.activeElement === document.body);
  }

  function feedback(node, frames, duration = 200) {
    play(node,frames,duration);
  }

  function redrawItem(id, restore) {
    panels.clear();
    if (!mounted()) return;
    const node = [...host.querySelectorAll('article[data-id]')].find(el => el.dataset.id === id);
    if (!node) return;
    const item = rows.find(row => row.id === id);
    const next = node.nextElementSibling;
    if (item) {
      node.outerHTML = card(item);
    } else {
      if (node.previousElementSibling?.matches('.feed-day') && !next?.matches('article')) node.previousElementSibling.remove();
      node.remove();
      if (restore === 'hide') feedback(next,[{opacity:.55,transform:'translateY(12px)'},{opacity:1,transform:'none'}]);
      controls();
      observe();
    }
    if (!restore) return;
    const replacement = item ? [...host.querySelectorAll('article[data-id]')].find(el => el.dataset.id === id) : next;
    if (restore === 'save' && item?.savedId) feedback(replacement?.querySelector('.feed-saved'),
      [{opacity:.3,transform:'translateY(3px) scale(.95)'},{opacity:1,transform:'none'}],240);
    if (document.activeElement && document.activeElement !== document.body) return;
    (replacement?.querySelector(`[data-feed="${restore}"]:not(:disabled)`) ||
      replacement?.querySelector('a,button:not(:disabled)') || host.querySelector('[aria-pressed="true"]'))?.focus({preventScroll:true});
  }

  async function change(item, action) {
    const { id, source } = item;
    writing.set(id, action);
    redrawItem(id);
    try {
      const { noteId } = await api.post(endpoint + '/' + action, { id });
      if (action === 'hide') {
        data.items = data.items.filter(row => row.id !== id);
        const index = rows.findIndex(row => row.id === id);
        if (index >= 0 && index < shown) shown--;
        rows = rows.filter(row => row.id !== id);
        expanded.delete(id);
        updating.get(source)?.edits.set(id, null);
      } else {
        const row = data.items.find(value => value.id === id);
        if (row) row.savedId = noteId;
        updating.get(source)?.edits.set(id, noteId);
        notify('已存入本地知识库。');
        await refreshBoot();
      }
    } catch (error) {
      notify(error.message, true);
    } finally {
      writing.delete(id);
      redrawItem(id, action);
    }
  }

  function switchSource(action, button) {
    const list = host.querySelector('.feed-list');
    const reusable = list.isConnected && shown <= pageSize && !updating.size && !writing.size &&
      !list.querySelector('video,.feed-assets');
    if (reusable) panels.set(filter,{list,rows,shown});
    remember();
    const top=globalThis.scrollY || 0;
    scrolls.set(filter,top);
    filter = action;
    const tabs = host.querySelector('.feed-toolbar .segmented');
    if (tabs) selectTab(tabs,button,'aria-pressed');
    host.querySelector('.feed-note').hidden = filter === 'aihot';
    const saved = panels.get(filter);
    if (saved) {
      panels.delete(filter);
      rows = saved.rows;
      shown = saved.shown;
      list.replaceWith(saved.list);
    } else {
      restore();
      const next = reusable ? list.cloneNode(false) : list;
      next.innerHTML = renderRows(0,shown);
      if (reusable) list.replaceWith(next);
    }
    controls();
    observe();
    feedback(host.querySelector('.feed-list'),[{opacity:.8,transform:'translateY(5px)'},{opacity:1,transform:'none'}],165);
    const target=scrolls.get(filter)||0;
    if(target!==top)globalThis.scrollTo?.({top:target,behavior:'instant'});
  }

  function click(event) {
    const button = event.target.closest('[data-feed]');
    if (!button || button.disabled || api.getContext().practiceId) return;
    const action = button.dataset.feed;
    if (Object.hasOwn(labels, action)) {
      if (filter === action) return;
      switchSource(action,button);
    } else if (action === 'refresh' || action === 'retry') {
      const keys = included().filter(key => action === 'refresh' || data.sources[key].error);
      if (!pending()) request(keys, false);
    } else if (action === 'more') {
      more(true);
    } else {
      const id = button.closest('article').dataset.id;
      const item = data.items.find(row => row.id === id);
      if (!item || writing.has(id)) return;
      if (action === 'expand') {
        if (expanded.has(id)) expanded.delete(id);
        else expanded.add(id);
        redrawItem(id, action);
      } else if (action === 'hide' || action === 'save') {
        return change(item, action);
      }
    }
  }

  async function page() {
    const current = ++visit;
    if (api.getContext().practiceId) return { html:empty('关注动态仅在正式库开放', '退出练习后即可使用。') };
    observer?.disconnect();
    panels.clear();
    remember();
    if (!updating.size && !writing.size) {
      const next = await api.get(endpoint);
      // An earlier channel switch can finish after a newer visit. Do not let
      // that response replace the live rows behind the new page's controls.
      if (current !== visit) return {html:''};
      for (const key of sources) {
        if (next.sources[key].cursor !== data?.sources[key].cursor) {
          stale.delete(key);
          blocked.delete(key);
        } else if (stale.has(key)) next.sources[key].error = data.sources[key].error;
      }
      data = next;
    }
    connections = createConnections(getBoot());
    restore();
    return {
      html:`<section class="reading-feed">
        <header class="page-heading"><div class="zx-chapters zx-feed-channels"><h1 class="visually-hidden">动态</h1>${channel(true)}</div>
          <button type="button" data-feed="refresh" class="primary">${updateLabel()}</button></header>
        <div class="feed-toolbar"><div class="segmented" role="group" aria-label="动态来源">
          ${Object.entries(labels).map(([key,label]) => `<button type="button" data-feed="${key}" aria-pressed="${filter === key}">${label}</button>`).join('')}
        </div></div>
        <div class="feed-status" role="status">${status()}</div>
        <p class="feed-note" ${filter === 'aihot' ? 'hidden' : ''}>「不感兴趣」只在知序内隐藏该条。</p>
        <div class="feed-list">${renderRows(0, shown)}</div>
        <div class="feed-tail" role="status">${tail()}</div>
      </section>`,
      bind() {
        host = document.querySelector('#main .reading-feed');
        host.onclick = click;
        const tabs=host.querySelector('.feed-toolbar .segmented');
        if(tabs)selectTab(tabs,tabs.querySelector('[aria-pressed="true"]'),'aria-pressed',false);
        host.addEventListener?.('error', event => {
          if (event.target.matches?.('.feed-avatar img')) event.target.remove();
          const slot = event.target.closest?.('.feed-asset');
          if (slot) slot.classList.add('feed-asset-unavailable');
        }, true);
        if (typeof IntersectionObserver !== 'undefined') {
          const tail = host.querySelector('.feed-tail');
          observer = new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting && entry.target === tail && tail.isConnected)) more(false);
          }, { rootMargin:'0px 0px 480px' });
          document.addEventListener('visibilitychange', observe);
          globalThis.window?.addEventListener('zhixu:web-page', leave);
        }
        const due = included().filter(key => {
          const state = data.sources[key];
          return !state.error && Date.now() - Date.parse(state.lastSuccessAt) > 30 * 60_000;
        });
        if (!document.hidden && shown <= pageSize && !pending() && due.length) request(due, false);
        else {
          controls();
          observe();
        }
      },
    };
  }
  return { page };
}

// The router restores scroll immediately after mounting. A link inside the
// replaced main element can leave long lists unstyled during that measurement.
let feed, styles;
function feedStyles() {
  return new Promise((resolve, reject) => {
    const sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = '/web/reading-feed.css';
    sheet.onload = () => resolve();
    sheet.onerror = () => {
      sheet.remove();
      styles = null;
      reject(new Error('动态样式未能加载，请重新打开。'));
    };
    document.head.append(sheet);
  });
}
export async function readingFeedPage(api, refreshBoot, getBoot) {
  feed ??= createReadingFeed(api, refreshBoot, getBoot);
  const [page] = await Promise.all([feed.page(), styles ??= feedStyles()]);
  return page;
}
