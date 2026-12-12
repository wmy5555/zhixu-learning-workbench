import { textCover } from '../public/web/text-cover.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { continuation, topics, sourceTopic, snapshot, recall, lastWork } from '../public/web/scenarios.mjs';

const selected=topics.find(t=>t.feature);
const prefs={hidden:[],dismissed:''};
const example=(item, extra={})=>({id:item.key,story:snapshot(item),stage:'try',answers:[{kind:'choice',choice:1,text:item.picks[1][0]}],...extra});

test('最多一个入口，优先接续实际参与的内容，没有符合条件的精选时不补位',()=>{
  assert.equal(continuation([],prefs).topic,selected);
  assert.equal(continuation([],prefs,'表达练习'),null);
  const skip={...prefs,dismissed:selected.feature.edition};
  assert.equal(continuation([],skip),null);
  assert.equal(continuation([example(selected,{stage:'done'})],prefs),null);
  const started=example(topics[0],{answers:[],draft:'还没说完'});
  assert.equal(continuation([started],prefs).topic.key,started.id);
  assert.equal(continuation([started],{...skip,hidden:[started.id]}),null);
  assert.equal(continuation([{...started,draft:''}],skip),null);
  for(const t of topics)assert.equal(t.twists.length,t.picks.length);
});

test('把原帖与假设分开，工作交付、数字和工具有不同的问题，撤下原帖后仍能回看自己的尝试',()=>{
  const post=body=>sourceTopic({id:'x-903',source:'x',body,title:body,url:'https://example.org/post'});
  assert.equal(post(''),null);
  const work=post('快速生成 AI 周报的工具，究竟谁在用？');
  assert.equal(work.angle,'handoff');
  assert.doesNotMatch(work.title,/交给周报/);
  const benchmark=post('这是一次测试，提高了 15%');
  assert.equal(benchmark.angle,'data');
  assert.match(benchmark.title,/15%/);
  const tool=post('最近在试用 Codex 处理一批资料。');
  assert.match(tool.title,/Codex/);
  assert.equal(tool.source,'最近在试用 Codex 处理一批资料。');
  const entry=example(tool);
  assert.deepEqual(snapshot(recall(entry)),snapshot(tool));
  assert.equal(lastWork(entry),undefined);
  const longId='aihot-'+'a'.repeat(128);
  assert.equal(sourceTopic({source:'aihot',id:longId,title:'新岗位'}).angle,'job');
});

// Ignore optional Chinese word spans, but check the exact text and emphasis.
const posterCopy = html => html.match(/class="zx-poster-copy"[^>]*>(.*)<\/span>/u)[1].replace(/<\/?span>/gu,'');

test('资讯封面只摘录原帖或新闻标题，保留出处，不借用练习题或假设',()=>{
  const x=sourceTopic({
    source:'x',id:'x-11',displayName:'测试作者',title:'自动生成的短标题',
    body:'我的用时缩短了 32%，还要换吗？ 附带说明 https://example.org/1',
  });
  const before=snapshot(x),html=textCover(x);
  assert.equal(posterCopy(html),'我的用时缩短了 <mark>32%</mark>，还要换吗？');
  assert.match(html,/<b>X<\/b>.*测试作者/);
  assert.doesNotMatch(html,/自动生成的短标题|附带说明|https:|<img|<svg/);
  assert.ok(!html.includes(x.title));
  assert.equal(textCover(x),html);
  assert.deepEqual(snapshot(x),before);
  assert.ok(!Object.hasOwn(before,'coverLine')&&!Object.hasOwn(before,'byline'));
  assert.ok(before.source.includes('附带说明'));
  const news=sourceTopic({source:'aihot',id:'aihot-2',title:'一场演示可信吗？',body:'这是另一段摘要。'});
  assert.equal(posterCopy(textCover(news)),'一场演示可信吗？');
  assert.match(textCover(news),/<b>AIHOT<\/b>/);
  assert.doesNotMatch(textCover(news),/摘要/);
});

