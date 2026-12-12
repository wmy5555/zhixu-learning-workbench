import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as model from '../public/web/focus-model.mjs';
import {processOutcome,createProcessOutcomeRenderer} from '../public/web/process-outcome.mjs';

const settle=()=>new Promise(resolve=>setImmediate(resolve));
function events(extra={}){
  const listeners=new Map();
  return Object.assign(extra,{addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(fn);},removeEventListener(type,fn){listeners.get(type)?.delete(fn);},emit(type,event={}){for(const fn of listeners.get(type)||[])fn(event);}});
}
function focusHarness(){
  let now=1000,id=0,writes=0,clock=model.freshClock(),section;
  const frames=new Map(),intervals=new Map(),storage=new Map();
  const preference=events({matches:false}),window=events(),budget={};
  const slot={hidden:true,append(node){node.parentElement=this;node.isConnected=true;}};
  const document=events({hidden:false,querySelector(selector){return selector==='#focus-home'?slot:selector==='#budget-summary'?budget:null;},createElement(){
    const classes=new Set(),circle={style:new Proxy({},{set(target,key,value){writes++;target[key]=value;return true;}})},text={};
    section={isConnected:false,parentElement:null,style:{removeProperty(){}},classList:{toggle(key,on){on?classes.add(key):classes.delete(key);},add(key){classes.add(key);},remove(key){classes.delete(key);},contains:key=>classes.has(key)},
      setAttribute(){},remove(){this.isConnected=false;},getAnimations:()=>[],getBoundingClientRect:()=>({x:0,y:0,width:0,height:0}),
      querySelector(selector){if(selector==='.focus-progress')return this.innerHTML.includes('focus-progress')?circle:null;if(['[data-clock-time]','[data-clock-status]'].includes(selector))return text;return null;},
      querySelectorAll(selector){return selector==='.focus-progress'&&this.querySelector(selector)?[circle]:[];},innerHTML:''};
    return section;
  }});
  const source=fs.readFileSync(new URL('../public/web/focus.mjs',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'').replace('export function createFocus','function createFocus');
  const context={...model,transition:(value,action)=>model.transition(value,action,now),Date:{now:()=>now},document,window,matchMedia:()=>preference,
    localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>{storage.set(key,value);clock=JSON.parse(value);}},navigator:{locks:{request:async(_key,fn)=>fn()}},
    requestAnimationFrame:fn=>{frames.set(++id,fn);return id;},cancelAnimationFrame:key=>frames.delete(key),setInterval:fn=>{intervals.set(++id,fn);return id;},clearInterval:key=>intervals.delete(key),
    e:String,btn:()=>'',link:()=>'',notify:()=>{},setTimeout,clearTimeout};
  const create=vm.runInNewContext(source+'\ncreateFocus;',context);
  const focus=create({state:{route:'today',boot:{settings:{vaultDir:'synthetic-motion'}}},go:()=>{}});
  const readKey=()=>[...storage.keys()][0]||'zhixu-focus-v1-synthetic-motion';
  return {focus,frames,intervals,document,preference,get writes(){return writes;},get clock(){return clock;},
    async mount(){focus.mount();await settle();},
    async load(value){clock=value;storage.set(readKey(),JSON.stringify(value));window.emit('storage',{key:readKey()});await settle();},
    start:()=>model.transition(model.freshClock(),{type:'start',kind:'focus',minutes:1,id:'synthetic-round'},now),
    async tick(ms=0){now+=ms;for(const fn of intervals.values())fn();await settle();},
    frame(){assert.equal(frames.size,1);const [key,fn]=frames.entries().next().value;frames.delete(key);now+=16;fn();},
    async act(action){await focus.handle({dataset:{action}});},
  };
}

