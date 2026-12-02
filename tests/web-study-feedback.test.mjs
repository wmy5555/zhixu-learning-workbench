import test from 'node:test';
import assert from 'node:assert/strict';
import { modal } from '../public/web/ui.mjs';
import { createStudyWorkspace } from '../public/web/study-workspace.mjs';
import { watchStudyFeedback, feedbackPending } from '../public/web/study-feedback.mjs';

function harness(read) {
  const timers = new Map(), updates = [], delays = [];
  let key = 0, current = true;
  const { stop, refresh } = watchStudyFeedback({ read, isCurrent: () => current,
    onReady: value => updates.push(value),
    schedule(fn, delay) { delays.push(delay); timers.set(++key, fn); return key; },
    cancel(id) { timers.delete(id); },
  });
  return { timers, updates, delays, stop, refresh, leave() { current = false; }, async tick() {
    assert.equal(timers.size, 1, 'only one poll may be scheduled');
    const [id, fn] = timers.entries().next().value; timers.delete(id); await fn();
  } };
}

test('pending feedback updates once when the answer is graded, then stops polling', async () => {
  const ready = { status: 'feedback', pendingJobId: null, turns: [{ feedback: { assessment: 'correct' } }] };
  const values = [{ status: 'awaiting_feedback', pendingJobId: 'job' }, ready];
  const h = harness(async () => values.shift());
  await h.tick(); assert.equal(h.updates.length, 0);
  await h.tick(); assert.deepEqual(h.updates, [ready]); assert.equal(h.timers.size, 0);
  assert.equal(feedbackPending({ status: 'reading', pendingJobId: 'job' }), true);
  assert.equal(feedbackPending({ status: 'completed' }), false);
});

test('leaving while a read is in flight aborts it and ignores its late response', async () => {
  let resolve, signal;
  const h = harness(s => { signal = s; return new Promise(r => { resolve = r; }); });
  const pending = h.tick(); h.stop();
  assert.equal(signal.aborted, true);
  resolve({ status: 'feedback' }); await pending;
  assert.equal(h.updates.length, 0); assert.equal(h.timers.size, 0);
});

test('a stale page cannot apply feedback even if a request ignores abort', async () => {
  let resolve;
  const h = harness(() => new Promise(r => { resolve = r; }));
  const pending = h.tick(); h.leave(); resolve({ status: 'feedback' }); await pending;
  assert.equal(h.updates.length, 0); assert.equal(h.timers.size, 0);
});

test('temporary read failure retries with backoff and recovers without AI writes', async () => {
  let reads = 0;
  const h = harness(async () => { if (!reads++) throw Error('offline'); return { status: 'feedback' }; });
  await h.tick(); assert.deepEqual(h.delays, [1000, 2000]);
  await h.tick(); assert.equal(h.updates.length, 1); assert.equal(h.timers.size, 0);
});

test('checking the waiting turn manually shares an in-flight poll and announces just one result', async () => {
  let reads = 0, complete;
  const h = harness(() => { reads++; return new Promise(resolve => { complete = resolve; }); });
  const first = h.refresh();
  await h.refresh();
  assert.equal(reads, 1);
  assert.equal(h.timers.size, 0);
  complete({ status: 'feedback' });
  await first;
  await h.refresh();
  assert.equal(reads, 1);
  assert.equal(h.updates.length, 1);
});

test('navigation cancels a scheduled read before it starts', () => {
  const h = harness(() => assert.fail('must not read after navigation'));
  h.stop(); assert.equal(h.timers.size, 0);
});

test('mounting the study page publishes the session and gives each answer form one request ID', async t => {
  const session = { id: 'session-1', noteId: 'n1', status: 'reading', turns: [], material: '一份材料', question: '为什么？' };
  const loaded = [], writes = [], form = {};
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { querySelector: selector => selector === '#answer-form' ? form : null } });
  t.after(() => {
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete globalThis.document;
  });
  let save;
  const study = createStudyWorkspace({
    api: {
      get: async path => { assert.equal(path, '/api/study/session-1'); return session; },
      post: async (path, body) => { writes.push({ path, body }); },
    },
    noteTitle: () => '我的知识',
    setSession: value => loaded.push(value),
    bindAnswer(node, id, handler) { assert.equal(node, form); assert.equal(id, session.id); save = handler; },
  });
  const page = await study.page(session.id);
  assert.deepEqual(loaded, []);
  assert.match(page.html, /id="learning-material"/);
  page.bind();
  assert.deepEqual(loaded, [session]);
  await save('我的解释');
  await save('我的解释');
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0], writes[1]);
  assert.equal(writes[0].path, '/api/study/session-1/answer');
  assert.equal(writes[0].body.answer, '我的解释');
  assert.equal(writes[0].body.hintUsed, false);
  assert.match(writes[0].body.requestId, /^[0-9a-f-]{36}$/);
});

