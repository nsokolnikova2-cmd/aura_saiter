import { createHandler } from './handler.mjs';
const handler=createHandler({
  publicKey:Deno.env.get('DISCORD_PUBLIC_KEY'),
  applicationId:Deno.env.get('DISCORD_APPLICATION_ID'),
  guildId:Deno.env.get('DISCORD_GUILD_ID'),
  supabaseUrl:Deno.env.get('SUPABASE_URL'),
  anonKey:Deno.env.get('SUPABASE_ANON_KEY'),
  serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
  siteUrl:Deno.env.get('VOC_SITE_URL')
});
Deno.serve(request=>handler(request,{waitUntil:task=>EdgeRuntime.waitUntil(task)}));
