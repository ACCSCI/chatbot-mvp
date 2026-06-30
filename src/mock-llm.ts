// Local mock LLM server.
//
// Implements an OpenAI-compatible /v1/chat/completions endpoint that:
//  1. Reads the user messages
//  2. Runs keyword heuristics to decide which Flue tool to call
//     (or returns a plain text reply if no tool is a good fit)
//  3. Returns the OpenAI SSE stream shape that Flue's openai-completions
//     provider parses
//
// This is the "no API key, no Ollama" fallback. It demonstrates the
// same agent + tool flow with zero dependencies, but the routing
// decision is keyword-based, not a real LLM.
//
// Mounted at /mock-llm on the same Hono instance as the Flue agent
// routes. Provider registration in app.ts points the 'mock' provider ID
// at http://localhost:<port>/mock-llm/v1 so the request loop stays
// in-process and zero-network.
//
// Note on the Flue beta quirk: at the time of writing, Flue's
// openai-completions provider serializes user content with U+FFFD
// for non-ASCII characters before sending. That means CJK user input
// arrives at the mock as a string of replacement characters, which
// never matches the keyword heuristics below. The mock still works
// correctly for ASCII / English input, and for the four key
// triggers spelled in English (try "time", "todo", "calc", "add").
// Real LLM modes (Anthropic / OpenAI / Gemini / Ollama) are
// unaffected because the real provider SDKs handle UTF-8 properly.

import { Hono } from 'hono';

type ChatMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: string | null;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
  name?: string;
};

type ChatCompletionRequest = {
  model: string;
  messages: ChatMessage[];
  tools?: Array<{
    type: 'function';
    function: { name: string; description?: string; parameters?: unknown };
  }>;
  stream?: boolean;
  tool_choice?: unknown;
};

function lastUserText(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      const c = messages[i].content;
      if (typeof c === 'string') return c.toLowerCase();
      if (Array.isArray(c)) {
        const blocks = c as unknown[];
        return blocks
          .map((block: unknown) => {
            if (typeof block === 'string') return block;
            if (block && typeof block === 'object' && 'text' in block) {
              return String((block as { text: unknown }).text);
            }
            return '';
          })
          .join(' ')
          .toLowerCase();
      }
      return '';
    }
  }
  return '';
}

// Find the most recent tool result message and extract a short
// summary. This lets the mock turn "we just executed a tool, give
// the user a final answer" into a believable summary without looping.
function summarizeLatestToolResult(messages: ChatMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'tool' && typeof m.content === 'string') {
      return m.content;
    }
  }
  return null;
}

function decideTool(text: string): { name: string; args: object } | null {
  if (/(time|clock|hour|when|date|几点|时间|现在)/.test(text)) {
    return { name: 'get_current_time', args: {} };
  }
  const todoMatch = text.match(/(?:remind me|remember|todo|add to[- ]?do|add task|提醒我|记一下|待办|加个待办)[：: ]*\s*(.+)$/i);
  if (todoMatch && todoMatch[1]) {
    return { name: 'add_todo', args: { text: todoMatch[1].trim() } };
  }
  const mathMatch = text.match(/[0-9][0-9+\-*/().\s]*[+\-*/][0-9+\-*/().\s]*[0-9)]/);
  if (mathMatch && /[+\-*/]/.test(mathMatch[0])) {
    const wide = text.match(/[0-9][0-9+\-*/().\s]+[0-9)]/g);
    const expr = wide ? wide[wide.length - 1] : mathMatch[0];
    return { name: 'calculator', args: { expr: expr.trim() } };
  }
  return null;
}

