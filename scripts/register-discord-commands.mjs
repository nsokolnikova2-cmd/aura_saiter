// Owner-operated CLI. Secret comes from environment, never command arguments/files.
import {pathToFileURL} from 'node:url';
import {commands} from '../supabase/functions/discord-interactions/handler.mjs';

export async function registerDiscordCommands({app,guild,token},network=fetch) {
  if(typeof app!=='string'||!/^\d{17,22}$/.test(app)||typeof guild!=='string'||!/^\d{17,22}$/.test(guild)) {
    throw new Error('Проверьте DISCORD_APPLICATION_ID и DISCORD_GUILD_ID: нужны точные ID строкой из 17–22 цифр.');
  }
  if(typeof token!=='string'||!token.trim()) {
    throw new Error('Добавьте DISCORD_BOT_TOKEN в Settings → Secrets and variables → Actions → New repository secret. Не отправляйте токен в чат и не помещайте его в код.');
  }
  let response;
  try {
    response=await network(`https://discord.com/api/v10/applications/${app}/guilds/${guild}/commands`,{
      method:'PUT',headers:{Authorization:'Bot '+token.trim(),'Content-Type':'application/json'},
      body:JSON.stringify(commands),signal:AbortSignal.timeout(15000)
    });
  } catch(_) {
    // Never print an underlying error/request object: it might contain headers.
    throw new Error('Не удалось подключиться к Discord API или превышено время ожидания. Точная причина сетевого сбоя не установлена.');
  }
  if(!response.ok) {
    let code;
    try {const data=await response.json();if(Number.isInteger(data.code)&&data.code>=0&&data.code<=1e9)code=data.code;}catch(_){}
    const hint=code===40333?'Discord сообщил internal network error; это не подтверждает проблему прав или токена.'
      :code===50001?'Missing Access: проверьте ID сервера и установку этого приложения с bot и applications.commands.'
      :code===50013?'Missing Permissions: проверьте разрешения установки; не выдавайте Administrator автоматически.'
      :response.status===401?'Проверьте актуальный Bot Token именно этого приложения (не Public Key и не OAuth Client Secret).'
      :response.status===429?'Лимит запросов. Подождите перед ручным повтором.'
      :'Проверьте приложение, сервер и доступ к API. Полный ответ скрыт, чтобы не раскрыть секреты.';
    throw new Error(`Discord отклонил регистрацию: HTTP ${response.status}${code===undefined?'':', код '+code}. ${hint}`);
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    await registerDiscordCommands({app:process.env.DISCORD_APPLICATION_ID,guild:process.env.DISCORD_GUILD_ID,token:process.env.DISCORD_BOT_TOKEN});
    console.log('ГОТОВО: /holonet зарегистрирован. Команды только этого приложения на указанном сервере заменены. Проверьте /holonet site в Discord.');
  } catch(error) {
    console.error(error.message);
    process.exitCode=1;
  }
}
