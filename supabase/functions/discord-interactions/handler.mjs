// Runtime-independent handler, tested with Node WebCrypto and the actual SQL migration.
import Portal from './portal.mjs';
const encoder=new TextEncoder();
const snowflake=value=>typeof value==='string'&&/^[0-9]{17,22}$/.test(value);
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
const hex=value=>Uint8Array.from(value.match(/../g),part=>parseInt(part,16));
const plain=value=>String(value||'').replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|amp|lt|gt|quot|#39);/g,' ').replace(/\s+/g,' ').trim();
// Untrusted website text must not create mentions, markdown links or deceptive buttons.
export const discordText=value=>plain(value).replace(/([\\`*_{}\[\]()<>#+.!|~])/g,'\\$1').replace(/@/g,'＠');
const message=content=>({content:String(content).slice(0,1950),allowed_mentions:{parse:[]}});
export const commands=[{name:'holonet',description:'Голос Корусанта: новости, разделы и общий чат',options:[
  {type:1,name:'news',description:'Свежие публикации',options:[{type:3,name:'section',description:'ID раздела (необязательно)',max_length:80}]},
  {type:1,name:'sections',description:'Разделы и подразделы сайта'},
  {type:1,name:'post',description:'Прочитать публикацию',options:[{type:3,name:'id',description:'ID из списка новостей',required:true,max_length:128}]},
  {type:1,name:'chat',description:'Последние сообщения общего чата'},
  {type:1,name:'send',description:'Написать в общий чат сайта',options:[{type:3,name:'text',description:'Сообщение (видно посетителям сайта)',required:true,max_length:800}]},
  {type:1,name:'link',description:'Привязать аккаунт сайта одноразовым кодом',options:[{type:3,name:'code',description:'Код из своего профиля сайта (не передавайте другим)',required:true,min_length:32,max_length:32}]},
  {type:1,name:'unlink',description:'Отвязать аккаунт сайта'},
  {type:1,name:'site',description:'Открыть сайт или узнать про Activity'}
]}];
export function createHandler(config,deps={}) {
  const network=deps.fetch||fetch, clock=deps.now||Date.now, webcrypto=deps.crypto||crypto;
  let publicKey;
  async function rpc(name,body,privileged=false) {
    const key=privileged?config.serviceKey:config.anonKey;
    const response=await network(config.supabaseUrl+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
    const data=await response.json();
    if(!response.ok)throw new Error(data.message||'CLOUD_ERROR');
    return data;
  }
  const site=()=>{
    const url=new URL(config.siteUrl);
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw new Error('INVALID_SITE_URL');
    return url;
  };
  const postUrl=id=>{const url=site();url.searchParams.set('post',id);return url.href;};
  async function execute(interaction) {
    const sub=interaction.data?.options?.[0];
    if(interaction.data?.name!=='holonet'||!sub||sub.type!==1) return message('Неизвестная команда. Используйте /holonet.');
    const value=name=>sub.options?.find(option=>option.name===name)?.value;
    const discordId=interaction.member?.user?.id||interaction.user?.id;
    if(!snowflake(discordId)||!snowflake(interaction.id))return message('Не удалось подтвердить автора команды.');
    if(sub.name==='site') return message(`Сайт: ${site().href}\nВстроенная версия: запустите Activity приложения из меню Discord. Входите своим аккаунтом сайта; привязка бота — через /holonet link.`);
    if(['link','unlink','send'].includes(sub.name)) {
      const input=sub.name==='link'?value('code'):sub.name==='send'?value('text'):'';
      if(typeof input!=='string'||(sub.name==='link'&&!/^[0-9a-f]{32}$/.test(input))||(sub.name==='send'&&(!input.trim()||Array.from(input).length>800)))return message('Проверьте код или длину сообщения (1–800 символов).');
      await rpc('voc_discord_action',{p_discord_id:discordId,p_interaction_id:interaction.id,p_action:sub.name,p_value:input},true);
      return message(sub.name==='link'?'Аккаунт привязан. Теперь /holonet send отправляет сообщения от вашего профиля сайта.':sub.name==='unlink'?'Привязка удалена.':'Сообщение подтверждено облаком и добавлено в общий чат сайта.');
    }
    const snapshot=await rpc('voc_snapshot',{p_since:-1}), state=snapshot.state||{};
    if(sub.name==='sections')return message('Разделы (ID после тире):\n'+Portal.sections(state).slice(0,30).map(item=>'  '.repeat(Math.min(item.depth,4))+discordText(item.label)+' — '+discordText(item.id)).join('\n'));
    if(sub.name==='news') {
      const section=value('section');
      if(section&&!Portal.sections(state).some(item=>item.id===section))return message('Раздел не найден. Посмотрите /holonet sections.');
      const posts=Portal.latest(state,section).slice(0,5);
      return message(posts.length?posts.map(id=>`${discordText(state.articles[id].title).slice(0,160)}\nID: ${discordText(id)}\n${postUrl(id)}`).join('\n\n'):'В этом разделе пока нет публикаций.');
    }
    if(sub.name==='post') {
      const id=value('id'), article=Object.hasOwn(state.articles||{},id)?state.articles[id]:null;
      if(!article)return message('Публикация не найдена.');
      const body=article.lead||article.summary||article.subtitle||article.blocks?.filter(block=>['text','paragraph'].includes(block.type)).map(block=>block.text||block.content||'').join(' ')||'';
      return message(`${discordText(article.title).slice(0,220)}\n\n${discordText(body).slice(0,1300)}\n\nПолная публикация и медиа: ${postUrl(id)}`);
    }
    if(sub.name==='chat') {
      const chat=(snapshot.chat||[]).slice(-8);
      return message(chat.length?chat.map(item=>`${discordText(item.author).slice(0,60)}: ${discordText(item.text).slice(0,150)}`).join('\n'):'Общий чат пока пуст. Отправка: /holonet send.');
    }
    return message('Неизвестная команда.');
  }
  async function finish(interaction) {
    let result;
    try {result=await execute(interaction);}
    catch(error) {
      const known={INVALID_DISCORD_CODE:'Код неверный, истёк или уже использован. Создайте новый в своём профиле сайта.',DISCORD_ALREADY_LINKED:'Аккаунт уже привязан. Сначала удалите старую привязку в профиле сайта или /holonet unlink.',DISCORD_LINK_REQUIRED:'Сначала привяжите аккаунт: создайте код в профиле сайта и выполните /holonet link.',DISCORD_RATE_LIMIT:'Слишком часто. Подождите 3 секунды.',BANNED:'Отправка запрещена модерацией сайта.',INVALID_MESSAGE:'Сообщение должно содержать от 1 до 800 символов.'};
      const key=Object.keys(known).find(key=>String(error.message).includes(key));
      result=message(key?known[key]:'Облако не подтвердило действие. Повторите позже. При отправке используйте /holonet chat, чтобы проверить результат.');
    }
    // Tokens are only used against a fixed Discord host. Never log them or return
    // raw database errors. No retries for new commands: receipt IDs dedup delivery.
    const response=await network(`https://discord.com/api/v10/webhooks/${config.applicationId}/${interaction.token}/messages/@original`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(result),signal:AbortSignal.timeout(12000)});
    if(!response.ok)throw new Error('DISCORD_REPLY_FAILED');
  }
  return async function handle(request,context) {
    if(request.method!=='POST')return new Response('Method not allowed',{status:405});
    if(!/^[0-9a-f]{64}$/i.test(config.publicKey||'')||!snowflake(config.applicationId)||!snowflake(config.guildId)||!config.supabaseUrl||!config.anonKey||!config.serviceKey)return new Response('Discord app is not configured',{status:503});
    const stamp=request.headers.get('x-signature-timestamp')||'',signature=request.headers.get('x-signature-ed25519')||'';
    if(!/^[0-9]{10,12}$/.test(stamp)||Math.abs(clock()-Number(stamp)*1000)>300000||!/^[0-9a-f]{128}$/i.test(signature))return new Response('Invalid signature',{status:401});
    if(Number(request.headers.get('content-length'))>32768)return new Response('Too large',{status:413});
    // Read a bounded stream, not an unbounded request.text() from a public endpoint.
    const reader=request.body?.getReader();if(!reader)return new Response('Invalid body',{status:400});
    const chunks=[];let size=0;
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>32768){await reader.cancel();return new Response('Too large',{status:413});}chunks.push(value);}
    const raw=new Uint8Array(size);let offset=0;for(const chunk of chunks){raw.set(chunk,offset);offset+=chunk.byteLength;}
    const payload=new Uint8Array(encoder.encode(stamp).length+raw.length);payload.set(encoder.encode(stamp));payload.set(raw,encoder.encode(stamp).length);
    try {
      publicKey=publicKey||await webcrypto.subtle.importKey('raw',hex(config.publicKey),'Ed25519',false,['verify']);
      if(!await webcrypto.subtle.verify('Ed25519',publicKey,hex(signature),payload))return new Response('Invalid signature',{status:401});
    }catch(_){return new Response('Invalid signature',{status:401});}
    let interaction;
    try{interaction=JSON.parse(new TextDecoder().decode(raw));}catch(_){return new Response('Invalid JSON',{status:400});}
    if(interaction.application_id!==config.applicationId)return new Response('Wrong application',{status:403});
    if(interaction.type===1)return json({type:1});
    if(interaction.guild_id!==config.guildId)return json({type:4,data:{...message('Команды доступны только на настроенном сервере сообщества.'),flags:64}});
    if(interaction.type!==2||typeof interaction.token!=='string'||!/^[A-Za-z0-9._-]{1,2048}$/.test(interaction.token))return new Response('Unsupported interaction',{status:400});
    if(!context?.waitUntil)return new Response('Background execution unavailable',{status:503});
    context.waitUntil(finish(interaction).catch(()=>{ /* No token, body, code or author logs. */ }));
    return json({type:5,data:{flags:64}}); // Ephemeral defer before slow cloud I/O.
  };
}
