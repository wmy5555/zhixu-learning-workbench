import { textCover } from './text-cover.mjs';
import { createTopicGrid } from './discovery-grid.mjs';
import { selectTab, revealTab, watchTabResize } from './switch-motion.mjs';
import { escape as e } from './markdown.mjs';
import { icon, button, routeButton as link, modal, notify, empty, busy } from './ui.mjs';
import { pendingPlan } from './api.mjs';
import { topics, recall, labels, sourceTopic, lastWork, continuation } from './scenarios.mjs';
import { channel } from './navigation.mjs';
import { storyPage } from './story-page.mjs';

const attr = (label,role,extra='',css='') => `<button type="button" data-journey="${role}" class="${css}" ${extra}>${label}</button>`;
const tag = (t,css='')=>`<span class="zx-tag ${css}">${e(t)}</span>`;
const format = t => new Date(t).toLocaleDateString('zh-CN',{month:'short',day:'numeric'});
const on = (root,callback) => {
  root.addEventListener('click',event=>{
    const el=event.target.closest('[data-journey]');
    if(!el || !root.contains(el))return;
    event.preventDefault();
    const role=el.dataset.journey;
    busy(['filter','shuffle','all'].includes(role)?null:el,()=>callback(role,el));
  });
};


function art(t,css='') {
  if(!t.size)return '';
  return `<img class="zx-art ${css}" width="${t.size[0]}" height="${t.size[1]}" src="/web/covers/${e(t.key)}.webp" alt="" decoding="async" loading="lazy">`;
}

function tile(t) {
  const visual = t.origin==='note'
    ? `<span class="zx-excerpt"><small>${icon('book')}我的资料</small><span dir="auto">${e(t.source.slice(0,140))}</span></span>`
    : t.origin==='story' ? art(t) : textCover(t);
  const open=link(visual+`<strong>${e(t.title)}</strong>`,'story/'+t.key,'zx-tile-open');
  return `<article class="zx-tile" data-id="${e(t.key)}">${open}
    <div class="zx-meta">${tag(t.topic)}${attr(icon('omit')+'不感兴趣','hide',`aria-label="不感兴趣，${e(t.title)}"`)}</div></article>`;
}

function storyStrip(p) {
  if(!p)return '';
  const {topic:t,active}=p;
  const label=active?'接着看':'精选';
  return `<button class="zx-continue" data-route="story/${e(t.key)}" data-action="navigate" title="${e(t.title)}" aria-label="${label}，${e(t.title)}">${icon('book')}${label}<span> · ${e(t.feature?.name || t.title)}</span></button>`;
}

function selector(prefs,notes,write,ready) {
  const choices = notes.filter(n=>['knowledge','source'].includes(n.kind)&&!n.meta?.deleted);
  const selected = new Set(prefs.sources);
  const d=modal('从我的资料出题',`<p class="zx-muted">仅用你选中的资料在本机出题。取消选择不影响原文和已经留下的判断。</p>
    <input class="zx-search" type="search" aria-label="找资料" placeholder="搜索标题或正文">
    <div class="zx-selection"></div>
    <div class="actions">${attr('保存选择','apply','','primary')}${link('收集新内容','capture','text-button')}</div>`);
  const box=d.querySelector('.zx-selection'),query=d.querySelector('input');
  function draw(){
    const needle=query.value.trim().toLowerCase();
    const list=choices.filter(n=>!needle||String(n.title+' '+n.body).toLowerCase().includes(needle));
    box.innerHTML=list.map(n=>`<label><input type="checkbox" value="${e(n.id)}" ${selected.has(n.id)?'checked':''}><span>${e(n.title)}</span></label>`).join('')||
      `<p>${choices.length?'没有找到相关资料。':'收集一份文字或文件后，就可以在这里选题。'}</p>`;
  }
  box.onchange=ev=>ev.target.checked?selected.add(ev.target.value):selected.delete(ev.target.value);
  query.oninput=draw;
  draw();
  on(d,async()=>{await write({sources:[...selected]});d.close();ready();});
}

