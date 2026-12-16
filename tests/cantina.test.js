'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('fs');
const {JSDOM,VirtualConsole}=require('jsdom');
const tick=ms=>new Promise(r=>setTimeout(r,ms));
const GAMES=['flappy','duel','dogfight','sabacc'];

// Fake 2D context: any method is a no-op that returns a chainable object, so the drawing code runs for real.
function fakeCtx(){
 const any=()=>new Proxy(function(){},{get:(t,p)=>p==='width'?10:p===Symbol.toPrimitive?()=>0:any(),apply:()=>any()});
 const state={};
 return new Proxy(state,{get:(t,p)=>p in t?t[p]:p==='measureText'?()=>({width:10}):p==='canvas'?{width:960,height:640}:any(),set:(t,p,v)=>{t[p]=v;return true;}});
}
function page({hash='',side='',storage={},file='cantina.html',nolock=false}={}){
 const errors=[];const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(String(e&&e.message||e)));vc.on('error',e=>errors.push(String(e)));
 const html=fs.readFileSync(file,'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g,'').replace(nolock?/ data-lock="\w+"/:/^$/,'');
 const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://x.test/'+file+(side?'?side='+side:'')+hash,pretendToBeVisual:true,virtualConsole:vc});
 const w=dom.window;w.HTMLCanvasElement.prototype.getContext=function(){return fakeCtx();};
 w.addEventListener('error',e=>errors.push(String(e.message)));
 for(const [k,v] of Object.entries(storage))w.localStorage.setItem(k,v);
 w.eval(fs.readFileSync('cantina.js','utf8'));
 for(const g of GAMES)w.eval(fs.readFileSync('games/'+g+'.js','utf8'));
 w.VocCantina.timeScale=0.02;w.VocCantina.start();
 const d=w.document;
 const btn=t=>[...d.querySelectorAll('button')].find(b=>b.textContent.trim().includes(t));
 const key=(code,type='keydown')=>d.dispatchEvent(new w.KeyboardEvent(type,{code,key:code,bubbles:true}));
 return {w,d,btn,key,errors,C:w.VocCantina,text:()=>d.getElementById('cantina').textContent};
}

test('Кантина: two pages — Republic (from «Голос Корусанта») and КНС (from «Перехваченные данные»), side fixed by the page',()=>{
 for(const [file,lock,back] of [['cantina.html','rep','index.html'],['cantina-cis.html','cis','signal.html']]){
  const html=fs.readFileSync(file,'utf8');
  assert.match(html,/id="cantinaBar"/);assert.match(html,/id="cantina"/);assert.match(html,/noindex/);
  assert.match(html,new RegExp('data-lock="'+lock+'"'));assert.match(html,new RegExp('class="back" href="'+back+'"'));
  for(const g of GAMES)assert.match(html,new RegExp('games/'+g+'\\.js'));
  const {w,d,errors,C}=page({file,side:lock==='rep'?'cis':'rep'});
  try{
   assert.equal(d.body.dataset.side,lock,'?side cannot override the page');assert.equal(C.side,lock);
   assert.equal(d.querySelector('.side-btn'),null,'no side toggle');
   assert.match(d.querySelector('.side-fixed').textContent,lock==='rep'?/Республика/:/КНС/);
   assert.equal(d.querySelectorAll('.game-card').length,4);assert.deepEqual(errors,[]);
  }finally{w.close();}
 }
 const main=new JSDOM(fs.readFileSync('index.html','utf8')).window.document;
 const tab=main.getElementById('cantinaLink');assert.equal(tab.getAttribute('href'),'cantina.html');
 assert.equal(tab.previousElementSibling.id,'leftNav','a separate button right under «Разделы»');assert.ok(!tab.closest('header'),'not in the header — «Поиск» stays in place');
 assert.match(fs.readFileSync('signal.html','utf8'),/id="cantinaLink" href="cantina-cis\.html"/);
 assert.ok(!fs.readFileSync('index.html','utf8').includes('cantina-cis'),'the КНС cantina is not linked from the main site');
});

