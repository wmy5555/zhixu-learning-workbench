import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { parse } from 'acorn';
import {createClient, endpoint, pendingPlan, capturePayload} from '../public/web/api.mjs';
import {confirmedNote} from '../public/web/batch-import.mjs';
import {createLibraryPage} from '../public/web/library-page.mjs';
import {createStudyWorkspace} from '../public/web/study-workspace.mjs';
import {createReaderData, sameReaderData} from '../public/web/reader-data.mjs';
import {reader, updateReader} from '../public/web/reader.mjs';
import {busy, empty, list, routeButton} from '../public/web/ui.mjs';
import {holdPage} from '../public/web/navigation.mjs';
const source=fs.readFileSync(new URL('../public/web/main.mjs',import.meta.url),'utf8');
const root = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
function declaration(name) {
 const declaration = root.body.find(node => node.type === 'FunctionDeclaration' && node.id.name === name);
 return source.slice(declaration.start, declaration.end);
}
const navigation = ['createBootstrapLoader', 'refreshBoot', 'go', 'readPage', 'editReturn', 'editPage', 'actions', 'processSource'].map(declaration).join('\n');

function harness(api){
 const counts={library:0,bind:0,loading:0},context={version:0,revision:0};
 const main={dataset:{},childNodes:[],style:{},focus(){},set innerHTML(value){if(value.includes('page-loading'))counts.loading++;this.childNodes=[{html:value}];},replaceChildren(...nodes){this.childNodes=nodes;}};
 const state={boot:{notes:[]},readerReturn:'library',route:'today',sequence:0,dirty:false,saving:0,scroll:new Map()},window={scrollY:0,scrollTo({top}){this.scrollY=top;},dispatchEvent(){}};
 const page=async()=>({html:'reader'});
 const sandbox={state,window,document:{documentElement:{classList:{toggle(){},remove(){}}}},history:{pushState(){},replaceState(){}},matchMedia:()=>({matches:true}),CustomEvent:class{},api:{getContext:()=>context,get:async()=>({})},onboarding:{travelling:false,prepareRoute:async()=>{}},focus:{capture(){},mount(){}},study:{leave(){},page},shell(){},$:()=>main,$$:()=>[],notify(){},confirm:async()=>true,empty:(_title,message)=>{throw Error(message);},btn(){},link(){},springEnter(){},parity:{},management:{},readPage:page};
 Object.assign(sandbox, { reader, updateReader, sameReaderData, list, endpoint, busy, holdPage });
 if (api) sandbox.api = api;
 else sandbox.api.get = async url => {
   if (url === '/api/bootstrap') return { notes: [] };
   if (url === '/api/relations') return { relations: [] };
   const id = url.split('/').at(-1);
   return { id, kind:'source', title:'合成标题 '+id, body:'阅读回归正文 '+id, meta:{}, hash:id };
 };
 sandbox.readerData=createReaderData(sandbox.api);
 sandbox.library=createLibraryPage(sandbox.api);
 sandbox.library.page=async()=>{counts.library++;return {html:'library',bind(){counts.bind++;}};};
 sandbox.search={page};
 for(const name of ['todayPage','capturePage','topicsPage','outputPage','settingsPage'])sandbox[name]=page;
 Object.assign(sandbox,{heading:(_a,_b,_c,action)=>action,field:()=>'',e:String,icon:()=>'',mountNoteEditor:()=>({getValue:()=> '正文'}),watchForm(){},submit:(_form,handler)=>{sandbox.saveEdit=handler;},noteEditSession:()=>({save:async()=>({snapshot:{title:'合成标题 one',body:'正文'}})})});
 sandbox.btn=(label,action,_css,attributes='')=>`<button data-action="${action}" ${attributes}>${label}</button>`;
 vm.createContext(sandbox);
 vm.runInContext(navigation+';const bootstrap=createBootstrapLoader(api,state);globalThis.goPage=go;globalThis.refresh=refreshBoot;globalThis.act=actions;globalThis.process=processSource;',sandbox);
 return {sandbox,counts,context,main,window};
}
test('快速切换时只有最后一次请求能发布二级导航，加载完成不抢走用户移开的焦点',async()=>{
 const {sandbox,main,window,counts}=harness();
 const first=Promise.withResolvers(),last=Promise.withResolvers(),published=[];
 sandbox.journey={discover:()=>({html:'推荐'}),learn:()=>first.promise,mine:()=>last.promise};
 await sandbox.goPage('discover');
 const original=main.childNodes[0],loading=counts.loading;
 const doc=sandbox.document,nextControl={};
 main.focus=()=>{doc.activeElement=main;};
 doc.activeElement={};
 sandbox.shell=hold=>{
  const target=sandbox.state.route;
  assert.ok(hold);
  return ()=>published.push(target);
 };
 window.scrollY=375;
 const openLearn=sandbox.goPage('learn');
 await new Promise(setImmediate);
 const openMine=sandbox.goPage('mine/works');
 await new Promise(setImmediate);
 doc.activeElement=nextControl;
 first.reject(Error('迟到的失败'));
 assert.equal(await openLearn,false);
 assert.equal(main.childNodes[0],original);
 assert.equal(main.inert,true);
 assert.equal(main.dataset.navigating,'');
 assert.deepEqual(published,[]);
 last.resolve({html:'作品'});
 assert.equal(await openMine,true);
 assert.deepEqual(published,['mine/works']);
 assert.equal(main.dataset.route,'mine/works');
 assert.equal(main.inert,false);
 assert.equal(main.dataset.navigating,undefined);
 assert.equal(counts.loading,loading);
 assert.equal(doc.activeElement,nextControl);
 assert.equal(sandbox.state.scroll.get('discover'),375);
 assert.equal(sandbox.state.scroll.has('learn'),false);
});

