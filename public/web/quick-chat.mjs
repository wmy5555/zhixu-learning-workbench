import { icon, confirm } from './ui.mjs';
import { markdown, escape as e } from './markdown.mjs';

const personal = '/api/personal';
const endpoint = id => personal + '/conversations/' + encodeURIComponent(id);
const spaceChanged = () => Error('已切换学习空间，请重新打开对话。');

// Only the open conversation is ever sent. An inactive draft stays in this tab.
export function createQuickChat({ api, getAI, getSpace, inGuide }) {
  let history = [], id = crypto.randomUUID(), scope = getSpace(), pending = '';
  function available() { return !inGuide() && !api.getContext().practiceId && Boolean(getSpace()); }
  function configured() {
    const ai = getAI();
    return Boolean(ai?.enabled && ai.hasKey && ai.model && ai.baseUrl);
  }
  function syncSpace() {
    if (!available() || getSpace() === scope) return false;
    scope = getSpace();
    history = [];
    id = crypto.randomUUID();
    return true;
  }
  async function request(action, run) {
    const { version } = api.getContext(), space = scope;
    if (!available() || space !== getSpace()) throw spaceChanged();
    if (pending) throw Error('请等当前操作完成。');
    pending = action;
    try {
      const result = await run();
      if (!available() || version !== api.getContext().version || space !== getSpace() ||
          result.space !== undefined && result.space !== space) throw spaceChanged();
      return result;
    } finally { pending = ''; }
  }
  async function send(value, consent = false) {
    if (!available() || !configured() || consent !== true || pending) return;
    const question = value.trim();
    if (!question || question.length > 4000) return;
    const { answer } = await request('send', () => api.post('/api/quick-chat', {
      conversation:id, space:scope, question, history, allowCloud:true,
    }));
    if (typeof answer !== 'string' || !answer.trim()) throw Error('没有收到可显示的回答。');
    history = [...history, { role:'user', content:question }, { role:'assistant', content:answer }];
    return answer;
  }
  async function resume(target) {
    const result = await request('load', () => api.get(endpoint(target)));
    if (result.id !== target || result.space !== scope) throw spaceChanged();
    history = result.turns.flatMap(({question, answer}) => [
      { role:'user', content:question }, { role:'assistant', content:answer },
    ]);
    id = target;
  }
  function start(target = crypto.randomUUID()) {
    if (pending || !available()) return;
    id = target;
    history = [];
  }
  async function remove(target, count) {
    if (count) await request('remove', () => api.request(endpoint(target), {
      method:'DELETE', body:{ space:scope, count },
    }));
    if (id === target) start();
  }
  async function list() {
    const result = await request('list', () => api.get(personal));
    if (result.space !== scope) throw spaceChanged();
    return result.conversations;
  }
  return {
    available, configured, send, resume, list, remove, start, syncSpace,
    get id() { return id; },
    get history() { return history; },
    get pending() { return Boolean(pending); },
    get sending() { return pending === 'send'; },
  };
}

