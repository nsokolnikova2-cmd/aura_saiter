/* «Попытка доступа» — мини-игра перед теневой страницей КНС (signal.html).
   Открывается только по пасхалке с «Голоса Корусанта» (vendor/signal-egg.js кладёт «билет» в sessionStorage).
   Этап 1 — поймать частоту ретранслятора (3 раунда). Этап 2 — подобрать пароль терминала, как в Fallout (4 попытки).
   Проигрыш — экран «У вас ничего не вышло, попробуйте ещё» и закрытый на 30 секунд канал; пасхалку надо найти заново.
   Прямая ссылка signal.html (для КНС и редакторов) работает без игры.
   Режим «main» (билет 'main:<время>'): открытый взлом в обратную сторону — из канала КНС на «Голос Корусанта» (index.html). */
(function(){
 'use strict';
 const TICKET='voc_breach_ticket',RUN='voc_breach_run',LOCK='voc_breach_lock',LOCK_MS=30000,TICKET_MS=10*60*1000;
 const WORDS=['КОРПУС','ДРОИДЫ','ЛЕГИОН','ВЕКТОР','ПРОТОН','ФАНТОМ','ГРАНИТ','КОМПАС','СИГНАЛ','КОНВОЙ','МАЯЧОК','ОРБИТА','КОМЕТА','ЗАСЛОН',
  'ТРИБУН','ДЖЕДАЙ','ПИЛОТЫ','РАДАРЫ','ЛАЗЕРЫ','ПЛАЗМА','ФРЕГАТ','КАТЕРА','ЭСКОРТ','ДЕСАНТ','ЗАСАДА','РЕЙДЕР','ПРИКАЗ','ПАРОЛЬ','ТРОФЕЙ'].filter(w=>w.length===6);
 const ROUNDS=[{tol:42,time:25,drift:0},{tol:28,time:22,drift:0},{tol:18,time:20,drift:1}];
 const HOLD_MS=1500,ATTEMPTS=4,LINES=16,WIDTH=12,JUNK='!@#$%^&*-_=+;:\'",./?|\\~`';
 const test=window.__VOC_BREACH_TEST__||null;
 const random=test?.random||Math.random;
 const root=document.getElementById('breach');
 const store={get:(s,k)=>{try{return s.getItem(k);}catch(_){return null;}},set:(s,k,v)=>{try{s.setItem(k,v);}catch(_){}},del:(s,k)=>{try{s.removeItem(k);}catch(_){}}};
 const ss=(()=>{try{return window.sessionStorage;}catch(_){return null;}})(),ls=(()=>{try{return window.localStorage;}catch(_){return null;}})();
 const pick=list=>list[Math.floor(random()*list.length)];
 const shuffle=list=>{const a=list.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;};
 const likeness=(a,b)=>[...a].filter((ch,i)=>b[i]===ch).length;
 const rawTicket=String(store.get(ss,TICKET)||'');
 const mode=rawTicket.startsWith('main:')?'main':'signal';
 const ticketAt=Number(mode==='main'?rawTicket.slice(5):rawTicket)||0;
 const LOCK_KEY=mode==='main'?LOCK+'_main':LOCK;
 const TEXT={
  signal:{title:'▚ ПОПЫТКА ДОСТУПА ▞',doc:'Посторонний сигнал',
   lines:['> цель: ретранслятор Голонета HN-7 · «Голос Корусанта»','> защита: шифр Пресс-службы Республики, уровень 3','> этап 1: поймать частоту канала','> этап 2: подобрать пароль терминала','> предупреждение: при провале СБ Республики закроет канал'],
   opened:'> канал ретранслятора открыт',win:['> подпись «Голоса Корусанта» подменена','> перенаправление в канал Конфедерации Независимых Систем…'],
   target:'signal.html',home:'index.html',back:'← Вернуться на «Голос Корусанта»',
   wait:'Когда отсчёт закончится, ищите сигнал на «Голосе Корусанта» заново.',open:'Канал снова открыт. Ищите сигнал на «Голосе Корусанта» — пасхалку придётся найти заново.'},
  main:{title:'▚ ВЗЛОМ СЕТИ РЕСПУБЛИКИ ▞',doc:'Взлом сети Республики',
   lines:['> источник: ретранслятор КНС · канал «Перехваченные данные»','> цель: сеть Пресс-службы Республики · «Голос Корусанта»','> этап 1: поймать частоту Голонета Республики','> этап 2: подобрать пароль терминала','> предупреждение: при провале СБ Республики отследит канал'],
   opened:'> узел Голонета Республики открыт',win:['> вы в сети Республики под чужой подписью','> открываю «Голос Корусанта»…'],
   target:'index.html',home:'signal.html',back:'← Вернуться в канал КНС',
   wait:'Когда отсчёт закончится, начните взлом снова из канала КНС.',open:'Канал снова открыт. Начните взлом заново из канала КНС.'}
 };
 const T=TEXT[mode];
 const lockLeft=()=>Math.max(0,Number(store.get(ls,LOCK_KEY)||0)-Date.now());
 const timers=new Set();
 const later=(fn,ms)=>{const id=setTimeout(()=>{timers.delete(id);fn();},ms);timers.add(id);return id;};
 const every=(fn,ms)=>{const id=setInterval(fn,ms);timers.add(id);return id;};
 const stopAll=()=>{for(const id of timers){clearTimeout(id);clearInterval(id);}timers.clear();};
 function $(tag,attrs={},...kids){
  const node=document.createElement(tag);
  for(const [k,v] of Object.entries(attrs||{})){if(v==null||v===false)continue;if(k==='class')node.className=v;else if(k.startsWith('on'))node.addEventListener(k.slice(2),v);else node.setAttribute(k,v===true?'':v);}
  for(const kid of kids.flat())if(kid!=null&&kid!==false)node.append(kid.nodeType?kid:document.createTextNode(String(kid)));
  return node;
 }
 const screen=(...kids)=>{stopAll();root.replaceChildren(...kids);const focus=root.querySelector('[autofocus],button,input,[tabindex="0"]');focus?.focus({preventScroll:true});};
 const go=url=>test?.go?test.go(url):window.location.replace(url);
 const out=()=>go(T.home);

 // ---------- вход ----------
 function start(){
  if(mode==='main'){document.body.classList.add('mode-main');document.title=T.doc;}
  if(lockLeft()>0){failScreen('');return;}
  if(!ticketAt||Date.now()-ticketAt>TICKET_MS){out();return;}
  // Обновили страницу посреди взлома — соединение «оборвалось».
  if(store.get(ss,RUN)==='1'){fail('Соединение прервано посреди взлома.');return;}
  store.set(ss,RUN,'1');
  intro();
 }
 function intro(){
  screen($('section',{class:'term intro'},$('h1',{},T.title),
   T.lines.map((t,i)=>$('p',{class:'type',style:'animation-delay:'+(i*.3)+'s'},t)),
   $('div',{class:'acts'},$('button',{class:'btn',type:'button',autofocus:true,onclick:()=>frequency(0)},'Начать взлом'),$('a',{class:'btn ghost',href:T.home,onclick:abandon},'Отключиться'))));
 }
 function abandon(){store.del(ss,RUN);store.del(ss,TICKET);}

 // ---------- этап 1: частота ----------
 function frequency(round){
  const cfg=ROUNDS[round];
  let target=120+Math.floor(random()*760),held=0,left=cfg.time*1000,phase=0;
  if(test)test.target=()=>target;
  const slider=$('input',{type:'range',min:'0',max:'1000',step:'1',value:String(round%2?900:100),'aria-label':'Частота','aria-describedby':'brQuality'});
  const bars=Array.from({length:36},()=>$('i',{}));
  const quality=$('b',{id:'brQuality'}),mhz=$('span',{class:'mhz'}),timer=$('span',{class:'timer'}),hold=$('div',{class:'hold'},$('span',{}));
  const nudge=d=>{slider.value=String(Math.min(1000,Math.max(0,Number(slider.value)+d)));};
  screen($('section',{class:'term freq'},
   $('header',{class:'th'},$('span',{},'ЭТАП 1/2 · ЧАСТОТА · РАУНД '+(round+1)+'/'+ROUNDS.length),timer),
   $('p',{class:'hint'},'Крутите настройку, пока шум не станет ровной волной, и удержите сигнал полторы секунды.'+(cfg.drift?' Внимание: канал «плывёт».':'')),
   $('div',{class:'scope',role:'img','aria-label':'Осциллограф'},bars),
   $('div',{class:'readout'},mhz,$('span',{},'сигнал: ',quality)),hold,
   $('div',{class:'tune'},$('button',{class:'btn ghost',type:'button','aria-label':'Ниже',onclick:()=>nudge(-5)},'‹'),slider,$('button',{class:'btn ghost',type:'button','aria-label':'Выше',onclick:()=>nudge(5)},'›'))));
  slider.focus({preventScroll:true});
  const step=80;
  const frame=()=>{
   if(cfg.drift){target+=Math.sin(Date.now()/900)*1.6;target=Math.min(960,Math.max(40,target));}
   const value=Number(slider.value),gap=Math.abs(value-target),close=Math.max(0,1-gap/260);
   phase+=.55;
   bars.forEach((bar,i)=>{const wave=.5+.45*Math.sin(i*.55+phase),noise=random();bar.style.height=Math.round(8+86*(wave*close+noise*(1-close)))+'%';});
   quality.textContent=Math.round(close*100)+'%';mhz.textContent=(118+value/10).toFixed(1)+' МГц';
   held=gap<=cfg.tol?held+step:0;hold.firstChild.style.width=Math.min(100,held/HOLD_MS*100)+'%';root.classList.toggle('locked-on',gap<=cfg.tol);
   left-=step;timer.textContent='0:'+String(Math.max(0,Math.ceil(left/1000))).padStart(2,'0');
   if(held>=HOLD_MS){stopAll();root.classList.remove('locked-on');
    if(round+1<ROUNDS.length){screen($('section',{class:'term ok'},$('p',{class:'big'},'> частота '+(118+value/10).toFixed(1)+' МГц захвачена'),$('p',{},'> следующий канал…')));later(()=>frequency(round+1),1100);}
    else{screen($('section',{class:'term ok'},$('p',{class:'big'},T.opened),$('p',{},'> подключение к терминалу Пресс-службы…')));later(terminal,1300);}
    return;}
   if(left<=0){root.classList.remove('locked-on');fail('Сигнал потерян: частота не поймана вовремя.');}
  };
  frame();every(frame,step);
 }

 // ---------- этап 2: терминал (как в Fallout) ----------
 function terminal(){
  const password=pick(WORDS);
  const others=shuffle(WORDS.filter(w=>w!==password));
  const close=others.filter(w=>likeness(w,password)>0).slice(0,6),rest=others.filter(w=>!close.includes(w));
  const words=shuffle([password,...close,...rest].slice(0,10));
  if(test)test.password=()=>password;
  let attempts=ATTEMPTS,done=false;
  const total=LINES*2;
  const wordLines=new Set(shuffle([...Array(total).keys()]).slice(0,words.length));
  const free=[...Array(total).keys()].filter(i=>!wordLines.has(i));
  const bracketLines=new Set(shuffle(free).slice(0,5));
  const junk=n=>Array.from({length:n},()=>JUNK[Math.floor(random()*JUNK.length)]).join('');
  const log=$('div',{class:'log','aria-live':'polite'});
  const left=$('span',{class:'tries'});
  const showTries=()=>{left.textContent='Осталось попыток: '+'■ '.repeat(attempts).trim()+(attempts<ATTEMPTS?' '+'□ '.repeat(ATTEMPTS-attempts).trim():'');};
  const say=(...lines)=>{for(const t of lines)log.append($('p',{},'> '+t));while(log.children.length>14)log.firstChild.remove();log.scrollTop=log.scrollHeight;};
  const wordNodes=[];let wi=0;
  const base=0xF4A0+Math.floor(random()*0x300)*4;
  const line=i=>{
   const addr=$('span',{class:'addr'},'0x'+(base+i*WIDTH).toString(16).toUpperCase());
   const body=$('span',{class:'code'});
   if(wordLines.has(i)){
    const word=words[wi++],at=Math.floor(random()*(WIDTH-word.length+1));
    const node=$('span',{class:'w',role:'button',tabindex:'0','data-word':word},word);
    const act=()=>guess(node);node.addEventListener('click',act);node.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();act();}});
    wordNodes.push(node);body.append(junk(at),node,junk(WIDTH-word.length-at));
   }else if(bracketLines.has(i)){
    const pairs=['()','[]','{}','<>'],pair=pick(pairs),inner=Math.floor(random()*4)+1,at=Math.floor(random()*(WIDTH-inner-1));
    const node=$('span',{class:'b',role:'button',tabindex:'0'},pair[0]+junk(inner)+pair[1]);
    const act=()=>bracket(node);node.addEventListener('click',act);node.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();act();}});
    body.append(junk(at),node,junk(WIDTH-inner-2-at));
   }else body.append(junk(WIDTH));
   return $('div',{class:'ln'},addr,' ',body);
  };
  const columns=[0,1].map(c=>$('div',{class:'col'},Array.from({length:LINES},(_,r)=>line(c*LINES+r))));
  function guess(node){
   if(done||node.classList.contains('dud')||node.classList.contains('used'))return;
   const word=node.dataset.word;
   if(word===password){done=true;say(word,'Пароль принят.');win();return;}
   attempts--;node.classList.add('used');showTries();
   say(word,'Отказ в доступе.','Совпадений: '+likeness(word,password)+'/'+password.length);
   if(attempts<=0){done=true;say('Терминал заблокирован.');later(()=>fail('Терминал заблокирован: пароль не подобран.'),1200);}
   else if(attempts===1)say('!!! ВНИМАНИЕ: ПОСЛЕДНЯЯ ПОПЫТКА !!!');
  }
  function bracket(node){
   if(done||node.classList.contains('spent'))return;
   node.classList.add('spent');node.textContent='.'.repeat(node.textContent.length);
   const duds=wordNodes.filter(n=>n.dataset.word!==password&&!n.classList.contains('dud'));
   if((random()<.25&&attempts<ATTEMPTS)||!duds.length){attempts=ATTEMPTS;showTries();say('Попытки восстановлены.');return;}
   const dud=pick(duds);dud.classList.add('dud');dud.textContent='.'.repeat(dud.dataset.word.length);dud.removeAttribute('tabindex');say('Заглушка удалена.');
  }
  showTries();
  screen($('section',{class:'term pw'},
   $('header',{class:'th'},$('span',{},'ЭТАП 2/2 · ТЕРМИНАЛ ПРЕСС-СЛУЖБЫ РЕСПУБЛИКИ HN-7'),left),
   $('p',{class:'hint'},'Выберите пароль. После ошибки терминал покажет, сколько букв стоят на своих местах. Скобки вроде [..] или (..) убирают ложное слово или восстанавливают попытки.'),
   $('div',{class:'dump'},$('div',{class:'cols'},columns),log)));
  say('Введите пароль.');
  wordNodes[0]?.focus({preventScroll:true});
 }

 // ---------- итог ----------
 function win(){
  store.del(ss,RUN);store.del(ss,TICKET);if(mode==='signal')store.set(ss,'voc_shadow_boot','1');
  later(()=>{
   screen($('section',{class:'term ok final'},$('p',{class:'big'},'█ ДОСТУП РАЗРЕШЁН █'),T.win.map(t=>$('p',{},t))));
   later(()=>go(T.target),1900);
  },700);
 }
 function fail(reason){
  store.del(ss,RUN);store.del(ss,TICKET);store.set(ls,LOCK_KEY,String(Date.now()+LOCK_MS));
  failScreen(reason);
 }
 function failScreen(reason){
  const count=$('b',{}),note=$('p',{class:'note'});
  screen($('section',{class:'term fail'},$('p',{class:'stamp'},'ДОСТУП ЗАПРЕЩЁН'),$('h1',{},'У вас ничего не вышло, попробуйте ещё.'),
   reason?$('p',{},'> '+reason):null,$('p',{},'> Служба безопасности Республики засекла вторжение. Канал закрыт: ',count),note,
   $('div',{class:'acts'},$('a',{class:'btn',href:T.home},T.back))));
  const tick=()=>{const s=Math.ceil(lockLeft()/1000);count.textContent=s>0?'0:'+String(s).padStart(2,'0'):'открыт';
   note.textContent=s>0?T.wait:T.open;
   if(s<=0){stopAll();}};
  tick();every(tick,500);
 }
 window.VocBreach={likeness,words:WORDS.slice()};
 if(test)Object.assign(test,{terminal,fail,mode});
 start();
})();
