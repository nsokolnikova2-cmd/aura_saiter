import {createBvHandler} from './handler.mjs';
// Cron calls this with a private token from the database. Discord: read-only bot token (secret DISCORD_BOT_TOKEN).
// AI = the same Cloudflare Worker secrets as ai-editor / shadow-ai / galaxy-ai (optional: without them — template drafts).
const handler=createBvHandler({
 supabaseUrl:Deno.env.get('SUPABASE_URL'),
 serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
 botToken:Deno.env.get('DISCORD_BOT_TOKEN'),
 workerUrl:Deno.env.get('CLOUDFLARE_AI_URL'),
 workerSecret:Deno.env.get('CLOUDFLARE_AI_SECRET'),
 freeTierConfirmed:Deno.env.get('CLOUDFLARE_FREE_TIER_CONFIRMED')
});
Deno.serve(handler);
