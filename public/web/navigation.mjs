import { selectTab, revealTab, watchTabResize } from './switch-motion.mjs';
import { icon, button, routeButton as link } from './ui.mjs';

export const channel = feed => `<nav class="zx-channels" aria-label="发现频道">${[['discover','推荐'],['feed','动态']].map(([key,label])=>
  button(label,'navigate','',`data-route="${key}" ${feed===(key==='feed')?'aria-current="page"':''}`)).join('')}</nav>`;

const areas = [
  ['discover','发现','discover',['discover','feed','story']],
  ['learn','学习','book',['learn','today','study','topics','history','focus']],
  ['mine','我的库','layers',['mine','library','read','edit','search','capture','output','relations','work']],
];
const learn = [['learn','继续'],['today','今日安排'],['study','练习与错题'],['topics','主题包'],['history','学习记录'],['focus','专注']];
const mine = [['mine','我的足迹'],['mine/works','作品'],['library','资料'],['mine/chats','对话'],['output','问答与输出']];
const side = {feed:'动态',learn:'学习',mine:'我的库',read:'阅读',story:'情景',work:'我的尝试',capture:'收集与加工',edit:'编辑',search:'检索',relations:'知识联系',manage:'设置与管理',settings:'系统设置',jobs:'任务记录'};
const userGuide = [['today','今日安排'],['capture','收集'],['library','资料'],['study','练习'],['topics','主题包'],['search','检索'],['output','问答与输出']];
function switchBar(nav, group, tabs, current) {
  const fresh = nav.dataset.group !== group;
  if (fresh) {
    nav.dataset.group = group;
    nav.innerHTML = tabs.map(([key,name,symbol]) => link((symbol ? icon(symbol) : '')+name,key)).join('');
  }
  const button = [...nav.children].find(el => el.dataset.route === current) || null;
  selectTab(nav,button,'aria-current',!fresh);
  if ((nav.id === 'subnav' || group === 'practice') && !(fresh && button===nav.firstElementChild)) {
    revealTab(nav,button,!fresh);
  }
}

export function updateShell(route, practice, holdLayout = false) {
  const view = route.split('/')[0];
  const section = areas.find(([, , , pages])=>pages.includes(view))?.[0];
  const nav = document.querySelector('#sidebar');
  nav.classList.toggle('practice-nav',practice);
  switchBar(nav,practice?'practice':'areas',practice?userGuide:areas,practice?view:section);
  const sub = document.querySelector('#subnav');
  const tabs = section==='learn' ? learn : section==='mine' ? mine : [];
  const current = view==='mine' ? route : view;
  const hide = !tabs.some(([key])=>key===current) || practice || view==='study' && route.includes('/');
  const publish = () => {
    sub.inert = false;
    sub.hidden = hide;
    if (!hide) switchBar(sub,section,tabs,current);
    else if (sub.firstChild) {
      sub.replaceChildren();
      delete sub.dataset.group;
    }
  };
  // Moving the secondary bar while the last page is still painted would
  // shift the entire old page for one frame. Commit it with the new content.
  const defer = holdLayout && (sub.hidden!==hide || (!hide && sub.dataset.group!==section));
  if (defer) sub.inert = true;
  else publish();
  const label = (view==='mine' && route.includes('/') ? '' : side[view]) || tabs.find(([key])=>key===current)?.[1] || '发现';
  const name = document.querySelector('#page-name');
  if (name.textContent !== label) {
    name.textContent = label;
    document.title = label + ' · 知序';
  }
  const root = document.documentElement;
  if (root.dataset.area !== (section || 'tools')) root.dataset.area = section || 'tools';
  document.querySelector('#account-menu').open = false;
  const brand=document.querySelector('#brand'), home=practice?'#today':'#discover';
  if (brand.getAttribute('href')!==home) brand.href=home;
  if (defer) return publish;
}

// Keep the channel switch itself operable during a slow read. The rest of the
// outgoing page cannot submit or change anything until the new page mounts.
export function holdPage(main, route) {
  const channels = (route === 'feed' || route === 'discover') && main.querySelector('.zx-channels');
  main.inert = !channels;
  if (!channels) return;
  for (let node = channels; node !== main; node = node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling !== node) sibling.inert = true;
    }
  }
  for (const button of channels.children) {
    if (button.dataset.route === route) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
}

export function mountShell(welcome) {
  // Both bars live for the lifetime of the app, including in practice mode.
  watchTabResize(document.querySelector('#sidebar'));
  watchTabResize(document.querySelector('#subnav'));
  const menu = document.querySelector('#account-menu');
  document.querySelector('#brand').innerHTML = icon('leaf')+'知序';
  document.querySelector('#tool-search').innerHTML=icon('search');
  document.querySelector('#tool-add').innerHTML=icon('plus');
  document.querySelector('#guide-open').onclick=()=>{menu.open=false;welcome();};
  document.addEventListener('click',event=>{if(!menu.contains(event.target))menu.open=false;});
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape' && menu.open) {
      menu.open=false;
      menu.querySelector('summary').focus();
      event.preventDefault();
    }
  });
}
