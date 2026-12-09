/* Optional server-side scheduling. All user-entered times are Moscow time (UTC+03). */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.VocPublicationTime=factory(root);})(typeof window!=='undefined'?window:globalThis,function(root){
 'use strict';
 function parse(value,now=Date.now()){
  if(!value)return null;
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value))throw Error('Укажите дату и время публикации, включая секунды.');
  const full=value.length===16?value+':00':value,stamp=Date.parse(full+'+03:00');
  if(!Number.isFinite(stamp)||new Date(stamp+10800000).toISOString().slice(0,19)!==full||stamp<=now||stamp>now+366*86400000)throw Error('Время публикации должно быть в будущем, не дальше 366 дней. Время — корусантское (CRS).');
  return new Date(stamp).toISOString();
 }
 const format=value=>new Date(value).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'})+' CRS';
 function create({container,before=null,id,button,immediateLabel,scheduledLabel='Запланировать публикацию'}){
  const doc=container.ownerDocument,box=doc.createElement('div');box.className='publication-time';
  const label=doc.createElement('label');label.textContent='Отложенная публикация · дата и время CRS (необязательно)';label.htmlFor=id;
  const input=doc.createElement('input');input.type='datetime-local';input.step='1';input.id=id;input.className='voc-input';label.append(input);
  const hint=doc.createElement('p');hint.className='ai-note portal-muted';hint.textContent='Пусто — опубликовать сейчас. Можно указать секунды. Пост хранится в закрытой серверной очереди; вкладку можно закрыть после подтверждения. Не раньше указанного времени; при сбоях возможна задержка. Управление — в кабинете редакции.';
  box.append(label,hint);container.insertBefore(box,before);
  const original=immediateLabel||button?.textContent;input.oninput=()=>{if(button)button.textContent=input.value?scheduledLabel:original;};
  return {input,read:()=>parse(input.value),reset(){input.value='';input.oninput();}};
 }
 function manager({container,getClient,getUser}){
  const doc=container.ownerDocument,section=doc.createElement('section');section.className='ai-box';section.id='scheduledPublications';
  const title=doc.createElement('h2');title.textContent='Запланированные публикации';const refresh=doc.createElement('button');refresh.type='button';refresh.className='ed-btn';refresh.textContent='Обновить расписание';
  const status=doc.createElement('p');status.className='ai-note';status.setAttribute('role','status');const list=doc.createElement('div');list.className='editorial-list';section.append(title,refresh,status,list);container.append(section);
  let version=0;
  async function update(){const ticket=++version,user=getUser();list.replaceChildren();section.hidden=!['owner','deputy','editor'].includes(user?.accessRole);if(section.hidden)return;
   const current=()=>ticket===version&&getUser()?.key===user.key&&getUser()?.accessRole===user.accessRole;
   status.textContent='Загружаем расписание…';
   try{const data=await getClient().publications('list');if(!current())return;status.textContent=data.schedulerReady?'Время — корусантское (CRS). Редакторы видят свои записи; руководство — все. Изменение исходного черновика требует нового планирования.':'Серверный планировщик не установлен или выключен. Публикации по времени пока не работают.';
    if(!data.items.length){const p=doc.createElement('p');p.textContent='Запланированных публикаций пока нет.';list.append(p);}
    for(const item of data.items){const card=doc.createElement('article'),heading=doc.createElement('strong'),meta=doc.createElement('p');card.className='editorial-item';heading.textContent=item.title;
     const labels={pending:'Ожидает',published:'Опубликовано',cancelled:'Отменено',failed:'Не опубликовано — нужна проверка',processing:'Публикуется'};
     const errors={PUBLICATION_SOURCE_CHANGED:'Исходный черновик изменён или удалён. Запланируйте актуальную версию заново.',PUBLICATION_ACCESS_CHANGED:'У автора расписания больше нет прав редактора.',PUBLICATION_SECTION_INVALID:'Раздел удалён.',AI_RP_REQUIRES_DATE_AND_CHECK:'RP-тексту нужна повторная проверка по текущему архиву.',PUBLICATION_FAILED:'Операция не выполнена. Обратитесь к владельцу сайта.'};
     meta.textContent=(labels[item.status]||item.status)+' · '+format(item.publish_at)+(item.error?' · '+(errors[item.error]||item.error):'');card.append(heading,meta);
     if(['pending','failed'].includes(item.status)){
      const cancel=doc.createElement('button'),change=doc.createElement('button');for(const b of [cancel,change]){b.type='button';b.className='ed-btn';}cancel.textContent='Отменить';change.textContent='Перенести';
      const field=create({container:card,id:'schedule-'+item.id});field.input.value=new Date(Date.parse(item.publish_at)+10800000).toISOString().slice(0,19);
      async function act(action){if(!current())return;cancel.disabled=change.disabled=true;try{const data={id:item.id,revision:item.revision};if(action==='reschedule'){data.publishAt=field.read();if(!data.publishAt)throw Error('Укажите новое время.');}await getClient().publications(action,data);if(current())await update();}catch(e){if(current()){status.textContent=e.message;cancel.disabled=change.disabled=false;}}}
      cancel.onclick=()=>{if(root.confirm('Отменить отложенную публикацию? Для планового RP-выпуска также выключится его обычный автовыпуск.'))void act('cancel');};change.onclick=()=>void act('reschedule');card.append(change,cancel);
     }
     if(item.post_id&&item.status==='published'){const a=doc.createElement('a');a.className='ed-btn';a.textContent='Читать';a.href='index.html?post='+encodeURIComponent(item.post_id);card.append(a);}list.append(card);
    }
   }catch(e){if(current())status.textContent=e.message;}
  }
  refresh.onclick=()=>void update();return {update};
 }
 const memos=new WeakMap();
 async function schedule(client,data){let entries=memos.get(client);if(!entries){entries=new Map();memos.set(client,entries);}const key=JSON.stringify(data);if(!entries.has(key))entries.set(key,root.crypto.randomUUID());return client.publications('schedule',{...data,requestId:entries.get(key)});}
 return {parse,format,create,manager,schedule};
});
