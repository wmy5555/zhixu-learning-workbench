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
