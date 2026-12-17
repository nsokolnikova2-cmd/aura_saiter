'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('fs');
const {JSDOM}=require('jsdom');
const tick=ms=>new Promise(r=>setTimeout(r,ms));

function mainPage(){
 const dom=new JSDOM('<!doctype html><body><span id="siteTitle">VOICE OF CORUSCANT</span><footer class="voc-ticker-bar"><div class="voc-ticker-viewport" id="tickerViewport"><div class="voc-ticker-track" id="tickerTrack"><div><span class="voc-ticker-segment">Первая новость<span class="voc-ticker-sep">•</span></span><span class="voc-ticker-segment">Вторая новость<span class="voc-ticker-sep">•</span></span></div><div><span class="voc-ticker-segment">Первая новость<span class="voc-ticker-sep">•</span></span><span class="voc-ticker-segment">Вторая новость<span class="voc-ticker-sep">•</span></span></div></div></div></footer></body>',{runScripts:'outside-only',url:'https://x.test/index.html',pretendToBeVisual:true});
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

test('Easter egg: every 3 ticker loops an inconspicuous «news item» about a stray signal runs inside the ЭКСТРЕННЫЕ НОВОСТИ ticker; the logo only flickers/glitches for ~10 s every 2 minutes (no red caption); locked for 30 s after a loss; no search egg',async()=>{
 const src=fs.readFileSync('vendor/signal-egg.js','utf8');
 assert.match(src,/LOGO_MS=10000,LOGO_GAP=120000,LOGO_FIRST=60000/);assert.match(src,/TICKER_CYCLES=3/);assert.match(src,/animationiteration/);
 assert.doesNotMatch(src,/TICKER_GAP|isContentEditable/,'no fixed minute timer; flickers in edit mode too');
 assert.doesNotMatch(src.match(/prefers-reduced-motion[^}]*\}[^}]*\}/)[0],/voc-egg-flicker/,'the logo still flickers with reduced motion');
 assert.ok(!/::after|ПЕРЕХВАТ ▞|ПЕРЕХВАЧЕНО/.test(src),'no caption on the logo, no red plate in the ticker');
 assert.ok(!/archiveSearchBtn|reader-search|voc-egg-result/.test(src),'nothing in the archive search');
 const {w,logo,click,egg}=mainPage();const d=w.document;
 try{
  // Ticker.
  const before=d.getElementById('tickerTrack').innerHTML;
  w.VocSignalEgg.intercept();const items=[...d.querySelectorAll('#tickerTrack .voc-egg-intercept')];
  assert.equal(items.length,2,'in both copies of the looping ticker');
  for(const item of items){assert.ok(item.classList.contains('voc-ticker-segment'),'looks like a normal ticker item');assert.equal(item.parentElement.parentElement.id,'tickerTrack','inside the track, moving with the news');
   assert.match(item.textContent,/HN-7|сигнал|помех|эфир/i);assert.ok(item.querySelector('.voc-ticker-sep'),'keeps the • separator');assert.equal(item.getAttribute('role'),null);assert.equal(item.getAttribute('aria-label'),null);}
  assert.equal(items[0].textContent,items[1].textContent);
  w.VocSignalEgg.intercept();assert.equal(d.querySelectorAll('.voc-egg-intercept').length,2,'one at a time');
  // The site re-renders the ticker (data refresh): the item is put back at once.
  const segHtml=d.querySelector('#tickerTrack > div').innerHTML;
  d.getElementById('tickerTrack').innerHTML=`<div>${segHtml.replace(/<span class="voc-ticker-segment voc-egg-intercept"[^]*?<\/span><\/span>/,'<span class="voc-ticker-segment">Первая новость<span class="voc-ticker-sep">•</span></span>')}</div>`.repeat(2);
  assert.equal(d.querySelectorAll('.voc-egg-intercept').length,0);
  await tick(0);
  const again=[...d.querySelectorAll('#tickerTrack .voc-egg-intercept')];assert.equal(again.length,2,'survives a renderTicker() rewrite');assert.equal(again[0].textContent,items[0].textContent);
  items.splice(0,2,...again);
  items[1].click();assert.equal(d.querySelector('.voc-egg-intercept'),null);assert.equal(d.getElementById('tickerTrack').innerHTML,before,'original news restored');assert.ok(egg(),'a click opens the egg');
  const link=egg().querySelector('a');assert.equal(link.getAttribute('href'),'breach.html');
  link.addEventListener('click',e=>e.preventDefault());link.click();
  // Loop counting: nothing for 2 loops, the item on the 3rd, gone after one more loop; again after 3 more.
  egg().querySelector('button').click();
  const n=()=>d.querySelectorAll('.voc-egg-intercept').length;
  w.VocSignalEgg.lap();w.VocSignalEgg.lap();assert.equal(n(),0);
  w.VocSignalEgg.lap();assert.equal(n(),2,'every 3rd loop');
  w.VocSignalEgg.lap();assert.equal(n(),0,'runs for one loop, then the news is back');assert.equal(d.getElementById('tickerTrack').innerHTML,before);
  // The real trigger: the CSS loop event of the ticker track (events from children are ignored).
  const track=d.getElementById('tickerTrack'),fire=el=>el.dispatchEvent(new w.Event('animationiteration',{bubbles:true}));
  fire(track.querySelector('span'));fire(track.querySelector('span'));fire(track.querySelector('span'));assert.equal(n(),0);
  fire(track);fire(track);assert.equal(n(),0);fire(track);assert.equal(n(),2);w.VocSignalEgg.restore();
  w.VocSignalEgg.reveal();
  assert.ok(Number(w.sessionStorage.getItem('voc_breach_ticket'))>0,'ticket for the game');
  egg().querySelector('button').click();
  // Logo.
  click();assert.equal(egg(),null,'a single normal click does nothing');
  for(let i=0;i<8;i++)click();assert.equal(egg(),null,'no 5-click shortcut');
  for(const key of [...'кнс',...'cis',...'ryc'])d.dispatchEvent(new w.KeyboardEvent('keydown',{key,bubbles:true}));assert.equal(egg(),null,'no typing shortcut');
  assert.doesNotMatch(fs.readFileSync('vendor/signal-egg.js','utf8'),/keydown|clicks\.length/);
  logo.contentEditable='true';w.VocSignalEgg.flicker();assert.ok(logo.classList.contains('voc-egg-flicker'),'header glitch is on, even in edit mode');
  click();assert.ok(egg(),'a click during the glitch reveals the egg');egg().querySelector('button').click();
  // After a loss the channel is closed.
  w.localStorage.setItem('voc_breach_lock',String(Date.now()+30000));
  w.VocSignalEgg.flicker();click();
  assert.ok(egg());assert.equal(egg().querySelector('a'),null,'no link while locked');assert.match(egg().textContent,/канал закрыт СБ Республики · повтор через 0:(30|29)/);
 }finally{w.close();}
});

