/* Скрытая пасхалка: ведёт на теневую страницу «Перехваченные данные» (signal.html).
   Как найти: 5 быстрых нажатий на логотип «VOICE OF CORUSCANT» или набрать на клавиатуре «кнс» / «cis».
   В режиме редактирования шапки и в полях ввода не срабатывает. */
(function(){
 'use strict';
 if(window.VocSignalEgg)return;
 let clicks=[],typed='',shown=null;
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
@media (prefers-reduced-motion:reduce){.voc-egg,.voc-egg-glitch{animation:none}}`;
 function editable(node){return Boolean(node&&(node.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName)));}
 function reveal(){
  if(shown&&document.body.contains(shown))return;
  if(!document.getElementById('vocEggStyle')){const s=document.createElement('style');s.id='vocEggStyle';s.textContent=style;document.head.append(s);}
  const logo=document.getElementById('siteTitle');
  if(logo){logo.classList.remove('voc-egg-glitch');void logo.offsetWidth;logo.classList.add('voc-egg-glitch');setTimeout(()=>logo.classList.remove('voc-egg-glitch'),1300);}
  const box=document.createElement('div');box.className='voc-egg';box.setAttribute('role','dialog');box.setAttribute('aria-label','Посторонний сигнал');
  const lines=['> обнаружен посторонний сигнал…','> источник: ретранслятор HN-7 · КНС'];
  const title=document.createElement('b');title.textContent='⚠ КАНАЛ ПЕРЕХВАЧЕН';box.append(title);
  for(const text of lines){const line=document.createElement('div');line.textContent=text;box.append(line);}
  const row=document.createElement('div');row.className='row';
  const go=document.createElement('a');go.href='signal.html';go.textContent='Перехватить →';
  const close=document.createElement('button');close.type='button';close.textContent='Забыть';close.onclick=()=>box.remove();
  row.append(go,close);box.append(row);document.body.append(box);shown=box;go.focus({preventScroll:true});
  setTimeout(()=>{if(box.isConnected&&!box.matches(':hover'))box.remove();},20000);
 }
 document.addEventListener('click',event=>{
  const logo=event.target.closest&&event.target.closest('#siteTitle');
  if(!logo||logo.isContentEditable)return;
  const now=Date.now();clicks=clicks.filter(t=>now-t<2500);clicks.push(now);
  if(clicks.length>=5){clicks=[];reveal();}
 });
 document.addEventListener('keydown',event=>{
  if(event.ctrlKey||event.metaKey||event.altKey||editable(event.target)||String(event.key).length!==1)return;
  typed=(typed+event.key.toLowerCase()).slice(-3);
  // «кнс» в русской раскладке, «cis» в английской и «ryc» — «кнс», набранное в английской раскладке.
  if(['кнс','cis','ryc'].includes(typed)){typed='';reveal();}
 });
 window.VocSignalEgg={reveal};
})();
