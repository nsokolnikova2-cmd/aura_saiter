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
 // Сложность (обновление 74, 3–4 раунды смягчены в 75): 4 раунда, узкое окно, ложные всплески, «плывущий» канал; в терминале 14 слов, 3 попытки и трассировка СБ.
 const ROUNDS=[{tol:24,time:20,drift:0,width:220,decoys:1},{tol:17,time:18,drift:0,width:200,decoys:2},{tol:16,time:20,drift:.8,width:200,decoys:2},{tol:14,time:20,drift:1.1,width:190,decoys:2}];
 const HOLD_MS=2000,ATTEMPTS=3,WORD_COUNT=14,BRACKETS=3,RESTORE_CHANCE=.12,TRACE_MS=60000,LINES=16,WIDTH=12,JUNK='!@#$%^&*-_=+;:\'",./?|\\~`';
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
   lines:['> источник: ретранслятор КНС · канал «Вестник Независимых Систем»','> цель: сеть Пресс-службы Республики · «Голос Корусанта»','> этап 1: поймать частоту Голонета Республики','> этап 2: подобрать пароль терминала','> предупреждение: при провале СБ Республики отследит канал'],
   opened:'> узел Голонета Республики открыт',win:['> вы в сети Республики под чужой подписью','> открываю «Голос Корусанта»…'],
   target:'index.html',home:'signal.html',back:'← Вернуться в канал КНС',
   wait:'Когда отсчёт закончится, начните взлом снова из канала КНС.',open:'Канал снова открыт. Начните взлом заново из канала КНС.'}
 };
 const T=TEXT[mode];
 const lockLeft=()=>Math.max(0,Number(store.get(ls,LOCK_KEY)||0)-Date.now());
 // ---------- звук: синтез «настоящей аппаратуры» в браузере (Web Audio), без файлов; кнопка «🔊» справа сверху ----------
 // Эфир — шипение с треском и гетеродинным свистом (как у коротковолнового приёмника: свист понижается к нулю у станции),
 // у станции — несущая с телеметрией; клавиши — механические щелчки; реле, гул ЭЛТ-терминала, модемное рукопожатие, сирена.
 // Общая цепочка: всё → компрессор → выход, плюс немного «комнатной» реверберации.
 const sfx=(()=>{
  const AC=window.AudioContext||window.webkitAudioContext;
  let ctx=null,master=null,verb=null,white=null,muted=store.get(ls,'voc_breach_mute')==='1',tune=null,hum=null;
  function unlock(){
   if(!AC)return;
   try{
    if(!ctx){
     ctx=new AC();master=ctx.createGain();master.gain.value=muted?0:.9;
     const comp=ctx.createDynamicsCompressor();comp.threshold.value=-18;comp.ratio.value=4;master.connect(comp);comp.connect(ctx.destination);
     // Короткая «комната»: импульс из затухающего шума.
     const len=Math.floor(ctx.sampleRate*.45),ir=ctx.createBuffer(2,len,ctx.sampleRate);
     for(let c=0;c<2;c++){const d=ir.getChannelData(c);for(let i=0;i<len;i++)d[i]=(Math.random()*2-1)*Math.pow(1-i/len,3);}
     const conv=ctx.createConvolver();conv.buffer=ir;verb=ctx.createGain();verb.gain.value=.18;verb.connect(conv);conv.connect(master);
     white=ctx.createBuffer(1,ctx.sampleRate*2,ctx.sampleRate);const w=white.getChannelData(0);for(let i=0;i<w.length;i++)w[i]=Math.random()*2-1;
    }
    if(ctx.state==='suspended')void ctx.resume();
   }catch(_){ctx=null;}
  }
  const live=()=>Boolean(ctx&&master);
  const out=(node,wet=true)=>{node.connect(master);if(wet&&verb)node.connect(verb);};
  function env(gain,t,vol,attack,dur){gain.gain.setValueAtTime(.0001,t);gain.gain.exponentialRampToValueAtTime(Math.max(.0002,vol),t+attack);gain.gain.exponentialRampToValueAtTime(.0001,t+dur);}
  function osc(freq,dur,{type='sine',vol=.05,at=0,slide=0,attack=.004,detune=0,lp=0,wet=true}={}){
   if(!live())return;
   try{const t=ctx.currentTime+at,o=ctx.createOscillator(),g=ctx.createGain();o.type=type;o.detune.value=detune;o.frequency.setValueAtTime(freq,t);
    if(slide)o.frequency.exponentialRampToValueAtTime(Math.max(20,freq+slide),t+dur);
    let last=o;if(lp){const f=ctx.createBiquadFilter();f.type='lowpass';f.frequency.value=lp;o.connect(f);last=f;}
    last.connect(g);env(g,t,vol,attack,dur);out(g,wet);o.start(t);o.stop(t+dur+.05);}catch(_){}
  }
  function burst(dur,{freq=3000,q=1.5,vol=.08,at=0,type='bandpass',attack=.001,wet=true}={}){
   if(!live())return;
   try{const t=ctx.currentTime+at,s=ctx.createBufferSource(),f=ctx.createBiquadFilter(),g=ctx.createGain();s.buffer=white;f.type=type;f.frequency.value=freq;f.Q.value=q;
    s.connect(f);f.connect(g);env(g,t,vol,attack,dur);out(g,wet);s.start(t,Math.random()*1.5,dur+.05);}catch(_){}
  }
  // Механическая клавиша: щелчок + глухой удар + тихий отпуск.
  function key(at=0,soft=1){const p=.85+Math.random()*.3;burst(.028,{freq:3200*p,q:2.2,vol:.07*soft,at});osc(150*p,.03,{vol:.05*soft,at,wet:false});burst(.018,{freq:4200*p,q:3,vol:.025*soft,at:at+.07+Math.random()*.03});}
  function relay(at=0){burst(.012,{freq:1500,q:1,vol:.14,at,wet:false});burst(.02,{freq:700,q:1.2,vol:.1,at:at+.028});osc(90,.05,{vol:.05,at:at+.028,wet:false});}
  function startTune(){
   if(!live()||tune)return;
   try{
    const src=ctx.createBufferSource();src.buffer=white;src.loop=true;
    const hp=ctx.createBiquadFilter();hp.type='highpass';hp.frequency.value=350;const lp=ctx.createBiquadFilter();lp.type='lowpass';lp.frequency.value=3800;
    const hiss=ctx.createGain();hiss.gain.value=0;src.connect(hp);hp.connect(lp);lp.connect(hiss);out(hiss,false);
    const crackle=ctx.createGain();crackle.gain.value=0;const cf=ctx.createBiquadFilter();cf.type='bandpass';cf.frequency.value=900;cf.Q.value=.8;lp.connect(cf);cf.connect(crackle);out(crackle,false);
    const whistle=ctx.createOscillator();whistle.type='sine';const wg=ctx.createGain();wg.gain.value=0;whistle.connect(wg);out(wg,false);
    const carrier=ctx.createOscillator();carrier.type='square';carrier.frequency.value=720;const cl=ctx.createBiquadFilter();cl.type='lowpass';cl.frequency.value=1400;
    const cg=ctx.createGain();cg.gain.value=0;carrier.connect(cl);cl.connect(cg);out(cg);
    src.start();whistle.start();carrier.start();tune={src,whistle,carrier,hiss,crackle,wg,cg,lp};
   }catch(_){tune=null;}
  }
  // close — сила сигнала (0..1), beat — расстояние до ближайшей станции (настоящей или ложной), locked — захват.
  function setTune(close,beat,locked){
   if(!live())return;if(!tune)startTune();if(!tune)return;
   const t=ctx.currentTime,r=Math.random();
   tune.hiss.gain.setTargetAtTime(.015+.11*(1-close),t,.06);
   tune.crackle.gain.setTargetAtTime(r<.18?.35*(1-close):.0001,t,.008);
   tune.lp.frequency.setTargetAtTime(1800+2400*(1-close),t,.08);
   const whistleHz=Math.min(3800,60+beat*14);
   tune.whistle.frequency.setTargetAtTime(whistleHz,t,.03);
   tune.wg.gain.setTargetAtTime(beat<260?.045*(1-beat/260)*(locked?.3:1):.0001,t,.05);
   // У станции — телеметрия: несущая «пакетами», при захвате — ровная.
   const gate=locked?1:(r<.55?1:.15);
   tune.cg.gain.setTargetAtTime(.05*close*close*gate,t,.015);
  }
  function stopTune(){
   for(const node of [tune&&tune.src,tune&&tune.whistle,tune&&tune.carrier,hum&&hum.a,hum&&hum.b])if(node)try{node.stop();}catch(_){}
   tune=null;hum=null;
  }
  // Гул ЭЛТ-терминала (сеть 50 Гц + гармоника) — пока открыт терминал.
  function startHum(){
   if(!live()||hum)return;
   try{const g=ctx.createGain();g.gain.value=.018;const a=ctx.createOscillator(),b=ctx.createOscillator();a.frequency.value=50;b.frequency.value=100;b.type='triangle';
    const bg=ctx.createGain();bg.gain.value=.5;a.connect(g);b.connect(bg);bg.connect(g);out(g,false);a.start();b.start();hum={a,b};}catch(_){hum=null;}
  }
  function modem(at,len){for(let i=0;i<len;i++){const f=[1270,1070,2225,2025][Math.floor(Math.random()*4)];osc(f,.06,{type:'square',vol:.03,at:at+i*.055,lp:2600,wet:false});}}
  return {unlock,setTune,stopTune,startHum,isMuted:()=>muted,
   toggle(){muted=!muted;store.set(ls,'voc_breach_mute',muted?'1':'0');if(master)master.gain.setTargetAtTime(muted?0:.9,ctx.currentTime,.02);return muted;},
   type:()=>key(),
   typeLine:(n,at=0)=>{for(let i=0;i<Math.min(n,14);i++)key(at+i*(.045+Math.random()*.03),.7);},
   tick:()=>burst(.008,{freq:5200,q:4,vol:.03,wet:false}),
   hold:p=>{burst(.006,{freq:2600,q:2,vol:.09,wet:false});osc(600+p*900,.04,{vol:.02,wet:false});},
   captured:()=>{relay();osc(1200,.07,{type:'square',vol:.03,at:.08,slide:1200,lp:3000});osc(1200,.07,{type:'square',vol:.03,at:.18,slide:1200,lp:3000});osc(1000,.22,{vol:.06,at:.3});},
   wrong:()=>{relay();osc(220,.34,{type:'square',vol:.06,at:.03,lp:1600});osc(223,.34,{type:'square',vol:.05,at:.03,lp:1600,detune:12});osc(110,.3,{type:'sawtooth',vol:.03,at:.05,lp:900});},
   bracket:()=>{key();modem(.04,4);},
   warn:()=>{osc(1000,.09,{type:'square',vol:.035,lp:2500});osc(1250,.09,{type:'square',vol:.035,at:.11,lp:2500});},
   win:()=>{relay();modem(.1,12);[523,659,784,1047].forEach((f,i)=>osc(f,.6,{vol:.05,at:.85+i*.09,attack:.01}));osc(2093,.9,{vol:.015,at:1.25,attack:.02});},
   fail:()=>{
    if(!live())return;
    try{const t=ctx.currentTime;for(const det of [0,7]){const o=ctx.createOscillator(),lfo=ctx.createOscillator(),depth=ctx.createGain(),f=ctx.createBiquadFilter(),g=ctx.createGain();
     o.type='sawtooth';o.frequency.value=620;o.detune.value=det;lfo.frequency.value=1.6;depth.gain.value=170;lfo.connect(depth);depth.connect(o.frequency);
     f.type='lowpass';f.frequency.value=2200;o.connect(f);f.connect(g);g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(.05,t+.05);g.gain.setValueAtTime(.05,t+1.9);g.gain.exponentialRampToValueAtTime(.0001,t+2.3);
     out(g);o.start(t);lfo.start(t);o.stop(t+2.4);lfo.stop(t+2.4);}
     relay(2.35);osc(400,.9,{type:'sawtooth',vol:.04,at:2.4,slide:-360,lp:1200});}catch(_){}
   }};
 })();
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
 const screen=(...kids)=>{stopAll();sfx.stopTune();root.replaceChildren(...kids);const focus=root.querySelector('[autofocus],button,input,[tabindex="0"]');focus?.focus({preventScroll:true});};
 const go=url=>test?.go?test.go(url):window.location.replace(url);
 const out=()=>go(T.home);

 // ---------- вход ----------
 function soundButton(){
  const button=$('button',{type:'button',class:'snd'});
  const label=()=>{button.textContent=sfx.isMuted()?'🔇 Звук выкл.':'🔊 Звук вкл.';button.setAttribute('aria-pressed',String(!sfx.isMuted()));};
  button.addEventListener('click',()=>{sfx.unlock();sfx.toggle();label();});label();document.body.append(button);
  for(const type of ['pointerdown','keydown'])document.addEventListener(type,()=>sfx.unlock(),{passive:true});
 }
 function start(){
  soundButton();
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
   $('div',{class:'acts'},$('button',{class:'btn',type:'button',autofocus:true,onclick:()=>{sfx.unlock();sfx.type();frequency(0);}},'Начать взлом'),$('a',{class:'btn ghost',href:T.home,onclick:abandon},'Отключиться'))));
 }
 function abandon(){store.del(ss,RUN);store.del(ss,TICKET);}

 // ---------- этап 1: частота ----------
 function frequency(round){
  const cfg=ROUNDS[round];
  let target=120+Math.floor(random()*760),held=0,left=cfg.time*1000,phase=0;
  // Ложные всплески: дают до ~80% сигнала, но не захватываются.
  const decoys=[];
  for(let guard=0;decoys.length<cfg.decoys&&guard<2000;guard++){const d=40+Math.floor(random()*920);if(Math.abs(d-target)>=230&&decoys.every(x=>Math.abs(x-d)>=150))decoys.push(d);}
  if(test){test.target=()=>target;test.decoys=()=>decoys.slice();}
  const slider=$('input',{type:'range',min:'0',max:'1000',step:'1',value:String(round%2?900:100),'aria-label':'Частота','aria-describedby':'brQuality'});
  const bars=Array.from({length:36},()=>$('i',{}));
  const quality=$('b',{id:'brQuality'}),mhz=$('span',{class:'mhz'}),timer=$('span',{class:'timer'}),hold=$('div',{class:'hold'},$('span',{}));
  const nudge=d=>{slider.value=String(Math.min(1000,Math.max(0,Number(slider.value)+d)));};
  screen($('section',{class:'term freq'},
   $('header',{class:'th'},$('span',{},'ЭТАП 1/2 · ЧАСТОТА · РАУНД '+(round+1)+'/'+ROUNDS.length),timer),
   $('p',{class:'hint'},'Крутите настройку, пока шум не станет ровной волной, и удержите захват 2 секунды. В эфире ложные всплески — они дают сигнал, но не захватываются.'+(cfg.drift?' Внимание: канал «плывёт».':'')),
   $('div',{class:'scope',role:'img','aria-label':'Осциллограф'},bars),
   $('div',{class:'readout'},mhz,$('span',{},'сигнал: ',quality)),hold,
   $('div',{class:'tune'},$('button',{class:'btn ghost',type:'button','aria-label':'Ниже',onclick:()=>nudge(-5)},'‹'),slider,$('button',{class:'btn ghost',type:'button','aria-label':'Выше',onclick:()=>nudge(5)},'›'))));
  slider.focus({preventScroll:true});
  const step=80;
  const frame=()=>{
   if(cfg.drift){target+=Math.sin(Date.now()/700)*cfg.drift;target=Math.min(960,Math.max(40,target));}
   const value=Number(slider.value),gap=Math.abs(value-target);
   const close=Math.max(Math.max(0,1-gap/cfg.width),...decoys.map(d=>.8*Math.max(0,1-Math.abs(value-d)/110)));
   phase+=.55;
   bars.forEach((bar,i)=>{const wave=.5+.45*Math.sin(i*.55+phase),noise=random();bar.style.height=Math.round(8+86*(wave*close+noise*(1-close)))+'%';});
   quality.textContent=Math.round(close*100)+'%';mhz.textContent=(118+value/10).toFixed(1)+' МГц';
   held=gap<=cfg.tol?held+step:0;hold.firstChild.style.width=Math.min(100,held/HOLD_MS*100)+'%';root.classList.toggle('locked-on',gap<=cfg.tol);
   sfx.setTune(close,Math.min(gap,...decoys.map(d=>Math.abs(value-d))),gap<=cfg.tol);if(held&&held%240===0)sfx.hold(held/HOLD_MS);
   left-=step;timer.textContent='0:'+String(Math.max(0,Math.ceil(left/1000))).padStart(2,'0');
   if(held>=HOLD_MS){stopAll();sfx.stopTune();sfx.captured();root.classList.remove('locked-on');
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
  // Похожие слова (больше совпадающих букв) — так пароль труднее вычислить.
  const close=others.slice().sort((a,b)=>likeness(b,password)-likeness(a,password)).slice(0,WORD_COUNT-5),rest=others.filter(w=>!close.includes(w));
  const words=shuffle([password,...close,...rest].slice(0,WORD_COUNT));
  if(test)test.password=()=>password;
  let attempts=ATTEMPTS,done=false;
  const total=LINES*2;
  const wordLines=new Set(shuffle([...Array(total).keys()]).slice(0,words.length));
  const free=[...Array(total).keys()].filter(i=>!wordLines.has(i));
  const bracketLines=new Set(shuffle(free).slice(0,BRACKETS));
  const junk=n=>Array.from({length:n},()=>JUNK[Math.floor(random()*JUNK.length)]).join('');
  const log=$('div',{class:'log','aria-live':'polite'}),trace=$('span',{class:'trace'});
  let traceLeft=TRACE_MS;
  const left=$('span',{class:'tries'});
  const showTries=()=>{left.textContent='Осталось попыток: '+'■ '.repeat(attempts).trim()+(attempts<ATTEMPTS?' '+'□ '.repeat(ATTEMPTS-attempts).trim():'');};
  const say=(...lines)=>{lines.forEach((t,i)=>{log.append($('p',{},'> '+t));sfx.typeLine(t.length,i*.55);});while(log.children.length>14)log.firstChild.remove();log.scrollTop=log.scrollHeight;};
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
   attempts--;node.classList.add('used');showTries();sfx.wrong();
   say(word,'Отказ в доступе.','Совпадений: '+likeness(word,password)+'/'+password.length);
   if(attempts<=0){done=true;stopAll();say('Терминал заблокирован.');later(()=>fail('Терминал заблокирован: пароль не подобран.'),1200);}
   else if(attempts===1)say('!!! ВНИМАНИЕ: ПОСЛЕДНЯЯ ПОПЫТКА !!!');
  }
  function bracket(node){
   if(done||node.classList.contains('spent'))return;
   node.classList.add('spent');node.textContent='.'.repeat(node.textContent.length);sfx.bracket();
   const duds=wordNodes.filter(n=>n.dataset.word!==password&&!n.classList.contains('dud'));
   if((random()<RESTORE_CHANCE&&attempts<ATTEMPTS)||!duds.length){attempts=ATTEMPTS;showTries();say('Попытки восстановлены.');return;}
   const dud=pick(duds);dud.classList.add('dud');dud.textContent='.'.repeat(dud.dataset.word.length);dud.removeAttribute('tabindex');say('Заглушка удалена.');
  }
  showTries();
  screen($('section',{class:'term pw'},
   $('header',{class:'th'},$('span',{},'ЭТАП 2/2 · ТЕРМИНАЛ ПРЕСС-СЛУЖБЫ РЕСПУБЛИКИ HN-7'),$('span',{class:'th-r'},trace,left)),
   $('p',{class:'hint'},'Выберите пароль. После ошибки терминал покажет, сколько букв стоят на своих местах. Скобки вроде [..] или (..) убирают ложное слово, изредка — восстанавливают попытки. Служба безопасности уже ведёт трассировку.'),
   $('div',{class:'dump'},$('div',{class:'cols'},columns),log)));
  sfx.startHum();say('Введите пароль.');
  for(const n of root.querySelectorAll('.w,.b')){n.addEventListener('mouseenter',()=>sfx.tick());n.addEventListener('focus',()=>sfx.tick());}
  // Трассировка СБ: минута на подбор пароля; последние 10 секунд — сигнал тревоги.
  const traceTick=()=>{if(done)return;const sec=Math.max(0,Math.ceil(traceLeft/1000));trace.textContent='Трассировка СБ: '+Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0');
   trace.classList.toggle('hot',sec<=10);if(sec<=10&&sec>0)sfx.warn();
   if(traceLeft<=0){done=true;stopAll();say('Трассировка завершена.');later(()=>fail('Трассировка завершена: СБ Республики вычислила канал.'),900);}traceLeft-=1000;};
  traceTick();every(traceTick,1000);
  wordNodes[0]?.focus({preventScroll:true});
 }

 // ---------- итог ----------
 function win(){
  stopAll();sfx.win();store.del(ss,RUN);store.del(ss,TICKET);if(mode==='signal')store.set(ss,'voc_shadow_boot','1');
  later(()=>{
   screen($('section',{class:'term ok final'},$('p',{class:'big'},'█ ДОСТУП РАЗРЕШЁН █'),T.win.map(t=>$('p',{},t))));
   later(()=>go(T.target),1900);
  },700);
 }
 function fail(reason){
  sfx.fail();store.del(ss,RUN);store.del(ss,TICKET);store.set(ls,LOCK_KEY,String(Date.now()+LOCK_MS));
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
