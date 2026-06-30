// Agent: chatbot
// Internal-employee chatbot. Exposed over HTTP at /agents/chatbot/:id.
//
// Model selection (BYOK with local upgrades; resolved in src/app.ts):
//   1. ANTHROPIC_API_KEY   → 'anthropic/claude-haiku-4-5'
//   2. OPENAI_API_KEY      → 'openai/gpt-4o-mini'
//   3. OPENROUTER_API_KEY  → 'openrouter/anthropic/claude-3.5-haiku'
//   4. GEMINI_API_KEY      → 'google-generative-ai/gemini-2.5-flash'
//   5. Local Ollama server reachable + gemma2:2b pulled
//                            → 'ollama/gemma2:2b'   (real local LLM)
//   6. (none of the above) → 'mock/local-llm'      (in-process heuristic)
//
// The first four are catalog providers and need only an env var.
// Ollama is a custom provider registered in app.ts when its /v1/models
// endpoint responds. Mock is the always-works fallback: a tiny
// OpenAI-compatible endpoint mounted at /mock-llm that returns canned
// tool calls and text replies based on keyword heuristics.
//
// Multi-turn context is handled by Flue: each :id in the URL identifies a
// persistent agent instance whose conversation history is durable within
// the running process. The frontend reuses one :id per browser session.

import { defineAgent, type AgentRouteHandler } from '@flue/runtime';
import { getCurrentTime, addTodo, calculator } from '../tools/index.ts';

export const description =
  '内部员工 AI 助手。可以查询当前时间、记录待办、计算数学表达式，并回答一般性问题。';

export const route: AgentRouteHandler = async (_c, next) => next();

export function resolveModel(): string {
  if (process.env.ANTHROPIC_API_KEY) return 'anthropic/claude-haiku-4-5';
  if (process.env.OPENAI_API_KEY) return 'openai/gpt-4o-mini';
  if (process.env.OPENROUTER_API_KEY) return 'openrouter/anthropic/claude-3.5-haiku';
  if (process.env.GEMINI_API_KEY) return 'google-generative-ai/gemini-2.5-flash';
  // Ollama: app.ts probes the local server and registers the provider
  // when reachable. The default tag is gemma3:1b-it-qat (QAT-quantized,
  // ~1GB, LiteRT-LM-style) but the user can override with OLLAMA_MODEL.
  if (process.env.FORCE_OLLAMA) return `ollama/${process.env.OLLAMA_MODEL ?? 'gemma3:1b-it-qat'}`;
  return 'mock/local-llm';
}

export default defineAgent(() => ({
  model: resolveModel(),
  instructions: `你是公司内部员工的 AI 助手，工作语言为中文。

你有三个工具可以使用：
- get_current_time: 员工问"几点"、"现在几点"、"当前时间"、"今天日期"等问题时调用，无参数
- add_todo: 员工说"提醒我"、"记一下"、"待办"、"todo"时调用，必须把待办内容放进 text 参数
- calculator: 员工说"算一下"、"X+Y"、"X*Y"时调用，必须把数学表达式放进 expr 参数

要求：
1. 看到与时间、待办、计算相关的请求，必须先调用对应工具，再基于工具结果回答
2. 工具调用失败时，把工具返回的 error 字段原样告诉员工，不要编造结果
3. 其他问题直接用自然语言回答，不要主动调用工具
4. 保持简洁，一两句话即可，不要长篇大论`,
  tools: [getCurrentTime, addTodo, calculator],
}));