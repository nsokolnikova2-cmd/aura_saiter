const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {PGlite}=require('@electric-sql/pglite');
const ids=Array.from({length:6},(_,i)=>`${i+1}1111111-1111-4111-8111-111111111111`),roles=['owner','deputy','editor','moderator','member','member'];
const uuid=n=>`aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12,'0')}`;const token=c=>c.repeat(40);
async function setup(){
 const db=new PGlite();await db.exec("create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(let i=0;i<ids.length;i++){await db.query('insert into auth.users values($1)',[ids[i]]);await db.query('insert into public.voc_profiles(id,username,is_admin) values($1,$2,$3)',[ids[i],i===0?'Dofri Sanders':'Участник '+i,i===0]);}
 await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));for(let i=1;i<ids.length;i++)await db.query('update public.voc_profiles set access_role=$1 where id=$2',[roles[i],ids[i]]);
 await db.exec(fs.readFileSync('cloud/editorial-appeals.sql','utf8'));return db;
}
async function call(db,index,action,data={},ip='10.0.0.1'){
 await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)",[index===null?'':ids[index],JSON.stringify({'x-forwarded-for':ip+', 172.16.0.1'})]);
 await db.exec('set role '+(index===null?'anon':'authenticated'));
 try{return (await db.query('select public.voc_editorial_appeals($1,$2::jsonb) r',[action,JSON.stringify(data)])).rows[0].r;}finally{await db.exec('reset role');}
}
const appeal=(n,extra={})=>({id:uuid(n),topic:'site',subject:'Тёмная тема',body:'Пожалуйста, добавьте ночной режим <b>сайта</b>.',...extra});

test('Appeals SQL: guests and members write, staff reads, only owner/deputy answer, author sees reply, limits and privacy',async()=>{
 const db=await setup();try{
  assert.equal((await call(db,null,'version')).version,1);
  // Guest: needs a private code; retry is idempotent; reply only visible with the code.
  await assert.rejects(call(db,null,'submit',appeal(1)),/APPEAL_INVALID/);
  const g=await call(db,null,'submit',appeal(1,{token:token('a'),contact:'Discord: guest'}));assert.equal(g.status,'new');assert.equal(g.author_id,undefined);
  assert.equal((await call(db,null,'submit',appeal(1,{token:token('a')}))).id,g.id);
  await assert.rejects(call(db,null,'submit',appeal(1,{token:token('b'),subject:'Другое'})),/APPEAL_CONFLICT/);
  await assert.rejects(call(db,null,'submit',appeal(2,{token:token('a'),website:'spam'})),/APPEAL_INVALID/,'honeypot');
  await assert.rejects(call(db,null,'submit',appeal(2,{token:token('a'),topic:'ads'})),/APPEAL_INVALID/);
  await assert.rejects(call(db,null,'submit',appeal(2,{token:token('a'),body:'коротко'})),/APPEAL_INVALID/);
  assert.equal((await call(db,null,'mine',{tokens:[token('a')]})).items.length,1);
  assert.equal((await call(db,null,'mine',{tokens:[token('b')]})).items.length,0);
  assert.equal((await call(db,null,'mine')).items.length,0);
  // Member.
  const m=await call(db,4,'submit',appeal(3,{topic:'bug',subject:'Не открывается опрос'}));
  await assert.rejects(call(db,4,'submit',appeal(4)),/APPEAL_COOLDOWN/);
  assert.equal((await call(db,4,'mine')).items.length,1);assert.equal((await call(db,5,'mine')).items.length,0);
  // Staff reading: everyone in the editorial staff; members and guests cannot.
  await assert.rejects(call(db,4,'list'),/APPEAL_STAFF_REQUIRED/);await assert.rejects(call(db,null,'list'),/APPEAL_STAFF_REQUIRED/);
  for(const i of [0,1,2,3]){const list=await call(db,i,'list');assert.equal(list.items.length,2);assert.equal(list.canAnswer,i<2);assert.equal(list.counts.new,2);}
  const staffView=(await call(db,3,'list',{topic:'site'})).items;assert.equal(staffView.length,1);assert.equal(staffView[0].guest,true);assert.equal(staffView[0].contact,'Discord: guest');
  assert.equal(staffView[0].body,'Пожалуйста, добавьте ночной режим <b>сайта</b>.','stored as text; pages render with textContent');
  assert.equal((await call(db,2,'list',{status:'answered'})).items.length,0);
  // Answering: only owner and deputy.
  await assert.rejects(call(db,2,'answer',{id:g.id,revision:1,status:'answered',reply:'Да'}),/APPEAL_HANDLER_REQUIRED/);
  await assert.rejects(call(db,3,'answer',{id:g.id,revision:1,status:'closed'}),/APPEAL_HANDLER_REQUIRED/);
  await assert.rejects(call(db,1,'answer',{id:g.id,revision:1,status:'answered',reply:''}),/APPEAL_INVALID/);
  const answered=await call(db,1,'answer',{id:g.id,revision:1,status:'answered',reply:'Спасибо! Добавим в следующем обновлении.'});
  assert.equal(answered.revision,2);assert.equal(answered.handler_name,'Участник 1');
  await assert.rejects(call(db,0,'answer',{id:g.id,revision:1,status:'closed',reply:'x'}),/APPEAL_CONFLICT/);
  const mine=(await call(db,null,'mine',{tokens:[token('a')]})).items[0];
  assert.equal(mine.status,'answered');assert.equal(mine.reply,'Спасибо! Добавим в следующем обновлении.');assert.ok(mine.replied_at);assert.equal(mine.handler_name,undefined);
  assert.equal((await call(db,0,'answer',{id:m.id,revision:1,status:'in_progress',reply:''})).status,'in_progress');
  // Spam removal.
  await assert.rejects(call(db,2,'delete',{id:m.id}),/APPEAL_HANDLER_REQUIRED/);
  assert.equal((await call(db,0,'delete',{id:m.id})).deleted,true);assert.equal((await call(db,4,'mine')).items.length,0);
  // Guest limit per address (3 per hour), other addresses unaffected.
  await call(db,null,'submit',appeal(5,{token:token('c')}),'10.0.0.1');await call(db,null,'submit',appeal(6,{token:token('c')}),'10.0.0.1');
  await assert.rejects(call(db,null,'submit',appeal(7,{token:token('c')}),'10.0.0.1'),/APPEAL_LIMIT/);
  assert.equal((await call(db,null,'submit',appeal(8,{token:token('d')}),'10.0.0.2')).status,'new');
  assert.equal((await db.query("select count(*)::int n from voc_private.editorial_appeals where client_hash like '%10.0.0%'")).rows[0].n,0,'addresses are only stored hashed');
  // Banned accounts cannot write.
  await db.query(`update public.voc_room set state=jsonb_set(coalesce(state,'{}'),'{bannedUsers}',jsonb_build_object('acc:'||$1::text,true)) where id=1`,[ids[5]]);
  await assert.rejects(call(db,5,'submit',appeal(9)),/BANNED/);
  // Table is private.
  for(const role of ['anon','authenticated']){await db.exec('set role '+role);await assert.rejects(db.query('select * from voc_private.editorial_appeals'),/permission denied/);await db.exec('reset role');}
  // Reinstall keeps data.
  const before=(await db.query('select count(*)::int n from voc_private.editorial_appeals')).rows[0].n;
  await db.exec(fs.readFileSync('cloud/editorial-appeals.sql','utf8'));
  assert.equal((await db.query('select count(*)::int n from voc_private.editorial_appeals')).rows[0].n,before);
 }finally{await db.close();}
});

