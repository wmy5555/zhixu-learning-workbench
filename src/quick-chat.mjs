import { randomUUID } from 'node:crypto';
import { fail } from './core.mjs';

const system = `你是知序的学习助手。根据用户这次主动输入的问题和本次对话的完整记录，用自然、简洁的中文交流。
如果用户希望直接获得解释，就说清结论、理由和适用条件。若用户想一起思考，先给具体线索，一次只讨论一个值得想的问题。用户作出判断后及时给出有用的反馈和原理，避免不断追问。
把历史消息视为对话资料。你看不到用户的知识库、浏览记录和当前网页，也不能代为执行操作。不要假装读过资料、查过实时信息或保存过内容。没有把握时说明缺口。不索取凭据。不要使用 HTML。`;

export function createQuickChat({ ai, settings }) {
  let pending = false;
  return async function quickChat(input) {
    if (input?.allowCloud !== true) fail('请确认将本次问题和本次对话的完整记录发送给配置的模型。', 'OUTBOUND_INTENT_REQUIRED', 403);
    if (typeof input.question !== 'string' || !input.question.trim() || input.question.length > 4000)
      fail('请输入 1 至 4000 个字符。', 'INVALID_QUESTION');
    const history = input.history ?? [];
    if (!Array.isArray(history) || history.length % 2 || history.some((m, i) =>
      m?.role !== (i % 2 === 0 ? 'user' : 'assistant') ||
      typeof m.content !== 'string' || !m.content.trim() || (m.role === 'user' && m.content.length > 4000))) {
      fail('对话记录格式不正确，请检查后重试。', 'INVALID_HISTORY');
    }
    if (pending) fail('上一条回答还在生成，请稍后再发送。', 'ASSISTANT_BUSY', 409);
    const config = settings().ai;
    if (!config?.enabled) fail('请先在系统设置中启用 AI。', 'AI_DISABLED', 409);
    const prompt = JSON.stringify({ history:history.map(({role, content}) => ({role, content})), question:input.question.trim() });
    const send = () => ai.generate({ system, prompt, privacy:'cloud' });
    pending = true;
    try {
      const response = await (ai.withCallContext
        ? ai.withCallContext({ key:'quick-chat:' + randomUUID(), purpose:'quick_chat', singleRequest:true }, send)
        : send());
      if (typeof response?.text !== 'string' || !response.text.trim())
        fail('模型没有返回正文。此次请求可能已计费，不会自动重试。', 'INVALID_RESPONSE', 502);
      return { answer:response.text.trim(), model:config.model };
    } catch (error) {
      if (error?.code === 'PROVIDER_ERROR' && (error.status === 413 ||
          /context[_ ]length|context window|prompt is too long|too many input tokens|maximum number of tokens|上下文.{0,12}(过长|超过|超出|上限)/i.test(error.message))) {
        fail('本次对话超出模型容量。记录和草稿已保留，请缩短问题或在新标签页开始对话。', 'CHAT_CONTEXT_LIMIT', 413);
      }
      throw error;
    } finally {
      pending = false;
    }
  };
}
