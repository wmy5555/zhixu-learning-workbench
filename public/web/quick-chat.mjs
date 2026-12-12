import { icon, confirm } from './ui.mjs';
import { markdown } from './markdown.mjs';

// Only text typed here and completed pairs belong to this tab's next request.
export function createQuickChat({ api, getAI, inGuide }) {
  let history = [], pending = false;
  function available() { return !inGuide() && !api.getContext().practiceId; }
  function configured() {
    const ai = getAI();
    return Boolean(ai?.enabled && ai.hasKey && ai.model && ai.baseUrl);
  }
  async function send(value, consent = false) {
    if (!available() || !configured() || consent !== true || pending) return;
    const question = value.trim();
    if (!question || question.length > 4000) return;
    const { version } = api.getContext();
    pending = true;
    try {
      const response = await api.post('/api/quick-chat', { question, history, allowCloud:true });
      if (!available() || version !== api.getContext().version) throw Error('已切换学习空间。');
      const answer = response.answer;
      if (typeof answer !== 'string' || !answer.trim()) throw Error('没有收到可显示的回答。');
      history = [...history, { role:'user', content:question }, { role:'assistant', content:answer }];
      return answer;
    } finally {
      pending = false;
    }
  }
  return {
    available, configured, send,
    get pending() { return pending; },
    clear() {
      if (pending) return;
      history = [];
    },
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
    <button type="button" class="text-button" id="quick-chat-clear">清空对话</button>
    <button type="button" class="icon-button" id="quick-chat-close" aria-label="收起对话" title="收起对话">${icon('close')}</button>
  </header>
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
      <p id="quick-chat-policy">将本次完整对话发给模型，可能产生费用。</p>
      <button type="submit" class="primary" id="quick-chat-send" aria-keyshortcuts="Control+Enter Meta+Enter" aria-describedby="quick-chat-policy" title="同意并发送（Ctrl / ⌘ + Enter）">同意并发送 ${icon('arrow')}</button>
    </div>
  </form>`;

  const find = selector => panel.querySelector(selector);
  const log = find('#quick-chat-log'), intro = find('#quick-chat-intro');
  const input = find('textarea'), send = find('#quick-chat-send'), clear = find('#quick-chat-clear');
  const progress = find('#quick-chat-progress'), error = find('#quick-chat-error');
  const form = find('form'), scroll = find('.quick-chat-history');
  let composing = false, count = 0, unseen;

  function controls() {
    const configured = chat.configured();
    input.readOnly = chat.pending;
    send.disabled = !chat.available() || !configured || !input.value.trim() || chat.pending;
    clear.disabled = chat.pending || !log.childElementCount && !input.value;
    progress.hidden = !chat.pending;
    intro.hidden = Boolean(log.childElementCount);
    find('#quick-chat-config').hidden = configured;
    open.classList.toggle('chat-busy', chat.pending);
  }
  function sync() {
    open.hidden = !chat.available();
    if (open.hidden) {
      if (panel.open) panel.close();
      panel.remove();
    } else if (!panel.isConnected) document.body.append(panel);
    const dock = document.querySelector('.reader-top .actions') || document.querySelector('#main .feed-toolbar') || document.body;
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
    input.focus({preventScroll:true});
  }
  function message(role, text) {
    const node = document.createElement('div');
    node.className = 'quick-chat-' + role;
    node.setAttribute('role', 'group');
    node.setAttribute('aria-label', role === 'user' ? '我的提问' : '知序的回答');
    if (role === 'user') node.textContent = text;
    else node.innerHTML = markdown(text, { prefix:'quick-response-' + (++count) }).html;
    log.append(node);
    // Animate only this delivery. Reopening the drawer keeps earlier turns still.
    if (panel.open && node.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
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
    const row = message('user', draft.trim());
    input.value = '';
    error.hidden = true;
    const response = chat.send(draft, true);
    controls();
    scroll.scrollTop = scroll.scrollHeight;
    input.focus({preventScroll:true});
    try {
      const answer = await response;
      const reveal = scroll.scrollHeight - scroll.scrollTop <= scroll.clientHeight + 36;
      const reply = message('answer', answer);
      if (!panel.open) unseen = reply;
      else if (reveal) scroll.scrollTop = reply.offsetTop - 10;
    } catch (reason) {
      row.remove();
      input.value = draft;
      error.textContent = reason.message || '这次提问没有完成。';
      if (reason.code === 'CHAT_CONTEXT_LIMIT' || reason.code === 'TOO_LARGE') {
        const restart = document.createElement('a');
        restart.href = '/?chat=1#today';
        restart.target = '_blank';
        restart.rel = 'noopener noreferrer';
        restart.textContent = '另开对话 ↗';
        error.append(' ', restart);
      }
      error.hidden = false;
    } finally {
      controls();
    }
  };
  input.oninput = controls;
  input.oncompositionstart = () => { composing = true; };
  input.oncompositionend = () => { composing = false; };
  input.onkeydown = event => {
    if (composing || event.isComposing || event.keyCode === 229 || event.repeat) return;
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !send.disabled) {
      event.preventDefault();
      form.requestSubmit(send);
    }
  };
  clear.onclick = async () => {
    if (chat.pending || !await confirm('清空本次对话？','这个页面内的聊天记录和输入草稿都会清空。','清空')) return;
    chat.clear();
    unseen = null;
    log.replaceChildren();
    input.value = '';
    error.hidden = true;
    controls();
    input.focus();
  };
  find('#quick-chat-settings').onclick = async () => {
    close();
    if (await options.go('settings')) document.getElementById('settings-ai')?.scrollIntoView({block:'start'});
  };
  open.onclick = show;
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
  window.addEventListener('zhixu:web-page', sync);
  new MutationObserver(sync).observe(document.body, {attributes:true, attributeFilter:['class']});
  sync();
  if (options.startOpen) show();
}
