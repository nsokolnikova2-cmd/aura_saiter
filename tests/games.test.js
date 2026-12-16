'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const {JSDOM,VirtualConsole}=require('jsdom');
const createCloud=require('../vendor/cloud-sync');
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444'];
const tick=ms=>new Promise(r=>setTimeout(r,ms));
async function as(db,uid,query,args=[]){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid||'']);await db.exec('set role '+(uid?'authenticated':'anon'));try{return (await db.query(query,args)).rows;}finally{await db.exec('reset role');}}
async function fixture(){
 const db=new PGlite();await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;`);
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(const [n,id]of ids.entries()){await db.query('insert into auth.users values($1)',[id]);await as(db,id,'select public.voc_me($1)',[['Dofri Sanders','Пилот Рекс','Вентресс','Нарушитель'][n]]);}
 await db.query('update public.voc_profiles set is_admin=true where id=$1',[ids[0]]);await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));await db.exec(fs.readFileSync('cloud/characters.sql','utf8'));
 await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify({version:4,articles:{},postOrder:[],bannedUsers:{['acc:'+ids[3]]:true}})]);
 await db.exec(fs.readFileSync('cloud/games.sql','utf8'));return db;
}
const games=async(db,uid,action,data={})=>(await as(db,uid,'select public.voc_games($1,$2::jsonb) as r',[action,JSON.stringify(data)]))[0].r;
// A flight that "started" `ago` ms ago (the server clock decides, not the browser).
async function fly(db,uid,score,{ago=score*900+3000,side='rep',character=''}={}){
 const {run}=await games(db,uid,'start');assert.match(run,/^[0-9a-f-]{36}$/);
 await db.query("update voc_private.game_runs set started_at=clock_timestamp()-($2||' milliseconds')::interval where id=$1",[run,String(ago)]);
 return games(db,uid,'finish',{run,score,side,character});
}

test('Games SQL (update 82): one shared «Прорыв блокады» table, registered players only, best score per player, places 1…N, server-timed runs',async()=>{
 const db=await fixture();try{
  const sql=fs.readFileSync('cloud/games.sql','utf8');
  assert.match(sql,/sc\*700-1500 > elapsed/);assert.doesNotMatch(sql,/grant[^;]*game_records/);
  // Guests read the table but cannot play for it.
  assert.deepEqual(await games(db,null,'top'),{game:'blockade',total:0,offset:0,items:[],me:null,signedIn:false});
  await assert.rejects(games(db,null,'start'),/LOGIN_REQUIRED/);
  await assert.rejects(games(db,null,'finish',{run:ids[0],score:5}),/LOGIN_REQUIRED/);
  await assert.rejects(games(db,ids[1],'top',{game:'chess'}),/GAME_UNKNOWN/);
  // Direct table access is closed.
  await assert.rejects(as(db,ids[1],"insert into voc_private.game_records(account_id,game,score) values($1,'blockade',999)",[ids[1]]),/permission denied/);
  await assert.rejects(as(db,ids[1],'select * from voc_private.game_board($1)',['blockade']),/permission denied/);
  // Results.
  let r=await fly(db,ids[1],12,{side:'rep'});assert.equal(r.improved,true);assert.equal(r.best,12);assert.equal(r.place,1);
  r=await fly(db,ids[2],30,{side:'cis'});assert.equal(r.place,1);
  r=await fly(db,ids[1],7);assert.equal(r.improved,false,'a worse flight never lowers the record');assert.equal(r.best,12);assert.equal(r.place,2);
  r=await fly(db,ids[0],12);assert.equal(r.place,3,'equal score: the earlier record ranks higher');
  r=await fly(db,ids[1],31,{side:'cis'});assert.equal(r.improved,true);assert.equal(r.place,1);assert.equal(r.previous,12);
  // Too fast for the ship = rejected; a run is single-use and personal.
  await assert.rejects(fly(db,ids[2],200,{ago:5000}),/GAME_SCORE_REJECTED/);
  const {run}=await games(db,ids[2],'start');
  await assert.rejects(games(db,ids[1],'finish',{run,score:1}),/GAME_RUN_UNKNOWN/,'someone else\'s run');
  await db.query("update voc_private.game_runs set started_at=clock_timestamp()-interval '10 seconds' where id=$1",[run]);
  assert.equal((await games(db,ids[2],'finish',{run,score:2})).improved,false);
  await assert.rejects(games(db,ids[2],'finish',{run,score:2}),/GAME_RUN_UNKNOWN/,'used once');
  await assert.rejects(games(db,ids[2],'finish',{run:'nope',score:2}),/GAME_RUN_UNKNOWN/);
  await assert.rejects(games(db,ids[2],'finish',{run,score:-1}),/GAME_SCORE_INVALID/);
  // Banned accounts cannot play and are not listed.
  await assert.rejects(games(db,ids[3],'start'),/BANNED/);
  await db.query("insert into voc_private.game_records(account_id,game,score) values($1,'blockade',500)",[ids[3]]);
  // The table: the same for everyone (both Cantinas call the same RPC), places from first to last.
  const guest=await games(db,null,'top');
  assert.equal(guest.total,3);
  assert.deepEqual(guest.items.map(i=>[i.place,i.name,i.score,i.side,i.me]),[[1,'Пилот Рекс',31,'cis',false],[2,'Вентресс',30,'cis',false],[3,'Dofri Sanders',12,'rep',false]]);
  assert.ok(!JSON.stringify(guest).match(/account|uuid|1111|2222/),'no account ids leak');
  const mine=await games(db,ids[2],'top');assert.deepEqual(mine.me,{place:2,score:30,name:'Вентресс'});assert.equal(mine.items[1].me,true);assert.equal(mine.signedIn,true);
  const page=await games(db,null,'top',{offset:1,limit:1});assert.deepEqual(page.items.map(i=>i.place),[2]);assert.equal(page.total,3);
  // A record set as a character shows the character's name (only own characters are accepted).
  const created=(await as(db,ids[0],"select public.voc_characters('create',$1::jsonb) as p",[JSON.stringify({username:'Капитан Ведж'})]))[0].p.createdId;
  r=await fly(db,ids[0],40,{character:created});assert.equal(r.place,1);
  assert.equal((await games(db,null,'top')).items[0].name,'Капитан Ведж');
  r=await fly(db,ids[1],41,{character:created});assert.equal((await games(db,null,'top')).items[0].name,'Пилот Рекс','a foreign character id is ignored');
  // Abandoned runs are capped.
  for(let i=0;i<40;i++)await games(db,ids[1],'start');
  assert.ok((await db.query('select count(*)::int n from voc_private.game_runs where account_id=$1',[ids[1]])).rows[0].n<=30);
  // Rerunning the file keeps records.
  await db.exec(sql);assert.equal((await games(db,null,'top')).total,3);
 }finally{await db.close();}
});

test('Cloud client: identify() restores the account without the site snapshot; games() calls voc_games with the session',async()=>{
 const calls=[];const store=new Map();
 store.set('voc_cloud_x.supabase.co_session',JSON.stringify({access_token:'tok',refresh_token:'r',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:ids[1]}}));
 const env={now:()=>Date.now(),storage:{getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
  fetch:async(url,opts)=>{const body=JSON.parse(opts.body||'{}');calls.push([String(url).replace('https://x.supabase.co',''),body,opts.headers.Authorization||'']);
   const name=String(url).split('/').pop();
   const out=name==='voc_me'?{key:ids[1],username:'Пилот Рекс',role:'Гражданин',isAdmin:false}:name==='voc_games'?{ok:body.p_action}:{};
   return {ok:true,status:200,headers:{get:()=>'application/json'},text:async()=>JSON.stringify(out),json:async()=>out};}};
 const cloud=createCloud({url:'https://x.supabase.co',publishableKey:'sb_publishable_test'},{status(){},snapshot(){},user(){}},env);
 const me=await cloud.identify();assert.equal(me.username,'Пилот Рекс');assert.equal(cloud.user.key,ids[1]);
 assert.ok(!calls.some(c=>c[0].includes('voc_snapshot')),'no full site download in the Cantina');
 assert.deepEqual(await cloud.games('start',{game:'blockade'}),{ok:'start'});
 const last=calls.at(-1);assert.equal(last[0],'/rest/v1/rpc/voc_games');assert.deepEqual(last[1],{p_action:'start',p_data:{game:'blockade'}});assert.match(last[2],/Bearer tok/);
});

function cantina({file='cantina.html',signedIn=true,top}={}){
 const errors=[];const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(String(e&&e.message||e)));
 const html=fs.readFileSync(file,'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g,'');
 const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://x.test/'+file+'#blockade',pretendToBeVisual:true,virtualConsole:vc});
 const w=dom.window;
 const any=()=>new Proxy(function(){},{get:(t,p)=>p===Symbol.toPrimitive?()=>0:any(),apply:()=>any()});
 w.HTMLCanvasElement.prototype.getContext=()=>new Proxy({},{get:(t,p)=>p in t?t[p]:p==='measureText'?()=>({width:10}):any(),set:(t,p,v)=>{t[p]=v;return true;}});
 const calls=[];
 w.VOC_SYNC_CONFIG={supabase:{url:'https://x.supabase.co',publishableKey:'k'}};
 w.__VOC_CANTINA_CLOUD__=()=>({identify:async()=>signedIn?{key:'acc',username:'Пилот Рекс',characterId:'ch-1'}:null,
  games:async(action,data)=>{calls.push([action,JSON.parse(JSON.stringify(data))]);
   if(action==='top')return top||{total:2,items:[{place:1,name:'Вентресс',score:30,side:'cis',me:false},{place:2,name:'Пилот Рекс',score:12,side:'rep',me:signedIn}],me:signedIn?{place:2,score:12}:null};
   if(action==='start')return {run:'run-1'};
   if(action==='finish')return {improved:true,best:data.score,place:1};}});
 w.eval(fs.readFileSync('cantina.js','utf8'));w.eval(fs.readFileSync('games/flappy.js','utf8'));
 w.VocCantina.start();
 return {w,d:w.document,calls,errors};
}

test('Кантина (update 82): «Прорыв блокады» shows the shared record table on both pages; signed-in flights are sent, guests are invited to sign in',async()=>{
 for(const file of ['cantina.html','cantina-cis.html']){
  const html=fs.readFileSync(file,'utf8');assert.match(html,/vendor\/cloud-sync\.js\?v=[^"]+"><\/script>\s*<script src="vendor\/supabase-realtime/);
  const {w,d,calls,errors}=cantina({file});
  try{
   await tick(30);
   const box=d.querySelector('.records');assert.ok(box,'record table under the game');
   assert.match(box.textContent,/Таблица рекордов/);assert.match(box.textContent,/Общая для Кантин Республики и КНС/);assert.match(box.textContent,/только зарегистрированные/);
   const rows=[...box.querySelectorAll('.rec-row')];assert.equal(rows.length,2);
   assert.match(rows[0].textContent,/🥇Вентресс⬢ КНС30/);assert.ok(rows[1].classList.contains('me'));assert.match(rows[1].textContent,/· вы/);
   assert.match(box.querySelector('.rec-me').textContent,/Ваше место: №2 из 2 · рекорд 12/);
   assert.deepEqual(calls[0],['top',{game:'blockade',offset:0,limit:50}]);
   // Flight: start on the first impulse, the server gets the final score with the side and character.
   d.dispatchEvent(new w.KeyboardEvent('keydown',{code:'Space',bubbles:true}));await tick(20);
   assert.deepEqual(calls.find(c=>c[0]==='start'),['start',{game:'blockade'}]);
   await tick(2500);
   assert.deepEqual(errors,[]);
  }finally{w.close();}
 }
 // The score itself: a finished flight with N passes is sent once.
 const {w,calls}=cantina({file:'cantina-cis.html'});
 try{
  await tick(20);const C=w.VocCantina;
  const res=await C.records.finish('blockade',Promise.resolve('run-9'),17);assert.equal(res.improved,true);
  assert.deepEqual(calls.at(-1),['finish',{game:'blockade',run:'run-9',score:17,side:'cis',character:'ch-1'}]);
  assert.equal(await C.records.finish('blockade',Promise.resolve(null),5),null,'no run (guest/offline) — nothing is sent');
 }finally{w.close();}
 // Guests: table visible, a sign-in hint, nothing sent.
 for(const [file,link] of [['cantina.html','index.html'],['cantina-cis.html','signal.html']]){
  const {w,d,calls}=cantina({file,signedIn:false});
  try{
   await tick(30);const me=d.querySelector('.rec-me');assert.match(me.textContent,/Войдите/);assert.equal(me.querySelector('a').getAttribute('href'),link);
   d.dispatchEvent(new w.KeyboardEvent('keydown',{code:'Space',bubbles:true}));await tick(20);
   assert.equal(calls.filter(c=>c[0]!=='top').length,0,'guest flights are not sent');
  }finally{w.close();}
 }
 // Empty table and paging.
 const many={total:60,items:Array.from({length:50},(_,i)=>({place:i+1,name:'Игрок '+(i+1),score:100-i,side:'rep',me:false})),me:null};
 const p=cantina({top:many});
 try{
  await tick(30);const more=p.d.querySelector('.rec-more');assert.equal(more.hidden,false);
  assert.equal(p.d.querySelectorAll('.rec-row').length,50);assert.match(p.d.querySelector('.rec-me').textContent,/Вас пока нет в таблице/);
  more.click();await tick(20);assert.deepEqual(p.calls.at(-1),['top',{game:'blockade',offset:50,limit:50}]);
 }finally{p.w.close();}
 const e=cantina({top:{total:0,items:[],me:null}});
 try{await tick(30);assert.match(e.d.querySelector('.records').textContent,/Пока пусто — станьте первым!/);}finally{e.w.close();}
});
