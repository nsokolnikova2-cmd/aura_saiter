const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];
const EVENT='44444444-4444-4444-8444-444444444444';
async function as(db,uid,query,args=[]){
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid||'']);
 await db.exec('set role '+(uid?'authenticated':'anon'));
 try{return (await db.query(query,args)).rows;}finally{await db.exec('reset role');}
}
async function fixture(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create schema auth;
 create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;`);
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(const [n,id]of ids.entries()){await db.query('insert into auth.users values($1)',[id]);await as(db,id,'select public.voc_me($1)',[n?'Игрок '+n:'Dofri Sanders']);}
 await db.query('update public.voc_profiles set is_admin=true where id=$1',[ids[0]]);
 await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
 await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify({version:4,articles:{one:{title:'Первая',createdAt:1000,aiTopicId:'senate',issuePoll:{id:'poll-one',question:'Q'}},two:{title:'Вторая',createdAt:2000,aiTopicId:'senate'}},postOrder:['two','one'],navItems:[{id:'politics',label:'Политика'}],discussionTopics:[{id:'topic',title:'Тема'}],bannedUsers:{}})]);
 await db.exec(fs.readFileSync('cloud/characters.sql','utf8'));
 const upgrade=fs.readFileSync('cloud/reader-editor-upgrade.sql','utf8');
 await db.exec(upgrade);await db.exec(upgrade);
 return db;
}
const reader=async(db,uid,action,data={})=>(await as(db,uid,'select public.voc_reader($1,$2::jsonb) as p',[action,JSON.stringify(data)]))[0].p;
const history=async(db,uid,action,data={})=>(await as(db,uid,'select public.voc_article_history($1,$2::jsonb) as p',[action,JSON.stringify(data)]))[0].p;

test('Reader/editor SQL: private follows, while-away feed, hub events, safe article history restore',async()=>{
 const db=await fixture();try{
  await assert.rejects(as(db,ids[1],'select * from voc_private.reader_follows'),/permission denied/);
  await assert.rejects(as(db,ids[1],'select * from voc_private.article_history'),/permission denied/);
  await assert.rejects(reader(db,null,'feed'),/LOGIN_REQUIRED/);
  // Repeat installation keeps exactly one baseline per article.
  assert.equal(Number((await db.query("select count(*) n from voc_private.article_history where post_id='one'")).rows[0].n),1);

  await reader(db,ids[1],'follow',{kind:'story',target:'one',enabled:true});
  await assert.rejects(reader(db,ids[1],'follow',{kind:'story',target:'senate',enabled:true}),/READER_NOT_FOUND/,'old AI-topic storylines are gone');
  await reader(db,ids[1],'follow',{kind:'section',target:'politics',enabled:true});
  await reader(db,ids[1],'follow',{kind:'section',target:'society',enabled:true});
  await assert.rejects(reader(db,ids[1],'follow',{kind:'section',target:'missing',enabled:true}),/READER_NOT_FOUND/);
  await assert.rejects(reader(db,ids[1],'follow',{kind:'story',target:'one',enabled:'yes'}),/READER_INVALID/);
  let feed=await reader(db,ids[1],'feed');
  assert.deepEqual(feed.follows.map(f=>f.kind+':'+f.target),['section:politics','section:society','story:one']);
  assert.equal((await reader(db,ids[2],'feed')).follows.length,0,'follows are private per account');
  await reader(db,ids[1],'follow',{kind:'section',target:'society',enabled:false});
  assert.equal((await reader(db,ids[1],'feed')).follows.length,2);
  await reader(db,ids[1],'seen',{through:feed.asOf});
  await assert.rejects(reader(db,ids[1],'seen',{through:'2999-01-01T00:00:00Z'}),/READER_INVALID/);

  // Replies only in discussions where this account already wrote.
  const now=Date.now()+60000;
  await db.query(`update public.voc_room set discussions=$1::jsonb where id=1`,[JSON.stringify([{id:'m1',topicId:'topic',text:'мой',accountKey:ids[1],ts:now},{id:'m2',topicId:'topic',text:'ответ',accountKey:ids[2],ts:now+1},{id:'m3',topicId:'other',text:'чужая',accountKey:ids[2],ts:now+2}])]);
  feed=await reader(db,ids[1],'feed');
  assert.deepEqual(feed.discussions.map(x=>x.id),['m2']);

  // Editorial video events: only editors create; players join with their own character.
  const event={id:EVENT,kind:'event',title:'Видеообращение Сената',body:'Условия: ответ от лица персонажа',video:'https://www.youtube.com/watch?v=dQw4w9WgXcQ',cadence:'',revision:0};
  await assert.rejects(reader(db,ids[1],'hub_save',event),/EDITOR_REQUIRED/);
  await assert.rejects(reader(db,ids[0],'hub_save',{...event,video:'javascript:alert(1)'}),/READER_INVALID/);
  await reader(db,ids[0],'hub_save',event);
  await reader(db,ids[0],'hub_save',event); // retry of the same create is idempotent
  const hub=await reader(db,null,'hub');
  assert.equal(hub.items.length,1);assert.equal(hub.items[0].revision,1);
  const state=(await db.query('select state from public.voc_room where id=1')).rows[0].state;
  assert.ok(state.discussionTopics.some(t=>t.id===hub.items[0].topic_id),'event discussion created');
  await assert.rejects(reader(db,ids[1],'join',{id:EVENT,character:ids[2]}),/READER_FORBIDDEN/);
  await reader(db,ids[1],'join',{id:EVENT,character:ids[1]});
  assert.equal((await reader(db,null,'profile',{character:ids[1]})).events[0].title,'Видеообращение Сената');
  await assert.rejects(reader(db,ids[0],'hub_save',{...event,revision:7,title:'Другое'}),/READER_CONFLICT/);
  await reader(db,ids[0],'hub_archive',{id:EVENT,revision:1});
  assert.equal((await reader(db,null,'hub')).items.length,0);

  // Per-article history: edits captured, editors only, CAS restore resets poll votes identity.
  await db.query(`update public.voc_room set state=jsonb_set(jsonb_set(state,'{articles,one,title}','"Изменено"'),'{articles,one,issuePoll,question}','"Q2"'),state_revision=state_revision+1 where id=1`);
  await assert.rejects(history(db,ids[1],'list',{post:'one'}),/EDITOR_REQUIRED/);
  const list=await history(db,ids[0],'list',{post:'one'});
  assert.equal(list.items.length,2);assert.equal(list.items[0].title,'Изменено');
  const old=list.items[1];
  assert.equal((await history(db,ids[0],'get',{post:'one',id:old.id})).article.title,'Первая');
  await assert.rejects(history(db,ids[0],'restore',{post:'one',id:old.id,expected:list.stateRevision-1}),/STATE_CONFLICT/);
  await history(db,ids[0],'restore',{post:'one',id:old.id,expected:list.stateRevision});
  const after=(await db.query('select state from public.voc_room where id=1')).rows[0].state;
  assert.equal(after.articles.one.title,'Первая');assert.notEqual(after.articles.one.issuePoll.id,'poll-one');
  assert.equal(after.articles.two.title,'Вторая','other articles untouched');
  assert.equal((await history(db,ids[0],'list',{post:'one'})).items.length,3,'restore is itself recorded');
 }finally{await db.close();}
});

test('Article history trigger: set-based, only changed articles, at most 20 versions per post, deletions recorded, fast on a big site',async()=>{
 const db=await fixture();try{
  const count=async post=>Number((await db.query('select count(*) n from voc_private.article_history where post_id=$1',[post])).rows[0].n);
  const baseOne=await count('one'),baseTwo=await count('two');
  for(let i=0;i<25;i++)await db.query(`update public.voc_room set state=jsonb_set(state,'{articles,one,title}',to_jsonb($1::text)) where id=1`,['Правка '+i]);
  assert.equal(await count('one'),20,'trimmed to the newest 20');
  assert.equal(await count('two'),baseTwo,'unchanged articles are not copied');
  assert.equal((await db.query("select article->>'title' t from voc_private.article_history where post_id='one' order by id desc limit 1")).rows[0].t,'Правка 24');
  await db.query(`update public.voc_room set state=jsonb_set(state,'{diag}','1') where id=1`);
  assert.equal(await count('one'),20,'non-article changes do not touch history');
  await db.query(`update public.voc_room set state=jsonb_set(state,'{articles}',(state->'articles')-'two') where id=1`);
  assert.equal((await db.query("select article from voc_private.article_history where post_id='two' order by id desc limit 1")).rows[0].article,null,'deletion stored as a null version');
  assert.ok(baseOne>=1);
  // Big site: 300 articles, all changed in one save — must stay well below Supabase's statement timeout.
  const big={};for(let i=0;i<300;i++)big['b'+i]={title:'Статья '+i,createdAt:i,paragraphs:['Текст. '.repeat(400)]};
  await db.query(`update public.voc_room set state=jsonb_set(state,'{articles}',(state->'articles')||$1::jsonb) where id=1`,[JSON.stringify(big)]);
  for(const a of Object.values(big))a.title+=' (правка)';
  const started=Date.now();
  await db.query(`update public.voc_room set state=jsonb_set(state,'{articles}',(state->'articles')||$1::jsonb) where id=1`,[JSON.stringify(big)]);
  assert.ok(Date.now()-started<3000,'save with history and link triggers took '+(Date.now()-started)+' ms');
  assert.equal(await count('b7'),2);
 }finally{await db.close();}
});
