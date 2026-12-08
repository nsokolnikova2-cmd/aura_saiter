/* Private messages never enter localStorage, public snapshots or the broadcast bus. */
(function(root){
 'use strict';
 function create({getClient,getUser,getArticle,onLogin}){
  const doc=root.document,header=doc.querySelector('.voc-header-right');if(!header)return null;
  const node=(tag,text,cls)=>{const e=doc.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
  const button=(text,cls='ed-btn')=>{const e=node('button',text,cls);e.type='button';return e;};
  let signature='',version=0,threadVersion=0,openVersion=0,selected=null,messages=new Map(),drafts=new Map(),memo=null;
  let historyBusy=false,inboxBusy=false,sending=false,olderAvailable=false,oldest=null,rateBusy=false,rateVersion=0,ratingRead=0,currentPost=null,rating=null,lastInbox=0,lastRating=0;
  const inboxButton=button('ЛС','holonet-pill dm-toggle');inboxButton.id='privateMessagesBtn';inboxButton.setAttribute('aria-controls','privateMessagesModal');inboxButton.setAttribute('aria-expanded','false');
  const unread=node('span','','notification-count');unread.hidden=true;inboxButton.append(unread);header.append(inboxButton);
  const newButton=button('Создать чат','holonet-pill dm-toggle');newButton.id='createChatBtn';newButton.setAttribute('aria-controls','privateMessagesModal');header.append(newButton);
  const modal=node('div',undefined,'voc-modal-backdrop');modal.id='privateMessagesModal';modal.hidden=true;
  const panel=node('section',undefined,'voc-modal dm-modal');panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-labelledby','dmHeading');
  const head=node('div',undefined,'voc-modal-header'),title=node('h3','СООБЩЕНИЯ','voc-modal-title');title.id='dmHeading';const close=button('✕','voc-modal-close');close.setAttribute('aria-label','Закрыть личные сообщения');head.append(title,close);
  const identity=node('p','','dm-identity');identity.id='dmIdentity';
  const privacy=node('p','Текстовые ЛС доступны участникам переписки. Не отправляйте пароли и секреты: сквозного шифрования нет.','modal-hint dm-privacy');
  const status=node('p','','profile-save-status dm-status');status.id='dmStatus';status.setAttribute('role','status');
  const body=node('div',undefined,'dm-layout'),inbox=node('nav',undefined,'dm-inbox');inbox.id='dmInbox';inbox.setAttribute('aria-label','Диалоги выбранного персонажа');
  const chat=node('section',undefined,'dm-chat'),peerName=node('h4','Выберите чат слева или нажмите «Создать чат».');peerName.id='dmPeer';
  const actions=node('div',undefined,'dm-actions'),refresh=button('Обновить'),block=button('Заблокировать','ed-btn ed-btn-danger'),older=button('Ранее');refresh.id='dmRefresh';block.id='dmBlock';older.id='dmOlder';block.hidden=older.hidden=true;const invite=button('Добавить участников'),leave=button('Выйти из группы','ed-btn ed-btn-danger');invite.id='dmInvite';leave.id='dmLeave';invite.hidden=leave.hidden=true;actions.append(refresh,block,older,invite,leave);
  const memberList=node('p','','dm-member-list');memberList.id='dmMembers';memberList.hidden=true;
  const log=node('div',undefined,'dm-messages');log.id='dmMessages';log.setAttribute('aria-label','Сообщения');
  const form=node('form',undefined,'dm-compose'),input=node('textarea',undefined,'voc-textarea');input.id='dmText';input.maxLength=2000;input.rows=3;input.required=true;input.setAttribute('aria-label','Личное сообщение');input.placeholder='Написать сообщение…';
  const send=button('Отправить','ed-btn ed-btn-primary');send.type='submit';send.id='dmSend';const composeLabel=node('label','Сообщение');composeLabel.htmlFor=input.id;form.append(composeLabel,input,send);form.hidden=true;input.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();form.requestSubmit();}});
  chat.append(peerName,memberList,actions,log,form);body.append(inbox,chat);
  const tools=node('div',undefined,'dm-tools'),newInside=button('＋ Создать чат','ed-btn ed-btn-primary');newInside.id='dmNewChat';const golo=button('Голо · помощь по сайту');golo.id='dmGolo';golo.onclick=()=>root.dispatchEvent(new root.Event('voc-open-golo'));tools.append(newInside,golo,node('span','Найдите человека по позывному или соберите группу.','modal-hint'));
  const wizard=node('section',undefined,'dm-wizard');wizard.id='dmCreatePanel';wizard.hidden=true;
  const wizardHeading=node('h4','Новый чат'),modes=node('div',undefined,'dm-actions'),personalMode=button('Личный чат'),groupMode=button('Группа');personalMode.id='dmModePersonal';groupMode.id='dmModeGroup';modes.append(personalMode,groupMode);
  const nameLabel=node('label','Название группы'),groupName=node('input',undefined,'voc-input');groupName.id='dmGroupName';groupName.maxLength=80;groupName.placeholder='Например: Редакция Голонета';nameLabel.htmlFor=groupName.id;
  const findLabel=node('label','Кого найти?'),findForm=node('form',undefined,'dm-search-form'),findInput=node('input',undefined,'voc-input'),findButton=button('Найти');findInput.id='dmPeopleQuery';findInput.type='search';findInput.maxLength=80;findInput.placeholder='Позывной — минимум 2 символа';findLabel.htmlFor=findInput.id;findButton.type='submit';findButton.id='dmPeopleSearch';findForm.append(findInput,findButton);
  const chosenHost=node('div',undefined,'dm-chosen'),findStatus=node('p','Введите позывной участника.','modal-hint'),results=node('div',undefined,'dm-search-results');findStatus.id='dmSearchStatus';findStatus.setAttribute('role','status');results.id='dmPeopleResults';chosenHost.id='dmChosen';
  const wizardActions=node('div',undefined,'dm-actions'),createGroup=button('Создать группу','ed-btn ed-btn-primary'),cancelCreate=button('Назад к чатам');createGroup.id='dmCreateGroup';cancelCreate.id='dmCreateCancel';wizardActions.append(createGroup,cancelCreate);
  wizard.append(wizardHeading,modes,nameLabel,groupName,findLabel,findForm,chosenHost,findStatus,results,wizardActions);
  panel.append(head,identity,privacy,tools,status,wizard,body);modal.append(panel);doc.body.append(modal);
  const rateHost=doc.getElementById('articleRatings'),rateStatus=node('p','','portal-muted'),rateTitle=node('strong','Оцените публикацию'),like=button('👍 0'),dislike=button('👎 0');like.id='articleLike';dislike.id='articleDislike';like.setAttribute('aria-label','Нравится');dislike.setAttribute('aria-label','Не нравится');rateStatus.id='articleRatingStatus';rateStatus.setAttribute('role','status');
  if(rateHost)rateHost.append(rateTitle,like,dislike,rateStatus);
  let createMode='personal',searchVersion=0,searchTimer=null,selectedPeople=new Map(),creating=false,createMemo=null,addTarget=null;
  const me=()=>getUser()?.characterId||getUser()?.key;
  const draftKey=()=>selected?me()+':'+selected.id:null;
  function stash(){const key=draftKey();if(key)drafts.set(key,{text:input.value,memo:memo?{...memo}:null});}
  function visible(value){const wasHidden=modal.hidden;modal.hidden=!value;if(value&&wasHidden)close.focus();inboxButton.setAttribute('aria-expanded',String(value));if(!value)stash();}
  function reset(){
   version++;threadVersion++;openVersion++;searchVersion++;root.clearTimeout(searchTimer);wizard.hidden=true;body.hidden=false;selectedPeople.clear();foundPeople=[];createMode='personal';wizardHeading.textContent='Новый чат';findStatus.textContent='Введите позывной участника.';results.replaceChildren();chosenHost.replaceChildren();findInput.value=groupName.value='';creating=false;createMemo=null;addTarget=null;selected=null;messages.clear();drafts.clear();memo=null;historyBusy=inboxBusy=sending=false;
   inbox.replaceChildren();log.replaceChildren();input.value='';form.hidden=true;block.hidden=older.hidden=invite.hidden=leave.hidden=memberList.hidden=true;memberList.textContent='';status.textContent='';peerName.textContent='Выберите чат слева или нажмите «Создать чат».';unread.hidden=true;visible(false);
  }
  function setSending(value){sending=value;send.disabled=value;input.disabled=value;block.disabled=value;}
  function showMessages(){
   const nearBottom=log.scrollHeight-log.scrollTop-log.clientHeight<80,top=log.scrollTop,height=log.scrollHeight;
   log.replaceChildren();
   for(const m of [...messages.values()].sort((a,b)=>BigInt(a.seq)<BigInt(b.seq)?-1:1)){
    const item=node('article',undefined,'dm-message'+(m.mine?' is-mine':''));item.dataset.seq=m.seq;
    item.append(node('small',m.mine?'Вы':m.sender?.username||selected.peer.username),node('p',m.text),node('time',new Date(m.createdAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})));log.append(item);
   }
   if(!messages.size)log.append(node('p','Сообщений пока нет.','portal-muted'));
   if(nearBottom)log.scrollTop=log.scrollHeight;else log.scrollTop=top+Math.max(0,log.scrollHeight-height);
  }
  async function loadInbox(){
   if(!getUser()||!getClient()?.dm||inboxBusy)return;
   const ticket=version;inboxBusy=true;lastInbox=Date.now();
   try{
    const result=await getClient().dm('inbox');if(ticket!==version)return;
    if(!Array.isArray(result?.threads))throw Error('Не удалось загрузить диалоги.');
    const total=result.threads.reduce((n,t)=>n+Number(t.unread||0),0);unread.hidden=!total;unread.textContent=total>99?'99+':String(total);
    inbox.replaceChildren();
    for(const t of result.threads.sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0))){
     const b=button('','dm-thread');b.dataset.thread=t.id;b.setAttribute('aria-current',String(t.id===selected?.id));
     b.append(node('strong',(t.kind==='group'?'Группа · ':'')+t.peer.username),node('small',t.lastText||'Новый диалог'));if(t.unread)b.append(node('span','Новых: '+t.unread));
     b.onclick=()=>openThread(t);inbox.append(b);
    }
    if(!result.threads.length)inbox.append(node('p','Пока нет чатов. Нажмите «Создать чат», найдите человека и начните переписку.','portal-muted'));
   }catch(error){if(ticket===version&&!modal.hidden)status.textContent=error.message;}
   finally{if(ticket===version)inboxBusy=false;}
  }
  const chatAction=action=>selected?.kind==='group'?'group_'+action:action;
  async function history(before){
   if(!selected||historyBusy||modal.hidden||!wizard.hidden)return;
   const ticket=version,threadTicket=threadVersion,id=selected.id;historyBusy=true;
   try{
    const result=await getClient().dm(chatAction('history'),{thread:id,...(before?{before}:{})});
    if(ticket!==version||threadTicket!==threadVersion)return;
    if(!Array.isArray(result?.messages))throw Error('Не удалось загрузить сообщения.');
    const first=!messages.size;
    for(const m of result.messages)if(/^\d{1,19}$/.test(m.seq)&&typeof m.text==='string')messages.set(m.seq,m);
    if(first||before)olderAvailable=result.hasOlder===true;
    oldest=[...messages.keys()].sort((a,b)=>BigInt(a)<BigInt(b)?-1:1)[0];
    selected.peer=result.peer;selected.blockedByMe=result.blockedByMe;selected.canSend=result.canSend;
    peerName.textContent=(selected.kind==='group'?'Группа · ':'')+result.peer.username;block.hidden=selected.kind==='group';invite.hidden=selected.kind!=='group'||!result.isOwner;leave.hidden=memberList.hidden=selected.kind!=='group';memberList.textContent=Array.isArray(result.members)?'Участники ('+result.members.length+'/20): '+result.members.map(m=>m.username+(m.owner?' — создатель':'')).join(', '):'';selected.members=result.members;selected.isOwner=result.isOwner;block.textContent=result.blockedByMe?'Разблокировать':'Заблокировать';older.hidden=!olderAvailable;
    form.hidden=!result.canSend;
    showMessages();if(first&&!before)log.scrollTop=log.scrollHeight;
    if(!result.canSend)status.textContent=selected.kind==='group'?'Отправка в группу недоступна для вашей учётной записи.':'Переписка ограничена: блокировка или бан. Блокировка действует на все персонажи собеседника.';
   }catch(error){if(ticket===version&&threadTicket===threadVersion){status.textContent=error.message;form.hidden=true;}}
   finally{if(ticket===version&&threadTicket===threadVersion)historyBusy=false;}
  }
  function openThread(t){
   if(sending){status.textContent='Дождитесь подтверждения отправки.';return;}
   stash();searchVersion++;wizard.hidden=true;body.hidden=false;threadVersion++;openVersion++;historyBusy=false;leave.disabled=false;selected=t;messages.clear();oldest=null;olderAvailable=false;memo=null;
   const draft=drafts.get(draftKey());input.value=draft?.text||'';memo=draft?.memo||null;status.textContent='';log.replaceChildren();form.hidden=true;block.hidden=older.hidden=invite.hidden=leave.hidden=memberList.hidden=true;peerName.textContent=t.peer.username;
   void history();
  }
  async function openPeer(peer){
   if(!getUser()){onLogin();return;}
   update();visible(true);const ticket=version,opening=++openVersion;status.textContent='Открываем переписку…';
   try{
    const t=await getClient().dm('open',{peer});if(ticket!==version||opening!==openVersion)return;
    status.textContent='';openThread(t);void loadInbox();
   }catch(error){if(ticket===version&&opening===openVersion)status.textContent=error.message;}
  }
  newButton.onclick=newInside.onclick=()=>openCreate('personal');
  inboxButton.onclick=()=>{if(!getUser()){onLogin();return;}update();visible(true);searchVersion++;wizard.hidden=true;body.hidden=false;void loadInbox();if(selected)void history();};
  close.onclick=()=>{visible(false);inboxButton.focus();};modal.onclick=e=>{if(e.target===modal)visible(false);};
  modal.addEventListener('keydown',e=>{
   if(e.key==='Escape'){e.stopPropagation();visible(false);inboxButton.focus();}
   if(e.key==='Tab'){
    const focusable=[...panel.querySelectorAll('button,textarea,input')].filter(n=>!n.disabled&&n.getClientRects().length);
    const first=focusable[0],last=focusable.at(-1);
    if(e.shiftKey&&doc.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&doc.activeElement===last){e.preventDefault();first?.focus();}
   }
  });
  refresh.onclick=()=>{status.textContent='';void loadInbox();void history();};older.onclick=()=>void history(oldest);
  block.onclick=async()=>{
   if(!selected||sending||!root.confirm(selected.blockedByMe?'Разблокировать игрока для всех ваших персонажей?':'Заблокировать игрока? Он не сможет писать ни одному из ваших персонажей.'))return;
   const ticket=version,threadTicket=++threadVersion;historyBusy=false;block.disabled=true;
   try{await getClient().dm(selected.blockedByMe?'unblock':'block',{thread:selected.id});if(ticket===version&&threadTicket===threadVersion){status.textContent='';await history();}}
   catch(error){if(ticket===version&&threadTicket===threadVersion)status.textContent=error.message;}
   finally{if(ticket===version&&threadTicket===threadVersion)block.disabled=false;}
  };
  form.onsubmit=async e=>{
   e.preventDefault();if(!selected||sending||!selected.canSend)return;
   const text=input.value.trim();if(!text)return;
   const ticket=version,threadTicket=threadVersion,id=selected.id;
   if(!memo||memo.thread!==id||memo.text!==text)memo={thread:id,text,requestId:root.crypto.randomUUID()};
   const packet={...memo};setSending(true);status.textContent='Отправляем…';
   try{
    const result=await getClient().dm(chatAction('send'),packet);if(ticket!==version||threadTicket!==threadVersion)return;
    if(result?.ok!==true||result.id!==packet.requestId)throw Error('Нет подтверждения отправки. Повторите с тем же текстом.');
    input.value='';drafts.delete(draftKey());memo=null;status.textContent='Отправлено.';await history();void loadInbox();
   }catch(error){if(ticket===version&&threadTicket===threadVersion)status.textContent=error.message+' Текст оставлен; повторная отправка того же текста не создаст дубликат.';}
   finally{if(ticket===version&&threadTicket===threadVersion)setSending(false);}
  };
  function paintCreate(){
   const group=createMode!=='personal';modes.hidden=createMode==='add';nameLabel.hidden=groupName.hidden=!group||createMode==='add';createGroup.hidden=!group;
   personalMode.setAttribute('aria-pressed',String(!group));groupMode.setAttribute('aria-pressed',String(group));
   wizardHeading.textContent=createMode==='add'?'Добавить в группу «'+addTarget.peer.username+'»':group?'Создать группу':'Начать личную переписку';
   createGroup.textContent=createMode==='add'?'Добавить участников':'Создать группу';
   createGroup.disabled=creating||selectedPeople.size<(createMode==='add'?1:2)||(createMode==='group'&&groupName.value.trim().length<2);
   groupName.disabled=creating;findInput.disabled=findButton.disabled=personalMode.disabled=groupMode.disabled=cancelCreate.disabled=creating;
   chosenHost.replaceChildren();for(const [id,p]of selectedPeople){const chip=button(p.username+' ×','ed-btn dm-chip');chip.disabled=creating;chip.onclick=()=>{selectedPeople.delete(id);createMemo=null;paintCreate();paintPeople();};chosenHost.append(chip);}
  }
  let foundPeople=[];
  function paintPeople(){
   results.replaceChildren();for(const person of foundPeople){
    const row=node('div',undefined,'dm-person'),about=node('div');about.append(node('strong',person.username),node('small',person.role||'Участник'));row.append(about);
    const pick=button(createMode==='personal'?'Написать':selectedPeople.has(person.id)?'✓ Выбран':'Выбрать');pick.disabled=creating;
    pick.setAttribute('aria-label',(createMode==='personal'?'Написать: ':'Выбрать: ')+person.username);pick.setAttribute('aria-pressed',String(selectedPeople.has(person.id)));
    pick.onclick=()=>{if(createMode==='personal'){void openPeer(person.id);return;}if(selectedPeople.has(person.id))selectedPeople.delete(person.id);else if(selectedPeople.size<(createMode==='add'?20-(addTarget.members?.length||1):19))selectedPeople.set(person.id,person);else {findStatus.textContent='В группе может быть не больше 20 участников, включая вас.';return;}createMemo=null;paintCreate();paintPeople();};row.append(pick);results.append(row);
   }
  }
  function openCreate(mode){
   if(!getUser()){onLogin();return;}if(sending||creating)return;
   update();visible(true);stash();searchVersion++;root.clearTimeout(searchTimer);openVersion++;threadVersion++;historyBusy=false;
   createMode=mode;addTarget=mode==='add'?selected:null;selectedPeople.clear();foundPeople=[];findInput.value='';groupName.value='';createMemo=null;results.replaceChildren();status.textContent='';
   findStatus.textContent=mode==='personal'?'Введите позывной и нажмите «Найти», затем «Написать».':'Найдите и выберите '+(mode==='add'?'участников.':'минимум двух людей. Все выбранные участники увидят историю группы.');
   wizard.hidden=false;body.hidden=true;paintCreate();findInput.focus();
  }
  async function searchPeople(){
   const text=findInput.value.trim(),ticket=version,search=++searchVersion;
   if(text.length<2){foundPeople=[];paintPeople();findStatus.textContent='Введите минимум 2 символа позывного.';return;}
   findStatus.textContent='Ищем…';
   try{const result=await getClient().dm('search',{query:text});if(ticket!==version||search!==searchVersion||wizard.hidden)return;
    if(!Array.isArray(result?.people))throw Error('Поиск не подтвердился. Установите cloud/messenger.sql.');
    foundPeople=result.people.filter(p=>!addTarget?.members?.some(m=>m.id===p.id));paintPeople();findStatus.textContent=foundPeople.length?'Найдено: '+foundPeople.length+(createMode==='personal'?'. Нажмите «Написать».':'. Выберите участников.'):'Никого не найдено. Проверьте позывной или введите его часть.';
   }catch(error){if(ticket===version&&search===searchVersion){foundPeople=[];paintPeople();findStatus.textContent=error.message;}}
  }
  findForm.onsubmit=e=>{e.preventDefault();root.clearTimeout(searchTimer);void searchPeople();};
  findInput.oninput=()=>{searchVersion++;root.clearTimeout(searchTimer);foundPeople=[];paintPeople();searchTimer=root.setTimeout(searchPeople,350);};
  personalMode.onclick=()=>openCreate('personal');groupMode.onclick=()=>openCreate('group');groupName.oninput=()=>{createMemo=null;paintCreate();};
  cancelCreate.onclick=()=>{searchVersion++;wizard.hidden=true;body.hidden=false;if(selected)void history();};
  invite.onclick=()=>openCreate('add');
  createGroup.onclick=async()=>{
   if(creating||createGroup.disabled)return;const ticket=version,search=searchVersion;creating=true;paintCreate();paintPeople();status.textContent='Сохраняем чат…';
   const payload={title:groupName.value.trim(),members:[...selectedPeople.keys()]};if(!createMemo)createMemo={...payload,requestId:root.crypto.randomUUID()};
   try{const result=await getClient().dm(createMode==='add'?'group_add':'group_create',createMode==='add'?{thread:addTarget.id,members:payload.members}:createMemo);
    if(ticket!==version||search!==searchVersion)return;creating=false;status.textContent='';openThread(result);void loadInbox();
   }catch(error){if(ticket===version&&search===searchVersion)status.textContent=error.message;}
   finally{if(ticket===version){creating=false;paintCreate();paintPeople();}}
  };
  leave.onclick=async()=>{
   if(!selected||sending||!root.confirm('Выйти из группы? Доступ к её истории будет закрыт.'))return;
   const ticket=version,id=selected.id,threadTicket=++threadVersion;historyBusy=false;leave.disabled=true;
   try{await getClient().dm('group_leave',{thread:id});if(ticket!==version||threadTicket!==threadVersion)return;drafts.delete(draftKey());selected=null;messages.clear();log.replaceChildren();input.value='';form.hidden=true;invite.hidden=leave.hidden=memberList.hidden=older.hidden=true;peerName.textContent='Вы вышли из группы. Выберите другой чат.';status.textContent='';void loadInbox();}
   catch(error){if(ticket===version&&threadTicket===threadVersion)status.textContent=error.message;}
   finally{if(ticket===version&&threadTicket===threadVersion)leave.disabled=false;}
  };
  function paintRating(){
   for(const [b,value,count]of [[like,1,rating?.likes],[dislike,-1,rating?.dislikes]]){b.textContent=(value===1?'👍 ':'👎 ')+(count??'—');b.setAttribute('aria-pressed',String(rating?.mine===value));b.disabled=rateBusy;}
  }
  async function loadRating(){
   if(!currentPost||!getClient()?.ratings||rateBusy)return;
   const ticket=rateVersion,read=++ratingRead,post=currentPost;lastRating=Date.now();
   try{const result=await getClient().ratings(post);if(ticket!==rateVersion||read!==ratingRead||rateBusy)return;rating=result;rateStatus.textContent=getUser()?'Одна оценка на аккаунт. Нажмите ещё раз, чтобы убрать.':'Войдите, чтобы оценить публикацию.';paintRating();}
   catch(error){if(ticket===rateVersion&&read===ratingRead&&!rateBusy)rateStatus.textContent=error.message;}
  }
  async function setRating(value){
   if(!getUser()){onLogin();return;}if(rateBusy||!rating||!currentPost)return;
   const ticket=rateVersion,post=currentPost;ratingRead++;rateBusy=true;paintRating();rateStatus.textContent='Сохраняем оценку…';
   try{const result=await getClient().ratings(post,rating.mine===value?0:value);if(ticket!==rateVersion)return;rating=result;rateStatus.textContent='Оценка сохранена.';}
   catch(error){if(ticket===rateVersion)rateStatus.textContent=error.message;}
   finally{if(ticket===rateVersion){rateBusy=false;paintRating();}}
  }
  like.onclick=()=>void setRating(1);dislike.onclick=()=>void setRating(-1);
  function update(){
   const next=(getUser()?.key||'guest')+':'+(me()||'guest');
   if(next!==signature){signature=next;reset();identity.textContent=getUser()?'Вы пишете как '+getUser().username+'. Диалоги отдельные для каждого персонажа.':'Войдите в аккаунт.';setSending(false);void loadInbox();rateVersion++;ratingRead++;rateBusy=false;rating=null;}
   else if(getUser())identity.textContent='Вы пишете как '+getUser().username+'. Диалоги отдельные для каждого персонажа.';
   const post=getArticle();if(post!==currentPost){currentPost=post;rateVersion++;rateBusy=false;rating=null;}
   if(rateHost){rateHost.hidden=!post||!getClient()?.ratings;if(!rateHost.hidden&&!rating){paintRating();void loadRating();}}
  }
  const timer=root.setInterval(()=>{if(doc.hidden)return;const now=Date.now();if(!modal.hidden||now-lastInbox>=15000)void loadInbox();if(!modal.hidden)void history();if(currentPost&&now-lastRating>=15000)void loadRating();},5000);
  root.addEventListener('pagehide',()=>root.clearInterval(timer),{once:true});
  return {update,openPeer,close:()=>visible(false)};
 }
 root.VocSocialUI={create};
})(window);