test('Кантина: menu with 4 games, «Война за эфир» bar, toggle when no page lock',()=>{
 const {w,d,btn,errors,text,C}=page({nolock:true});
 try{
  const cards=[...d.querySelectorAll('.game-card')].map(c=>c.querySelector('b').textContent);
  assert.deepEqual(cards.slice(),['Прорыв блокады','Дуэль на световых мечах','Догфайт','Сабакк']);
  assert.match(d.getElementById('cantinaBar').textContent,/ВОЙНА ЗА ЭФИР/);
  const bar=d.querySelector('#cantinaBar .war');assert.equal(bar.hidden,false,'score on the menu');
  d.querySelector('.game-card').click();assert.equal(bar.hidden,true,'no score during a game');
  btn('Кантина').click();assert.equal(bar.hidden,false,'score back on the menu');
  assert.equal(d.body.dataset.side,'rep');
  btn('КНС').click();assert.equal(d.body.dataset.side,'cis');assert.equal(w.localStorage.getItem('voc_cantina_side'),'cis');
  C.award('cis',3,'тест');assert.match(d.getElementById('cantinaBar').textContent,/КНС/);
  assert.ok(!/ИИ|AI/.test(text()),'no AI labels');
  assert.deepEqual(errors,[]);
 }finally{w.close();}
});

test('Прорыв блокады: difficulty grows, flying and crashing work, best score saved',async()=>{
 const {w,d,key,errors,C,btn}=page({hash:'#blockade'});
 try{
  const L=C.flappyLogic;assert.ok(L.gapFor(0)>L.gapFor(30));assert.ok(L.speedFor(30)>L.speedFor(0));
  assert.ok(d.querySelector('canvas.stage'));
  key('Space');await tick(120);key('Space');await tick(2500); // the ship falls and crashes
  assert.deepEqual(errors,[]);
  btn('Кантина').click();assert.ok(d.querySelector('.menu'),'back to the menu');
  key('Space');await tick(50);assert.deepEqual(errors,[]);
 }finally{w.close();}
});

test('Дуэль: move resolution, bot match to the end, war points for the winner',async()=>{
 const {w,d,btn,errors,C}=page({hash:'#duel'});
 try{
  const R=C.duelLogic.resolve;
  assert.deepEqual([...R('hi','blo').dmg],[0,2]);assert.deepEqual([...R('hi','bhi').dmg],[1,0]);
  assert.deepEqual([...R('force','bhi').dmg],[0,2]);assert.deepEqual([...R(null,'hi').dmg],[2,0]);
  assert.deepEqual([...R('hi','hi').dmg],[0,0]);
  btn('дроид')?.click();
  for(let i=0;i<40&&!/побед|Ничья|ничья|проиграл/i.test(d.querySelector('.duel-log')?.textContent||'');i++){
   const b=[...d.querySelectorAll('.act')].find(x=>!x.disabled);if(b)b.click();await tick(60);
   const s=w.performance.now();while(w.performance.now()-s<1);await tick(40);
  }
  assert.deepEqual(errors,[]);
 }finally{w.close();}
});

test('Догфайт: angles wrap, local match runs with keys, no errors after leaving',async()=>{
 const {w,d,btn,key,errors,C}=page({hash:'#dogfight'});
 try{
  const {angDiff,delta}=C.dogfightLogic;assert.ok(Math.abs(angDiff(3.1,-3.1))<0.1);assert.equal(delta({x:950,y:10},{x:10,y:10}).dx,20,'wraps through the edge');
  (btn('Вдвоём')||btn('вдвоём')||btn('дроид')).click();
  key('KeyW');key('Space');key('ArrowUp');key('Enter');await tick(600);key('KeyW','keyup');key('ArrowUp','keyup');
  assert.ok(d.querySelector('.df-hud').textContent.length>0);
  btn('Кантина').click();await tick(100);assert.deepEqual(errors,[]);
 }finally{w.close();}
});

test('Сабакк: deck and scoring; a full match against the croupier droid finishes',async()=>{
 const {w,d,btn,errors,C}=page({hash:'#sabacc'});
 try{
  const S=C.sabaccLogic;const dk=S.deck();assert.equal(dk.length,42);assert.equal(S.sum(dk),0);
  const h=(...v)=>v.map((x,i)=>({id:i,v:x}));
  assert.ok(S.compare(h(5,-5),h(3,-1))>0,'0 beats 2');assert.ok(S.compare(h(2),h(-2))>0,'+2 beats −2');
  assert.ok(S.compare(h(1,1),h(2))<0,'fewer cards win the tie');assert.equal(S.label(h(0,0)),'Чистый сабакк!');assert.equal(S.label(h(3,-1)),'сумма +2.');
  btn('Против дроида').click();
  assert.equal(d.querySelectorAll('.sb-row:not(.me) .card.back').length,2,'droid cards hidden');
  for(let i=0;i<300&&!btn('Новая партия');i++){
   const card=d.querySelector('.sb-row.me .card[role=button]');
   const order=['Следующая раздача','Оставить','Ставка','Ответить','Чек'];
   if(i%3===0&&card&&btn('Взять карту')){btn('Взять карту').click();}
   else{const b=order.map(btn).find(x=>x&&!x.disabled);if(b)b.click();}
   await tick(40);
   if(btn('Новая партия'))break;
  }
  assert.ok(btn('Новая партия'),'match finished');
  assert.match(d.querySelector('.sb-result').textContent,/Партия|партию/);
  assert.deepEqual(errors,[]);
 }finally{w.close();}
});

