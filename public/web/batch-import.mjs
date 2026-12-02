import {escape as e} from './markdown.mjs';
import {modal,routeButton as link} from './ui.mjs';

export function confirmedNote(note) {
  if (typeof note?.id !== 'string' || !note.id.trim()) throw Error('未收到完整保存回执，请核对资料库后重试。');
  return note;
}

// UI Moments, Download Ring (a82d4693): confirmed imports supply the count.
export function showImportProgress(meter, status, saved, total, detail = '') {
  meter.hidden = total < 2;
  if (total) {
    meter.max = total;
    meter.value = saved;
  }
  const message = total ? `已保存 ${saved} / ${total} 份。${detail}` : '';
  if (status.textContent !== message) status.textContent = message;
}
export async function prepareTexts(files){
  if(!files.length||files.length>100)throw Error('每批请选择 1–100 份文本。');
  const rows=[];
  for(const file of files){
    if(!/\.(txt|md|markdown)$/i.test(file.name))throw Error(`${file.name} 不是 TXT 或 Markdown。`);
    if(file.size>2*1024*1024)throw Error(`${file.name} 超过 2 MB，请拆分。`);
    const body=await file.text();
    if(!body.trim()||body.length>500000)throw Error(`${file.name} 须为 1–500000 个字符。`);
    rows.push({title:file.name.replace(/\.[^.]+$/,''),body,platform:'文本文件',locator:file.name,state:'pending'});
  }
  return rows;
}
export async function batchImport(files,{api,refreshBoot,state}){
  const rows=await prepareTexts(files);
  const d=modal('先核对，再收入资料库',`<p class="form-note">共 ${rows.length} 份，只保存原文，不调用 AI。同正文由后端合并出处。失败后重试仅继续未确认的项目。</p><div data-rows></div><progress class="import-progress" aria-hidden="true" value="0" max="${rows.length}"></progress><p data-status role="status"></p><div class="actions"><button class="primary" type="button" data-run>确认批量导入</button></div>`,{wide:true});
  const host=d.querySelector('[data-rows]'),run=d.querySelector('[data-run]'),status=d.querySelector('[data-status]'),meter=d.querySelector('progress');
  let running=false,saved=0;
  d.beforeClose=()=>!running;
  host.innerHTML=rows.map(row=>`<article class="parity-card"><h3>${e(row.title)}</h3><p>${row.body.length.toLocaleString()} 字 · <span data-state>待导入</span></p><details><summary>预览原文</summary><pre class="preserve-text">${e(row.body)}</pre></details><div data-result></div></article>`).join('');
  const progress=(detail='')=>showImportProgress(meter,status,saved,rows.length,detail);
  progress();
  run.onclick=async()=>{
    if(running)return;running=true;run.disabled=true;state.saving++;
    try{
      progress();
      for(const [index,row] of rows.entries()){
        if(row.id)continue;
        const card=host.children[index],stateLabel=card.querySelector('[data-state]'),resultHost=card.querySelector('[data-result]');
        stateLabel.textContent='正在保存';
        resultHost.replaceChildren();
        try{
          const result=await api.post('/api/import',{items:[{title:row.title,body:row.body,platform:row.platform,locator:row.locator}],process:false,research:false});
          row.id=confirmedNote(result?.notes?.[0]).id;
        }catch(error){
          stateLabel.textContent='未完成';
          resultHost.innerHTML=`<p class="notice">${e(error.message)}</p>`;
          progress(`“${row.title}”未确认。重试按正文去重，可能增加一条出处。`);
          break;
        }
        stateLabel.textContent='已保存';
        resultHost.innerHTML=link('打开原文 ↗',`read/${row.id}`,'text-button');
        saved++;
        progress();
      }
      await refreshBoot();
    }catch(error){status.textContent+=` 资料列表刷新未完成：${error.message}`;}
    finally{
      running=false;state.saving--;
      run.textContent=saved===rows.length?'全部已保存':'继续未确认项目';run.disabled=saved===rows.length;
    }
  };
}
