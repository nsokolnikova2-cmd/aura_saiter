'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('fs');
const {JSDOM}=require('jsdom');
const tick=ms=>new Promise(r=>setTimeout(r,ms));

function mainPage(){
 const dom=new JSDOM('<!doctype html><body><span id="siteTitle">VOICE OF CORUSCANT</span><footer class="voc-ticker-bar"><div class="voc-ticker-viewport" id="tickerViewport"><div class="voc-ticker-track" id="tickerTrack"></div></div></footer></body>',{runScripts:'outside-only',url:'https://x.test/index.html',pretendToBeVisual:true});
 const w=dom.window;w.eval(fs.readFileSync('vendor/signal-egg.js','utf8'));
 const logo=w.document.getElementById('siteTitle');
 return {w,logo,click:()=>logo.dispatchEvent(new w.MouseEvent('click',{bubbles:true,cancelable:true})),egg:()=>w.document.querySelector('.voc-egg')};
}
function breachPage({ticket=true,run=false,lock=0}={}){
 const html=fs.readFileSync('breach.html','utf8').replace(/<script[^>]*src=[^>]*><\/script>/g,'');
 const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://x.test/breach.html',pretendToBeVisual:true});
 const w=dom.window;const hook={went:[]};hook.go=url=>hook.went.push(url);w.__VOC_BREACH_TEST__=hook;
 if(ticket)w.sessionStorage.setItem('voc_breach_ticket',ticket===true?String(Date.now()):ticket);
 if(run)w.sessionStorage.setItem('voc_breach_run','1');
 if(lock)w.localStorage.setItem('voc_breach_lock',String(Date.now()+lock));
 w.eval(fs.readFileSync('breach.js','utf8'));
 const d=w.document;const button=text=>[...d.querySelectorAll('button,a')].find(b=>b.textContent.trim()===text);
 return {w,d,hook,button,text:()=>d.getElementById('breach').textContent};
}

test('Easter egg: a «перехват» runs through the ЭКСТРЕННЫЕ НОВОСТИ ticker every minute, the logo glitches for ~10 s every 2 minutes; locked for 30 s after a loss; no search egg',()=>{
 const src=fs.readFileSync('vendor/signal-egg.js','utf8');
 assert.match(src,/LOGO_MS=10000,LOGO_GAP=120000/);assert.match(src,/TICKER_PASS_MS=16000,TICKER_GAP=60000/);
 assert.ok(!/archiveSearchBtn|reader-search|voc-egg-result/.test(src),'nothing in the archive search');
 const {w,logo,click,egg}=mainPage();const d=w.document;
 try{
  // Ticker.
  w.VocSignalEgg.intercept();const item=d.querySelector('#tickerViewport .voc-egg-intercept');assert.ok(item,'the intercept runs through the ticker');
  assert.match(item.textContent,/ПЕРЕХВАЧЕНО/);w.VocSignalEgg.intercept();assert.equal(d.querySelectorAll('.voc-egg-intercept').length,1,'one at a time');
  item.click();assert.equal(d.querySelector('.voc-egg-intercept'),null);assert.ok(egg(),'a click opens the egg');
  const link=egg().querySelector('a');assert.equal(link.getAttribute('href'),'breach.html');
  link.addEventListener('click',e=>e.preventDefault());link.click();
  assert.ok(Number(w.sessionStorage.getItem('voc_breach_ticket'))>0,'ticket for the game');
  egg().querySelector('button').click();
  // Logo.
  click();assert.equal(egg(),null,'a single normal click does nothing');
  w.VocSignalEgg.flicker();assert.ok(logo.classList.contains('voc-egg-flicker'),'header glitch is on');
  click();assert.ok(egg(),'a click during the glitch reveals the egg');egg().querySelector('button').click();
  // After a loss the channel is closed.
  w.localStorage.setItem('voc_breach_lock',String(Date.now()+30000));
  for(let i=0;i<5;i++)click();
  assert.ok(egg());assert.equal(egg().querySelector('a'),null,'no link while locked');assert.match(egg().textContent,/канал закрыт СБ Республики · повтор через 0:(30|29)/);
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

test('Reverse breach from the КНС channel: an open «ВЗЛОМ СЕТИ РЕСПУБЛИКИ» on signal.html leads to the same game; win → index.html, loss → own 30 s lock, back to the КНС channel',async()=>{
 const html=fs.readFileSync('signal.html','utf8');
 assert.match(html,/<a class="hack-strip" id="hackMain" href="breach.html" data-breach="main">.*ВЗЛОМ СЕТИ РЕСПУБЛИКИ/);
 assert.ok(!/href="index.html" target="_blank"/.test(html),'the footer link also goes through the breach');
 assert.match(fs.readFileSync('signal-page.js','utf8'),/sessionStorage\.setItem\('voc_breach_ticket','main:'\+Date\.now\(\)\)/);
 let p=breachPage({ticket:'main:'+Date.now()});
 try{
  assert.equal(p.hook.mode,'main');assert.ok(p.d.body.classList.contains('mode-main'));
  assert.match(p.text(),/ВЗЛОМ СЕТИ РЕСПУБЛИКИ.*источник: ретранслятор КНС/);assert.equal(p.button('Отключиться').getAttribute('href'),'signal.html');
  p.hook.terminal();const pw=p.hook.password();[...p.d.querySelectorAll('.w')].find(x=>x.dataset.word===pw).click();
  await tick(900);assert.match(p.text(),/ДОСТУП РАЗРЕШЁН.*вы в сети Республики/);
  await tick(2000);assert.deepEqual(p.hook.went,['index.html']);
 }finally{p.w.close();}
 p=breachPage({ticket:'main:'+Date.now()});
 try{
  p.hook.fail('Терминал заблокирован: пароль не подобран.');
  assert.match(p.text(),/У вас ничего не вышло, попробуйте ещё\..*Канал закрыт: 0:(30|29).*начните взлом снова из канала КНС/i);
  assert.equal(p.button('← Вернуться в канал КНС').getAttribute('href'),'signal.html');
  assert.ok(Number(p.w.localStorage.getItem('voc_breach_lock_main'))>Date.now());assert.equal(p.w.localStorage.getItem('voc_breach_lock'),null,'the hidden egg is not locked by it');
 }finally{p.w.close();}
});
