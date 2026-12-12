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
const routeLink = (route,label,active,css='') => link(label,route,css).replace('<button ', '<button '+(active?'aria-current="page" ':''));

export function updateShell(route, practice) {
  const view = route.split('/')[0];
  const section = areas.find(([, , , pages])=>pages.includes(view))?.[0];
  const nav = document.querySelector('#sidebar');
  nav.innerHTML = practice
    ? userGuide.map(([key,name])=>routeLink(key,name,key===view)).join('')
    : areas.map(([key,name,symbol])=>routeLink(key,icon(symbol)+name,section===key)).join('');
  nav.classList.toggle('practice-nav',practice);
  const sub = document.querySelector('#subnav');
  const tabs = section==='learn' ? learn : section==='mine' ? mine : [];
  const current = view==='mine' ? route : view;
  sub.hidden = !tabs.some(([key])=>key===current) || practice || view==='study' && route.includes('/');
  sub.innerHTML = sub.hidden ? '' : tabs.map(([key,name])=>routeLink(key,name,key===current)).join('');
  if(!sub.hidden){const item=sub.querySelector('[aria-current]');sub.scrollLeft=Math.max(0,item.offsetLeft-(sub.clientWidth-item.offsetWidth)/2);}
  const label = (view==='mine' && route.includes('/') ? '' : side[view]) || tabs.find(([key])=>key===current)?.[1] || '发现';
  document.querySelector('#page-name').textContent = label;
  document.title = label + ' · 知序';
  document.documentElement.dataset.area = section || 'tools';
  document.querySelector('#account-menu').open = false;
  document.querySelector('#brand').href = practice ? '#today' : '#discover';
}

export function mountShell(welcome) {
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