function mix(stories, extras, offset) {
  const rotate = (items,step) => items.length ? [...items.slice(step%items.length),...items.slice(0,step%items.length)] : [];
  const group=rotate(stories,offset*3),used=new Set(),covers=new Set();
  for(let i=0;i<extras.length && used.size<4;i++){
    const item=extras[(offset+i)%extras.length];
    if(used.has(item.title)||covers.has(item.coverLine))continue;
    if(item.coverLine)covers.add(item.coverLine);
    group.splice(2+used.size*3,0,item);
    used.add(item.title);
  }
  return group;
}

// Posts can span several pages of long text. Do this once per visit, before
// touching the DOM. Yield only when a slower CPU has used half a 60 Hz frame.
async function makeTopics(posts, isCurrent) {
  const result=[];
  let start=performance.now();
  for(let i=0;i<posts.length;i++){
    const topic=sourceTopic(posts[i]);
    if(topic?.coverLine)result.push(topic);
    if((i+1)%16===0 && globalThis.scheduler?.yield && performance.now()-start>=8){
      await globalThis.scheduler.yield();
      if(!isCurrent())break;
      start=performance.now();
    }
  }
  return result;
}

export function createJourney({api,state,go,refreshBoot}) {
  let category='',offset=0,scrollLeft=0;
  const load=async()=>{
    const data=await api.get('/api/personal');
    if (data.space!==state.boot.space) throw Error('知识空间已更改，请刷新后继续。');
    return data;
  };
  const sources = async()=> (await api.get('/api/reading-feed')).items.filter(t=>t.body||t.source!=='x')
    .sort((a,b)=>Date.parse(b.discoveredAt || b.publishedAt)-Date.parse(a.discoveredAt || a.publishedAt));
  async function discover(){
    const visit=state.sequence;
    const [data,posts]=await Promise.all([load(),sources().catch(()=>[])]);
    const dynamic=visit===state.sequence?await makeTopics(posts,()=>visit===state.sequence):[];
    const notes=state.boot.notes;
    const {entries,preferences:prefs,space}=data;
    const hide = id=>prefs.hidden.includes(id);
    async function save(patch) {
      Object.assign(prefs,await api.put('/api/personal/preferences',{...prefs,...patch,space}));
    }
    return {html:'<section class="zx-discover" aria-label="推荐话题"><div class="zx-chapters"></div><div class="zx-undo" aria-live="polite"></div><div class="zx-grid"></div></section>',bind(){
      const root=document.querySelector('.zx-discover'),grid=root.querySelector('.zx-grid'),top=root.querySelector('.zx-chapters');
      const undo=root.querySelector('.zx-undo'), cards=createTopicGrid(grid,tile);
      const groups=new Map();
      let lastHidden=null, saved, categories, strip='', activeStrip;
      top.innerHTML=channel(false)+`<div class="zx-filters" role="group" aria-label="按兴趣筛选"></div>
        ${attr(icon('swap')+'<span>换一批</span>','shuffle','aria-label="换一批话题"','zx-shuffle')}
        <details class="zx-more"><summary aria-label="推荐设置" title="推荐设置">···</summary><div class="account-panel">
          ${attr('从我的资料出题','select')}
          ${attr('恢复略过的话题','reset','hidden')}
          ${attr('不再置顶这个故事','dismiss','hidden')}
        </div></details>`;
      const filters=top.querySelector('.zx-filters'), shuffle=top.querySelector('.zx-shuffle');
      const reset=top.querySelector('[data-journey=reset]'), dismiss=top.querySelector('[data-journey=dismiss]');
      const all=top.querySelector('[data-route=discover]');
      const stopWatching=watchTabResize(filters);
      filters.onscroll=()=>{scrollLeft=filters.scrollLeft;};
      function updateTopics() {
        const byId=prefs.sources.length ? new Map(notes.map(n=>[n.id,n])) : null;
        saved=prefs.sources.map(id=>byId.get(id)).filter(Boolean).map(n=>sourceTopic(n,true)).filter(Boolean);
        categories=[...new Set([...topics,...saved,...dynamic].map(t=>t.topic))];
        if(!categories.includes(category)) category='';
        groups.clear();
        filters.innerHTML=categories.map(c=>attr(e(c),'filter',`data-key="${e(c)}" aria-pressed="false"`)).join('');
      }
      function draw(change) {
        if(!groups.has(category)){
          const matches=t=>!hide(t.key)&&(!category||category===t.topic);
          const stories=topics.filter(matches);
          const add=[...saved.slice(0,1),...dynamic.slice(0,2),...saved.slice(1),...dynamic.slice(2)].filter(matches);
          groups.set(category,{stories,add,next:continuation(entries,prefs,category)});
        }
        const {stories,add,next}=groups.get(category);
        const group=mix(stories,add,offset);
        const active=[...filters.children].find(v=>v.dataset.key===category)||null;
        const scroll=active && (filters.scrollWidth>filters.clientWidth || (next && (!activeStrip || activeStrip.hidden)));
        selectTab(filters,active,'aria-pressed',Boolean(change));
        const markup=storyStrip(next);
        if(markup && markup!==strip){
          activeStrip?.remove();
          shuffle.insertAdjacentHTML('beforebegin',markup);
          activeStrip=top.querySelector('.zx-continue');
          strip=markup;
        }
        if(activeStrip)activeStrip.hidden=!next;
        reset.hidden=!prefs.hidden.length;
        dismiss.hidden=!next||next.active;
        if(category)all.title='查看全部推荐';
        else all.removeAttribute('title');
        if(lastHidden||undo.firstChild)undo.innerHTML=lastHidden?`已略过这条推荐 ${attr('撤销','undo')}`:'';
        root.querySelector('.zx-none')?.remove();
        if(!group.length)grid.insertAdjacentHTML('afterend',`<div class="zx-none">${empty('这一组看完了','可以回到全部话题，也可以选一份自己的资料。',category?attr('看全部','all','','primary'):attr('恢复略过的话题','reset','','primary'))}</div>`);
        if(!change && scrollLeft)filters.scrollLeft=scrollLeft;
        if(scroll)revealTab(filters,active,Boolean(change));
        cards.render(group,change);
      }
      updateTopics();
      draw();
      function leave(){if(root.isConnected)return;stopWatching();cards.close();window.removeEventListener('zhixu:web-page',leave);}
      window.addEventListener('zhixu:web-page',leave);
      all.addEventListener('click',event=>{
        if(root.closest('[data-navigating]'))return;
        event.preventDefault();
        top.querySelector('details').open=false;
        filters.scrollLeft=0;scrollLeft=0;
        if(category||lastHidden){category='';lastHidden=null;draw('all');}
      });
      on(root,async(role,el)=>{
        top.querySelector('details').open=false;
        if(role==='select') return selector(prefs,notes,save,()=>{
          category=prefs.sources.length?'我的资料':'';offset=0;updateTopics();draw('select');
        });
        if(role==='filter'){category=category===el.dataset.key?'':el.dataset.key;offset=0;}
        if(role==='all')category='';
        if(role==='shuffle'){offset++;if(cards.count<2){category='';notify('换几个方向看看。');}}
        if(role==='dismiss')await save({dismissed:topics.find(t=>t.feature).feature.edition});
        if(role==='reset')await save({hidden:[]});
        if(role==='undo')await save({hidden:prefs.hidden.filter(id=>id!==lastHidden)});
        lastHidden=null;
        if(role==='hide'){
          const id=el.closest('article').dataset.id;
          await save({hidden:[...new Set([...prefs.hidden,id])]});lastHidden=id;
        }
        if(!root.isConnected)return;
        if(['hide','undo','dismiss','reset'].includes(role))groups.clear();
        draw(role);
        if(role==='hide')undo.querySelector('button')?.focus({preventScroll:true});
        else if(!el.isConnected || el.hidden || role==='dismiss')all.focus({preventScroll:true});
      });
    }};
  }

  let readingFeedPage;
  async function feed(){
    readingFeedPage ??= (await import('./reading-feed.mjs')).readingFeedPage;
    return readingFeedPage(api,refreshBoot,()=>state.boot);
  }

  function line(t,copy,title,route,caption='') {
    return link(`${t.size?art(t,'zx-thumb'):'<span class="zx-glyph">'+icon('file')+'</span>'}
      <span class="zx-line-body"><small>${e(copy)}</small><strong>${e(title)}</strong>
        ${caption?`<span>${e(caption)}</span>`:''}</span>${icon('arrow')}`,route,'zx-line');
  }
  async function learn(){
    const {entries,preferences}=await load();
    const current=entries.filter(row=>row.stage!=='done' && (row.answers.length||row.draft));
    const suggested=topics.filter(t=>!preferences.hidden.includes(t.key) && !entries.some(row=>row.id===t.key));
    const main=current.length?recall(current[0]):suggested.find(t=>t.feature)||suggested[0];
    const first=current[0];
    const plan=pendingPlan(state.boot.today);
    const lead=main?`<section class="zx-lead">
        ${art(main)}
        <div>${tag(first?'接着上次':'可以从这里开始')}
        <h1>${e(main.title)}</h1><p>${e(first?.answers.at(-1)?.text || first?.draft || main.scene)}</p>
        ${link((first?'继续这一段':'试试这个情景')+icon('arrow'),'story/'+main.key,'primary')}</div>
      </section>`:'';
    const more=current.slice(1).map(row=>line(recall(row),'未完成',row.story.title,'story/'+row.id,row.answers.at(-1)?.text||row.draft));
    const next=suggested.filter(t=>t!==main).slice(0,3).map(t=>line(t,t.topic,t.title,'story/'+t.key,t.teaser));
    return {html:`<div class="zx-hub zx-learn">
      ${lead}
      <div class="zx-learn-columns"><section>
        ${more.length?'<h2>还有这些可以继续</h2>'+more.join(''):''}
        ${next.length?'<h2>试一件小事</h2>'+next.join(''):''}
        ${!next.length&&!more.length?link('回发现找新话题','discover','zx-line'):''}
      </section>
      <section class="zx-review"><h2>从资料里复习</h2>
        ${plan.first?`<p>${e(plan.first.title)}</p>${button('开始这次练习','start-plan','primary',`data-id="${e(plan.first.id)}"`)}`:
          '<p>想回顾什么，自己挑一份资料就好。</p>'}
        ${link('今日安排 '+(plan.items.length?'· '+plan.items.length+' 项':'')+icon('arrow'),'today','zx-tool')}
        ${link('翻看错题'+icon('arrow'),'study','zx-tool')}
        ${link('从资料出题'+icon('arrow'),'mine/sources','zx-tool')}
      </section></div></div>`};
  }

  async function mine(type){
    if(!['works','chats','sources',undefined].includes(type))type=undefined;
    const data=await load(),{entries,preferences:prefs,space}=data;
    const works=type==='works', chats=type==='chats';
    const themes=[...new Set(state.boot.notes.map(note=>note.meta?.topic).filter(Boolean))].slice(0,5);
    let needle='';
    const matchesSearch=values=>!needle||values.some(text=>String(text||'').toLowerCase().includes(needle));
    const noneFound='<p class="zx-muted">没有匹配的记录，换个词试试。</p>';
    function threadList(items){
      const rows=items.filter(row=>matchesSearch([row.title]));
      if(needle&&!rows.length)return noneFound;
      return rows.map(row=>attr(`${icon('chat')}<span class="zx-line-body"><strong>${e(row.title)}</strong><small>${format(row.updatedAt)} · ${row.count} 轮</small></span>${icon('arrow')}`,'open-chat',`data-id="${e(row.id)}"`,'zx-line')).join('') ||
      empty('还没有对话','在任意页面打开「问知序」，成功的问答会留在这里。');
    }
    function list() {
      const rows=entries.filter(row=>(works?lastWork(row):row.answers.length)&&
        matchesSearch([row.story.title,row.story.topic,...row.answers.map(a=>a.text)]));
      if(needle&&!rows.length)return noneFound;
      return rows.map(row=>{
        const value=works?lastWork(row):row.answers.at(-1).text;
        const title=(works?'作品':labels[row.answers.at(-1).kind])+' · '+format(row.updatedAt);
        return line(recall(row),title,value,'work/'+row.id,row.story.title);
      }).join('') || empty(works?'还没有作品':'还没有留下判断',works?'把试过的办法写成一句可复用的话，就有了第一件作品。':'在故事里选一次、写一句，之后就能看到当时的自己。',link('去发现看看','discover','primary'));
    }
    const title=chats?'与知序的对话':works?'作品':'我的足迹';
    const tool=chats?attr('新对话','new-chat','','primary'):attr(icon('plus')+' 从资料出题','select','','zx-source-button');
    return {html:`<section class="zx-hub zx-shelf">
      <div class="zx-heading"><h1>${title}</h1>${tool}</div>
      ${!type?`<div class="zx-shortcuts">
        ${link(icon('file')+'看资料','library')}${link(icon('network')+'知识联系','relations')}
        ${link(icon('search')+'检索','search')}${link(icon('book')+'练习记录','history')}
      </div>`:''}
      ${!type&&themes.length?`<div class="zx-topics">${themes.map(name=>button(e(name),'topic-search','text-button',`data-topic="${e(name)}"`)).join('')}</div>`:''}
      <label class="zx-find" ${!(chats?data.conversations.length:entries.some(r=>works?lastWork(r):r.answers.length))?'hidden':''}>${icon('search')}
        <input type="search" aria-label="在本页查找" placeholder="${chats?'查找对话标题':works?'查找作品或当时的判断':'查找话题、判断和尝试'}"></label>
      <div class="zx-results">${chats?threadList(data.conversations):list()}</div>
    </section>`,bind(){
      const root=document.querySelector('.zx-shelf');
      const filter=root.querySelector('.zx-find input');
      const results=root.querySelector('.zx-results');
      filter.oninput=()=>{
        needle=filter.value.trim().toLowerCase();
        results.innerHTML=chats?threadList(data.conversations):list();
      };
      function choose(){
        selector(prefs,state.boot.notes,async patch=>{
          Object.assign(prefs,await api.put('/api/personal/preferences',{...prefs,...patch,space}));
        },()=>{category=prefs.sources.length?'我的资料':'';offset=0;go('discover');});
      }
      if(type==='sources')choose();
      on(root,(role,el)=>{
        if(role==='select')return choose();
        window.dispatchEvent(new CustomEvent('zhixu:chat',{detail:{id:el.dataset.id,new:role==='new-chat'}}));
      });
      if(chats){
        const update=async()=>{
          try{
            const latest=await load();
            if(root.isConnected){
              data.conversations=latest.conversations;
              root.querySelector('.zx-find').hidden=!data.conversations.length;
              results.innerHTML=threadList(data.conversations);
            }
          }catch(err){notify(err.message,true);}
        };
        window.addEventListener('zhixu:chat-changed',update);
        const leave=()=>{if(!root.isConnected){
          window.removeEventListener('zhixu:chat-changed',update);
          window.removeEventListener('zhixu:web-page',leave);
        }};
        window.addEventListener('zhixu:web-page',leave);
      }
    }};
  }

  async function story(id) {
    const data=await load();
    const entry=data.entries.find(row=>row.id===id);
    let topic=entry ? recall(entry) : topics.find(t=>t.key===id);
    if(!topic && id?.startsWith('post-')){
      const item=(await sources()).find(row=>'post-'+row.id===id);
      if(item)topic=sourceTopic(item);
    }
    if(!topic && id?.startsWith('note-')){
      const note=state.boot.notes.find(n=>'note-'+n.id===id && data.preferences.sources.includes(n.id));
      if(note)topic=sourceTopic(note,true);
    }
    if(!topic)return {html:empty('当前没有这个话题','你可以回到原来的栏目，重新选一条。',link('回发现','discover','primary'))};
    return storyPage({topic,entry,space:data.space,state,api,go,from:state.storyFrom || 'discover'});
  }

  async function work(id) {
    const data=await load(),entry=data.entries.find(row=>row.id===id);
    if(!entry)return {html:empty('记录已移除','',link('回我的库','mine','primary'))};
    return storyPage({topic:recall(entry),entry,space:data.space,state,api,go,from:'mine',review:true});
  }
  return { discover, feed, learn, mine, story, work };
}
