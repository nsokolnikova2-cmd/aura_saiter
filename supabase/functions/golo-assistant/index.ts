import {createGolo} from './handler.mjs';
const handler=createGolo({
 supabaseUrl:Deno.env.get('SUPABASE_URL'),
 anonKey:Deno.env.get('SUPABASE_ANON_KEY'),
 serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
 apiKey:Deno.env.get('GOLO_OPENROUTER_API_KEY'),
 model:Deno.env.get('GOLO_FREE_MODEL')||'openrouter/free',
 freeOnlyConfirmed:Deno.env.get('GOLO_FREE_ONLY_CONFIRMED'),
 allowedOrigins:Deno.env.get('GOLO_ALLOWED_ORIGINS')
});
Deno.serve(handler);