test('Breach game: only via the egg; harder frequency (4 rounds, decoys, 2 s hold) then a Fallout-style terminal (14 words, 3 attempts, SB trace); sounds; win → signal.html',async()=>{
 const src=fs.readFileSync('breach.js','utf8');
 assert.match(src,/HOLD_MS=2000,ATTEMPTS=3,WORD_COUNT=14,BRACKETS=3,RESTORE_CHANCE=\.12,TRACE_MS=60000/);
 assert.match(src,/AudioContext\|\|window\.webkitAudioContext/);assert.ok(!/\.(mp3|wav|ogg)['"]/.test(src),'synthesized sounds, no files');
 let p=breachPage({ticket:false});
 try{assert.deepEqual(p.hook.went,['index.html'],'no ticket — back to the main site');}finally{p.w.close();}
 p=breachPage();const {w,d,hook,button,text}=p;
 try{
  assert.match(text(),/ПОПЫТКА ДОСТУПА/);assert.equal(w.sessionStorage.getItem('voc_breach_run'),'1');
  button('Начать взлом').click();
  assert.match(d.querySelector('.snd').textContent,/Звук вкл/);d.querySelector('.snd').click();assert.match(d.querySelector('.snd').textContent,/Звук выкл/);
  assert.equal(w.localStorage.getItem('voc_breach_mute'),'1');d.querySelector('.snd').click();
  for(let round=1;round<=4;round++){
   assert.match(text(),new RegExp('РАУНД '+round+'/4'));
   const decoys=hook.decoys();assert.ok(decoys.length>=1&&decoys.every(x=>Math.abs(x-hook.target())>=200),'decoys away from the real signal');
   if(round===1){const s=d.querySelector('input[type=range]');s.value=String(decoys[0]);await tick(400);assert.equal(d.querySelector('.hold span').style.width,'0%','a decoy never locks');}
   const until=Date.now()+5000;
   while(/ЧАСТОТА · РАУНД /.test(text())&&Date.now()<until){const s=d.querySelector('input[type=range]');if(s)s.value=String(Math.round(hook.target()));await tick(40);}
   assert.match(text(),round<4?/захвачена/:/канал ретранслятора открыт/);
   await tick(round<4?1200:1400);
  }
  assert.match(text(),/ЭТАП 2\/2 · ТЕРМИНАЛ/);assert.match(text(),/Осталось попыток: ■ ■ ■(?! ■)/);assert.match(text(),/Трассировка СБ: 1:00/);
  const words=[...d.querySelectorAll('.w')];assert.equal(words.length,14);assert.equal(d.querySelectorAll('.b').length,3);assert.ok(words.every(x=>x.textContent.length===6));
  assert.equal(d.querySelectorAll('.ln').length,32);assert.ok([...d.querySelectorAll('.ln .code')].every(x=>x.textContent.length===12));
  const pw=hook.password();const wrong=words.find(x=>x.dataset.word!==pw);
  wrong.click();assert.match(d.querySelector('.log').textContent,new RegExp('Отказ в доступе.*Совпадений: '+w.VocBreach.likeness(wrong.dataset.word,pw)+'/6'));
  assert.match(text(),/Осталось попыток: ■ ■ □/);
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
  for(let i=0;i<3;i++)wrong[i].click();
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
 assert.match(html,/<a class="hack-mini" id="hackMain" href="breach.html" data-breach="main"[^>]*>.*Взлом сети Республики<\/a>/,'update 84: a small link, «Кантина КНС» stays the big strip');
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

test('Breach sounds: realistic synthesized radio/terminal sounds (static + heterodyne whistle, key clicks, relay, CRT hum, modem, siren) with a valid Web Audio graph',async()=>{
 const src=fs.readFileSync('breach.js','utf8');
 for(const part of ['whistle','crackle','function key(','function relay(','startHum','function modem(','createConvolver','createDynamicsCompressor'])assert.ok(src.includes(part),part);
 const errors=[],count={start:0};
 const param=v=>({value:v,setValueAtTime(x,t){if(!Number.isFinite(x)||!Number.isFinite(t))errors.push('setValue '+x);},exponentialRampToValueAtTime(x){if(!(x>0))errors.push('exp ramp to '+x);},setTargetAtTime(x,t,c){if(!Number.isFinite(x)||!(c>0))errors.push('target '+x);}});
 const node=props=>new Proxy({connect(d){if(!d||(typeof d.connect!=='function'&&!('setTargetAtTime' in d)))errors.push('connect');return d;},start(){count.start++;},stop(){},...props},
  {get(o,k){if(k in o||typeof k==='symbol')return o[k];errors.push('unknown '+String(k));},set(o,k,v){if(!(k in o))errors.push('set '+String(k));o[k]=v;return true;}});
 class AC{constructor(){Object.assign(this,{currentTime:0,sampleRate:48000,state:'running',destination:{connect(){}}});}resume(){return Promise.resolve();}
  createGain(){return node({gain:param(1)});}createOscillator(){return node({type:'sine',frequency:param(440),detune:param(0)});}
  createBiquadFilter(){return node({type:'lowpass',frequency:param(350),Q:param(1)});}createBufferSource(){return node({buffer:null,loop:false});}
  createConvolver(){return node({buffer:null});}createDynamicsCompressor(){return node({threshold:param(-24),ratio:param(12)});}
  createBuffer(c,l){if(!(l>0)||!Number.isInteger(l))errors.push('buffer '+l);const d=Array.from({length:c},()=>new Float32Array(l));return {getChannelData:i=>d[i]};}}
 const html=fs.readFileSync('breach.html','utf8').replace(/<script[^>]*src=[^>]*><\/script>/g,'');
 const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://x.test/breach.html',pretendToBeVisual:true});
 const w=dom.window;w.AudioContext=AC;const hook={went:[],go:u=>hook.went.push(u)};w.__VOC_BREACH_TEST__=hook;w.sessionStorage.setItem('voc_breach_ticket',String(Date.now()));
 w.eval(fs.readFileSync('breach.js','utf8'));const d=w.document;
 try{
  [...d.querySelectorAll('button')].find(b=>b.textContent.trim()==='Начать взлом').click();
  for(let i=0;i<12;i++){const s=d.querySelector('input[type=range]');if(s)s.value=String(Math.round(hook.target()));await tick(80);}
  hook.terminal();const pw=hook.password(),words=[...d.querySelectorAll('.w')];
  words[0].dispatchEvent(new w.Event('mouseenter'));words.find(x=>x.dataset.word!==pw).click();d.querySelector('.b').click();
  words.find(x=>x.dataset.word===pw).click();await tick(800);hook.fail('x');d.querySelector('.snd').click();
  assert.deepEqual([...new Set(errors)],[]);assert.ok(count.start>100,'sounds were actually scheduled');
 }finally{w.close();}
});
