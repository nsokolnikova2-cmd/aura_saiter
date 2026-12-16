/* «Перехваченные данные» — теневая (взломанная КНС) страница signal.html.
   Читают все, у кого есть ссылка; пишут теневые редакторы (проверяет база: voc_shadow).
   Весь текст выводится только через textContent. */
(function(){
 'use strict';
 const build='20261216-shadow-66';window.VocBuildGuard?.loaded(build);
 if(window.VocBuildGuard&&window.VocBuildGuard.build!==build)return;
 const config=window.VOC_SYNC_CONFIG?.supabase;
 const SITE='index.html?post=';
 const PAGE=24;
 const RUBRICS={win:{name:'Победы КНС',cls:'b-win',icon:'⬢'},shame:{name:'Позор Республики',cls:'b-shame',icon:'✖'},tx:{name:'Перехваченные передачи',cls:'b-tx',icon:'📡'}};
 const TOPICS={war:'Война и армия',politics:'Политика и власть',aftermath:'Беженцы и последствия войны'};
 const RESULTS={published:'✅ опубликовано',skipped:'⏭ пропущено',failed:'⚠ не удалось'};
 let client=null,known=false,signedIn=false,identity=0;
 let canEdit=false,isOwner=false,tab='all',edTab='posts';
 let posts=[],more=false,feedTab=null,ticker=[];
 let editing=null,dirty=false,busy=false;
 let republic=[],republicOffset=0,republicMore=false,mine=[],mineMore=false;

 const $=(tag,attrs={},...kids)=>{
  const node=document.createElement(tag);
  for(const [k,v] of Object.entries(attrs)){
   if(v===undefined||v===null||v===false)continue;
   if(k==='class')node.className=v;else if(k.startsWith('on'))node.addEventListener(k.slice(2),v);else if(k==='bg')setBg(node,v);else node.setAttribute(k,v===true?'':v);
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
 const when=ms=>{if(!ms)return '';const d=new Date(Number(ms)+3*3600e3);return pad(d.getUTCDate())+'.'+pad(d.getUTCMonth()+1)+'.'+d.getUTCFullYear()+' '+pad(d.getUTCHours())+':'+pad(d.getUTCMinutes());};
 const state=(text,error=false)=>{const node=byId('state');node.textContent=text||'';node.classList.toggle('error',Boolean(error));node.hidden=!text;};
 function toast(text,error=false){const node=$('div',{class:'toast'+(error?' bad':''),role:'status'},text);document.body.append(node);setTimeout(()=>node.remove(),error?5200:2800);}
 async function call(action,data={}){
  const generation=identity;
  const result=await client.shadow(action,data);
  if(generation!==identity)throw Error('Аккаунт изменился. Повторите действие.');
  return result;
 }
 async function task(work,okText){
  if(busy)return false;busy=true;document.body.classList.add('busy');
  try{await work();if(okText)toast(okText);return true;}
  catch(error){toast(error.message||String(error),true);return false;}
  finally{busy=false;document.body.classList.remove('busy');}
 }
 const route=()=>{const m=/^#post=(.+)$/.exec(location.hash);if(m)return {post:decodeURIComponent(m[1])};if(location.hash==='#editor')return {editor:true};return {};};
 const go=hash=>{if(location.hash===hash)render();else location.hash=hash;};

 // ===== Лента =====
 async function loadFeed(reset){
  const rubric=tab==='all'?'':tab;
  const result=await call('feed',{rubric,offset:reset?0:posts.length});
  posts=reset?result.posts:posts.concat(result.posts.filter(p=>!posts.some(x=>x.id===p.id)));
  more=Boolean(result.more);feedTab=tab;
  canEdit=result.canEdit===true;isOwner=result.isOwner===true;
  if(!rubric)ticker=posts.slice(0,8);
 }
 function badges(p){
  const r=RUBRICS[p.rubric]||RUBRICS.tx;
  return $('div',{class:'meta'},$('span',{class:'badge '+r.cls},r.icon+' '+r.name.toUpperCase()),p.sourceId?$('span',{class:'badge b-int'},'ПЕРЕХВАЧЕНО'):null,
   p.ai?$('span',{class:'badge b-ai',title:'Текст написал ИИ-перехват (его можно править)'},'🤖 ИИ'):null,$('span',{},when(p.createdAt)+' CRS'));
 }
 function feedView(){
  if(feedTab!==tab)return [$('p',{class:'state'},'Загрузка…')];
  if(!posts.length)return [$('div',{class:'empty'},tab==='all'?'Перехваченных передач пока нет. Ждите сигнала.':'Передач в этой рубрике пока нет.')];
  const [top,...rest]=posts,view=[];
  view.push($('article',{class:'lead-card',tabindex:'0',onclick:()=>go('#post='+encodeURIComponent(top.id)),onkeydown:e=>{if(e.key==='Enter')go('#post='+encodeURIComponent(top.id));}},
   $('div',{class:'img',bg:top.image}),$('div',{class:'txt'},badges(top),$('h2',{},top.title),$('p',{class:'leadtxt'},top.lead),$('div',{class:'meta'},'ЧИТАТЬ ПЕРЕХВАТ →'))));
  if(rest.length)view.push($('div',{class:'section-h'},'ПОСЛЕДНИЕ ПЕРЕХВАТЫ'));
  view.push($('div',{class:'grid'},rest.map(p=>$('article',{class:'card',tabindex:'0',onclick:()=>go('#post='+encodeURIComponent(p.id)),onkeydown:e=>{if(e.key==='Enter')go('#post='+encodeURIComponent(p.id));}},
   $('div',{class:'img',bg:p.image}),$('div',{class:'txt'},badges(p),$('h3',{},p.title),$('p',{class:'leadtxt'},p.lead))))));
  if(more)view.push($('div',{class:'more'},$('button',{class:'btn ghost',onclick:()=>void task(async()=>{await loadFeed(false);render();})},'Показать ещё')));
  return view;
 }
 function renderTicker(){
  const run=byId('ticker');run.textContent='';
  const items=(ticker.length?ticker:[{rubric:'tx',title:'Канал захвачен. Ожидайте перехваченных данных.'}]).map(p=>(RUBRICS[p.rubric]?.icon||'•')+' '+p.title);
  for(const t of items.concat(items))run.append($('span',{},t));
 }
 function renderTabs(){
  const nav=byId('tabs');nav.textContent='';
  const r=route();
  const add=(id,text,extra='')=>nav.append($('button',{type:'button',class:'tab '+extra+((r.editor?id==='editor':!r.post&&tab===id)?' on':''),onclick:()=>{
   if(id==='editor'){go('#editor');return;}
   if(!leaveEditor())return;
   tab=id;if(location.hash)location.hash='';else{render();}
   if(feedTab!==tab)void task(async()=>{await loadFeed(true);render();});
  }},text));
  add('all','Вся лента');for(const [id,x] of Object.entries(RUBRICS))add(id,x.icon+' '+x.name);
  if(canEdit)add('editor','✎ Пульт теневого редактора','ed');
 }

 // ===== Публикация =====
 let opened=null;
 function postView(id){
  if(!opened||opened.post.id!==id){
   void task(async()=>{opened=await call('get',{id});render();}).then(ok=>{if(!ok&&route().post===id){opened={missing:id};render();}});
   return [$('p',{class:'state'},'Расшифровка передачи…')];
  }
  if(opened.missing)return [$('div',{class:'article'},$('button',{class:'back',onclick:()=>go('')},'← к перехваченным данным'),$('div',{class:'empty'},'Передача не найдена — возможно, её удалили.'))];
  const p=opened.post;
  const tools=opened.canEdit?$('div',{class:'art-tools'},
   $('button',{class:'btn ghost',onclick:()=>{editing={...p};dirty=false;edTab='posts';go('#editor');}},'✎ Править'),
   $('button',{class:'btn warn',onclick:()=>removePost(p,()=>{opened=null;go('');})},'Удалить')):null;
  return [$('div',{class:'article'},
   $('button',{class:'back',onclick:()=>go('')},'← к перехваченным данным'),tools,
   badges(p),$('h1',{},p.title),$('div',{class:'byline'},'✍ '+(p.author||'Теневой редактор')+' · '+when(p.createdAt)+' по Корусанту'+(p.updatedAt&&p.updatedAt-p.createdAt>60000?' · изменено '+when(p.updatedAt):'')),
   p.image?$('img',{class:'cover',src:p.image,alt:'',loading:'lazy',referrerpolicy:'no-referrer'}):null,
   p.lead?$('p',{class:'ld'},p.lead):null,
   $('div',{class:'body'},String(p.body||'').split(/\n\s*\n/).filter(Boolean).map(t=>$('p',{},t))),
   p.sourceId?$('details',{class:'cmp'},$('summary',{},'⚠ ЧТО НАПИСАЛ «ГОЛОС КОРУСАНТА» — СРАВНИТЬ С ОРИГИНАЛОМ'),
    $('div',{class:'lab'},'ОФИЦИАЛЬНАЯ ВЕРСИЯ'),$('h3',{class:'was'},p.sourceTitle||'(без заголовка)'),p.sourceLead?$('p',{class:'was'},p.sourceLead):null,
    $('a',{href:SITE+encodeURIComponent(p.sourceId),target:'_blank',rel:'noopener'},'Открыть оригинал на сайте Республики ↗')):null,
   $('div',{class:'sig'},'// конец перехваченной передачи · источник: ретранслятор ',$('span',{class:'redact'},'XXXXXXXX'),' · КНС'))];
 }
 function removePost(p,after){
  if(!window.confirm('Удалить «'+p.title+'» с теневой страницы? Это нельзя отменить. Оригинал на сайте Республики не изменится.'))return;
  void task(async()=>{await call('delete',{id:p.id});posts=posts.filter(x=>x.id!==p.id);ticker=ticker.filter(x=>x.id!==p.id);mine=mine.filter(x=>x.id!==p.id);
   if(editing?.id===p.id){editing=null;dirty=false;}after?.();render();},'Удалено с теневой страницы');
 }

 // ===== Пульт редактора =====
 function leaveEditor(){
  if(dirty&&!window.confirm('Несохранённые изменения в форме будут потеряны. Уйти?'))return false;
  dirty=false;return true;
 }
 const blank=()=>({id:null,rubric:'shame',title:'',lead:'',body:'',image:'',author:'Теневой редактор',sourceId:null});
 function editorView(){
  if(!known)return [$('p',{class:'state'},'Проверка доступа…')];
  if(!canEdit)return [$('div',{class:'lock'},$('div',{class:'kick'},'ДОСТУП ОГРАНИЧЕН'),$('h2',{},'Пульт теневого редактора'),
   $('p',{class:'leadtxt'},signedIn?'У вашего аккаунта нет доступа к теневой странице. Доступ выдаёт владелец сайта.':'Войдите в свой аккаунт на основном сайте в этом же браузере, затем обновите эту страницу.'),
   $('div',{class:'row-btns',style:'justify-content:center'},$('a',{class:'btn amber',href:'index.html',target:'_blank',rel:'noopener'},'Открыть основной сайт ↗'),$('button',{class:'btn ghost',onclick:()=>location.reload()},'Обновить страницу')))];
  const sub=(id,text)=>$('button',{type:'button',class:'tab'+(edTab===id?' on':''),onclick:()=>{if(id!=='posts'&&!leaveEditor())return;edTab=id;render();}},text);
  const switcher=$('div',{class:'tabs',style:'border:0;padding:0 0 16px'},sub('posts','✎ Публикации'),sub('ai','🤖 ИИ-перехват'),isOwner?sub('access','🔑 Доступ'):null);
  if(edTab==='ai')return [switcher,aiPane()];
  if(edTab==='access'&&isOwner)return [switcher,accessPane()];
  return [switcher,...postsPane()];
 }
 function postsPane(){
  const p=editing||blank();const f={};
  const mark=()=>{dirty=true;};
  const input=(key,node)=>{f[key]=node;node.value=p[key]||'';node.addEventListener('input',mark);return node;};
  const preview=$('img',{class:'cover-preview',alt:'',hidden:!p.image,referrerpolicy:'no-referrer'});if(p.image)preview.src=p.image;
  const rubric=input('rubric',$('select',{},Object.entries(RUBRICS).map(([id,r])=>$('option',{value:id},r.icon+' '+r.name))));
  const image=input('image',$('input',{type:'url',placeholder:'https://… (фото оригинала подставляется само)',maxlength:'2000'}));
  image.addEventListener('input',()=>{const v=image.value.trim();preview.hidden=!/^https:\/\//.test(v);if(!preview.hidden)preview.src=v;});
  const form=$('div',{class:'pane'},
   $('h2',{},p.id?'✎ Правка публикации':p.sourceId?'⚡ Перехват публикации Республики':'＋ Новая теневая публикация'),
   p.ai?$('p',{class:'hint'},'🤖 Этот текст написал ИИ-перехват. Исправьте всё, что нужно, — значок «ИИ» останется.'):null,
   p.sourceId?$('p',{class:'hint'},'Оригинал: «'+(p.sourceTitle||'')+'». На сайте Республики он не изменится.'):null,
   $('label',{},'РУБРИКА'),rubric,
   $('label',{},'ЗАГОЛОВОК'),input('title',$('input',{maxlength:'180',placeholder:'Например: Мар-Сара устояла'})),
   $('label',{},'ЛИД (1–2 предложения)'),input('lead',$('textarea',{rows:'3',maxlength:'800'})),
   $('label',{},'ТЕКСТ (абзацы — через пустую строку)'),input('body',$('textarea',{rows:'10',maxlength:'12000'})),
   $('label',{},'ФОТО (ссылка)'),image,preview,
   $('label',{},'ПОДПИСЬ'),input('author',$('input',{maxlength:'60'})),
   $('div',{class:'row-btns'},
    $('button',{class:'btn',onclick:()=>{
     const data={id:p.id||'',revision:p.revision,rubric:f.rubric.value,title:f.title.value.trim(),lead:f.lead.value.trim(),body:f.body.value.trim(),image:f.image.value.trim(),author:f.author.value.trim(),sourceId:p.sourceId||''};
     if([...data.title].length<3){toast('Нужен заголовок (от 3 символов)',true);f.title.focus();return;}
     if(data.image&&!/^https:\/\//.test(data.image)){toast('Фото: ссылка должна начинаться с https://',true);f.image.focus();return;}
     void task(async()=>{const result=await call('save',data);editing=null;dirty=false;opened=null;await Promise.all([loadMine(true),loadFeed(true)]);republic=[];render();
      if(!p.id)go('#post='+encodeURIComponent(result.post.id));},p.id?'Изменения сохранены':'Опубликовано на теневой странице');
    }},p.id?'Сохранить':'Опубликовать'),
    (editing?$('button',{class:'btn ghost',onclick:()=>{if(!leaveEditor())return;editing=null;dirty=false;render();}},'Отмена'):null),
    (p.id?$('button',{class:'btn warn',onclick:()=>removePost(p)},'Удалить'):null)));

  const list=$('div',{class:'pane'},$('h2',{},'Теневые публикации'),$('p',{class:'hint'},'Все публикации, включая написанные ИИ, — правка и удаление.'),
   !mine.length&&!mineMore?$('p',{class:'hint'},mineLoaded?'Пока пусто.':'Загрузка…'):null,
   $('div',{class:'list'},mine.map(x=>$('div',{class:'li'},$('div',{class:'th',bg:x.image}),$('div',{class:'t'},(x.ai?'🤖 ':'')+x.title,$('small',{},(RUBRICS[x.rubric]?.name||'')+' · '+when(x.createdAt)+(x.sourceId?' · перехват':''))),
    $('button',{class:'btn ghost',onclick:()=>void openForEdit(x.id)},'Править'),$('button',{class:'btn warn',title:'Удалить',onclick:()=>removePost(x)},'✕')))),
   mineMore?$('div',{class:'more'},$('button',{class:'btn ghost',onclick:()=>void task(async()=>{await loadMine(false);render();})},'Ещё')):null);

  const rep=$('div',{class:'pane'},$('h2',{},'⚡ Публикации Республики'),
   $('p',{class:'hint'},'«Перехватить» — копия попадёт в форму, перепишите её сами. «🤖» — отдать новость ИИ (появится через ~1 минуту, даже если тема не про войну). На сайте Республики ничего не меняется.'),
   !republic.length?$('p',{class:'hint'},republicLoaded?'Публикаций нет.':'Загрузка…'):null,
   $('div',{class:'list'},republic.map(r=>$('div',{class:'li'+(r.intercepted?' done':'')},$('div',{class:'th',bg:r.image}),$('div',{class:'t'},r.title||'(без заголовка)',$('small',{},r.label+' · '+when(r.createdAt)+(r.intercepted?' · уже перехвачено':r.queued?' · в очереди ИИ':''))),
    $('button',{class:'btn amber',onclick:()=>{if(!leaveEditor())return;void task(async()=>{const o=await call('republic_get',{id:r.id});editing={...blank(),title:o.title,lead:o.lead,body:o.body,image:o.image,sourceId:o.id,sourceTitle:o.title};dirty=true;render();window.scrollTo({top:0,behavior:'smooth'});});}},'Перехватить'),
    $('button',{class:'btn ghost',title:'Переписать с помощью ИИ',onclick:()=>void task(async()=>{await call('ai_run',{id:r.id});r.queued=true;render();},'Отдано ИИ — публикация появится примерно через минуту')},'🤖')))),
   republicMore?$('div',{class:'more'},$('button',{class:'btn ghost',onclick:()=>void task(async()=>{await loadRepublic(false);render();})},'Ещё')):null);
  if(!mineLoaded)void loadMine(true).then(render,error=>toast(error.message,true));
  if(!republicLoaded)void loadRepublic(true).then(render,error=>toast(error.message,true));
  return [$('div',{class:'row-btns',style:'margin:0 0 14px'},$('button',{class:'btn',onclick:()=>{if(!leaveEditor())return;editing=null;dirty=false;render();window.scrollTo({top:0,behavior:'smooth'});}},'＋ Новая публикация')),
   $('div',{class:'ed-grid'},form,$('div',{style:'display:grid;gap:20px;align-content:start'},rep,list))];
 }
 let mineLoaded=false,republicLoaded=false;
 async function loadMine(reset){const result=await call('feed',{offset:reset?0:mine.length});mine=reset?result.posts:mine.concat(result.posts);mineMore=Boolean(result.more);mineLoaded=true;}
 async function loadRepublic(reset){republicOffset=reset?0:republicOffset+30;const result=await call('republic',{offset:republicOffset});republic=reset?result.items:republic.concat(result.items);republicMore=result.items.length===30;republicLoaded=true;}
 async function openForEdit(id){if(!leaveEditor())return;await task(async()=>{const result=await call('get',{id});editing={...result.post};dirty=false;render();window.scrollTo({top:0,behavior:'smooth'});});}

 let ai=null;
 function aiPane(){
  if(!ai){void task(async()=>{ai=await call('ai_status');render();});return $('p',{class:'state'},'Загрузка…');}
  const status=$('div',{class:'pane'},$('h2',{},'📡 Состояние ИИ-перехвата'),
   $('p',{class:'hint'},'ИИ проверяет каждую новую публикацию «Голоса Корусанта». Если она про войну, политику, беженцев — зло переписывает её в пользу КНС и сразу публикует здесь. Фото — то же, что у оригинала. Любую такую публикацию можно поправить или удалить во вкладке «Публикации».'),
   $('div',{class:'kv'},$('b',{},'Статус'),$('span',{},ai.enabled?'🟢 включён':'⚪ выключен'),$('b',{},'Сегодня'),$('span',{},ai.today+' из '+ai.dailyLimit+' публикаций ИИ'),
    $('b',{},'В очереди'),$('span',{},String(ai.queue)),$('b',{},'Темы'),$('span',{},(ai.topics||[]).map(t=>TOPICS[t]||t).join(', ')||'нет')),
   ai.lastError?$('p',{class:'state error'},'Последняя ошибка: '+ai.lastError):null,
   $('div',{class:'row-btns'},$('button',{class:'btn ghost',onclick:()=>void task(async()=>{ai=await call('ai_status');render();})},'Обновить')),
   $('h2',{style:'margin-top:18px'},'📜 Журнал'),
   ai.log.length?$('div',{class:'list'},ai.log.map(x=>$('div',{class:'li',style:'padding:8px 10px'},$('div',{class:'t'},(RESULTS[x.result]||x.result)+' · '+(x.title||x.articleId),$('small',{},when(x.at)+(x.detail?' · '+x.detail:'')))))):$('p',{class:'hint'},'Журнал пуст: ИИ ещё не получал новостей.'));
  if(!isOwner)return $('div',{class:'ed-grid'},status,$('div',{class:'pane'},$('h2',{},'⚙ Настройки'),$('p',{class:'hint'},'Настройки ИИ меняет владелец сайта.')));
  const box={};
  const settings=$('div',{class:'pane'},$('h2',{},'⚙ Настройки (владелец)'),
   $('div',{class:'checks'},$('label',{},box.enabled=$('input',{type:'checkbox'}),'Автоперехват включён'),
    $('div',{class:'hint',style:'margin:10px 0 2px'},'ТЕМЫ'),...Object.entries(TOPICS).map(([id,name])=>$('label',{},box[id]=$('input',{type:'checkbox'}),name))),
   $('label',{},'ЛИМИТ ПУБЛИКАЦИЙ ИИ В СУТКИ (1–30)'),box.limit=$('input',{type:'number',min:'1',max:'30'}),
   $('div',{class:'row-btns'},$('button',{class:'btn',onclick:()=>void task(async()=>{
    await call('ai_config',{enabled:box.enabled.checked,topics:Object.keys(TOPICS).filter(id=>box[id].checked),dailyLimit:Number(box.limit.value)||10});ai=await call('ai_status');render();},'Настройки сохранены')},'Сохранить')));
  box.enabled.checked=ai.enabled;for(const id of Object.keys(TOPICS))box[id].checked=(ai.topics||[]).includes(id);box.limit.value=ai.dailyLimit;
  return $('div',{class:'ed-grid'},status,settings);
 }

 let access=null;
 function accessPane(){
  if(!access){void task(async()=>{access=await call('editors');render();});return $('p',{class:'state'},'Загрузка…');}
  const name=$('input',{maxlength:'40',placeholder:'Ник аккаунта или имя персонажа'});
  const add=()=>{const value=name.value.trim();if(value.length<2){toast('Введите ник',true);return;}
   void task(async()=>{const result=await call('editor_add',{username:value});access=await call('editors');render();if(result.owner)toast('Это владелец — у него доступ и так есть');},'Доступ выдан');};
  name.addEventListener('keydown',e=>{if(e.key==='Enter')add();});
  return $('div',{class:'ed-grid'},$('div',{class:'pane'},$('h2',{},'🔑 Теневые редакторы'),
   $('p',{class:'hint'},'Эти люди могут публиковать, править и удалять публикации на теневой странице и отдавать новости ИИ. Настройки ИИ и доступ меняете только вы.'),
   $('div',{class:'list'},$('div',{class:'li'},$('div',{class:'t'},'👑 '+(access.owner||'Владелец'),$('small',{},'владелец сайта · всегда есть доступ'))),
    access.editors.map(e=>$('div',{class:'li'},$('div',{class:'t'},e.username||e.userId,$('small',{},'добавлен '+when(e.addedAt))),
     $('button',{class:'btn warn',onclick:()=>{if(!window.confirm('Забрать доступ у «'+(e.username||'')+'»? Его публикации останутся.'))return;void task(async()=>{await call('editor_remove',{userId:e.userId});access=await call('editors');render();},'Доступ отозван');}},'Убрать')))),
   $('label',{},'ДОБАВИТЬ РЕДАКТОРА'),name,$('div',{class:'row-btns'},$('button',{class:'btn',onclick:add},'Выдать доступ'))),
   $('div',{class:'pane'},$('h2',{},'🔗 Ссылка'),$('p',{class:'hint'},'Страница не индексируется поисковиками и не связана с основным сайтом явно (только скрытая пасхалка). Ссылку для читателей:'),
    $('input',{readonly:true,value:new URL('signal.html',location.href).href,onclick:e=>e.target.select()})));
 }

 function render(){
  renderTabs();renderTicker();
  const r=route(),view=byId('view');view.textContent='';
  if(r.post)view.append(...postView(r.post));
  else if(r.editor)view.append(...editorView());
  else view.append(...feedView());
 }
 window.addEventListener('hashchange',()=>{window.scrollTo(0,0);if(!route().editor&&dirty&&!window.confirm('Несохранённые изменения в форме будут потеряны. Уйти?')){history.replaceState(null,'','#editor');return;}if(!route().editor){dirty=false;}render();});
 window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
 if(window.VocBuildGuard)window.VocBuildGuard.safeToReload=()=>!dirty&&!busy;

 // Заставка «взлома» — один раз за сеанс браузера.
 (function bootSplash(){
  const boot=byId('boot');let seen=false;try{seen=sessionStorage.getItem('voc_shadow_boot')==='1';}catch(_){}
  if(seen||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){boot.remove();return;}
  const lines=['> подключение к ретранслятору Голонета HN-7… ok','> обход шифрования Пресс-службы Республики… ok','> подмена сигнатуры канала «Голос Корусанта»… ok','> расшифровка перехваченных данных…'];
  lines.forEach((t,i)=>boot.append($('div',{class:'l',style:'animation-delay:'+(i*.35)+'s'},t)));
  boot.append($('div',{class:'l warn',style:'animation-delay:'+(lines.length*.35+.2)+'s'},'█ СИГНАЛ ПЕРЕХВАЧЕН █'),$('div',{class:'skip'},'нажмите, чтобы пропустить'));
  boot.hidden=false;
  const close=()=>{boot.remove();try{sessionStorage.setItem('voc_shadow_boot','1');}catch(_){}};
  boot.addEventListener('click',close);setTimeout(close,lines.length*350+1500);
 })();

 async function refresh(){
  state('');
  try{await loadFeed(true);}catch(error){state(error.message,true);}
  mineLoaded=republicLoaded=false;mine=[];republic=[];ai=null;access=null;opened=null;
  render();
 }
 function identityChanged(user){
  const next=Boolean(user);
  if(known&&next===signedIn)return;
  known=true;signedIn=next;identity++;
  byId('editorHint').hidden=signedIn;
  void refresh();
 }
 if(!config?.url||!config?.publishableKey||!window.VocCloudSync){state('Канал недоступен: нет подключения к облачной базе сайта.',true);return;}
 client=window.VocCloudSync(config,{status(){},snapshot(){},user:identityChanged});
 render();
 // Лента грузится сразу (она публичная); права редактора приходят после восстановления входа.
 void loadFeed(true).then(()=>{state('');render();},error=>state(error.message,true));
 void client.start().then(()=>{if(!known)identityChanged(null);},error=>{if(!known)identityChanged(null);});
})();