test('封面提取有条件的要点，英文变成有依据的中文问题，不把版本号当成绩',()=>{
  const post=body=>sourceTopic({source:'x',id:'x-1',body});
  const cue=post('v22-Q4_K_M-20261201\nGeneration took 3 minutes. Fixing errors took 15 minutes.');
  assert.match(cue.coverLine,/3 分钟.*返工/);
  assert.doesNotMatch(cue.coverLine,/Q4|2026|Generation/);
  assert.match(cue.title,/计时/);
  const tool=post('https://models.example.org/Falcon-88B-FP16/2026-11-09\nYou can now import a PDF table and keep merged headers.');
  assert.match(tool.coverLine,/PDF.*合并表头/);
  assert.doesNotMatch(tool.title,/88B/);
  assert.equal(tool.angle,'tools');
  const voice=post('What would a skeptical reader ask? I want to keep my writing voice but catch missing evidence.');
  assert.match(voice.coverLine,/读者.*论证/);
  assert.doesNotMatch(voice.coverLine,/语音/);
  const negation=post('OpenAI did not cut prices by 50%.');
  assert.doesNotMatch(negation.coverLine,/50|降价/);
  const aihot=sourceTopic({source:'aihot',id:'news-x',title:'New release for developers',body:'普通账户仍需付费，优惠只向受邀开发者开放。'});
  assert.match(aihot.coverLine,/受邀开发者/);
  assert.ok(aihot.source.includes(aihot.coverLine));
  const speed=sourceTopic({source:'aihot',id:'news-y',title:'AI 搜索又快了 70%？',
    body:'首次显示结果的等待时间从 2 秒缩短到 0.6 秒，但完整回答仍要 9 秒。'});
  assert.match(speed.coverLine,/AI 搜索.*0\.6 秒.*9 秒/);
  assert.match(speed.title,/计时/);
});

test('只有链接、编号或口号的来源留在动态，不拿原文或作者补成推荐封面',()=>{
  for (const body of ['DeepSeekV12345678901234567891111111222222222aaaaaaaaaaBBBBBBBBBBBBB',
    'https://example.org/LongModel-28B?token=private','www.example.org/news',
    'RT @someone 🔗 https://example.org/subpath?q=private #AI','WOW. Just wow.','We are hiring. DM for details.',
    'Llama-VL-235B-FP8-Chat-BF16\nsha256: 930387ffe4f652b607269884c3993c81']) {
    const topic=sourceTopic({source:'x',id:'x-1',body,displayName:'一位特别有趣的作者'});
    assert.ok(topic.source);
    assert.equal(topic.coverLine,'',body);
    assert.equal(textCover(topic),'');
  }
  const onlyName=sourceTopic({source:'aihot',id:'post',title:'DeepSeekV123456789012345678901234567890123456789'});
  assert.equal(textCover(onlyName),'');
  const mixed=sourceTopic({source:'x',id:'x-a',body:'DeepSeekV1234567890123456789-Preview 支持离线翻译，没网也能看菜单。'});
  assert.match(mixed.coverLine,/离线翻译/);
  assert.doesNotMatch(mixed.coverLine,/123456789/);
  assert.equal(textCover({...onlyName,coverLine:'Extremely long English sentence about a new project'}),'');
});

test('原帖保留独立的可核对文字，封面不会执行外部标签或切出半个字符',()=>{
  const cover=body=>textCover(sourceTopic({source:'x',id:'x-1',body,author:'<img onerror="1">'}));
  const markup=cover('<script>alert(1)</script> 这条消息是谁写的？');
  assert.doesNotMatch(markup,/<script|<img|alert\(/);
  assert.match(markup,/&lt;img/);
  const input='甲'.repeat(1499)+'𠮷乙'.repeat(100);
  const topic=sourceTopic({source:'x',id:'x-2',body:input});
  assert.equal(topic.source,Array.from(input).slice(0,1500).join(''));
  assert.equal(textCover(topic),'');
});
