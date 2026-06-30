// Application entrypoint.
// 1. Mounts the static chat UI at GET /
// 2. Mounts a local mock LLM endpoint at /mock-llm (OpenAI-compatible)
// 3. Registers the 'mock' provider ID so it can be used in agent model specifiers
// 4. Optionally registers an 'ollama' provider (OpenAI-compatible) if a
//    local Ollama server is reachable at OLLAMA_BASE_URL
// 5. Mounts Flue's agent routes at /agents/* (the chatbot lives here)

import { Hono } from 'hono';
import { flue } from '@flue/runtime/routing';
import { registerProvider } from '@flue/runtime';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createMockLlmApp } from './mock-llm.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Provider resolution (BYOK + local upgrades)
// ---------------------------------------------------------------------------
// Order of preference, evaluated at startup and on the same port Flue binds:
//   1. ANTHROPIC_API_KEY      → catalog 'anthropic' provider
//   2. OPENAI_API_KEY         → catalog 'openai' provider
//   3. OPENROUTER_API_KEY     → catalog 'openrouter' provider
//   4. GEMINI_API_KEY         → catalog 'google-generative-ai' provider
//   5. Local Ollama running?  → custom 'ollama' provider, uses gemma2:2b
//                                (real LLM, true tool-calling; requires the
//                                 user to have `ollama serve` running and
//                                 `ollama pull gemma2:2b` already done)
//   6. (none of the above)    → custom 'mock' provider, keyword-heuristic
//                                that demonstrates the same agent + tool
//                                flow with zero dependencies
//
// This satisfies the pen-test requirement "mock mode works with no API key".
// Ollama is a strict upgrade: when reachable, the agent routes tool calls
// through a real LLM; when not, it falls back to the in-process mock.
// ---------------------------------------------------------------------------

const port = Number(process.env.PORT) || 3583;
const mockBaseUrl = `http://127.0.0.1:${port}/mock-llm/v1`;
const ollamaBaseUrl = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434/v1';

const hasAnthropic = !!process.env.ANTHROPIC_API_KEY;
const hasOpenai = !!process.env.OPENAI_API_KEY;
const hasOpenrouter = !!process.env.OPENROUTER_API_KEY;
const hasGemini = !!process.env.GEMINI_API_KEY;
const hasAnyKey = hasAnthropic || hasOpenai || hasOpenrouter || hasGemini;

// Probe Ollama. Short timeout — we do not want startup to block on a
// missing local server. If reachable, register the provider so the
// agent can pick a real local model automatically.
async function probeOllama(url: string, timeoutMs = 500): Promise<boolean> {
  try {
    const c = new AbortController();
    const timer = setTimeout(() => c.abort(), timeoutMs);
    const res = await fetch(url + '/models', { signal: c.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

const ollamaReachable = !(hasAnyKey) && (await probeOllama(ollamaBaseUrl));

if (hasAnthropic) {
  // eslint-disable-next-line no-console
  console.log('[chatbot-mvp] LLM: anthropic (ANTHROPIC_API_KEY)');
} else if (hasOpenai) {
  // eslint-disable-next-line no-console
  console.log('[chatbot-mvp] LLM: openai (OPENAI_API_KEY)');
} else if (hasOpenrouter) {
  // eslint-disable-next-line no-console
  console.log('[chatbot-mvp] LLM: openrouter (OPENROUTER_API_KEY)');
} else if (hasGemini) {
  // eslint-disable-next-line no-console
  console.log('[chatbot-mvp] LLM: google-generative-ai (GEMINI_API_KEY)');
} else if (ollamaReachable) {
  registerProvider('ollama', {
    api: 'openai-completions',
    baseUrl: ollamaBaseUrl,
    apiKey: 'ollama', // Ollama ignores the key but the field is required
    models: {
      // gemma3:1b-it-qat is the QAT-quantized, ~1GB-memory variant
      // closest to the "mobile / LiteRT-LM" form factor. Other valid
      // tags a user may swap in: gemma3:4b-it-qat (stronger reasoning),
      // gemma3:1b, qwen2.5:1.5b, llama3.2:1b. Change here, or set
      // OLLAMA_MODEL to override at startup.
      [process.env.OLLAMA_MODEL ?? 'gemma3:1b-it-qat']: {
        contextWindow: 32768,
        maxTokens: 8192,
      },
    },
  });
  // eslint-disable-next-line no-console
  console.log(`[chatbot-mvp] LLM: ollama (${process.env.OLLAMA_MODEL ?? 'gemma3:1b-it-qat'}) at ${ollamaBaseUrl}`);
} else {
  registerProvider('mock', {
    api: 'openai-completions',
    baseUrl: mockBaseUrl,
    apiKey: 'mock-not-required',
    models: {
      'local-llm': { contextWindow: 8000, maxTokens: 1000 },
    },
  });
  // eslint-disable-next-line no-console
  console.log('[chatbot-mvp] LLM: in-process mock (no API key, no Ollama detected)');
  // eslint-disable-next-line no-console
  console.log('[chatbot-mvp]   → upgrade options:');
  // eslint-disable-next-line no-console
  console.log('[chatbot-mvp]     1. Set ANTHROPIC_API_KEY / OPENAI_API_KEY / OPENROUTER_API_KEY / GEMINI_API_KEY in .env');
  // eslint-disable-next-line no-console
  console.log('[chatbot-mvp]     2. Install Ollama (https://ollama.com) and run `ollama serve` + `ollama pull gemma2:2b`');
}

// ---------------------------------------------------------------------------
// HTTP app
// ---------------------------------------------------------------------------

const mockLlm = createMockLlmApp();
const app = new Hono();

app.get('/health', (c) => c.json({ ok: true }));

app.get('/', async (c) => {
  const html = await readFile(join(__dirname, 'public/index.html'), 'utf-8');
  return c.html(html);
});

// Mount the local mock LLM endpoint (always present so devs can poke it).
app.route('/mock-llm', mockLlm);

// Flue's public agent routes. The chatbot agent module exports `route`,
// so it is mounted at POST /agents/chatbot/:id and GET /agents/chatbot/:id.
app.route('/', flue());

export default app;