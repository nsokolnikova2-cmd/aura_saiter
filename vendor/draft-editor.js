/* Structured, editor-controlled typography and photos. Never accepts raw HTML for storage. */
(function(root){
 'use strict';
 const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const tones=['prefix','gold','green','red','cyan','orange','purple','pink','white','silver','lime','teal','default'];
 const sizes=['xs','sm','base','lg','xl','2xl'];
 const defaultPoll={enabled:true,question:'Какие новости вы хотели бы увидеть дальше?',options:[{id:'left',label:'События планет'},{id:'right',label:'Спорт и культура'}]};
 function segmentHtml(seg){let html=escape(seg.text);if(seg.bold)html='<strong>'+html+'</strong>';if(seg.italic)html='<em>'+html+'</em>';if(tones.includes(seg.tone))html='<span class="hl-'+seg.tone+'">'+html+'</span>';if(sizes.includes(seg.size))html='<span class="text-'+seg.size+'">'+html+'</span>';return html;}
 function needsUpgrade(p){return Boolean(p.poll)||(p.richParagraphs||[]).some(para=>para.some(seg=>seg.size||seg.tone&&!['gold','green','red','prefix'].includes(seg.tone)));}
 function create({host,source,getSections,onError}){
  let presentation={},lastPlain='',ready=false,uploading=false,enabled=true,epoch=0,savedRange=null;
  host.innerHTML=`<div class="draft-rich-toolbar" role="toolbar" aria-label="Форматирование текста"><button type="button" data-format="bold"><b>Ж</b></button><button type="button" data-format="italic"><i>К</i></button><label>Цвет текста<select data-text-color aria-label="Цвет текста"><option value="">Выбрать цвет…</option>${['Синий','Золотой','Зелёный','Красный','Голубой','Оранжевый','Лавандовый','Розовый','Белый','Серебряный','Лаймовый','Бирюзовый','Обычный цвет'].map((label,i)=>`<option value="${tones[i]}">${label}</option>`).join('')}</select></label><label>Размер текста<select data-text-size aria-label="Размер текста"><option value="">Выбрать размер…</option>${['Мелкий · 12 px','Небольшой · 14 px','Обычный · 16 px','Крупный · 20 px','Большой · 24 px','Очень большой · 32 px'].map((label,i)=>`<option value="${sizes[i]}">${label}</option>`).join('')}</select></label><label class="draft-format-all"><input type="checkbox" data-format-all> Все абзацы</label><button type="button" data-format="plain">Убрать оформление</button><button type="button" data-add-paragraph>+ Абзац</button><button type="button" data-toggle-source>Простой текст</button></div>
   <div class="draft-rich-paragraphs" aria-label="Текст статьи"></div><div class="ai-fields"><label>Раздел публикации<select data-draft-section aria-label="Раздел публикации"></select></label><label>Метка новости<select data-draft-priority aria-label="Метка новости"><option value="normal">Обычная новость</option><option value="important">В центре внимания</option><option value="urgent">Горячая новость</option><option value="bulletin">Сводка редакции</option></select></label></div>
   <fieldset class="draft-poll"><legend>Опрос к публикации</legend><label><input type="checkbox" data-poll-enabled> Добавить опрос</label><div data-poll-fields><label>Вопрос<input data-poll-question maxlength="300" aria-label="Вопрос опроса"></label><div data-poll-options></div><button type="button" class="ed-btn" data-add-poll-option>+ Вариант ответа</button><p class="ai-note">От 2 до 10 разных ответов. Один голос на аккаунт. Вопрос и ответы сохраняются вместе с черновиком.</p></div></fieldset>
   <div class="draft-photos"><h3>Фотографии статьи</h3><p class="ai-note">JPEG, PNG, WebP до 8 МБ. Фото сжимаются, как в обычных статьях. Загружайте только изображения, которые имеете право публиковать. До публикации они хранятся в приватном черновике.</p><div class="ai-actions"><label class="ed-btn draft-upload">+ Главное фото<input type="file" accept="image/jpeg,image/png,image/webp" data-photo-kind="banner" aria-label="Загрузить главное фото"></label><label class="ed-btn draft-upload">+ Фото в статью<input type="file" accept="image/jpeg,image/png,image/webp" data-photo-kind="inline" aria-label="Загрузить фото в статью"></label></div><p class="draft-photo-progress" role="status"></p><div data-draft-photos></div></div>`;
  const $=s=>host.querySelector(s),rich=$('.draft-rich-paragraphs'),section=$('[data-draft-section]'),priority=$('[data-draft-priority]');
  const textParagraphs=()=>source.value.split(/\n\s*\n/).map(p=>p.trim()).filter(Boolean);
  function readSegments(node,flags={},out=[]){
   for(const child of node.childNodes){
    if(child.nodeType===3){if(child.nodeValue)out.push({text:child.nodeValue,...flags});continue;}
    if(child.nodeType!==1)continue;
    const tag=child.tagName.toLowerCase(),next={...flags};
    if(tag==='br'){out.push({text:'\n',...flags});continue;}
    if(['b','strong'].includes(tag))next.bold=true;if(['i','em'].includes(tag))next.italic=true;
    const tone=tones.find(t=>child.classList.contains('hl-'+t));if(tone)next.tone=tone;const size=sizes.find(s=>child.classList.contains('text-'+s));if(size)next.size=size;
    readSegments(child,next,out);
   }
   return out;
  }
  function richValue(){return [...rich.querySelectorAll('[data-rich-paragraph]')].map(p=>{const parts=readSegments(p);while(parts.length&&!parts[0].text.trim())parts.shift();while(parts.length&&!parts.at(-1).text.trim())parts.pop();if(parts.length){parts[0].text=parts[0].text.trimStart();parts.at(-1).text=parts.at(-1).text.trimEnd();}return parts;}).filter(p=>p.length);}
  function syncSource(){source.value=richValue().map(parts=>parts.map(s=>s.text).join('')).join('\n\n');lastPlain=source.value;presentation.richParagraphs=richValue();}
  function paintParagraphs(){
   const paragraphs=textParagraphs(),saved=presentation.richParagraphs||[];rich.replaceChildren();
   paragraphs.forEach((text,index)=>{
    const p=document.createElement('div');p.className='draft-rich-paragraph';p.dataset.richParagraph='';p.contentEditable=String(ready&&enabled);p.setAttribute('role','textbox');p.setAttribute('aria-label','Абзац '+(index+1));p.setAttribute('aria-multiline','true');
    p.innerHTML=Array.isArray(saved[index])&&saved[index].map(s=>s.text).join('')===text?saved[index].map(segmentHtml).join(''):escape(text);rich.append(p);
   });lastPlain=source.value;
  }
  function paintPhotos(){
   const box=$('[data-draft-photos]');box.replaceChildren();
   const entries=[...(presentation.bannerImage?[{url:presentation.bannerImage,banner:true}]:[]),...(presentation.inlineImages||[])];
   entries.forEach(pic=>{
    const card=document.createElement('div');card.className='draft-photo-card';const image=document.createElement('img');image.src=pic.url;image.alt=pic.banner?'Главное фото':pic.caption||'Фото в статье';card.append(image);
    const remove=document.createElement('button');remove.type='button';remove.className='ed-btn ed-btn-danger';remove.textContent=pic.banner?'Убрать главное фото':'Убрать фото';remove.onclick=()=>{if(!ready||!enabled)return;if(pic.banner)delete presentation.bannerImage;else presentation.inlineImages.splice(presentation.inlineImages.indexOf(pic),1);paintPhotos();};card.append(remove);
    if(!pic.banner){
     const caption=document.createElement('textarea');caption.rows=2;caption.maxLength=800;caption.value=pic.caption||'';caption.placeholder='Подпись к фото';caption.setAttribute('aria-label','Подпись к фото');caption.oninput=()=>pic.caption=caption.value;card.append(caption);
     const layout=document.createElement('select');layout.setAttribute('aria-label','Расположение фото');for(const [value,label] of [['center','По центру'],['side','Справа, подпись слева']]){const o=document.createElement('option');o.value=value;o.textContent=label;layout.append(o);}layout.value=pic.layout||'center';layout.onchange=()=>pic.layout=layout.value;card.append(layout);
     const width=document.createElement('input');width.type='range';width.min='30';width.max='100';width.value=pic.width||100;width.setAttribute('aria-label','Ширина фото в процентах');width.oninput=()=>pic.width=Number(width.value);card.append(width);
    }box.append(card);
   });setEnabled(enabled);
  }
  function pollState(){
   const available=ready&&enabled&&!uploading,checked=$('[data-poll-enabled]').checked,box=$('[data-poll-options]');
   $('[data-poll-fields]').hidden=!checked;
   $('[data-poll-fields]').querySelectorAll('input,button').forEach(input=>input.disabled=!available||!checked);
   $('[data-add-poll-option]').disabled=!available||!checked||box.children.length>=10;
   box.querySelectorAll('[data-remove-poll-option]').forEach(button=>button.disabled=!available||!checked||box.children.length<=2);
  }
  function appendPollOption(label){const row=document.createElement('div');row.className='poll-option-editor';row.innerHTML=`<input data-poll-label maxlength="80" aria-label="Вариант ответа" value="${escape(label)}"><button type="button" class="ed-btn ed-btn-danger" data-remove-poll-option aria-label="Удалить вариант">×</button>`;$('[data-poll-options]').append(row);}
  function loadPoll(){const poll=presentation.poll||defaultPoll;$('[data-poll-enabled]').checked=poll.enabled!==false;$('[data-poll-question]').value=poll.question||defaultPoll.question;$('[data-poll-options]').replaceChildren();for(const o of poll.options||defaultPoll.options)appendPollOption(o.label);pollState();}
  function pollValue(){
   if(!$('[data-poll-enabled]').checked)return {enabled:false};
   const question=$('[data-poll-question]').value.trim(),options=[...host.querySelectorAll('[data-poll-label]')].map((input,i)=>({id:i===0?'left':i===1?'right':'option-'+(i+1),label:input.value.trim()}));
   if(!question||question.length>300||options.length<2||options.length>10||options.some(o=>!o.label||o.label.length>80)||new Set(options.map(o=>o.label.toLowerCase())).size!==options.length)throw Error('Для опроса нужны вопрос (до 300 символов) и от 2 до 10 разных непустых ответов (до 80 символов).');
   return {enabled:true,question,options};
  }
  $('[data-poll-enabled]').onchange=pollState;
  $('[data-add-poll-option]').onclick=()=>{if(!ready||!enabled||$('[data-poll-options]').children.length>=10)return;appendPollOption('');pollState();$('[data-poll-options]').lastElementChild.querySelector('input').focus();};
  $('[data-poll-options]').onclick=e=>{const button=e.target.closest('[data-remove-poll-option]');if(button&&!button.disabled&&$('[data-poll-options]').children.length>2){button.parentElement.remove();pollState();}};
  function setEnabled(value){enabled=value;host.querySelectorAll('button,input,select,textarea').forEach(e=>e.disabled=!ready||!enabled||uploading);rich.querySelectorAll('[data-rich-paragraph]').forEach(e=>e.contentEditable=String(ready&&enabled&&!uploading));priority.disabled=priority.disabled||priority.dataset.kind==='rp';pollState();}
  async function upload(file,kind){
   if(!ready||!enabled||uploading||!file)return;
   if(kind==='inline'&&(presentation.inlineImages||[]).length>=3){onError('Можно добавить до трёх фото в статью.');return;}
   const ticket=epoch;uploading=true;setEnabled(enabled);$('.draft-photo-progress').textContent='Сжимаем фото…';
   try{const url=await root.VocImageTools.read(file);if(ticket!==epoch)return;if(kind==='banner')presentation.bannerImage=url;else(presentation.inlineImages||=[]).push({url,caption:'',layout:'center',width:100});paintPhotos();$('.draft-photo-progress').textContent='Фото добавлено в форму. Нажмите «Сохранить текст». Не сохранённое фото ещё не записано в облако.';}
   catch(e){if(ticket===epoch)onError(e.message);}
   finally{if(ticket===epoch){uploading=false;setEnabled(enabled);}}
  }
  host.querySelectorAll('[data-photo-kind]').forEach(input=>input.onchange=()=>{void upload(input.files?.[0],input.dataset.photoKind);input.value='';});
  host.addEventListener('dragover',e=>{if(e.dataTransfer?.types?.includes('Files'))e.preventDefault();});host.addEventListener('drop',e=>{const file=e.dataTransfer?.files?.[0];if(file){e.preventDefault();void upload(file,e.target.closest('.draft-photos')?'banner':'inline');}});
  rich.addEventListener('keydown',e=>{
   if(e.key!=='Enter')return;
   const selection=root.getSelection(),range=selection?.rangeCount?selection.getRangeAt(0):null;
   const p=(range?.startContainer.nodeType===1?range.startContainer:range?.startContainer.parentElement)?.closest('[data-rich-paragraph]');if(!p||!rich.contains(p))return;
   e.preventDefault();range.deleteContents();
   if(e.shiftKey){const br=document.createElement('br');range.insertNode(br);range.setStartAfter(br);range.collapse(true);selection.removeAllRanges();selection.addRange(range);}
   else{if(rich.children.length>=12){onError('Максимум 12 абзацев.');return;}const tail=range.cloneRange();tail.setEnd(p,p.childNodes.length);const next=p.cloneNode(false);next.append(tail.extractContents());p.after(next);const caret=document.createRange();caret.selectNodeContents(next);caret.collapse(true);selection.removeAllRanges();selection.addRange(caret);next.focus();}
   syncSource();
  });
  rich.addEventListener('input',syncSource);source.addEventListener('input',()=>{presentation.richParagraphs=[];paintParagraphs();});
  rich.addEventListener('paste',e=>{
   if(e.clipboardData?.files?.length){e.preventDefault();void upload(e.clipboardData.files[0],'inline');return;}
   e.preventDefault();const selection=root.getSelection(),range=selection?.rangeCount?selection.getRangeAt(0):null;if(!range||!rich.contains(range.commonAncestorContainer))return;
   range.deleteContents();const text=document.createTextNode(e.clipboardData?.getData('text/plain')||'');range.insertNode(text);range.setStartAfter(text);range.collapse(true);selection.removeAllRanges();selection.addRange(range);syncSource();
  });
  $('[data-add-paragraph]').onclick=()=>{if(rich.children.length>=12){onError('Максимум 12 абзацев.');return;}const p=document.createElement('div');p.className='draft-rich-paragraph';p.dataset.richParagraph='';p.contentEditable='true';p.setAttribute('role','textbox');p.setAttribute('aria-label','Новый абзац');rich.append(p);p.focus();};
  $('[data-toggle-source]').onclick=()=>{source.hidden=!source.hidden;rich.hidden=!source.hidden;if(!source.hidden)source.focus();else paintParagraphs();};
  function remember(){const selection=root.getSelection(),range=selection?.rangeCount?selection.getRangeAt(0):null;if(range&&!range.collapsed&&rich.contains(range.commonAncestorContainer))savedRange=range.cloneRange();}
  rich.addEventListener('mouseup',remember);rich.addEventListener('keyup',remember);
  function applyFormat(format,value){
   if(!ready||!enabled||uploading)return;
   if(source.hidden===false){onError('Переключитесь из простого текста в визуальный режим.');return;}
   remember();const all=$('[data-format-all]').checked,range=savedRange;
   if(!all&&(!range||range.collapsed||!rich.contains(range.commonAncestorContainer))){onError('Выделите текст или отметьте «Все абзацы».');return;}
   const nodes=[],walker=document.createTreeWalker(rich,root.NodeFilter.SHOW_TEXT);
   while(walker.nextNode()){
    const node=walker.currentNode;if(!all&&!range.intersectsNode(node))continue;
    const from=!all&&node===range.startContainer?range.startOffset:0,to=!all&&node===range.endContainer?range.endOffset:node.length;if(to>from)nodes.push({node,from,to});
   }
   for(const {node,from,to} of nodes.reverse()){
    const r=document.createRange();r.setStart(node,from);r.setEnd(node,to);
    const span=document.createElement(format==='bold'?'strong':format==='italic'?'em':'span');if(format==='tone')span.className='hl-'+value;if(format==='size')span.className='text-'+value;r.surroundContents(span);
   }
   root.getSelection()?.removeAllRanges();savedRange=null;syncSource();
  }
  host.querySelectorAll('[data-format]').forEach(button=>{
   button.onmousedown=e=>{remember();e.preventDefault();};button.onclick=()=>{
    if(!ready||!enabled||uploading)return;
    if(button.dataset.format==='plain'){presentation.richParagraphs=[];savedRange=null;paintParagraphs();return;}
    applyFormat(button.dataset.format);
   };
  });
  for(const [selector,type] of [['[data-text-color]','tone'],['[data-text-size]','size']]){const select=$(selector);select.onmousedown=remember;select.onchange=()=>{if(select.value)applyFormat(type,select.value);select.value='';};}
  source.hidden=true;
  return {
   load(body,p={},sections=getSections(),kind='assistant'){
    epoch++;savedRange=null;presentation=JSON.parse(JSON.stringify(p||{}));ready=true;uploading=false;source.value=(body?.paragraphs||[]).join('\n\n');
    section.replaceChildren();for(const item of sections){const option=document.createElement('option');option.value=item.id;option.textContent=item.label;section.append(option);}section.value=(sections.some(s=>s.id===p.sectionId)?p.sectionId:'')|| (sections.some(s=>s.id==='holonet')?'holonet':sections[0]?.id||'');
    priority.value=kind==='rp'?'bulletin':p.priority||'normal';priority.dataset.kind=kind;
    paintParagraphs();loadPoll();paintPhotos();setEnabled(enabled);$('.draft-photo-progress').textContent='';
   },
   waiting(){ready=false;epoch++;savedRange=null;setEnabled(enabled);},
   related(){return Array.isArray(presentation.relatedPosts)?presentation.relatedPosts.slice():[];},
   setRelated(list){const clean=[...new Set((Array.isArray(list)?list:[]).filter(v=>typeof v==='string'&&v&&v.length<=200))];if(clean.length)presentation.relatedPosts=clean;else delete presentation.relatedPosts;},
   enabled:setEnabled,
   value(){
    if(!ready||uploading)throw Error('Дождитесь загрузки черновика или обработки фото.');
    if(source.value!==lastPlain){presentation.richParagraphs=[];paintParagraphs();}
    const richParagraphs=source.value===lastPlain?richValue():[];
    const result={...presentation,sectionId:section.value,priority:priority.value,richParagraphs,inlineImages:presentation.inlineImages||[]},poll=pollValue();
    if(presentation.poll||JSON.stringify(poll)!==JSON.stringify(defaultPoll))result.poll=poll;
    return result;
   },
   hasChanges(body,p){
    if(!ready||uploading)return true;
    return JSON.stringify(this.value())!==JSON.stringify(p||{});
   }
  };
 }
 root.VocDraftEditor={create,segmentHtml,needsUpgrade};
})(typeof globalThis!=='undefined'?globalThis:this);
