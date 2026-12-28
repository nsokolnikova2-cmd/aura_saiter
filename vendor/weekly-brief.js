/* Editorial-only recap UI. Uses the viewer's session, never an AI/provider key. */
(function(){
 'use strict';
 function create({host,side,config,token,active=()=>true}){
  let serial=0;
  const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=String(text);return node;};
  const date=value=>{const d=new Date(value);return Number.isNaN(d.getTime())?'—':new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(d);};
  async function refresh(){
   const call=++serial;host.replaceChildren(el('p','Загружаем недельную сводку…'));
   try{
    const access=await token();if(!access)throw Error('Войдите в редакцию.');
    const r=await fetch(config.url.replace(/\/$/,'')+'/rest/v1/rpc/voc_weekly',{method:'POST',headers:{apikey:config.publishableKey,Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify({p_side:side})});
    if(!r.ok)throw Error(r.status===403?'Нет доступа к этой редакции.':'Сводка пока недоступна: проверьте установку обновления.');
    const data=await r.json();if(call!==serial)return;if(!active()){host.replaceChildren();return;}
    host.replaceChildren();
    const intro=el('p','Каждое воскресенье после '+String(data.hourCRS??12).padStart(2,'0')+':00 CRS ИИ составляет внутреннюю сводку по опубликованным материалам этого сайта за предыдущие 7 суток. Она не публикуется автоматически.');host.append(intro);
    if(!data.schedulerReady)host.append(el('p','Автоматическая подготовка сейчас не запланирована; сообщите владельцу сайта.'));
    const warn=el('p','ИИ может ошибаться, а длинные источники передаются не полностью. Перед использованием сверьте каждый пункт с публикацией. Доступность и скорость зависят от квоты Cloudflare.');host.append(warn);
    const items=Array.isArray(data.items)?data.items:[];
    if(!items.length){host.append(el('p','Первая сводка появится после ближайшего воскресного выпуска.'));return;}
    for(const item of items){
     const box=el('article');box.append(el('h4',date(item.period_start)+' — '+date(item.period_end)+' CRS'));
     const state={queued:'Ожидает подготовки',running:'ИИ готовит сводку',empty:'За этот период нет опубликованных материалов',failed:'Подготовить сводку не удалось; требуется проверка'}[item.state];
     if(state){let status=state;if(item.error==='AI_PROVIDER_LIMIT')status+=' · провайдер временно ограничил запросы';box.append(el('p',status));}
     if(item.state==='done'){
      const sources=Array.isArray(item.sources)?item.sources:[],events=Array.isArray(item.result)?item.result:[];
      if(item.source_total>sources.length)box.append(el('p','В обработку вошли последние '+sources.length+' из '+item.source_total+' материалов; остальные не охвачены.'));
      box.append(el('h4','Черновик выпуска: события недели'));
      box.append(el('p','Главные события недели — по материалам нашего сайта.'));
      const list=el('div');
      for(const event of events){
       const itemNode=el('p'),source=sources.find(s=>s.key===event.source);
       itemNode.append(el('span',event.summary||''));
       if(source&&typeof source.id==='string'){
        const link=el('a',' · Источник: '+(source.title||'публикация'));
        link.href=(side==='cis'?'signal.html#post=':'index.html?post=')+encodeURIComponent(source.id);
        link.target='_blank';link.rel='noopener noreferrer';itemNode.append(link);
       }
       list.append(itemNode);
      }
      box.append(list);
      const copy=el('button','Скопировать текст черновика');copy.type='button';
      copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText('События недели\n\nГлавные события недели — по материалам нашего сайта.\n\n'+events.map(e=>e.summary).join('\n\n'));copy.textContent='Текст скопирован';}catch(_){copy.textContent='Выделите и скопируйте текст вручную';}});box.append(copy);
     }
     host.append(box);
    }
   }catch(error){if(call===serial){host.replaceChildren(el('p',active()?(error.message||'Не удалось загрузить сводку.'):'Сеанс редактора завершён.'));}}
  }
  return {refresh,clear(){serial++;host.replaceChildren();}};
 }
 window.VocWeeklyBrief={create};
})();
