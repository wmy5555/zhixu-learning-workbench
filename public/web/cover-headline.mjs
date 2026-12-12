// A cover is a reading cue. Prefer a complete, meaningful Chinese line from
// the visible source. For an English post, pose a question about evidence in
// the text. Never present a translation guess, an identifier or a URL as news.
const han = /\p{Script=Han}/u;
const product = /\b(?:OpenAI|ChatGPT|Claude(?: Code)?|DeepSeek|Gemini|Codex|Cursor|Copilot|Qwen|Kimi|Grok|GPT|GLM|Llama|GitHub|Apple|Google|NVIDIA|Android|iOS|Notion|Figma|Canva|Photoshop|Midjourney|Sora|Veo|Runway|Perplexity|Mistral|Anthropic)(?:[- ]?[vVrR]?\d{1,2}(?:\.\d{1,2})?)?\b/iu;
const number = /\d+(?:\.\d+)?\s*(?:[%％倍万亿]|小时|分钟|秒|元|美元|天|次|人|家|个|款|年)/u;
const change = /发布|上线|开放|新增|推出|支持|开源|下降|降低|增加|提高|提升|取消|免费|收费|涨价|降价|省下|减少|失去|放弃|缩短|取代|失败|成功|淘汰|招人|应聘|面试|实习|完成|学会|节省|快了|慢了/u;
const tension = /为什么|如何|怎么|值不值|却|反而|但|居然|到底|真的|代价|区别|原因|只要|只需|竟然|[?？]/u;
const fluff = /^(?:最新消息|重磅(?:消息)?|突发(?:消息)?|快讯|刚刚|转发|分享(?:一下)?|值得关注|速看|干货|一图看懂|好消息|新闻摘要|摘要|更新|围观|收藏|点击查看|详情|全文|链接|原文|见下文|看图|大家好|今天分享|大家怎么看|你怎么看|真的吗|新版本|媒体帖|转发微博|关注我)[\p{P}\s]*$/u;

function readable(value) {
  const letters=value.match(/\p{Script=Han}/gu)?.length || 0;
  if (letters<4 || /欢迎订阅|点击原文|下期再见|转发抽奖|全文链接|私信了解|详情见|欢迎关注/u.test(value) || fluff.test(value) || /(.{1,4})\1{3}/u.test(value)) return false;
  const tokens=value.match(/[a-z0-9]+(?:[._/-][a-z0-9]+)*/giu) || [];
  if (tokens.some(t=>t.length>15 || /\d{7}/u.test(t))) return false;
  if (tokens.filter(t=>/[a-z]/i.test(t)).length>2) return false;
  const ascii=value.match(/[\x00-\x7F]/gu)?.length || 0;
  return value.length-.44*ascii<=28 && ascii<=Math.max(10,letters*1.6);
}

