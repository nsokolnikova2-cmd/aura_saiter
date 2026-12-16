'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('fs');
const {JSDOM}=require('jsdom');
const tick=ms=>new Promise(r=>setTimeout(r,ms));

function mainPage(){
 const dom=new JSDOM('<!doctype html><body><span id="siteTitle">VOICE OF CORUSCANT</span><button id="archiveSearchBtn" class="holonet-pill">🔍 Поиск</button></body>',{runScripts:'outside-only',url:'https://x.test/index.html',pretendToBeVisual:true});
 const w=dom.window;w.eval(fs.readFileSync('vendor/signal-egg.js','utf8'));
 const logo=w.document.getElementById('siteTitle');
 return {w,logo,click:()=>logo.dispatchEvent(new w.MouseEvent('click',{bubbles:true,cancelable:true})),egg:()=>w.document.querySelector('.voc-egg')};
}
function breachPage({ticket=true,run=false,lock=0}={}){
 const html=fs.readFileSync('breach.html','utf8').replace(/<script[^>]*src=[^>]*><\/script>/g,'');
 const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://x.test/breach.html',pretendToBeVisual:true});
 const w=dom.window;const hook={went:[]};hook.go=url=>hook.went.push(url);w.__VOC_BREACH_TEST__=hook;
 if(ticket)w.sessionStorage.setItem('voc_breach_ticket',String(Date.now()));
 if(run)w.sessionStorage.setItem('voc_breach_run','1');
 if(lock)w.localStorage.setItem('voc_breach_lock',String(Date.now()+lock));
 w.eval(fs.readFileSync('breach.js','utf8'));
 const d=w.document;const button=text=>[...d.querySelectorAll('button,a')].find(b=>b.textContent.trim()===text);
 return {w,d,hook,button,text:()=>d.getElementById('breach').textContent};
}

test('Easter egg: the logo glitches for ~10 s every minute; one click then opens the way to the breach game; locked for 30 s after a loss',()=>{
 const src=fs.readFileSync('vendor/signal-egg.js','utf8');
 assert.match(src,/FLICKER_MS=10000,GAP_MIN=55000,GAP_SPREAD=10000,FIRST_MS=30000/);
 const {w,logo,click,egg}=mainPage();
 try{
  click();assert.equal(egg(),null,'a single normal click does nothing');
  w.VocSignalEgg.flicker();assert.ok(logo.classList.contains('voc-egg-flicker'),'header glitch is on');
  click();assert.ok(egg(),'a click during the glitch reveals the egg');
  const link=egg().querySelector('a');assert.equal(link.getAttribute('href'),'breach.html');
  link.addEventListener('click',e=>e.preventDefault());link.click();
  assert.ok(Number(w.sessionStorage.getItem('voc_breach_ticket'))>0,'ticket for the game');
  egg().querySelector('button').click();
  // After a loss the channel is closed.
  w.localStorage.setItem('voc_breach_lock',String(Date.now()+30000));
  for(let i=0;i<5;i++)click();
  assert.ok(egg());assert.equal(egg().querySelector('a'),null,'no link while locked');assert.match(egg().textContent,/канал закрыт СБ Республики · повтор через 0:(30|29)/);
 }finally{w.close();}
});

test('Easter egg in search: the «🔍 Поиск» button and the archive search field glitch too; secret queries show a «посторонний сигнал»',async()=>{
 const {w,click,egg}=mainPage();const d=w.document;
 try{
  let opened=0;const pill=d.getElementById('archiveSearchBtn');pill.addEventListener('click',()=>opened++);
  pill.click();assert.equal(opened,1);assert.equal(egg(),null,'normally the button just opens the search');
  // Archive search panel (as built by reader-ui.js).
  const panel=d.createElement('div');panel.innerHTML='<form class="reader-search"><input type="search" placeholder="Слова из заголовка или текста"></form><p></p><ol class="reader-results"></ol>';d.body.append(panel);
  const field=panel.querySelector('input');
  w.VocSignalEgg.flicker();
  assert.ok(pill.classList.contains('voc-egg-flicker'));assert.ok(field.classList.contains('voc-egg-flicker-field'));assert.match(field.placeholder,/ПЕРЕХВАТ/);
  pill.click();assert.equal(opened,1,'during the glitch the search does not open');assert.ok(egg(),'…the egg does');
  egg().querySelector('button').click();
  field.click();assert.ok(egg(),'a click on the glitching search field also reveals it');egg().querySelector('button').click();
  // Secret query.
  const type=v=>{field.value=v;field.dispatchEvent(new w.Event('input',{bubbles:true}));};
  type('Абрегадо');assert.equal(panel.querySelector('.voc-egg-result'),null);
  type('КНС');const hit=panel.querySelector('.voc-egg-result');assert.ok(hit);assert.match(hit.textContent,/ПОСТОРОННИЙ СИГНАЛ/);
  assert.equal(hit.nextElementSibling,panel.querySelector('.reader-results'),'above the real results, which stay');
  type('перехват ');assert.equal(panel.querySelectorAll('.voc-egg-result').length,1);
  hit.click();assert.ok(egg());assert.equal(egg().querySelector('a').getAttribute('href'),'breach.html');egg().querySelector('button').click();
  type('Флот');assert.equal(panel.querySelector('.voc-egg-result'),null);
 }finally{w.close();}
});

