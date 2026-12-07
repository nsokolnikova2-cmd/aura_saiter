import {createHandler} from './handler.mjs';
const handler=createHandler({
 supabaseUrl:Deno.env.get('SUPABASE_URL'),anonKey:Deno.env.get('SUPABASE_ANON_KEY'),
 serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
 provider:'cloudflare',imageSource:'starwars',imageProvider:'databank',mirrorCovers:true,workerUrl:Deno.env.get('CLOUDFLARE_AI_URL'),
 workerSecret:Deno.env.get('CLOUDFLARE_AI_SECRET'),
 freeTierConfirmed:Deno.env.get('CLOUDFLARE_FREE_TIER_CONFIRMED'),
 siteUrl:Deno.env.get('VOC_SITE_URL')
});
Deno.serve(request=>handler(request,{waitUntil:task=>EdgeRuntime.waitUntil(task)}));
