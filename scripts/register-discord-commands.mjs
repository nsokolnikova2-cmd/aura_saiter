// Owner-operated CLI. Secret comes from environment, never command arguments/files.
import {commands} from '../supabase/functions/discord-interactions/handler.mjs';
const {DISCORD_APPLICATION_ID:app,DISCORD_GUILD_ID:guild,DISCORD_BOT_TOKEN:token}=process.env;
if(!/^\d{17,22}$/.test(app||'')||!/^\d{17,22}$/.test(guild||'')||!token)throw new Error('Set DISCORD_APPLICATION_ID, DISCORD_GUILD_ID and DISCORD_BOT_TOKEN in your local environment. Do not put the token in chat or Git.');
const response=await fetch(`https://discord.com/api/v10/applications/${app}/guilds/${guild}/commands`,{method:'PUT',headers:{Authorization:'Bot '+token,'Content-Type':'application/json'},body:JSON.stringify(commands),signal:AbortSignal.timeout(15000)});
if(!response.ok)throw new Error(`Discord rejected command registration (HTTP ${response.status}). No secret response printed.`);
console.log('Guild commands registered. This replaces this application’s commands in the configured guild only.');
