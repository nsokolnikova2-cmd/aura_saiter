/* Скрытая пасхалка: ведёт через мини-игру «взлом» (breach.html) на теневую страницу «Перехваченные данные» (signal.html).
   Как найти: 5 быстрых нажатий на логотип «VOICE OF CORUSCANT», набрать на клавиатуре «кнс» / «cis»
   или нажать на логотип, пока он «сбоит» помехой (раз в 1–3 минуты, примерно 10 секунд).
   В режиме редактирования шапки и в полях ввода не срабатывает. После проигрыша канал закрыт на 30 секунд. */
(function(){
 'use strict';
 if(window.VocSignalEgg)return;
 let clicks=[],typed='',shown=null,flickerUntil=0,flickerTimer=null;
 const TICKET='voc_breach_ticket',LOCK='voc_breach_lock';
 const FLICKER_MS=10000,GAP_MIN=60000,GAP_SPREAD=120000;
 const lockLeft=()=>{try{return Math.max(0,Number(localStorage.getItem(LOCK)||0)-Date.now());}catch(_){return 0;}};
 const style=`
.voc-egg{position:fixed;right:18px;bottom:64px;z-index:9999;width:min(340px,calc(100vw - 36px));background:#020403;border:1px solid #35f59a;color:#35f59a;
 font:13px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;padding:14px 16px;border-radius:8px;box-shadow:0 0 0 1px #000,0 0 28px rgba(53,245,154,.35);animation:voc-egg-in .25s steps(4)}
.voc-egg b{color:#ff2a3d;letter-spacing:.08em}
.voc-egg .row{display:flex;gap:8px;margin-top:10px}
.voc-egg a,.voc-egg button{font:inherit;font-weight:700;border-radius:6px;padding:6px 12px;cursor:pointer;text-decoration:none;border:1px solid #35f59a}
.voc-egg a{background:#35f59a;color:#020403}
.voc-egg button{background:transparent;color:#35f59a}
.voc-egg-glitch{animation:voc-egg-glitch .6s steps(2) 2}
@keyframes voc-egg-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes voc-egg-glitch{0%{filter:none;transform:none}25%{filter:hue-rotate(160deg) saturate(3);transform:translateX(-3px) skewX(-8deg)}50%{filter:invert(1);transform:translateX(3px)}75%{filter:hue-rotate(-90deg);transform:skewX(6deg)}100%{filter:none;transform:none}}
.voc-egg .lock{color:#ff2a3d;font-weight:700}
.voc-egg-flicker{position:relative;cursor:crosshair;animation:voc-egg-flick 1.7s steps(1) infinite}
.voc-egg-flicker::after{content:"▚ ПЕРЕХВАТ ▞";position:absolute;left:0;top:100%;font:700 9px/1.4 ui-monospace,Consolas,monospace;letter-spacing:.3em;color:#ff2a3d;opacity:0;animation:voc-egg-tag 1.7s steps(1) infinite;pointer-events:none;white-space:nowrap}
@keyframes voc-egg-flick{0%,100%{text-shadow:none;transform:skewX(-11deg)}8%{text-shadow:-3px 0 #ff2a3d,3px 0 #35f59a;transform:skewX(-11deg) translateX(2px)}12%{text-shadow:none;opacity:.55}16%{opacity:1}41%{text-shadow:2px 0 #ff2a3d,-2px 0 #35f59a;transform:skewX(-19deg)}46%{text-shadow:none;transform:skewX(-11deg)}72%{filter:hue-rotate(150deg) saturate(3);transform:skewX(-11deg) translateX(-3px)}76%{filter:none;transform:skewX(-11deg)}}
@keyframes voc-egg-tag{0%,100%{opacity:0}8%,14%{opacity:1}41%,47%{opacity:.8}72%,78%{opacity:1}}
@media (prefers-reduced-motion:reduce){.voc-egg,.voc-egg-glitch{animation:none}.voc-egg-flicker{animation:none;text-shadow:-2px 0 #ff2a3d,2px 0 #35f59a}.voc-egg-flicker::after{animation:none;opacity:1}}`;
 function addStyle(){if(!document.getElementById('vocEggStyle')){const s=document.createElement('style');s.id='vocEggStyle';s.textContent=style;document.head.append(s);}}
 function editable(node){return Boolean(node&&(node.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName)));}
 function reveal(){
  if(shown&&document.body.contains(shown))return;
  addStyle();
  const logo=document.getElementById('siteTitle');
  if(logo){logo.classList.remove('voc-egg-glitch');void logo.offsetWidth;logo.classList.add('voc-egg-glitch');setTimeout(()=>logo.classList.remove('voc-egg-glitch'),1300);}
  const box=document.createElement('div');box.className='voc-egg';box.setAttribute('role','dialog');box.setAttribute('aria-label','Посторонний сигнал');
  const lines=['> обнаружен посторонний сигнал…','> источник: ретранслятор HN-7 · КНС'];
  const title=document.createElement('b');title.textContent='⚠ КАНАЛ ПЕРЕХВАЧЕН';box.append(title);
  for(const text of lines){const line=document.createElement('div');line.textContent=text;box.append(line);}
  const row=document.createElement('div');row.className='row';
  const close=document.createElement('button');close.type='button';close.textContent='Забыть';close.onclick=()=>box.remove();
  const left=lockLeft();
  if(left>0){
   // После проигрыша: Служба безопасности Республики держит канал закрытым 30 секунд.
   const lock=document.createElement('div');lock.className='lock';box.append(lock);
   const tick=()=>{const s=Math.ceil(lockLeft()/1000);lock.textContent=s>0?'> канал закрыт СБ Республики · повтор через 0:'+String(s).padStart(2,'0'):'> канал снова открыт — ищите сигнал';if(s>0&&box.isConnected)setTimeout(tick,500);};
   tick();row.append(close);box.append(row);document.body.append(box);shown=box;close.focus({preventScroll:true});
  }else{
   const go=document.createElement('a');go.href='breach.html';go.textContent='Перехватить →';
   // «Билет»: мини-игра открывается только тем, кто пришёл по пасхалке.
   go.addEventListener('click',()=>{try{sessionStorage.setItem(TICKET,String(Date.now()));sessionStorage.removeItem('voc_breach_run');}catch(_){}});
   row.append(go,close);box.append(row);document.body.append(box);shown=box;go.focus({preventScroll:true});
  }
  setTimeout(()=>{if(box.isConnected&&!box.matches(':hover'))box.remove();},20000);
 }
 // Сбой в шапке: раз в 1–3 минуты логотип ~10 секунд «мерцает» помехой; нажатие в это время открывает переход.
 function flicker(){
  const logo=document.getElementById('siteTitle');
  if(!logo||logo.isContentEditable||document.hidden||(shown&&shown.isConnected)){schedule();return;}
  addStyle();flickerUntil=Date.now()+FLICKER_MS;logo.classList.add('voc-egg-flicker');
  setTimeout(()=>{logo.classList.remove('voc-egg-flicker');flickerUntil=0;schedule();},FLICKER_MS);
 }
 function schedule(){clearTimeout(flickerTimer);flickerTimer=setTimeout(flicker,GAP_MIN+Math.random()*GAP_SPREAD);}
 document.addEventListener('click',event=>{
  const logo=event.target.closest&&event.target.closest('#siteTitle');
  if(!logo||logo.isContentEditable)return;
  if(flickerUntil>Date.now()){clicks=[];event.preventDefault();reveal();return;}
  const now=Date.now();clicks=clicks.filter(t=>now-t<2500);clicks.push(now);
  if(clicks.length>=5){clicks=[];reveal();}
 });
 document.addEventListener('keydown',event=>{
  if(event.ctrlKey||event.metaKey||event.altKey||editable(event.target)||String(event.key).length!==1)return;
  typed=(typed+event.key.toLowerCase()).slice(-3);
  // «кнс» в русской раскладке, «cis» в английской и «ryc» — «кнс», набранное в английской раскладке.
  if(['кнс','cis','ryc'].includes(typed)){typed='';reveal();}
 });
 schedule();
 window.VocSignalEgg={reveal,flicker,lockLeft};
})();