test('加载失败释放旧页面，键盘可到达重试入口，重试成功恢复同一目标',async()=>{
 const {sandbox,main,window}=harness();
 const events=[];
 const doc=sandbox.document;
 main.focus=()=>{doc.activeElement=main;};
 Object.assign(sandbox,{empty,link:routeButton,CustomEvent,journey:{
  discover:()=>({html:'推荐'}),learn:()=>{throw Error('合成读取失败');},
 }});
 await sandbox.goPage('discover');
 window.dispatchEvent=event=>events.push(event);
 doc.activeElement={};
 assert.equal(await sandbox.goPage('learn'),false);
 assert.equal(events.length,1);
 assert.equal(events[0].type,'zhixu:web-page');
 assert.equal(events[0].detail.failed,true);
 assert.equal(doc.activeElement,main);
 assert.equal(main.inert,false);
 assert.equal(main.dataset.navigating,undefined);
 assert.match(main.childNodes[0].html,/合成读取失败.*data-action="reload"/);
 sandbox.journey.learn=()=>({html:'学习'});
 assert.equal(await sandbox.act({dataset:{action:'reload'},closest:()=>null}),true);
 assert.equal(main.dataset.route,'learn');
 assert.equal(main.childNodes[0].html,'学习');
 assert.equal(events.length,2);
 assert.equal(events[1].detail,null);
});

test('重试期间切换到收集页，旧请求不会覆盖资料、重载页面或询问放弃新草稿',async()=>{
 const {sandbox,main}=harness();
 const refresh=Promise.withResolvers();
 sandbox.api.get=()=>refresh.promise;
 const retry=sandbox.act({dataset:{action:'reload'},closest:()=>null});
 await sandbox.goPage('capture');
 const original=main.childNodes[0],boot=sandbox.state.boot;
 sandbox.state.dirty=true;
 sandbox.confirm=()=>assert.fail('旧重试不得询问放弃新草稿');
 refresh.resolve({notes:['旧页数据']});
 await retry;
 assert.equal(sandbox.state.boot,boot);
 assert.equal(sandbox.state.dirty,true);
 assert.equal(main.childNodes[0],original);
});

test('重试失败只在原页面报错，离开后不会在新页面报旧错误',async()=>{
 const {sandbox}=harness();
 const reload=()=>sandbox.act({dataset:{action:'reload'},closest:()=>null});
 const slow=Promise.withResolvers();
 sandbox.api.get=()=>slow.promise;
 const pending=reload();
 await sandbox.goPage('capture');
 slow.reject(Error('旧重试失败'));
 assert.equal(await pending,false);
 await assert.rejects(reload(),/旧重试失败/);
});

