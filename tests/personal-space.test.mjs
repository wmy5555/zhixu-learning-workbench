import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { createClient } from '../public/web/api.mjs';
import { continuation, lastWork, snapshot, sourceTopic } from '../public/web/scenarios.mjs';
import { createApp } from '../src/server.mjs';
import { createService } from '../src/service.mjs';

const personal = '/api/personal';
const preferences = personal + '/preferences';
const topic = sourceTopic({
  id:'x-987', source:'x', body:'演示中十秒识别一批票据。', url:'https://example.invalid/post/987',
});
const entry = personal + '/entries/' + topic.key;
const initial = space => ({space, revision:null, story:snapshot(topic), answers:[], stage:'think', draft:'我想看出错以后'});
const answer = (kind,text) => ({ kind, text, at:new Date().toISOString() });
const conflict = {code:'VERSION_CONFLICT'};

async function fixture(t) {
  const temp = path.resolve(import.meta.dirname,'../.tmp');
  await mkdir(temp,{recursive:true});
  const root = await mkdtemp(path.join(temp,'personal-space-'));
  let app, base, calls = 0;
  const aiOverride = { async generate() { calls++; assert.fail('个人记录不得调用模型'); } };
  t.after(async () => {
    await app?.close();
    await rm(root,{recursive:true,force:true});
    assert.equal(calls,0);
  });
  function browser() {
    let cookie = '';
    return createClient(async (url, options) => {
      const response = await fetch(base+url, {...options, headers:{...options.headers, cookie}});
      if (url==='/api/session') cookie = response.headers.get('set-cookie').split(';')[0];
      return response;
    });
  }
  async function open(folder='vault') {
    await app?.close();
    const dataDir = path.join(root,'data'), vaultDir = path.join(root,folder);
    const service = createService({dataDir,vaultDir,aiOverride});
    service.updateSettings({ai:{enabled:true,model:'controlled',baseUrl:'https://example.invalid'}});
    app = createApp({dataDir,vaultDir,service,scheduler:false});
    app.server.listen(0,'127.0.0.1');
    await once(app.server,'listening');
    base = 'http://127.0.0.1:' + app.server.address().port;
    return browser();
  }
  const api = await open();
  const {space} = await api.get('/api/bootstrap');
  return {api,space,base,browser,open,app};
}

test('情景草稿跨刷新和重启续接，保留多次判断、尝试、作品及来源，移除后不再出现', async t => {
  const {api,space,browser,open,app} = await fixture(t);
  const draft = await api.put(entry,initial(space));
  assert.equal(draft.draftKind,'judgment');
  const fresh = await browser().get(personal);
  assert.deepEqual(fresh.entries,[draft]);
  const resumed = continuation(fresh.entries, fresh.preferences);
  assert.equal(resumed.active,true);
  assert.equal(resumed.topic.key,topic.key);
  const answers = [
    {...answer('choice','先看失败示例'),choice:0},
    answer('judgment','我更关心能否发现错误。'),
    answer('judgment','还要考虑核对的时间。'),
    answer('attempt','试做十批，逐次计时。'),
  ];
  const work = await api.put(entry,{...draft,answers,stage:'try',draftKind:'work',draft:'  验收条件\n保留这行  '});
  assert.equal(work.createdAt,draft.createdAt);
  assert.notEqual(work.revision,draft.revision);
  assert.deepEqual(app.service.store.list(),[]);
  assert.deepEqual(app.service.store.records('jobs'),[]);
  const next = await open();
  const [restored] = (await next.get(personal)).entries;
  assert.deepEqual(restored,work);
  assert.equal(restored.draft,'  验收条件\n保留这行  ');
  assert.equal(restored.draftKind,'work');
  answers.push(answer('work','耗时包括返工，漏报必须为零。'),answer('reflection','下次试不同票据。'));
  const done = await next.put(entry,{...restored,answers,stage:'done',draft:''});
  const saved = await browser().get(personal);
  assert.deepEqual(saved.entries[0].answers,answers);
  assert.equal(lastWork(saved.entries[0]),answers.at(-2).text);
  assert.deepEqual(saved.entries[0].story,snapshot(topic));
  assert.notEqual(continuation(saved.entries,saved.preferences)?.topic.key,topic.key);
  const deletion = {space,revision:done.revision};
  assert.deepEqual(await next.remove(entry,deletion),{removed:true});
  await assert.rejects(next.remove(entry,deletion), conflict);
  await assert.rejects(next.put(entry,done), conflict);
  assert.deepEqual((await browser().get(personal)).entries,[]);
});