test('Breach game: only via the egg; frequency (3 rounds) then a Fallout-style password terminal; win → signal.html',async()=>{
 let p=breachPage({ticket:false});
 try{assert.deepEqual(p.hook.went,['index.html'],'no ticket — back to the main site');}finally{p.w.close();}
 p=breachPage();const {w,d,hook,button,text}=p;
 try{
  assert.match(text(),/ПОПЫТКА ДОСТУПА/);assert.equal(w.sessionStorage.getItem('voc_breach_run'),'1');
  button('Начать взлом').click();
  for(let round=1;round<=3;round++){
   assert.match(text(),new RegExp('РАУНД '+round+'/3'));
   const until=Date.now()+4000;
   while(/ЧАСТОТА · РАУНД /.test(text())&&Date.now()<until){const s=d.querySelector('input[type=range]');if(s)s.value=String(Math.round(hook.target()));await tick(40);}
   assert.match(text(),round<3?/захвачена/:/канал ретранслятора открыт/);
   await tick(round<3?1200:1400);
  }
  assert.match(text(),/ЭТАП 2\/2 · ТЕРМИНАЛ/);assert.match(text(),/Осталось попыток: ■ ■ ■ ■/);
  const words=[...d.querySelectorAll('.w')];assert.equal(words.length,10);assert.ok(words.every(x=>x.textContent.length===6));
  assert.equal(d.querySelectorAll('.ln').length,32);assert.ok([...d.querySelectorAll('.ln .code')].every(x=>x.textContent.length===12));
  const pw=hook.password();const wrong=words.find(x=>x.dataset.word!==pw);
  wrong.click();assert.match(d.querySelector('.log').textContent,new RegExp('Отказ в доступе.*Совпадений: '+w.VocBreach.likeness(wrong.dataset.word,pw)+'/6'));
  assert.match(text(),/Осталось попыток: ■ ■ ■ □/);
  d.querySelector('.b').click();assert.ok(d.querySelector('.b.spent'));assert.match(d.querySelector('.log').textContent,/Заглушка удалена|Попытки восстановлены/);
  words.find(x=>x.dataset.word===pw).click();assert.match(d.querySelector('.log').textContent,/Пароль принят/);
  await tick(900);assert.match(text(),/ДОСТУП РАЗРЕШЁН/);
  await tick(2000);assert.deepEqual(hook.went,['signal.html']);
  assert.equal(w.sessionStorage.getItem('voc_breach_ticket'),null);assert.equal(w.sessionStorage.getItem('voc_shadow_boot'),'1');
 }finally{w.close();}
});

test('Breach game: losing shows «У вас ничего не вышло, попробуйте ещё» and closes the channel for 30 s; reload mid-game counts as a loss',async()=>{
 let p=breachPage();
 try{
  p.hook.terminal();const pw=p.hook.password();
  const wrong=[...p.d.querySelectorAll('.w')].filter(x=>x.dataset.word!==pw);
  for(let i=0;i<4;i++)wrong[i].click();
  assert.match(p.d.querySelector('.log').textContent,/ПОСЛЕДНЯЯ ПОПЫТКА.*Терминал заблокирован/);
  await tick(1300);
  assert.match(p.text(),/ДОСТУП ЗАПРЕЩЁН.*У вас ничего не вышло, попробуйте ещё\..*Терминал заблокирован.*Канал закрыт: 0:(30|29)/);
  assert.equal(p.button('← Вернуться на «Голос Корусанта»').getAttribute('href'),'index.html');
  assert.equal(p.w.sessionStorage.getItem('voc_breach_ticket'),null,'the egg must be found again');
  const lock=Number(p.w.localStorage.getItem('voc_breach_lock'))-Date.now();assert.ok(lock>28000&&lock<=30000);
 }finally{p.w.close();}
 p=breachPage({ticket:false,lock:12000});
 try{assert.match(p.text(),/У вас ничего не вышло.*Канал закрыт: 0:1[12]/);assert.deepEqual(p.hook.went,[]);}finally{p.w.close();}
 p=breachPage({run:true});
 try{assert.match(p.text(),/Соединение прервано/);assert.ok(Number(p.w.localStorage.getItem('voc_breach_lock'))>Date.now());}finally{p.w.close();}
});