test('returning from a reader restores the same library nodes without requests, loading screen or rebinding',async()=>{
 const h=harness();await h.sandbox.goPage('library');const nodes=h.main.childNodes;nodes[0].filter='saved query';nodes[0].expanded=true;h.window.scrollY=320;
 assert.equal(await h.sandbox.goPage('read/one'),true);
 assert.match(h.main.childNodes[0].html,/阅读回归正文 one/);assert.equal(h.sandbox.state.note.id,'one');
 const loading=h.counts.loading;await h.sandbox.goPage('library');
 assert.equal(h.counts.library,1);assert.equal(h.counts.bind,1);assert.equal(h.counts.loading,loading);assert.equal(h.main.childNodes[0],nodes[0]);assert.equal(h.main.childNodes[0].filter,'saved query');assert.equal(h.main.childNodes[0].expanded,true);assert.equal(h.window.scrollY,320);
});
test('successful writes, space changes and explicit refresh invalidate the library snapshot',async()=>{
 const h=harness();await h.sandbox.goPage('library');await h.sandbox.goPage('read/one');h.context.revision++;await h.sandbox.goPage('library');assert.equal(h.counts.library,2);
 await h.sandbox.goPage('read/one');h.context.version++;await h.sandbox.goPage('library');assert.equal(h.counts.library,3);
 await h.sandbox.refresh();await h.sandbox.goPage('library');assert.equal(h.counts.library,4);
});
test('two independent defer actions keep the latest successful bootstrap regardless of response arrival', async t => {
 for (const secondFails of [false, true]) {
  await t.test(secondFails ? 'only the first bootstrap succeeds' : 'the newer bootstrap arrives first', async () => {
   const priorBody = Promise.withResolvers(), priorReady = Promise.withResolvers();
   const plans = ['a','b'].map(id => ({ id, state: 'pending' }));
   const requests = [];
   let bootReads = 0;
   const response = (data, status = 200) => ({
    ok: status === 200, status, json: typeof data === 'function' ? data : async () => data,
   });
   const api = createClient(async (path, { method = 'GET', body } = {}) => {
    requests.push([method,path]);
    if (path === '/api/session') return response({ csrf: 'synthetic' });
    if (method === 'POST') {
     assert.deepEqual(JSON.parse(body), { action: 'defer', days: 1 });
     const plan = plans.find(item => path === endpoint('today',item.id,'action'));
     assert.ok(plan);
     plan.state = 'defer';
     return response(plan);
    }
    assert.equal(path, '/api/bootstrap');
    const boot = { today: { items: structuredClone(plans) } };
    if (++bootReads === 1) {
     priorReady.resolve();
     return response(async () => { await priorBody.promise; return boot; });
    }
    return secondFails ? response({ error: '合成刷新失败' }, 500) : response(boot);
   });
   const { sandbox, main } = harness(api);
   const views = [];
   sandbox.todayPage = () => {
    const pending = pendingPlan(sandbox.state.boot.today).items.map(item => item.id).join(',');
    views.push(pending);
    return { html: '待学 ' + pending };
   };
   const a = { dataset: { action:'defer', id:'a' }, closest:() => null, setAttribute(){}, removeAttribute(){} };
   const b = { ...a, dataset: { action:'defer', id:'b' } };
   const first = busy(a, () => sandbox.act(a));
   await priorReady.promise;
   if (secondFails) await assert.rejects(sandbox.act(b), /合成刷新失败/);
   else await busy(b, () => sandbox.act(b));
   priorBody.resolve();
   await first;

   assert.deepEqual(plans.map(plan => plan.state), ['defer','defer']);
   assert.deepEqual(views, secondFails ? ['b'] : ['', '']);
   assert.equal(main.childNodes[0].html, secondFails ? '待学 b' : '待学 ');
   assert.deepEqual(requests.slice(1), [
    ['POST','/api/today/a/action'], ['GET','/api/bootstrap'],
    ['POST','/api/today/b/action'], ['GET','/api/bootstrap'],
   ]);
  });
 }
});
test('a response read in the prior knowledge space cannot publish before or after the current read', async () => {
 for (const currentFirst of [false, true]) {
  const { sandbox, context } = harness();
  const oldResult = Promise.withResolvers(), currentResult = Promise.withResolvers();
  sandbox.api.get = () => context.version === 0 ? oldResult.promise : currentResult.promise;
  const initial = sandbox.state.boot;
  const fromPriorSpace = sandbox.refresh();
  context.version++;
  const fromCurrentSpace = sandbox.refresh();
  const current = { notes: ['当前练习'] };
  if (currentFirst) {
   currentResult.resolve(current);
   assert.equal(await fromCurrentSpace, current);
  }
  oldResult.resolve({ notes: ['离开的知识空间'] });
  await fromPriorSpace;
  assert.equal(sandbox.state.boot, currentFirst ? current : initial);
  if (!currentFirst) {
   currentResult.resolve(current);
   assert.equal(await fromCurrentSpace, current);
  }
 }
});
test('processing publishes bootstrap only while the dialog is current and the reply is still valid', async t => {
 for (const condition of ['current dialog','closed dialog','newer refresh','changed space']) {
  await t.test(condition, async () => {
   const { sandbox, context } = harness();
   const older = { notes: ['加工状态快照'] }, latest = { notes: ['显式刷新快照'] };
   const oldRead = Promise.withResolvers(), proposals = Promise.withResolvers();
   const initial = sandbox.state.boot;
   let bootstrapReads = 0, shellUpdates = 0, invalidations = 0;
   const job = { id: 'job', state: 'done' };
   const start = { setAttribute(){}, removeAttribute(){} };
   const readError = {};
   const dialog = { open: true, isConnected: true, setAttribute(){},
    querySelector: selector => ({
     '[data-run]': start, '[data-process-error]': readError, h2: {},
     '.dialog-body': { contains: () => false }, input: { checked: false },
    })[selector],
   };
   Object.assign(sandbox, {
    modal: () => dialog, e: String, clearTimeout, processOutcome: () => ({ title:'合成完成' }),
    createProcessOutcomeRenderer: () => () => false, shell: () => { shellUpdates++; },
   });
   sandbox.library.invalidate = () => { invalidations++; };
   sandbox.api.post = async path => { assert.equal(path, '/api/notes/source/process'); return job; };
   sandbox.api.get = async path => {
    if (path === '/api/notes/source') return { title:'合成原文' };
    if (path === '/api/jobs?view=status') return { jobs:[job] };
    if (path === '/api/proposals') return proposals.promise;
    assert.equal(path, '/api/bootstrap');
    if (++bootstrapReads === 1) { oldRead.resolve(); return older; }
    return latest;
   };
   await sandbox.process('source');
   const work = start.onclick({ currentTarget: start });
   await oldRead.promise;
   if (condition === 'closed dialog') dialog.open = false;
   if (condition === 'newer refresh') await sandbox.refresh();
   if (condition === 'changed space') context.version++;
   proposals.resolve({ proposals: [] });
   await work;

   assert.equal(sandbox.state.boot, condition === 'current dialog' ? older : condition === 'newer refresh' ? latest : initial);
   assert.equal(shellUpdates, Number(condition === 'current dialog'));
   assert.equal(invalidations, Number(condition === 'newer refresh'));
   assert.equal(readError.textContent, undefined);
  });
 }
});
test('an in-flight library visit cannot repopulate the snapshot after a same-context refresh', async () => {
 for (const bootstrapFirst of [false, true]) {
  const { sandbox, context, main } = harness();
  const oldPage = Promise.withResolvers(), started = Promise.withResolvers(), bootstrap = Promise.withResolvers();
  let libraryLoads = 0;
  sandbox.library.page = () => {
   if (++libraryLoads > 1) return { html: '已刷新内容' };
   started.resolve();
   return oldPage.promise;
  };
  sandbox.api.get = path => {
   assert.equal(path, '/api/bootstrap');
   return bootstrap.promise;
  };
  const visiting = sandbox.goPage('library');
  await started.promise;
  const refresh = sandbox.refresh();
  if (bootstrapFirst) {
   bootstrap.resolve({});
   await refresh;
  }
  oldPage.resolve({ html: '刷新前内容' });
  await visiting;
  if (!bootstrapFirst) bootstrap.resolve({});
  await refresh;

  assert.deepEqual(context, { version: 0, revision: 0 });
  assert.equal(await sandbox.goPage('library', { replace: true }), true);
  assert.equal(main.childNodes[0].html, '已刷新内容');
  assert.equal(libraryLoads, 2);
 }
});
test('guide visits render a fresh library and superseded visits cannot cache another page',async()=>{
 const h=harness();await h.sandbox.goPage('library');const initial=h.main.childNodes[0];
 await h.sandbox.goPage('library',{guide:true});
 assert.notEqual(h.main.childNodes[0],initial);
 assert.equal(h.counts.library,2);
 const guideNode=h.main.childNodes[0];
 await h.sandbox.goPage('read/one');
 await h.sandbox.goPage('library');
 assert.equal(h.main.childNodes[0],guideNode);
 assert.equal(h.counts.library,2);

 const response=Promise.withResolvers(),started=Promise.withResolvers();
 await h.sandbox.refresh();
 h.sandbox.library.page=()=>{started.resolve();return response.promise;};
 const pending=h.sandbox.goPage('library');
 await started.promise;
 await h.sandbox.goPage('read/one');
 response.resolve({html:'outdated',bind(){assert.fail('superseded page bound');}});
 assert.equal(await pending,false);
 assert.match(h.main.childNodes[0].html,/reader/);
 assert.equal(h.sandbox.library.visit(true).nodes,null);
});