const {JSDOM}=require('jsdom');
const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
async function page(user,{items=[],inbox=[]}={}){
 const dom=new JSDOM(fs.readFileSync('appeal.html','utf8').replace(/<script[\s\S]*?<\/script>/g,''),{url:'https://example.test/appeal.html',runScripts:'outside-only'});
 const w=dom.window,calls=[];w.confirm=()=>true;
 w.VOC_SYNC_CONFIG={supabase:{url:'https://x.supabase.co',publishableKey:'sb_publishable_x'}};
 w.VocAccess=require('../vendor/access-model');w.eval(fs.readFileSync('vendor/publication-time.js','utf8'));
 w.VocCloudSync=(_c,hooks)=>({async start(){if(user)hooks.user(user);},async appeals(action,data){calls.push({action,data:JSON.parse(JSON.stringify(data))});
  if(action==='submit'){const item={id:data.id,topic:data.topic,subject:data.subject,body:data.body,status:'new',reply:'',created_at:new Date().toISOString()};items.unshift(item);return item;}
  if(action==='mine')return {items:JSON.parse(JSON.stringify(items))};
  if(action==='list')return {items:JSON.parse(JSON.stringify(inbox)),counts:{new:inbox.filter(x=>x.status==='new').length},canAnswer:['owner','deputy'].includes(user?.accessRole)};
  if(action==='answer'){const item={...inbox.find(x=>x.id===data.id),status:data.status,reply:data.reply,revision:data.revision+1};inbox=[item];return item;}
  if(action==='delete'){inbox=[];return {id:data.id,deleted:true};}
 }});
 w.eval(fs.readFileSync('appeal-page.js','utf8'));await flush();await flush();
 return {w,d:w.document,calls,close:()=>w.close()};
}
const fill=(d,values)=>Object.entries(values).forEach(([id,value])=>{d.getElementById(id).value=value;});