test('focus frames run only for an active visible clock and resume as a single loop',async()=>{
  const h=focusHarness();await h.mount();assert.equal(h.frames.size,0);
  await h.load(h.start());assert.equal(h.frames.size,1);h.frame();assert.equal(h.frames.size,1);
  await h.mount();assert.equal(h.frames.size,1,'mount must not duplicate the loop');
  await h.act('focus-pause');assert.equal(h.frames.size,0);const paused=h.clock.active.elapsedMs;
  await h.tick(5000);assert.equal(h.frames.size,0);assert.equal(h.clock.active.elapsedMs,paused);
  await h.act('focus-resume');assert.equal(h.frames.size,1);h.frame();
  assert.ok(model.elapsed(h.clock.active,h.clock.active.startedAt+100)>paused);
  h.focus.close();assert.equal(h.frames.size,0);assert.equal(h.intervals.size,0);
});

test('visibility and reduced motion stop pending frames immediately and restart once',async()=>{
  const h=focusHarness();await h.mount();await h.load(h.start());
  h.document.hidden=true;h.document.emit('visibilitychange');assert.equal(h.frames.size,0);
  await h.tick(2000);assert.equal(h.frames.size,0);
  h.document.hidden=false;h.document.emit('visibilitychange');await settle();assert.equal(h.frames.size,1);
  h.preference.matches=true;h.preference.emit('change');assert.equal(h.frames.size,0);
  await h.tick(1000);assert.equal(h.frames.size,0,'one-second time readback must not restart reduced-motion frames');
  h.preference.matches=false;h.preference.emit('change');h.preference.emit('change');assert.equal(h.frames.size,1);
  h.focus.close();h.preference.emit('change');h.document.emit('visibilitychange');assert.equal(h.frames.size,0);
});

test('expiry, dismissed clocks and a view without a progress ring leave no loop',async()=>{
  const h=focusHarness();await h.mount();await h.load(h.start());
  await h.act('focus-recent');assert.equal(h.frames.size,0);
  await h.act('focus-clock');assert.equal(h.frames.size,1);
  await h.tick(61000);assert.equal(h.frames.size,0);assert.equal(h.clock.active.status,'finished');assert.equal(h.clock.records.length,1);
  await h.tick(1000);assert.equal(h.clock.records.length,1,'stopping animation must not duplicate settlement');
  await h.act('focus-dismiss');assert.equal(h.frames.size,0);assert.equal(h.clock.active,null);h.focus.close();
});

function outcomeHarness(){
  let replacements=0,statusWrites=0,status,button,error;
  const body={set innerHTML(value){replacements++;button={};error={textContent:''};status={set innerHTML(html){statusWrites++;this.html=html;},html:value.match(/data-process-status>([\s\S]*?)<\/div>/)[1]};},querySelector(selector){return selector==='[data-process-status]'?status:selector==='[data-process-error]'?error:button;}};
  const render=createProcessOutcomeRenderer(body);
  return {render,get replacements(){return replacements;},get statusWrites(){return statusWrites;},get button(){return button;},get status(){return status.html;},get error(){return error;}};
}
const outcome=(state,extra={},options={})=>processOutcome({state,...extra},{sourceId:'synthetic',research:true,...options});

test('research counts require a known total and a confirmed covered count; the stage remains visible',()=>{
  for(const progress of [null,{total:0,covered:0},{total:4},{total:4,covered:7}]){
    const view=outcome('running',{phase:'research',researchProgress:progress});
    assert.match(view.statusHTML,/正在联网核验/);assert.doesNotMatch(view.statusHTML,/已检索/);
  }
  const view=outcome('running',{phase:'research',researchProgress:{total:4,covered:0,verified:0}});
  assert.match(view.statusHTML,/已检索 0 \/ 4 项 · 证据充分 0 项/);
});

test('progress-only and identical updates preserve controls and clear recovered read errors',()=>{
  const h=outcomeHarness();const options={research:true};
  assert.equal(h.render(outcome('running',{research:true,researchProgress:{covered:1,total:4}},options)),true);
  const button=h.button;h.error.textContent='合成读取失败';
  assert.equal(h.render(outcome('running',{research:true,researchProgress:{covered:2,total:4}},options)),false);
  assert.equal(h.button,button);assert.equal(h.replacements,1);assert.equal(h.statusWrites,1);assert.match(h.status,/2 \/ 4/);assert.equal(h.error.textContent,'');
  h.render(outcome('running',{research:true,researchProgress:{covered:2,total:4}},options));assert.equal(h.statusWrites,1);
  h.render(outcome('done',{research:true},options));assert.equal(h.button,button);assert.match(h.status,/核验结果已保存/);assert.doesNotMatch(h.status,/status-pulse/);
});