function chineseLine(title, body) {
  let best='', score=0;
  function consider(line, priority) {
    const value=line.trim().replace(/^(?:(?:重磅|最新消息|快讯|突发|速看|摘要|更新|新闻)[！!：:，\s]+|【[^】]{1,8}】\s*)/u,'')
      .replace(/^[\s•,，、:：（(—-]+|[。；;，,：:\s]+$/gu,'');
    if(!readable(value) || /^(?:但|而|却|这也|它|因为|如果|虽然|但愿)/u.test(value))return;
    const detail=number.test(value)||change.test(value), conflict=tension.test(value);
    if (!detail && !conflict && value.length<8) return;
    if (/^(?:有\s*\d|其中|它们|我们也|也就是|具体为)/u.test(value))return;
    const limits=/仍需|仅限|只向|仍要|还得|仍为|仍然|仅对|也出现|只适用|却要|也能|只有|除非|反而|澄清|并未|并非|辟谣/u.test(value);
    const rank=priority+(limits?7:0)+(detail?5:0)+(conflict?4:0)+(number.test(value)?2:0)
      +(/受邀|门槛|条件|上限|评测题|限制/u.test(value)?3:0)+(product.test(value)?1:0)
      +(value.length>=9 && value.length<=22?2:0);
    if (rank>score) { best=value;score=rank; }
  }
  for(const [text,priority] of [[title,5],[body,0]]) {
    if(!han.test(text))continue;
    const lines=text.split(/(?<=[。！？!?；][”’」』])|(?<=[。！？!?；])(?![”’」』])|[\n|｜]+/u,10);
    for(const raw of new Set(lines)){
      const line=raw.trim();
      if(!line)continue;
      consider(line,priority+3);
      // Keep both timings when a headline sells the first result as the whole task.
      const pair=line.match(/(?:首次|首个|首字|首条)(?:显示结果)?(?:的等待时间)?(?:从\s*\d+(?:\.\d+)?\s*秒)?(?:降至|缩短到|缩短至|只需|仅需|用时)\s*(\d+(?:\.\d+)?)\s*秒[，,](?:但|而)?(完整(?:回答|结果|输出|响应|任务))\s*(仍要|仍需|还要|需要)\s*(\d+(?:\.\d+)?)\s*秒/u);
      if(pair){
        const lead=/AI\s*搜索/iu.test(title)?'AI 搜索 '+pair[1]+' 秒见结果':'首次显示 '+pair[1]+' 秒';
        consider(lead+'，'+pair[2]+pair[3]+' '+pair[4]+' 秒',priority+12);
      }
      if(line.length<=28 && readable(line))continue;
      // Pair neighbouring clauses so a condition or contrast can travel
      // with its outcome. Don't cut a long claim halfway through a word.
      const parts=line.split(/[，：；]|,\s+|:\s+/u).slice(0,10);
      for(let i=0;i<parts.length;i++){
        const part=parts[i].trim();
        if(parts.length<2 || !part||/^(?:所以|但是|然而|不过|而且|反而|却|因此|这意味着|它|他们)/u.test(part))continue;
        if(i+1<parts.length)consider(part+'，'+parts[i+1].trim(),priority+1);
        if(!/^(?:如果|假如|尽管|虽然|除非|只要|仅限|原本|传闻|据说)/u.test(part))consider(part,priority);
      }
    }
  }
  return best;
}

// Questions are deliberately constrained to things the post actually
// mentions. An isolated keyword, version number or percentage is insufficient.
function readingQuestion(text) {
  const name=text.match(product)?.[0] || '';
  const on=word=>word.test(text);
  const time=on(/\b(?:took|spent|saved?|minutes?|hours?|days?|faster|slower)\b/i);
  const money=on(/\b(?:prices?|pricing|bills?|billing|cheaper|costs?|paid|fees?|expensive|subscription)\b/i);
  const speed=on(/\b(?:latency|throughput|faster|slower|speedup|generation speed)\b/i);
  const code=on(/\b(?:cod(?:e|ing)|programming|developers?|debug(?:ging)?|repo|engineers?|pull requests?)\b/i);
  const negative=on(/\b(?:not|never|no|isn['’]t|didn['’]t|won['’]t|denied|false|fake|rumou?rs?|unconfirmed|allegedly|supposedly|might|could|would)\b/i);

  // Specific uses and trade-offs take priority over release language.
  if(on(/\b(?:hiring|recruiting|interviews?|resume|job offers?|apply for|internships?|portfolio|cover letter)\b/i)){
    const role=on(/product (?:manager|design)/i)?'产品岗':on(/\bdesigners?\b/i)?'设计岗':code?'开发岗':'';
    if(on(/\b(?:portfolio|work samples?|demo|shipped)\b/i)) {
      if(on(/\b(?:degree|education|diploma)\b/i))return '找'+(role||'工作')+'，学历和作品哪个更重要？';
      return (role||'求职')+'作品集，哪一项最能证明实力？';
    }
    if(on(/\b(?:technical |job |coding )?interviews?\b/i) && role)return role+'面试，面试官在看什么？';
    if(role && on(/\bremote\b/i))return '远程'+role+'，在哪里办公有要求吗？';
    return role?role+'每天做什么？招聘信息里有线索':'';
  }
  if(on(/\b(?:recording|transcript(?:ion)?|meeting)\b/i) && on(/\b(?:search|jump to|find a phrase)\b/i))
    return '记得一句话，怎么找到录音里的那一秒？';
  if(on(/\bpdf\b/i) && on(/\b(?:spreadsheet|excel|tables?)\b/i))
    return on(/merged|headers?/i)?'PDF 转表格，合并表头还能保留吗？':'PDF 里的表格，能直接搬进表格软件吗？';
  if(on(/\b(?:backup|backed up|restore[sd]?|restoring)\b/i) && on(/\b(?:file|files|drive|missing|skipped)\b/i))
    return '备份显示成功，文件真能还原吗？';
  if(on(/\b(?:writing|reader|essay|paragraph|draft)\b/i) && on(/\b(?:evidence|skeptical|critique|argument)\b/i))
    return '让挑剔的读者帮你找出论证漏洞？';
  if(on(/\b(?:summary|summaries|summarize|meeting notes)\b/i) && on(/\b(?:decisions?|action items?|owners?)\b/i))
    return '一份摘要和一张行动清单，哪份更有用？';
  if(on(/\b(?:free plan|free tier|free trial|for free)\b/i) && on(/\b(?:ends?|limits?|quota|unlimited|expires?)\b/i))
    return on(/\bexports?\b/i)?'免费版还能导出几次？':'免费额度，哪些限制容易忽略？';
  if(on(/\b(?:review|fix(?:ing|ed)?|redo|debug(?:ging)?|rework|checking|corrections?|failed)\b/i) && time){
    const duration=text.match(/\bgeneration took\s+(\d{1,3})\s+minutes?\b/i)?.[1];
    if(duration && !negative)return '生成用了 '+duration+' 分钟，返工要多久？';
    if(on(/\b(?:demo|clip|take|recording)\b/i) && on(/\bfailed\b/i))return '看演示时，失败的尝试该怎么算？';
    return '省下来的时间，够用来返工吗？';
  }
  if(money && on(/\bcached? (?:input|tokens?)\b/i))
    return '缓存输入和普通输入，谁能享受低价？';
  if(money && speed)return (name||'模型')+'的速度和价格，怎么取舍？';
  if(money){
    const cut=text.match(/\b(?:cut(?:s|ting)?|reduced|lowered|slashed)\s+(?:\w+ ){0,3}(?:price|cost|fee)s?\s+(?:by )?(\d{1,2}(?:\.\d+)?)\s*%/i);
    if(cut && !negative && !on(/\bup to|as much as|\?/i) && (text.match(/%/g)||[]).length===1)
      return '省 '+cut[1]+'%，哪些费用算进去了？';
    if(on(/\binput\b/i)&&on(/\boutput\b/i))return '输入和输出分开计费，哪一项更贵？';
    if(name)return name+'的报价，换算成你的用量要多少？';
  }
  if(on(/\b(?:open[- ]source|open weights|weights|licen[cs]e)\b/i)){
    if(on(/\bweights\b/i)&&on(/\bcommercial\b/i))return '权重能下载，就能拿来商用吗？';
    if(on(/\b(?:commercial|licen[cs]e)\b/i)&&on(/\b(?:weights|models?|commercial|source)\b/i))
      return (name||'这个模型')+'能商用吗？先看授权条件';
    if(name||on(/\b(?:model|repo|project|code)\b/i))
      return (name||'这个项目')+'开源了吗？到底开放了什么？';
  }
  const context=text.match(/\b(\d{1,4}[kKmM])\s*(?:tokens? )?(?:context|window)/i);
  if(context&&!negative)return (name||'模型')+'的 '+context[1]+' 上下文，真能用满吗？';
  if(on(/\b(?:offline|on.device|locally|local model|on my (?:phone|laptop))\b/i)){
    if(on(/translat/i))return '断网后，翻译功能还能用多少？';
    if(name||on(/\b(?:weights|models?|llm)\b/i))return (name||'模型')+'放到本机跑，普通设备带得动吗？';
  }
  if(on(/\b(?:benchmarks?|leaderboard|evals?|SWE-bench)\b/i)) {
    if(on(/training (?:set|data|collection)|data (?:leakage|contamination)/i))return '评测题出现在训练资料里，跑分还算数吗？';
    const score=text.match(/\b(?:scored?|accuracy(?: of)?|achieves?)\s*(?:of\s+)?(\d{1,3}(?:\.\d+)?%)/i);
    if(score&&!negative&&Number.parseFloat(score[1])<=100)return (name||'模型')+'拿到 '+score[1]+'，实战也行吗？';
    return (name||'模型')+'的跑分，能预测实际表现吗？';
  }
  if(speed && name)return name+'快在哪一步？测测完整任务要多久';
  if(on(/\b(?:video generation|text.to.video|generate videos?|video model)\b/i))
    return (name||'AI')+'生成的视频，细节经得住暂停吗？';
  if(on(/\b(?:image generation|generate images?|photo editing|text.to.image)\b/i))
    return (name||'AI')+'做图，能按要求改对细节吗？';
  if(on(/\b(?:voice mode|speech|transcription|audio)\b/i))
    return (name||'AI')+'处理语音，哪些细节容易听错？';
  if(name&&on(/\b(?:privacy|private data|training data|opt.out)\b/i))return name+'会怎样使用你的数据？';
  if(on(/\b(?:learn to|memorize|studying|tutorial)\b/i) && on(/\b(?:practice|recall|remember|forget)\b/i))
    return '看懂了，合上教程还能自己做吗？';
  if (code && (name || on(/\b(?:AI|agents?)\b/i))) return (name||'AI')+'写的代码，哪一步还得人来做？';
  if (name && on(/\b(?:releases?|released|announces?|announced|launch(?:es|ed)?|rolling out|ships?|update[ds]?)\b/i))
    return name+'这次更新，哪里值得亲手试？';
  return '';
}

export function coverHeadline(item,source) {
  const normalize=text=>String(text||'').slice(0,1500)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/giu,' ')
    .replace(/(?:https?:\/\/|www\.)\S+|@[a-z\d_]+|<[^>\n]*>/giu,' ')
    .replace(/[a-z][a-z0-9_.-]{15,}/giu,token=>token.match(product)?.[0] || token.match(/^(?:DeepSeek|ChatGPT|Claude|Gemini|Qwen|GPT)(?=v?\d)/iu)?.[0] || ' ')
    .replace(/[\t \u3000]+/gu,' ').trim();
  const title=item.source==='aihot'?normalize(item.title):'';
  const body=normalize(item.source==='x'?item.body:item.summary||item.body);
  if(!body && !title)return '';
  const lead=chineseLine(title,body);
  if(lead)return lead;
  const question=readingQuestion(normalize(source));
  return question && readable(question)?question:'';
}
