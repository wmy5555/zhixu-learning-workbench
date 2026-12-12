import test from 'node:test';
import assert from 'node:assert/strict';
import { createQuickChat, mountQuickChat } from '../public/web/quick-chat.mjs';

function fixture(answer = async () => ({ answer:'合成答复' })) {
  const requests = [];
  const config = { enabled:true, hasKey:true, model:'example', baseUrl:'https://example.invalid' };
  const context = { version:0, practiceId:'', active:false, space:'test-space' };
  const chat = createQuickChat({
    api:{
      getContext:() => context,
      post:(path, data) => { requests.push({path, data}); return answer(data); },
    },
    getAI:() => config, getSpace:() => context.space,
    inGuide:() => context.active,
    page:'不应外发的原文', notes:['不应外发的笔记'],
  });
  return { chat, requests, config, context };
}

test('每轮必须明确同意，只发送自己写的问题和本次对话的全部来回，不带页面、模型配置或其他输入', async () => {
  const { chat, requests } = fixture(({question}) => ({ answer:question + '的回答' }));
  await chat.send('没有授权');
  await chat.send(' ', true);
  await chat.send('a'.repeat(4001), true);
  assert.equal(requests.length, 0);
  for (let i = 1; i <= 5; i++) await chat.send('  问题' + i + '  ', true);
  await chat.send('又一次没有授权');
  assert.equal(requests.length, 5);
  const conversation = chat.id;
  assert.deepEqual(requests[0], {path:'/api/quick-chat', data:{conversation, space:'test-space', question:'问题1', history:[], allowCloud:true}});
  assert.deepEqual(requests[4].data, {
    conversation, space:'test-space', question:'问题5',
    history:[1,2,3,4].flatMap(i=>[
      {role:'user', content:'问题'+i},
      {role:'assistant', content:'问题'+i+'的回答'},
    ]),
    allowCloud:true,
  });
  chat.start();
  assert.notEqual(chat.id, conversation);
  await chat.send('从头开始',true);
  assert.deepEqual(requests[5].data.history, []);
});

test('未配置、未启用或处在练习和引导环境时，连请求都不会构造', async () => {
  const { chat, requests, config, context } = fixture();
  for (const key of ['enabled','hasKey','model','baseUrl']) {
    const old = config[key];
    config[key] = false;
    await chat.send('没有模型', true);
    config[key] = old;
  }
  context.practiceId = 'private-practice';
  await chat.send('练习中', true);
  context.practiceId = '';
  context.active = true;
  await chat.send('引导设置页', true);
  assert.equal(requests.length, 0);
});

test('同一时间只发一次，失败不重发，不把失败提问带给下一轮，迟到的响应不能进入另一个学习空间', async () => {
  const delayed = Promise.withResolvers();
  const {chat, requests, context} = fixture(({question}) => {
    if (question === '失败') throw Error('预算不足');
    return question === '慢响应' ? delayed.promise : { answer:'成功' };
  });
  await assert.rejects(chat.send('失败',true), /预算不足/);
  assert.equal(requests.length, 1);
  const pending = chat.send('慢响应', true);
  assert.ok(chat.pending);
  await chat.send('重复', true);
  assert.equal(requests.length, 2);
  context.version++;
  delayed.resolve({answer:'旧答复'});
  await assert.rejects(pending, /切换/);
  assert.equal(chat.pending, false);
  await chat.send('现在再问', true);
  assert.deepEqual(requests[2].data.history, []);
});

test('切换本机资料库后清除上一段对话，不采用迟到的历史读取', async () => {
  const response = Promise.withResolvers();
  let space = 'first';
  const requests = [];
  const chat = createQuickChat({
    api:{
      getContext:()=>({version:0}), get:()=>response.promise,
      post:async (path, data)=>{ requests.push(data); return {answer:'第一轮回答'}; },
    },
    inGuide:()=>false, getSpace:()=>space,
    getAI:()=>({enabled:true,hasKey:true,model:'example',baseUrl:'https://example.invalid'}),
  });
  await chat.send('已完成的对话',true);
  const previous = chat.id;
  const resume = chat.resume(previous);
  space = 'second';
  assert.ok(chat.syncSpace());
  response.resolve({id:previous,space:'first',turns:[{question:'另一个库',answer:'旧回答'}]});
  await assert.rejects(resume,/切换学习空间/);
  await chat.send('新的对话',true);
  assert.notEqual(requests[1].conversation,previous);
  assert.equal(requests[1].space,'second');
  assert.deepEqual(requests[1].history,[]);
});

