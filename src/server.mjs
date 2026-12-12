import http from 'node:http';
import fs from 'node:fs';
import { createRecycleBin } from './recycle-bin.mjs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createPersonalSpace } from './personal-space.mjs';
import { createReadingFeed } from './reading-feed.mjs';
import { createService } from './service.mjs';
import { atomicWrite } from './atomic-write.mjs';
import { fail, now } from './core.mjs';
import { createOnboarding } from './onboarding.mjs';
import { createOnboardingAssistant } from './onboarding-assistant.mjs';
import { BACKUP_REQUEST_MAX_BYTES } from './backup-contract.mjs';
import { MAX_FILE_BYTES } from './attachments.mjs';
import { searchContext } from './search-index.mjs';
import { performance } from 'node:perf_hooks';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const vendorAssets = Object.fromEntries([
  ['filepond', 'filepond.esm.js'], ['filepond', 'filepond.min.css'],
  ['filepond-plugin-file-validate-type', 'filepond-plugin-file-validate-type.esm.js'],
  ['filepond-plugin-file-validate-size', 'filepond-plugin-file-validate-size.esm.js'],
  ['filepond-plugin-image-preview', 'filepond-plugin-image-preview.esm.js'],
  ['filepond-plugin-image-preview', 'filepond-plugin-image-preview.min.css'],
].map(([pkg, name]) => ['vendor/' + name, fileURLToPath(new URL('../node_modules/' + pkg + '/dist/' + name, import.meta.url))]));
const safeEqual = (a, b) => typeof a === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
async function readJSON(req, maxBytes = 50 * 1024 * 1024, tooLarge = '请求超过大小限制，请拆分导入。') {
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > maxBytes) fail(tooLarge, 'TOO_LARGE', 413); chunks.push(chunk); }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail('请求不是有效的 JSON。'); }
}
async function readBinary(req) {
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > MAX_FILE_BYTES) fail('每个文件最多 50 MB（50,000,000 字节）。', 'TOO_LARGE', 413); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
export function createApp({ dataDir = path.resolve(process.env.LEARNING_DATA_DIR || '.data'), vaultDir = process.env.LEARNING_VAULT_DIR ? path.resolve(process.env.LEARNING_VAULT_DIR) : undefined, scheduler = true, service: supplied, feedProviders, purgeToken = '' } = {}) {
  // Owner-held capability: never minted by session or stored in API-readable settings.
  // Missing configuration disables irreversible purge, including pending-file cleanup.
  if (typeof purgeToken !== 'string' || purgeToken !== '' && !/^[A-Za-z0-9_-]{43,128}$/.test(purgeToken)) throw new Error('LEARNING_PURGE_TOKEN must be an independent random token (43–128 URL-safe characters).');
  const service = supplied || createService({ dataDir, vaultDir });
  const mainService = service;
  const personal = createPersonalSpace(service);
  const readingFeed = createReadingFeed({ dataDir, service, providers: feedProviders });
  const onboarding = createOnboarding({ dataDir, mainService });
  const assistOnboarding = createOnboardingAssistant({ ai: mainService.ai, getState: onboarding.state, getSettings: mainService.settings });
  const tokenPath = path.join(dataDir,'mcp-token');
  if (!fs.existsSync(tokenPath)) atomicWrite(tokenPath, randomBytes(32).toString('hex'));
  let mcpToken = fs.readFileSync(tokenPath,'utf8').trim();
  const chatgptTokenPath = path.join(dataDir, 'chatgpt-mcp-token');
  if (!fs.existsSync(chatgptTokenPath)) atomicWrite(chatgptTokenPath, randomBytes(32).toString('hex'));
  const chatgptToken = fs.readFileSync(chatgptTokenPath, 'utf8').trim();
  const sessions = new Map(); let timer, busyTick = false;
  function json(res, status, data, headers = {}) {
    if (data?.diagnostics?.phases) data.diagnostics.httpPrepareMs = performance.now()-res.requestStarted;
    res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', ...headers }); res.end(JSON.stringify(data));
  }
  function publicSearch(result, query, service) {
    result.results = service.publicNotes(result.results).map(clean => {
      const context = searchContext(clean,query,clean.location?.type === 'semantic' ? clean.location.offset : undefined);
      // Full Markdown is fetched by the detail route only when opened.
      return { ...clean, ...context, body: context.snippet };
    });
    return result;
  }
  const server = http.createServer(async(req,res) => {
    res.requestStarted = performance.now();
    try {
      const localPort = server.address()?.port;
      const allowedHosts = [`127.0.0.1:${localPort}`,`localhost:${localPort}`];
      if (!allowedHosts.includes(req.headers.host)) fail('仅允许从本机地址访问。','HOST_DENIED',403);
      const origin = `http://${req.headers.host}`;
      if (req.headers.origin && req.headers.origin !== origin) fail('拒绝跨站调用本地知识服务。','ORIGIN_DENIED',403);
      const url = new URL(req.url,origin), parts=url.pathname.split('/').filter(Boolean).map(decodeURIComponent), query=Object.fromEntries(url.searchParams), method=req.method;
      if (!url.pathname.startsWith('/api/')) {
        if(method!=='GET'&&method!=='HEAD')fail('不支持的方法。','METHOD',405);
        let rel=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname.slice(1));
        if (rel.includes('..') || rel.includes('\\') || rel.includes('\0')) fail('路径无效。','PATH_ESCAPE',403);
        const file=vendorAssets[rel] || path.join(publicDir,rel); if(!fs.existsSync(file)||!fs.statSync(file).isFile())fail('页面不存在。','NOT_FOUND',404);
        const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.webp':'image/webp','.txt':'text/plain; charset=utf-8','.md':'text/plain; charset=utf-8'};
        // Only the read-only guide may be embedded by our own help dialog.
        const frameAncestors = file === path.join(publicDir, 'guide.html') ? "'self'" : "'none'";
        res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors ${frameAncestors}; form-action 'self'`}); if(method==='HEAD')res.end();else fs.createReadStream(file).pipe(res);return;
      }
      if (parts[1]==='session'&&method==='GET') {
        const existingId = (req.headers.cookie || '').split(';').map(x=>x.trim()).find(x=>x.startsWith('learning_session='))?.slice(17);
        const existing = sessions.get(existingId);
        if (existing && Date.now()-existing.at <= 86400000) return json(res,200,{csrf:existing.csrf});
        const id=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');
        sessions.set(id,{csrf,at:Date.now()});
        for(const [key,value]of sessions)if(Date.now()-value.at>86400000)sessions.delete(key);
        return json(res,200,{csrf},{'Set-Cookie':`learning_session=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400`});
      }
      if (parts[1] === 'chatgpt') {
        if (!chatgptToken || !safeEqual(req.headers.authorization || '', `Bearer ${chatgptToken}`)) fail('ChatGPT 接入凭据无效。', 'MCP_UNAUTHORIZED', 401);
        let result;
        try {
          service.chatgpt.status();
          if (url.pathname === '/api/chatgpt/status' && method === 'GET') result = service.chatgpt.status();
          else if (url.pathname === '/api/chatgpt/conversations' && method === 'POST') result = service.chatgpt.capture(await readJSON(req, 2 * 1024 * 1024));
          else if (url.pathname === '/api/chatgpt/history-snapshots' && method === 'POST') result = await service.chatgpt.captureHistorySnapshot(await readJSON(req, 2 * 1024 * 1024));
          else if (url.pathname === '/api/chatgpt/history-batches' && method === 'POST') result = await service.chatgpt.captureHistoryBatch(await readJSON(req, 2 * 1024 * 1024));
          else if (url.pathname === '/api/chatgpt/undo-previews' && method === 'POST') result = service.chatgpt.previewUndo(await readJSON(req, 16384));
          else if (url.pathname === '/api/chatgpt/restore-previews' && method === 'POST') result = service.chatgpt.previewRestore(await readJSON(req, 16384));
          else if (url.pathname === '/api/chatgpt/search' && method === 'GET') result = await service.chatgpt.search(query.q);
          else if (parts.length === 4 && parts[2] === 'structures' && method === 'GET') result = service.chatgpt.readStructure(parts[3], { offset: query.offset === undefined ? 0 : Number(query.offset), limit: query.limit === undefined ? 12000 : Number(query.limit) });
          else if (parts.length === 4 && ['notes', 'sources'].includes(parts[2]) && method === 'GET') result = service.chatgpt.read(parts[3], { sourceOnly: parts[2] === 'sources', offset: query.offset === undefined ? 0 : Number(query.offset), limit: query.limit === undefined ? 12000 : Number(query.limit) });
          else if (parts.length === 4 && parts[2] === 'related' && method === 'GET') result = service.chatgpt.related(parts[3]);
          else fail('ChatGPT 接口不存在。', 'NOT_FOUND', 404);
          service.store.put('mcpCalls', randomBytes(10).toString('hex'), { client: 'chatgpt', operation: parts[2], at: now(), resultCount: result.results?.length ?? result.notes?.length ?? 1, ...(result.status ? { status: result.status } : {}) });
        } catch (error) {
          // Only deliberate public errors cross this boundary, never filesystem paths or raw payloads.
          if (!error.status) fail('知序暂时无法完成操作，请在本机检查服务与资料状态。', 'CHATGPT_OPERATION_FAILED', 500);
          throw error;
        }
        return json(res, method === 'POST' && !result.duplicate ? 201 : 200, result);
      }
      if(parts[1]==='mcp'){
        if(!safeEqual(req.headers.authorization || '',`Bearer ${mcpToken}`))fail('MCP 访问凭据无效。','MCP_UNAUTHORIZED',401);
        if(!service.settings().mcp.enabled)fail('MCP 尚未启用。','MCP_DISABLED',403);
        const body=method==='POST'?await readJSON(req):{};
        let result;
        if(parts[2]==='search'&&method==='GET')result=await service.search(query.q,{...query,mode:query.mode||'keyword'});
        else if(parts[2]==='notes'&&method==='GET')result=service.getNote(parts[3]);
        else if(parts[2]==='sources'&&method==='GET'){result=service.getNote(parts[3]);if(result.kind!=='source')fail('来源不存在。','NOT_FOUND',404);}
        else if(parts[2]==='related'&&method==='GET')result=service.related(parts[3]);
        else if(parts[2]==='proposals'&&method==='POST')result={proposal:service.propose(body)};
        else fail('MCP 接口不存在。','NOT_FOUND',404);
        service.store.put('mcpCalls',randomBytes(10).toString('hex'),{client:'local',operation:parts[2],id:parts[3]||null,at:now(),resultCount:result.results?.length ?? result.notes?.length ?? 1});
        return json(res,method==='POST'?201:200,result);
      }
      const cookie=(req.headers.cookie || '').split(';').map(x=>x.trim()).find(x=>x.startsWith('learning_session='))?.slice(17),session=sessions.get(cookie);
      if(!session||Date.now()-session.at>86400000)fail('会话已过期，请刷新页面。','SESSION_REQUIRED',401);
      if(!['GET','HEAD'].includes(method)&&!safeEqual(req.headers['x-csrf-token']||'',session.csrf))fail('请求缺少有效的操作凭据，请刷新页面。','CSRF_DENIED',403);
      if (parts[1] === 'reading-feed' && parts[2] === 'media' && parts.length === 6 && method === 'GET') {
        const media = await readingFeed.media(parts[3], parts[4], parts[5], req.headers.range);
        res.writeHead(media.status, media.headers);
        return res.end(media.body);
      }
      if (url.pathname === '/api/quick-chat' && method === 'POST') {
        const input = await readJSON(req, 2 * 1024 * 1024, '本次对话超出请求大小限制，尚未发送给模型。请新建对话后再发送。');
        return json(res, 200, await personal.chat(input));
      }
      if (parts[1] === 'personal') {
        const payload = ['PUT','DELETE'].includes(method) ? await readJSON(req, 2 * 1024 * 1024) : {};
        return json(res, 200, personal.route(method, parts, payload));
      }
      const binaryUpload = /\/uploads$/.test(url.pathname) && method === 'POST';
      const restoreRequest = parts.length === 2 && parts[1] === 'restore' || parts.length === 4 && parts[1] === 'practice' && parts[3] === 'restore';
      const body=['POST','PUT','DELETE'].includes(method) && !binaryUpload ?await readJSON(req, parts[1] === 'reading-feed' ? 1024 : restoreRequest ? BACKUP_REQUEST_MAX_BYTES : undefined):{};
      if (parts[1] === 'reading-feed') return json(res, 200, await readingFeed(method, parts, body));
      if (parts[1] === 'capture-undo') {
        let result;
        if (parts.length === 2 && method === 'GET') result = mainService.chatgptUndo.list();
        else if (parts.length === 3 && method === 'POST' && parts[2] === 'confirm') result = mainService.chatgptUndo.confirmUndo(body);
        else if (parts.length === 3 && method === 'POST' && parts[2] === 'restore-preview') result = mainService.chatgptUndo.previewRestore(body);
        else if (parts.length === 3 && method === 'POST' && parts[2] === 'restore-confirm') result = mainService.chatgptUndo.confirmRestore(body);
        else fail('本机撤销接口不存在。', 'NOT_FOUND', 404);
        return json(res, 200, result);
      }
      if (parts[1] === 'onboarding') {
        let result;
        if (parts[2] === 'state' && method === 'GET') result = onboarding.state();
        else if (method === 'POST') {
          if (parts[2] === 'start') result = onboarding.start(body.materialId, body.customMaterial);
          else if (parts[2] === 'resume') result = onboarding.resume(body.practiceId);
          else if (parts[2] === 'pause') result = await onboarding.pause(body.practiceId);
          else if (parts[2] === 'reset') result = await onboarding.reset(body.practiceId, body.materialId, body.customMaterial);
          else if (parts[2] === 'select-knowledge') result = onboarding.selectKnowledge(body.practiceId, body);
          else if (parts[2] === 'advance') result = onboarding.advance(body.practiceId, body.action);
          else if (parts[2] === 'case') result = onboarding.caseAction(body.practiceId, body.caseId);
          else if (parts[2] === 'abandon') result = onboarding.abandon(body.practiceId, body.sessionId);
          else if (parts[2] === 'checkpoint') result = onboarding.checkpoint(body.practiceId, body);
          else if (parts[2] === 'event') result = onboarding.clientEvent(body.practiceId, body.event);
          else if (parts[2] === 'test') result = await onboarding.test(body.capability);
          else if (parts[2] === 'assist') result = await assistOnboarding(body);
          else if (parts[2] === 'dismiss') result = onboarding.dismiss();
          else fail('引导接口不存在。', 'NOT_FOUND', 404);
        } else fail('引导接口不存在。', 'NOT_FOUND', 404);
        return json(res, 200, result);
      }
      const practiceId = parts[1] === 'practice' ? parts[2] : null;
      const route=parts.slice(practiceId !== null ? 3 : 1),[resource,id,action]=route;
      const lease = practiceId !== null ? onboarding.acquire(practiceId, { resource, method, query }) : null;
      try {
      const service = lease?.service || mainService;
      let result;
      if(resource==='recycle-bin'&&!id&&method==='GET')result={...createRecycleBin(service.store).list(),purgeEnabled:!!purgeToken};
      else if(resource==='recycle-bin'&&id&&action==='restore'&&method==='POST')result=createRecycleBin(service.store).restore(id,body.versionId);
      else if(resource==='recycle-bin'&&!action&&method==='DELETE'){
        // Both single-item purge and clear require the same independent owner capability.
        if(!purgeToken)fail('永久删除未启用。恢复功能仍可使用。','RECYCLE_PURGE_DISABLED',403);
        if(!safeEqual(req.headers['x-zhixu-purge-token'],purgeToken))fail('永久删除需要独立的所有者凭据。','RECYCLE_PURGE_UNAUTHORIZED',403);
        if(route.length > 2) fail('回收站接口不存在。','NOT_FOUND',404);
        const bin=createRecycleBin(service.store);
        result=id?bin.purge(id,body.versionId,body):bin.clear(body);
      }
      else if(resource==='uploads'&&!id&&method==='POST') result=service.uploadFile({ name: query.name, mime: req.headers['content-type'] || '', uploadId: query.uploadId, bytes: await readBinary(req) });
      else if(resource==='uploads'&&!id&&method==='GET') result={uploads:service.pendingUploads()};
      else if(resource==='uploads'&&id&&method==='DELETE') result=service.revertUpload(id);
      else if(resource==='file-import'&&method==='POST') result=await service.commitFile(body);
      else if(resource==='notes'&&action==='attachments'&&method==='GET') {
        const file=service.readFile(id, query.asset);
        const inline=query.download!=='1' && ['image','pdf'].includes(file.descriptor.kind);
        res.writeHead(200, { 'Content-Type': file.descriptor.mime, 'Content-Length': file.bytes.length, 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer', 'Content-Security-Policy':"sandbox; default-src 'none'; frame-ancestors 'self'", 'Content-Disposition': `${inline?'inline':'attachment'}; filename="attachment.${file.descriptor.id.split('.').at(-1)}"; filename*=UTF-8''${encodeURIComponent(file.descriptor.name)}` });
        res.end(file.bytes); return;
      }
      else if(resource==='bootstrap'&&method==='GET'){result=service.bootstrap();if(!practiceId)result.space=personal.space();if(practiceId)result.conflicts.push(...service.store.records('onboardingConflicts'));}
      else if(resource==='library'&&method==='GET')result=service.library(query);
      else if(resource==='notes'&&!id&&method==='GET'){
        const visible=service.listNotes(query).filter(n=>!n.meta.excerptOnly);
        result={notes:query.view==='versions' ? visible.map(({id,hash})=>({id,hash})) : service.publicNotes(visible)};
      }
      else if(resource==='notes'&&id==='merge'&&method==='POST')result=service.merge(body);
      else if(resource==='notes'&&id&&!action&&method==='GET')result=service.readPublicNote(id);
      else if(resource==='notes'&&id&&!action&&method==='PUT')result=service.editNote(id,body);
      else if(resource==='notes'&&id&&!action&&method==='DELETE'){result=service.store.delete(id,body.expectedHash);for(const j of service.store.records('jobs'))if(j.payload.noteId===id&&['queued','waiting','running'].includes(j.state))service.jobAction(j.id,{action:'cancel'});}
      else if(resource==='notes'&&action==='extract'&&method==='POST')result=service.extractNote(id,body);
      else if(resource==='notes'&&action==='process'&&method==='POST')result=service.processNote(id,body);
      else if(resource==='notes'&&action==='structure'&&method==='PUT')result=service.editSourceStructure(id,body);
      else if(resource==='notes'&&action==='structure'&&method==='POST')result=service.requestSourceStructure(id);
      else if(resource==='notes'&&id&&action==='classification'&&method==='POST')result=service.confirmClassification(id,body);
      else if(resource==='notes'&&action==='promote'&&method==='POST')result=service.promote(id,body);
      else if(resource==='notes'&&action==='confirm'&&method==='POST')result=service.confirmNote(id,body);
      else if(resource==='notes'&&action==='evidence'&&method==='GET')result=service.noteEvidence(id);
      else if(resource==='notes'&&action==='relate'&&method==='POST')result=service.requestRelations(id,body);
      else if(resource==='notes'&&action==='links-preview'&&method==='GET')result=service.linksPreview(id);
      else if(resource==='notes'&&action==='links-sync'&&method==='POST')result=service.syncLinks(id,body);
      else if(resource==='recommendations'&&!id&&method==='GET')result=service.recommendations();
      else if(resource==='recommendations'&&action==='action'&&method==='POST')result=service.recommendationAction(id,body);
      else if(resource==='import'&&method==='POST')result=service.importItems(body);
      else if(resource==='search'&&method==='GET'){result=publicSearch(await service.search(query.q,{...query,browse:true}),query.q,service);}
      else if(resource==='ask'&&method==='POST')result=await service.ask(body);
      else if(resource==='drafts'&&!id&&method==='GET')result={drafts:service.store.records('drafts')};
      else if(resource==='drafts'&&id&&!action&&method==='PUT')result=service.updateDraft(id,body);
      else if(resource==='drafts'&&action==='capture'&&method==='POST'){if(!service.store.get('drafts',id))fail('草稿不存在。','NOT_FOUND',404);result=service.importItems({items:[{...body,platform:'应用内 AI 草稿（用户选取）'}]}).notes[0];}
      else if(resource==='today'&&(!id||id==='generate'))result=service.today({regenerate:method==='POST'});
      else if(resource==='today'&&action==='action'&&method==='POST')result=service.planAction(id,body);
      else if(resource==='study'&&id==='start'&&method==='POST')result=service.startStudy(body);
      else if(resource==='study'&&!id&&method==='GET'){
        const offset=Number(query.offset??0),limit=Number(query.limit??50);
        if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100)fail('学习历史分页范围无效。');
        const sessions=service.store.records('sessions');
        result={sessions:sessions.slice(offset,offset+limit),total:sessions.length,offset,limit};
      }
      else if(resource==='study'&&id&&!action&&method==='GET')result=service.session(id);
      else if(resource==='study'&&action==='answer'&&method==='POST')result=service.answerStudy(id,body);
      else if(resource==='study'&&action==='hint'&&method==='POST')result=service.hintStudy(id);
      else if(resource==='study'&&action==='confirm'&&method==='POST')result=service.confirmStudy(id,body);
      else if(resource==='study'&&action==='finish'&&method==='POST')result=service.finishStudy(id);
      else if(resource==='mistakes'&&!id&&method==='GET')result={mistakes:service.listNotes({kind:'mistake'})};
      else if(resource==='mistakes'&&action==='action'&&method==='POST')result=service.mistakeAction(id,body);
      else if(resource==='topics'&&!id&&method==='GET')result={topics:service.topics()};
      else if(resource==='topics'&&id==='suggest'&&method==='POST')result=service.queue('topics',{},'topics:manual');
      else if(resource==='topics'&&!id&&method==='POST')result=service.createTopic(body);
      else if(resource==='topics'&&id&&!action&&method==='PUT')result=service.updateTopic(id,body);
      else if(resource==='topics'&&action==='action'&&method==='POST')result=service.topicAction(id,body);
      else if(resource==='relations'&&!id&&method==='GET')result=service.relationReview();
      else if(resource==='relations'&&action==='action'&&method==='POST')result=service.relationAction(id,body);
      else if(resource==='discover'&&method==='POST')result=service.queue('discover',{useAI:body.useAI===true},`discovery:manual:${new Date().toISOString().slice(0,10)}:${body.useAI===true}`);
      else if(resource==='jobs'&&!id&&method==='GET')result=query.view==='status'?service.jobStatuses():{jobs:service.store.records('jobs').map(service.publicJob)};
      else if(resource==='jobs'&&action==='action'&&method==='POST')result=service.jobAction(id,body);
      else if(resource==='prompts'&&method==='GET')result=service.getPrompts();
      else if(resource==='prompts'&&method==='PUT')result=service.updatePrompts(body);
      else if(resource==='settings'&&!id&&method==='GET')result=service.settings();
      else if(resource==='settings'&&!id&&method==='PUT'){if(!practiceId&&body.vaultDir)onboarding.assertVaultIsolation(body.vaultDir);result=service.updateSettings(body);if(!practiceId)onboarding.settingsChanged(body);}
      else if(resource==='settings'&&id==='models'&&!action&&method==='POST') {
        if (practiceId) fail('请返回正式设置获取共享 API 模型目录。', 'PRACTICE_SETTINGS_LOCKED', 409);
        const controller = new AbortController();
        const cancel = () => controller.abort();
        res.once('close', cancel);
        try { result=await mainService.ai.discoverModels(body.capability,body.config,{signal:controller.signal}); }
        finally { res.removeListener('close', cancel); }
      }
      else if(resource==='settings'&&id==='test'&&method==='POST') {
        if (body.config === undefined) result=(await onboarding.test(body.capability)).testResult;
        else {
          if (practiceId) fail('请返回正式设置测试并保存共享 API 配置。', 'PRACTICE_SETTINGS_LOCKED', 409);
          result=await mainService.capabilityTests.test(body.capability,body.config);
        }
      }
      else if(resource==='settings'&&id==='save-tested'&&method==='POST') {
        if (practiceId) fail('练习空间不能更改共享 API 配置。', 'PRACTICE_SETTINGS_LOCKED', 409);
        result=mainService.capabilityTests.save(body.capability,body.config,body.receipt);
        try {
          onboarding.settingsChanged({[body.capability==='model'?'ai':body.capability]:{}});
          onboarding.tested(body.capability);
        } catch { result.warning='配置已保存，但引导进度未更新；无需重复测试，请刷新后检查引导状态。'; }
      }
      else if(resource==='usage'&&!id&&method==='GET'){result=mainService.usageReport(query);result.sharedUsage=Boolean(practiceId);}
      else if(resource==='usage'&&id==='settings'&&method==='PUT')result=service.updateUsageSettings(body);
      else if(resource==='call-recovery'&&!id&&method==='GET')result=mainService.callRecovery();
      else if(resource==='call-recovery'&&id&&method==='POST'){
        if(practiceId)fail('请返回正式库的用量与费用页面核对调用记录。','PRACTICE_SETTINGS_LOCKED',409);
        result=mainService.recoverCall(id,body);
      }
      else if(resource==='diagnostics'&&method==='GET'){result=service.diagnostics();if(practiceId){result.usage=mainService.usage();result.calls=mainService.store.records('calls').slice(0,100);result.sharedUsage=true;result.usageNotice='请求上限与日常使用共用。下方调用记录来自共用 AI 服务，包含正式与练习请求；仅在此查看，不写入练习备份。';}}
      else if(resource==='index'&&id==='local'&&method==='POST')result=service.rebuildLocalSearch();
      else if(resource==='index'&&id==='rebuild'&&method==='POST')result=service.queue('index',{},'index:manual');
      else if(resource==='index'&&id==='update'&&method==='POST')result=service.queue('index',{incremental:true},'index:manual');
      else if(resource==='backup'&&method==='GET'){
        result=service.backup();
        if(practiceId){result.learningTime=onboarding.state().clock.now;onboarding.observe(practiceId,{resource,itemId:id,action,method,body,query,result});}
        return json(res,200,result,{'Content-Disposition':`attachment; filename="${practiceId?'practice':'learning'}-backup-${Date.now()}.json"`});
      }
      else if(resource==='restore'&&method==='POST')result=service.restore(body);
      else if(resource==='deleted-notes'&&!id&&method==='GET')result={items:service.store.deletedNotes()};
      else if(resource==='history'&&id&&!action&&method==='GET')result={versions:service.store.history(id)};
      else if(resource==='history'&&action==='restore'&&method==='POST')result=service.store.restoreVersion(id,body.versionId,body.expectedHash);
      else if(resource==='proposals'&&!id&&method==='GET')result={proposals:service.store.records('proposals')};
      else if(resource==='proposals'&&action==='action'&&method==='POST')result=service.proposalAction(id,body);
      else if(resource==='demo'&&method==='POST')result=service.demo();
      else fail('接口不存在。','NOT_FOUND',404);
      if(practiceId)onboarding.observe(practiceId,{resource,itemId:id,action,method,body,query,result});
      json(res,200,result);
      } finally { lease?.release(); }
    }catch(error){if(!res.headersSent)json(res,error.status||400,{error:error.message||'请求失败。',code:error.code||'REQUEST_FAILED'});else res.end();}
  });
  server.requestTimeout=60000;server.headersTimeout=15000;
  let practiceTimer;
  server.on('listening',()=>{if(scheduler){const tick=async()=>{if(busyTick)return;busyTick=true;try{await service.tick();}catch(error){console.error('后台任务暂时失败：',error.code||'ERROR');}finally{busyTick=false;}};timer=setInterval(tick,3000);timer.unref();tick();practiceTimer=setInterval(()=>{onboarding.pump().catch(error=>console.error('练习任务暂时失败：',error.code||'ERROR'));},1000);practiceTimer.unref();}});
  return {server,service,onboarding,async close(){clearInterval(timer);clearInterval(practiceTimer);await assistOnboarding.close();await new Promise(resolve=>server.close(resolve));await readingFeed.close();await onboarding.close();await service.close();}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const app=createApp({purgeToken:process.env.LEARNING_PURGE_TOKEN||''});const port=Number(process.env.PORT||4318);
  app.server.listen(port,'127.0.0.1',()=>console.log(`知序 · 个人学习工作台已启动：http://127.0.0.1:${port}\n数据保存在本机。关闭本进程将停止后台调度。`));
  app.server.on('error',error=>{console.error(error.code==='EADDRINUSE'?'端口已被使用，应用可能已经启动。':error.message);process.exitCode=1;});
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await app.close();process.exit(0);});
}