test('returning from editing the same reader preserves its actual origin, including after saving', async () => {
 for (const origin of ['library','history']) {
  const h=harness();
  if (origin === 'history') h.sandbox.parity.history=async()=>({html:'history'});
  await h.sandbox.goPage(origin); await h.sandbox.goPage('read/one');
  await h.sandbox.goPage('edit/one'); await h.sandbox.goPage('edit/one',{replace:true});
  h.context.revision++;
  assert.equal(await h.sandbox.goPage('read/one',{replace:true,force:true}),true);
  assert.equal(h.sandbox.state.readerReturn,origin);
  assert.match(h.main.childNodes[0].html,new RegExp('data-route="'+origin+'"'));
  assert.equal(await h.sandbox.goPage(h.sandbox.state.readerReturn),true);
  assert.equal(h.sandbox.state.route,origin);
 }
});

async function captureWithPendingRefresh() {
 const h=harness(), app=h.sandbox, refresh=Promise.withResolvers(), detail=Promise.withResolvers();
 await app.goPage('capture');
 const controls={process:{checked:false},research:{checked:false},body:{}};
 const form={elements:controls,reset(){}},receipt={replaceChildren(){}};
 const values={body:'合成原文'};
 const requests=[],get=app.api.get;
 app.api.get=url=>{
  requests.push(url);
  if(url==='/api/bootstrap')return refresh.promise;
  if(url==='/api/notes/one')return detail.promise;
  return get(url);
 };
 app.api.post=async()=>({notes:[{id:'one',title:'已确认的原文'}]});
 Object.assign(app,{capturePayload,confirmedNote,link:routeButton,formData:()=>values,savedForm(){},
  captureFilesHTML:()=>'',mountCaptureFiles(){},document:{...app.document,querySelector:()=>null},
  $:s=>s==='#capture-form'?form:s==='#capture-receipt'?receipt:h.main});
 vm.runInContext('('+declaration('capturePage')+')()',app).bind();
 await app.saveEdit(values);
 assert.match(receipt.innerHTML,/read\/one/);
 assert.ok(requests.includes('/api/bootstrap'));
 return {...h,refresh,detail,requests};
}

