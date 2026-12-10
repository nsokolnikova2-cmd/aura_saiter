/* Editorial rubrics and video-linked participation events. Saves only on explicit button press. */
(function(root){'use strict';
 const doc=root.document,el=(tag,text,cls)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
 function create({container,getClient,getUser,canEdit}){
  let items=[],generation=0,request=0,busy=false,editing=null;
  const box=el('section',undefined,'ai-box hub-editor');box.id='hubEditorBox';box.hidden=true;
  box.innerHTML='<h2>Рубрики и события</h2><p class="ai-note">Регулярные рубрики (вопрос недели, письма, слухи) и события с видео: условия участия и отдельное обсуждение. Видео не генерируется — вставьте ссылку YouTube или RuTube. Участники присоединяются своим текущим персонажем.</p>'+
   '<form class="hub-form"><label>Тип<select data-kind><option value="rubric">Рубрика</option><option value="event">Событие с видео</option></select></label><label>Название<input data-title required minlength="3" maxlength="120"></label>'+
   '<label>Периодичность / сроки<input data-cadence maxlength="160" placeholder="Например: каждую пятницу · до 12.12 23:59 CRS"></label><label>Ссылка на видео (https)<input data-video type="url" maxlength="2048" placeholder="https://www.youtube.com/watch?v=…"></label>'+
   '<label>Описание и условия участия<textarea data-body rows="5" maxlength="4000"></textarea></label><div class="ai-actions"><button type="submit" class="ed-btn ed-btn-primary">Сохранить</button><button type="button" data-new class="ed-btn">Новая запись</button><button type="button" data-preview class="ed-btn">Предпросмотр видео</button></div><p data-status class="ai-note" role="status" aria-live="polite"></p><div data-video-preview></div></form><div data-list class="editorial-list"></div>';
  container.append(box);
  const q=s=>box.querySelector(s),form=q('form'),status=(t,err)=>{q('[data-status]').textContent=t;q('[data-status]').classList.toggle('error',Boolean(err));};
  function fill(item){editing=item?{id:item.id,revision:item.revision}:{id:root.crypto.randomUUID(),revision:0};q('[data-kind]').value=item?.kind||'rubric';q('[data-title]').value=item?.title||'';q('[data-cadence]').value=item?.cadence||'';q('[data-video]').value=item?.video_url||'';q('[data-body]').value=item?.body||'';q('[data-video-preview]').replaceChildren();status(item?'Редактирование: '+item.title:'Новая запись. Сохраняется только кнопкой «Сохранить».');}
  function lock(v){busy=v;box.querySelectorAll('button,input,select,textarea').forEach(n=>n.disabled=v);}
  function render(){const list=q('[data-list]');list.replaceChildren();if(!items.length)list.append(el('p','Открытых рубрик и событий нет.','ai-note'));
   for(const item of items){const row=el('div',undefined,'editorial-item');row.append(el('strong',item.title),el('span',(item.kind==='event'?'Событие':'Рубрика')+(item.cadence?' · '+item.cadence:'')));
    const edit=el('button','Изменить','ed-btn');edit.type='button';edit.onclick=()=>fill(item);const archive=el('button','Закрыть','ed-btn');archive.type='button';
    archive.onclick=()=>void run(async()=>{if(!root.confirm('Закрыть «'+item.title+'»? Обсуждение и история участия сохранятся.'))return false;await getClient().reader('hub_archive',{id:item.id,revision:item.revision});return 'Запись закрыта.';});row.append(edit,archive);list.append(row);}}
  async function run(task){if(busy)return;const context=generation;lock(true);try{const text=await task();if(context!==generation||text===false)return;await refresh();status(text);}catch(e){if(context===generation)status(e.message,true);}finally{if(context===generation)lock(false);}}
  async function refresh(){const context=generation,ticket=++request;box.hidden=!getUser()||!canEdit();if(box.hidden)return;try{const r=await getClient().reader('hub');if(context!==generation||ticket!==request)return;items=Array.isArray(r?.items)?r.items:[];render();}catch(e){if(context===generation&&ticket===request)status(e.message,true);}}
  form.onsubmit=e=>{e.preventDefault();void run(async()=>{const data={...editing,kind:q('[data-kind]').value,title:q('[data-title]').value.trim(),cadence:q('[data-cadence]').value.trim(),video:q('[data-video]').value.trim(),body:q('[data-body]').value.trim()};
   if(data.title.length<3)throw Error('Название — от 3 символов.');if(data.video&&!/^https:\/\//i.test(data.video))throw Error('Ссылка на видео должна начинаться с https://');
   await getClient().reader('hub_save',data);fill(null);return 'Сохранено. Запись и обсуждение видны на главной странице.';});};
  q('[data-new]').onclick=()=>fill(null);
  q('[data-preview]').onclick=()=>{const host=q('[data-video-preview]'),url=root.VocReaderModel?.videoEmbed(q('[data-video]').value.trim());host.replaceChildren();if(!url){host.append(el('p','Встроить можно ссылки YouTube и RuTube. Другие ссылки покажутся как кнопка «Открыть видео».','ai-note'));return;}const f=el('iframe');f.src=url;f.title='Предпросмотр видео';f.className='hub-video';f.setAttribute('sandbox','allow-scripts allow-same-origin allow-presentation');host.append(f);};
  fill(null);
  return {refresh,identity(){generation++;busy=false;lock(false);items=[];fill(null);q('[data-list]').replaceChildren();void refresh();}};
 }
 root.VocHubEditor={create};
})(typeof globalThis!=='undefined'?globalThis:this);