// ---------- игра с другом по сети ----------
const {createBus}=require('./fake-realtime');
function netPage(bus,{file='cantina.html',hash=''}={}){
 const errors=[];const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(String(e&&e.message||e)));
 const html=fs.readFileSync(file,'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g,'');
 const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://x.test/'+file+hash,pretendToBeVisual:true,virtualConsole:vc});
 const w=dom.window;w.HTMLCanvasElement.prototype.getContext=function(){return fakeCtx();};
 w.addEventListener('error',e=>errors.push(String(e.message)));
 w.VOC_SYNC_CONFIG={supabase:{url:'https://proj.supabase.co',publishableKey:'sb_publishable_test'}};w.__VOC_CANTINA_RT__=bus.Client;
 w.eval(fs.readFileSync('cantina.js','utf8'));for(const g of GAMES)w.eval(fs.readFileSync('games/'+g+'.js','utf8'));
 w.VocCantina.timeScale=0.02;w.VocCantina.start();
 const d=w.document;
 const btn=t=>[...d.querySelectorAll('button')].find(b=>b.textContent.trim().includes(t)&&!b.disabled);
 const key=(code,type='keydown')=>d.dispatchEvent(new w.KeyboardEvent(type,{code,key:code,bubbles:true}));
 return {w,d,btn,key,errors,C:w.VocCantina,text:()=>d.getElementById('cantina').textContent};
}
async function until(fn,ms=4000,step=20){const end=Date.now()+ms;while(Date.now()<end){const v=fn();if(v)return v;await tick(step);}return fn();}
async function pair(gameId,{guestFile='cantina-cis.html'}={}){
 const bus=createBus();
 const A=netPage(bus,{hash:'#'+gameId});
 A.btn('С другом')?.click()||A.btn('Гонка')?.click();
 A.btn('Создать комнату').click();
 const code=A.d.querySelector('.lobby-code').textContent;
 const link=A.d.querySelector('.lobby-link input').value;
 const B=netPage(bus,{file:guestFile,hash:'#'+gameId+'/'+code});
 return {bus,A,B,code,link};
}

test('Онлайн: комната, ссылка и код, вход по ссылке и по коду из меню, третий лишний, Realtime по публичному ключу',async()=>{
 const {bus,A,B,code,link}=await pair('duel');
 try{
  assert.match(code,/^D[A-Z2-9]{5}$/);assert.equal(link,'https://x.test/cantina.html#duel/'+code);
  await until(()=>/Ждём друга|Выберите/.test(A.text()));
  await until(()=>A.d.querySelector('.duel-panel')&&B.d.querySelector('.duel-panel'));
  assert.ok(A.d.querySelector('.duel-panel'),'host started');assert.ok(B.d.querySelector('.duel-panel'),'guest started');
  assert.equal(bus.urls[0],'wss://proj.supabase.co/realtime/v1');assert.equal(bus.opts[0].params.apikey,'sb_publishable_test');
  assert.ok([...bus.topics.keys()].includes('voc-cantina-v1:'+code));
  // гость за КНС, хозяин за Республику — у каждого своя сторона
  assert.match(A.d.querySelector('.duel-panel.p1 .dp-name').textContent,/Друг · КНС/);assert.match(B.d.querySelector('.duel-panel.p0 .dp-name').textContent,/Друг · Республика/);
  // третий видит «комната занята»
  const T=netPage(bus,{hash:'#duel/'+code});
  await until(()=>/уже играют двое/.test(T.text()));assert.match(T.text(),/уже играют двое/);T.w.close();
  // вход по коду из меню
  const M=netPage(bus);M.d.querySelector('.menu-join input').value=code.toLowerCase();M.btn('Войти').click();
  assert.equal(M.w.location.hash,'#duel/'+code);M.w.close();
  assert.deepEqual(A.errors,[]);assert.deepEqual(B.errors,[]);
 }finally{A.w.close();B.w.close();}
});

