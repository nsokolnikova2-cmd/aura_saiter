import {createCoverCheck} from './handler.mjs';
const handler=createCoverCheck({
 checkOfficial:true,
 supabaseUrl:Deno.env.get('SUPABASE_URL'),
 anonKey:Deno.env.get('SUPABASE_ANON_KEY'),
 serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
});
Deno.serve(handler);
