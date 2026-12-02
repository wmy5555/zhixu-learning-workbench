import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyCaptureFiles,saveCaptureOriginal} from '../public/web/capture-files.mjs';
import {prepareTexts,confirmedNote,showImportProgress} from '../public/web/batch-import.mjs';
const file=(name,size=12,type='')=>({name,size,type});
test('unified picker routes text and every existing original format without widening the allowlist',()=>{
 assert.equal(classifyCaptureFiles([file('note.MD')]).texts.length,1);
 for(const ext of ['png','jpg','jpeg','gif','webp','pdf','doc','docx'])assert.equal(classifyCaptureFiles([file('原件.'+ext)]).originals.length,1);
 assert.throws(()=>classifyCaptureFiles([file('run.exe')]),/暂不支持/);
 assert.throws(()=>classifyCaptureFiles([file('image.png',12,'application/pdf')]),/不一致/);
});
test('invalid selection is rejected before reading or uploading, including folders, mixtures and limits',()=>{
 for(const files of [[file('ok.md'),file('bad.zip')],[file('a.md'),file('a.pdf')],[file('empty.txt',0)],[file('large.md',2097153)],[file('large.pdf',50000001)],[{...file('nested.pdf'),webkitRelativePath:'folder/nested.pdf'}],Array.from({length:21},()=>file('a.pdf'))])assert.throws(()=>classifyCaptureFiles(files));
 assert.equal(classifyCaptureFiles([file('limit.pdf',50000000)]).originals.length,1);
 assert.deepEqual(classifyCaptureFiles([]),{texts:[],originals:[]});
});
test('text validation still rejects empty bodies and excess characters for the single-file path',async()=>{
 await assert.rejects(prepareTexts([{...file('a.txt'),text:async()=>''}]),/字符/);
 await assert.rejects(prepareTexts([{...file('a.txt'),text:async()=>'字'.repeat(500001)}]),/字符/);
 const [row]=await prepareTexts([{...file('a.md'),text:async()=>'# 原文\n\n保持段落。'}]);assert.equal(row.body,'# 原文\n\n保持段落。');
});
test('import retry reuses upload identity and completed original is not saved twice',async()=>{
 let uploads=0,imports=0;const row={file:file('a.pdf'),uploadId:'synthetic-upload'};
 const api={upload:async(f,id)=>{uploads++;assert.equal(id,'synthetic-upload');},post:async(p,b)=>{imports++;assert.equal(p,'/api/file-import');assert.deepEqual(b,{uploadId:'synthetic-upload'});if(imports===1)throw Error('temporary');return {note:{id:'synthetic-note'}};}};
 await assert.rejects(saveCaptureOriginal(row,api),/temporary/);await saveCaptureOriginal(row,api);await saveCaptureOriginal(row,api);assert.equal(uploads,1);assert.equal(imports,2);
});
test('only confirmed note IDs count as saves and an incomplete receipt retains the uploaded original',async()=>{
 for(const id of [undefined,'','   ',0,{}])assert.throws(()=>confirmedNote({id}),/保存回执/);
 const row={file:file('原件.pdf'),uploadId:'synthetic'},receipts=[{note:{id:' '}},{note:{id:'valid-id'}}];
 let uploads=0;
 const api={upload:async()=>{uploads++;},post:async()=>receipts.shift()};
 await assert.rejects(saveCaptureOriginal(row,api),/保存回执/);
 assert.equal(row.note,undefined);
 assert.equal((await saveCaptureOriginal(row,api)).id,'valid-id');assert.equal(uploads,1);
});
test('the import meter mirrors the confirmed count and unchanged status is not announced again',()=>{
 const meter={},messages=[];
 const status={get textContent(){return messages.at(-1)||'';},set textContent(value){messages.push(value);}};
 for(const count of [0,1,2])showImportProgress(meter,status,count,3);
 showImportProgress(meter,status,2,3,'丙未确认。');
 showImportProgress(meter,status,2,3,'丙未确认。');
 assert.equal(meter.value,2);assert.equal(meter.max,3);assert.equal(meter.hidden,false);
 showImportProgress(meter,status,3,3);
 assert.deepEqual(messages,['已保存 0 / 3 份。','已保存 1 / 3 份。','已保存 2 / 3 份。','已保存 2 / 3 份。丙未确认。','已保存 3 / 3 份。']);
 showImportProgress(meter,status,0,0);assert.equal(meter.hidden,true);assert.equal(status.textContent,'');
});
