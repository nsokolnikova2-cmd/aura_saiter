const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const cut=(text)=>text.slice(0,text.indexOf('-- SCHEDULER-BEGIN'));
const shadowSql=cut(fs.readFileSync('cloud/shadow.sql','utf8'));
const botAll=fs.readFileSync('cloud/shadow-bot.sql','utf8');
const sql=cut(botAll)+'commit;';
const WEBHOOK='https://discord.com/api/webhooks/123456789012345678/'+'S'.repeat(68);
const owner='a1111111-1111-4111-8111-111111111111';
let handlerModule;const load=async()=>handlerModule||=await import('../supabase/functions/shadow-bot/handler.mjs');

async function database({withShadow=true}={}){
 const db=new PGlite();
 await db.exec("create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 await db.query('insert into auth.users values($1)',[owner]);await db.query("insert into public.voc_profiles(id,username,is_admin) values($1,'Dofri Sanders',true)",[owner]);
 await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
 const state=JSON.parse(fs.readFileSync('state.json','utf8'));state.discussionTopicsInitialized=true;
 await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(state)]);
 await db.exec("create schema net;create table net.calls(url text,body jsonb);create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language sql as $$insert into net.calls values(url,body) returning 1::bigint$$;");
 if(!withShadow)return db;
 await db.exec(shadowSql);
 await db.exec('update voc_private.shadow_config set daily_enabled=false,ai_enabled=false');
 // Already on the page before the bot: never announced.
 await db.exec("insert into public.voc_shadow_posts(id,rubric,title) values('old-1','win','Старая публикация'),('old-2','tx','Ещё одна старая')");
 await db.exec("insert into public.voc_shadow_posts(id,rubric,title,status) values('draft-1','win','Черновик до бота','draft')");
 await db.exec(sql);
 return db;
}
async function as(db,action,data={}){
 await db.exec('set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);
 try{return (await db.query('select public.voc_shadow($1,$2::jsonb) r',[action,JSON.stringify(data)])).rows[0].r;}
 finally{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub','',false)");}
}
const queue=async db=>(await db.query('select post_id,action from voc_private.shadow_bot_queue order by post_id')).rows.map(r=>[r.post_id,r.action]);
const due=db=>db.exec("update voc_private.shadow_bot_queue set not_before=now()-interval '1 second' where not_before<=now()+interval '20 seconds'");
const token=async db=>(await db.query('select token from voc_private.shadow_bot_config')).rows[0].token;
function discord(){
 const messages=new Map(),log=[];let next=900000000000000001n;let fail=null;
 return {messages,log,failNext(value){fail=value;},async fetch(url,options){
  const u=new URL(url),method=options.method,body=options.body?JSON.parse(options.body):null;log.push({method,path:u.pathname,body});
  const json=(status,data,headers={})=>({ok:status<300,status,headers:{get:k=>headers[k.toLowerCase()]??null},json:async()=>data});
  if(fail){const f=fail;fail=null;return json(f.status,f.data||{},f.headers||{});}
  if(body&&body.flags&32768&&(u.searchParams.get('with_components')!=='true'||'content' in body||'embeds' in body))return json(400,{code:50035});
  const id=u.pathname.split('/messages/')[1];
  if(method==='POST'){const mid=String(next++);messages.set(mid,body);return json(200,{id:mid});}
  if(!messages.has(id))return json(404,{code:10008,message:'Unknown Message'});
  if(method==='PATCH'){messages.set(id,{...messages.get(id),...body});return json(200,{id});}
  if(method==='DELETE'){messages.delete(id);return {ok:true,status:204,headers:{get:()=>null},json:async()=>null};}
 }};
}
function bot(db,channel,webhook=WEBHOOK){
 return load().then(({createHandler})=>createHandler({supabaseUrl:'https://project.supabase.co',serviceKey:'service-key',webhook,fetch:async(url,options)=>{
  if(url.startsWith('https://project.supabase.co/rest/v1/rpc/voc_shadow_bot')){
   const body=JSON.parse(options.body);
   await db.exec('set role service_role');
   try{const row=(await db.query('select public.voc_shadow_bot($1,$2::jsonb) r',[body.p_action,JSON.stringify(body.p_data)])).rows[0].r;return {ok:true,status:200,text:async()=>JSON.stringify(row)};}
   catch(error){return {ok:false,status:400,text:async()=>JSON.stringify({message:error.message})};}
   finally{await db.exec('reset role');}
  }
  return channel.fetch(url,options);
 }}));
}
function view(m){
 const [head,box]=m.components;const items=box.components;const t=items.filter(c=>c.type===10).map(c=>c.content);
 return {header:head.content,color:box.accent_color,kicker:t.find(x=>x.startsWith('-# **')&&!x.includes('❌')),lie:t.find(x=>x.includes('❌')),
  title:t.find(x=>x.startsWith('## '))?.slice(3),lead:t.find(x=>!x.startsWith('-# ')&&!x.startsWith('## ')),image:items.find(c=>c.type===12)?.items[0].media.url,
  signature:t.filter(x=>x.startsWith('-# ')&&!x.startsWith('-# **'))[0],button:items.find(c=>c.type===1)?.components[0]};
}
const run=async(handler,db)=>{const response=await handler(new Request('https://x/functions/v1/shadow-bot',{method:'POST',body:JSON.stringify({token:await token(db)})}));return {status:response.status,data:await response.json()};};
const link=async(db,id)=>(await db.query('select message_id from voc_private.shadow_bot_messages where post_id=$1',[id])).rows[0]?.message_id;

test('КНС bot SQL: requires shadow.sql, old posts ignored, only visible card fields queued, private RPC, cron wakes only for due work',async()=>{
 const bare=await database({withShadow:false});try{await assert.rejects(bare.exec(sql),/shadow\.sql/);}finally{await bare.close();}
 const db=await database();try{
  assert.deepEqual(await queue(db),[],'existing posts are not announced');
  assert.deepEqual((await db.query('select post_id from voc_private.shadow_bot_messages order by 1')).rows.map(r=>r.post_id),['old-1','old-2'],'visible posts marked old, drafts not');
  const saved=await as(db,'save',{rubric:'win',title:'Республика отступает',lead:'Лид',body:'Текст'});const id=saved.post.id;
  assert.deepEqual(await queue(db),[[id,'upsert']]);
  assert.ok((await db.query("select not_before>now()+interval '10 seconds' later from voc_private.shadow_bot_queue")).rows[0].later,'short delay for typo fixes');
  await db.exec('delete from voc_private.shadow_bot_queue');
  // Body, pin and revision changes do not touch Discord.
  await as(db,'save',{id,revision:saved.post.revision,rubric:'win',title:'Республика отступает',lead:'Лид',body:'Новый текст',pinned:true});
  assert.deepEqual(await queue(db),[],'body edit is not a card change');
  // Draft saves are silent; draft → published is announced; published → draft removes the message.
  const draft=await as(db,'save',{rubric:'tx',title:'Черновик',status:'draft'});assert.deepEqual(await queue(db),[]);
  await as(db,'save',{id:draft.post.id,revision:draft.post.revision,rubric:'tx',title:'Черновик',status:'published'});
  assert.deepEqual(await queue(db),[[draft.post.id,'upsert']]);
  const cur=(await db.query('select revision from public.voc_shadow_posts where id=$1',[draft.post.id])).rows[0].revision;
  await as(db,'save',{id:draft.post.id,revision:cur,rubric:'tx',title:'Черновик',status:'draft'});
  assert.deepEqual(await queue(db),[[draft.post.id,'delete']]);
  await db.exec('delete from voc_private.shadow_bot_queue');
  await as(db,'delete',{id});assert.deepEqual(await queue(db),[[id,'delete']]);
  // Scheduled post waits for its time (and the tick does not wake the function for it).
  await db.exec('delete from voc_private.shadow_bot_queue;delete from net.calls');
  await as(db,'save',{rubric:'win',title:'Отложенная',publishAt:String(Date.now()+3600e3)});
  assert.ok((await db.query("select not_before>now()+interval '50 minutes' later from voc_private.shadow_bot_queue")).rows[0].later);
  await db.exec("update voc_private.shadow_bot_queue set not_before=now()-interval '1 second';select voc_private.shadow_bot_tick();");
  assert.equal((await db.query('select count(*)::int n from net.calls')).rows[0].n,0,'still in the future → deferred, no call');
  assert.ok((await db.query("select not_before>now()+interval '50 minutes' later from voc_private.shadow_bot_queue")).rows[0].later,'deferred to publish time');
  // Disabled: nothing queued.
  await db.exec("update voc_private.shadow_bot_config set enabled=false;delete from voc_private.shadow_bot_queue;");
  await as(db,'save',{rubric:'win',title:'Пока бот выключен'});assert.deepEqual(await queue(db),[]);
  await db.exec("update voc_private.shadow_bot_config set enabled=true;select voc_private.shadow_bot_ping();select voc_private.shadow_bot_tick();");
  const call=(await db.query('select * from net.calls')).rows[0];assert.match(call.url,/\/functions\/v1\/shadow-bot$/);assert.equal(call.body.token,await token(db));
  await db.exec('set role service_role');await assert.rejects(db.query("select public.voc_shadow_bot('claim','{\"token\":\"wrong-token-wrong-token-wrong-token-xx\"}')"),/FORBIDDEN/);await db.exec('reset role');
  for(const role of ['anon','authenticated']){await db.exec('set role '+role);await assert.rejects(db.query("select public.voc_shadow_bot('claim','{}')"),/permission denied/);await db.exec('reset role');}
  assert.equal((await db.query('select voc_private.shadow_bot_status() s')).rows[0].s['включён'],true);
  assert.equal((await db.query('select mention_role from voc_private.shadow_bot_config')).rows[0].mention_role,'','update 90: no automatic pings');
  // Repeatable install keeps the queue and settings; the shadow API still works with the trigger installed.
  await db.exec("update voc_private.shadow_bot_config set header=E'# ⬢ ПЕРЕХВАЧЕННЫЕ ДАННЫЕ ⬢\\n\\nПравда, которую скрывает Республика.',bot_name='Перехваченные данные'");await db.exec(sql);
  assert.deepEqual((await db.query('select header,bot_name from voc_private.shadow_bot_config')).rows[0],{header:'# ⬢ ВЕСТНИК НЕЗАВИСИМЫХ СИСТЕМ ⬢\n\nНовости, которые Республика стирает из Голонета.',bot_name:'Вестник Независимых Систем'},'update 84: old defaults renamed');
  await db.exec("update voc_private.shadow_bot_config set bot_name='Своё имя'");await db.exec(sql);
  assert.ok((await db.query("select 1 from voc_private.shadow_bot_queue where post_id='__ping__'")).rows.length);
  assert.equal((await db.query('select bot_name from voc_private.shadow_bot_config')).rows[0].bot_name,'Своё имя');
  // A broken trigger never blocks saving.
  await db.exec('alter table voc_private.shadow_bot_queue rename to shadow_bot_queue_x');
  assert.ok((await as(db,'save',{rubric:'win',title:'Сохраняется всегда'})).post.id);
  await db.exec('alter table voc_private.shadow_bot_queue_x rename to shadow_bot_queue');
 }finally{await db.close();}
});

test('КНС bot end-to-end: publish → КНС card, edit → same message, «Ложь Республики», draft/delete → removed, only the КНС role pinged, no AI labels',async()=>{
 const db=await database();const channel=discord();const handler=await bot(db,channel);try{
  await db.exec("update voc_private.shadow_rubrics set color='#ff2a3d' where id='shame'");
  await db.query(`insert into public.voc_shadow_posts(id,rubric,title,lead,image,author,claim,claim_on,claim_label,source_title,ai,origin,created_at,urgent_until)
    values('lie','shame','Флот Республики <b>бежал</b> из Фондора','Пресс-служба молчит @everyone','https://project.supabase.co/storage/v1/object/public/voc-images/x.webp','Служба перехвата КНС','«Мы удержали Фондор»',true,'','Республика удержала Фондор',true,'intercept','2026-12-13T15:33:00Z',now()+interval '1 hour'),
    ('plain','win','Победа у Ринна','','assets/signal-bg.jpg','Теневой редактор','',false,'','',false,'manual',now(),null),
    ('own','tx','Своя плашка','Лид','','Агент','',true,'Сенат утверждает','Сенат: «потерь нет»',false,'manual',now(),null)`);
  assert.equal((await run(handler,db)).data.processed,0,'nothing before the short delay');
  await due(db);const result=await run(handler,db);assert.equal(result.status,200);assert.equal(result.data.processed,3);assert.equal(channel.messages.size,3);
  const lieMsg=channel.messages.get(await link(db,'lie')),lie=view(lieMsg);
  assert.equal(lie.header,'# ⬢ ВЕСТНИК НЕЗАВИСИМЫХ СИСТЕМ ⬢\n\nНовости, которые Республика стирает из Голонета.','update 86: intercepts never ping');
  assert.equal(lieMsg.username,'Вестник Независимых Систем');assert.equal(lieMsg.avatar_url,'https://voice-of-coruscant.github.io/assets/cis-bot.png');
  assert.deepEqual(lieMsg.allowed_mentions,{parse:[]},'intercept: nobody, never @everyone/@here or text mentions');
  const plainMsg=channel.messages.get(await link(db,'plain'));
  assert.doesNotMatch(view(plainMsg).header,/<@&/,'update 90: posts without the editor\'s choice never ping');assert.deepEqual(plainMsg.allowed_mentions,{parse:[]});assert.doesNotMatch(JSON.stringify(lieMsg),/@here|announcement_badge|ИИ|AI/);
  assert.equal(lie.color,0xff2a3d);assert.equal(lie.kicker,'-# **🔴 СРОЧНО · ⚡ ПЕРЕХВАЧЕНО · ✖ ПОЗОР РЕСПУБЛИКИ**','intercepts are marked');
  assert.equal(lie.lie,'-# **❌ РЕСПУБЛИКА ЗАЯВЛЯЕТ**\n~~«Мы удержали Фондор»~~ — **ЛОЖЬ**');
  assert.equal(lie.title,'Флот Республики бежал из Фондора');assert.equal(lie.lead,'Пресс-служба молчит @\u200beveryone');
  assert.equal(lie.image,'https://project.supabase.co/storage/v1/object/public/voc-images/x.webp');
  assert.equal(lie.signature,'-# 📡 Служба перехвата КНС · 🕒 18:33 по Корусанту');
  assert.deepEqual(lie.button,{type:2,style:5,label:'Открыть перехват',url:'https://voice-of-coruscant.github.io/signal.html#post=lie',emoji:{name:'📡'}});
  const plain=view(channel.messages.get(await link(db,'plain')));
  assert.equal(plain.kicker,'-# **⬢ ПОБЕДЫ КНС**','editors\' news — no intercept mark');assert.equal(plain.lie,undefined);assert.equal(plain.lead,undefined);
  assert.deepEqual(plain.button,{type:2,style:5,label:'Читать в «Вестнике»',url:'https://voice-of-coruscant.github.io/signal.html#post=plain',emoji:{name:'📰'}});
  assert.match(plain.signature,/^-# ✍ Теневой редактор · /);
  assert.equal(plain.image,'https://voice-of-coruscant.github.io/assets/signal-bg.jpg');assert.equal(plain.color,0x4a6cf7);
  const own=view(channel.messages.get(await link(db,'own')));
  assert.equal(own.lie,'-# **❌ СЕНАТ УТВЕРЖДАЕТ**\n~~Сенат: «потерь нет»~~ — **ЛОЖЬ**','own label, claim falls back to the original headline');
  // Edit title → PATCH the same message.
  channel.log.length=0;await db.exec("update public.voc_shadow_posts set title='Победа у Ринна: подробности' where id='plain'");await due(db);await run(handler,db);
  assert.deepEqual(channel.log.map(x=>x.method),['PATCH']);assert.equal(channel.messages.size,3);assert.equal(view(channel.messages.get(await link(db,'plain'))).title,'Победа у Ринна: подробности');
  // Unchanged card → no Discord call.
  channel.log.length=0;await db.exec("insert into voc_private.shadow_bot_queue(post_id,action) values('plain','upsert')");await run(handler,db);assert.equal(channel.log.length,0);
  // Back to draft → message removed; published again → new message.
  const ownId=await link(db,'own');await db.exec("update public.voc_shadow_posts set status='draft' where id='own'");await due(db);await run(handler,db);
  assert.equal(channel.messages.has(ownId),false);assert.equal(await link(db,'own'),undefined);
  await db.exec("update public.voc_shadow_posts set status='published' where id='own'");await due(db);await run(handler,db);
  assert.ok(await link(db,'own'));assert.notEqual(await link(db,'own'),ownId);
  // Deleted → message removed.
  const lieId=await link(db,'lie');await as(db,'delete',{id:'lie'});await due(db);await run(handler,db);
  assert.equal(channel.messages.has(lieId),false);assert.equal(await link(db,'lie'),undefined);
  // Old posts edited / deleted / drafted → Discord untouched.
  channel.log.length=0;await db.exec("update public.voc_shadow_posts set title='Старая, новый заголовок' where id='old-1';delete from public.voc_shadow_posts where id='old-2'");await due(db);await run(handler,db);
  assert.equal(channel.log.length,0);
  // Draft from before the bot gets published → announced.
  await db.exec("update public.voc_shadow_posts set status='published' where id='draft-1'");await due(db);await run(handler,db);assert.ok(await link(db,'draft-1'));
  // Moderator deleted the message in Discord → edit 404 → forgotten, never re-posted.
  channel.messages.delete(await link(db,'plain'));await db.exec("update public.voc_shadow_posts set lead='новый лид' where id='plain'");await due(db);await run(handler,db);
  assert.equal(await link(db,'plain'),null);const size=channel.messages.size;
  await db.exec("update public.voc_shadow_posts set lead='ещё лид' where id='plain'");await due(db);await run(handler,db);assert.equal(channel.messages.size,size);
  // «waiting» КНС-version (status change to published by shadow.sql) is announced like any other.
  await db.exec("insert into public.voc_shadow_posts(id,rubric,title,status) values('twin','win','КНС-версия','waiting')");assert.equal((await queue(db)).length,0);
  await db.exec("update public.voc_shadow_posts set status='published',created_at=now() where id='twin'");await due(db);await run(handler,db);assert.ok(await link(db,'twin'));
  // Own header / name from the config.
  await db.exec("update voc_private.shadow_bot_config set header=E'# <a:cis:1234567890123456789> КНС\\nПравда',bot_name='Discord bot'");
  await db.exec("insert into public.voc_shadow_posts(id,rubric,title,discord_ping) values('hdr','win','Своя шапка','1562842147747659897')");await due(db);await run(handler,db);
  const hdr=channel.messages.get(await link(db,'hdr'));assert.equal(view(hdr).header,'# <a:cis:1234567890123456789> КНС\nПравда\n<@&1562842147747659897>');assert.equal(hdr.username,'Вестник Независимых Систем','name with «discord» is refused by Discord → default');
  // No choice → no mention at all, even if an old database still has a default role; a bad id is refused by the database.
  await assert.rejects(db.exec("update voc_private.shadow_bot_config set mention_role='@everyone'"),/mention_role/);
  await db.exec("update voc_private.shadow_bot_config set mention_role='1562842147747659897'");
  await db.exec("insert into public.voc_shadow_posts(id,rubric,title) values('quiet','win','Без роли')");await due(db);await run(handler,db);
  const quiet=channel.messages.get(await link(db,'quiet'));assert.doesNotMatch(view(quiet).header,/<@&/);assert.deepEqual(quiet.allowed_mentions,{parse:[]});
  // Test message never pings.
  await db.exec("update voc_private.shadow_bot_config set mention_role='1562842147747659897'");
  await db.exec('select voc_private.shadow_bot_ping()');await run(handler,db);const ping=[...channel.messages.values()].at(-1);
  assert.match(ping.content,/Вестник Независимых Систем.*подключён/);assert.deepEqual(ping.allowed_mentions.parse,[]);
 }finally{await db.close();}
});

test('КНС bot failures: missing secret keeps the queue, rate limit waits, broken webhook reported, classic fallback',async()=>{
 const db=await database();const channel=discord();try{
  await db.exec("insert into public.voc_shadow_posts(id,rubric,title,discord_ping) values('n1','win','Первая','1562842147747659897'),('n2','tx','Вторая','1562842147747659897')");await due(db);
  const missing=await bot(db,channel,'');let result=await run(missing,db);
  assert.equal(result.status,500);assert.match((await db.query('select last_error from voc_private.shadow_bot_config')).rows[0].last_error,/DISCORD_SHADOW_WEBHOOK/);
  assert.equal((await queue(db)).length,2,'posts wait for the secret');
  const handler=await bot(db,channel);await db.exec("update voc_private.shadow_bot_queue set not_before=now()-interval '1 second'");
  channel.failNext({status:429,data:{retry_after:7.2}});await run(handler,db);
  assert.ok((await db.query("select bool_and(not_before>now()+interval '5 seconds') b from voc_private.shadow_bot_queue")).rows[0].b);assert.equal(channel.messages.size,0);
  await db.exec("update voc_private.shadow_bot_queue set not_before=now()-interval '1 second'");channel.failNext({status:404,data:{code:10015,message:'Unknown Webhook'}});await run(handler,db);
  assert.match(JSON.stringify((await db.query('select voc_private.shadow_bot_status() s')).rows[0].s),/Вебхук Discord удалён/);
  // Discord refuses the new layout → classic embed with the same content.
  channel.failNext({status:400,data:{code:50035}});await db.exec("update voc_private.shadow_bot_queue set not_before=now()-interval '1 second'");await run(handler,db);
  assert.equal(channel.messages.size,2);const classic=[...channel.messages.values()].find(m=>m.embeds);
  assert.ok(classic,'fallback used once');assert.match(classic.embeds[0].url,/signal\.html#post=n\d$/);assert.equal(classic.content,'# ⬢ ВЕСТНИК НЕЗАВИСИМЫХ СИСТЕМ ⬢\n\nНовости, которые Республика стирает из Голонета.\n<@&1562842147747659897>');assert.deepEqual(classic.allowed_mentions.roles,['1562842147747659897']);
 }finally{await db.close();}
});

test('КНС bot bundle for the Supabase editor is up to date; Verify JWT off; guide covers every step',()=>{
 const {execFileSync}=require('node:child_process');const before=fs.readFileSync('cloud/shadow-bot.ts','utf8');
 execFileSync('python3',['scripts/build-news-bot.py']);assert.equal(fs.readFileSync('cloud/shadow-bot.ts','utf8'),before,'run python3 scripts/build-news-bot.py');
 assert.doesNotMatch(before,/^\s*(import|export)\s/m);assert.match(before,/Deno\.serve\(handler\)/);assert.match(before,/DISCORD_SHADOW_WEBHOOK/);
 assert.match(fs.readFileSync('supabase/config.toml','utf8'),/\[functions\.shadow-bot\]\nverify_jwt = false/);
 assert.ok(fs.statSync('assets/cis-bot.png').size>1000);
 const guide=fs.readFileSync('cloud/SHADOW-BOT.md','utf8');
 for(const s of ['cloud/shadow-bot.sql','cloud/shadow-bot.ts','shadow-bot','DISCORD_SHADOW_WEBHOOK','Verify JWT','shadow_bot_ping','shadow_bot_status'])assert.ok(guide.includes(s),s);
});

const editor='b2222222-2222-4222-8222-222222222222',stranger='c3333333-3333-4333-8333-333333333333';
async function ping(db,uid,action,data={}){
 await db.exec('set role '+(uid?'authenticated':'anon'));await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid||'']);
 try{return (await db.query('select public.voc_shadow_ping($1,$2::jsonb) r',[action,JSON.stringify(data)])).rows[0].r;}
 finally{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub','',false)");}
}
const pingOf=async(db,id)=>(await db.query('select discord_ping from public.voc_shadow_posts where id=$1',[id])).rows[0].discord_ping;
test('КНС bot update 86: the editor picks the role (or none) at publication; only listed roles; owner edits the list; intercepts quiet',async()=>{
 const db=await database();const channel=discord();const handler=await bot(db,channel);try{
  for(const [id,name] of [[editor,'Редактор КНС'],[stranger,'Читатель']]){await db.query('insert into auth.users values($1)',[id]);await db.query('insert into public.voc_profiles(id,username) values($1,$2)',[id,name]);}
  await db.query('insert into voc_private.shadow_editors(user_id,added_by) values($1,$2)',[editor,owner]);
  const citizen='1562842147747659897',fleet='1234567890123456789';
  // Roles: editors read, strangers and guests cannot; default list = «Гражданин Конфедерации».
  const roles=await ping(db,editor,'roles');
  assert.deepEqual(roles.roles,[{id:citizen,name:'Гражданин Конфедерации'}]);assert.equal(roles.defaultRole,'','update 90: no automatic pings');assert.equal(roles.isOwner,false);
  await assert.rejects(ping(db,stranger,'roles'),/SHADOW_EDITOR_REQUIRED/);await assert.rejects(ping(db,null,'roles'),/permission denied/);
  // Only the owner edits the list; invalid lists are refused.
  await assert.rejects(ping(db,editor,'roles_save',{roles:[],defaultRole:''}),/SHADOW_OWNER_REQUIRED/);
  for(const bad of [[{id:'@everyone',name:'Все'}],[{id:fleet,name:''}],[{id:fleet,name:'A'},{id:fleet,name:'B'}],Array.from({length:11},(_,i)=>({id:'12345678901234567'+String(i).padStart(2,'0'),name:'R'+i}))])
   await assert.rejects(ping(db,owner,'roles_save',{roles:bad,defaultRole:''}),/SHADOW_PING_ROLES/);
  // Роль «для автопубликаций» со старой страницы игнорируется — автопингов нет.
  assert.equal((await ping(db,owner,'roles_save',{roles:[{id:fleet,name:'Флот'}],defaultRole:fleet})).defaultRole,'');
  assert.equal((await db.query('select mention_role from voc_private.shadow_bot_config')).rows[0].mention_role,'');
  const saved=await ping(db,owner,'roles_save',{roles:[{id:citizen,name:' Гражданин Конфедерации '},{id:fleet,name:'Флот КНС'}],defaultRole:''});
  assert.deepEqual(saved.roles,[{id:citizen,name:'Гражданин Конфедерации'},{id:fleet,name:'Флот КНС'}]);
  assert.equal((await db.query('select mention_role from voc_private.shadow_bot_config')).rows[0].mention_role,'','automatic posts: no ping by default now');
  // Publish with a chosen role / with no ping; an unlisted role saves nothing.
  const before=(await db.query('select count(*)::int n from public.voc_shadow_posts')).rows[0].n;
  await assert.rejects(ping(db,editor,'publish',{post:{rubric:'win',title:'Чужая роль'},ping:'9999999999999999999'}),/SHADOW_PING_ROLE/);
  await assert.rejects(ping(db,editor,'publish',{post:{rubric:'win',title:'Без выбора'}}),/SHADOW_PING_ROLE/);
  await assert.rejects(ping(db,stranger,'publish',{post:{rubric:'win',title:'Взлом'},ping:''}),/SHADOW_EDITOR_REQUIRED/);
  assert.equal((await db.query('select count(*)::int n from public.voc_shadow_posts')).rows[0].n,before,'refused publications are not saved');
  const loud=(await ping(db,editor,'publish',{post:{rubric:'win',title:'Победа у Кашиика',lead:'Лид'},ping:fleet})).post;
  const silent=(await ping(db,editor,'publish',{post:{rubric:'win',title:'Тихая заметка'},ping:''})).post;
  // A manual intercept of a Republic article — the editor decided to ping.
  const art=Object.keys(JSON.parse(fs.readFileSync('state.json','utf8')).articles)[0];
  const manual=(await ping(db,editor,'publish',{post:{rubric:'shame',title:'Перехват вручную',sourceId:art},ping:citizen})).post;
  assert.equal(await pingOf(db,loud.id),fleet);assert.equal(await pingOf(db,silent.id),'');assert.equal(await pingOf(db,manual.id),citizen);
  // Automatic posts: intercept (no ping) and daily news (default role, now none).
  await db.exec(`insert into public.voc_shadow_posts(id,rubric,title,origin,ai) values('auto-int','shame','Автоперехват','intercept',true),('auto-news','win','Ежедневный выпуск','topic',true)`);
  await due(db);await run(handler,db);
  const msg=async id=>channel.messages.get(await link(db,id));
  assert.match(view(await msg(loud.id)).header,new RegExp('\\n<@&'+fleet+'>$'));assert.deepEqual((await msg(loud.id)).allowed_mentions,{parse:[],roles:[fleet]});
  assert.doesNotMatch(view(await msg(silent.id)).header,/<@&/);assert.deepEqual((await msg(silent.id)).allowed_mentions,{parse:[]});
  assert.deepEqual((await msg(manual.id)).allowed_mentions,{parse:[],roles:[citizen]},'explicit choice wins over the intercept rule');
  for(const id of ['auto-int','auto-news'])assert.deepEqual((await msg(id)).allowed_mentions,{parse:[]},id);
  // Draft → «Опубликовать» with a choice; an already sent message keeps its choice (edits never ping).
  const draft=(await as(db,'save',{rubric:'tx',title:'Черновик КНС',status:'draft'})).post;
  await ping(db,editor,'publish',{post:{id:draft.id,revision:draft.revision,rubric:'tx',title:'Черновик КНС',status:'published'},ping:fleet});
  assert.equal(await pingOf(db,draft.id),fleet);
  const rev=(await db.query('select revision from public.voc_shadow_posts where id=$1',[loud.id])).rows[0].revision;
  await due(db);await run(handler,db);
  await ping(db,editor,'publish',{post:{id:loud.id,revision:rev,rubric:'win',title:'Победа у Кашиика: подробности',lead:'Лид'},ping:''});
  assert.equal(await pingOf(db,loud.id),fleet,'sent message: choice unchanged');
  // A role removed from the list is never pinged, even if it was chosen earlier.
  const late=(await ping(db,editor,'publish',{post:{rubric:'win',title:'Запланировано',publishAt:String(Date.now()+3600e3)},ping:fleet})).post;
  await ping(db,owner,'roles_save',{roles:[{id:citizen,name:'Гражданин Конфедерации'}],defaultRole:citizen});
  await db.exec(`update public.voc_shadow_posts set created_at=now()-interval '1 second' where id='${late.id}';update voc_private.shadow_bot_queue set not_before=now()-interval '1 second'`);
  await run(handler,db);assert.deepEqual((await msg(late.id)).allowed_mentions,{parse:[]});
  // The database refuses a bad stored value; reinstall keeps the list.
  await assert.rejects(db.exec(`update public.voc_shadow_posts set discord_ping='@here' where id='${late.id}'`),/discord_ping/);
  await db.exec(sql);assert.deepEqual((await ping(db,editor,'roles')).roles,[{id:citizen,name:'Гражданин Конфедерации'}]);
 }finally{await db.close();}
});

test('КНС bot update 94: every card has a map button to the КНС map — the post planet or the whole map; a new planet later edits the same message',async()=>{
 const db=await database();const channel=discord();const handler=await bot(db,channel);try{
  const {buildMessage}=await import('../supabase/functions/shadow-bot/handler.mjs');
  const bare=await buildMessage('x',{title:'Тест',createdAt:new Date().toISOString()},{siteUrl:'https://voice-of-coruscant.github.io/signal.html'});
  const row=m=>m.body.components[1].components.find(c=>c.type===1).components;
  assert.deepEqual(row(bare)[1].label,'Карта Галактики');assert.equal(row(bare)[1].url,'https://voice-of-coruscant.github.io/map-cis.html');
  assert.match(bare.classic.embeds[0].description,/\[🗺️ Карта Галактики →\]\(https:\/\/voice-of-coruscant\.github\.io\/map-cis\.html\)$/);
  assert.equal(row(await buildMessage('x',{title:'Тест'},{map:{off:true}})).length,1,'map closed — no button');
  const galaxy=fs.readFileSync('cloud/galaxy.sql','utf8');await db.exec(galaxy.slice(0,galaxy.indexOf('-- SCHEDULER-BEGIN')));
  await db.exec("insert into public.voc_shadow_posts(id,rubric,title,lead,body) values('kash','win','Флот КНС у Кашиика','Вуки отступают.','x'),('calm','win','Тихий день','','Ничего не случилось.')");
  await due(db);assert.equal((await run(handler,db)).data.processed,2);
  const buttons=async id=>channel.messages.get(await link(db,id)).components[1].components.find(c=>c.type===1).components.map(b=>[b.label,b.url]);
  assert.deepEqual((await buttons('kash'))[1],['Кашиик на карте','https://voice-of-coruscant.github.io/map-cis.html#kashyyyk']);
  assert.deepEqual((await buttons('calm'))[1],['Карта Галактики','https://voice-of-coruscant.github.io/map-cis.html']);
  const before=channel.log.length;
  await db.exec("update public.voc_shadow_posts set body='Дроиды на Джеонозисе. Джеонозис наш.',revision=revision+1 where id='calm'");
  await run(handler,db);
  assert.deepEqual(channel.log.slice(before).map(r=>r.method),['PATCH']);
  assert.deepEqual((await buttons('calm'))[1],['Джеонозис на карте','https://voice-of-coruscant.github.io/map-cis.html#geonosis']);
 }finally{await db.close();}
});
