import { play, selectTab, revealTab, watchTabResize } from './switch-motion.mjs';
import { escape as e, safeLink } from './markdown.mjs';
import { icon, routeButton as link, notify, confirm, busy } from './ui.mjs';
import { snapshot, labels, lastChoice, lastWork } from './scenarios.mjs';
const control=(key,label,css='',attrs='')=>`<button type="button" data-step="${key}" class="${css}" ${attrs}>${label}</button>`;
const when=at=>new Date(at).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
const returnLabel=key=>({discover:'回发现',feed:'回动态',learn:'回学习',work:'回到记录',mine:'回我的库'})[key.split('/')[0]]||'返回';
function source(t) {
  if(!t.source)return '';
  const url=safeLink(t.url);
  const ref=t.origin==='note'?link('读原文','read/'+t.sourceId,'text-button'):
    url?`<a href="${e(url)}" target="_blank" rel="noopener noreferrer">${t.origin==='x'?'X 原帖':'AIHOT 原文'} ↗</a>`:'';
  return `<blockquote class="zx-quotation"><p dir="auto">${e(t.source)}</p>${ref}</blockquote>`;
}
function clue(t,entry) {
  const n=lastChoice(entry);
  const selected=t.picks[n];
  const extra=selected?t.twists?.[n]:null;
  return `<section class="zx-turn">
    <small>${extra?(t.origin==='story'?'接下来':'假如再多知道一件事'):'换个角度'}</small>
    <p>${e(extra||'如果有人持相反意见，什么证据会让你重新考虑刚才的判断？')}</p>
    <details><summary>看看这一层怎么想</summary>
    ${selected?`<p>${e(selected[1])}</p>`:''}<h3>${e(t.concept)}</h3><p>${e(t.lesson)}</p></details>
  </section>`;
}
export function storyPage({topic:t,entry,space,api,state,go,from,review=false}) {
  const path='/api/personal/entries/'+encodeURIComponent(t.key);
  let row=entry||{answers:[],stage:'think',revision:null,draft:'',story:snapshot(t)};
  let draft=row.draft,editing=-1,timer,queue=Promise.resolve(),saving=false,failed=false;
  let action=row.draftKind || (row.answers.length?'attempt':'judgment');
  let root,stopWatching;
  const intro=()=>`<div class="zx-context">
      <span class="zx-tag">${e(t.topic)} · ${review?'回看':'情景练习'}</span>
      <h1>${e(t.title)}</h1>${source(t)}
      <p class="zx-scene">${e(t.scene)}</p>
      <h2>${e(t.question)}</h2>
    </div>`;
  function history() {
    return `<div class="zx-timeline">${row.answers.map((answer,i)=>`<section class="zx-response">
        <small>${labels[answer.kind]} · ${when(answer.at)}</small><p>${e(answer.text)}</p>
        ${review?`<div class="zx-mini">${answer.kind!=='choice'?control('edit','修改','',`data-i="${i}"`):''}
        ${control('remove','移除','',`data-i="${i}"`)}${answer.kind==='attempt'||answer.kind==='judgment'?control('convert','整理成作品','',`data-i="${i}"`):''}</div>`:''}
      </section>`).join('')}</div>`;
  }
  function picks(){
    return `<div class="zx-picks">${t.picks.map(([title],i)=>control('pick',
      `<span>${String.fromCharCode(65+i)}</span>${e(title)}${icon('arrow')}`,'',`data-i="${i}"`)).join('')}</div>
      <div class="zx-mini">${control('hint','给我一点提示')}${control('read','只看拆解')}</div>
      <p class="zx-help" hidden></p>`;
  }
  function modeCopy(){
    const focus=t.picks[lastChoice(row)]?.[2] || t.action || t.ask || t.question;
    const prompts={judgment:'说说你的判断',attempt:focus,work:'把这次尝试，写成一段可以带走的成果。',reflection:'做完之后，你还愿意再试一次吗？'};
    return {
      prompt:prompts[action],
      rows:action==='work'?6:3,
      placeholder:action==='work'?'给下次的自己，或给一位朋友…':'写一句就可以…',
      button:({judgment:'说说看',work:'保存作品',attempt:'记下尝试',reflection:'留下感受'})[action],
    };
  }
  function composer(){
    const initial=!row.answers.length,copy=modeCopy();
    return `<div class="zx-composer">
      ${!initial && editing<0 ? `<div class="zx-mode" role="group" aria-label="回答方式">${['attempt','work','reflection','judgment'].map(k=>control('mode',
          {attempt:'动手试试',work:'写成作品',reflection:'做完以后',judgment:'补充判断'}[k],'',`data-kind="${k}" aria-pressed="${action===k}"`)).join('')}</div>`:''}
      <label for="zx-answer">${editing>=0?'修改这条记录':initial?'也可以自己说':e(copy.prompt)}</label>
      <textarea maxlength="12000" rows="${copy.rows}" id="zx-answer" placeholder="${copy.placeholder}">${e(draft)}</textarea>
      <div class="zx-savebar"><span role="status">${editing>=0?'':draft?'草稿已保留':row.revision?'已存到我的库':'回答会自动保存在本机'}</span>
      ${editing>=0?control('cancel','取消','text-button'):''}
      ${control('send',editing>=0?'保存修改':copy.button,
        'primary',draft.trim()?'':'disabled')}</div>
    </div>`;
  }
  function view(){
    const answered=Boolean(row.answers.length);
    const completed=row.stage==='done';
    const head=`<div class="zx-story-head">${link(icon('back')+returnLabel(from),from,'text-button')}
        ${row.revision?review?control('delete','移除整条记录','text-button'):link('在我的库中查看','work/'+t.key,'text-button'):''}</div>`;
    const trail=review?`<details class="zx-origin"><summary>当时的情景和出处</summary>${intro()}</details>${history()}`:
        intro()+(answered?history():'');
    return head+
      (review?`<h1>${e(t.title)}</h1>`:'')+trail+
      (answered?clue(t,row):picks())+
      (completed&&!review?`<div class="zx-finish"><p>${lastWork(row)?'作品已经留在我的库。':'这次的判断已留下，随时可以回来补充。'}</p>
         ${link('回发现','discover','primary')}${control('again','再试一步','text-button')}</div>`:
         composer()+(answered?`<div class="zx-stop">${review?link('回到情景','story/'+t.key,'text-button'):control('done','这次到这里','text-button')}</div>`:''));
  }
  function sync(){
    if(!root?.isConnected)return;
    const info=root.querySelector('[role=status]');
    if(info)info.textContent=failed?'没有保存成功，请重试':saving?'保存中…':editing>=0?'':draft?'草稿已保留':row.revision?'已存到我的库':'回答会自动保存在本机';
    state.dirty=failed||saving||editing>=0||draft!==row.draft;
  }
  function write(change) {
    clearTimeout(timer);
    const next=queue.then(async()=>{
      saving=true;sync();
      try{
        const body={...row,...change(row),space};
        row=await api.put(path,body);
        failed=false;
      }catch(err){failed=true;throw err;}
      finally{saving=false;sync();}
    });
    queue=next.catch(()=>{});
    return next;
  }
  async function flush() {
    clearTimeout(timer);
    await queue;
    if(editing>=0)return;
    if(draft!==row.draft || (draft && row.draftKind!==action)){
      const copy=draft,kind=action;
      await write(()=>({draft:copy,draftKind:kind}));
    }
  }
  function mountMode() {
    stopWatching?.();
    const group=root.querySelector('.zx-mode');
    if(!group)return;
    stopWatching=watchTabResize(group);
    const active=group.querySelector('[aria-pressed=true]');
    selectTab(group,active,'aria-pressed',false);
    revealTab(group,active,false);
  }
  function redraw(focus=''){
    if(!root.isConnected)return;
    root.innerHTML=view();
    mountMode();
    sync();
    const target=root.querySelector(focus||'.zx-turn');
    if(target){
      if(focus==='#zx-answer')target.focus({preventScroll:true});
      if(!review||focus)target.scrollIntoView({block:'nearest',behavior:'instant'});
      if(target.classList.contains('zx-turn'))
        play(target,[{opacity:.45,transform:'translateY(6px)'},{opacity:1,transform:'none'}],210);
    }
  }
  async function transition(role,el) {
    const index=Number(el.dataset.i);
    if(role==='read'||role==='hint'){
      const p=root.querySelector('.zx-help');
      p.hidden=false;
      p.textContent=role==='read'?t.lesson:'从你最想亲眼确认的一件事开始。'+(t.teaser||'如果只剩十分钟，你会先查哪一点？');
      return;
    }
    if(role==='mode'){
      if(action===el.dataset.kind)return;
      action=el.dataset.kind;
      const group=el.parentElement, input=root.querySelector('#zx-answer'), copy=modeCopy();
      selectTab(group,el,'aria-pressed');
      root.querySelector('label[for=zx-answer]').textContent=copy.prompt;
      root.querySelector('[data-step=send]').textContent=copy.button;
      input.rows=copy.rows;
      input.placeholder=copy.placeholder;
      revealTab(group,el);
      await flush();
      return;
    }
    if(role==='cancel'){editing=-1;draft=row.draft;action=row.draftKind;redraw('#zx-answer');return;}
    if(role==='edit'||role==='convert'){
      if(editing>=0||draft.trim()){
        notify('请先保存或取消当前输入。');return;
      }
      if(role==='edit')editing=index;
      draft=row.answers[index].text;
      action=role==='edit'?row.answers[index].kind:'work';
      redraw('#zx-answer');
      return;
    }
    if(role==='remove'||role==='delete'){
      if(!await confirm(role==='delete'?'移除这次情景记录？':'移除这一条记录？',
        '仅清理本机的这份记录，原始资料不受影响。不能撤销。','移除'))return;
      await flush();
      if(role==='delete'||(row.answers.length===1&&!draft)){
        await api.remove(path,{space,revision:row.revision});
        state.dirty=false;
        state.beforeRoute=null;
        return go('mine',{replace:true,force:true});
      }
      await write(r=>({answers:r.answers.filter((_,i)=>i!==index)}));
      editing=-1;draft=row.draft;action=row.draftKind;
      redraw('.zx-timeline');
      return;
    }
    if(role==='done'||role==='again'){
      await flush();
      await write(()=>({stage:role==='done'?'done':'try'}));
      redraw(role==='done'?'.zx-finish':'#zx-answer');
      return;
    }
    if(role!=='pick'&&role!=='send')return;
    const pick=role==='pick',value=pick?t.picks[index][0]:draft.trim();
    if(!value)return;
    const kind=pick?'choice':action;
    const entry={kind,text:value,at:new Date().toISOString(),...(pick?{choice:index}:{})};
    const after=pick?draft:editing>=0?row.draft:'';
    await write(r=>({
      answers:editing>=0?r.answers.map((a,i)=>i===editing?{...a,text:value}:a):[...r.answers,entry],
      stage:kind==='work'||review&&r.stage==='done'?'done':'try',
      draft:after,draftKind:after?r.draftKind:'attempt',
    }));
    draft=row.draft;editing=-1;action=row.draftKind;
    redraw(review?'.zx-response:last-child':kind==='work'?'.zx-finish':kind==='choice'||row.answers.length===1?'.zx-turn':'.zx-response:last-child');
  }
  return {html:`<article class="zx-story">${view()}</article>`,bind(){
    root=document.querySelector('.zx-story');
    mountMode();
    window.addEventListener('zhixu:web-page',function leave(){
      if(root.isConnected)return;
      stopWatching?.();
      window.removeEventListener('zhixu:web-page',leave);
    });
    state.beforeRoute=async()=>{
      try{await flush();return true;}catch(err){notify(err.message,true);return false;}
    };
    root.oninput=event=>{
      if(event.target.id!=='zx-answer')return;
      draft=event.target.value;
      state.dirty=true;
      root.querySelector('[data-step=send]').disabled=!draft.trim();
      clearTimeout(timer);
      if(editing<0)timer=setTimeout(()=>flush().catch(err=>notify(err.message,true)),400);
    };
    root.onclick=event=>{
      const b=event.target.closest('[data-step]');
      if(!b||b.disabled||state.saving)return;
      busy(b.dataset.step==='mode'?null:b,async()=>{
        state.saving++;
        const input=root.querySelector('textarea');
        if(input)input.readOnly=true;
        try{await transition(b.dataset.step,b);}
        finally{if(input)input.readOnly=false;state.saving--;}
      });
    };
  }};
}
