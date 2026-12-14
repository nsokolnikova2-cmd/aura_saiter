import {createHandler} from './handler.mjs';
// Cron calls this with a private token from the database; Discord webhook URL is the secret DISCORD_NEWS_WEBHOOK.
const handler=createHandler({
 supabaseUrl:Deno.env.get('SUPABASE_URL'),
 serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
 webhook:(Deno.env.get('DISCORD_NEWS_WEBHOOK')||'').trim()
});
Deno.serve(handler);