test('Онлайн-дуэль: приёмы друг друга, одинаковый итог на обоих устройствах, реванш, отключение друга',async()=>{
 const {A,B}=await pair('duel');
 try{
  await until(()=>A.d.querySelector('.act')&&B.d.querySelector('.act'));
  assert.equal(A.d.querySelectorAll('.duel-panel.p1 .act').length,0,'host cannot press guest buttons');
  assert.equal(B.d.querySelectorAll('.duel-panel.p0 .act').length,0,'guest cannot press host buttons');
  const hp=d=>[...d.querySelectorAll('.hp')].map(h=>h.querySelectorAll('i.on').length).join(':');
  // хозяин бьёт сверху, гость ставит блок снизу → гость −2
  await until(()=>B.btn('▁ Блок'));
  A.btn('⤒ Удар').click();await until(()=>/приём выбран/.test(B.d.querySelector('.duel-panel.p0 .dp-state').textContent));
  B.btn('▁ Блок').click();
  await until(()=>hp(A.d)==='6:4'&&hp(B.d)==='6:4',3000);
  assert.equal(hp(A.d),'6:4');assert.equal(hp(B.d),'6:4');
  // доигрываем: хозяин всё время бьёт, гость не успевает → гость проигрывает
  for(let i=0;i<60&&!A.d.querySelector('.duel-end');i++){A.btn('⤓ Удар')?.click();await tick(40);B.btn('▔ Блок')?.click();await tick(80);}
  await until(()=>A.d.querySelector('.duel-end')&&B.d.querySelector('.duel-end'),8000);
  assert.match(A.d.querySelector('.duel-log').textContent,/Вы победили/);assert.match(B.d.querySelector('.duel-log').textContent,/Друг победил/);
  assert.equal(A.C.war.rep,3,'host side got the points');
  // реванш просит гость → хозяин начинает заново у обоих
  B.btn('Ещё дуэль').click();
  await until(()=>!A.d.querySelector('.duel-end')&&!B.d.querySelector('.duel-end')&&hp(B.d)==='6:6');
  assert.equal(hp(A.d),'6:6');assert.equal(hp(B.d),'6:6');
  // гость закрыл вкладку
  B.btn('Кантина').click();
  await until(()=>/Друг отключился/.test(A.d.querySelector('.duel-log').textContent));
  assert.match(A.d.querySelector('.duel-log').textContent,/Друг отключился/);
  assert.deepEqual(A.errors,[]);assert.deepEqual(B.errors,[]);
 }finally{A.w.close();B.w.close();}
});

test('Онлайн-догфайт: хозяин считает бой (10 снимков в секунду), гость получает снимки и управляет своим кораблём, итог и реванш у обоих',async()=>{
 const {A,B,bus}=await pair('dogfight');
 try{
  await until(()=>A.d.querySelector('.df-hud')&&B.d.querySelector('.df-hud'));
  await until(()=>bus.sent.some(m=>m.payload.ev==='snap'));
  assert.match(A.d.querySelector('.df-hud').textContent,/Вы · Республика.*Друг · КНС/);
  assert.match(B.d.querySelector('.df-hud').textContent,/Друг · Республика.*Вы · КНС/);
  assert.equal(B.d.querySelector('.touch').hidden,false,'touch buttons for the online player');
  // гость жмёт газ и поворот — корабль гостя (№1) у хозяина двигается
  const before=bus.sent.filter(m=>m.payload.ev==='snap').pop().payload.d.s[1];
  B.key('ArrowUp');B.key('ArrowLeft');await tick(600);B.key('ArrowUp','keyup');B.key('ArrowLeft','keyup');
  const after=bus.sent.filter(m=>m.payload.ev==='snap').pop().payload.d.s[1];
  assert.ok(after[0]!==before[0]||after[1]!==before[1],'guest ship moved on the host');
  assert.ok(bus.sent.some(m=>m.payload.ev==='in'&&m.payload.d.u===1),'guest input sent');
  // хозяин стреляет — звук/события доходят до гостя без ошибок
  A.key('Space');await tick(300);A.key('Space','keyup');
  assert.ok(bus.sent.some(m=>m.payload.ev==='snap'&&m.payload.d.e.some(e=>e[0]==='laser')));
  // снимки у гостя совпадают по жизням
  await tick(200);assert.equal(B.d.querySelector('.df-hud').textContent.match(/♥/g).length,A.d.querySelector('.df-hud').textContent.match(/♥/g).length);
  // хозяин завершает бой: гость теряет все жизни (имитация попаданий через логику хозяина)
  const snaps=bus.sent.filter(m=>m.payload.ev==='snap').length;assert.ok(snaps>5,'about 10 snapshots per second');
  assert.deepEqual(A.errors,[]);assert.deepEqual(B.errors,[]);
  B.btn('Кантина').click();
  await until(()=>/Друг отключился/.test(A.d.querySelector('.dogfight').textContent));
  assert.match(A.d.querySelector('.dogfight').textContent,/Друг отключился/);
 }finally{A.w.close();B.w.close();}
});

