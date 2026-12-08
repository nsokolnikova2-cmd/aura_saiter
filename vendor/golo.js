/* GN-7 Golo: built-in guide works without an AI request. AI history is memory-only. */
(function(root){
 'use strict';
 const TOPICS=[
  {id:'news',label:'Где читать новости?',words:['новост','читать','архив','раздел'],text:'Новости — на главной странице. Выберите раздел или откройте статью. Старые публикации доступны в архиве. Для чтения регистрация не нужна.',links:[['Открыть главную','index.html']]},
  {id:'register',label:'Как зарегистрироваться?',words:['регистр','войти','вход','парол','аккаунт'],text:'Нажмите кнопку аккаунта в шапке главной → «Регистрация». Укажите позывной, email и пароль. Для входа используются email и пароль; email в публичном профиле не показывается. Пароли мне не присылайте.',action:'register'},
  {id:'chat',label:'Как написать человеку?',words:['сообщен','написать','переписк','групп','чат','лс'],text:'Войдите в аккаунт → «Создать чат» рядом с «ЛС» → введите минимум два символа позывного → «Найти» → «Написать». Внизу есть поле «Сообщение» и кнопка «Отправить». Для группы выберите «Группа», название и минимум двух других участников.',action:'messages'},
  {id:'suggest',label:'Как предложить статью?',words:['предлож','стать','публикац','заявк'],text:'Откройте «Предложить пост», войдите в аккаунт и подготовьте материал. Можно подписать своим именем или от лица редакции. На странице предложений также виден статус вашей заявки.',links:[['Предложить пост','suggest.html']]},
  {id:'characters',label:'Как сменить персонажа?',words:['персонаж','профил','позывн','аватар'],text:'Откройте свой аккаунт в шапке главной. В профиле можно переключать персонажей и создавать новых: всего до трёх, включая первого. Это одна учётная запись, не три отдельных входа.',action:'account'},
  {id:'badges',label:'Где достижения и оценки?',words:['достиж','очив','награ','лайк','дизлайк','оцен'],text:'Достижения находятся в профиле аккаунта и общие для всех ваших персонажей. ЛС и оценки не дают прогресса активности. Под открытой статьёй есть лайк и дизлайк: одна оценка на аккаунт, её можно поменять или убрать.',action:'account'},
  {id:'editorial',label:'Где кабинет редакции?',words:['редакт','вычит','заголов','чернов'],text:'Кабинет редакции — отдельная страница. Для работы нужна редакторская роль, которую назначает руководство сайта. Голо помогает вычитать и подготовить выбранный текст, но ничего не публикует сам.',links:[['Кабинет редакции','editorial.html']]}
 ];
 function guide(text){const q=String(text).toLowerCase();return TOPICS.find(t=>t.id===q)||TOPICS.find(t=>t.words.some(w=>q.includes(w)))||{text:'Я могу подсказать путь по сайту: выберите тему ниже. Это встроенная справка, а не ответ нейросети. Для свободной беседы переключитесь на «Поболтать».',links:[]};}
 function create({getClient,getUser,onLogin,onNavigate,editorial=false}){
  const doc=root.document,node=(tag,text,cls)=>{const e=doc.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
  const button=(text,cls='ed-btn')=>{const b=node('button',text,cls);b.type='button';return b;};
  const avatar=()=>{const image=node('img');image.src='assets/golo-avatar.webp';image.alt='ГН-7 Голо — синий протокольный дроид';image.width=image.height=48;return image;};
  let mode='guide',identity='',version=0,view=0,busy=false,configured=null,returnFocus=null;
  const buffers={chat:[],editor:[]};let draft={chat:'',editor:'',guide:''},memo=null;
  const launch=button('','golo-launch');launch.id='goloHelpBtn';launch.setAttribute('aria-label','Голо — помощь по сайту и ИИ-собеседник');launch.setAttribute('aria-controls','goloModal');launch.setAttribute('aria-expanded','false');launch.append(avatar(),node('span','Голо · помощь'));doc.body.append(launch);
  const modal=node('div',undefined,'golo-backdrop');modal.id='goloModal';modal.hidden=true;
  const panel=node('section',undefined,'golo-panel');panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-labelledby','goloTitle');
  const header=node('header',undefined,'golo-header'),heading=node('div'),title=node('h2','ГН-7 «Голо»');title.id='goloTitle';heading.append(title,node('p','Дроид-проводник Голонета'));
  const close=button('✕','voc-modal-close');close.setAttribute('aria-label','Закрыть Голо');header.append(avatar(),heading,close);
  const tabs=node('div',undefined,'golo-tabs'),guideTab=button('Помощь по сайту'),chatTab=button('Поболтать'),editorTab=button('Редактору');guideTab.id='goloGuideTab';chatTab.id='goloChatTab';editorTab.id='goloEditorTab';tabs.append(guideTab,chatTab,editorTab);
  const context=node('p','','golo-context');context.id='goloContext';
  const consentLabel=node('label',undefined,'golo-consent'),consent=node('input');consent.type='checkbox';consent.id='goloConsent';consentLabel.append(consent,node('span','Разрешаю передать введённый текст и короткую историю этой беседы в OpenRouter и выбранному провайдеру модели. Без паролей и персональных данных.'));
  const login=button('Войти для беседы');login.id='goloLogin';
  const topics=node('div',undefined,'golo-topics');for(const topic of TOPICS){const b=button(topic.label);b.onclick=()=>answerGuide(topic.id);topics.append(b);}
  const log=node('div',undefined,'golo-log');log.id='goloMessages';log.setAttribute('aria-label','Беседа с Голо');
  const status=node('p','','golo-status');status.id='goloStatus';status.setAttribute('role','status');
  const form=node('form',undefined,'golo-form'),label=node('label','Ваш вопрос'),input=node('textarea');input.id='goloText';input.rows=3;label.htmlFor=input.id;
  const controls=node('div',undefined,'golo-controls'),clear=button('Очистить беседу'),send=button('Отправить','ed-btn ed-btn-primary');clear.id='goloClear';send.id='goloSend';send.type='submit';controls.append(clear,send);form.append(label,input,controls);
  const privacy=node('p','Голо может ошибаться. Не читает чужие ЛС и не публикует материалы. История окна — в памяти вкладки; сервер временно сохраняет ответы для повторной доставки.','golo-footer');
  panel.append(header,tabs,context,consentLabel,login,topics,log,status,form,privacy);modal.append(panel);doc.body.append(modal);
  const editorShortcut=editorial?button('Голо · помощник редактора','ed-btn'):null;
  if(editorShortcut){editorShortcut.id='editorialGoloBtn';doc.querySelector('#editorialWorkspace .ai-actions')?.append(editorShortcut);editorShortcut.onclick=()=>open('editor');}
  const canEdit=()=>editorial&&['owner','deputy','editor'].includes(getUser()?.accessRole);
  function add(role,text,links=[]){
   const row=node('article',undefined,'golo-message'+(role==='user'?' is-user':''));row.append(node('small',role==='user'?'Вы':'Голо'),node('p',text));
   for(const [label,href]of links){const a=node('a',label,'ed-btn');a.href=href;row.append(a);}log.append(row);log.scrollTop=log.scrollHeight;
  }
  function welcome(){if(mode==='guide')add('assistant','Добро пожаловать в Голонет! Я Голо. Помогу найти нужные кнопки. Этот режим — встроенная справка: без регистрации, передачи вопроса ИИ и расхода квоты.');else if(!buffers[mode].length)add('assistant',mode==='editor'?'Вставьте текст, с которым нужна помощь: вычитка, заголовок, сокращение или структура. Я предложу правки, но не опубликую их. Тексты заявок и черновики автоматически не загружаются.':'Привет! Я Голо, ИИ-дроид Голонета. Можно поболтать о Star Wars или о чём-нибудь другом. Подтвердите передачу текста ниже, прежде чем отправлять.');}
  function paint(){
   const ai=mode!=='guide';editorTab.hidden=!canEdit();if(editorShortcut)editorShortcut.hidden=!canEdit();
   [[guideTab,'guide'],[chatTab,'chat'],[editorTab,'editor']].forEach(([b,m])=>{b.setAttribute('aria-pressed',String(mode===m));b.disabled=busy;});
   topics.hidden=ai;consentLabel.hidden=!ai||!getUser();login.hidden=!ai||Boolean(getUser());
   input.maxLength=mode==='editor'?8000:2000;input.placeholder=mode==='editor'?'Вставьте выбранный текст и опишите задачу…':ai?'Напишите Голо…':'Например: как создать чат?';
   input.disabled=busy||ai&&(!getUser()||configured===false||mode==='editor'&&!canEdit());
   send.disabled=input.disabled||ai&&!consent.checked;clear.disabled=busy;consent.disabled=busy;
   context.textContent=ai?(mode==='editor'?'Помощник редактора':'ИИ-собеседник')+' · '+(getUser()?.username||'Нужен вход')+' · строго бесплатные модели · до 50 запросов на весь сайт и 10 на аккаунт в сутки.':'Справка по сайту · без ИИ и без квоты';
  }
  function draw(){log.replaceChildren();welcome();if(mode!=='guide')for(const m of buffers[mode])add(m.role,m.content);}
  function switchMode(next){
   if(busy)return;if(next==='editor'&&!canEdit())next='guide';draft[mode]=input.value;mode=next;view++;input.value=draft[mode]||'';status.textContent='';draw();paint();if(mode!=='guide'&&getUser())void connectionStatus();
  }
  async function connectionStatus(){
   if(!getClient()?.goloStatus)return;const ticket=version,screen=view;
   try{const result=await getClient().goloStatus();if(ticket!==version||screen!==view)return;configured=result.configured===true;if(!configured)status.textContent='ИИ ещё не подключён администратором. Справка по сайту уже работает.';paint();}
   catch(_){if(ticket===version&&screen===view){status.textContent='Не удалось проверить подключение. Справка по сайту доступна.';}}
  }
  function update(){
   const user=getUser(),next=[user?.key||'guest',user?.characterId||user?.key||'guest',user?.accessRole||'member'].join(':');
   if(identity!==next){identity=next;version++;view++;busy=false;configured=null;memo=null;buffers.chat=[];buffers.editor=[];draft={chat:'',editor:'',guide:''};input.value='';consent.checked=false;status.textContent='';mode='guide';draw();}
   paint();
  }
  function open(next='guide'){update();returnFocus=doc.activeElement;modal.hidden=false;launch.setAttribute('aria-expanded','true');switchMode(next);close.focus();}
  function hide(){draft[mode]=input.value;modal.hidden=true;launch.setAttribute('aria-expanded','false');returnFocus?.focus?.();}
  function answerGuide(text){
   const answer=guide(text);add('user',TOPICS.find(t=>t.id===text)?.label||text);add('assistant',answer.text,answer.links||[]);
   if(answer.action){const b=button(answer.action==='messages'?'Открыть чаты':answer.action==='register'?'Открыть регистрацию':'Открыть аккаунт');b.onclick=()=>{hide();if(onNavigate)onNavigate(answer.action);else root.location.href='index.html';};log.lastElementChild.append(b);}
  }
  launch.onclick=()=>open('guide');close.onclick=hide;modal.onclick=e=>{if(e.target===modal)hide();};login.onclick=()=>{hide();if(onLogin)onLogin();else root.location.href='index.html';};
  guideTab.onclick=()=>switchMode('guide');chatTab.onclick=()=>switchMode('chat');editorTab.onclick=()=>switchMode('editor');consent.onchange=paint;
  clear.onclick=()=>{if(busy)return;if(mode!=='guide')buffers[mode]=[];draft[mode]='';input.value='';memo=null;status.textContent='';draw();};
  form.onsubmit=async e=>{
   e.preventDefault();if(busy)return;const text=input.value.trim();if(!text)return;
   if(mode==='guide'){answerGuide(text);input.value='';return;}
   if(!getUser()||!consent.checked||mode==='editor'&&!canEdit())return;
   const ticket=version,screen=view,activeMode=mode;
   const history=buffers[mode].slice(-8).map(m=>({...m}));while(history.length&&history.reduce((n,m)=>n+m.content.length,0)+text.length>16000)history.shift();
   const signature=JSON.stringify({mode,text,history});if(memo?.signature!==signature)memo={signature,id:root.crypto.randomUUID()};
   const packet={mode,text,history,requestId:memo.id,consent:true};busy=true;status.textContent='Голо обдумывает ответ…';paint();
   try{
    if(!getClient()?.golo)throw Error('ИИ ещё не подключён. Справка по сайту работает без него.');
    const result=await getClient().golo(packet);if(ticket!==version||screen!==view)return;
    if(result?.id!==packet.requestId||typeof result.text!=='string'||!result.text.trim())throw Error('Нет подтверждения ответа. Повторите запрос.');
    buffers[activeMode].push({role:'user',content:text},{role:'assistant',content:result.text});input.value='';draft[mode]='';memo=null;status.textContent='Ответ ИИ. Проверьте факты перед использованием.';draw();
   }catch(error){if(ticket===version&&screen===view){status.textContent=error.message+' Текст оставлен в поле.';if(error.code&&error.code!=='GOLO_BUSY')memo=null;}}
   finally{if(ticket===version&&screen===view){busy=false;paint();}}
  };
  input.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();form.requestSubmit();}};
  modal.onkeydown=e=>{
   if(e.key==='Escape'){e.stopPropagation();hide();}
   if(e.key==='Tab'){const items=[...panel.querySelectorAll('button,input,textarea,a')].filter(e=>!e.disabled&&e.getClientRects().length);const first=items[0],last=items.at(-1);if(e.shiftKey&&doc.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&doc.activeElement===last){e.preventDefault();first?.focus();}}
  };
  update();return {update,open,close:hide};
 }
 root.VocGolo={create,guide};
})(window);