test('长回答不会清除前文，下一轮继续携带完整的问答', async () => {
  const huge = '长'.repeat(12001);
  const {chat, requests} = fixture(({question}) => ({answer:question === '长问题' ? huge : '短回答'}));
  await chat.send('开始',true);
  assert.equal(await chat.send('长问题',true), huge);
  await chat.send('继续',true);
  await chat.send('再来',true);
  const history = [{role:'user',content:'开始'},{role:'assistant',content:'短回答'},
    {role:'user',content:'长问题'},{role:'assistant',content:huge}];
  assert.deepEqual(requests[2].data.history, history);
  assert.deepEqual(requests[3].data.history, [...history,{role:'user',content:'继续'},{role:'assistant',content:'短回答'}]);
});

test('打开不外发，输入法确认和普通换行不发送，收起保留草稿，失败后不重复请求', async t => {
  const elements = new Map(), requests = [], listeners = {};
  const field = key => {
    if (!elements.has(key)) elements.set(key, {
      value:'', childElementCount:0, classList:{ toggle(){} },
      setAttribute(){}, focus(){}, querySelector:field,
      append(node){ node.isConnected = true; node.parentNode = this; this.childElementCount++; },
      remove(){ this.isConnected = false; }, show(){ this.open = true; }, close(){ this.open = false; },
    });
    return elements.get(key);
  };
  const context = {};
  const mock = {
    window:{addEventListener(name, fn) { listeners[name] = fn; }},
    matchMedia:()=>({matches:true, addEventListener(){}}),
    document:{body:field('body'), createElement:field, querySelector:()=>null, addEventListener(){}},
    MutationObserver:class { observe(){} },
  };
  const originals = new Map(Object.keys(mock).map(key=>[key,globalThis[key]]));
  Object.assign(globalThis,mock);
  t.after(() => {
    for (const [key, value] of originals) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
  mountQuickChat({
    startOpen:true, getSpace:()=>'test-space',
    api:{ getContext:()=>context, post:async (url, body) => { requests.push(body); throw Error('此次请求未完成'); } },
    getAI:()=>({enabled:true,hasKey:true,model:'example',baseUrl:'https://example.invalid'}),
    inGuide:()=>false,
  });
  const input=field('textarea'), form=field('form'), send=field('#quick-chat-send');
  let submitted;
  form.requestSubmit=submitter=>{ submitted=form.onsubmit({submitter,preventDefault(){}}); };
  assert.ok(field('dialog').open);
  input.value='一份草稿';
  input.oninput();
  const key = {key:'Enter',ctrlKey:true,preventDefault(){}};
  input.oncompositionstart();
  input.onkeydown(key);
  input.oncompositionend();
  input.onkeydown({...key,isComposing:true});
  input.onkeydown({...key,keyCode:229});
  input.onkeydown({...key,ctrlKey:false});
  assert.equal(requests.length,0);
  field('#quick-chat-close').onclick();
  field('button').onclick();
  assert.equal(input.value,'一份草稿');
  input.onkeydown(key);
  assert.ok(send.disabled);
  await submitted;
  assert.equal(input.value,'一份草稿');
  assert.equal(field('#quick-chat-error').textContent,'此次请求未完成');
  assert.equal(requests.length,1);
  assert.equal(send.disabled,false);
  context.practiceId = 'example';
  listeners['zhixu:web-page']();
  assert.equal(field('dialog').isConnected,false);
  assert.equal(field('button').hidden,true);
  field('button').onclick();
  form.requestSubmit(send);
  assert.equal(requests.length,1);
});