test('retry and follow-on research controls are replaced when their meaning changes',()=>{
  const h=outcomeHarness();h.render(outcome('running',{research:false}));const button=h.button;
  assert.equal(h.render(outcome('done',{research:false})),true);assert.notEqual(h.button,button);
  const doneButton=h.button;assert.equal(h.render(outcome('failed',{error:'<img onerror=bad()>',extractionSaved:true})),true);
  assert.notEqual(h.button,doneButton);assert.doesNotMatch(h.status,/<img/);
  const retryButton=h.button;h.render(outcome('failed',{error:'新的合成错误',extractionSaved:true}));assert.equal(h.button,retryButton);assert.match(h.status,/新的合成错误/);
  assert.equal(h.render(outcome('running',{research:true})),true);
});

test('切换分类只移动一个选中底色，途中反向从当前位置接续，开启减少动效马上取消',()=>{
  const preference=events({matches:false});
  const document={hidden:false,createElement(){
    return {offsetTop:1,offsetWidth:52,setAttribute(){},remove(){marker=null;},
      getBoundingClientRect:()=>({left:x,top:1,width:52}),
      animate(frames){const animation={frames,cancel(){this.cancelled=true;}};
        animations.push(animation);return animation;}};
  }};
  const source=fs.readFileSync(new URL('../public/web/switch-motion.mjs',import.meta.url),'utf8');
  const {selectTab,revealTab}=vm.runInNewContext(
    source.replaceAll('export ','')+'\n({selectTab,revealTab})',{document,matchMedia:()=>preference});
  let marker=null,x=24;
  const animations=[],scrolls=[];
  const tabs=[0,100,200].map(left=>({
    offsetWidth:100,offsetLeft:left,clientTop:0,pressed:'false',
    setAttribute(key,value){assert.equal(key,'aria-pressed');this.pressed=value;},
    getBoundingClientRect:()=>({left,top:0,width:100}),
    append(node){marker=node;node.parentElement=this;},
  }));
  const group={clientWidth:230,scrollWidth:300,scrollLeft:0,
    scrollTo(options){scrolls.push(options);},
    querySelector(selector){return selector==='.zx-indicator'?marker:tabs.find(t=>t.pressed==='true')||null;}};
  const choose=index=>selectTab(group,tabs[index]||null,'aria-pressed');
  selectTab(group,tabs[0],'aria-pressed',false);
  const original=marker;
  choose(1);
  assert.equal(animations[0].frames[0].transform,'translate(-100px,0px) scaleX(1)');
  x=59;
  choose(0);
  assert.equal(animations[0].cancelled,true);
  assert.equal(animations[1].frames[0].transform,'translate(35px,0px) scaleX(1)');
  assert.equal(marker,original);
  assert.deepEqual(tabs.map(t=>t.pressed),['true','false','false']);
  preference.matches=true;preference.emit('change');
  assert.equal(animations[1].cancelled,true);
  choose(2);choose(2);assert.equal(animations.length,2);
  revealTab(group,tabs[1]);assert.equal(scrolls.length,0);
  revealTab(group,tabs[2]);assert.equal(scrolls[0].behavior,'instant');
  choose(null);assert.equal(marker,null);
  assert.ok(tabs.every(tab=>tab.pressed==='false'));
});