test('confirmed capture opens by ID before bootstrap resolves; late data leaves the reader mounted',async()=>{
 const {sandbox,main,refresh,detail,requests}=await captureWithPendingRefresh();
 const opening=sandbox.goPage('read/one');
 await new Promise(setImmediate);
 assert.ok(requests.includes('/api/notes/one'),'start the individual note read while bootstrap is pending');
 detail.resolve({id:'one',kind:'source',title:'合成标题',body:'独立读取的正文',meta:{}});
 assert.equal(await opening,true);
 const node=main.childNodes[0];
 assert.match(node.html,/独立读取的正文/);
 assert.equal(sandbox.state.note.id,'one');
 refresh.resolve({notes:[]});
 await new Promise(setImmediate);
 assert.equal(main.childNodes[0],node);
 assert.equal(sandbox.state.readerReturn,'capture');
});

test('sidebar navigation and unsaved input confirmation are available with a pending capture refresh',async()=>{
 const {sandbox,main,refresh}=await captureWithPendingRefresh();
 sandbox.state.dirty=true;
 let confirmations=0;
 sandbox.confirm=async()=>{confirmations++;return false;};
 const denied=sandbox.goPage('library');
 await new Promise(setImmediate);
 assert.equal(confirmations,1,'ask about the draft before the held read resolves');
 assert.equal(await denied,false);
 assert.equal(sandbox.state.route,'capture');
 assert.equal(sandbox.state.dirty,true);
 sandbox.confirm=async()=>true;
 const opening=sandbox.goPage('library');
 await new Promise(setImmediate);
 assert.equal(main.dataset.route,'library');
 assert.equal(await opening,true);
 const node=main.childNodes[0];
 const fresh={notes:[{id:'one',title:'保存后的条目'}]};
 refresh.resolve(fresh);
 await new Promise(setImmediate);
 assert.equal(main.childNodes[0],node);
 assert.equal(sandbox.state.route,'library');
 await sandbox.goPage('capture');
 assert.equal(sandbox.state.boot,fresh,'the next route adopts the completed snapshot');
});

