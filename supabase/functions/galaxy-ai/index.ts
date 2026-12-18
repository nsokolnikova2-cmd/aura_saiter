import {createGalaxyHandler} from './handler.mjs';
// Cron calls this with a private token from the database. AI = the same Cloudflare Worker secrets as ai-editor / shadow-ai.
const handler=createGalaxyHandler({
 supabaseUrl:Deno.env.get('SUPABASE_URL'),
 serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
 workerUrl:Deno.env.get('CLOUDFLARE_AI_URL'),
 workerSecret:Deno.env.get('CLOUDFLARE_AI_SECRET'),
 freeTierConfirmed:Deno.env.get('CLOUDFLARE_FREE_TIER_CONFIRMED')
});
Deno.serve(handler);
