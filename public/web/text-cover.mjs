import { escape as e } from './markdown.mjs';

// The recommendation supplies a Chinese headline. Never substitute the raw post.
const words = new Intl.Segmenter('zh-CN', {granularity:'word'});
const width = text => [...text].reduce((n,char)=>n+(/^[\x00-\x7f]$/u.test(char) ? .56 : 1),0);
const metric = /(?:[+-]?\d+(?:[.,]\d+)*|[一二两三四五六七八九十百千万]+)\s*(?:[%％倍]|[万亿]?(?:美元|元)|毫秒|分钟|小时|秒|天|[万亿])/gu;
const product = /\b(OpenAI|ChatGPT|GPT|Claude|Gemini|DeepSeek|Codex|Qwen|Grok|GLM|Cursor|Copilot|Kimi|GitHub)\b(?:[ -]v?\d+(?:\.\d+)*\b)?|通义千问|文心一言|豆包|千问|智谱/giu;

// Keep short Chinese words together. Let the browser balance whole lines
// against the actual font and column width, without measuring any DOM nodes.
function typeset(value) {
  let copy = '';
  const parts = Array.from(words.segment(value),word=>word.segment);
  for (let i=0; i<parts.length; i++) {
    let word = parts[i];
    if (/^\p{Script=Han}{2,4}$/u.test(word)) {
      // A segmenter can leave a particle or noun suffix on its own.
      if (/^[的了呢吗们着过吧啊生性库书单者师员化]$/u.test(parts[i+1])) word += parts[++i];
      copy += `<span>${e(word)}</span>`;
    } else copy += e(word);
  }
  return copy;
}

export function textCover(topic) {
  const value = topic.coverLine?.trim();
  if (!value || !/\p{Script=Han}/u.test(value)) return '';

  // Protect short figures and model versions together, but highlight just one.
  const details = [...value.matchAll(metric),...value.matchAll(product)]
    .map(match=>({index:match.index,text:width(match[0]) <= 5 ? match[0] : match[1]}))
    .filter(part=>part.text);
  const accent = details[0];
  let copy = '', cursor = 0;
  for (const part of details.sort((a,b)=>a.index-b.index)) {
    if (part.index < cursor) continue;
    const tag = part===accent ? 'mark' : 'span';
    copy += typeset(value.slice(cursor,part.index))+`<${tag}>${e(part.text)}</${tag}>`;
    cursor = part.index + part.text.length;
  }
  copy += typeset(value.slice(cursor));
  const units = width(value);
  // A given post keeps its own paper and type scale across refreshes.
  let hash=0;
  for (const char of topic.key) hash = (Math.imul(hash,31)+char.charCodeAt(0)) >>> 0;
  const size = units <= 10 ? 'short' : units <= 18 ? 'medium' : units <= 25 ? 'long' : 'dense';
  const source = topic.origin==='x' ? 'X' : 'AIHOT';
  return `<span class="zx-poster" data-paper="${hash%6}" data-length="${size}" data-source="${e(topic.origin)}">
    <span class="zx-poster-copy" dir="auto">${copy}</span>
    <small><b>${source}</b>${topic.byline?`<bdi>${e(topic.byline)}</bdi>`:''}</small>
  </span>`;
}
