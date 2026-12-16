/* Скрытая пасхалка: ведёт через мини-игру «взлом» (breach.html) на теневую страницу «Перехваченные данные» (signal.html).
   Как найти:
   - раз в минуту в бегущей строке «ЭКСТРЕННЫЕ НОВОСТИ» среди обычных новостей проходит неприметная «новость» о постороннем сигнале — нажать на неё;
   - раз в 2 минуты логотип «VOICE OF CORUSCANT» ~10 секунд мерцает и «сбоит» помехой (без надписей) — нажать на него в это время;
   - 5 быстрых нажатий на логотип или набрать на клавиатуре «кнс» / «cis» (вне полей ввода).
   В режиме редактирования шапки и в полях ввода не срабатывает. После проигрыша канал закрыт на 30 секунд. */
(function(){
 'use strict';
 if(window.VocSignalEgg)return;
 let clicks=[],typed='',shown=null,flickerUntil=0,logoTimer=null,tickerTimer=null;
 const TICKET='voc_breach_ticket',LOCK='voc_breach_lock';
 const LOGO_MS=10000,LOGO_GAP=120000,LOGO_FIRST=90000;
 const TICKER_GAP=60000,TICKER_FIRST=45000;
 // «Новость»-перехват: выглядит как обычный пункт бегущей строки.
 const DISGUISE=['Помехи на ретрансляторе HN-7','Голонет: посторонний сигнал на частотах Пресс-службы','Техслужба Голонета проверяет помехи в эфире','СБ Республики: на ретрансляторе HN-7 зафиксирован неустановленный сигнал','Кратковременный сбой эфира в секторе HN-7','Эфир: неизвестная передача на резервной частоте'];
 const lockLeft=()=>{try{return Math.max(0,Number(localStorage.getItem(LOCK)||0)-Date.now());}catch(_){return 0;}};
 const style=`
.voc-egg{position:fixed;right:18px;bottom:64px;z-index:9999;width:min(340px,calc(100vw - 36px));background:#020403;border:1px solid #35f59a;color:#35f59a;
 font:13px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;padding:14px 16px;border-radius:8px;box-shadow:0 0 0 1px #000,0 0 28px rgba(53,245,154,.35);animation:voc-egg-in .25s steps(4)}
.voc-egg b{color:#ff2a3d;letter-spacing:.08em}
.voc-egg .row{display:flex;gap:8px;margin-top:10px}
.voc-egg a,.voc-egg button{font:inherit;font-weight:700;border-radius:6px;padding:6px 12px;cursor:pointer;text-decoration:none;border:1px solid #35f59a}
.voc-egg a{background:#35f59a;color:#020403}
.voc-egg button{background:transparent;color:#35f59a}
.voc-egg .lock{color:#ff2a3d;font-weight:700}
.voc-egg-glitch{animation:voc-egg-glitch .6s steps(2) 2}
@keyframes voc-egg-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes voc-egg-glitch{0%{filter:none;transform:none}25%{filter:hue-rotate(160deg) saturate(3);transform:translateX(-3px) skewX(-8deg)}50%{filter:invert(1);transform:translateX(3px)}75%{filter:hue-rotate(-90deg);transform:skewX(6deg)}100%{filter:none;transform:none}}
.voc-egg-flicker{position:relative;cursor:crosshair;animation:voc-egg-flick 1.7s steps(1) infinite}
@keyframes voc-egg-flick{0%,100%{text-shadow:none;transform:skewX(-11deg)}8%{text-shadow:-3px 0 #ff2a3d,3px 0 #35f59a;transform:skewX(-11deg) translateX(2px)}12%{text-shadow:none;opacity:.55}16%{opacity:1}41%{text-shadow:2px 0 #ff2a3d,-2px 0 #35f59a;transform:skewX(-19deg)}46%{text-shadow:none;transform:skewX(-11deg)}72%{filter:hue-rotate(150deg) saturate(3);transform:skewX(-11deg) translateX(-3px)}76%{filter:none;transform:skewX(-11deg)}}
.voc-egg-intercept{cursor:default}
.voc-egg-intercept .voc-egg-txt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media (prefers-reduced-motion:reduce){.voc-egg,.voc-egg-glitch{animation:none}.voc-egg-flicker{animation:none;text-shadow:-2px 0 #ff2a3d,2px 0 #35f59a}}`;
 function addStyle(){if(!document.getElementById('vocEggStyle')){const s=document.createElement('style');s.id='vocEggStyle';s.textContent=style;document.head.append(s);}}
 function editable(node){return Boolean(node&&(node.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName)));}
 const busy=()=>document.hidden||Boolean(shown&&shown.isConnected);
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
 // Раз в 2 минуты логотип ~10 секунд «сбоит» помехой; нажатие в это время открывает переход.
 function flicker(){
  const logo=document.getElementById('siteTitle');
  if(logo&&!logo.isContentEditable&&!busy()){
   addStyle();flickerUntil=Date.now()+LOGO_MS;logo.classList.add('voc-egg-flicker');
   setTimeout(()=>{logo.classList.remove('voc-egg-flicker');flickerUntil=0;},LOGO_MS);
  }
  clearTimeout(logoTimer);logoTimer=setTimeout(flicker,LOGO_GAP);
 }
 // Раз в минуту в бегущую строку подмешивается неприметная «новость» о постороннем сигнале.
 // Она подменяет пункт, который сейчас за краем экрана (в обеих копиях ленты), той же ширины — лента не дёргается.
 // Через один круг ленты, когда пункт снова за краем, исходный текст возвращается. Нажатие открывает переход.
 let live=null;
 function restore(){
  if(!live)return;
  for(const r of live.rows)if(r.node.isConnected){r.node.innerHTML=r.html;r.node.className=r.cls;r.node.removeAttribute('style');r.node.removeEventListener('click',r.onClick);}
  clearInterval(live.timer);live=null;
 }
 function intercept(){
  const track=document.getElementById('tickerTrack'),viewport=document.getElementById('tickerViewport');
  if(live&&!live.rows.every(r=>r.node.isConnected))restore();
  if(track&&viewport&&!busy()&&!live){
   const rows=[...track.children].map(row=>[...row.children].filter(x=>x.classList.contains('voc-ticker-segment'))).filter(list=>list.length);
   const n=rows.length?Math.min(...rows.map(list=>list.length)):0;
   if(n){
    addStyle();
    const vp=viewport.getBoundingClientRect();
    const off=node=>{const r=node.getBoundingClientRect();return r.right<=vp.left||r.left>=vp.right;};
    const ahead=node=>node.getBoundingClientRect().left>=vp.right;
    const idxs=Array.from({length:n},(_,i)=>i).filter(i=>rows.every(list=>off(list[i])));
    const pick=idxs.find(i=>ahead(rows[0][i]))??idxs[Math.floor(Math.random()*idxs.length)];
    if(pick!==undefined){
     const first=rows[0][pick],width=first.offsetWidth;
     const sep=first.querySelector('.voc-ticker-sep');
     const textWidth=t=>{const probe=first.cloneNode(true);probe.style.position='absolute';probe.style.visibility='hidden';if(probe.firstChild)probe.firstChild.textContent=t;first.parentNode.append(probe);const wd=probe.offsetWidth;probe.remove();return wd;};
     // Подбираем текст, который ближе всего по ширине к подменяемому пункту.
     let best=DISGUISE[Math.floor(Math.random()*DISGUISE.length)];
     if(width>0){const fits=DISGUISE.map(t=>({t,wd:textWidth(t)})).filter(x=>x.wd<=width).sort((a,b)=>b.wd-a.wd);best=fits.length?fits[0].t:DISGUISE.slice().sort((a,b)=>a.length-b.length)[0];}
     const started=Date.now(),cycle=(()=>{const d=parseFloat(getComputedStyle(track).animationDuration);return d>0?d*1000:38000;})();
     live={rows:[],timer:0};
     for(const list of rows){
      const node=list[pick],r={node,html:node.innerHTML,cls:node.className};
      r.onClick=event=>{event.preventDefault();event.stopPropagation();restore();reveal();};
      const txt=document.createElement('span');txt.className='voc-egg-txt';txt.textContent=best;
      node.replaceChildren(txt,...(sep?[sep.cloneNode(true)]:[]));node.classList.add('voc-egg-intercept');
      if(width>0){node.style.width=width+'px';node.style.justifyContent='space-between';}
      node.addEventListener('click',r.onClick);live.rows.push(r);
     }
     live.timer=setInterval(()=>{if(!live)return;if(!live.rows.every(r=>r.node.isConnected)){restore();return;}
      if(Date.now()-started>=cycle&&live.rows.every(r=>off(r.node)))restore();},1000);
    }
   }
  }
  clearTimeout(tickerTimer);tickerTimer=setTimeout(intercept,TICKER_GAP);
 }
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
 logoTimer=setTimeout(flicker,LOGO_FIRST);tickerTimer=setTimeout(intercept,TICKER_FIRST);
 window.VocSignalEgg={reveal,flicker,intercept,restore,lockLeft};
})();