test('资料主动选用与取消、隐藏与恢复均留在本库，不改写原文或增加任务', async t => {
  const {api,space,app,open} = await fixture(t);
  const note = app.service.store.create({kind:'source',title:'读工具演示',body:'保留原段落',meta:{privacy:'local'}});
  const own = sourceTopic(note,true);
  const original = await api.get(personal);
  assert.deepEqual(original.preferences.sources,[]);
  const featured = continuation([],original.preferences)?.topic.feature?.edition;
  const prefs = await api.put(preferences,{
    ...original.preferences,space,sources:[note.id],hidden:[topic.key],dismissed:featured || '',
  });
  const localPath = personal+'/entries/'+own.key;
  const local = await api.put(localPath,{...initial(space),story:snapshot(own)});
  assert.equal(local.story.origin,'note');
  assert.equal(local.story.sourceId,note.id);
  assert.equal(app.service.store.read(note.id).hash,note.hash);
  assert.deepEqual(app.service.store.records('plans'),[]);
  assert.deepEqual(app.service.store.records('jobs'),[]);
  const other = await open('other');
  const outside = await other.get(personal);
  assert.notEqual(outside.space,space);
  assert.deepEqual(outside.entries,[]);
  assert.deepEqual(outside.preferences,original.preferences);
  await assert.rejects(other.put(localPath,local),conflict);
  await assert.rejects(other.put(preferences,{...prefs,space}),conflict);
  const back = await open();
  assert.deepEqual((await back.get(personal)).preferences,prefs);
  const cleared = await back.put(preferences,{...prefs,space,sources:[],hidden:[],dismissed:''});
  const again = await back.get(personal);
  assert.deepEqual(again.preferences,{...original.preferences,revision:cleared.revision});
  assert.deepEqual(again.entries,[local]);
});

test('两个窗口竞争时拒绝过期覆盖和删除，格式无效、未授权的请求不改变已存内容', async t => {
  const {api,space,browser,base} = await fixture(t);
  const other = browser();
  const prefs = (await other.get(personal)).preferences;
  const draft = await api.put(entry,initial(space));
  await assert.rejects(other.put(entry,initial(space)),conflict);
  const mine = await api.put(entry,{...draft,draft:'刚刚修改过'});
  await assert.rejects(other.put(entry,{...draft,draft:'过期窗口'}),conflict);
  await assert.rejects(other.remove(entry,{space,revision:draft.revision}),conflict);
  await assert.rejects(other.remove(entry,{space:'其他资料库',revision:mine.revision}),conflict);
  const hidden = await api.put(preferences,{...prefs,space,hidden:[topic.key]});
  await assert.rejects(other.put(preferences,{...prefs,space}),conflict);
  await assert.rejects(other.put(preferences,{...hidden,space,sources:['无效编号']}),{code:'INVALID_ENTRY'});
  for (const invalid of [
    {draft:'过'.repeat(12001)}, {stage:'unknown'}, {draftKind:'choice'},
    {answers:[answer('work','  ')]}, {answers:[answer('assistant','不属于用户的判断')]},
  ]) await assert.rejects(other.put(entry,{...mine,...invalid}),{code:'INVALID_ENTRY'});
  assert.equal((await fetch(base+personal)).status,401);
  const login = await fetch(base+'/api/session');
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const denied = await fetch(base+entry,{method:'DELETE',headers:{cookie},body:JSON.stringify(mine)});
  assert.equal(denied.status,403);
  const intact = await other.get(personal);
  assert.deepEqual(intact.entries,[mine]);
  assert.deepEqual(intact.preferences,hidden);
});

test('引导练习空间看不到正式足迹，也不能用正式版本号修改记录', async t => {
  const {api,space,browser,app} = await fixture(t);
  const saved = await api.put(entry,initial(space));
  app.onboarding.tested('model');
  const {practiceId} = await api.post('/api/onboarding/start',{});
  const practice = browser();
  practice.setContext(practiceId);
  const state = await practice.get('/api/bootstrap');
  assert.equal(state.space,undefined);
  await assert.rejects(practice.get(personal),{code:'NOT_FOUND'});
  await assert.rejects(practice.put(entry,saved),{code:'NOT_FOUND'});
  await assert.rejects(practice.remove(entry,{space,revision:saved.revision}),{code:'NOT_FOUND'});
  assert.deepEqual((await api.get(personal)).entries,[saved]);
});

test('同路径的完整导出和恢复保留原文引用、判断、草稿、作品、对话顺序和筛选偏好', async t => {
  const {api,space,app}=await fixture(t);
  const {store}=app.service;
  const prefs = await api.put(personal+'/preferences',{space,revision:null,hidden:['topic-b'],dismissed:'one',sources:[]});
  const work = await api.put(entry,{...initial(space),answers:[answer('work','做一份能当场复测的清单')]});
  const thread=crypto.randomUUID();
  for(const text of ['第一轮','第二轮']){
    store.put('chatTurns',space+':'+thread+':'+crypto.randomUUID(),{
      question:text,answer:'合成回答',model:'test-model',at:new Date().toISOString(),
    });
  }
  const backup=store.backup();
  await api.remove(entry,{space,revision:work.revision});
  const url=personal+'/conversations/'+thread;
  await api.remove(url,{space,count:2});
  store.restore(backup);
  const all=await api.get(personal);
  assert.deepEqual(all.entries,[work]);
  assert.deepEqual(all.preferences,prefs);
  assert.deepEqual((await api.get(url)).turns.map(t=>t.question),['第一轮','第二轮']);
});