export function mountQuickChat(options) {
  const chat = createQuickChat(options);
  const open = document.createElement('button');
  open.id = 'quick-chat-open';
  open.type = 'button';
  open.setAttribute('aria-label', '问知序');
  open.setAttribute('aria-haspopup', 'dialog');
  open.setAttribute('aria-controls', 'quick-chat');
  open.setAttribute('aria-expanded', 'false');
  open.innerHTML = icon('chat') + '<span>问知序</span>';

  const panel = document.createElement('dialog');
  panel.id = 'quick-chat';
  panel.setAttribute('aria-labelledby','quick-chat-heading');
  panel.innerHTML = `<header>
    <h2 id="quick-chat-heading">${icon('leaf')}问知序</h2>
    <button type="button" class="text-button" id="quick-chat-browse" aria-controls="quick-chat-archive" aria-expanded="false">历史</button>
    <button type="button" class="text-button" id="quick-chat-new">${icon('plus')}新对话</button>
    <button type="button" class="icon-button" id="quick-chat-close" aria-label="收起对话" title="收起对话">${icon('close')}</button>
  </header>
  <section id="quick-chat-archive" aria-labelledby="quick-chat-label" hidden>
    <h3 id="quick-chat-label">历史对话</h3>
    <p id="quick-chat-list-status" role="status"></p>
    <ul id="quick-chat-list"></ul>
  </section>
  <div class="quick-chat-history">
    <div id="quick-chat-intro">${icon('leaf')}<p>想从哪个问题聊起？</p></div>
    <div id="quick-chat-log" role="log" aria-label="本次对话"></div>
    <p id="quick-chat-progress" role="status" hidden><span class="status-pulse"></span>当前回答生成中…</p>
  </div>
  <form autocomplete="off">
    <p id="quick-chat-error" role="alert" hidden></p>
    <div id="quick-chat-config" hidden>请先连接文本 AI。<button type="button" class="text-button" id="quick-chat-settings">前往设置 ↗</button></div>
    <label class="quick-chat-editor">
      <textarea id="quick-chat-question" aria-label="向知序提问" aria-describedby="quick-chat-policy" rows="3" spellcheck="false" maxlength="4000" placeholder="写下你的问题…"></textarea>
    </label>
    <div class="quick-chat-sendbar">
      <p id="quick-chat-policy">问答保存在本机。发送当前完整对话给模型，可能产生费用。</p>
      <button type="submit" class="primary" id="quick-chat-send" aria-keyshortcuts="Control+Enter Meta+Enter" aria-describedby="quick-chat-policy" title="同意并发送（Ctrl / ⌘ + Enter）">同意并发送 ${icon('arrow')}</button>
    </div>
  </form>`;

  const find = selector => panel.querySelector(selector);
  const log = find('#quick-chat-log'), intro = find('#quick-chat-intro');
  const input = find('textarea'), send = find('#quick-chat-send');
  const progress = find('#quick-chat-progress'), error = find('#quick-chat-error');
  const form = find('form'), scroll = find('.quick-chat-history');
  const list = find('#quick-chat-list'), listStatus = find('#quick-chat-list-status');
  const history = find('#quick-chat-browse'), fresh = find('#quick-chat-new');
  const archive = find('#quick-chat-archive');
  const drafts = new Map();
  let composing = false, count = 0, unseen, browsing = false;
  const changed = () => window.dispatchEvent(new Event('zhixu:chat-changed'));

  function remember() {
    if (input.value) drafts.set(chat.id,input.value);
    else drafts.delete(chat.id);
  }
  panel.hasUnsavedInput = () => Boolean(input.value || drafts.size);
  function controls() {
    const configured = chat.configured();
    input.readOnly = chat.pending;
    input.disabled = !configured;
    send.disabled = !chat.available() || !configured || !input.value.trim() || chat.pending || browsing;
    history.disabled = fresh.disabled = chat.pending;
    history.setAttribute('aria-expanded',String(browsing));
    history.textContent = browsing ? '返回对话' : '历史';
    progress.hidden = !chat.sending;
    intro.hidden = Boolean(log.childElementCount);
    find('#quick-chat-config').hidden = configured;
    open.classList.toggle('chat-busy', chat.sending);
    archive.hidden = !browsing;
    scroll.hidden = form.hidden = browsing;
    list.inert = chat.pending;
  }
  function sync() {
    open.hidden = !chat.available();
    if (open.hidden) {
      if (panel.open) panel.close();
      panel.remove();
    } else {
      if (!panel.isConnected) document.body.append(panel);
      if (chat.syncSpace()) {
        drafts.clear();
        list.replaceChildren();
        resetView();
      }
      controls();
    }
    const dock = document.querySelector('.reader-top .actions') || document.querySelector('#ask-slot') || document.body;
    if (open.parentNode !== dock) dock.append(open);
  }
  function close() {
    panel.close();
    open.setAttribute('aria-expanded', 'false');
    if (!open.hidden) open.focus({ preventScroll:true });
  }
  function show() {
    if (!chat.available() || panel.open || document.querySelector('dialog[open]')) return;
    controls();
    if (desktop.matches) panel.show();
    else panel.showModal();
    open.setAttribute('aria-expanded','true');
    if (unseen) {
      scroll.scrollTop = unseen.offsetTop - 10;
      unseen = null;
    }
    focusChat();
  }
  function message(role, text, animate = true) {
    const node = document.createElement('div');
    node.className = 'quick-chat-' + role;
    node.setAttribute('role', 'group');
    node.setAttribute('aria-label', role === 'user' ? '我的提问' : '知序的回答');
    if (role === 'user') node.textContent = text;
    else node.innerHTML = markdown(text, { prefix:'quick-response-' + (++count) }).html;
    log.append(node);
    // Animate only this delivery. Reopening the drawer keeps earlier turns still.
    if (animate && panel.open && node.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const outgoing = role === 'user';
      if (outgoing) send.querySelector('svg')?.animate([
        { transform:'none', opacity:1 },
        { transform:'translate(-2px, 1px) rotate(-12deg)', opacity:1, offset:.2 },
        { transform:'translate(8px, -5px) rotate(-24deg)', opacity:0, offset:.53 },
        { transform:'translate(-4px, 2px)', opacity:0, offset:.54 },
        { transform:'none', opacity:1 },
      ], { duration:340, easing:'ease-in-out' });
      node.animate([
        { opacity:0, transform:outgoing ? 'translate(2px, 7px)' : 'translateY(4px)' },
        { opacity:1, transform:'none' },
      ], { duration:outgoing ? 210 : 250, easing:'cubic-bezier(.16,1,.3,1)' });
    }
    return node;
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (!panel.open || composing || send.disabled || event.submitter !== send ||
        !chat.available() || !chat.configured() || chat.pending) return;
    const draft = input.value;
    if (!draft.trim() || draft.length > 4000) return;
    const id = chat.id;
    const row = message('user', draft.trim());
    input.value = '';
    error.hidden = true;
    const response = chat.send(draft, true);
    controls();
    scroll.scrollTop = scroll.scrollHeight;
    input.focus({preventScroll:true});
    try {
      const answer = await response;
      if (id !== chat.id) return;
      drafts.delete(id);
      error.hidden = true;
      changed();
      const reveal = scroll.scrollHeight - scroll.scrollTop <= scroll.clientHeight + 36;
      const reply = message('answer', answer);
      if (!panel.open) unseen = reply;
      else if (reveal) scroll.scrollTop = reply.offsetTop - 10;
    } catch (reason) {
      if (id !== chat.id) return;
      row.remove();
      input.value = draft;
      error.textContent = reason.message || '这次提问没有完成。';
      if (reason.code === 'CHAT_CONTEXT_LIMIT' || reason.code === 'TOO_LARGE') {
        const restart = document.createElement('button');
        restart.type = 'button';
        restart.className = 'text-button';
        restart.textContent = '带着问题新建对话';
        restart.onclick = () => {
          const value = input.value;
          start();
          input.value = value;
          controls();
        };
        error.append(' ', restart);
      }
      error.hidden = false;
    } finally {
      controls();
    }
  };
  input.oninput = () => { remember(); controls(); };
  input.oncompositionstart = () => { composing = true; };
  input.oncompositionend = () => { composing = false; };
  input.onkeydown = event => {
    if (composing || event.isComposing || event.keyCode === 229 || event.repeat) return;
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !send.disabled) {
      event.preventDefault();
      form.requestSubmit(send);
    }
  };
  function focusChat() {
    if (panel.open) (browsing ? history : input.disabled ? fresh : input).focus({preventScroll:true});
  }
  function resetView() {
    unseen = null;
    log.replaceChildren();
    for (const {role,content} of chat.history) message(role === 'user' ? 'user' : 'answer', content, false);
    input.value = drafts.get(chat.id) || '';
    error.hidden = true;
    browsing = false;
    controls();
    scroll.scrollTop = scroll.scrollHeight;
    focusChat();
  }
  function problem(reason) {
    const target = browsing ? listStatus : error;
    target.textContent = reason.message || '没有完成操作，请重试。';
    target.hidden = false;
    controls();
  }
  function start(target) {
    if (chat.pending || composing) return;
    remember();
    chat.start(target);
    resetView();
  }
  async function select(id) {
    if (chat.pending || composing) return;
    remember();
    try {
      const loading = chat.resume(id);
      controls();
      await loading;
      resetView();
    } catch (reason) { problem(reason); }
  }
  function conversationRow({id, count, title, updatedAt}) {
    const item = document.createElement('li');
    const date = count ? new Date(updatedAt).toLocaleDateString('zh-CN',{month:'short',day:'numeric'}) : '';
    const note = [drafts.has(id) && '本页草稿', date, count && count+' 轮'].filter(Boolean).join(' · ');
    item.innerHTML = `<button type="button" class="quick-chat-resume" ${id===chat.id?'aria-current="true"':''}>
      <span>${e(title.slice(0,100).trim() || '未发送的草稿')}</span><small>${e(note)}</small>
      </button><button type="button" class="text-button quick-chat-delete" aria-label="删除对话 ${e(title.slice(0,30))}">删除</button>`;
    item.firstElementChild.onclick = () => count ? select(id) : start(id);
    item.lastElementChild.onclick = () => deleteConversation(id, count);
    return item;
  }
  async function deleteConversation(id, count) {
    const space = options.getSpace();
    const copy = count ? '将从本机对话历史中移除这段问答，并清除它在本页的草稿。' : '这份尚未发送的草稿将被移除。';
    if (!await confirm(count ? '删除这段对话？' : '删除这份草稿？',copy,'删除') ||
        space !== options.getSpace() || !panel.open || !browsing || !chat.available() || chat.pending) return;
    try {
      const current = id === chat.id;
      const removing = chat.remove(id, count);
      controls();
      await removing;
      drafts.delete(id);
      if (current) resetView();
      if (count) changed();
      await browse();
    } catch (reason) { problem(reason); }
  }
  async function browse() {
    if (chat.pending || composing) return;
    remember();
    browsing = true;
    list.replaceChildren();
    listStatus.textContent = '正在读取对话…';
    listStatus.hidden = false;
    try {
      const loading = chat.list();
      controls();
      const rows = await loading;
      const saved = new Set(rows.map(row => row.id));
      for (const [id,draft] of drafts) {
        if (!saved.has(id)) rows.unshift({id, title:draft, count:0});
      }
      listStatus.hidden = Boolean(rows.length);
      listStatus.textContent = rows.length ? '' : '还没有对话。发出第一个问题后，完整的问答会留在这里。';
      for (const row of rows) list.append(conversationRow(row));
      controls();
      if (panel.open) (list.querySelector('.quick-chat-resume') || history).focus({preventScroll:true});
    } catch (reason) { problem(reason); }
  }
  fresh.onclick = () => start();
  history.onclick = () => {
    if (!browsing) return browse();
    browsing = false;
    controls();
    focusChat();
  };
  find('#quick-chat-settings').onclick = async () => {
    close();
    if (await options.go('settings')) document.getElementById('settings-ai')?.scrollIntoView({block:'start'});
  };
  open.onclick = () => panel.open ? close() : show();
  find('#quick-chat-close').onclick = close;
  panel.onclose = () => {
    composing = false;
    if (!panel.open) open.setAttribute('aria-expanded','false');
  };
  panel.oncancel = event => { if (composing) event.preventDefault(); };
  panel.onclick = event => {
    if (event.target === panel && event.clientX < panel.getBoundingClientRect().left) close();
  };
  document.addEventListener('keydown', event => {
    if (!panel.open || event.key !== 'Escape' || composing || event.isComposing || event.keyCode === 229 ||
        document.querySelector('dialog[open]:not(#quick-chat)')) return;
    event.preventDefault();
    close();
  }, true);
  // Keep native modal containment on narrow screens, including after resizing.
  const desktop = matchMedia('(min-width: 1280px)');
  desktop.addEventListener('change', () => {
    if (!panel.open || document.querySelector('dialog[open]:not(#quick-chat)')) return;
    panel.close();
    show();
  });
  window.addEventListener('zhixu:chat', ({detail}) => {
    if (document.querySelector('dialog[open]:not(#quick-chat)')) return;
    sync();
    show();
    if (!panel.open) return;
    if (chat.pending) {
      if (detail?.id || detail?.new) problem(Error('请等当前操作完成，再切换对话。'));
      return;
    }
    if (detail?.id) select(detail.id);
    else if (detail?.new) start();
    else if (browsing) history.click();
  });
  window.addEventListener('zhixu:web-page', sync);
  new MutationObserver(sync).observe(document.body, {attributes:true, attributeFilter:['class']});
  sync();
  if (options.startOpen) show();
}