export function createMockLlmApp(): Hono {
  const app = new Hono();
  app.post('/v1/chat/completions', async (c) => {
    const req = (await c.req.json()) as ChatCompletionRequest;
    const text = lastUserText(req.messages);
    const decision = text ? decideTool(text) : null;
    const id = 'chatcmpl-mock-' + Date.now();
    const created = Math.floor(Date.now() / 1000);

    if (req.stream) {
      // Pick a strategy:
      //   - If the most recent message is a tool result, return a
      //     plain-text "summary" so the agent loop terminates after
      //     one tool call. This avoids the mock causing an infinite
      //     tool-call loop.
      //   - Else decide from the latest user text whether to call a
      //     tool or reply with plain text.
      const lastMessage = req.messages[req.messages.length - 1];
      const afterTool = lastMessage?.role === 'tool';
      const toolResult = afterTool ? summarizeLatestToolResult(req.messages) : null;

      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          if (afterTool) {
            const summary = `(mock) Tool result: ${toolResult ?? 'ok'}.`;
            const firstChunk = {
              id,
              object: 'chat.completion.chunk',
              created,
              model: req.model,
              choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }],
            };
            controller.enqueue(encoder.encode('data: ' + JSON.stringify(firstChunk) + '\n\n'));
            for (let i = 0; i < summary.length; i += 8) {
              const piece = summary.slice(i, i + 8);
              const ch = {
                id,
                object: 'chat.completion.chunk',
                created,
                model: req.model,
                choices: [{ index: 0, delta: { content: piece }, finish_reason: null }],
              };
              controller.enqueue(encoder.encode('data: ' + JSON.stringify(ch) + '\n\n'));
            }
            const last = {
              id,
              object: 'chat.completion.chunk',
              created,
              model: req.model,
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            };
            controller.enqueue(encoder.encode('data: ' + JSON.stringify(last) + '\n\n'));
          } else if (decision) {
            const chunk = {
              id,
              object: 'chat.completion.chunk',
              created,
              model: req.model,
              choices: [
                {
                  index: 0,
                  delta: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        index: 0,
                        id: 'call_' + Math.random().toString(36).slice(2, 10),
                        type: 'function',
                        function: {
                          name: decision.name,
                          arguments: JSON.stringify(decision.args),
                        },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            };
            controller.enqueue(encoder.encode('data: ' + JSON.stringify(chunk) + '\n\n'));
            const final = {
              id,
              object: 'chat.completion.chunk',
              created,
              model: req.model,
              choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
            };
            controller.enqueue(encoder.encode('data: ' + JSON.stringify(final) + '\n\n'));
          } else {
            const reply = `(mock mode) You said: ${text}. No tool matched; try: "what time is it", "remind me: meeting", "calculate 12+8".`;
            const firstChunk = {
              id,
              object: 'chat.completion.chunk',
              created,
              model: req.model,
              choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }],
            };
            controller.enqueue(encoder.encode('data: ' + JSON.stringify(firstChunk) + '\n\n'));
            for (let i = 0; i < reply.length; i += 8) {
              const piece = reply.slice(i, i + 8);
              const ch = {
                id,
                object: 'chat.completion.chunk',
                created,
                model: req.model,
                choices: [{ index: 0, delta: { content: piece }, finish_reason: null }],
              };
              controller.enqueue(encoder.encode('data: ' + JSON.stringify(ch) + '\n\n'));
            }
            const last = {
              id,
              object: 'chat.completion.chunk',
              created,
              model: req.model,
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            };
            controller.enqueue(encoder.encode('data: ' + JSON.stringify(last) + '\n\n'));
          }
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
      return new Response(stream, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        },
      });
    }
    // Non-streaming fallback
    if (decision) {
      return c.json({
        id,
        object: 'chat.completion',
        created,
        model: req.model,
        choices: [{
          index: 0,
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'call_' + Math.random().toString(36).slice(2, 10),
              type: 'function',
              function: { name: decision.name, arguments: JSON.stringify(decision.args) },
            }],
          },
          finish_reason: 'tool_calls',
        }],
      });
    }
    return c.json({
      id,
      object: 'chat.completion',
      created,
      model: req.model,
      choices: [{
        index: 0,
        message: { role: 'assistant', content: `(mock mode) You said: ${text}.` },
        finish_reason: 'stop',
      }],
    });
  });
  app.get('/v1/models', (c) =>
    c.json({
      object: 'list',
      data: [{ id: 'mock-local-llm', object: 'model', created: 0, owned_by: 'mock' }],
    }),
  );
  return app;
}