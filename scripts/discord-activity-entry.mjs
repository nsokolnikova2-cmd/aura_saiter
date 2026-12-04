import {DiscordSDK,patchUrlMappings} from '@discord/embedded-app-sdk';
import boundedMessage from '../vendor/discord-message-guard.js';
// This script runs before app.js. Outside an actual Discord Activity it is inert.
const query=new URLSearchParams(location.search);
if(query.has('frame_id')) {
  document.documentElement.classList.add('discord-activity');
  const banner=document.getElementById('discordActivityStatus');banner.hidden=false;
  const id=window.VOC_DISCORD_CONFIG?.applicationId;
  if(!/^\d{17,22}$/.test(id||'')) {
    banner.textContent='Activity ещё не настроена владельцем: нужен Application ID и URL Mappings. Это не вход в Discord.';
  } else {
    try {
      const cloud=new URL(window.VOC_SYNC_CONFIG.supabase.url);
      // Map the configured Supabase host. Discord URL Mapping /cloud
      // must point at that host (without a path). Browser never sees service keys.
      patchUrlMappings([{prefix:'/.proxy/cloud',target:cloud.host}],{patchFetch:true,patchWebSocket:true,patchXhr:true,patchSrcAttributes:false});
      // Zod 3 in the official SDK has an issue-amplification advisory. Bound
      // collection size/depth BEFORE its parser sees any postMessage payload.
      window.addEventListener('message',event=>{if(!boundedMessage(event.data))event.stopImmediatePropagation();},{capture:true});
      const sdk=new DiscordSDK(id,{disableConsoleLogOverride:true});
      window.VocDiscordActivity={sdk};
      const timeout=setTimeout(()=>{banner.textContent='Discord не подтвердил готовность Activity. Проверьте настройки приложения. Сайт и вход в аккаунт — ниже.';},15000);
      sdk.ready().then(()=>{clearTimeout(timeout);banner.textContent='Голонет внутри Discord · Войдите аккаунтом сайта для общего чата. Discord-аккаунт не даёт прав редактора.';}).catch(()=>{clearTimeout(timeout);banner.textContent='Не удалось подключить Activity к Discord. Откройте сайт отдельно или попробуйте позже.';});
    }catch(_){banner.textContent='Не удалось настроить Activity. Проверьте Application ID и URL Mappings.';}
  }
}