test('Header: «Обращение в редакцию» sits right under «Предложить пост»',()=>{
 const d=new JSDOM(fs.readFileSync('index.html','utf8')).window.document;const left=d.querySelector('.voc-header-left');
 assert.deepEqual([...left.children].map(x=>x.id),['suggestPostBtn','appealBtn','cantinaLink']);assert.equal(d.getElementById('cantinaLink').getAttribute('href'),'cantina.html');assert.equal(d.getElementById('appealBtn').getAttribute('href'),'appeal.html');
 assert.match(fs.readFileSync('workflow.css','utf8'),/\.voc-header-left\{flex-direction:column/);
 assert.ok(fs.readFileSync('server.js','utf8').includes('"/appeal-page.js"'));
});

test('Appeal page: guest writes with a private browser code, reply is shown as text; inbox hidden',async()=>{
 const p=await page(null,{items:[{id:'old',topic:'bug',subject:'<img src=x onerror=alert(1)>',body:'Опрос не открывается',status:'answered',reply:'<b>Исправили</b>',replied_at:new Date().toISOString(),created_at:new Date().toISOString()}]});try{
  assert.equal(p.d.getElementById('appealIdentity').textContent,'Гость');assert.equal(p.d.getElementById('appealGuestNote').hidden,false);assert.equal(p.d.getElementById('appealInboxTab').hidden,true);
  const mine=p.calls.find(c=>c.action==='mine');assert.match(mine.data.tokens[0],/^[0-9a-f]{64}$/);
  const list=p.d.getElementById('appealMineList');assert.equal(list.querySelector('img'),null);assert.match(list.textContent,/<b>Исправили<\/b>/);assert.match(list.textContent,/Ответ редакции/);
  fill(p.d,{appealTopic:'site',appealSubject:'Ок',appealBody:'Добавьте ночной режим'});p.d.getElementById('appealForm').dispatchEvent(new p.w.Event('submit',{cancelable:true}));await flush();
  assert.ok(!p.calls.some(c=>c.action==='submit'),'client validates subject length');
  fill(p.d,{appealSubject:'Ночной режим',appealContact:'Discord: guest'});
  p.d.getElementById('appealForm').dispatchEvent(new p.w.Event('submit',{cancelable:true}));await flush();await flush();
  const sent=p.calls.find(c=>c.action==='submit').data;assert.equal(sent.token,mine.data.tokens[0]);assert.equal(sent.contact,'Discord: guest');assert.equal(sent.website,'');
  assert.match(p.d.getElementById('appealStatus').textContent,/Спасибо/);assert.equal(p.d.getElementById('appealSubject').value,'');assert.match(list.textContent,/Ночной режим/);
 }finally{p.close();}
});

test('Appeal page: moderator/editor read the inbox read-only; owner answers, sets status and deletes spam',async()=>{
 const item={id:'a1',topic:'site',subject:'Ночной режим',body:'Текст <script>x</script>',contact:'Discord: guest',status:'new',reply:'',guest:true,author_name:'Гость',revision:1,created_at:new Date().toISOString()};
 for(const role of ['moderator','editor']){
  const p=await page({key:'u-'+role,username:'Сотрудник',accessRole:role},{inbox:[item]});try{
   assert.equal(p.d.getElementById('appealInboxTab').hidden,false);assert.equal(p.d.getElementById('appealNewCount').textContent,'1');
   p.d.getElementById('appealInboxTab').click();await flush();await flush();
   p.d.querySelector('#appealInboxList .appeal-item').click();
   assert.equal(p.d.getElementById('appealDetailBody').textContent,'Текст <script>x</script>');assert.equal(p.d.querySelector('#appealDetail script'),null);
   assert.match(p.d.getElementById('appealDetailMeta').textContent,/Discord: guest/);
   assert.equal(p.d.getElementById('appealReply').readOnly,true);assert.equal(p.d.getElementById('appealSave').hidden,true);assert.equal(p.d.getElementById('appealDelete').hidden,true);assert.equal(p.d.getElementById('appealHandlerNote').hidden,false);
  }finally{p.close();}
 }
 const member=await page({key:'m',username:'Участник',accessRole:'member'},{inbox:[item]});try{assert.equal(member.d.getElementById('appealInboxTab').hidden,true);assert.ok(!member.calls.some(c=>c.action==='list'));}finally{member.close();}
 const p=await page({key:'o',username:'Dofri',accessRole:'owner'},{inbox:[item]});try{
  p.d.getElementById('appealInboxTab').click();await flush();await flush();p.d.querySelector('#appealInboxList .appeal-item').click();
  assert.equal(p.d.getElementById('appealSave').hidden,false);
  fill(p.d,{appealReply:'Спасибо, добавим.',appealDetailStatus:'answered'});p.d.getElementById('appealSave').click();await flush();await flush();
  assert.deepEqual(p.calls.find(c=>c.action==='answer').data,{id:'a1',revision:1,status:'answered',reply:'Спасибо, добавим.'});
  assert.match(p.d.getElementById('appealStatus').textContent,/Сохранено/);
  p.d.querySelector('#appealInboxList .appeal-item').click();p.d.getElementById('appealDelete').click();await flush();await flush();
  assert.ok(p.calls.some(c=>c.action==='delete'));assert.equal(p.d.getElementById('appealDetail').hidden,true);
 }finally{p.close();}
});