test('a waiting session completed elsewhere announces completion and rescues only the disappearing focus', async t => {
  const waiting = { id: 's1', turns: [{ id: 't1', answer: '我的回答' }], question: '为什么？', status: 'awaiting_feedback', pendingJobId: 'job' };
  const completed = { ...waiting, status: 'completed', pendingJobId: null, completion: { abandoned: true, reason: '用户结束了未完成练习。' } };
  for (const inside of [true, false]) {
    await t.test(inside ? 'waiting control' : 'unaffected control', async t => {
      let refresh, panel, focusOptions, scrolled;
      const trigger = {}, elsewhere = {};
      const announcement = { textContent: '回答已保存，正在等待反馈。' };
      const title = { focus(options) { focusOptions = options; document.activeElement = title; } };
      const nodes = {
        '.waiting-note': {
          contains: node => node === trigger,
          insertAdjacentHTML(_where, html) { panel = html; },
          remove() { if (document.activeElement === trigger) document.activeElement = null; },
        },
        '.learning-question h2': { textContent: waiting.question },
        '.page-heading h1 + p': {},
        '.feedback-announcement': announcement,
        '.completion-note h2': title,
        '[data-refresh-feedback]': { addEventListener(_event, fn) { refresh = fn; } },
      };
      const host = { isConnected: true, querySelector: key => nodes[key], querySelectorAll: () => [{ dataset: { turn: 't1' } }] };
      const document = { querySelector: key => key === '#main' ? host : null, activeElement: inside ? trigger : elsewhere };
      const window = { scrollY: 220, scrollTo(options) { scrolled = options; } };
      for (const [key, value] of Object.entries({ document, window })) {
        const old = Object.getOwnPropertyDescriptor(globalThis, key);
        Object.defineProperty(globalThis, key, { value, configurable: true });
        t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
      }
      const snapshots = [waiting, completed];
      const study = createStudyWorkspace({
        api: { get: () => snapshots.shift() }, view: () => ({ sequence: 1, route: 'study/s1' }),
        noteTitle: () => '合成练习', setSession() {},
      });
      t.after(study.leave);
      (await study.page('s1')).bind();
      await refresh();
      assert.match(panel, /class="completion-note"/);
      assert.equal(announcement.textContent, '本轮学习已结束。');
      assert.match(panel, /<h2 tabindex="-1">/);
      assert.equal(document.activeElement, inside ? title : elsewhere);
      assert.deepEqual(focusOptions, inside ? { preventScroll: true } : undefined);
      assert.deepEqual(scrolled, { top: 220, behavior: 'instant' });
    });
  }
});

test('closing a study dialog restores its explicit trigger even when loading disabled the button', t => {
  const restored = [];
  const trigger = { isConnected: true, focus: options => restored.push(options) };
  const dialog = new EventTarget();
  Object.assign(dialog, {
    setAttribute() {}, querySelector: () => new EventTarget(), showModal() {}, remove() {},
  });
  const document = { activeElement: null, createElement: () => dialog, body: { append() {} } };
  for (const [name, value] of Object.entries({ document, matchMedia: () => ({ matches: true }) })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  modal('回到本轮原文', '合成材料', { trigger }).dispatchEvent(new Event('close'));
  assert.deepEqual(restored, [{ preventScroll: true }]);
});

// Exercise the real finish handler without booting the rest of the application.
import vm from 'node:vm';
import fs from 'node:fs';
function finishHarness({ accept = true, post = async () => {} } = {}) {
  const source = fs.readFileSync(new URL('../public/web/main.mjs', import.meta.url), 'utf8');
  const handler = source.match(/async function actions\(control\) \{[\s\S]*?\n\}/)[0];
  const state = { dirty: true, saving: 0, sequence: 1 }, form = { inert: false }, calls = [];
  const scope = vm.createContext({ state, confirm: async () => accept,
    endpoint: (...parts) => parts.join('/'), api: { post: async () => { calls.push('post'); return post(); } },
    refreshBoot: async () => { calls.push('bootstrap'); }, go: async () => { calls.push('go'); },
  });
  const act = vm.runInContext('(' + handler + ')', scope);
  return { state, form, calls, run: () => act({ dataset: { action: 'finish', id: 'synthetic' }, closest: selector => selector === 'form' ? form : null }) };
}
test('finish cancellation keeps the draft and never posts', async () => {
  const h = finishHarness({ accept: false }); await h.run();
  assert.deepEqual(h.calls, []); assert.equal(h.state.dirty, true); assert.equal(h.form.inert, false);
});
test('finish locks input until completion and restores the form afterwards', async () => {
  let release, entered; const started = new Promise(r => { entered = r; });
  const h = finishHarness({ post: () => { entered(); return new Promise(r => { release = r; }); } });
  const pending = h.run(); await started;
  assert.equal(h.form.inert, true); assert.equal(h.state.saving, 1);
  release(); await pending;
  assert.deepEqual(h.calls, ['post', 'bootstrap', 'go']); assert.equal(h.state.dirty, false);
  assert.equal(h.form.inert, false); assert.equal(h.state.saving, 0);
});
test('finish request failure retains the draft and unlocks editing', async () => {
  const h = finishHarness({ post: async () => { throw Error('offline'); } });
  await assert.rejects(h.run(), /offline/);
  assert.deepEqual(h.calls, ['post']); assert.equal(h.state.dirty, true);
  assert.equal(h.form.inert, false); assert.equal(h.state.saving, 0);
});