test('窄屏反向选择打断待执行的滚动，缩窗显露选中项，手动横滚不回弹',()=>{
  let callback,observed,stopped=false,queued=null,left=0;
  const current={offsetLeft:134,offsetWidth:66};
  const group={
    clientWidth:172,scrollWidth:500,querySelector:()=>current,
    get scrollLeft(){return left;},set scrollLeft(x){left=x;queued=null;},
    scrollTo(options){if(options.behavior==='instant')this.scrollLeft=options.left;else queued=options.left;},
  };
  const context={innerWidth:1360,document:{hidden:false},ResizeObserver:class{
    constructor(fn){callback=fn;}
    observe(node){observed=node;}
    disconnect(){stopped=true;}
  }};
  const source=fs.readFileSync(new URL('../public/web/switch-motion.mjs',import.meta.url),'utf8');
  const {revealTab,watchTabResize}=vm.runInNewContext(
    source.replaceAll('export ','')+'\n({revealTab,watchTabResize})',context);
  const stop=watchTabResize(group);
  assert.equal(observed,group);
  revealTab(group,{offsetLeft:345,offsetWidth:66});
  assert.ok(queued>0);
  revealTab(group,{offsetLeft:0,offsetWidth:66});
  assert.equal(queued,null);assert.equal(left,0);
  context.innerWidth=390;callback();
  assert.equal(left,44);assert.equal(queued,null);
  group.scrollLeft=175;callback();
  assert.equal(left,175);
  stop();assert.ok(stopped);
});

test('换批保留键盘顺序，复用同规格文字封面的行高并在绘制前按实际尺寸校正',()=>{
  const rows=[],observed=new Set(),compact={matches:false};
  let resize,moves=0,reads=0;
  function insert(el,before){
    if(el.isConnected)el.remove();
    rows.splice(before?rows.indexOf(before):rows.length,0,el);moves++;
  }
  const grid={addEventListener(){},classList:{add(){}},insertBefore:insert,moveBefore:insert,
    get lastElementChild(){return rows.at(-1);}};
  function card(id){
    return {dataset:{id},style:{},hidden:false,
      get offsetHeight(){reads++;return 200;},
      get isConnected(){return rows.includes(this);},
      get previousElementSibling(){return rows[rows.indexOf(this)-1];},
      remove(){rows.splice(rows.indexOf(this),1);},
      querySelector(selector){
        if(selector==='.zx-art')return id.length===1;
        if(selector==='.zx-poster'&&id.startsWith('p'))return {dataset:{length:'medium'}};
        return null;
      }};
  }
  const document={createElement:()=>({content:{},set innerHTML(s){this.content.children=s.trim().split(' ').map(card);}})};
  const source=fs.readFileSync(new URL('../public/web/discovery-grid.mjs',import.meta.url),'utf8');
  const create=vm.runInNewContext(source.replace(/^import .*;$/m,'').replace('export ','')+'\ncreateTopicGrid',{
    document,matchMedia:()=>compact,motionAllowed:()=>false,stopMotion(){},ResizeObserver:class{
      constructor(fn){resize=fn;}
      observe(el){observed.add(el);}unobserve(el){observed.delete(el);}disconnect(){observed.clear();}
    }});
  const cards=create(grid,({key})=>key+' ');
  const render=(ids,change)=>{
    const keys=ids?ids.split(' '):[];
    cards.render(keys.map(key=>({key})),change);
    assert.deepEqual(rows.filter(el=>!el.hidden).map(el=>el.dataset.id),keys);
    assert.equal(observed.size,rows.length);
  };
  render('a b p0 c d p1 e f p2 g h p3');
  moves=reads=0;
  render('d e p1 f g p2 h a p3 b c p4','shuffle');
  assert.ok(moves<=6);assert.equal(reads,0);
  const poster=rows.find(el=>el.dataset.id==='p4');
  assert.equal(poster.style.gridRowEnd,'span 112');
  compact.matches=true;
  resize([{target:poster,borderBoxSize:[{blockSize:252}]}]);
  assert.equal(poster.style.gridRowEnd,'span 134');
  render('h p4 note c','shuffle');
  assert.equal(rows.find(el=>el.dataset.id==='note').style.gridRowEnd,undefined);
  render('','hide');assert.equal(cards.count,0);assert.equal(rows.length,8);
  render('c h','undo');assert.equal(cards.count,2);
  cards.close();assert.equal(observed.size,0);
});
