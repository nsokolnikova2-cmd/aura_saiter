/* «Вестник Независимых Систем» — сайт новостей КНС (signal.html), подпольный «Свободный Голонет». RP-канал: читатели видят только «живой» канал КНС.
   Новости пишет редакция; перехваты — публикации «Голоса Корусанта», переписанные КНС (на главной — отдельным блоком).
   Читают все, у кого есть ссылка; пишут теневые редакторы (проверяет база: voc_shadow).
   Весь текст выводится только через textContent. */
(function(){
 'use strict';
 const build='20261231-weekly-124';window.VocBuildGuard?.loaded(build);
 if(window.VocBuildGuard&&window.VocBuildGuard.build!==build)return;
 const config=window.VOC_SYNC_CONFIG?.supabase;
 const SITE='index.html?post=';
 const TOPICS={war:'Война и армия',politics:'Политика и власть',aftermath:'Беженцы и последствия войны'};
 const RESULTS={published:'✅ опубликовано',draft:'📝 в черновики',waiting:'⏳ ждёт «Голос Корусанта»',rewritten:'✎ переработано',skipped:'⏭ пропущено',failed:'⚠ не удалось'};
 const KINDS={topic:['✦','Помощник'],twin:['⇆','КНС-версия'],daily:['☀','Ежедневный выпуск'],rewrite:['✎','Переработка']};
 const LIE_LABEL='Республика заявляет';
 const TASK_STATUS={queued:'в очереди',running:'пишется…',done:'готово',failed:'не удалось'};
 const SITE_FIELDS=[['brandNew','Название сайта (крупно)'],['brandOld','Зачёркнутое название'],['brandOldNote','Пометка у зачёркнутого названия'],['kicker','Строка над названием'],['subtitle','Подзаголовок'],
  ['summaryTitle','Главная: раздел новостей (крупные карточки)'],['eventsTitle','Главная: раздел хроники (список)'],['interceptTitle','Главная: раздел перехватов'],
  ['alert','Тревожная полоса сверху'],['stamp','Штамп'],['tickerLabel','Ярлык бегущей строки'],['author','Подпись новостей по умолчанию'],['interceptAuthor','Подпись перехватов по умолчанию']];
 const INT_TAB=':int';
 let client=null,known=false,signedIn=false,identity=0,me=null,bank=null;
 let canEdit=false,isOwner=false,tab='all',edTab='posts';
 let site={},rubrics=[],posts=[],more=false,feedTab=null,ticker=[],urgent=null,important=[],front=[],intercepts=[];
 let editing=null,dirty=false,busy=false,opened=null;
 let republic=[],republicOffset=0,republicMore=false,republicLoaded=false,mine=[],mineMore=false,mineLoaded=false;
 let ai=null,access=null,media=null,taskWatch=null,richEditor=null,pings=null;
 // Оформленный текст, видео и документы (vendor/shadow-rich.js). Без него — простой текст.
 const Rich=window.VocShadowRich||null;

 const $=(tag,attrs={},...kids)=>{
  const node=document.createElement(tag);
  for(const [k,v] of Object.entries(attrs)){
   if(v===undefined||v===null||v===false)continue;
   if(k==='class')node.className=v;else if(k.startsWith('on'))node.addEventListener(k.slice(2),v);else if(k==='bg')setBg(node,v);
   else if(k==='rc')node.style.setProperty('--rc',/^#[0-9a-f]{6}$/i.test(v)?v:'#4a6cf7');else node.setAttribute(k,v===true?'':v);
  }
  for(const kid of kids.flat())if(kid!==null&&kid!==undefined&&kid!==false)node.append(kid.nodeType?kid:String(kid));
  return node;
 };
 const byId=id=>document.getElementById(id);
 function setBg(node,src){
  const url=/^https:\/\//.test(src||'')?src:'assets/banner-coruscant.jpg';
  node.style.backgroundImage='url("'+url.replace(/["\\\n\r]/g,c=>encodeURIComponent(c))+'")';
 }
 const pad=n=>String(n).padStart(2,'0');
 const crs=ms=>new Date(Number(ms)+3*3600e3);
 const when=ms=>{if(!ms)return '';const d=crs(ms);return pad(d.getUTCDate())+'.'+pad(d.getUTCMonth()+1)+'.'+d.getUTCFullYear()+' '+pad(d.getUTCHours())+':'+pad(d.getUTCMinutes());};
 const hhmm=ms=>{const d=crs(ms);return pad(d.getUTCHours())+':'+pad(d.getUTCMinutes());};
 // Поле «время публикации» — по Корусанту (UTC+3), до секунды.
 const toInput=ms=>{const d=crs(ms);return d.getUTCFullYear()+'-'+pad(d.getUTCMonth()+1)+'-'+pad(d.getUTCDate())+'T'+pad(d.getUTCHours())+':'+pad(d.getUTCMinutes())+':'+pad(d.getUTCSeconds());};
 const fromInput=v=>{if(!v)return null;const t=Date.parse(v.length===16?v+':00Z':v+'Z');return Number.isFinite(t)?t-3*3600e3:null;};
 const rubric=id=>rubrics.find(r=>r.id===id)||{id,name:'Передача',icon:'•',color:'#4a6cf7',kind:'feed',block:'events'};
 const BLOCKS={summary:'Главная: новости (крупно)',events:'Главная: хроника (список)'};
 const isLies=p=>rubric(p.rubric).kind==='lies';
 // Блок «Ложь Республики» включается у каждой публикации отдельно, со своей подписью.
 const hasLie=p=>Boolean(p.claimOn);
 // Перехват — сделан из публикации «Голоса Корусанта» (автоперехват, КНС-версия, ручной перехват); остальное — новости редакции.
 const isIntercept=p=>p.intercepted===undefined?Boolean(p.sourceId)||p.origin==='intercept':p.intercepted===true;
 const lieLabel=p=>(p.claimLabel||LIE_LABEL).toUpperCase();
 const state=(text,error=false)=>{const node=byId('state');node.textContent=text||'';node.classList.toggle('error',Boolean(error));node.hidden=!text;};
 function toast(text,error=false){const node=$('div',{class:'toast'+(error?' bad':''),role:'status'},text);document.body.append(node);setTimeout(()=>node.remove(),error?5200:2800);}
 async function call(action,data={}){
  const generation=identity;
  const result=await client.shadow(action,data);
  if(generation!==identity)throw Error('Аккаунт изменился. Повторите действие.');
  return result;
 }
 // 🔔 Пинги бота КНС в Discord (cloud/shadow-bot.sql): список ролей и публикация с выбранной ролью.
 async function pingCall(action,data={}){
  if(typeof client.shadowPing!=='function')throw Object.assign(Error('Выбор пинга недоступен'),{pingMissing:true});
  const generation=identity;
  const result=await client.shadowPing(action,data);
  if(generation!==identity)throw Error('Аккаунт изменился. Повторите действие.');
  return result;
 }
 async function loadPings(){
  try{pings=await pingCall('roles');}
  catch(error){pings=error.pingMissing?{missing:true}:null;if(!error.pingMissing)throw error;}
  return pings;
 }
 const pingName=id=>(pings?.roles||[]).find(r=>r.id===id)?.name||'роль';
 // Перед публикацией: кого уведомить. Возвращает id роли, '' (без пинга), undefined (бот без выбора пинга) или null (отмена).
 async function choosePing(){
  if(!pings){try{await loadPings();}catch(error){toast(error.message||String(error),true);return null;}}
  if(pings.missing)return undefined;
  return new Promise(resolve=>{
   const back=document.activeElement;
   const key=e=>{if(e.key==='Escape'){e.preventDefault();close(null);}};
   const close=value=>{box.remove();document.removeEventListener('keydown',key,true);back?.focus?.();resolve(value);};
   const box=$('div',{class:'ping-dlg',role:'dialog','aria-modal':'true','aria-labelledby':'pingDlgTitle',onclick:e=>{if(e.target===box)close(null);}},
    $('div',{class:'ping-card'},$('h2',{id:'pingDlgTitle'},'🔔 Кого уведомить в Discord?'),
     $('p',{class:'hint'},'Карточка публикации появится в канале КНС. Пинг получит только выбранная роль — или никто.'),
     $('div',{class:'ping-opts'},...(pings.roles||[]).map(r=>$('button',{type:'button',class:'btn','data-ping':r.id,onclick:()=>close(r.id)},'🔔 @'+r.name)),
      $('button',{type:'button',class:'btn ghost','data-ping':'',onclick:()=>close('')},'🔕 Без пинга')),
     $('div',{class:'row-btns'},$('button',{type:'button',class:'btn ghost',onclick:()=>close(null)},'Отмена'))));
   document.body.append(box);document.addEventListener('keydown',key,true);box.querySelector('[data-ping]')?.focus();
  });
 }
 async function task(work,okText){
  if(busy)return false;busy=true;document.body.classList.add('busy');
  try{await work();if(okText)toast(okText);return true;}
  catch(error){toast(error.message||String(error),true);return false;}
  finally{busy=false;document.body.classList.remove('busy');}
 }
 const route=()=>{const m=/^#post=(.+)$/.exec(location.hash);if(m)return {post:decodeURIComponent(m[1])};if(location.hash==='#editor')return {editor:true};return {};};
 const go=hash=>{if(location.hash===hash)render();else location.hash=hash;};
 const openPost=id=>go('#post='+encodeURIComponent(id));
 const clickable=(node,id)=>{node.tabIndex=0;node.addEventListener('click',()=>openPost(id));node.addEventListener('keydown',e=>{if(e.key==='Enter')openPost(id);});return node;};

 // ===== Оформление (шапка, полоса, строка) =====
 function applySite(){
  const set=(id,text)=>{const node=byId(id);if(node&&text!==undefined)node.textContent=text;};
  set('siteAlert',site.alert);set('siteKicker',site.kicker);set('siteBrandOld',site.brandOld);set('siteBrandNew',site.brandNew);
  set('siteSubtitle',site.subtitle);set('siteStamp',site.stamp);set('tickerLabel',site.tickerLabel);
  if(site.brandNew)byId('siteBrandNew').dataset.t=site.brandNew;
  set('siteBrandNote',site.brandOldNote);byId('siteBrandNote').hidden=!site.brandOld||!site.brandOldNote;
  byId('siteBrandOld').hidden=!site.brandOld;byId('siteStamp').hidden=!site.stamp;byId('siteAlert').hidden=!site.alert;
  byId('siteRubricLine').textContent=rubrics.map(r=>r.name).join(' · ');
  if(site.brandNew)document.title=site.brandNew+' · Свободный Голонет';
 }
 function renderTicker(){
  const run=byId('ticker');run.textContent='';
  const custom=String(site.tickerText||'').split('\n').map(t=>t.trim()).filter(Boolean);
  const items=custom.length?custom:(ticker.length?ticker.map(p=>(isIntercept(p)?'⚡':rubric(p.rubric).icon||'•')+' '+p.title):['Свободный Голонет на связи. Ожидайте выпуска.']);
  for(const t of items.concat(items))run.append($('span',{},t));
 }

 // ===== Лента =====
 async function loadFeed(reset){
  const result=await call('feed',{rubric:tab==='all'||tab===INT_TAB?'':tab,kind:tab==='all'?'news':tab===INT_TAB?'intercept':'',offset:reset?0:posts.length});
  posts=reset?result.posts:posts.concat(result.posts.filter(p=>!posts.some(x=>x.id===p.id)));
  more=Boolean(result.more);feedTab=tab;
  canEdit=result.canEdit===true;isOwner=result.isOwner===true;
  if(result.site){site=result.site;rubrics=result.rubrics||[];urgent=result.urgent||null;important=result.important||[];front=result.front||[];applySite();}
  if(tab==='all'&&reset){intercepts=result.intercepts||[];ticker=posts.slice(0,5).concat(intercepts.slice(0,3));}
 }
 function badges(p,{extra=[],time=true,kind=true}={}){
  const r=rubric(p.rubric);
  return $('div',{class:'meta'},$('span',{class:'badge rub',rc:r.color},((r.icon?r.icon+' ':'')+r.name).toUpperCase()),
   p.urgent?$('span',{class:'badge',style:'color:#fff;background:var(--red);border-color:var(--red)'},'СРОЧНО'):null,
   kind&&isIntercept(p)?$('span',{class:'badge b-int'},'⚡ ПЕРЕХВАЧЕНО'):null,p.media?$('span',{class:'badge'},'▶ ВИДЕО'):null,...extra,time?$('span',{},when(p.createdAt)+' CRS'):null);
 }
 const saidText=p=>p.claim||p.sourceTitle||'«Всё идёт по плану»';
 const leadLie=p=>$('p',{class:'lead-lie'},$('b',{},lieLabel(p)+': '),$('s',{},saidText(p)),' — ЛОЖЬ');
 function lieCard(p){
  return clickable($('article',{class:'lie'},
   $('div',{class:'said'},$('div',{class:'lab'},lieLabel(p)),$('p',{},p.claim||p.sourceTitle||'«Всё идёт по плану», — уверяет Голонет.'),
    p.sourceId?$('a',{class:'src',href:SITE+encodeURIComponent(p.sourceId),target:'_blank',rel:'noopener',onclick:e=>e.stopPropagation()},'«Голос Корусанта» ↗'):null,
    $('span',{class:'x'},'ЛОЖЬ')),
   $('div',{class:'truth'},$('div',{class:'lab'},isIntercept(p)?'ПЕРЕХВАЧЕНО':'ПРАВДА'),p.image?$('div',{class:'th2',bg:p.image}):null,badges(p,{kind:false}),$('h3',{},p.title),p.lead?$('p',{class:'leadtxt'},p.lead):null)),p.id);
 }
 // Главная «Вестника»: главный материал во всю ширину → новости редакции (журнальная сетка) → перехваты (досье) → хроника (лента со временем).
 function heroCard(p){
  const intc=isIntercept(p);
  return clickable($('article',{class:'hero'+(intc?' is-int':'')},$('div',{class:'img',bg:p.image}),
   $('div',{class:'hero-txt'},$('div',{class:'hero-kick'},$('span',{},p.pinned?'◉ ГЛАВНОЕ':'◉ ГЛАВНОЕ СЕЙЧАС'),$('span',{},intc?'ПЕРЕХВАТ У РЕСПУБЛИКИ':'НОВОСТИ РЕДАКЦИИ')),
    badges(p,{extra:p.pinned?[$('span',{class:'badge',style:'color:var(--amber);border-color:var(--amber)'},'📌 ЗАКРЕПЛЕНО')]:[]}),
    $('h2',{class:'glitch-hover','data-t':p.title},p.title),hasLie(p)?leadLie(p):null,p.lead?$('p',{class:'leadtxt'},p.lead):null,
    $('div',{class:'go'},intc?'РАСШИФРОВАТЬ ПЕРЕХВАТ →':'ЧИТАТЬ НОВОСТЬ →'))),p.id);
 }
 function newsCard(p,extra=''){
  return clickable($('article',{class:('card news '+extra).trim()+(hasLie(p)?' lie-slide':'')},$('div',{class:'img',bg:p.image}),
   hasLie(p)?$('div',{class:'said-strip'},$('span',{class:'x'},'ЛОЖЬ'),$('div',{class:'lab'},lieLabel(p)),$('p',{},saidText(p))):null,
   $('div',{class:'txt'},badges(p),$('h3',{},p.title),p.lead?$('p',{class:'leadtxt'},p.lead):null)),p.id);
 }
 // Перехват — «досье»: что сказал «Голос Корусанта» (зачёркнуто) → правда КНС.
 function fileCard(p){
  const code=String(p.id||'').replace(/^sh-/,'').slice(0,6).toUpperCase()||'——';
  const lie=hasLie(p),was=lie?saidText(p):p.sourceTitle;
  return clickable($('article',{class:'file'+(lie?' lie-file':'')},
   $('div',{class:'file-bar'},$('span',{},'▌ПЕРЕХВАТ #'+code),$('span',{},hhmm(p.createdAt)+' CRS · '+when(p.createdAt).slice(0,5))),
   p.image?$('div',{class:'file-img img',bg:p.image}):null,
   $('div',{class:'file-body'},
    was?$('div',{class:'file-was'},$('span',{class:'lab'},lie?lieLabel(p):'«ГОЛОС КОРУСАНТА» ПИСАЛ'),$('s',{},was),lie?$('span',{class:'x'},'ЛОЖЬ'):null):null,
    $('div',{class:'file-now'},$('span',{class:'lab'},'ПРАВДА КНС'),$('h3',{},p.title)),
    badges(p,{kind:false,time:false}),p.lead?$('p',{class:'leadtxt'},p.lead):null,
    $('div',{class:'go'},'РАСШИФРОВАТЬ →'))),p.id);
 }
 function chronRow(p){
  return clickable($('article',{class:'chron-row',rc:rubric(p.rubric).color},$('time',{},hhmm(p.createdAt),$('small',{},when(p.createdAt).slice(0,5))),
   $('div',{class:'chron-txt'},badges(p,{time:false}),$('h3',{},p.title),hasLie(p)?leadLie(p):null,p.lead?$('p',{class:'leadtxt'},p.lead):null),
   p.image?$('div',{class:'chron-th',bg:p.image}):null),p.id);
 }
 const section=(id,title,...kids)=>$('section',{class:'sec',id},$('h2',{class:'sec-h'},$('span',{},title)),...kids);
 function feedView(){
  if(feedTab!==tab)return [$('p',{class:'state'},'Загрузка…')];
  const ints=tab==='all'?intercepts:[];
  if(!posts.length&&!ints.length)return [$('div',{class:'empty'},tab==='all'?'Эфир пуст. Редакция готовит первый выпуск — ждите сигнала.':
   tab===INT_TAB?'Перехватов пока нет. Ретрансляторы слушают Голонет Республики.':'В этой рубрике пока нет публикаций.')];
  const view=[];
  if(tab==='all'){
   let rest=posts;
   if(posts.length){view.push(heroCard(posts[0]));rest=posts.slice(1);}
   // Блок рубрики («новости» или «хроника») задаётся в пульте → «Рубрики».
   const news=rest.filter(p=>rubric(p.rubric).block==='summary'),chron=rest.filter(p=>rubric(p.rubric).block!=='summary');
   if(news.length)view.push(section('secNews','◆ '+(site.summaryTitle||'Новости редакции').toUpperCase(),$('div',{class:'mag'},news.map((p,i)=>newsCard(p,i===0?'big':'')))));
   if(ints.length)view.push(section('secIntercepts','⚡ '+(site.interceptTitle||'Перехвачено у Республики').toUpperCase(),
    $('p',{class:'sec-note'},'Архивы Пресс-службы Республики вскрыты. Здесь — то, что пишет «Голос Корусанта», и как всё было на самом деле.'),
    $('div',{class:'files'},ints.map(fileCard)),$('div',{class:'more'},$('button',{class:'btn ghost',onclick:()=>switchTab(INT_TAB)},'Все перехваты →'))));
   if(chron.length)view.push(section('secChron','▸ '+(site.eventsTitle||'Хроника фронта').toUpperCase(),$('div',{class:'chron'},chron.map(chronRow))));
  }else if(tab===INT_TAB){
   view.push(section('secIntercepts','⚡ '+(site.interceptTitle||'Перехвачено у Республики').toUpperCase(),
    $('p',{class:'sec-note'},'Публикации «Голоса Корусанта», вскрытые и переписанные КНС.'),$('div',{class:'files'},posts.map(fileCard))));
  }else{
   view.push(section('secRubric',(rubric(tab).name||'').toUpperCase(),$('div',{class:'grid'},posts.map(p=>hasLie(p)?lieCard(p):newsCard(p)))));
  }
  if(more)view.push($('div',{class:'more'},$('button',{class:'btn ghost',onclick:()=>void task(async()=>{await loadFeed(false);render();})},tab==='all'?'Более ранние новости':'Показать ещё')));
  return view;
 }
 function sideView(){
  const boxes=[];
  if(important.length)boxes.push($('div',{class:'side-box'},$('h4',{},'САМОЕ ВАЖНОЕ'),$('ol',{},important.map(p=>$('li',{},$('a',{href:'#post='+encodeURIComponent(p.id)},p.title))))));
  if(front.length)boxes.push($('div',{class:'side-box'},$('h4',{},'СВОДКА С ФРОНТА'),$('ul',{class:'front'},front.map(f=>$('li',{},$('time',{},hhmm(f.at)+' CRS · '+when(f.at).slice(0,5)),f.text)))));
  return boxes;
 }
 function renderUrgent(){
  const slot=byId('urgentSlot');slot.textContent='';
  if(urgent)slot.append($('button',{type:'button',class:'urgent',onclick:()=>openPost(urgent.id)},$('span',{class:'dot'},'● СРОЧНАЯ ПЕРЕДАЧА'),$('span',{},urgent.title)));
 }
 function switchTab(id){
  if(!leaveEditor())return;
  tab=id;if(location.hash)location.hash='';else{render();window.scrollTo(0,0);}
  if(feedTab!==tab)void task(async()=>{await loadFeed(true);render();});
 }
 function renderTabs(){
  const nav=byId('tabs');nav.textContent='';const r=route();
  const add=(id,text,extra='')=>nav.append($('button',{type:'button',class:'tab '+extra+((r.editor?id==='editor':!r.post&&tab===id)?' on':''),onclick:()=>{
   if(id==='editor'){go('#editor');return;}
   switchTab(id);
  }},text));
  add('all','◆ Главная');add(INT_TAB,'⚡ Перехвачено','int');for(const x of rubrics)add(x.id,(x.icon?x.icon+' ':'')+x.name);
  if(canEdit)add('editor','✎ Пульт редактора','ed');
 }

 // ===== Публикация =====
 function postView(id){
  if(!opened||opened.post?.id!==id&&opened.missing!==id){
   void task(async()=>{opened=await call('get',{id});if(opened.rubrics)rubrics=opened.rubrics;render();}).then(ok=>{if(!ok&&route().post===id){opened={missing:id};render();}});
   return [$('p',{class:'state'},'Расшифровка передачи…')];
  }
  if(opened.missing)return [$('div',{class:'article'},$('button',{class:'back',onclick:()=>go('')},'← на главную'),$('div',{class:'empty'},'Сигнал потерян — публикацию, возможно, удалили.'))];
  const p=opened.post,lies=hasLie(p),intc=isIntercept(p);
  const related=(opened.related||posts.concat(intercepts)).filter(x=>x.id!==p.id).slice(0,3);
  const tools=opened.canEdit?$('div',{class:'art-tools'},
   p.status==='draft'?$('span',{class:'tag draft'},'ЧЕРНОВИК — читатели не видят'):p.status==='waiting'?$('span',{class:'tag draft'},'ЖДЁТ ПУБЛИКАЦИИ «ГОЛОСА КОРУСАНТА»'):p.scheduled?$('span',{class:'tag draft'},'ЗАПЛАНИРОВАНО'):null,
   $('button',{class:'btn ghost',onclick:()=>{editing={...p};dirty=false;edTab='posts';go('#editor');}},'✎ Править'),
   $('button',{class:'btn warn',onclick:()=>removePost(p,()=>{opened=null;go('');})},'Удалить')):null;
  return [$('div',{class:'article'},
   $('button',{class:'back',onclick:()=>go('')},'← на главную'),tools,
   $('div',{class:'kind '+(intc?'k-int':'k-news')},$('b',{},intc?'⚡ ПЕРЕХВАЧЕНО У РЕСПУБЛИКИ':'◆ НОВОСТИ РЕДАКЦИИ'),
    $('span',{},intc?'материал «Голоса Корусанта» вскрыт и переписан правдой':(site.brandNew||'Вестник Независимых Систем'))),
   badges(p,{kind:false}),$('h1',{},p.title),
   $('div',{class:'byline'},(intc?'📡 ':'✍ ')+(p.author||(intc?site.interceptAuthor:site.author)||'Информагентство КНС')+' · '+(intc?'перехвачено ':'')+when(p.createdAt)+' по Корусанту'),
   lies?$('div',{class:'lie-head'},$('div',{class:'said'},$('div',{class:'lab'},lieLabel(p)),$('p',{},saidText(p)),$('span',{class:'x'},'ЛОЖЬ')),
    $('div',{class:'truth'},$('div',{class:'lab'},intc?'ПЕРЕХВАЧЕНО':'ПРАВДА'),$('p',{},p.lead||p.title))):null,
   p.image?$('img',{class:'cover',src:p.image,alt:'',loading:'lazy',referrerpolicy:'no-referrer'}):null,
   p.lead&&!lies?$('p',{class:'ld'},p.lead):null,
   $('div',{class:'body'},Rich?Rich.render(p.bodyHtml,p.body):String(p.body||'').split(/\n\s*\n/).filter(Boolean).map(t=>$('p',{},t))),
   ...(Rich?(p.videos||[]).map(Rich.videoBlock):[]),...(Rich?(p.docs||[]).map(Rich.docBlock):[]),
   p.sourceId?$('details',{class:'cmp'},$('summary',{},'⚠ ЧТО НАПИСАЛ «ГОЛОС КОРУСАНТА» — СРАВНИТЬ С ОРИГИНАЛОМ'),
    $('div',{class:'lab'},'ОФИЦИАЛЬНАЯ ВЕРСИЯ'),$('h3',{class:'was'},p.sourceTitle||'(без заголовка)'),p.sourceLead?$('p',{class:'was'},p.sourceLead):null,
    $('a',{href:SITE+encodeURIComponent(p.sourceId),target:'_blank',rel:'noopener'},'Открыть оригинал на сайте Республики ↗')):null,
   intc?$('div',{class:'sig'},'// конец перехваченной передачи · источник: архив Пресс-службы Республики ',$('span',{class:'redact'},'XXXXXXXX'),' · КНС')
    :$('div',{class:'sig'},'// конец передачи · '+(site.brandNew||'Вестник Независимых Систем')+' · свободный Голонет · ретранслятор ',$('span',{class:'redact'},'XXXX')),
   related.length?$('section',{class:'also'},$('h2',{class:'sec-h'},$('span',{},'ЧИТАЙТЕ ТАКЖЕ')),
    $('div',{class:'also-grid'},related.map(x=>clickable($('article',{class:'also-card'+(isIntercept(x)?' is-int':'')},$('div',{class:'img',bg:x.image}),
     $('div',{class:'txt'},badges(x,{time:false}),$('h3',{},x.title),$('div',{class:'meta'},when(x.createdAt)+' CRS'))),x.id)))):null)];
 }
 function removePost(p,after){
  if(!window.confirm('Удалить «'+p.title+'» с теневой страницы? Это нельзя отменить. Оригинал на сайте Республики не изменится.'))return;
  void task(async()=>{await call('delete',{id:p.id});posts=posts.filter(x=>x.id!==p.id);ticker=ticker.filter(x=>x.id!==p.id);mine=mine.filter(x=>x.id!==p.id);
   if(editing?.id===p.id){editing=null;dirty=false;}after?.();await loadFeed(true).catch(()=>{});render();},'Удалено с теневой страницы');
 }

 // ===== Пульт редактора =====
 function leaveEditor(){
  if(dirty&&!window.confirm('Несохранённые изменения в форме будут потеряны. Уйти?'))return false;
  dirty=false;return true;
 }
 const blank=()=>({id:null,rubric:rubrics[0]?.id||'',title:'',lead:'',body:'',claim:'',claimOn:false,claimLabel:'',image:'',author:site.author||'',sourceId:null,pinned:false,important:false,urgent:false});
 function editorView(){
  if(!known)return [$('p',{class:'state'},'Проверка доступа…')];
  if(!canEdit)return [$('div',{class:'lock'},$('div',{class:'kick'},'ДОСТУП ЗАКРЫТ · ШИФР КНС'),$('h2',{},'Пульт редакции «Вестника»'),
   $('p',{class:'leadtxt'},signedIn?'Ваш позывной не в списке редакции. Здесь переписывают ложь Республики — доступ выдаёт владелец сайта.':'Терминал редакции вас не узнал. Войдите в свой аккаунт на основном сайте в этом же браузере, затем обновите эту страницу.'),
   $('div',{class:'row-btns',style:'justify-content:center'},$('a',{class:'btn amber',href:'index.html',target:'_blank',rel:'noopener'},'Открыть основной сайт ↗'),$('button',{class:'btn ghost',onclick:()=>location.reload()},'Обновить страницу')))];
  const sub=(id,text)=>$('button',{type:'button',class:'tab'+(edTab===id?' on':''),onclick:()=>{if(edTab===id)return;if(edTab==='posts'&&!leaveEditor())return;edTab=id;render();}},text);
  const switcher=$('div',{class:'subtabs'},sub('posts','✎ Публикации'),sub('topics','✦ ИИ-редакция'),sub('rubrics','▦ Рубрики'),sub('look','◧ Оформление'),sub('ai','📡 Автоперехват'),isOwner?sub('access','🔑 Доступ'):null);
  const panes={posts:postsPane,topics:topicsPane,rubrics:rubricsPane,look:lookPane,ai:aiPane,access:isOwner?accessPane:postsPane};
  return [switcher,...[].concat((panes[edTab]||postsPane)())];
 }

 // ===== Иллюстрации: Databank, общая библиотека (ИИ-редакция + своя), ссылка, загрузка своего фото =====
 const norm=v=>String(v||'').toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/g,' ').trim();
 async function databank(query){
  if(!bank){const r=await fetch('supabase/functions/ai-editor/databank-catalog.json?v='+encodeURIComponent(build),{cache:'force-cache'});if(!r.ok)throw Error('Databank недоступен');bank=(await r.json()).filter(x=>!x?.legacyOnly&&/^https:\/\//.test(x?.image||''));}
  const text=norm(query),haystack=' '+text+' ';
  const places=[...new Set(bank.filter(row=>row.place&&[row.place,row.placeRu].some(name=>name&&haystack.includes(' '+norm(name)+' '))).map(row=>row.place))];
  let rest=haystack;
  for(const row of bank.filter(r=>places.includes(r.place)))for(const name of [row.place,row.placeRu]){
   const phrase=norm(name);if(phrase)rest=rest.replaceAll(' '+phrase+' ',' ');
  }
  const words=(places.length?rest:text).trim().split(/\s+/).filter(w=>w.length>2&&!['для','про','над','при','планета','планете','планеты','the','and','from'].includes(w));
  return bank.filter(row=>!places.length||places.includes(row.place)).map((row,i)=>({row,i,score:words.filter(w=>norm(row.title+' '+row.terms+' '+row.slug+' '+(row.placeRu||'')+' '+(row.place||'')).includes(w)).length}))
   .filter(x=>!words.length||x.score).sort((a,b)=>b.score-a.score||a.i-b.i).map(({row})=>({url:row.image+'&width=1280',title:row.title,source:row.source||'Databank'}));
 }
 async function uploadOwn(file){
  if(!window.VocImageTools||!window.VocMediaStorage)throw Error('Загрузка фото недоступна в этом браузере — вставьте ссылку.');
  if(!me)throw Error('Войдите в аккаунт на основном сайте.');
  const storage=window.VocMediaStorage(config,{user:()=>me,token:()=>client.accessToken()});let failure=null;
  window.VocImageTools.configure({upload:blob=>storage.uploadPhoto(blob,{folder:'shadow'}),fallback:error=>{failure=error;}});
  const url=await window.VocImageTools.read(file);
  if(!/^https:\/\//.test(url||''))throw Error('Фото не загружено'+(failure?': '+failure.message:'')+' Вставьте ссылку на фото или выберите из библиотеки.');
  return url;
 }
 const fileButton=(text,onUrl)=>{
  const inputFile=$('input',{type:'file',accept:'image/jpeg,image/png,image/webp',hidden:true,onchange:()=>{const file=inputFile.files[0];inputFile.value='';if(!file)return;
   void task(async()=>{const url=await uploadOwn(file);await onUrl(url,file);},'Фото загружено');}});
  return [$('button',{type:'button',class:'btn ghost',onclick:()=>inputFile.click()},text),inputFile];
 };
 function coverPicker(onPick){
  const box=$('div',{});let shown=false,searchGeneration=0;
  const q=$('input',{maxlength:'100',placeholder:'Поиск: дроиды, Корусант, флот, Джеонозис…'});
  const results=$('div',{});
  const tile=(m,review=false)=>$('button',{type:'button','aria-label':m.title||'Выбрать изображение',title:(m.title||'')+(m.source?' · '+m.source:m.own?' · своя библиотека':' · библиотека ИИ-редакции'),bg:review?undefined:m.url,onclick:()=>{if(review&&!confirm('Проверьте источник и права на использование. Изображение должно подходить теме и месту статьи. Использовать эту иллюстрацию?'))return;onPick(m.url);++searchGeneration;box.replaceChildren();shown=false;}});
  const bankTile=m=>{
   const button=tile(m,true);
   try{const u=new URL(m.url);if(u.protocol==='https:'&&u.hostname==='lumiere-a.akamaihd.net'&&!u.username&&!u.password&&!u.hash&&u.pathname.startsWith('/v1/images/')){u.searchParams.set('width','320');button.append($('img',{src:u.href,alt:'',loading:'lazy',referrerpolicy:'no-referrer'}));}}catch(_){}
   return $('div',{class:'bank-tile'},button,$('span',{class:'bank-title'},m.title||'Иллюстрация'),/^https:\/\/www\.starwars\.com\//.test(m.source||'')?$('a',{href:m.source,target:'_blank',rel:'noopener noreferrer'},'Источник ↗'):null);
  };
  const search=()=>{const text=q.value.trim(),generation=++searchGeneration;results.replaceChildren($('p',{class:'hint'},'Поиск…'));
   void Promise.all([call('media',{q:text}).then(r=>r.items||[],()=>[]),databank(text).then(items=>({items}),()=>({items:[],error:true}))]).then(([lib,found])=>{
    if(generation!==searchGeneration||!shown)return;
    const db=found.items,gallery=$('div',{class:'gallery'},db.map(bankTile));
    results.replaceChildren(
     $('div',{class:'hint'},'БИБЛИОТЕКА'),lib.length?$('div',{class:'gallery'},lib.map(tile)):$('p',{class:'hint'},'Ничего не найдено.'),
     $('div',{class:'hint',style:'margin-top:8px'},'DATABANK «ЗВЁЗДНЫХ ВОЙН»'),
     found.error?$('p',{class:'hint'},'Каталог недоступен. Попробуйте позже.'):db.length?gallery:$('p',{class:'hint'},'Ничего не найдено.'),
     $('p',{class:'hint'},'Проверьте соответствие изображения статье и разрешение на использование. Откройте источник под изображением.'));
   });};
  q.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();search();}});
  const open=()=>{if(shown){++searchGeneration;box.replaceChildren();shown=false;return;}shown=true;
   box.replaceChildren($('div',{class:'picker'},$('div',{class:'row-btns',style:'margin:0 0 8px'},q,$('button',{type:'button',class:'btn ghost',onclick:search},'Найти')),results));search();};
  return {button:$('button',{type:'button',class:'btn ghost',onclick:open},'🖼 Databank и библиотека'),upload:fileButton('⬆ Загрузить своё',url=>{onPick(url);}),box};
 }
 function postsPane(){
  const p=editing||blank();const f={};
  const mark=()=>{dirty=true;};
  const input=(key,node)=>{f[key]=node;if(node.type==='checkbox')node.checked=Boolean(p[key]);else node.value=p[key]||'';node.addEventListener('input',mark);node.addEventListener('change',mark);return node;};
  const preview=$('img',{class:'cover-preview',alt:'',hidden:!p.image,referrerpolicy:'no-referrer'});if(p.image)preview.src=p.image;
  const rub=input('rubric',$('select',{},rubrics.map(r=>$('option',{value:r.id},(r.icon?r.icon+' ':'')+r.name+(r.kind==='lies'?' (ложь против правды)':'')))));
  // Блок «Ложь Республики»: добавить/убрать у любой публикации, подпись — своя.
  const claimOn=input('claimOn',$('input',{type:'checkbox'}));
  const claimWrap=$('div',{class:'lie-edit'},$('label',{},'ПОДПИСЬ БЛОКА (пусто — «'+LIE_LABEL+'»)'),input('claimLabel',$('input',{maxlength:'40',placeholder:LIE_LABEL})),
   $('label',{},'ЧТО ЗАЯВЛЯЕТ РЕСПУБЛИКА (ложь, которую разоблачаем)'),input('claim',$('textarea',{rows:'2',maxlength:'600',style:'min-height:64px',placeholder:'Например: «Войска планово отходят на заранее подготовленные позиции»'})));
  const showClaim=()=>{claimWrap.hidden=!claimOn.checked;};claimOn.addEventListener('change',showClaim);showClaim();
  rub.addEventListener('change',()=>{if(!p.id&&rubric(rub.value).kind==='lies'&&!claimOn.checked){claimOn.checked=true;showClaim();}});
  const image=input('image',$('input',{type:'url',placeholder:'https://…',maxlength:'2000'}));
  const updatePreview=()=>{const v=image.value.trim();preview.hidden=!/^https:\/\//.test(v);if(!preview.hidden)preview.src=v;};
  image.addEventListener('input',updatePreview);
  const picker=coverPicker(url=>{image.value=url;dirty=true;updatePreview();});
  const waiting=p.status==='waiting';
  // Текст с оформлением: Ж К Ч З, размер, цвет. Без модуля оформления — обычное поле.
  richEditor?.destroy?.();richEditor=Rich?Rich.editor({html:p.bodyHtml,text:p.body,onChange:mark}):null;
  const bodyField=richEditor?richEditor.node:input('body',$('textarea',{rows:'10',maxlength:'12000'}));
  const videos=(p.videos||[]).map(v=>({...v})),docs=(p.docs||[]).map(d=>({...d}));
  const videoBox=Rich?mediaEditor('video',videos,mark):null,docBox=Rich?mediaEditor('doc',docs,mark):null;
  const at=$('input',{type:'datetime-local',step:'1',hidden:true});if(p.scheduled&&p.createdAt)at.value=toInput(p.createdAt);at.addEventListener('input',mark);
  const save=status=>{
   if(waiting&&status==='published')status='waiting';
   const body=richEditor?richEditor.text():f.body.value.trim();
   const data={id:p.id||'',revision:p.revision,rubric:f.rubric.value,title:f.title.value.trim(),lead:f.lead.value.trim(),body,claim:f.claim.value.trim(),
    claimOn:f.claimOn.checked,claimLabel:f.claimLabel.value.trim(),
    image:f.image.value.trim(),author:f.author.value.trim(),sourceId:p.sourceId||'',pinned:f.pinned.checked,important:f.important.checked,urgent:f.urgent.checked,status};
   if(richEditor){data.bodyHtml=richEditor.html();data.videos=videos;data.docs=docs;}
   if([...body].length>12000){toast('Текст длиннее 12000 символов — сократите',true);return;}
   if(data.claimOn&&!data.claim){toast('Напишите, что заявляет Республика, или уберите блок «Ложь Республики»',true);f.claim.focus();return;}
   const publishAt=fromInput(at.value);if(publishAt&&publishAt>Date.now())data.publishAt=publishAt;
   if([...data.title].length<3){toast('Нужен заголовок (от 3 символов)',true);f.title.focus();return;}
   if(data.image&&!/^https:\/\//.test(data.image)){toast('Фото: ссылка должна начинаться с https://',true);f.image.focus();return;}
   const okText=status==='draft'?'Сохранено в черновики':status==='waiting'?'Сохранено — ожидает решения редакции':data.publishAt?'Запланировано на '+when(data.publishAt)+' CRS':p.id&&p.status!=='draft'?'Изменения сохранены':'Опубликовано';
   const run=ping=>void task(async()=>{
    let result;
    if(ping===undefined)result=await call('save',data);
    else try{result=await pingCall('publish',{post:data,ping});}
     catch(error){if(!error.pingMissing){pings=null;throw error;}pings={missing:true};result=await call('save',data);}
    editing=null;dirty=false;opened=null;await Promise.all([loadMine(true),loadFeed(true)]);republicLoaded=false;render();
    if(!p.id&&status==='published'&&!data.publishAt)openPost(result.post.id);},
    okText+(ping===undefined?'':ping?' · пинг: @'+pingName(ping):' · без пинга'));
   // Новое сообщение в Discord появится только у новой публикации или черновика, который выходит в ленту:
   // тогда спрашиваем, кого пингануть. Правки уже вышедших публикаций никого не пингуют.
   const firstRelease=status!=='draft'&&(!p.id||p.status==='draft');
   if(!firstRelease){run();return;}
   if(busy)return;
   void choosePing().then(choice=>{if(choice!==null)run(choice);});
  };
  const form=$('div',{class:'pane'},
   $('h2',{},p.id?(p.status==='draft'?'📝 Черновик':waiting?'⏳ КНС-версия (ждёт)':'✎ Правка публикации'):p.sourceId?'⚡ Перехват публикации Республики':'＋ Новая публикация'),
   p.sourceId?$('p',{class:'hint'},'Оригинал: «'+(p.sourceTitle||'')+'». На сайте Республики он не изменится.'):null,
   waiting?$('p',{class:'hint'},'Старый ожидающий материал: проверьте его перед публикацией.'):null,
   $('label',{},'РУБРИКА'),rub,
   $('label',{},'ЗАГОЛОВОК'),input('title',$('input',{maxlength:'180',placeholder:'Например: Мар-Сара устояла'})),
   $('label',{class:'flag-line'},claimOn,'Блок «Ложь Республики» в этой публикации'),claimWrap,
   $('label',{},'ЛИД (1–2 предложения)'),input('lead',$('textarea',{rows:'3',maxlength:'800',style:'min-height:80px'})),
   $('label',{},richEditor?'ТЕКСТ (Enter — новый абзац; выделите слова, чтобы изменить размер или цвет)':'ТЕКСТ (абзацы — через пустую строку)'),bodyField,
   videoBox?$('label',{},'🎬 ВИДЕО (YouTube, VK Видео, RuTube или файл до 50 МБ)'):null,videoBox,
   docBox?$('label',{},'📄 ДОКУМЕНТЫ (Google Документ, Таблица, Презентация, Форма, файл Диска)'):null,docBox,
   $('label',{},'ФОТО (ссылка https://…)'),image,$('div',{class:'row-btns',style:'margin-top:8px'},picker.button,...picker.upload,
    $('button',{type:'button',class:'btn ghost',title:'Сохранить это фото в свою библиотеку',onclick:()=>saveToLibrary(image.value.trim(),f.title.value.trim())},'＋ В библиотеку')),picker.box,preview,
   $('div',{class:'two'},$('div',{},$('label',{},'ПОДПИСЬ'),input('author',$('input',{maxlength:'60',placeholder:(p.sourceId?site.interceptAuthor:site.author)||'Информагентство КНС'}))),
    $('div',{hidden:true},$('label',{},'ВРЕМЯ ВЫХОДА, CRS'),at)),
   $('div',{class:'flags'},$('label',{},input('pinned',$('input',{type:'checkbox'})),'📌 Главное (наверху ленты)'),
    $('label',{},input('important',$('input',{type:'checkbox'})),'★ В «Самое важное»'),
    $('label',{},input('urgent',$('input',{type:'checkbox'})),'● СРОЧНО (плашка до конца суток)')),
   $('div',{class:'row-btns'},
    $('button',{class:'btn',onclick:()=>save('published')},waiting||p.id&&p.status!=='draft'?'Сохранить':'Опубликовать'),
    $('button',{class:'btn ghost',onclick:()=>save('draft')},p.id&&p.status!=='draft'?'Снять в черновики':'В черновики'),
    (editing?$('button',{class:'btn ghost',onclick:()=>{if(!leaveEditor())return;editing=null;render();}},'Отмена'):null),
    (p.id?$('button',{class:'btn warn',onclick:()=>removePost(p)},'Удалить'):null)),
   p.id?aiTools(p):null);

  const list=$('div',{class:'pane'},$('h2',{},'Публикации канала'),$('p',{class:'hint'},'Все публикации, черновики и запланированные — правка и удаление.'),
   !mine.length?$('p',{class:'hint'},mineLoaded?'Пока пусто.':'Загрузка…'):null,
   $('div',{class:'list'},mine.map(x=>$('div',{class:'li'},$('div',{class:'th',bg:x.image}),$('div',{class:'t'},
     x.status==='draft'?$('span',{class:'tag draft'},'ЧЕРНОВИК'):x.status==='waiting'?$('span',{class:'tag draft'},'ЖДЁТ'):x.scheduled?$('span',{class:'tag draft'},'ЗАПЛАН.'):null,x.urgent?$('span',{class:'tag urg'},'СРОЧНО'):null,isIntercept(x)?$('span',{class:'tag int'},'ПЕРЕХВАТ'):$('span',{class:'tag news'},'НОВОСТЬ'),
     (x.pinned?'📌 ':'')+(x.important?'★ ':'')+x.title,$('small',{},rubric(x.rubric).name+' · '+when(x.createdAt))),
    $('button',{class:'btn ghost',onclick:()=>void openForEdit(x.id)},'Править'),$('button',{class:'btn warn',title:'Удалить',onclick:()=>removePost(x)},'✕')))),
   mineMore?$('div',{class:'more'},$('button',{class:'btn ghost',onclick:()=>void task(async()=>{await loadMine(false);render();})},'Ещё')):null);

  const rep=$('div',{class:'pane'},$('h2',{},'⚡ Публикации Республики'),
   $('p',{class:'hint'},'«Перехватить» — копия в форму, перепишите сами. «✦» — переписать автоматически (появится примерно через минуту). На сайте Республики ничего не меняется.'),
   !republic.length?$('p',{class:'hint'},republicLoaded?'Публикаций нет.':'Загрузка…'):null,
   $('div',{class:'list'},republic.map(r=>$('div',{class:'li'+(r.intercepted?' done':'')},$('div',{class:'th',bg:r.image}),$('div',{class:'t'},r.title||'(без заголовка)',$('small',{},r.label+' · '+when(r.createdAt)+(r.intercepted?' · уже перехвачено':r.queued?' · в очереди':''))),
    $('button',{class:'btn amber',onclick:()=>{if(!leaveEditor())return;void task(async()=>{const o=await call('republic_get',{id:r.id});editing={...blank(),rubric:(rubrics.find(x=>x.kind==='lies')||rubrics[0]||{}).id,claim:o.title,claimOn:true,lead:o.lead,body:o.body,image:o.image,sourceId:o.id,sourceTitle:o.title,title:o.title,
      bodyHtml:Rich&&Array.isArray(o.paragraphs)?Rich.sanitize(o.paragraphs.map(x=>'<p>'+String(x)+'</p>').join('')):'',videos:(o.videos||[]).slice(0,10),docs:(o.docs||[]).slice(0,10)};
     if(editing.bodyHtml)editing.body=Rich.toText(editing.bodyHtml);dirty=true;render();window.scrollTo({top:0,behavior:'smooth'});});}},'Перехватить'),
    $('button',{class:'btn ghost',title:'Переписать автоматически',onclick:()=>void task(async()=>{await call('ai_run',{id:r.id});r.queued=true;render();},'Принято — черновик появится примерно через минуту')},'✦')))),
   republicMore?$('div',{class:'more'},$('button',{class:'btn ghost',onclick:()=>void task(async()=>{await loadRepublic(false);render();})},'Ещё')):null);
  if(!mineLoaded)void loadMine(true).then(render,error=>toast(error.message,true));
  if(!republicLoaded)void loadRepublic(true).then(render,error=>toast(error.message,true));
  return [$('div',{class:'row-btns',style:'margin:0 0 14px'},$('button',{class:'btn',onclick:()=>{if(!leaveEditor())return;editing=null;render();window.scrollTo({top:0,behavior:'smooth'});}},'＋ Новая публикация')),
   $('div',{class:'ed-grid'},form,$('div',{style:'display:grid;gap:20px;align-content:start'},list,rep))];
 }
 // ✦ Переработать с ИИ / ↻ Заменить — для сохранённой публикации (ИИ берёт сохранённый текст).
 function aiTools(p){
  const notes=$('textarea',{rows:'3',maxlength:'4000',style:'min-height:70px',placeholder:'Что изменить: «злее», «короче», «добавь про дроидов на Джеонозисе», «смени заголовок»…'});
  const run=(action,data,text)=>{if(dirty&&!window.confirm('Несохранённые правки в форме пропадут — ИИ берёт сохранённый текст. Продолжить?'))return;
   void task(async()=>{const r=await call(action,data);dirty=false;watchTask(r.id,'rewrite',p.id);render();},text);};
  return $('div',{class:'ai-tools'},$('h3',{},'✦ Переработать с ИИ'),notes,$('p',{class:'task-st',role:'status'},taskWatch?.post===p.id?taskWatch.text:''),
   $('div',{class:'row-btns'},
    $('button',{class:'btn amber',onclick:()=>{const t=notes.value.trim();if([...t].length<3){toast('Напишите, что изменить',true);notes.focus();return;}run('ai_rewrite',{id:p.id,notes:t},'ИИ переписывает публикацию…');}},'✦ Переработать'),
    $('button',{class:'btn ghost',title:'ИИ напишет новую новость на другую тему в эту же публикацию',onclick:()=>{if(!window.confirm('Заменить текст публикации новой новостью на другую тему?'))return;run('ai_replace',{id:p.id,notes:notes.value.trim()},'ИИ пишет замену…');}},'↻ Заменить')));
 }
 // Список видео / документов публикации: добавить по ссылке (или загрузить видеофайл), переставить, удалить.
 function mediaEditor(kind,list,mark){
  const isVideo=kind==='video';const box=$('div',{class:'media-edit'});
  const url=$('input',{type:'text',inputmode:'url',autocomplete:'off',maxlength:'2000',placeholder:isVideo?'https://www.youtube.com/watch?v=… · https://vk.com/video… · https://rutube.ru/video/…':'https://docs.google.com/document/d/…/edit'});
  const title=$('input',{maxlength:'120',placeholder:isVideo?'Подпись к видео':'Название документа'});
  const tall=isVideo?null:$('input',{type:'checkbox'});
  const draw=()=>{box.replaceChildren(
   ...list.map((m,i)=>{const parsed=isVideo?Rich.parseVideo(m.url):Rich.parseDoc(m.url);
    return $('div',{class:'mi'},$('span',{title:m.url},(isVideo?'🎬 ':(parsed?.icon||'📄')+' ')+(m.title||m.url)),$('small',{},isVideo?parsed?.label||'':(parsed?.kind||'')+(m.tall?' · высокий':'')),
     $('button',{type:'button',class:'btn ghost',title:'Выше',disabled:i===0,onclick:()=>{[list[i-1],list[i]]=[list[i],list[i-1]];mark();draw();}},'↑'),
     $('button',{type:'button',class:'btn warn',title:'Убрать',onclick:()=>{list.splice(i,1);mark();draw();}},'✕'));}),
   $('div',{class:'add'},url,title,$('button',{type:'button',class:'btn ghost',onclick:add},'＋ Добавить')),
   tall?$('label',{class:'flag-line'},tall,'Высокое окно (для длинных документов)'):null,
   isVideo?$('div',{class:'row-btns'},...videoUpload(u=>{url.value=u;add();})):
    $('p',{class:'hint'},'В Google: «Поделиться» → «Все, у кого есть ссылка» → «Читатель», затем скопируйте ссылку.'),
   !list.length?$('p',{class:'hint'},isVideo?'Видео пока нет.':'Документов пока нет.'):null);};
  function add(){
   const v=url.value.trim();if(!v){toast(isVideo?'Вставьте ссылку на видео':'Вставьте ссылку на документ Google',true);url.focus();return;}
   if(list.length>=10){toast('Не больше 10',true);return;}
   const parsed=isVideo?Rich.parseVideo(v):Rich.parseDoc(v);
   if(!parsed){toast(isVideo?'Ссылка должна начинаться с https://':'Нужна ссылка на Google Документ, Таблицу, Презентацию, Форму или файл Диска',true);url.focus();return;}
   if(isVideo&&parsed.kind==='link'&&!window.confirm('Этот сайт нельзя встроить в страницу — читатели увидят кнопку «Смотреть видео». Добавить?'))return;
   list.push(isVideo?{url:v,title:title.value.trim()}:{url:v,title:title.value.trim(),tall:tall.checked});mark();draw();url.value='';title.value='';if(tall)tall.checked=false;
  }
  draw();return box;
 }
 // Загрузка видеофайла (MP4/WebM, до 50 МБ) в хранилище видео сайта, папка shadow/<аккаунт>.
 function videoUpload(onUrl){
  const file=$('input',{type:'file',accept:'video/mp4,video/webm,video/ogg',hidden:true,onchange:()=>{const v=file.files[0];file.value='';if(!v)return;
   void task(async()=>{
    if(!window.VocMediaStorage)throw Error('Загрузка видео недоступна в этом браузере — вставьте ссылку.');
    if(!me)throw Error('Войдите в аккаунт на основном сайте.');
    if(v.size>50*1024*1024)throw Error('Видео больше 50 МБ — выложите его на YouTube / VK / RuTube и вставьте ссылку.');
    toast('Загрузка видео… не закрывайте страницу');
    const storage=window.VocMediaStorage({...config,bucket:'voc-videos',maximumBytes:50*1024*1024},{user:()=>me,token:()=>client.accessToken()});
    onUrl(await storage.upload(v,{folder:'shadow'}));},'Видео загружено');}});
  return [$('button',{type:'button',class:'btn ghost',onclick:()=>file.click()},'⬆ Загрузить видеофайл (до 50 МБ)'),file];
 }
 function saveToLibrary(url,title){
  if(!/^https:\/\//.test(url)){toast('Сначала выберите фото или вставьте ссылку https://',true);return;}
  const name=window.prompt('Название фото для библиотеки:',(title||'').slice(0,120));if(name===null)return;
  const tags=window.prompt('Слова для поиска (через пробел):','');if(tags===null)return;
  void task(async()=>{await call('media_add',{url,title:name.trim()||'Фото',tags:tags.trim()});},'Добавлено в библиотеку');
 }
 async function loadMine(reset){const result=await call('posts',{offset:reset?0:mine.length});mine=reset?result.posts:mine.concat(result.posts);mineMore=Boolean(result.more);mineLoaded=true;}
 async function loadRepublic(reset){republicOffset=reset?0:republicOffset+30;const result=await call('republic',{offset:republicOffset});republic=reset?result.items:republic.concat(result.items);republicMore=result.items.length===30;republicLoaded=true;}
 async function openForEdit(id){if(!leaveEditor())return;edTab='posts';await task(async()=>{const result=await call('get',{id});editing={...result.post};dirty=false;if(location.hash!=='#editor')location.hash='#editor';render();window.scrollTo({top:0,behavior:'smooth'});});}

 // ✦ ИИ-редакция КНС: ежедневный выпуск, помощник, правила и расписание, иллюстрации, последние выпуски.
 function topicsPane(){
  const topic=$('input',{maxlength:'300',placeholder:'Например: диверсия на верфях Куата сорвала спуск нового «Венатора»'});
  const brief=$('textarea',{rows:'4',maxlength:'4000',style:'min-height:96px',placeholder:'Планета, участники, настроение, что обязательно упомянуть и чего нельзя менять.'});
  const rub=$('select',{},$('option',{value:''},'Выберет сам'),rubrics.map(r=>$('option',{value:r.id},(r.icon?r.icon+' ':'')+r.name)));
  const at=$('input',{type:'datetime-local',step:'1',hidden:true});
  const status=$('p',{class:'task-st',role:'status'},taskWatch&&!taskWatch.post?taskWatch.text:'');
  const send=mode=>{
   const t=topic.value.trim();if([...t].length<3){toast('Напишите тему (от 3 символов)',true);topic.focus();return;}
   const publishAt=fromInput(at.value);
   void task(async()=>{const r=await call('ai_topic',{topic:t,brief:brief.value.trim(),rubric:rub.value,mode,...(publishAt&&publishAt>Date.now()?{publishAt}:{})});
    topic.value='';brief.value='';at.value='';ai=null;watchTask(r.id,mode);render();},'Задание принято');
  };
  if(!ai){void call('ai_status').then(r=>{ai=r;if(edTab==='topics')render();},()=>{});return $('p',{class:'state'},'Загрузка…');}
  const tasks=ai.tasks||[],d=ai.daily||{enabled:false,hour:8,mode:'publish',canon:''};
  const today=d.today;
  const daily=$('div',{class:'pane'},$('h2',{},'☀ Ежедневный выпуск'),
   $('p',{class:'hint'},'Раз в сутки ИИ сам пишет новость КНС на тему из мира Конфедерации (фронт, верфи, Раксус, провалы Республики…) с иллюстрацией из библиотеки. Не нравится — «↻ Заменить» в публикации.'),
   $('div',{class:'kv'},$('b',{},'Статус'),$('span',{},d.enabled?'🟢 включён · в '+pad(d.hour)+':00 CRS · '+(d.mode==='draft'?'в черновики':'сразу в ленту'):'⚪ выключен'),
    $('b',{},'Сегодня'),$('span',{},today?(TASK_STATUS[today.status]||today.status)+(today.error&&today.status!=='done'?' · '+today.error:''):d.enabled?'ещё не выходил':'—')),
   $('div',{class:'row-btns'},today?.post?$('button',{class:'btn',onclick:()=>void openForEdit(today.post)},'Открыть сегодняшний'):null,
    $('button',{class:'btn ghost',onclick:()=>void task(async()=>{const r=await call('ai_daily_now');ai=null;watchTask(r.id,d.mode);render();},'Выпуск готовится')},'＋ Выпустить ещё один сейчас')));
  const helper=$('div',{class:'pane'},$('h2',{},'✦ Помощник'),
   $('p',{class:'hint'},'Тема и пожелания — ИИ подготовит передачу КНС: заголовок, лид, текст и обложку. Обычно готово за 1–2 минуты. Черновик откроется в редакторе: правка, «Переработать с ИИ», фото, публикация.'),
   $('label',{},'ТЕМА'),topic,$('label',{},'ПОЖЕЛАНИЯ (необязательно)'),brief,
   $('div',{class:'two'},$('div',{},$('label',{},'РУБРИКА'),rub),$('div',{hidden:true},$('label',{},'ВРЕМЯ ВЫХОДА, CRS'),at)),
   $('div',{class:'row-btns'},$('button',{class:'btn ghost',onclick:()=>send('draft')},'Подготовить черновик')),status);
  const box={};
  const rules=$('div',{class:'pane'},$('h2',{},'⚙ Правила мира'),
   $('label',{},'КАНОН КНС — правила мира для ИИ (кто жив, кто где, что нельзя писать)'),
   box.canon=$('textarea',{rows:'6',maxlength:'6000',style:'min-height:120px',placeholder:'Например: Граф Дуку — глава КНС. Генерал Гривус командует флотом. Не упоминать гибель Нута Ганрея.'}),
   $('div',{class:'checks',hidden:true},$('label',{},box.on=$('input',{type:'checkbox'}),'Ежедневный выпуск включён')),
   $('div',{class:'two',hidden:true},$('div',{},$('label',{},'ЧАС ВЫХОДА (CRS)'),box.hour=$('select',{},Array.from({length:24},(_,h)=>$('option',{value:String(h)},pad(h)+':00')))),
    $('div',{},$('label',{},'ВЫПУСК'),box.mode=$('select',{},$('option',{value:'publish'},'Сразу в ленту'),$('option',{value:'draft'},'В черновики (проверю сам)')))),
   $('p',{class:'hint'},'Лимит автоперехвата и его темы — во вкладке «📡 Автоперехват». Заданий для ИИ — до 40 в сутки.'),
   $('div',{class:'row-btns'},$('button',{class:'btn',onclick:()=>void task(async()=>{
    await call('ai_settings',{canon:box.canon.value.trim(),dailyEnabled:false,dailyHour:Number(box.hour.value),dailyMode:box.mode.value});ai=await call('ai_status');render();},'Правила сохранены')},'Сохранить')));
  box.canon.value=d.canon||'';box.on.checked=Boolean(d.enabled);box.hour.value=String(d.hour??8);box.mode.value=d.mode||'publish';
  const recent=$('div',{class:'pane'},$('h2',{},'🗞 Последние выпуски и задания'),
   $('p',{class:'hint'},'Сюда же попадают КНС-версии из ИИ-редакции основного сайта.'),
   !tasks.length?$('p',{class:'hint'},'Заданий ещё не было.'):
   $('div',{class:'list'},tasks.map(x=>{const k=KINDS[x.kind]||['✦',''];return $('div',{class:'li',style:'padding:8px 10px'},$('div',{class:'t'},k[0]+' '+x.topic,
     $('small',{},when(x.at)+' · '+k[1]+' · '+(TASK_STATUS[x.status]||x.status)+(x.mode==='draft'?' · черновик':x.mode==='wait'?' · ждёт оригинал':'')+(x.error&&x.status!=='done'?' · '+x.error:''))),
    x.post?$('button',{class:'btn ghost',onclick:()=>void openForEdit(x.post)},'Открыть'):null);})),
   $('div',{class:'row-btns'},$('button',{class:'btn ghost',onclick:()=>void task(async()=>{ai=await call('ai_status');render();})},'Обновить')));
  const weeklyHost=$('div',{'aria-live':'polite'}),generation=identity;
  const weekly=$('div',{class:'pane'},$('h2',{},'События недели'),weeklyHost);
  if(window.VocWeeklyBrief){
   const widget=window.VocWeeklyBrief.create({host:weeklyHost,side:'cis',config,token:()=>client.accessToken(),active:()=>canEdit&&generation===identity});
   weekly.append($('button',{class:'btn ghost',onclick:()=>void widget.refresh()},'Обновить сводку'));void widget.refresh();
  }else weeklyHost.append($('p',{class:'hint'},'Нужно обновить страницу для просмотра сводки.'));
  return $('div',{class:'ed-grid'},$('div',{class:'col'},weekly,helper,libraryPane()),$('div',{class:'col'},rules,recent));
 }
 // 🖼 Своя библиотека иллюстраций (общая библиотека ИИ-редакции видна в поиске, но меняется там).
 let library=null;
 function libraryPane(){
  const pane=$('div',{class:'pane'},$('h2',{},'🖼 Иллюстрации'));
  if(!library){void call('media',{q:''}).then(r=>{library=(r.items||[]).filter(x=>x.own);if(edTab==='topics')render();},()=>{library=[];});pane.append($('p',{class:'hint'},'Загрузка…'));return pane;}
  const url=$('input',{type:'url',maxlength:'2000',placeholder:'https://… ссылка на фото'}),title=$('input',{maxlength:'120',placeholder:'Название: «Дроиды B2 на марше»'}),tags=$('input',{maxlength:'300',placeholder:'Слова для поиска: дроиды армия марш'});
  const add=u=>{const name=title.value.trim();if([...name].length<2){toast('Название фото — от 2 символов',true);title.focus();return Promise.resolve();}
   return call('media_add',{url:u,title:name,tags:tags.value.trim()}).then(()=>{library=null;url.value='';title.value='';tags.value='';render();toast('Добавлено в библиотеку');},e=>toast(e.message,true));};
  pane.append($('p',{class:'hint'},'Свои фото канала — ИИ подбирает их к публикациям вместе с библиотекой ИИ-редакции. Поиск в редакторе публикации ищет и в Databank.'),
   $('label',{},'НАЗВАНИЕ'),title,$('label',{},'СЛОВА ДЛЯ ПОИСКА'),tags,$('label',{},'ССЫЛКА'),url,
   $('div',{class:'row-btns'},$('button',{class:'btn',onclick:()=>{const u=url.value.trim();if(!/^https:\/\//.test(u)){toast('Ссылка должна начинаться с https://',true);return;}void add(u);}},'Добавить по ссылке'),
    ...fileButton('⬆ Загрузить файл',u=>add(u))),
   library.length?$('div',{class:'gallery lib'},library.map(m=>$('div',{class:'lib-item',title:m.title+(m.tags?' · '+m.tags:''),bg:m.url},$('span',{},m.title),
    $('button',{type:'button',class:'btn warn',title:'Убрать из библиотеки',onclick:()=>{if(!window.confirm('Убрать «'+m.title+'» из библиотеки? В уже вышедших публикациях фото останется.'))return;
     void task(async()=>{await call('media_delete',{id:m.id});library=null;render();},'Убрано');}},'✕')))):$('p',{class:'hint'},'Своих фото пока нет.'));
  return pane;
 }
 // Следит за заданием, пока открыта страница: показывает ход и итог.
 function watchTask(id,mode,post){
  const started=Date.now(),mine={id,post:post||null,text:'Задание в очереди…'};taskWatch=mine;
  const step=async()=>{
   if(taskWatch!==mine)return;
   let r;try{r=await call('ai_task',{id});}catch(_){setTimeout(step,5000);return;}
   if(taskWatch!==mine)return;
   const el=document.querySelector('.task-st');const show=t=>{mine.text=t;if(el)el.textContent=t;};
   if(r.status==='done'){taskWatch=null;ai=null;mineLoaded=false;show('Готово!');
    await loadFeed(true).catch(()=>{});
    if(mode==='rewrite'){toast('Готово — текст обновлён');if(editing?.id===post&&!dirty&&route().editor)void openForEdit(post);else render();return;}
    toast(mode==='draft'?'Черновик готов — открываю':'Опубликовано');
    if(mode==='draft'&&r.post)void openForEdit(r.post);else if(r.post)openPost(r.post);return;}
   if(r.status==='failed'){taskWatch=null;ai=null;show('Не удалось: '+(r.error||'ошибка ИИ'));toast('Не удалось: '+(r.error||'ошибка ИИ'),true);if(route().editor)render();return;}
   const attemptInfo=Number.isInteger(r.attempts)&&r.attempts>=0?' · учтённых ошибок задания: '+r.attempts+' (не все отказы провайдера входят в счётчик)':'';
   show((r.status==='running'?'ИИ пишет…':'В очереди…')+' '+Math.round((Date.now()-started)/1000)+' с'+attemptInfo+(r.error?' · повтор после ошибки: '+r.error:''));
   if(Date.now()-started<6*60e3)setTimeout(step,3000);else{taskWatch=null;show('Задание ещё выполняется — результат появится в «Последних выпусках».');}
  };
  setTimeout(step,2000);
 }

 // ▦ Рубрики
 const blockSelect=()=>$('select',{title:'В каком разделе главной показывать новости этой рубрики'},Object.entries(BLOCKS).map(([v,t])=>$('option',{value:v},t)));
 function rubricsPane(){
  const row=r=>{
   const icon=$('input',{maxlength:'8',value:r.icon,title:'Значок (эмодзи или символ)'}),name=$('input',{maxlength:'40',value:r.name}),
    color=$('input',{type:'color',value:r.color}),kind=$('select',{},$('option',{value:'feed'},'Обычная лента'),$('option',{value:'lies'},'Ложь против правды'));kind.value=r.kind;
   const block=blockSelect();block.value=r.block||'events';
   const i=rubrics.indexOf(r);
   return $('div',{class:'rub-row'},icon,name,color,kind,block,$('div',{class:'row-btns acts',style:'margin:0;gap:4px'},
    $('button',{class:'btn ghost',title:'Выше',disabled:i===0,onclick:()=>move(i,-1)},'▲'),$('button',{class:'btn ghost',title:'Ниже',disabled:i===rubrics.length-1,onclick:()=>move(i,1)},'▼'),
    $('button',{class:'btn',onclick:()=>void task(async()=>{rubrics=(await call('rubric_save',{id:r.id,name:name.value.trim(),icon:icon.value.trim(),color:color.value,kind:kind.value,block:block.value})).rubrics;applySite();render();},'Рубрика сохранена')},'✓'),
    $('button',{class:'btn warn',title:'Удалить',onclick:()=>removeRubric(r)},'✕')));
  };
  const move=(i,d)=>{const ids=rubrics.map(r=>r.id);[ids[i],ids[i+d]]=[ids[i+d],ids[i]];void task(async()=>{rubrics=(await call('rubric_order',{ids})).rubrics;applySite();render();});};
  const icon=$('input',{maxlength:'8',placeholder:'⚔'}),name=$('input',{maxlength:'40',placeholder:'Например: Сводки КНС'}),color=$('input',{type:'color',value:'#35f59a'}),
   kind=$('select',{},$('option',{value:'feed'},'Обычная лента'),$('option',{value:'lies'},'Ложь против правды')),block=blockSelect();
  return $('div',{class:'pane'},$('h2',{},'▦ Рубрики'),
   $('p',{class:'hint'},'Значок, название, цвет, вид и раздел на главной: «новости» (крупные карточки под главным материалом) или «хроника» (список со временем внизу). Перехваты у Республики всегда идут своим блоком «⚡ Перехвачено», какая бы ни была рубрика. Названия разделов меняются в «◧ Оформление». «Ложь против правды» сама включает блок «Ложь Республики» у новых публикаций. До 20 рубрик.'),
   $('div',{style:'display:grid;gap:8px'},rubrics.map(row)),
   $('h2',{style:'margin-top:20px'},'＋ Новая рубрика'),
   $('div',{class:'rub-row'},icon,name,color,kind,block,$('div',{class:'row-btns acts',style:'margin:0'},$('button',{class:'btn',onclick:()=>{
    if([...name.value.trim()].length<2){toast('Название рубрики — от 2 символов',true);return;}
    void task(async()=>{rubrics=(await call('rubric_save',{name:name.value.trim(),icon:icon.value.trim(),color:color.value,kind:kind.value,block:block.value})).rubrics;applySite();render();},'Рубрика добавлена');}},'Добавить'))));
 }
 function removeRubric(r){
  const others=rubrics.filter(x=>x.id!==r.id);if(!others.length){toast('Нельзя удалить последнюю рубрику',true);return;}
  const target=window.prompt('Удалить рубрику «'+r.name+'»? Её публикации перейдут в рубрику (впишите номер):\n'+others.map((x,i)=>(i+1)+'. '+x.name).join('\n'),'1');
  if(target===null)return;const moveTo=others[Number(target)-1];if(!moveTo){toast('Нет такого номера',true);return;}
  void task(async()=>{rubrics=(await call('rubric_delete',{id:r.id,moveTo:moveTo.id})).rubrics;if(tab===r.id)tab='all';applySite();await loadFeed(true).catch(()=>{});render();},'Рубрика удалена');
 }

 // ◧ Оформление и «Сводка с фронта»
 function lookPane(){
  const f={};
  const fields=SITE_FIELDS.map(([key,label])=>[$('label',{},label.toUpperCase()),f[key]=$('input',{maxlength:'300',value:site[key]||''})]);
  f.tickerText=$('textarea',{rows:'4',maxlength:'2000',style:'min-height:90px',placeholder:'Пусто — в строке идут заголовки последних передач'});f.tickerText.value=site.tickerText||'';
  const line=$('input',{maxlength:'200',placeholder:'Например: Сектор Абрегадо — флот Республики отходит к Корусанту'});
  const addLine=()=>{const text=line.value.trim();if([...text].length<3){toast('Строка — от 3 символов',true);return;}
   void task(async()=>{await call('front_add',{text});line.value='';await loadFeed(true);render();},'Добавлено в сводку');};
  line.addEventListener('keydown',e=>{if(e.key==='Enter')addLine();});
  return $('div',{class:'ed-grid'},
   $('div',{class:'pane'},$('h2',{},'◧ Шапка и бегущая строка'),$('p',{class:'hint'},'Пустое поле скрывает элемент (кроме названия и подписи).'),...fields.flat(),
    $('label',{},'СВОЙ ТЕКСТ БЕГУЩЕЙ СТРОКИ (каждая строка — отдельная фраза)'),f.tickerText,
    $('div',{class:'row-btns'},$('button',{class:'btn',onclick:()=>{const data={};for(const k of Object.keys(f))data[k]=f[k].value.trim();
     void task(async()=>{site=(await call('site_save',data)).site;applySite();renderTicker();render();},'Оформление сохранено');}},'Сохранить'))),
   $('div',{class:'pane'},$('h2',{},'⚔ Сводка с фронта'),$('p',{class:'hint'},'Короткие строки в боковой колонке. Видны последние 8.'),
    line,$('div',{class:'row-btns'},$('button',{class:'btn',onclick:addLine},'Добавить строку')),
    $('div',{class:'list',style:'margin-top:14px'},front.length?front.map(x=>$('div',{class:'li',style:'padding:8px 10px'},$('div',{class:'t'},x.text,$('small',{},when(x.at)+' CRS')),
     $('button',{class:'btn warn',onclick:()=>void task(async()=>{await call('front_delete',{id:x.id});await loadFeed(true);render();},'Строка удалена')},'✕'))):$('p',{class:'hint'},'Сводка пуста — колонка скрыта.'))));
 }

 // 📡 Автоперехват (видят только редакторы)
 function aiPane(){
  if(!ai){void task(async()=>{ai=await call('ai_status');render();});return $('p',{class:'state'},'Загрузка…');}
  const status=$('div',{class:'pane'},$('h2',{},'📡 Автоперехват'),
   $('p',{class:'hint'},'КНС-версия публикации «Голоса Корусанта» появляется только по запросу редакции: галка «⬢ Одновременно написать по этой теме для КНС» в ИИ-редакции, поле «⬢ Для КНС» в окне публикации или кнопка «Перехватить» здесь. Она сохраняется как черновик; редакция КНС может её проверить, опубликовать или удалить.'),
   $('p',{class:'hint'},ai.enabled?'⚠ Включён автоперехват без запроса: ИИ готовит черновики по новым публикациям про войну, политику или беженцев; решение о публикации остаётся за редакцией.':'Автоперехват без запроса выключен — без галки или поля «Для КНС» ничего не переписывается.'),
   $('div',{class:'kv'},$('b',{},'Статус'),$('span',{},ai.enabled?'🟢 включён':'⚪ выключен'),$('b',{},'Сегодня'),$('span',{},ai.today+' из '+ai.dailyLimit+' перехватов'),
    $('b',{},'В очереди'),$('span',{},String(ai.queue)),$('b',{},'Темы'),$('span',{},(ai.topics||[]).map(t=>TOPICS[t]||t).join(', ')||'нет')),
   ai.lastError?$('p',{class:'state error'},'Последняя ошибка: '+ai.lastError):null,
   $('div',{class:'row-btns'},$('button',{class:'btn ghost',onclick:()=>void task(async()=>{ai=await call('ai_status');render();})},'Обновить')),
   $('h2',{style:'margin-top:18px'},'📜 Журнал'),
   ai.log.length?$('div',{class:'list'},ai.log.map(x=>$('div',{class:'li',style:'padding:8px 10px'},$('div',{class:'t'},(RESULTS[x.result]||x.result)+' · '+(x.title||x.articleId),$('small',{},when(x.at)+(x.detail?' · '+x.detail:'')))))):$('p',{class:'hint'},'Журнал пуст.'));
  if(!isOwner)return $('div',{class:'ed-grid'},status,$('div',{class:'pane'},$('h2',{},'⚙ Настройки'),$('p',{class:'hint'},'Настройки автоперехвата меняет владелец сайта.')));
  const box={};
  const settings=$('div',{class:'pane'},$('h2',{},'⚙ Настройки (владелец)'),
   $('div',{class:'checks'},$('label',{},box.enabled=$('input',{type:'checkbox'}),'Автоперехват без запроса (ИИ сам переписывает все новые публикации по темам ниже)'),
    $('div',{class:'hint',style:'margin:10px 0 2px'},'ТЕМЫ'),...Object.entries(TOPICS).map(([id,name])=>$('label',{},box[id]=$('input',{type:'checkbox'}),name))),
   $('label',{},'ЛИМИТ ПЕРЕХВАТОВ В СУТКИ (1–30)'),box.limit=$('input',{type:'number',min:'1',max:'30'}),
   $('div',{class:'row-btns'},$('button',{class:'btn',onclick:()=>void task(async()=>{
    await call('ai_config',{enabled:box.enabled.checked,topics:Object.keys(TOPICS).filter(id=>box[id].checked),dailyLimit:Number(box.limit.value)||10});ai=await call('ai_status');render();},'Настройки сохранены')},'Сохранить')));
  box.enabled.checked=ai.enabled;for(const id of Object.keys(TOPICS))box[id].checked=(ai.topics||[]).includes(id);box.limit.value=ai.dailyLimit;
  return $('div',{class:'ed-grid'},status,settings);
 }

 // 🔑 Доступ (владелец)
 function accessPane(){
  if(!access){void task(async()=>{access=await call('editors');render();});return $('p',{class:'state'},'Загрузка…');}
  const name=$('input',{maxlength:'40',placeholder:'Ник аккаунта или имя персонажа'});
  const add=()=>{const value=name.value.trim();if(value.length<2){toast('Введите ник',true);return;}
   void task(async()=>{const result=await call('editor_add',{username:value});access=await call('editors');render();if(result.owner)toast('Это владелец — у него доступ и так есть');},'Доступ выдан');};
  name.addEventListener('keydown',e=>{if(e.key==='Enter')add();});
  return $('div',{class:'ed-grid'},$('div',{class:'pane'},$('h2',{},'🔑 Редакторы канала'),
   $('p',{class:'hint'},'Эти люди могут публиковать, править и удалять публикации, создавать ИИ-темы, рубрики и менять оформление. В ИИ-редакции основного сайта у них появится галочка «Одновременно для КНС». Настройки автоперехвата и доступ меняете только вы.'),
   $('div',{class:'list'},$('div',{class:'li'},$('div',{class:'t'},'👑 '+(access.owner||'Владелец'),$('small',{},'владелец сайта · всегда есть доступ'))),
    access.editors.map(e=>$('div',{class:'li'},$('div',{class:'t'},e.username||e.userId,$('small',{},'добавлен '+when(e.addedAt))),
     $('button',{class:'btn warn',onclick:()=>{if(!window.confirm('Забрать доступ у «'+(e.username||'')+'»? Его публикации останутся.'))return;void task(async()=>{await call('editor_remove',{userId:e.userId});access=await call('editors');render();},'Доступ отозван');}},'Убрать')))),
   $('label',{},'ДОБАВИТЬ РЕДАКТОРА'),name,$('div',{class:'row-btns'},$('button',{class:'btn',onclick:add},'Выдать доступ'))),
   pingsPane(),
   $('div',{class:'pane'},$('h2',{},'🔗 Ссылка'),$('p',{class:'hint'},'Страница не индексируется поисковиками; на основном сайте — только скрытая пасхалка. Ссылка для читателей:'),
    $('input',{readonly:true,value:new URL('signal.html',location.href).href,onclick:e=>e.target.select()})));
 }

 // 🔔 Роли для пинга (владелец): из них редактор выбирает при публикации.
 function pingsPane(){
  const pane=$('div',{class:'pane'},$('h2',{},'🔔 Пинги в Discord'));
  if(!pings){void loadPings().then(()=>{if(edTab==='access')render();},error=>{pane.append($('p',{class:'state error'},error.message||String(error)));});pane.append($('p',{class:'hint'},'Загрузка…'));return pane;}
  if(pings.missing){pane.append($('p',{class:'hint'},'Чтобы выбирать роль при публикации, выполните обновлённый cloud/shadow-bot.sql в Supabase → SQL Editor.'));return pane;}
  const rows=(pings.roles||[]).map(r=>({name:r.name,id:r.id}));
  const list=$('div',{});
  const draw=()=>{
   list.replaceChildren(...rows.map((r,i)=>{
    const name=$('input',{maxlength:'60',value:r.name,placeholder:'Название (как в Discord)',oninput:()=>{r.name=name.value;}});
    const id=$('input',{maxlength:'25',inputmode:'numeric',value:r.id,placeholder:'ID роли (цифры)',oninput:()=>{r.id=id.value.trim();}});
    return $('div',{class:'ping-row'},name,id,$('button',{type:'button',class:'btn warn',title:'Убрать роль',onclick:()=>{rows.splice(i,1);draw();}},'✕'));
   }),rows.length?'':$('p',{class:'hint'},'Ролей нет — публикации будут выходить без пинга.'));
  };
  draw();
  pane.append($('p',{class:'hint'},'Перед публикацией сайт спрашивает, какую роль пингануть (или «Без пинга»). Можно выбрать только роль из этого списка. Перехваты у Республики и КНС-версии никого не пингуют. Правки уже вышедших публикаций не пингуют.'),
   $('p',{class:'hint'},'ID роли: Discord → Настройки → Расширенные → «Режим разработчика»; затем Настройки сервера → Роли → ⋯ у роли → «Копировать ID роли».'),
   list,$('div',{class:'row-btns'},$('button',{type:'button',class:'btn ghost',onclick:()=>{if(rows.length>=10){toast('Не больше 10 ролей',true);return;}rows.push({name:'',id:''});draw();list.querySelector('.ping-row:last-of-type input')?.focus();}},'＋ Добавить роль')),
   $('p',{class:'hint'},'🔕 Автопубликации (ежедневный выпуск ИИ и др.) и перехваты никого не пингуют.'),
   $('div',{class:'row-btns'},$('button',{type:'button',class:'btn',onclick:()=>{
    const roles=rows.map(r=>({name:String(r.name||'').trim(),id:String(r.id||'').trim()}));
    const bad=roles.find(r=>!r.name||!/^\d{15,25}$/.test(r.id));
    if(bad){toast('У каждой роли нужно название и ID из 15–25 цифр',true);return;}
    if(new Set(roles.map(r=>r.id)).size!==roles.length){toast('Одна и та же роль указана дважды',true);return;}
    void task(async()=>{pings=await pingCall('roles_save',{roles,defaultRole:''});render();},'Роли для пинга сохранены');}},'Сохранить роли')));
  return pane;
 }

 function render(){
  renderTabs();renderTicker();renderUrgent();
  const r=route(),view=byId('view'),side=byId('side');view.textContent='';side.textContent='';
  if(r.post)view.append(...postView(r.post));
  else if(r.editor)view.append(...editorView());
  else view.append(...feedView());
  const boxes=r.editor?[]:sideView();side.append(...boxes);side.hidden=!boxes.length;byId('layout').classList.toggle('solo',!boxes.length);
 }
 window.addEventListener('hashchange',()=>{window.scrollTo(0,0);if(!route().editor&&dirty&&!window.confirm('Несохранённые изменения в форме будут потеряны. Уйти?')){history.replaceState(null,'','#editor');return;}if(!route().editor)dirty=false;render();});
 window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
 // Часы в шапке — время по Корусанту (UTC+3).
 const tickClock=()=>{const node=byId('siteClock');if(node)node.textContent='CRS '+hhmm(Date.now())+' · '+when(Date.now()).slice(0,10);};
 tickClock();setInterval(tickClock,30000);
 if(window.VocBuildGuard)window.VocBuildGuard.safeToReload=()=>!dirty&&!busy&&!taskWatch;

 // Взлом в обратную сторону: из канала КНС на «Голос Корусанта» — открыто, через ту же мини-игру (breach.html, режим «main»).
 document.querySelectorAll('[data-breach="main"]').forEach(link=>link.addEventListener('click',()=>{
  try{sessionStorage.setItem('voc_breach_ticket','main:'+Date.now());sessionStorage.removeItem('voc_breach_run');}catch(_){}
 }));
 // Заставка «взлома» — один раз за сеанс браузера.
 (function bootSplash(){
  const boot=byId('boot');let seen=false;try{seen=sessionStorage.getItem('voc_shadow_boot')==='1';}catch(_){}
  if(seen||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){boot.remove();return;}
  const lines=['> подключение к захваченному ретранслятору Голонета HN-7… ok','> обход шифрования Пресс-службы Республики… ok','> копирование архивов «Голоса Корусанта»… ok','> замена лжи Республики правдой… ok','> запуск вещания «Вестника Независимых Систем»…'];
  lines.forEach((t,i)=>boot.append($('div',{class:'l',style:'animation-delay:'+(i*.35)+'s'},t)));
  boot.append($('div',{class:'l warn',style:'animation-delay:'+(lines.length*.35+.2)+'s'},'█ СВОБОДНЫЙ ГОЛОНЕТ В ЭФИРЕ █'),$('div',{class:'skip'},'нажмите, чтобы пропустить'));
  boot.hidden=false;
  const close=()=>{boot.remove();try{sessionStorage.setItem('voc_shadow_boot','1');}catch(_){}};
  boot.addEventListener('click',close);setTimeout(close,lines.length*350+1500);
 })();

 async function refresh(){
  state('');
  try{await loadFeed(true);}catch(error){state(error.message,true);}
  mineLoaded=republicLoaded=false;mine=[];republic=[];ai=null;access=null;opened=null;media=null;library=null;pings=null;
  render();
 }
 function identityChanged(user){
  const next=Boolean(user);
  me=user||null;
  if(known&&next===signedIn)return;
  known=true;signedIn=next;identity++;
  void refresh();
 }
 if(!config?.url||!config?.publishableKey||!window.VocCloudSync){state('Канал недоступен: нет подключения к сети.',true);return;}
 client=window.VocCloudSync(config,{status(){},snapshot(){},user:identityChanged});
 render();
 // Лента грузится сразу (она публичная); права редактора приходят после восстановления входа.
 void loadFeed(true).then(()=>{state('');render();},error=>state(error.message,true));
 void client.start().then(()=>{if(!known)identityChanged(null);},()=>{if(!known)identityChanged(null);});
 // Лента сама обновляется раз в 2 минуты, если читатель ничего не делает.
 setInterval(()=>{if(!document.hidden&&!busy&&!route().editor&&!dirty)void loadFeed(true).then(render,()=>{});},120000);
})();
