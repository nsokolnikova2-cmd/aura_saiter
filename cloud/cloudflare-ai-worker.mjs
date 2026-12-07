// Cloudflare dashboard: paste this entire file into worker.js, then Deploy.
// Binding: Workers AI named AI. Secret: AI_SHARED_SECRET (at least 32 characters).
// Never put this secret into the website or send it in chat.
const MODEL = '@cf/meta/llama-3.1-8b-instruct';
const MAX_BYTES = 180000;
const json = (value, status = 200) => Response.json(value, {
  status, headers: { 'Cache-Control': 'no-store' }
});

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
        !input.prompt.trim() || input.prompt.length > 160000) {
      return json({ error: 'INVALID_INPUT' }, 400);
    }
    try {
      const result = await env.AI.run(MODEL, {
        messages: [
          { role: 'system', content: input.system + '\nReturn only a valid JSON object, without Markdown fences.' },
          { role: 'user', content: input.prompt }
        ],
        max_tokens: 5000
      });
      if (typeof result?.response !== 'string' || !result.response.trim()) {
        return json({ error: 'AI_EMPTY_RESPONSE' }, 502);
      }
      return json({ text: result.response });
    } catch {
      return json({ error: 'AI_UNAVAILABLE_OR_QUOTA' }, 503);
    }
  }
};
