/* «Вестник Независимых Систем»: оформленный текст (размер, цвет, жирный/курсив), видео и документы — как у «Голоса Корусанта».
   Оформление хранится как небольшой HTML по белому списку: <p>, <br>, <strong>, <em>, <u>, <s> и <span class="hl-… / text-…">.
   Всё, что приходит из базы, разбирается в инертном <template> и собирается заново через createElement — без innerHTML в документ. */
(function(root){
 'use strict';
 const COLORS=[['hl-blood','Алый КНС','#ff2a3d'],['hl-red','Красный','#f87171'],['hl-orange','Оранжевый','#fdba74'],['hl-gold','Золотой','#f5c451'],
  ['hl-lime','Лаймовый','#bef264'],['hl-green','Зелёный','#4ade80'],['hl-teal','Бирюзовый','#5eead4'],['hl-cyan','Голубой','#67e8f9'],
  ['hl-prefix','Синий','#63a4ff'],['hl-purple','Лавандовый','#c4b5fd'],['hl-pink','Розовый','#f9a8d4'],['hl-white','Белый','#f8fafc'],
  ['hl-silver','Серебряный','#b8c8dc'],['hl-default','Обычный цвет','']];
 const SIZES=[['text-xs','Мелкий · 12 px'],['text-sm','Небольшой · 14 px'],['text-base','Обычный · 16 px'],['text-lg','Крупный · 20 px'],['text-xl','Большой · 24 px'],['text-2xl','Очень большой · 32 px']];
 const CLASSES=new Set(COLORS.map(c=>c[0]).concat(SIZES.map(s=>s[0])));
 const INLINE={b:'strong',strong:'strong',i:'em',em:'em',u:'u',s:'s',strike:'s',del:'s'};
 const BLOCK=/^(p|div|h[1-6]|li|blockquote)$/;

 function parse(html){const t=document.createElement('template');t.innerHTML=String(html||'');return t.content;}
 // Чистый узел → безопасная копия в целевом документе. Неизвестные теги «растворяются» (остаётся текст).
 function cleanInline(node,out){
  for(const ch of [...node.childNodes]){
   if(ch.nodeType===3){out.append(document.createTextNode(ch.nodeValue.replace(/[\r\n]+/g,' ')));continue;}
   if(ch.nodeType!==1)continue;
   const tag=ch.tagName.toLowerCase();
   if(tag==='br'){out.append(document.createElement('br'));continue;}
   if(/^(script|style|template|iframe|object|embed|svg|math|img|video|audio)$/.test(tag))continue;
   if(INLINE[tag]){const el=document.createElement(INLINE[tag]);cleanInline(ch,el);if(el.childNodes.length)out.append(el);continue;}
   if(tag==='span'||tag==='font'){
    const cls=[...ch.classList].filter(c=>CLASSES.has(c));
    if(cls.length){const el=document.createElement('span');el.className=cls.join(' ');cleanInline(ch,el);if(el.childNodes.length)out.append(el);continue;}
   }
   cleanInline(ch,out);
  }
  return out;
 }
 // Абзацы: блочные теги дают отдельные <p>, «голый» текст между ними собирается в абзац.
 function paragraphs(html){
  const list=[];let current=null;
  const flush=()=>{if(current&&current.textContent.trim())list.push(current);current=null;};
  const walk=parent=>{for(const ch of [...parent.childNodes]){
   if(ch.nodeType===1&&BLOCK.test(ch.tagName.toLowerCase())){
    if([...ch.children].some(x=>BLOCK.test(x.tagName.toLowerCase()))){flush();walk(ch);flush();continue;}
    flush();const p=document.createElement('p');cleanInline(ch,p);if(p.textContent.trim())list.push(p);continue;}
   current=current||document.createElement('p');const box=document.createElement('div');box.append(ch.cloneNode(true));cleanInline(box,current);
  }};
  walk(parse(html));flush();
  for(const p of list){while(p.lastChild&&p.lastChild.nodeName==='BR')p.lastChild.remove();while(p.firstChild&&p.firstChild.nodeName==='BR')p.firstChild.remove();}
  return list;
 }
 function sanitize(html){return paragraphs(html).map(p=>p.outerHTML).join('');}
 function textOf(p){let t='';const walk=n=>{for(const c of n.childNodes){if(c.nodeType===3)t+=c.nodeValue;else if(c.nodeName==='BR')t+='\n';else walk(c);}};walk(p);return t.replace(/[ \t]+/g,' ').replace(/ ?\n ?/g,'\n').trim();}
 function toText(html){return paragraphs(html).map(textOf).filter(Boolean).join('\n\n');}
 function fromText(text){
  return String(text||'').split(/\n\s*\n/).map(t=>t.trim()).filter(Boolean).map(t=>{const p=document.createElement('p');
   t.split('\n').forEach((line,i)=>{if(i)p.append(document.createElement('br'));p.append(document.createTextNode(line));});return p.outerHTML;}).join('');
 }
 // Для страницы: оформленный текст, если есть и совпадает с простым; иначе — простой текст по абзацам.
 function render(html,text){
  const rich=html?paragraphs(html):[];
  if(rich.length&&(!text||toText(html)===String(text).trim()))return rich;
  return paragraphs(fromText(text));
 }

 // ===== Видео: YouTube, VK Видео, RuTube, файл .mp4/.webm/.ogg =====
 function safeUrl(value){try{const u=new URL(String(value||'').trim());return u.protocol==='https:'&&!u.username&&!u.password?u:null;}catch(_){return null;}}
 function parseVideo(raw){
  const u=safeUrl(raw);if(!u)return null;const url=u.href,host=u.hostname.replace(/^www\.|^m\./,'');
  let m;
  if(/(^|\.)youtube\.com$|^youtu\.be$/.test(host)&&(m=url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{6,15})/i)))
   return {kind:'iframe',src:'https://www.youtube.com/embed/'+m[1]+'?rel=0',label:'YouTube'};
  if(/^(vk\.com|vkvideo\.ru)$/.test(host)){
   if(/^\/video_ext\.php$/.test(u.pathname)){const oid=u.searchParams.get('oid'),id=u.searchParams.get('id');if(/^-?\d+$/.test(oid||'')&&/^\d+$/.test(id||''))return {kind:'iframe',src:'https://vk.com/video_ext.php?oid='+oid+'&id='+id+'&hd=2'+(u.searchParams.get('hash')?'&hash='+encodeURIComponent(u.searchParams.get('hash')):''),label:'VK Видео'};}
   if((m=url.match(/(?:video|clip)(-?\d+)_(\d+)/i)))return {kind:'iframe',src:'https://vk.com/video_ext.php?oid='+m[1]+'&id='+m[2]+'&hd=2',label:'VK Видео'};
  }
  if(host==='rutube.ru'&&(m=u.pathname.match(/\/(?:video|play\/embed|shorts)\/([a-f0-9]{20,40})/i)))return {kind:'iframe',src:'https://rutube.ru/play/embed/'+m[1],label:'RuTube'};
  if(/\.(mp4|webm|ogg)$/i.test(u.pathname)||/\/storage\/v1\/object\/public\/voc-videos\//.test(u.pathname))return {kind:'native',src:url,label:'Видеофайл'};
  return {kind:'link',src:url,label:host};
 }
 // ===== Документы Google: Документ, Таблица, Презентация, Форма, файл Диска =====
 function parseDoc(raw){
  const u=safeUrl(raw);if(!u||!/^(docs|drive)\.google\.com$/.test(u.hostname))return null;const url=u.href;let m;
  if((m=url.match(/\/document\/(?:u\/\d+\/)?d\/e\/([A-Za-z0-9_-]{15,})/)))return {icon:'📄',kind:'ДОКУМЕНТ',embed:'https://docs.google.com/document/d/e/'+m[1]+'/pub?embedded=true',open:'https://docs.google.com/document/d/e/'+m[1]+'/pub'};
  if((m=url.match(/\/document\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{15,})/)))return {icon:'📄',kind:'ДОКУМЕНТ',embed:'https://docs.google.com/document/d/'+m[1]+'/preview',open:'https://docs.google.com/document/d/'+m[1]+'/edit'};
  if((m=url.match(/\/spreadsheets\/(?:u\/\d+\/)?d\/e\/([A-Za-z0-9_-]{15,})/)))return {icon:'📊',kind:'ТАБЛИЦА',embed:'https://docs.google.com/spreadsheets/d/e/'+m[1]+'/pubhtml?widget=true&headers=false',open:'https://docs.google.com/spreadsheets/d/e/'+m[1]+'/pubhtml'};
  if((m=url.match(/\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{15,})/)))return {icon:'📊',kind:'ТАБЛИЦА',embed:'https://docs.google.com/spreadsheets/d/'+m[1]+'/preview',open:'https://docs.google.com/spreadsheets/d/'+m[1]+'/edit'};
  if((m=url.match(/\/presentation\/(?:u\/\d+\/)?d\/(e\/[A-Za-z0-9_-]{15,}|[A-Za-z0-9_-]{15,})/)))return {icon:'📑',kind:'ПРЕЗЕНТАЦИЯ',embed:'https://docs.google.com/presentation/d/'+m[1]+'/embed?start=false&loop=false',open:'https://docs.google.com/presentation/d/'+m[1]+'/preview'};
  if((m=url.match(/\/forms\/(?:u\/\d+\/)?d\/(e\/[A-Za-z0-9_-]{15,}|[A-Za-z0-9_-]{15,})/)))return {icon:'📝',kind:'ФОРМА',embed:'https://docs.google.com/forms/d/'+m[1]+'/viewform?embedded=true',open:'https://docs.google.com/forms/d/'+m[1]+'/viewform'};
  if((m=url.match(/drive\.google\.com\/file\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{15,})/)||url.match(/drive\.google\.com\/open\?(?:.*&)?id=([A-Za-z0-9_-]{15,})/)))return {icon:'📁',kind:'ФАЙЛ',embed:'https://drive.google.com/file/d/'+m[1]+'/preview',open:'https://drive.google.com/file/d/'+m[1]+'/view'};
  return null;
 }
 const el=(tag,attrs={},...kids)=>{const n=document.createElement(tag);for(const [k,v] of Object.entries(attrs))if(v!==undefined&&v!==null&&v!==false)n.setAttribute(k,v===true?'':v);for(const c of kids.flat())if(c!==null&&c!==undefined&&c!==false)n.append(c.nodeType?c:String(c));return n;};
 function videoBlock(v){
  const p=parseVideo(v?.url);if(!p)return null;
  const player=p.kind==='native'?el('video',{src:p.src,controls:true,preload:'metadata',playsinline:true})
   :p.kind==='iframe'?el('iframe',{src:p.src,allow:'autoplay; encrypted-media; fullscreen; picture-in-picture',allowfullscreen:true,loading:'lazy',referrerpolicy:'strict-origin-when-cross-origin',title:v.title||'Видео'})
   :el('a',{class:'vid-link',href:p.src,target:'_blank',rel:'noopener noreferrer'},'▶ Смотреть видео ('+p.label+') ↗');
  return el('figure',{class:'vid'},el('div',{class:p.kind==='link'?'vid-frame link':'vid-frame'},player),el('figcaption',{},'🎬 '+(v.title||'Видеозапись перехвата')));
 }
 function docBlock(d){
  const p=parseDoc(d?.url);if(!p)return null;
  return el('figure',{class:'doc'+(d.tall?' tall':'')},
   el('div',{class:'doc-head'},el('span',{class:'doc-kind'},p.icon+' '+p.kind),el('span',{class:'doc-title'},d.title||'Перехваченный документ'),
    el('a',{href:p.open,target:'_blank',rel:'noopener noreferrer'},'↗ Оригинал')),
   el('div',{class:'doc-frame'},el('iframe',{src:p.embed,loading:'lazy',referrerpolicy:'no-referrer',title:d.title||'Документ'})));
 }

 // ===== Редактор текста с панелью: Ж К Ч З · размер · цвет · без оформления =====
 function editor({html,text,onChange}){
  const box=el('div',{class:'rich-editor'});
  const area=el('div',{class:'rich-area',contenteditable:'true',role:'textbox','aria-multiline':'true','aria-label':'Текст публикации',spellcheck:'true'});
  for(const p of render(html,text))area.append(p);
  let saved=null;
  const inside=r=>r&&area.contains(r.commonAncestorContainer);
  const remember=()=>{const s=document.getSelection?.();if(s&&s.rangeCount&&inside(s.getRangeAt(0)))saved=s.getRangeAt(0).cloneRange();};
  const restore=()=>{if(!saved||!inside(saved))return null;const s=document.getSelection();s.removeAllRanges();s.addRange(saved);return saved;};
  const changed=()=>{onChange?.();};
  document.addEventListener('selectionchange',remember);
  area.addEventListener('keyup',remember);area.addEventListener('mouseup',remember);
  area.addEventListener('input',changed);
  area.addEventListener('focus',()=>{try{document.execCommand('defaultParagraphSeparator',false,'p');}catch(_){}});
  // Вставка — только простой текст (чужое оформление и скрипты не попадают).
  area.addEventListener('paste',e=>{const t=e.clipboardData?.getData('text/plain');if(t===undefined)return;e.preventDefault();
   if(!(document.execCommand&&document.execCommand('insertText',false,t))){const s=document.getSelection();if(s.rangeCount){const r=s.getRangeAt(0);r.deleteContents();r.insertNode(document.createTextNode(t));}}changed();});
  // Обернуть выделенный текст (даже через несколько абзацев) в <span class>.
  function wrap(cls){
   const range=restore();if(!range||range.collapsed)return false;
   const nodes=[],walker=document.createTreeWalker(area,NodeFilter.SHOW_TEXT);
   while(walker.nextNode()){const n=walker.currentNode;if(!n.nodeValue.length||!range.intersectsNode(n))continue;
    const from=n===range.startContainer?range.startOffset:0,to=n===range.endContainer?range.endOffset:n.length;if(to>from)nodes.push({n,from,to});}
   if(!nodes.length)return false;
   const group=cls.startsWith('hl-')?'hl-':'text-';
   for(const {n,from,to} of nodes.reverse()){
    const r=document.createRange();r.setStart(n,from);r.setEnd(n,to);const span=document.createElement('span');span.className=cls;
    r.surroundContents(span);
    // Старый цвет/размер внутри выделения больше не нужен.
    span.querySelectorAll('span').forEach(x=>{x.classList.forEach(c=>{if(c.startsWith(group))x.classList.remove(c);});if(!x.classList.length)x.replaceWith(...x.childNodes);});
   }
   saved=null;changed();return true;
  }
  function plainSelection(){
   const range=restore();if(!range)return false;
   const blocks=[...area.children].filter(p=>range.intersectsNode(p));
   for(const p of blocks){const t=textOf(p);p.replaceChildren();t.split('\n').forEach((line,i)=>{if(i)p.append(document.createElement('br'));p.append(document.createTextNode(line));});}
   changed();return blocks.length>0;
  }
  const cmd=(name)=>{restore();try{document.execCommand('styleWithCSS',false,false);}catch(_){}
   if(!(document.execCommand&&document.execCommand(name,false,null))){const tag={bold:'strong',italic:'em',underline:'u',strikeThrough:'s'}[name];const r=restore();if(r&&!r.collapsed){const n=document.createElement(tag);try{r.surroundContents(n);}catch(_){n.append(r.extractContents());r.insertNode(n);}}}
   changed();};
  const keep=b=>{b.addEventListener('mousedown',e=>e.preventDefault());return b;};
  const btn=(label,title,run,cls='')=>keep(el('button',{type:'button',class:'rt-btn '+cls,title,'aria-label':title},label));
  const bold=btn('Ж','Жирный','','b'),ital=btn('К','Курсив','','i'),und=btn('Ч','Подчёркнутый','','u'),strike=btn('З','Зачёркнутый','','s');
  bold.onclick=()=>cmd('bold');ital.onclick=()=>cmd('italic');und.onclick=()=>cmd('underline');strike.onclick=()=>cmd('strikeThrough');
  const size=el('select',{class:'rt-size','aria-label':'Размер текста'},el('option',{value:''},'Размер…'),SIZES.map(([c,l])=>el('option',{value:c},l)));
  size.addEventListener('mousedown',remember);
  size.addEventListener('change',()=>{const c=size.value;size.value='';if(c&&!wrap(c))note('Сначала выделите слова в тексте.');});
  const colors=el('div',{class:'rt-colors',role:'group','aria-label':'Цвет текста'},COLORS.map(([c,l,hex])=>{const b=btn(hex?'':'A',l,'',hex?'sw':'sw none');if(hex)b.style.background=hex;b.dataset.color=c;b.onclick=()=>{if(!wrap(c))note('Сначала выделите слова в тексте.');};return b;}));
  const clear=btn('⌫ Без оформления','Убрать оформление у выделенных абзацев');clear.onclick=()=>{if(!plainSelection())note('Поставьте курсор в абзац или выделите текст.');};
  const hint=el('span',{class:'rt-note',role:'status'});let hintTimer=null;
  function note(t){hint.textContent=t;clearTimeout(hintTimer);hintTimer=setTimeout(()=>{hint.textContent='';},3500);}
  box.append(el('div',{class:'rich-bar'},bold,ital,und,strike,el('span',{class:'rt-sep'}),size,colors,clear,hint),area);
  return {node:box,area,
   html:()=>sanitize(area.innerHTML),
   text:()=>toText(area.innerHTML),
   wrap,plainSelection,
   destroy:()=>document.removeEventListener('selectionchange',remember)};
 }

 root.VocShadowRich={COLORS,SIZES,sanitize,toText,fromText,render,parseVideo,parseDoc,videoBlock,docBlock,editor};
})(typeof window!=='undefined'?window:globalThis);
