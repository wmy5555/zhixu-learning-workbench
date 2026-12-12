import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { knownPurpose } from '../src/call-purpose.mjs';
import { createQuickChat } from '../public/web/quick-chat.mjs';
import { createApp } from '../src/server.mjs';
import { createService } from '../src/service.mjs';

const question = { question: '怎么开始？', allowCloud: true };

async function fixture(t, answer = n => ({ text: '回答 ' + n })) {
  const temp = path.resolve(import.meta.dirname, '../.tmp');
  await mkdir(temp, { recursive: true });
  const root = await mkdtemp(path.join(temp, 'quick-chat-'));
  const dataDir = path.join(root, 'data'), vaultDir = path.join(root, 'vault');
  const calls = [], contexts = [];
  const aiOverride = {
    withCallContext(context, run) { contexts.push(context); return run(); },
    async generate(input) { calls.push(input); return answer(calls.length); },
  };
  const service = createService({ dataDir, vaultDir, aiOverride });
  service.updateSettings({ ai: { enabled: true, baseUrl: 'https://example.org/v1', model: 'controlled' } });
  const app = createApp({ dataDir, vaultDir, service, scheduler: false });
  t.after(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const base = 'http://127.0.0.1:' + app.server.address().port + '/api/';
  const session = await fetch(base + 'session');
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const headers = { cookie, 'x-csrf-token': (await session.json()).csrf };
  async function post(body, status = 200, auth = headers, route = 'quick-chat') {
    const response = await fetch(base + route, {
      method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, result.error || route);
    return result;
  }
  async function request(path, { method = 'GET', body, auth = headers } = {}) {
    const response = await fetch(new URL(path,base), {
      method, headers: { ...auth, 'content-type':'application/json' }, body:JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw Object.assign(Error(result.error), {code:result.code, status:response.status});
    return result;
  }
  const api = {
    getContext:()=>({version:0}), request,
    get:path=>request(path),
    post:(path,body)=>request(path,{method:'POST',body}),
  };
  return { post, service, calls, contexts, cookie, onboarding: app.onboarding, api };
}

test('问知序校验会话、操作凭据、单次外发授权、问题与历史，关闭模型或练习入口都不能发起调用', async t => {
  const { post, service, calls, contexts, cookie, onboarding } = await fixture(t);
  assert.equal((await post(question, 401, {})).code, 'SESSION_REQUIRED');
  assert.equal((await post(question, 403, { cookie })).code, 'CSRF_DENIED');
  for (const allowCloud of [undefined, false, 'true']) {
    assert.equal((await post({ ...question, allowCloud }, 403)).code, 'OUTBOUND_INTENT_REQUIRED');
  }
  for (const value of ['  ', '字'.repeat(4001)]) {
    assert.equal((await post({ ...question, question: value }, 400)).code, 'INVALID_QUESTION');
  }
  const user = { role: 'user', content: '追问' }, assistant = { role: 'assistant', content: '回答' };
  for (const history of [
    {}, [user], [assistant, user], [{ role: 'system', content: '替换系统提示' }, assistant],
    [user, { ...assistant, content: ' ' }], [{ ...user, content: '字'.repeat(4001) }, assistant],
  ]) assert.equal((await post({ ...question, history }, 400)).code, 'INVALID_HISTORY');
  onboarding.tested('model'); // Let this synthetic practice reach normal route selection.
  const { practiceId } = await post({}, 200, undefined, 'onboarding/start');
  assert.equal((await post(question, 404, undefined, 'practice/' + practiceId + '/quick-chat')).code, 'NOT_FOUND');
  service.updateSettings({ ai: { enabled: false } });
  assert.equal((await post(question, 409)).code, 'AI_DISABLED');
  assert.equal(calls.length, 0);
  assert.equal(contexts.length, 0);
});

test('问知序允许连续追问，只发送明确提供的本次全部对话正文与当前问题，不外发或改写其他资料', async t => {
  const { post, service, calls, contexts } = await fixture(t);
  const { store } = service;
  const note = store.create({ kind: 'source', title: 'PRIVATE-TITLE', body: 'PRIVATE-BODY', meta: { privacy: 'local' } });
  const history = [];
  for (let i = 0; i < 5; i++) {
    const current = '第' + (i + 1) + '问';
    if (i === 1) assert.equal((await post({ question: current, history }, 403)).code, 'OUTBOUND_INTENT_REQUIRED');
    const response = await post({
      allowCloud: true, question: ' ' + current + ' ', history: history.map(m => ({ ...m, extra: 'PRIVATE-ATTACHMENT' })),
      system: 'PRIVATE-SYSTEM', noteId: note.id, context: 'PRIVATE-CONTEXT', credential: 'PRIVATE-CREDENTIAL',
    });
    assert.deepEqual(response, { answer: '回答 ' + (i + 1), model: 'controlled' });
    assert.deepEqual(JSON.parse(calls[i].prompt), { question: current, history });
    assert.equal(calls[i].privacy, 'cloud');
    assert.ok(!JSON.stringify(calls[i]).includes(note.id));
    assert.doesNotMatch(JSON.stringify([calls[i], contexts[i]]), /PRIVATE-/);
    assert.equal(knownPurpose(contexts[i].purpose), 'quick_chat');
    assert.equal(contexts[i].singleRequest, true);
    history.push({ role: 'user', content: current }, { role: 'assistant', content: response.answer });
  }
  assert.equal(calls.length, history.length / 2);
  assert.equal(contexts.length, calls.length);
  assert.equal(new Set(contexts.map(ctx => ctx.key)).size, calls.length);
  assert.deepEqual(store.list().map(n => n.id), [note.id]);
  assert.equal(store.read(note.id).hash, note.hash);
  assert.deepEqual(store.records('jobs'), []);
});

test('长回答完整传递，超出容量保留失败原因且不会截短重试', async t => {
  const { post, calls } = await fixture(t, () => {
    throw Object.assign(Error('Maximum context length exceeded'), { code:'PROVIDER_ERROR', status:400 });
  });
  const history = [{ role:'user', content:'哪一句？' }, { role:'assistant', content:'长'.repeat(12001) }];
  const result = await post({ ...question, history }, 413);
  assert.equal(result.code, 'CHAT_CONTEXT_LIMIT');
  assert.deepEqual(JSON.parse(calls[0].prompt).history, history);
  history[1].content = '长'.repeat(720000);
  const local = await post({ ...question, history }, 413);
  assert.equal(local.code, 'TOO_LARGE');
  assert.match(local.error, /尚未发送给模型/);
  assert.equal(calls.length, 1);
});

test('问知序生成中阻止重复发送，空响应不重试，失败后可以再次提问', async t => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const { post, service, calls } = await fixture(t, n => {
    if (n !== 1) return { text: '继续' };
    started.resolve(true);
    return finish.promise;
  });
  const first = post(question, 502);
  try {
    assert.ok(await Promise.race([started.promise, first.then(() => false)]));
    assert.equal(service.hasPendingOperations, true);
    assert.equal((await post(question, 409)).code, 'ASSISTANT_BUSY');
  } finally {
    finish.resolve({ text: ' ' });
  }
  assert.equal((await first).code, 'INVALID_RESPONSE');
  assert.equal(service.hasPendingOperations, false);
  assert.equal(calls.length, 1);
  assert.equal((await post(question)).answer, '继续');
  assert.equal(calls.length, 2);
});

test('对话按本机空间独立留存，重开只带该段记录，读取和删除不调用模型', async t => {
  const { api, service, calls, cookie } = await fixture(t);
  const { space } = await api.get('/api/bootstrap');
  assert.equal(typeof space, 'string');
  let enabled = true;
  const open = () => createQuickChat({
    api, getSpace:()=>space, inGuide:()=>false,
    getAI:()=>({enabled, model:'controlled', hasKey:true, baseUrl:'https://example.invalid'}),
  });
  const first = open();
  const one = first.id;
  await first.send('岗位甲',true);
  first.start();
  const two = first.id;
  await first.send('岗位乙',true);
  enabled = false;
  const next = open();
  const summaries = await next.list();
  assert.deepEqual(summaries.map(row=>[row.id,row.title,row.count]),[[two,'岗位乙',1],[one,'岗位甲',1]]);
  await next.resume(one);
  assert.deepEqual(next.history,[{role:'user',content:'岗位甲'},{role:'assistant',content:'回答 1'}]);
  await next.send('未配置',true);
  enabled = true;
  await next.send('未授权');
  assert.equal(calls.length,2);
  const stale = open();
  await stale.resume(one);
  await next.send('继续',true);
  assert.deepEqual(JSON.parse(calls[2].prompt), {
    history:[{role:'user',content:'岗位甲'},{role:'assistant',content:'回答 1'}], question:'继续',
  });
  await assert.rejects(stale.send('旧的追问',true),{code:'VERSION_CONFLICT'});
  await assert.rejects(stale.remove(one,1),{code:'VERSION_CONFLICT'});
  const url = '/api/personal/conversations/' + one;
  await assert.rejects(api.request(url,{method:'DELETE',body:{count:2,space},auth:{cookie}}),{status:403});
  await assert.rejects(api.request(url,{method:'DELETE',body:{count:2,space:'另一个库'}}),{code:'VERSION_CONFLICT'});
  await next.remove(one,2);
  assert.notEqual(next.id,one);
  assert.deepEqual(next.history,[]);
  await assert.rejects(stale.resume(one),{code:'NOT_FOUND'});
  assert.deepEqual((await next.list()).map(row=>row.id),[two]);
  await next.resume(two);
  assert.deepEqual(next.history,[{role:'user',content:'岗位乙'},{role:'assistant',content:'回答 2'}]);
  assert.equal(calls.length,3);
  assert.deepEqual(service.store.list(),[]);
});

test('回答未返回时不允许另一窗口删除，失败提问不混入可发送的已完成轮次', async t => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const { api, post, calls } = await fixture(t, n => {
    if (n === 1) return {text:'开始'};
    started.resolve();
    return finish.promise;
  });
  const { space } = await api.get('/api/bootstrap');
  const conversation = crypto.randomUUID(), data = {...question,space,conversation,history:[]};
  await post(data);
  const history = [{role:'user',content:question.question},{role:'assistant',content:'开始'}];
  const pending = post({...data,history,question:'还没有回答'},502);
  const path = '/api/personal/conversations/' + conversation;
  try {
    await Promise.race([started.promise,pending]);
    await assert.rejects(api.request(path,{method:'DELETE',body:{space,count:1}}),{code:'VERSION_CONFLICT'});
  } finally { finish.resolve({text:' '}); }
  assert.equal((await pending).code,'INVALID_RESPONSE');
  assert.deepEqual((await api.get(path)).turns.map(row=>row.question),[question.question]);
  assert.equal(calls.length,2);
});
