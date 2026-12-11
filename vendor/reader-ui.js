/* Archive search, share links, storyline navigation, "while away", subscriptions,
   editorial rubrics/video events and per-article history. Explicit actions only; no reader display settings. */
(function(root){'use strict';
 const doc=root.document,Model=root.VocReaderModel,Portal=root.VocPortal;
 const el=(tag,text,cls)=>{const n=doc.createElement(tag);if(text!==undefined&&text!==null)n.textContent=String(text);if(cls)n.className=cls;return n;};
 const btn=(text,fn,cls='ed-btn')=>{const b=el('button',text,cls);b.type='button';b.onclick=fn;return b;};
 const crs=ms=>{try{return new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(ms))+' CRS';}catch(_){return '';}};
 function create(o){
  let follows=[],feed=null,hub=[],busy=false,generation=0,dialog=null,storyFor='';
  const state=()=>o.getState()||{articles:{}},client=()=>o.getClient(),user=()=>o.getUser(),characterKey=()=>user()?.characterId||user()?.key||'';
  const status=(node,text,error)=>{node.textContent=text;node.classList.toggle('is-error',Boolean(error));};
  function modal(title){close();const previous=doc.activeElement,overlay=el('section',undefined,'reader-overlay'),panel=el('div',undefined,'reader-dialog'),head=el('div',undefined,'reader-head'),h=el('h2',title);
   overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label',title);
   const x=btn('✕',close,'voc-modal-close');x.setAttribute('aria-label','Закрыть');head.append(h,x);panel.append(head);overlay.append(panel);
   overlay.addEventListener('click',e=>{if(e.target===overlay)close();});overlay.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();close();}});
   doc.body.append(overlay);dialog={overlay,previous};x.focus();return panel;}
  function close(){if(!dialog)return;const {overlay,previous}=dialog;dialog=null;overlay.remove();if(previous?.isConnected)previous.focus();}
  function articleLink(id,extra){const a=state().articles?.[id];if(!a)return null;const li=el('li'),b=btn(a.title||'Без заголовка',()=>{close();o.openArticle(id);},'reader-link');li.append(b);
   if(Number.isFinite(Number(a.createdAt)))li.append(el('small',' · '+crs(Number(a.createdAt))));if(extra)li.append(el('small',' · '+extra));return li;}
  const followed=(kind,target)=>follows.some(f=>f.kind===kind&&f.target===target);
  async function setFollow(kind,target,enabled,node){if(!client()?.reader)return;const task=generation;node&&(node.disabled=true);
   try{await client().reader('follow',{kind,target,enabled});if(task!==generation)return;follows=enabled?[...follows.filter(f=>!(f.kind===kind&&f.target===target)),{kind,target}]:follows.filter(f=>!(f.kind===kind&&f.target===target));o.toast?.(enabled?'Подписка оформлена. Новые материалы появятся в «Пока вас не было».':'Подписка отменена.');}
   catch(e){o.toast?.(e.message);}finally{if(node)node.disabled=false;renderArticleTools();}}
  function followButton(kind,target,label){const on=followed(kind,target),b=btn(on?'✓ '+label:'＋ '+label,()=>{if(!user()){o.onLogin?.();return;}void setFollow(kind,target,!followed(kind,target),b);});b.setAttribute('aria-pressed',String(on));return b;}

  function openSearch(){const panel=modal('Поиск по архиву'),form=el('form',undefined,'reader-search'),q=el('input');q.type='search';q.placeholder='Слова из заголовка или текста';q.className='voc-input';q.maxLength=120;
   const section=el('select',undefined,'voc-input'),label=el('select',undefined,'voc-input'),from=el('input',undefined,'voc-input'),to=el('input',undefined,'voc-input');from.type=to.type='date';
   section.append(new Option('Все разделы',''));for(const s of Portal.sections(state()))section.append(new Option('— '.repeat(s.depth||0)+s.label,s.id));
   label.append(new Option('Все метки',''));for(const p of Portal.eventLabels(state()))label.append(new Option(p.label,p.id));
   const field=(t,n)=>{const l=el('label',t);l.append(n);return l;},list=el('ol',undefined,'reader-results'),count=el('p','','portal-muted');count.setAttribute('role','status');
   const run=()=>{list.replaceChildren();const ids=Model.search(state(),{query:q.value,section:section.value,label:label.value,from:from.value,to:to.value});count.textContent=ids.length?`Найдено: ${ids.length}`+(ids.length>100?' (показаны первые 100)':''):'Ничего не найдено. Измените слова или фильтры.';for(const id of ids.slice(0,100))list.append(articleLink(id,Portal.priority(state().articles[id],state()).label));};
   form.append(field('Текст',q),field('Раздел',section),field('Метка',label),field('С даты (CRS)',from),field('По дату (CRS)',to));const submit=el('button','Найти','ed-btn ed-btn-primary');submit.type='submit';form.append(submit);
   form.onsubmit=e=>{e.preventDefault();run();};for(const n of [section,label,from,to])n.onchange=run;panel.append(form,count,list);q.focus();run();}

  async function shareArticle(id){const a=state().articles?.[id];if(!a)return;const url=root.VocEditorTools.articleURL(id);
   try{if(root.navigator.share){await root.navigator.share({title:a.title||'Голос Корусанта',url});return;}await root.VocEditorTools.copy(id);o.toast?.('Ссылка на статью скопирована.');}
   catch(e){if(e?.name!=='AbortError')o.toast?.(e.message||('Ссылка: '+url));}}
  function renderArticleTools(){const host=doc.getElementById('readerArticleTools');if(!host)return;const id=o.getArticleId(),a=id&&state().articles?.[id];host.hidden=!a;host.replaceChildren();if(!a){storyFor='';return;}
   const row=el('div',undefined,'reader-actions');row.append(btn('🔗 Скопировать ссылку',async()=>{try{await root.VocEditorTools.copy(id);o.toast?.('Ссылка на статью скопирована.');}catch(e){o.toast?.(e.message);}}),btn('Поделиться',()=>void shareArticle(id)));
   const section=Portal.sectionOf(state(),{...a,id});if(section&&o.cloud())row.append(followButton('section',section,'Следить за разделом'));
   if(o.canEdit()&&o.cloud())row.append(btn('История статьи',()=>void openHistory(id)));host.append(row);
   // Only publications that were explicitly linked get a storyline block and a follow button.
   const g=Model.graph(state()),story=Model.chain(state(),id,g);if(story.length>1){const box=el('nav',undefined,'reader-story'),i=story.indexOf(id),direct=Model.links(state(),id,g);box.setAttribute('aria-label','Связанные публикации');
    box.append(el('strong',`Сюжет: материал ${i+1} из ${story.length}`));
    const nav=el('div',undefined,'reader-actions');if(i>0)nav.append(btn('← Предыдущий',()=>o.openArticle(story[i-1])));if(i<story.length-1)nav.append(btn('Следующий →',()=>o.openArticle(story[i+1])));
    nav.append(btn(`Весь сюжет (${story.length})`,()=>{const p=modal('Сюжет · по дате выпуска'),list=el('ol',undefined,'reader-results');for(const k of story){const li=articleLink(k,k===id?'вы здесь':'');if(k===id)li.classList.add('is-current');list.append(li);}p.append(list);}));
    if(o.cloud()){const root=story[0],on=story.some(k=>followed('story',k)),f=btn(on?'✓ Следить за сюжетом':'＋ Следить за сюжетом',async()=>{if(!user()){o.onLogin?.();return;}if(on){for(const k of story.filter(k=>followed('story',k)))await setFollow('story',k,false,f);}else await setFollow('story',root,true,f);});f.setAttribute('aria-pressed',String(on));nav.append(f);}
    box.append(nav);
    if(direct.length){box.append(el('p','Связано с:','portal-muted'));const list=el('ul',undefined,'reader-results');for(const k of direct)list.append(articleLink(k));box.append(list);}
    host.append(box);}
   const g2=Model.graph(state());storyFor=id+'|'+Model.chain(state(),id,g2).map(k=>k+':'+(state().articles[k].title||'')).join(',')+'|'+Model.links(state(),id,g2).join(',');}

  async function refresh(){const c=client(),task=++generation;if(!o.cloud()||!c?.reader)return;
   try{const h=await c.reader('hub');if(task!==generation)return;hub=Array.isArray(h?.items)?h.items:[];}catch(_){hub=[];}
   if(user()){try{const f=await c.reader('feed');if(task!==generation)return;feed=f;follows=Array.isArray(f?.follows)?f.follows:[];}catch(_){feed=null;}}else{feed=null;follows=[];}
   renderBadge();renderHubCard();renderArticleTools();}
  function awayItems(){if(!feed)return {posts:[],personal:[],discussions:[]};const posts=(feed.newPosts||[]).filter(id=>state().articles?.[id]),since=Date.parse(feed.since)||0;
   return {posts,personal:Model.personal(state(),follows,20).filter(id=>Number(state().articles[id].createdAt)>since),discussions:feed.discussions||[]};}
  function renderBadge(){const b=doc.getElementById('whileAwayBtn');if(!b)return;b.hidden=!o.cloud()||!user()||!feed;const x=awayItems(),n=new Set([...x.posts,...x.personal]).size+x.discussions.length;
   b.querySelector('[data-count]').textContent=n?String(n):'';b.setAttribute('aria-label',n?`Пока вас не было: ${n} новых`:'Пока вас не было: нового нет');}
  function openAway(){const panel=modal('Пока вас не было'),x=awayItems(),topics=new Map([...hub.filter(h=>h.topic_id).map(h=>[h.topic_id,h.title]),...(state().discussionTopics||[]).filter(t=>t.title).map(t=>[t.id,t.title])]);
   panel.append(el('p',feed?.since?'С '+crs(Date.parse(feed.since)):'Обновляем…','portal-muted'));
   const block=(title,items,empty,render)=>{panel.append(el('h3',title));if(!items.length){panel.append(el('p',empty,'portal-muted'));return;}const list=el('ul',undefined,'reader-results');for(const v of items){const n=render(v);if(n)list.append(n);}panel.append(list);};
   block('По вашим подпискам',x.personal,follows.length?'Нового по подпискам нет.':'Подпишитесь на раздел или сюжет кнопкой в статье, на персонажа — в его профиле.',id=>articleLink(id));
   block('Новые публикации',x.posts.filter(id=>!x.personal.includes(id)),'Новых публикаций нет.',id=>articleLink(id));
   block('Ответы в ваших обсуждениях',x.discussions,'Новых ответов нет.',m=>{const li=el('li');li.append(btn(topics.get(m.topic)||'Обсуждение',()=>{close();openDiscussion(m.topic);},'reader-link'),el('small',' · '+m.text));return li;});
   if(follows.length){panel.append(el('h3','Мои подписки'));const list=el('ul',undefined,'reader-results');for(const f of follows){const li=el('li');const name=f.kind==='section'?'Раздел: '+(Portal.sections(state()).find(s=>s.id===f.target)?.label||f.target):f.kind==='story'?'Сюжет: '+(state().articles?.[f.target]?.title||'публикация удалена'):'Персонаж: '+(f.label||'профиль');li.append(el('span',name+' '),btn('Отписаться',async e=>{await setFollow(f.kind,f.target,false,e.currentTarget);li.remove();}));list.append(li);}panel.append(list);}
   const seen=btn('Отметить всё просмотренным',async()=>{if(!feed?.asOf)return;seen.disabled=true;try{await client().reader('seen',{through:feed.asOf});close();await refresh();}catch(e){o.toast?.(e.message);seen.disabled=false;}},'ed-btn ed-btn-primary');const actions=el('div',undefined,'reader-actions');actions.append(seen);panel.append(actions);}
  function openDiscussion(topic){const select=doc.getElementById('discussionTopicSelect');if(!select||![...select.options].some(op=>op.value===topic)){o.toast?.('Обсуждение ещё загружается. Повторите через несколько секунд.');return;}select.value=topic;select.dispatchEvent(new Event('change'));doc.getElementById('discussionsCard')?.scrollIntoView?.({behavior:'smooth',block:'start'});}

  function hubEntry(item,full){const card=el('article',undefined,'reader-hub-item');card.append(el('span',item.kind==='event'?'Событие':'Рубрика','portal-event-tag'),el('h3',item.title));
   if(item.cadence)card.append(el('p',item.cadence,'portal-muted'));if(full&&item.body)for(const line of String(item.body).split(/\n+/))card.append(el('p',line));
   const embed=full&&item.video_url&&Model.videoEmbed(item.video_url);if(embed){const f=el('iframe');f.src=embed;f.title='Видео: '+item.title;f.loading='lazy';f.allow='encrypted-media; picture-in-picture; fullscreen';f.referrerPolicy='strict-origin-when-cross-origin';f.setAttribute('sandbox','allow-scripts allow-same-origin allow-presentation allow-popups');card.append(f);}
   else if(full&&item.video_url){const safe=Model.safeURL(item.video_url);if(safe){const a=el('a','Открыть видео');a.href=safe;a.target='_blank';a.rel='noopener noreferrer';card.append(a);}}
   const row=el('div',undefined,'reader-actions');if(!full)row.append(btn('Подробнее',()=>openHub(item.id)));if(item.topic_id)row.append(btn('Обсудить',()=>{close();openDiscussion(item.topic_id);}));
   if(full&&item.kind==='event'){const s=el('span','','portal-muted');s.setAttribute('role','status');const act=(action)=>async e=>{if(!user()){o.onLogin?.();return;}const b=e.currentTarget;b.disabled=true;status(s,'Отправляем…');
     try{await client().reader(action,{id:item.id,character:characterKey()});status(s,action==='join'?'Вы участвуете текущим персонажем. Участие видно в его профиле.':'Участие отменено.');}catch(err){status(s,err.message,true);}finally{b.disabled=false;}};
    row.append(btn('Участвовать',act('join'),'ed-btn ed-btn-primary'),btn('Отменить участие',act('leave')),s);}
   card.append(row);return card;}
  function renderHubCard(){const host=doc.getElementById('readerHubCard');if(!host)return;host.hidden=!hub.length;host.replaceChildren();if(!hub.length)return;host.append(el('h3','РУБРИКИ И СОБЫТИЯ РЕДАКЦИИ','voc-subcard-title'));for(const item of hub.slice(0,3))host.append(hubEntry(item,false));if(hub.length>3)host.append(btn('Все рубрики и события',()=>openHub()));}
  function openHub(id){const panel=modal('Рубрики и события');const items=id?hub.filter(i=>i.id===id):hub;if(!items.length)panel.append(el('p','Сейчас нет открытых рубрик и событий.','portal-muted'));for(const item of items)panel.append(hubEntry(item,true));}

  async function openHistory(id){const c=client();if(!c?.articleHistory)return;const panel=modal('История статьи'),info=el('p','Загружаем версии…','portal-muted'),list=el('ol',undefined,'reader-results'),view=el('div',undefined,'reader-compare');info.setAttribute('role','status');panel.append(el('p','Здесь только эта статья. Восстановление не затрагивает остальной сайт.','portal-muted'),info,list,view);
   if(o.isEditing()){status(info,'Сначала завершите редактирование сайта и дождитесь сохранения.',true);return;}
   let data;try{data=await c.articleHistory('list',{post:id});}catch(e){status(info,e.message,true);return;}info.textContent=data.items.length?'Последние версии (до 20):':'Версий пока нет.';
   for(const v of data.items){const li=el('li');li.append(el('span',`${crs(Date.parse(v.created_at))} · ${v.author} · ${v.deleted?'удалена':v.title||'без заголовка'} `),btn('Сравнить',()=>void compare(v)));list.append(li);}
   async function compare(v){view.replaceChildren(el('p','Загружаем…'));try{const got=await c.articleHistory('get',{post:id,id:v.id}),old=got.article||{},now=state().articles?.[id]||{};view.replaceChildren();
     const col=(t,a)=>{const box=el('div',undefined,'reader-compare-col');box.append(el('h4',t),el('strong',a.title||'—'),el('p',a.lead||''));for(const p of a.paragraphs||[])box.append(el('p',Model.plain(p)));return box;};view.append(col('Выбранная версия',old),col('Сейчас',now));
     if(got.article){const r=btn('Восстановить эту версию',async()=>{if(!root.confirm('Восстановить выбранную версию статьи? Текущая версия останется в истории. При изменении вопроса опрос начнётся заново.'))return;r.disabled=true;try{await c.articleHistory('restore',{post:id,id:v.id,expected:data.stateRevision});o.toast?.('Версия восстановлена.');close();}catch(e){o.toast?.(e.message);r.disabled=false;}},'ed-btn ed-btn-primary');view.append(r);}}
    catch(e){view.replaceChildren(el('p',e.message,'is-error'));}}}

  async function renderProfile(key,host){if(!host||!key)return;const box=el('section',undefined,'reader-profile-history');host.querySelector('.reader-profile-history')?.remove();host.append(box);
   if(user()&&o.cloud()&&key!==characterKey())box.append(followButton('character',key,'Следить за публикациями персонажа'));
   if(!client()?.reader)return;try{const r=await client().reader('profile',{character:key});if(!box.isConnected||!r?.events?.length)return;box.append(el('h4','Участие в событиях редакции'));const list=el('ul');for(const e of r.events)list.append(el('li',`${e.title} · ${crs(Date.parse(e.joined_at))}${e.active?'':' · завершено'}`));box.append(list);}catch(_){}}

  function mount(){const right=doc.querySelector('.voc-header-left');if(right&&!doc.getElementById('archiveSearchBtn')){const s=btn('🔍 Поиск',openSearch,'holonet-pill');s.id='archiveSearchBtn';const away=btn('Пока вас не было ',openAway,'holonet-pill');away.id='whileAwayBtn';away.hidden=true;away.append(el('span','','reader-count'));away.lastChild.dataset.count='';right.append(s,away);}
   const card=doc.getElementById('mainArticleCard');if(card&&!doc.getElementById('readerArticleTools')){const t=el('div',undefined,'reader-article-tools');t.id='readerArticleTools';t.hidden=true;card.querySelector('.portal-article-nav')?.after(t);}
   const disc=doc.getElementById('discussionsCard');if(disc&&!doc.getElementById('readerHubCard')){const h=el('section',undefined,'voc-subcard reader-hub-card');h.id='readerHubCard';h.hidden=true;disc.before(h);}}
  function update(){mount();const id=o.getArticleId(),g=id?Model.graph(state()):null,sig=id?id+'|'+Model.chain(state(),id,g).map(k=>k+':'+(state().articles[k].title||'')).join(',')+'|'+Model.links(state(),id,g).join(','):'';if(sig!==storyFor)renderArticleTools();renderBadge();}
  function identityChanged(){generation++;feed=null;follows=[];renderBadge();renderArticleTools();void refresh();}
  return {mount,update,refresh,identityChanged,openSearch,openAway,openHub,openHistory,renderProfile,renderArticleTools,close};
 }
 root.VocReaderUI={create};
})(typeof globalThis!=='undefined'?globalThis:this);