test('a late capture read cannot replace a newer published bootstrap',async()=>{
 const {sandbox,refresh}=await captureWithPendingRefresh();
 await sandbox.goPage('library');
 const latest={notes:[{id:'two'}]};
 sandbox.api.get=async()=>latest;
 await sandbox.refresh();
 refresh.resolve({notes:[{id:'one'}]});
 await new Promise(setImmediate);
 await sandbox.goPage('capture');
 assert.equal(sandbox.state.boot,latest);
});

test('a prefetched capture snapshot cannot roll back a later successful write on another page',async()=>{
 const {sandbox,refresh,context}=await captureWithPendingRefresh();
 await sandbox.goPage('today');
 const oldPlan={items:[]},newPlan={items:[{id:'new'}]};
 refresh.resolve({notes:[],today:oldPlan});
 await new Promise(setImmediate);
 context.revision++;
 sandbox.state.boot.today=newPlan;
 await sandbox.goPage('today',{replace:true});
 assert.equal(sandbox.state.boot.today,newPlan);
});

test('a late capture snapshot arriving during the individual note read keeps reader actions usable',async()=>{
 const {sandbox,main,refresh,detail,requests}=await captureWithPendingRefresh();
 const opening=sandbox.goPage('read/one');
 await new Promise(setImmediate);
 assert.ok(requests.includes('/api/notes/one'));
 refresh.resolve({notes:[]});
 await new Promise(setImmediate);
 detail.resolve({id:'one',kind:'source',title:'合成标题',body:'迟到的正文',meta:{}});
 await opening;
 assert.match(main.childNodes[0].html,/迟到的正文/);
 assert.equal(sandbox.state.note?.id,'one');
});

test('editor origin is never guessed for a bookmark, another note or a different space', async () => {
 for (const scenario of ['bookmark','different note','different space','unrelated visit']) {
  const h=harness();
  if(scenario !== 'bookmark'){await h.sandbox.goPage('library');await h.sandbox.goPage('read/one');}
  await h.sandbox.goPage('edit/one');
  if(scenario==='different space')h.context.version++;
  if(scenario==='unrelated visit'){await h.sandbox.goPage('capture');await h.sandbox.goPage('edit/one');}
  const id=scenario==='different note'?'two':'one';
  await h.sandbox.goPage('read/'+id);
  assert.equal(h.sandbox.state.readerReturn,'library');
 }
});

