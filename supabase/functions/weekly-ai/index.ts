import {createWeeklyHandler} from './handler.mjs';
const handler=createWeeklyHandler({
 supabaseUrl:Deno.env.get('SUPABASE_URL'),serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
 workerUrl:Deno.env.get('CLOUDFLARE_AI_URL'),workerSecret:Deno.env.get('CLOUDFLARE_AI_SECRET'),
 freeTierConfirmed:Deno.env.get('CLOUDFLARE_FREE_TIER_CONFIRMED')
});
Deno.serve(request=>handler(request,{waitUntil:task=>EdgeRuntime.waitUntil(task)}));
