/* Скрытая пасхалка: ведёт через мини-игру «взлом» (breach.html) на теневую страницу «Перехваченные данные» (signal.html).
   Как найти: 5 быстрых нажатий на логотип «VOICE OF CORUSCANT», набрать на клавиатуре «кнс» / «cis»
   или нажать на логотип / кнопку «🔍 Поиск» / строку поиска, пока они «сбоят» помехой (раз в минуту, примерно 10 секунд),
   или найти в «Поиске по архиву» «кнс», «перехват» или «сигнал» — сверху появится «посторонний сигнал».
   В режиме редактирования шапки и в полях ввода не срабатывает. После проигрыша канал закрыт на 30 секунд. */
(function(){
 'use strict';
 if(window.VocSignalEgg)return;
 let clicks=[],typed='',shown=null,flickerUntil=0,flickerTimer=null;
 const TICKET='voc_breach_ticket',LOCK='voc_breach_lock';
 const FLICKER_MS=10000,GAP_MIN=55000,GAP_SPREAD=10000,FIRST_MS=30000,FIELD_DELAY=5000;
 const SECRET=['кнс','cis','ryc','перехват','сигнал','перехваченные данные','конфедерация независимых систем'];
 const FIELD='.reader-search input[type=search]',TARGETS='#siteTitle,#archiveSearchBtn,'+FIELD;
 const fieldSeen=new WeakSet();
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
.voc-egg-flicker.holonet-pill,.voc-egg-flicker-field{animation:voc-egg-pill 1.7s steps(1) infinite;border-color:#ff2a3d!important;cursor:crosshair}
.voc-egg-flicker-field::placeholder{color:#ff6b78;letter-spacing:.12em}
@keyframes voc-egg-pill{0%,100%{box-shadow:none;filter:none}8%{box-shadow:-3px 0 0 #ff2a3d,3px 0 0 #35f59a;transform:translateX(2px)}12%{filter:hue-rotate(150deg) saturate(3);transform:none}16%{filter:none}41%{box-shadow:2px 0 0 #ff2a3d,-2px 0 0 #35f59a;transform:skewX(-8deg)}46%{box-shadow:none;transform:none}72%{opacity:.6}76%{opacity:1}}
.voc-egg-result{margin:0 0 10px;padding:10px 12px;border:1px dashed #ff2a3d;border-radius:8px;background:#020403;color:#35f59a;font:13px/1.5 ui-monospace,Consolas,monospace;cursor:pointer;animation:voc-egg-glitch .6s steps(2) 2}
.voc-egg-result b{color:#ff2a3d;letter-spacing:.08em}
.voc-egg-flicker::after{content:"▚ ПЕРЕХВАТ ▞";position:absolute;left:0;top:100%;font:700 9px/1.4 ui-monospace,Consolas,monospace;letter-spacing:.3em;color:#ff2a3d;opacity:0;animation:voc-egg-tag 1.7s steps(1) infinite;pointer-events:none;white-space:nowrap}
@keyframes voc-egg-flick{0%,100%{text-shadow:none;transform:skewX(-11deg)}8%{text-shadow:-3px 0 #ff2a3d,3px 0 #35f59a;transform:skewX(-11deg) translateX(2px)}12%{text-shadow:none;opacity:.55}16%{opacity:1}41%{text-shadow:2px 0 #ff2a3d,-2px 0 #35f59a;transform:skewX(-19deg)}46%{text-shadow:none;transform:skewX(-11deg)}72%{filter:hue-rotate(150deg) saturate(3);transform:skewX(-11deg) translateX(-3px)}76%{filter:none;transform:skewX(-11deg)}}
@keyframes voc-egg-tag{0%,100%{opacity:0}8%,14%{opacity:1}41%,47%{opacity:.8}72%,78%{opacity:1}}
@media (prefers-reduced-motion:reduce){.voc-egg,.voc-egg-glitch{animation:none}.voc-egg-flicker{animation:none;text-shadow:-2px 0 #ff2a3d,2px 0 #35f59a}.voc-egg-flicker::after{animation:none;opacity:1}.voc-egg-flicker.holonet-pill,.voc-egg-flicker-field,.voc-egg-result{animation:none;box-shadow:-2px 0 0 #ff2a3d,2px 0 0 #35f59a}}`;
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
 // Сбоят сразу логотип, кнопка «🔍 Поиск» и (если открыт «Поиск по архиву») строка поиска.
 function glitch(nodes,again){
  nodes=nodes.filter(n=>n&&!n.isContentEditable&&!n.classList.contains('voc-egg-flicker')&&!n.classList.contains('voc-egg-flicker-field'));
  if(!nodes.length||document.hidden||(shown&&shown.isConnected)){if(again)schedule();return;}
  addStyle();flickerUntil=Math.max(flickerUntil,Date.now()+FLICKER_MS);
  const fields=[];
  for(const n of nodes){if(n.matches(FIELD)){n.classList.add('voc-egg-flicker-field');fields.push([n,n.placeholder]);n.placeholder='▚ ПЕРЕХВАТ ▞ посторонний сигнал — нажмите';}else n.classList.add('voc-egg-flicker');}
  setTimeout(()=>{for(const n of nodes)n.classList.remove('voc-egg-flicker','voc-egg-flicker-field');for(const [n,text] of fields)n.placeholder=text;
   if(flickerUntil<=Date.now()+50)flickerUntil=0;if(again)schedule();},FLICKER_MS);
 }
 function flicker(){glitch([document.getElementById('siteTitle'),document.getElementById('archiveSearchBtn'),document.querySelector(FIELD)],true);}
 function schedule(ms){clearTimeout(flickerTimer);flickerTimer=setTimeout(flicker,ms??(GAP_MIN+Math.random()*GAP_SPREAD));}
 // Открыли «Поиск по архиву» — строка поиска сбоит через несколько секунд (один раз за открытие).
 document.addEventListener('focusin',event=>{
  const field=event.target;if(!field.matches||!field.matches(FIELD)||fieldSeen.has(field))return;fieldSeen.add(field);
  setTimeout(()=>{if(field.isConnected)glitch([field],false);},FIELD_DELAY);
 });
 // Секретный запрос в поиске: над результатами — «посторонний сигнал».
 function secret(field){
  const form=field.closest('form'),panel=form&&form.parentElement,list=panel&&panel.querySelector('.reader-results');if(!list)return;
  const old=panel.querySelector('.voc-egg-result');const hit=SECRET.includes(field.value.trim().toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' '));
  if(!hit){if(old)old.remove();return;}if(old)return;
  addStyle();const item=document.createElement('div');item.className='voc-egg-result';item.setAttribute('role','button');item.tabIndex=0;
  const b=document.createElement('b');b.textContent='▚ ПОСТОРОННИЙ СИГНАЛ ▞';item.append(b,document.createElement('br'),'> в архиве найдена перехваченная передача КНС · открыть');
  item.onclick=()=>reveal();item.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();reveal();}};list.before(item);
 }
 document.addEventListener('input',event=>{if(event.target.matches&&event.target.matches(FIELD))secret(event.target);});
 document.addEventListener('submit',event=>{const field=event.target.querySelector&&event.target.querySelector(FIELD);if(field)secret(field);});
 // Нажатие на сбоящий элемент (в фазе перехвата — кнопка «Поиск» при этом не открывает поиск).
 document.addEventListener('click',event=>{
  const node=event.target.closest&&event.target.closest('.voc-egg-flicker,.voc-egg-flicker-field');
  if(!node||!node.matches(TARGETS)||flickerUntil<=Date.now())return;
  clicks=[];if(!node.matches(FIELD)){event.preventDefault();event.stopPropagation();}reveal();
 },true);
 document.addEventListener('click',event=>{
  const logo=event.target.closest&&event.target.closest('#siteTitle');
  if(!logo||logo.isContentEditable||logo.classList.contains('voc-egg-flicker'))return;
  const now=Date.now();clicks=clicks.filter(t=>now-t<2500);clicks.push(now);
  if(clicks.length>=5){clicks=[];reveal();}
 });
 document.addEventListener('keydown',event=>{
  if(event.ctrlKey||event.metaKey||event.altKey||editable(event.target)||String(event.key).length!==1)return;
  typed=(typed+event.key.toLowerCase()).slice(-3);
  // «кнс» в русской раскладке, «cis» в английской и «ryc» — «кнс», набранное в английской раскладке.
  if(['кнс','cis','ryc'].includes(typed)){typed='';reveal();}
 });
 schedule(FIRST_MS);
 window.VocSignalEgg={reveal,flicker,lockLeft};
})();