test('editor cancel and save return to a matching reader or directly to the current library', async t => {
 for(const scenario of ['reader','bookmark','different note','different space','unrelated visit']) for(const finish of ['cancel','save']) {
  await t.test(`${scenario}: ${finish}`,async()=>{
   const h=harness();
   if(scenario!=='bookmark'){await h.sandbox.goPage('history');await h.sandbox.goPage('read/one');}
   const id=scenario==='different note'?'two':'one';
   await h.sandbox.goPage('edit/'+id);
   if(scenario==='different space')h.context.version++;
   if(scenario==='unrelated visit'){await h.sandbox.goPage('capture');await h.sandbox.goPage('edit/one');}
   const form={elements:{title:{value:'合成标题 '+id}},dataset:{}};
   h.sandbox.$=selector=>selector==='#edit-form'?form:h.main;
   h.sandbox.noteEditSession=()=>({save:async()=>({snapshot:{title:form.elements.title.value,body:'正文'}})});
   const page=await h.sandbox.editPage(id);
   assert.match(page.html,scenario==='reader'?/回到阅读/:/回到知识库/);
   if(finish==='save'){page.bind();await h.sandbox.saveEdit();}
   else await h.sandbox.act({dataset:{action:'edit-return',id},closest:()=>null});
   assert.equal(h.sandbox.state.route,scenario==='reader'?'read/one':'library');
   if(scenario==='reader')assert.equal(h.sandbox.state.readerReturn,'history');
  });
 }
});

test('a space change during navigation invalidates the editor reader return', async () => {
 const h=harness();await h.sandbox.goPage('library');await h.sandbox.goPage('read/one');await h.sandbox.goPage('edit/one');
 h.sandbox.onboarding.prepareRoute=async()=>{h.context.version++;};
 await h.sandbox.act({dataset:{action:'edit-return',id:'one'},closest:()=>null});
 assert.equal(h.sandbox.state.route,'library');
});

test('client content revision changes on successful writes, not reads or rejected writes',async()=>{
 let fail=false;const client=createClient(async p=>({ok:!fail,status:fail?409:200,json:async()=>p==='/api/session'?{csrf:'synthetic'}:fail?{error:'conflict',code:'CONFLICT'}:{ok:true}}));
 await client.get('/api/library');assert.equal(client.getContext().revision,0);await client.put('/api/notes/id',{body:'synthetic'});assert.equal(client.getContext().revision,1);
 fail=true;await assert.rejects(client.put('/api/notes/id',{body:'conflicting'}));assert.equal(client.getContext().revision,1);
});


test('navigation buttons cached off-document release their busy state',async()=>{
 const {busy}=await import('../public/web/ui.mjs');
 const control={disabled:false,isConnected:true,attributes:new Map(),setAttribute(k,v){this.attributes.set(k,v);},removeAttribute(k){this.attributes.delete(k);}};
 await busy(control,async()=>{assert.equal(control.disabled,true);control.isConnected=false;});
 assert.equal(control.disabled,false);assert.equal(control.attributes.has('aria-busy'),false);
 let calls=0;await busy(control,async()=>calls++);assert.equal(calls,1);
});

test('late study responses cannot change the mounted session or undo a departure', async t => {
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { querySelector: () => null } });
  t.after(() => {
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument);
    else delete globalThis.document;
  });
  for (const destination of ['study/B', 'capture']) {
    const { sandbox, main } = harness();
    const { state } = sandbox;
    const started = Promise.withResolvers(), response = Promise.withResolvers();
    const session = id => ({ id, noteId: id, status: 'completed', material: '合成材料', question: 'Question ' + id, turns: [] });
    const mounted = [];
    sandbox.study = createStudyWorkspace({
      api: { get: async path => {
        if (path === '/api/study/A') { started.resolve(); return response.promise; }
        assert.equal(path, '/api/study/B');
        return session('B');
      } },
      noteTitle: id => id,
      setSession: value => { mounted.push(value.id); state.session = value; },
    });
    const first = sandbox.goPage('study/A');
    await started.promise;
    assert.equal(await sandbox.goPage(destination), true);
    if (destination === 'study/B') assert.match(main.childNodes[0].html, /Question B/);
    const mountedPage = main.childNodes[0];
    response.resolve(session('A'));
    assert.equal(await first, false);
    assert.equal(main.childNodes[0], mountedPage);
    assert.equal(state.route, destination);
    assert.deepEqual(mounted, destination === 'study/B' ? ['B'] : []);
    assert.equal(state.session?.id, destination === 'study/B' ? 'B' : undefined);
  }
});
