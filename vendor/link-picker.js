/* "Связать с публикациями": choose already published articles. Explicit actions only. */
(function(root){'use strict';
 const doc=root.document,el=(tag,text,cls)=>{const n=doc.createElement(tag);if(text!==undefined&&text!==null)n.textContent=String(text);if(cls)n.className=cls;return n;};
 const btn=(text,fn,cls='ed-btn')=>{const b=el('button',text,cls);b.type='button';b.onclick=fn;return b;};
 const crs=ms=>{const n=Number(ms);if(!Number.isFinite(n)||!Number.isFinite(new Date(n).getTime()))return '';return new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(n))+' CRS';};
 function open({getState,selected=[],exclude='',title='Связать с публикациями',onSave}){
  const state=getState()||{articles:{}},Model=root.VocReaderModel,chosen=new Set(selected.filter(id=>state.articles?.[id]&&id!==exclude));
  const previous=doc.activeElement,overlay=el('section',undefined,'reader-overlay link-picker'),panel=el('div',undefined,'reader-dialog');
  overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label',title);
  const close=()=>{overlay.remove();if(previous?.isConnected)previous.focus();};
  const head=el('div',undefined,'reader-head'),x=btn('✕',close,'voc-modal-close');x.setAttribute('aria-label','Закрыть');head.append(el('h2',title),x);
  const note=el('p','Отметьте публикации, с которыми связан этот материал. Связь видна в обеих статьях, а все связанные материалы выстраиваются в один сюжет по дате выпуска.','portal-muted');
  const q=el('input',undefined,'voc-input');q.type='search';q.placeholder='Поиск по заголовку или тексту';q.maxLength=120;q.setAttribute('aria-label','Поиск публикаций');
  const count=el('p','','portal-muted'),list=el('ul',undefined,'reader-results link-picker-list');count.setAttribute('role','status');
  const render=()=>{list.replaceChildren();const found=Model.search(state,{query:q.value}).filter(id=>id!==exclude);
   const ids=[...[...chosen].filter(id=>!found.includes(id)),...found].slice(0,150);
   count.textContent=`Выбрано: ${chosen.size}`+(q.value.trim()?` · найдено: ${found.length}`:'');
   for(const id of ids){const a=state.articles[id],li=el('li'),label=el('label',undefined,'link-picker-item'),box=el('input');box.type='checkbox';box.checked=chosen.has(id);box.dataset.post=id;
    box.onchange=()=>{if(box.checked)chosen.add(id);else chosen.delete(id);count.textContent=`Выбрано: ${chosen.size}`;};
    label.append(box,el('span',' '+(a.title||'Без заголовка')),el('small',' · '+crs(a.createdAt)));li.append(label);list.append(li);}
   if(!ids.length)list.append(el('li','Ничего не найдено.','portal-muted'));};
  q.oninput=render;
  const actions=el('div',undefined,'reader-actions');actions.append(btn('Готово',()=>{const order=Model.search(state,{}).filter(id=>chosen.has(id)).reverse();close();onSave?.(order);},'ed-btn ed-btn-primary'),btn('Снять все',()=>{chosen.clear();render();}),btn('Отмена',close));
  panel.append(head,note,q,count,list,actions);overlay.append(panel);
  overlay.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();close();}});overlay.addEventListener('click',e=>{if(e.target===overlay)close();});
  doc.body.append(overlay);render();q.focus();return overlay;
 }
 function create({container,before,getState,exclude=()=>'',onChange}){
  let value=[],disabled=false;
  const box=el('div',undefined,'link-picker-field'),button=btn('🔗 Связать с публикациями',()=>{if(disabled)return;open({getState,selected:value,exclude:exclude(),onSave:ids=>{value=ids;paint();onChange?.(value);}});}),summary=el('ul',undefined,'link-picker-summary');
  button.dataset.linkPicker='';box.append(button,summary);
  if(before)container.insertBefore(box,before);else container.append(box);
  function paint(){const state=getState()||{articles:{}};summary.replaceChildren();const known=value.filter(id=>state.articles?.[id]);
   button.textContent=known.length?`🔗 Связано с публикациями: ${known.length}`:'🔗 Связать с публикациями';button.hidden=disabled;box.classList.toggle('is-readonly',disabled);if(disabled&&!known.length)summary.append(el('li','Связанных публикаций нет.','portal-muted'));
   for(const id of known){const li=el('li');li.append(el('span',state.articles[id].title||'Без заголовка'));if(!disabled){const r=btn('×',()=>{value=value.filter(v=>v!==id);paint();onChange?.(value);},'ed-btn link-picker-remove');r.setAttribute('aria-label','Убрать связь');li.append(r);}summary.append(li);}}
  paint();
  return {element:box,get:()=>value.slice(),set(list){value=Array.isArray(list)?[...new Set(list.filter(v=>typeof v==='string'&&v))]:[];paint();},disable(v){disabled=Boolean(v);paint();},refresh:paint};
 }
 root.VocLinkPicker={open,create};
})(typeof globalThis!=='undefined'?globalThis:this);