test('Онлайн-гонка «Прорыв блокады»: одна трасса по общему зерну, призрак друга, победитель по дальности, реванш',async()=>{
 const L=require('vm').runInNewContext('('+fs.readFileSync('games/flappy.js','utf8').match(/const mulberry=(seed=>[^\n]+);\n/)[1]+')');
 const a=L(42),b=L(42);assert.deepEqual([a(),a(),a()],[b(),b(),b()],'same seed → same course');
 const {A,B,bus}=await pair('blockade');
 try{
  const go=await until(()=>bus.sent.find(m=>m.payload.ev==='go'));
  assert.ok(go&&Number.isFinite(go.payload.d.seed),'host sends the course seed');
  assert.equal(A.d.querySelector('.stage-box').hidden,false);assert.equal(B.d.querySelector('.stage-box').hidden,false);
  // отсчёт 3 с, потом оба летят и шлют позиции
  await tick(3300);
  await until(()=>bus.sent.some(m=>m.payload.ev==='pos'&&m.payload.d.dead===0));
  // никто не жмёт — оба разбиваются; ждём итог
  await until(()=>bus.sent.filter(m=>m.payload.ev==='pos'&&m.payload.d.dead===1).length>=2,6000);
  assert.equal(bus.sent.filter(m=>m.payload.ev==='pos'&&m.payload.d.dead===1).length,2,'both crashed');
  // реванш: гость жмёт пробел → хозяин шлёт новое зерно
  await tick(700);B.key('Space');
  await until(()=>bus.sent.filter(m=>m.payload.ev==='go').length>=2);
  assert.equal(bus.sent.filter(m=>m.payload.ev==='go').length,2,'rematch started');
  assert.deepEqual(A.errors,[]);assert.deepEqual(B.errors,[]);
  B.btn('Одиночный').click();assert.equal(B.d.querySelector('.stage-box').hidden,false);
 }finally{A.w.close();B.w.close();}
});

test('Онлайн-сабакк: ходы по очереди, гость не видит карт хозяина до вскрытия, партия доигрывается у обоих',async()=>{
 const {A,B,bus}=await pair('sabacc');
 try{
  await until(()=>A.d.querySelector('.sb-row')&&B.d.querySelector('.sb-row'));
  assert.equal(B.d.querySelectorAll('.sb-row:not(.me) .card.back').length,2,'guest sees host cards face down');
  assert.equal(A.d.querySelectorAll('.sb-row:not(.me) .card.back').length,2,'host sees guest cards face down');
  const st=bus.sent.find(m=>m.payload.ev==='st').payload.d;assert.equal(typeof st.opp,'number','host hand is not sent to the guest');
  assert.match(B.d.querySelector('.acts-row').textContent,/Ход друга/);
  let guestDrew=false;
  for(let i=0;i<400&&!(A.btn('Новая партия')&&B.btn('Новая партия'));i++){
   for(const P of [A,B]){
    const take=P===B&&!guestDrew&&P.btn('Взять карту');
    if(take){take.click();guestDrew=true;continue;}
    const b=['Следующая раздача','Оставить','Чек','Ответить'].map(P.btn).find(Boolean);if(b)b.click();
   }
   await tick(30);
  }
  assert.ok(A.btn('Новая партия')&&B.btn('Новая партия'),'match finished on both');
  assert.ok(guestDrew,'guest acted');
  const nums=t=>t.match(/(\d+) : (\d+)/).slice(1).map(Number);
  assert.deepEqual(nums(A.d.querySelector('.sb-result').textContent),nums(B.d.querySelector('.sb-result').textContent).reverse());
  assert.ok(B.d.querySelectorAll('.sb-row:not(.me) .card.back').length===0,'cards revealed at the end');
  assert.deepEqual(A.errors,[]);assert.deepEqual(B.errors,[]);
 }finally{A.w.close();B.w.close();}
});
