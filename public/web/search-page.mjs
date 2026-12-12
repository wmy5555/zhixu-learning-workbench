import { escape as e } from './markdown.mjs';
import { $, icon, routeButton as link, field, heading, busy, list, select, details } from './ui.mjs';
import { evidenceHTML } from './learning-display.mjs';
import { kind, kindOptions, stageOptions } from './classification.mjs';

function resultRow(note) {
  const loc = note.location || {}, via = list(note.via);
  const methods = [via.includes('keyword') && '本地文字', via.includes('semantic') && '语义'].filter(Boolean);
  const line = loc.line ? '第 ' + loc.line + ' 行' : '';
  const position = loc.field === 'title' ? '标题匹配' :
    [loc.heading && '《' + loc.heading + '》', line && (loc.type === 'semantic' ? line + '附近' : line)].filter(Boolean).join(' ');
  const summary = [kind(note.kind), note.meta?.platform, position, methods.join(' + ')].filter(Boolean).join(' · ');
  return `<article class="search-result"><h2>${link(e(note.title),'read/'+note.id,'result-title')}</h2>
    <p class="preserve-text">${e(note.snippet || '')}</p><p>${e(summary)}</p>
    ${details('核验与来源',evidenceHTML(note.meta?.evidence || [],note.limitations))}</article>`;
}

export function createSearchPage({ api, getNotes, getSequence, go, submit }) {
  // Cache only a visit opened from a result. Restoring it does not grant consent or replay the query.
  let returning;
  async function page() {
    const notes = getNotes(), context = api.getContext(), previous = returning;
    returning = null;
    let sources = list(notes).filter(note => note.kind === 'source'), restored;
    if (previous && !context.practiceId && previous.notes === notes &&
        context.version === previous.context.version && context.revision === previous.context.revision) {
      // Edits from another window or Markdown editor do not increment this tab's revision.
      const response = await api.get('/api/notes?view=versions');
      const hashes = new Map(response.notes.map(note => [note.id,note.hash]));
      const unchanged = n => Boolean(n.hash) && hashes.get(n.id) === n.hash;
      sources = sources.filter(unchanged);
      if (previous.pages.every(data => list(data.results).every(unchanged))) restored = previous;
    }
    return {html:heading('CONNECT THE DOTS','找回一个想法，发现新的联系。','检索结果会保留来源与实际采用的检索方式。',link('知识联系与建议 ↗','relations','text-button'))+
      `<form id="parity-search" class="search-composer"><div>${icon('search')}<input name="q" type="search" required placeholder="你在找什么？" aria-label="搜索内容"><button class="primary" type="submit">搜索 ${icon('arrow')}</button></div>${details('检索方式与筛选范围',`<div class="form-grid">${select('检索方式','mode',[['keyword','本地文字'],['semantic','纯语义'],['hybrid','语义与文字']])}${select('类别','kind',kindOptions)}${select('学习状态','stage',stageOptions)}</div><label class="check"><input type="checkbox" name="cloud"> 允许本次查询发给已配置的语义服务（可能计费）</label><div class="form-grid">${select('来源','source',[['','全部来源'],...sources.map(n=>[n.id,n.title])])}${field('主题','topic')}${field('起始日期','from',{type:'date'})}${field('结束日期','to',{type:'date'})}</div>`)}</form><div id="parity-results"></div>`,

      bind() {
        const form = $('#parity-search'), host = $('#parity-results');
        const { mode, cloud } = form.elements;
        const mountedSequence = getSequence();
        let revision = 0, shown;
        host.onclick = event => {
          if (event.target.closest('.result-title') && !context.practiceId) returning = shown;
        };

        const canContinue = parameters => parameters.privacy !== 'cloud' ||
          cloud.checked && mode.value === parameters.mode;
        function syncMode() {
          for (const option of mode.options) option.disabled = option.value !== 'keyword' && !cloud.checked;
          if (!cloud.checked) mode.value = 'keyword';
          const more = host.querySelector('[data-more]');
          if (more && shown && !more.hasAttribute?.('aria-busy')) {
            more.disabled = !canContinue(shown.parameters);
            more.textContent = !more.disabled ? '加载下一页' :
              !cloud.checked ? '重新允许云端查询后可继续' : '选择原检索方式后可继续';
          }
        }
        syncMode();
        cloud.onchange = mode.onchange = syncMode;

        async function render(parameters, cursor) {
          if (cursor && (host.inert || !canContinue(parameters))) return;
          const request = ++revision;
          const isCurrent = () => request === revision && mountedSequence === getSequence() && host.isConnected;
          const query = new URLSearchParams({ ...parameters, ...(cursor ? { cursor } : {}) });
          if (!cursor) host.inert = true;
          let data;
          try {
            data = await api.get('/api/search?' + query);
          } catch (error) {
            if (isCurrent()) throw error;
            return;
          } finally {
            if (!cursor && request === revision) host.inert = false;
          }
          if (!isCurrent()) return;
          if (!cursor) shown = { parameters, pages:[], context, notes };
          shown.pages.push(data);
          display(data, parameters, Boolean(cursor));
        }

        function display(data, parameters, append) {
          const { nextCursor } = data;
          if (!append) host.innerHTML = '';
          host.querySelector('[data-more]')?.remove();
          host.insertAdjacentHTML('beforeend',list(data.results).map(resultRow).join('')||'<p class="empty">未找到相关资料。</p>');
          host.insertAdjacentHTML('beforeend',details('本次检索诊断',`<pre class="parity-json">${e(JSON.stringify(data.diagnostics,null,2))}</pre>`)+(nextCursor?'<button class="text-button" data-more>加载下一页</button>':''));
          const more = host.querySelector('[data-more]');
          if (more) {
            more.onclick = event => busy(event.currentTarget, () => render(parameters, nextCursor)).finally(syncMode);
            syncMode();
          }
        }

        const current = api.getContext();
        if (restored && current.version === context.version && current.revision === context.revision &&
            !current.practiceId && notes === getNotes()) {
          shown = restored;
          for (const field of ['q','kind','stage','source','topic','from','to']) {
            if (form.elements[field]) form.elements[field].value = shown.parameters[field] || '';
          }
          cloud.checked = false;
          syncMode();
          shown.pages.forEach((data,i) => display(data,shown.parameters,i > 0));
        }

        submit(form, async values => {
          syncMode();
          const parameters = { ...values, mode: mode.value, privacy: cloud.checked ? 'cloud' : 'local', limit: 20 };
          delete parameters.cloud;
          await render(parameters);
        });
      },
    };
  }

  async function openQuery(query) {
    returning = null;
    if (!await go('search')) return;
    const form = $('#parity-search');
    if (!form) return;
    form.elements.q.value = query;
    form.requestSubmit();
  }

  return { page, openQuery };
}
