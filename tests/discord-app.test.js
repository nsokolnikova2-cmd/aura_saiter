const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {webcrypto}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const {JSDOM}=require('jsdom');
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
const discord=['111111111111111111','222222222222222222'];
async function database(){
  const db=new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    insert into auth.users values('${ids[0]}'),('${ids[1]}');`);
  await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
  await db.exec(fs.readFileSync('cloud/discord-app.sql','utf8'));
  return db;
}
async function as(db,role,uid,sql,args=[]){
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid||'']);
  await db.exec('set role '+role);
  try{return (await db.query(sql,args)).rows[0]?.p;}finally{await db.exec('reset role');}
}
const call=(db,id,interaction,action,value='')=>as(db,'service_role',null,'select public.voc_discord_action($1,$2,$3,$4) as p',[id,interaction,action,value]);

test('Discord actual SQL: private one-time codes, ownership, expiry, no escalation, ban checks, send ACK/dedup, unlink and idempotent install',async()=>{
  const db=await database();
  try {
    for(const [i,id] of ids.entries())await as(db,'authenticated',id,'select public.voc_me($1) as p',['Участник '+i]);
    const code=()=>as(db,'authenticated',ids[0],'select public.voc_discord_code() as p');
    await assert.rejects(as(db,'anon',null,'select public.voc_discord_code()'),/permission denied/);
    await assert.rejects(as(db,'authenticated',ids[0],"select public.voc_discord_action($1,$2,'send','spoof')",[discord[0],'333333333333333333']),/permission denied/);
    for(const table of ['discord_links','discord_codes','discord_receipts'])await assert.rejects(as(db,'authenticated',ids[0],'select * from voc_private.'+table),/permission denied/);
    const old=await code(), fresh=await code();assert.notEqual(old.code,fresh.code);assert.equal(fresh.expiresIn,600);
    assert.ok(!JSON.stringify((await db.query('select * from voc_private.discord_codes')).rows).includes(fresh.code));
    await assert.rejects(call(db,discord[0],'333333333333333333','link',old.code),/INVALID_DISCORD_CODE/);
    await db.exec("update voc_private.discord_codes set expires_at=now()-interval '1 second'");
    await assert.rejects(call(db,discord[0],'333333333333333333','link',fresh.code),/INVALID_DISCORD_CODE/);
    const active=await code();
    assert.equal((await call(db,discord[0],'333333333333333333','link',active.code)).ok,true);
    assert.equal((await call(db,discord[0],'333333333333333333','link',active.code)).ok,true,'Discord replay is idempotent');
    await assert.rejects(call(db,discord[1],'444444444444444444','link',active.code),/INVALID_DISCORD_CODE/);
    await assert.rejects(code(),/DISCORD_ALREADY_LINKED/);
    const other=await as(db,'authenticated',ids[1],'select public.voc_discord_code() as p');
    await assert.rejects(call(db,discord[0],'444444444444444444','link',other.code),/DISCORD_ALREADY_LINKED/);
    await assert.rejects(call(db,discord[1],'555555555555555555','send','Не привязан'),/DISCORD_LINK_REQUIRED/);
    const sent=await call(db,discord[0],'666666666666666666','send','Из Discord');assert.equal(sent.ok,true);
    await call(db,discord[0],'666666666666666666','send','Не должно заменить');
    const snapshot=await as(db,'anon',null,'select public.voc_snapshot() as p');assert.equal(snapshot.chat.length,1);
    assert.equal(snapshot.chat[0].text,'Из Discord');assert.equal(snapshot.chat[0].accountKey,ids[0]);assert.equal(snapshot.chat[0].isEditor,false);
    assert.equal((await db.query("select current_setting('request.jwt.claim.sub',true) as id")).rows[0].id,'');
    await assert.rejects(call(db,discord[0],'777777777777777777','send','Слишком часто'),/DISCORD_RATE_LIMIT/);
    await assert.rejects(call(db,discord[0],'777777777777777777','state_commit','{}'),/UNSUPPORTED_EVENT/);
    await db.exec("update voc_private.discord_links set last_sent_at=null");
    await db.query('update public.voc_room set state=$1::jsonb',[JSON.stringify({bannedUsers:{['acc:'+ids[0]]:true}})]);
    await assert.rejects(call(db,discord[0],'777777777777777777','send','Запрещённое'),/BANNED/);
    assert.equal((await db.query("select current_setting('request.jwt.claim.sub',true) as id")).rows[0].id,'');
    await as(db,'authenticated',ids[0],'select public.voc_discord_unlink() as p');
    await assert.rejects(call(db,discord[0],'888888888888888888','send','После отвязки'),/DISCORD_LINK_REQUIRED/);
    const next=await code();await call(db,discord[0],'888888888888888888','link',next.code);
    await db.exec(fs.readFileSync('cloud/discord-app.sql','utf8'));
    assert.equal((await db.query('select count(*)::int as n from voc_private.discord_links')).rows[0].n,1);
  } finally {await db.close();}
});

test('Signed Discord handler + SQL: signature/timestamp/app/guild guards, deferred private replies, cloud chat, news and failed codes',async()=>{
  const {createHandler,commands}=await import('../supabase/functions/discord-interactions/handler.mjs');
  const db=await database(),tasks=[],replies=[],requests=[];
  const pair=await webcrypto.subtle.generateKey('Ed25519',true,['sign','verify']);
  const publicKey=Buffer.from(await webcrypto.subtle.exportKey('raw',pair.publicKey)).toString('hex');
  const now=Date.now();
  const config={publicKey,applicationId:'999999999999999999',guildId:'888888888888888888',supabaseUrl:'https://project.supabase.co',anonKey:'anon',serviceKey:'service',siteUrl:'https://example.test/portal/'};
  let serial=0;
  const network=async(url,options)=>{
    requests.push({url,options});
    if(url.startsWith('https://discord.com/api/v10/webhooks/')){replies.push(JSON.parse(options.body));return new Response('{}');}
    const body=JSON.parse(options.body);let result;
    try {
      if(url.endsWith('voc_snapshot'))result=await as(db,'anon',null,'select public.voc_snapshot() as p');
      else if(url.endsWith('voc_discord_action')){assert.equal(options.headers.apikey,'service');result=await call(db,body.p_discord_id,body.p_interaction_id,body.p_action,body.p_value);}
      else throw Error('unexpected URL');
      return new Response(JSON.stringify(result));
    }catch(error){return new Response(JSON.stringify({message:error.message}),{status:400});}
  };
  const handler=createHandler(config,{fetch:network,now:()=>now,crypto:webcrypto});
  async function signed(body,stamp=String(Math.floor(now/1000)),mutate=false){
    const raw=JSON.stringify(body), signature=Buffer.from(await webcrypto.subtle.sign('Ed25519',pair.privateKey,Buffer.from(stamp+raw))).toString('hex');
    return handler(new Request('https://edge.test/',{method:'POST',headers:{'x-signature-timestamp':stamp,'x-signature-ed25519':signature},body:mutate?raw+' ':raw}),{waitUntil:task=>tasks.push(task)});
  }
  async function command(name,options=[]){
    const response=await signed({type:2,application_id:config.applicationId,guild_id:config.guildId,id:String(700000000000000000n+BigInt(++serial)),token:'safe_test_token',member:{user:{id:discord[0]}},data:{name:'holonet',options:[{type:1,name,options}]}});
    assert.deepEqual(await response.json(),{type:5,data:{flags:64}});
    await Promise.all(tasks.splice(0));return replies.at(-1);
  }
  try {
    await as(db,'authenticated',ids[0],"select public.voc_me('Автор') as p");
    const state=structuredClone(require('../state.json'));state.articles['post-1'].title='@everyone [фишинг](https://evil.invalid)';
    await db.query('update public.voc_room set state=$1::jsonb',[JSON.stringify(state)]);
    assert.deepEqual(await (await signed({type:1,application_id:config.applicationId})).json(),{type:1});
    assert.equal((await signed({type:1,application_id:config.applicationId},undefined,true)).status,401);
    assert.equal((await signed({type:1,application_id:config.applicationId},String(Math.floor(now/1000)-301))).status,401);
    assert.equal((await signed({type:1,application_id:'000000000000000000'})).status,403);
    assert.equal((await (await signed({type:2,application_id:config.applicationId,guild_id:'777777777777777777'})).json()).data.flags,64);
    assert.equal(requests.length,0,'invalid requests never call the cloud');
    assert.match((await command('send',[{name:'text',value:'Без привязки'}])).content,/Сначала привяжите/);
    assert.match((await command('link',[{name:'code',value:'a'.repeat(32)}])).content,/Код неверный/);
    const code=await as(db,'authenticated',ids[0],'select public.voc_discord_code() as p');
    assert.match((await command('link',[{name:'code',value:code.code}])).content,/Аккаунт привязан/);
    assert.match((await command('send',[{name:'text',value:'Привет общему чату'}])).content,/подтверждено облаком/);
    await as(db,'authenticated',ids[0],'select public.voc_apply($1::jsonb) as p',[JSON.stringify({type:'chat_msg',msgId:'from-site',message:{id:'from-site',text:'Ответ с сайта'}})]);
    const commonChat=await command('chat');assert.match(commonChat.content,/Привет общему чату/);assert.match(commonChat.content,/Ответ с сайта/);
    const news=await command('news');assert.ok(!news.content.includes('@everyone'));assert.match(news.content,/https:\/\/example.test\/portal\/\?post=/);
    assert.match((await command('sections')).content,/army/);
    assert.match((await command('post',[{name:'id',value:'post-1'}])).content,/＠everyone/);
    for(const reply of replies)assert.deepEqual(reply.allowed_mentions,{parse:[]});
    assert.equal(commands[0].options.find(x=>x.name==='send').options[0].max_length,800);
    assert.ok(!JSON.stringify(replies).includes('service'));
  } finally {await db.close();}
});

test('Activity bundle is inert on the ordinary site; SDK and cloud mapping included only for embedded launch',()=>{
  const html=fs.readFileSync('index.html','utf8'),js=fs.readFileSync('vendor/discord-activity.js','utf8');
  const dom=new JSDOM(html,{url:'https://site.test/',runScripts:'outside-only'});
  try {
    const before=dom.window.fetch;
    dom.window.eval(js);
    assert.equal(dom.window.fetch,before);assert.equal(dom.window.VocDiscordActivity,undefined);
    assert.equal(dom.window.document.getElementById('discordActivityStatus').hidden,true);
  }finally{dom.window.close();}
  const embedded=new JSDOM(html,{url:'https://site.test/?frame_id=frame',runScripts:'outside-only'});
  try {
    embedded.window.eval(js);
    assert.match(embedded.window.document.getElementById('discordActivityStatus').textContent,/ещё не настроена/);
    assert.equal(embedded.window.VocDiscordActivity,undefined);
  }finally{embedded.window.close();}
  const source=fs.readFileSync('scripts/discord-activity-entry.mjs','utf8');
  assert.match(source,/patchUrlMappings/);assert.match(source,/sdk.ready\(\)/);
  assert.ok(!fs.readFileSync('discord-config.js','utf8').match(/sb_secret_|https:\/\/discord.com\/api\/webhooks\//));
});


test('Activity SDK input guard bounds collection/depth/strings before Zod validation',()=>{
  const bounded=require('../vendor/discord-message-guard');
  assert.equal(bounded([1,{cmd:'DISPATCH',evt:'READY',data:{v:1,config:{api_endpoint:'//discord.com',environment:'production'}}}]),true);
  assert.equal(bounded([1,{items:Array(100000).fill('bad')}]),false);
  assert.equal(bounded([1,{text:'a'.repeat(65537)}]),false);
  let deep={};for(let i=0;i<30;i++)deep={child:deep};assert.equal(bounded(deep),false);
  const cyclic={};cyclic.self=cyclic;assert.equal(bounded(cyclic),false);
  assert.equal(bounded(new Uint8Array(100)),false);
});

test('Activity SDK mocked parent READY and proxy mapping: Supabase HTTPS/WS stay same-origin; no console forwarding',async()=>{
  const dom=new JSDOM(fs.readFileSync('index.html','utf8'),{url:'https://999999999999999999.discordsays.com/?frame_id=frame&instance_id=instance&platform=desktop',referrer:'https://discord.com/',runScripts:'outside-only'});
  try {
    const w=dom.window,requests=[];
    w.Request=Request;
    w.WebSocket=class {constructor(url){this.url=String(url);}};
    w.fetch=async(url)=>{requests.push(String(url));return new Response('{}');};
    w.VOC_DISCORD_CONFIG={applicationId:'999999999999999999'};
    w.VOC_SYNC_CONFIG={supabase:{url:'https://project.supabase.co'}};
    w.eval(fs.readFileSync('vendor/discord-activity.js','utf8'));
    assert.ok(w.VocDiscordActivity?.sdk,'SDK is constructed for configured embedded launch');
    const log=w.console.log;
    await w.fetch('https://project.supabase.co/rest/v1/rpc/voc_snapshot');
    assert.equal(requests[0],'https://999999999999999999.discordsays.com/.proxy/cloud/rest/v1/rpc/voc_snapshot');
    assert.equal(new w.WebSocket('wss://project.supabase.co/realtime/v1/websocket').url,'wss://999999999999999999.discordsays.com/.proxy/cloud/realtime/v1/websocket');
    // The SDK's own schema parses this parent event. No real Discord network involved.
    w.eval(`window.dispatchEvent(new MessageEvent('message',{origin:'https://discord.com',data:[1,{cmd:'DISPATCH',evt:'READY',nonce:null,data:{v:1,config:{api_endpoint:'https://discord.com/api',environment:'production'}}}]}));`);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(w.VocDiscordActivity.sdk.isReady,true);
    assert.match(w.document.getElementById('discordActivityStatus').textContent,/Голонет внутри Discord/);
    assert.equal(w.console.log,log);
  }finally{dom.window.close();}
});


test('Public Discord configuration preserves the owner application snowflake as an exact string',()=>{
  const vm=require('node:vm'),context={window:{}};
  vm.runInNewContext(fs.readFileSync('discord-config.js','utf8'),context);
  assert.equal(context.window.VOC_DISCORD_CONFIG.applicationId,'1578512413030875296');
  assert.equal(typeof context.window.VOC_DISCORD_CONFIG.applicationId,'string');
  assert.equal(new URL(context.window.VOC_DISCORD_CONFIG.siteUrl).protocol,'https:');
  assert.deepEqual(Object.keys(context.window.VOC_DISCORD_CONFIG).sort(),['applicationId','siteUrl']);
  const html=fs.readFileSync('index.html','utf8');
  assert.ok(html.indexOf('src="discord-config.js?')<html.indexOf('src="vendor/discord-activity.js?'));
});
