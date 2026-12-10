/* Explicit preview/check/share tools. Never stores a form or publishes a preview. */
(function(root){'use strict';
 const doc=root.document,node=(tag,text,cls)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
 const button=(text,fn)=>{const b=node('button',text,'ed-btn');b.type='button';b.onclick=fn;return b;};
 function safeRich(html){const input=doc.createElement('template');input.innerHTML=String(html||'');const output=doc.createDocumentFragment();
  const walk=(source,target)=>{for(const c of source.childNodes){if(c.nodeType===3){target.append(doc.createTextNode(c.nodeValue));continue;}if(c.nodeType!==1)continue;
   if(['SCRIPT','STYLE','IFRAME','OBJECT'].includes(c.tagName))continue;const tag={B:'strong',STRONG:'strong',I:'em',EM:'em',SPAN:'span',BR:'br'}[c.tagName];const dest=tag?node(tag):doc.createDocumentFragment();
   if(tag==='span')dest.className=[...c.classList].filter(s=>/^(hl-(prefix|gold|green|red|cyan|orange|purple|pink|white|silver|lime|teal|default)|text-(xs|sm|base|lg|xl|2xl))$/.test(s)).join(' ');walk(c,dest);target.append(dest);}};walk(input.content,output);return output;}
 function preview(article){const previous=doc.activeElement,overlay=node('section',undefined,'reader-overlay preview-overlay');overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','Предпросмотр публикации');
  const panel=node('div',undefined,'reader-dialog preview-dialog'),tools=node('div',undefined,'reader-actions'),body=node('article',undefined,'preview-article');
  const close=()=>{overlay.remove();if(previous?.isConnected)previous.focus();};tools.append(button('Закрыть',close),button('Мобильный вид',()=>body.classList.toggle('preview-mobile')));panel.append(tools,node('p','Предпросмотр. Ничего не опубликовано и не сохранено.','portal-muted'),body);overlay.append(panel);
  if(article.bannerImage){const url=/^https:\/\//i.test(article.bannerImage)?root.VocReaderModel?.safeURL(article.bannerImage):'';if(url||/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(article.bannerImage)){const img=node('img');img.src=url||article.bannerImage;img.alt='Обложка';body.append(img);}}
  body.append(node('h1',article.title||'Без заголовка'),node('p',article.lead||'','preview-lead'));for(const html of article.paragraphs||[]){const p=node('p',undefined,'voc-paragraph');p.append(safeRich(html));body.append(p);}
  if(article.issuePoll&&!article.pollDisabled){body.append(node('h2',article.issuePoll.question||'Опрос'));for(const o of root.VocPortal?.pollOptions(article.issuePoll)||article.issuePoll.options||[])body.append(node('div',o.label,'preview-option'));body.append(node('small','Это пример опроса — голосование здесь не выполняется.'));}
  const check=root.VocReaderModel?.preflight(article);if(check){const list=node('ul');for(const text of [...check.errors,...check.warnings])list.append(node('li',text));if(list.children.length)panel.append(node('h3','Проверка перед публикацией'),list);}
  overlay.onkeydown=e=>{if(e.key==='Escape'){e.stopPropagation();close();}if(e.key==='Tab'){const focus=[...overlay.querySelectorAll('button,a,input,select,textarea,[tabindex]')].filter(n=>!n.disabled);if(e.shiftKey&&doc.activeElement===focus[0]){e.preventDefault();focus.at(-1).focus();}else if(!e.shiftKey&&doc.activeElement===focus.at(-1)){e.preventDefault();focus[0].focus();}}};doc.body.append(overlay);tools.firstChild.focus();return overlay;
 }
 function mount({container,read,publish}){if(!container||container.querySelector('[data-editor-preview]'))return;const status=node('p','','editor-preflight');status.setAttribute('role','status');const check=()=>{try{const a=read(),result=root.VocReaderModel.preflight(a);status.textContent=[...result.errors,...result.warnings].join(' ')||'Проверка пройдена.';return !result.errors.length;}catch(e){status.textContent=e.message;return false;}};
  const tools=node('div',undefined,'reader-actions'),p=button('Предпросмотр',()=>{try{preview(read());}catch(e){status.textContent=e.message;}});p.dataset.editorPreview='';tools.append(p,button('Проверить перед публикацией',check));container.append(tools,status);
  if(publish)publish.addEventListener('click',e=>{if(!check()){e.preventDefault();e.stopImmediatePropagation();}},true);
 }
 function articleURL(id){const u=new URL(root.location.href);u.search='';u.hash='';u.searchParams.set('post',id);return u.href;}
 async function copy(id){const url=articleURL(id);if(root.navigator.clipboard?.writeText){await root.navigator.clipboard.writeText(url);return url;}const t=node('textarea');t.value=url;t.setAttribute('readonly','');doc.body.append(t);t.select();let ok=false;try{ok=doc.execCommand('copy');}finally{t.remove();}if(!ok)throw Error('Не удалось скопировать. Скопируйте ссылку из поля вручную: '+url);return url;}
 root.VocEditorTools={preview,mount,safeRich,articleURL,copy};
})(typeof globalThis!=='undefined'?globalThis:this);
