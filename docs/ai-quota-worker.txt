// Cloudflare dashboard: paste this entire file into worker.js, then Deploy.
// Binding: Workers AI named AI. Secret: AI_SHARED_SECRET (at least 32 characters).
// Never put this secret into the website or send it in chat.
const MODEL = '@cf/google/gemma-4-26b-a4b-it';
// UTF-8 Russian text can occupy several bytes per character, and the Edge
// adapter JSON-encodes the already-serialized prompt again. Allow that overhead
// without removing the separate per-field character limits below.
const MAX_BYTES = 1000000;
const json = (value, status = 200) => Response.json(value, {
  status, headers: { 'Cache-Control': 'no-store' }
});

// Do not log raw exceptions: providers may echo request text or credentials.
function safeFailure(error) {
  const message = typeof error?.message === 'string' ? error.message : '';
  const prefix = message.match(/^\s*(?:[A-Za-z_]+Error:\s*)?(\d{3,6})(?:\D|$)/);
  const code = /^\d{3,6}$/.test(String(error?.code ?? ''))
    ? String(error.code) : prefix?.[1] || 'UNKNOWN';
  const reason = code === '5028' ? 'MODEL_RETIRED'
    : code === '5035' ? 'PAID_MODEL_BLOCKED'
    : /quota|neuron|rate.?limit|too many requests/i.test(message) ? 'QUOTA_OR_RATE_LIMIT'
    : /context|tokens?.*(?:exceed|limit|maximum)|input.*too (?:long|large)/i.test(message) ? 'INPUT_OR_TOKEN_LIMIT'
    : /terms|agreement|accept.*(?:model|license)|license.*accept/i.test(message) ? 'MODEL_TERMS'
    : /unauthori|forbidden|permission|access denied|authentication/i.test(message) ? 'ACCESS'
    : /model.*(?:not found|unavailable|not supported|unknown)/i.test(message) ? 'MODEL_UNAVAILABLE'
    : /timeout|timed out/i.test(message) ? 'TIMEOUT' : 'UNCLASSIFIED';
  return { event: 'aura_ai_inference_failed', code, reason };
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (request.method === 'GET' && path === '/') {
      return json({ service: 'aura-ai', binding: Boolean(env.AI),
        protected: typeof env.AI_SHARED_SECRET === 'string' && env.AI_SHARED_SECRET.length >= 32 });
    }
    if (path !== '/generate') return json({ error: 'NOT_FOUND' }, 404);
    if (request.method !== 'POST') return json({ error: 'POST_REQUIRED' }, 405);
    if (!env.AI || typeof env.AI_SHARED_SECRET !== 'string' || env.AI_SHARED_SECRET.length < 32) {
      console.error(JSON.stringify({ event: 'aura_ai_not_configured', binding: Boolean(env.AI), secretReady: typeof env.AI_SHARED_SECRET === 'string' && env.AI_SHARED_SECRET.length >= 32 }));
      return json({ error: 'NOT_CONFIGURED' }, 503);
    }
    if (request.headers.get('Authorization') !== 'Bearer ' + env.AI_SHARED_SECRET) {
      return json({ error: 'UNAUTHORIZED' }, 401);
    }
    if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
      return json({ error: 'JSON_REQUIRED' }, 415);
    }
    let input;
    try {
      const reader = request.body?.getReader();
      if (!reader) return json({ error: 'INVALID_INPUT' }, 400);
      const decoder = new TextDecoder();
      let size = 0, text = '';
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > MAX_BYTES) return json({ error: 'BODY_TOO_LARGE' }, 413);
          text += decoder.decode(value, { stream: true });
        }
      } finally { await reader.cancel().catch(() => {}); }
      input = JSON.parse(text + decoder.decode());
    } catch { return json({ error: 'INVALID_JSON' }, 400); }
    if (!input || typeof input.system !== 'string' || !input.system.trim() ||
        input.system.length > 12000 || typeof input.prompt !== 'string' ||
        !input.prompt.trim() || input.prompt.length > 240000) {
      return json({ error: 'INVALID_INPUT' }, 400);
    }
    try {
      const result = await env.AI.run(MODEL, {
        messages: [
          { role: 'system', content: input.system + '\nReturn only a valid JSON object, without Markdown fences.' },
          { role: 'user', content: input.prompt }
        ],
        // Gemma's internal thinking shares the completion budget. Disable it
        // for both writing and the separate verification request so it cannot
        // exhaust the budget before producing the required JSON response.
        chat_template_kwargs: { enable_thinking: false },
        max_completion_tokens: 5000,
        response_format: { type: 'json_object' }
      });
      const choice = result?.choices?.[0];
      if (choice && choice.finish_reason !== 'stop') {
        // Fixed categories only; never log prompts, model text or raw metadata.
        const finishReason = ['length', 'content_filter', 'tool_calls'].includes(choice.finish_reason)
          ? choice.finish_reason : 'other';
        console.error(JSON.stringify({ event: 'aura_ai_incomplete_response', finishReason }));
        return json({ error: 'AI_INCOMPLETE_RESPONSE' }, 502);
      }
      const text = choice?.message?.content ?? result?.response;
      if (typeof text !== 'string' || !text.trim()) {
        console.error(JSON.stringify({ event: 'aura_ai_empty_response' }));
        return json({ error: 'AI_EMPTY_RESPONSE' }, 502);
      }
      return json({ text });
    } catch (error) {
      const failure = safeFailure(error);
      console.error(JSON.stringify(failure));
      // Code 4006 has been observed for Workers AI's daily allocation (the
      // documented equivalent is 3036). Require the quota classification too:
      // the same numeric code with an unrelated message remains a generic 503.
      if (['4006', '3036'].includes(failure.code) && failure.reason === 'QUOTA_OR_RATE_LIMIT') {
        return json({ error: 'AI_QUOTA_OR_RATE_LIMIT' }, 429);
      }
      return json({ error: 'AI_UNAVAILABLE_OR_QUOTA' }, 503);
    }
  }
};
