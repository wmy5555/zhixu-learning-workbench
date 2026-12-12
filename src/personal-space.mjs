import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { fail, hash, now } from './core.mjs';

const key = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,159}$/i);
const id = z.string().uuid();
const line = z.string().trim().min(1);
const answer = z.object({
  kind: z.enum(['choice','judgment','attempt','work','reflection']),
  text: line.max(12000), at: z.string().datetime(),
  choice: z.number().int().min(0).max(5).optional(),
});
const story = z.object({
  title: line.max(300), topic: line.max(90), origin: z.enum(['story','aihot','x','note']),
  sourceId: z.string().max(250).default(''), source: z.string().max(1600).default(''),
  url: z.string().max(2048).default(''), scene: z.string().max(2200), question: line.max(500),
  angle: z.string().max(60).default(''),
});
const progress = z.object({
  story, answers: z.array(answer), stage: z.enum(['think','try','done']),
  draft: z.string().max(12000).default(''),
  draftKind: z.enum(['judgment','attempt','work','reflection']).default('judgment'),
});
const preferences = z.object({
  hidden: z.array(key), dismissed: z.string().max(100), sources: z.array(id),
});
const notFound = () => fail('这条记录已移除。', 'NOT_FOUND', 404);
const changed = () => fail('内容已在别处更新，请刷新后再操作。', 'VERSION_CONFLICT', 409);
const validate = (schema, data) => {
  const parsed = schema.safeParse(data);
  if (!parsed.success) fail('记录的内容或格式有误，请检查后重试。', 'INVALID_ENTRY');
  return parsed.data;
};
// The database key includes the space. Keep the shorter, user-facing story key out
// of the reserved record.id field, whose value must equal the full backup key.
const present = ({storyId, ...rest}) => ({...rest,id:storyId});
const descending = (a,b) => b.updatedAt.localeCompare(a.updatedAt);

// Records stay in the local SQLite database, out of Markdown search, MCP and model context.
// Bind every write to the space that rendered the page, including a late model response.
export function createPersonalSpace(service) {
  const space = () => hash(service.store.vaultDir);
  const check = value => { if (value !== space()) changed(); };
  const turns = (scope, conversation) => {
    const rows = service.store.db.prepare(
      "SELECT json FROM records WHERE namespace='chatTurns' AND key GLOB ? ORDER BY rowid"
    ).all(scope + ':' + conversation + ':*');
    return rows.map(({json}) => JSON.parse(json));
  };
  function summaries(scope) {
    const rows = service.store.db.prepare(`
      SELECT substr(key,66,36) AS id, count(*) AS count, max(rowid) AS latest, min(rowid) AS first
      FROM records WHERE namespace='chatTurns' AND key GLOB ? GROUP BY substr(key,66,36) ORDER BY latest DESC
    `).all(scope + ':*');
    const read = service.store.db.prepare("SELECT json FROM records WHERE namespace='chatTurns' AND rowid=?");
    return rows.filter(row => id.safeParse(row.id).success).map(row => ({
      id:row.id, count:row.count, title:String(JSON.parse(read.get(row.first).json).question).slice(0,100),
      updatedAt:JSON.parse(read.get(row.latest).json).at,
    }));
  }
  const pending = new Set();
  async function chat(input) {
    if (!input?.conversation) return service.quickChat(input);
    const conversation = validate(id, input.conversation);
    const scope = space();
    check(input.space);
    if (pending.has(conversation)) fail('上一条回答还在生成。','ASSISTANT_BUSY',409);
    const history = turns(scope, conversation);
    if (input.history?.length !== history.length * 2 || history.some((pair,i) =>
      pair.question !== input.history[i*2]?.content || pair.answer !== input.history[i*2+1]?.content)) changed();
    pending.add(conversation);
    try {
      // Send only the exact transcript supplied with this explicit request. Never prepend stored text.
      const result = await service.quickChat(input);
      check(scope);
      const record = { question:input.question.trim(), answer:result.answer, model:result.model, at:now() };
      service.store.put('chatTurns', scope + ':' + conversation + ':' + randomUUID(), record);
      return result;
    } finally { pending.delete(conversation); }
  }
  function route(method, parts, body) {
    const scope = space(), store = service.store;
    store.assertAvailable();
    if (parts.length === 2 && method === 'GET') {
      const entries = store.records('storyEntries').filter(row => row?.space === scope &&
        key.safeParse(row.storyId).success && progress.safeParse(row).success && typeof row.updatedAt === 'string')
        .map(present).sort(descending);
      const prefs = store.get('storyPreferences',scope);
      return { space:scope, entries, conversations:summaries(scope),
        preferences:preferences.safeParse(prefs).success ? prefs : {hidden:[],dismissed:'',sources:[],revision:null} };
    }
    const [, , resource, target] = parts;
    if (method !== 'GET') check(body?.space);
    if (resource === 'conversations' && parts.length === 4) {
      const chatId = validate(id,target), rows = turns(scope,chatId);
      if (!rows.length) notFound();
      if (method === 'GET') return {id:chatId, space:scope, turns:rows};
      if (method === 'DELETE') {
        if (pending.has(chatId) || body.count !== rows.length) changed();
        store.db.prepare("DELETE FROM records WHERE namespace='chatTurns' AND key GLOB ?").run(scope + ':' + chatId + ':*');
        return {removed:true};
      }
    }
    const isPrefs = resource === 'preferences' && parts.length === 3;
    const isStory = resource === 'entries' && parts.length === 4;
    if (!isPrefs && !isStory) notFound();
    const name = isPrefs ? 'storyPreferences' : 'storyEntries';
    const index = isPrefs ? scope : scope + ':' + validate(key,target);
    const prior = store.get(name,index);
    if (body?.revision !== (prior?.revision ?? null)) changed();
    if (method === 'DELETE' && isStory) {
      if (!prior) notFound();
      store.remove(name,index);
      return { removed:true };
    }
    if (method !== 'PUT') notFound();
    const data = validate(isPrefs ? preferences : progress,body);
    const record = { ...data, revision:randomUUID() };
    if (isStory) Object.assign(record,{ storyId:target, space:scope, updatedAt:now(), createdAt:prior?.createdAt || now() });
    store.put(name,index,record);
    return isStory ? present(record) : record;
  }
  return {route,chat,space};
}
