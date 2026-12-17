/* Блок «Что увидят в Конфедерации» под черновиком ИИ-редакции (только для теневых редакторов).
   КНС-версию пишет функция shadow-ai по тексту черновика; она выходит в «Вестнике Независимых Систем»
   через 5 минут после публикации материала «Голоса Корусанта». Весь текст — только через textContent. */
(function(root){
 'use strict';
 const ERRORS={SHADOW_CONFLICT:'КНС-версию уже изменили в другой вкладке. Нажмите «Обновить».',SHADOW_INVALID_TEXT:'Заголовок 3–180 символов, лид до 800, текст до 12000, «ложь» до 600, подпись до 40.',
  SHADOW_INVALID_IMAGE:'Фото: только ссылка, начинающаяся с https://.',SHADOW_NOT_FOUND:'КНС-версия не найдена — возможно, её удалили.',SHADOW_TASK_LIMIT:'На сегодня заданий для ИИ слишком много (40 в сутки).',
  SHADOW_EDITOR_REQUIRED:'Нужен доступ теневого редактора.'};
 const STATUS={waiting:'⏳ ждёт: выйдет через 5 минут после публикации «Голоса Корусанта»',published:'✅ вышла в «Вестнике Независимых Систем»',draft:'📝 в черновиках теневого редактора'};
 const friendly=error=>{const raw=String(error?.message||error||'');const code=Object.keys(ERRORS).find(c=>raw.includes(c));return code?ERRORS[code]:raw||'Ошибка';};
 function el(tag,attrs={},...kids){
  const node=document.createElement(tag);
  for(const [k,v] of Object.entries(attrs)){if(v===undefined||v===null||v===false)continue;if(k==='class')node.className=v;else if(k.startsWith('on'))node.addEventListener(k.slice(2),v);else node.setAttribute(k,v===true?'':v);}
  for(const kid of kids.flat())if(kid!==null&&kid!==undefined&&kid!==false)node.append(kid.nodeType?kid:String(kid));
  return node;
 }
 function create({container,call,readImage,signal=()=>0}){
  let item=null,data=null,ticket=0,timer=null,dirty=false,busy=false;
  const stop=()=>{clearTimeout(timer);timer=null;};
  const say=(text,error=false)=>{const n=container.querySelector('.ai-kns-msg');if(n){n.textContent=text||'';n.classList.toggle('error',error);}};
  async function act(work,ok){if(busy)return;busy=true;container.classList.add('busy');try{await work();if(ok)say(ok);}catch(e){say(friendly(e),true);}finally{busy=false;container.classList.remove('busy');}}
  async function load(){
   const mine=++ticket,gen=signal();stop();
   try{const r=await call('twin_get',{itemId:item.id});if(mine!==ticket||gen!==signal()||!item)return;data=r;dirty=false;render();
    if(r.task&&['queued','running'].includes(r.task.status))timer=setTimeout(()=>void load(),4000);}
   catch(e){if(mine===ticket){container.replaceChildren(el('h3',{},'⬢ Что увидят в Конфедерации'),el('p',{class:'ai-kns-msg error'},friendly(e)));}}
  }
  function write(brief){return act(async()=>{await call('twin',{itemId:item.id,mode:'wait',brief});await load();},'ИИ пишет КНС-версию — обычно 1–2 минуты.');}
  function render(){
   const post=data?.post,taskInfo=data?.task,running=taskInfo&&['queued','running'].includes(taskInfo.status);
   const head=[el('h3',{},'⬢ Что увидят в Конфедерации'),
    el('p',{class:'ai-note'},'Версия этой публикации для «Вестника Независимых Систем» (КНС). Выходит сама через 5 минут после публикации «Голоса Корусанта». Видят только теневые редакторы.')];
   const brief=el('textarea',{rows:'3',maxlength:'4000',placeholder:'Пожелания для КНС-версии: «злее про Сенат», «упомяни флот Гривуса», «короче»…'});
   const msg=el('p',{class:'ai-kns-msg',role:'status'},running?'ИИ пишет КНС-версию… ('+(taskInfo.status==='queued'?'в очереди':'пишется')+')':taskInfo?.status==='failed'?'Не удалось: '+(taskInfo.error||'ошибка ИИ'):'');
   if(taskInfo?.status==='failed')msg.classList.add('error');
   if(!post){
    container.replaceChildren(...head,el('label',{},'Пожелания для КНС ',el('span',{class:'ai-optional'},'(необязательно)'),brief),
     el('div',{class:'ai-actions'},el('button',{type:'button',class:'ed-btn ed-btn-primary',disabled:running,onclick:()=>void write(brief.value.trim())},'⬢ Написать КНС-версию')),
     el('p',{class:'ai-note'},'Не нужна — просто не создавайте: без неё ничего не выйдет (кроме автоперехвата военных и политических новостей, если он включён).'),msg);
    return;
   }
   const f={};const mark=()=>{dirty=true;};
   const field=(key,node,value)=>{f[key]=node;if(node.type==='checkbox'||node.type==='radio')node.checked=Boolean(value);else node.value=value||'';node.addEventListener('input',mark);node.addEventListener('change',mark);return node;};
   const claimOn=field('claimOn',el('input',{type:'checkbox'}),post.claimOn);
   const lieBox=el('div',{class:'ai-kns-lie'},el('label',{},'Подпись блока',field('claimLabel',el('input',{maxlength:'40',placeholder:'Республика заявляет'}),post.claimLabel)),
    el('label',{},'Что заявляет Республика (ложь, которую разоблачаем)',field('claim',el('textarea',{rows:'2',maxlength:'600'}),post.claim)));
   const showLie=()=>{lieBox.hidden=!claimOn.checked;};claimOn.addEventListener('change',showLie);showLie();
   const same=field('same',el('input',{type:'radio',name:'aiKnsPhoto'}),post.imageSame),own=field('own',el('input',{type:'radio',name:'aiKnsPhoto'}),!post.imageSame);
   const url=field('image',el('input',{type:'url',maxlength:'2000',placeholder:'https://… своё фото'}),post.imageSame?'':post.image);
   const preview=el('img',{class:'ai-kns-preview',alt:'',referrerpolicy:'no-referrer',hidden:!post.image});if(post.image)preview.src=post.image;
   const setUrl=v=>{url.value=v;own.checked=true;dirty=true;preview.hidden=!/^https:\/\//.test(v);if(!preview.hidden)preview.src=v;};
   url.addEventListener('input',()=>{own.checked=true;preview.hidden=!/^https:\/\//.test(url.value.trim());if(!preview.hidden)preview.src=url.value.trim();});
   const gallery=el('div',{class:'ai-kns-gallery',hidden:true});
   const q=el('input',{maxlength:'100',placeholder:'Поиск в библиотеке: дроиды, флот, Раксус…'});
   const search=()=>void act(async()=>{const r=await call('media',{q:q.value.trim()});gallery.replaceChildren(...(r.items||[]).slice(0,40).map(m=>{const b=el('button',{type:'button',title:m.title||''});b.style.backgroundImage='url("'+String(m.url).replace(/["\\\n\r]/g,c=>encodeURIComponent(c))+'")';b.onclick=()=>{setUrl(m.url);gallery.hidden=true;};return b;}));
    if(!gallery.childElementCount)gallery.append(el('p',{class:'ai-note'},'Ничего не найдено.'));gallery.hidden=false;});
   q.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();search();}});
   const file=el('input',{type:'file',accept:'image/jpeg,image/png,image/webp',hidden:true,onchange:()=>{const picked=file.files[0];file.value='';if(!picked)return;
    void act(async()=>{const v=await readImage(picked);if(!/^https:\/\//.test(v||''))throw Error('Фото не загрузилось в хранилище. Вставьте ссылку на фото или выберите из библиотеки.');setUrl(v);},'Фото загружено — не забудьте «Сохранить КНС-версию».');}});
   const save=()=>{
    const body={id:post.id,revision:post.revision,rubric:post.rubric,title:f.title.value.trim(),lead:f.lead.value.trim(),body:f.body.value.trim(),claim:f.claim.value.trim(),claimOn:f.claimOn.checked,
     claimLabel:f.claimLabel.value.trim(),author:post.author,sourceId:post.sourceId||'',pinned:post.pinned,important:post.important,urgent:post.urgent,status:post.status,
     imageSame:same.checked,image:same.checked?post.image:url.value.trim()};
    if([...body.title].length<3){say('Нужен заголовок (от 3 символов)',true);return;}
    if(body.claimOn&&!body.claim){say('Напишите «ложь» Республики или уберите блок',true);return;}
    if(!same.checked&&body.image&&!/^https:\/\//.test(body.image)){say('Фото: ссылка должна начинаться с https://',true);return;}
    void act(async()=>{await call('save',body);await load();},'КНС-версия сохранена.');
   };
   container.replaceChildren(...head,
    el('p',{class:'ai-kns-status'},STATUS[post.status]||post.status,post.status==='published'?el('a',{href:'signal.html#post='+encodeURIComponent(post.id),target:'_blank',rel:'noopener'},' Открыть ↗'):null),
    el('label',{},'Заголовок КНС',field('title',el('input',{maxlength:'180'}),post.title)),
    el('label',{},'Лид',field('lead',el('textarea',{rows:'2',maxlength:'800'}),post.lead)),
    el('label',{},'Текст (абзацы — через пустую строку)',field('body',el('textarea',{rows:'8',maxlength:'12000'}),post.body)),
    el('label',{class:'ai-kns-check'},claimOn,' Блок «Ложь Республики»'),lieBox,
    el('fieldset',{class:'ai-kns-photo'},el('legend',{},'Фото КНС-версии'),
     el('label',{class:'ai-kns-check'},same,' Как у публикации «Голоса Корусанта»'),el('label',{class:'ai-kns-check'},own,' Своё:'),url,
     el('div',{class:'ai-actions'},q,el('button',{type:'button',class:'ed-btn',onclick:search},'🖼 Библиотека'),el('button',{type:'button',class:'ed-btn',onclick:()=>file.click()},'⬆ Загрузить своё'),file),gallery,preview),
    el('div',{class:'ai-actions'},el('button',{type:'button',class:'ed-btn ed-btn-primary',onclick:save},'Сохранить КНС-версию'),
     el('button',{type:'button',class:'ed-btn',onclick:()=>{if(dirty&&!confirm('Несохранённые правки КНС-версии пропадут. Обновить?'))return;void load();}},'Обновить'),
     el('button',{type:'button',class:'ed-btn ed-btn-danger',onclick:()=>{if(!confirm('Убрать КНС-версию? Она не выйдет (или исчезнет из «Вестника Независимых Систем»).'))return;void act(async()=>{await call('delete',{id:post.id});await load();},'КНС-версия убрана.');}},'Убрать КНС-версию')),
    el('label',{},'✦ Переработать с ИИ — что изменить',brief),
    el('div',{class:'ai-actions'},el('button',{type:'button',class:'ed-btn',disabled:running,onclick:()=>{if(dirty&&!confirm('ИИ перепишет КНС-версию по тексту черновика «Голоса Корусанта»; несохранённые правки пропадут. Продолжить?'))return;void write(brief.value.trim());}},'✦ Переработать КНС-версию')),
    msg);
  }
  return {
   open(next){if(item?.id===next?.id&&data)return;item=next;data=null;dirty=false;container.hidden=false;container.replaceChildren(el('h3',{},'⬢ Что увидят в Конфедерации'),el('p',{class:'ai-note'},'Загрузка…'));void load();},
   refresh(){if(item&&!dirty)void load();},
   close(){ticket++;stop();item=null;data=null;dirty=false;container.hidden=true;container.replaceChildren();},
   get dirty(){return dirty;}
  };
 }
 root.VocShadowTwin={create};
})(typeof globalThis!=='undefined'?globalThis:this);
