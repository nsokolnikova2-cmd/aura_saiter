import {createHandler} from './handler.mjs';
const handler=createHandler({
 supabaseUrl:Deno.env.get('SUPABASE_URL'),anonKey:Deno.env.get('SUPABASE_ANON_KEY'),
 serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),apiKey:Deno.env.get('GEMINI_API_KEY'),
 model:Deno.env.get('GEMINI_MODEL'),freeTierConfirmed:Deno.env.get('GEMINI_FREE_TIER_CONFIRMED'),
 siteUrl:Deno.env.get('VOC_SITE_URL')
});
Deno.serve(request=>handler(request,{waitUntil:task=>EdgeRuntime.waitUntil(task)}));
