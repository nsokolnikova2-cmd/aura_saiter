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
  const modal=node('div',undefined,'voc-modal-backdrop');modal.id='privateMessagesModal';modal.hidden=true;
  const panel=node('section',undefined,'voc-modal dm-modal');panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-labelledby','dmHeading');
  const head=node('div',undefined,'voc-modal-header'),title=node('h3','ЛИЧНЫЕ СООБЩЕНИЯ','voc-modal-title');title.id='dmHeading';const close=button('✕','voc-modal-close');close.setAttribute('aria-label','Закрыть личные сообщения');head.append(title,close);
  const identity=node('p','','dm-identity');identity.id='dmIdentity';
  const privacy=node('p','Текстовые ЛС доступны участникам переписки. Не отправляйте пароли и секреты: сквозного шифрования нет.','modal-hint dm-privacy');
  const status=node('p','','profile-save-status dm-status');status.id='dmStatus';status.setAttribute('role','status');
  const body=node('div',undefined,'dm-layout'),inbox=node('nav',undefined,'dm-inbox');inbox.id='dmInbox';inbox.setAttribute('aria-label','Диалоги выбранного персонажа');
  const chat=node('section',undefined,'dm-chat'),peerName=node('h4','Выберите диалог или нажмите «Написать в ЛС» в профиле участника.');peerName.id='dmPeer';
  const actions=node('div',undefined,'dm-actions'),refresh=button('Обновить'),block=button('Заблокировать','ed-btn ed-btn-danger'),older=button('Ранее');refresh.id='dmRefresh';block.id='dmBlock';older.id='dmOlder';block.hidden=older.hidden=true;actions.append(refresh,block,older);
  const log=node('div',undefined,'dm-messages');log.id='dmMessages';log.setAttribute('aria-label','Сообщения');
  const form=node('form',undefined,'dm-compose'),input=node('textarea',undefined,'voc-textarea');input.id='dmText';input.maxLength=2000;input.rows=3;input.required=true;input.setAttribute('aria-label','Личное сообщение');input.placeholder='Написать сообщение…';
  const send=button('Отправить','ed-btn ed-btn-primary');send.type='submit';send.id='dmSend';form.append(input,send);form.hidden=true;
  chat.append(peerName,actions,log,form);body.append(inbox,chat);panel.append(head,identity,privacy,status,body);modal.append(panel);doc.body.append(modal);
  const rateHost=doc.getElementById('articleRatings'),rateStatus=node('p','','portal-muted'),rateTitle=node('strong','Оцените публикацию'),like=button('👍 0'),dislike=button('👎 0');like.id='articleLike';dislike.id='articleDislike';like.setAttribute('aria-label','Нравится');dislike.setAttribute('aria-label','Не нравится');rateStatus.id='articleRatingStatus';rateStatus.setAttribute('role','status');
  if(rateHost)rateHost.append(rateTitle,like,dislike,rateStatus);
  const me=()=>getUser()?.characterId||getUser()?.key;
  const draftKey=()=>selected?me()+':'+selected.id:null;
  function stash(){const key=draftKey();if(key)drafts.set(key,{text:input.value,memo:memo?{...memo}:null});}
  function visible(value){const wasHidden=modal.hidden;modal.hidden=!value;if(value&&wasHidden)close.focus();inboxButton.setAttribute('aria-expanded',String(value));if(!value)stash();}
  function reset(){
   version++;threadVersion++;openVersion++;selected=null;messages.clear();drafts.clear();memo=null;historyBusy=inboxBusy=sending=false;
   inbox.replaceChildren();log.replaceChildren();input.value='';form.hidden=true;block.hidden=older.hidden=true;status.textContent='';peerName.textContent='Выберите диалог или откройте профиль участника.';unread.hidden=true;visible(false);
  }
  function setSending(value){sending=value;send.disabled=value;input.disabled=value;block.disabled=value;}
  function showMessages(){
   const nearBottom=log.scrollHeight-log.scrollTop-log.clientHeight<80,top=log.scrollTop,height=log.scrollHeight;
   log.replaceChildren();
   for(const m of [...messages.values()].sort((a,b)=>BigInt(a.seq)<BigInt(b.seq)?-1:1)){
    const item=node('article',undefined,'dm-message'+(m.mine?' is-mine':''));item.dataset.seq=m.seq;
    item.append(node('small',m.mine?'Вы':selected.peer.username),node('p',m.text),node('time',new Date(m.createdAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})));log.append(item);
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
    for(const t of result.threads){
     const b=button('','dm-thread');b.dataset.thread=t.id;b.setAttribute('aria-current',String(t.id===selected?.id));
     b.append(node('strong',t.peer.username),node('small',t.lastText||'Новый диалог'));if(t.unread)b.append(node('span','Новых: '+t.unread));
     b.onclick=()=>openThread(t);inbox.append(b);
    }
    if(!result.threads.length)inbox.append(node('p','Пока нет диалогов. Откройте профиль собеседника по аватару в чате.','portal-muted'));
   }catch(error){if(ticket===version&&!modal.hidden)status.textContent=error.message;}
   finally{if(ticket===version)inboxBusy=false;}
  }
  async function history(before){
   if(!selected||historyBusy||modal.hidden)return;
   const ticket=version,threadTicket=threadVersion,id=selected.id;historyBusy=true;
   try{
    const result=await getClient().dm('history',{thread:id,...(before?{before}:{})});
    if(ticket!==version||threadTicket!==threadVersion)return;
    if(!Array.isArray(result?.messages))throw Error('Не удалось загрузить сообщения.');
    const first=!messages.size;
    for(const m of result.messages)if(/^\d{1,19}$/.test(m.seq)&&typeof m.text==='string')messages.set(m.seq,m);
    if(first||before)olderAvailable=result.hasOlder===true;
    oldest=[...messages.keys()].sort((a,b)=>BigInt(a)<BigInt(b)?-1:1)[0];
    selected.peer=result.peer;selected.blockedByMe=result.blockedByMe;selected.canSend=result.canSend;
    peerName.textContent=result.peer.username;block.hidden=false;block.textContent=result.blockedByMe?'Разблокировать':'Заблокировать';older.hidden=!olderAvailable;
    form.hidden=!result.canSend;
    showMessages();if(first&&!before)log.scrollTop=log.scrollHeight;
    if(!result.canSend)status.textContent='Переписка ограничена. Ваша блокировка действует на все персонажи собеседника.';
   }catch(error){if(ticket===version&&threadTicket===threadVersion)status.textContent=error.message;}
   finally{if(ticket===version&&threadTicket===threadVersion)historyBusy=false;}
  }
  function openThread(t){
   if(sending){status.textContent='Дождитесь подтверждения отправки.';return;}
   stash();threadVersion++;openVersion++;historyBusy=false;selected=t;messages.clear();oldest=null;olderAvailable=false;memo=null;
   const draft=drafts.get(draftKey());input.value=draft?.text||'';memo=draft?.memo||null;status.textContent='';log.replaceChildren();form.hidden=true;block.hidden=older.hidden=true;peerName.textContent=t.peer.username;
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
  inboxButton.onclick=()=>{if(!getUser()){onLogin();return;}update();visible(true);void loadInbox();if(selected)void history();};
  close.onclick=()=>{visible(false);inboxButton.focus();};modal.onclick=e=>{if(e.target===modal)visible(false);};
  modal.addEventListener('keydown',e=>{
   if(e.key==='Escape'){e.stopPropagation();visible(false);inboxButton.focus();}
   if(e.key==='Tab'){
    const focusable=[...panel.querySelectorAll('button,textarea')].filter(n=>!n.disabled&&n.getClientRects().length);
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
    const result=await getClient().dm('send',packet);if(ticket!==version||threadTicket!==threadVersion)return;
    if(result?.ok!==true||result.id!==packet.requestId)throw Error('Нет подтверждения отправки. Повторите с тем же текстом.');
    input.value='';drafts.delete(draftKey());memo=null;status.textContent='Отправлено.';await history();void loadInbox();
   }catch(error){if(ticket===version&&threadTicket===threadVersion)status.textContent=error.message+' Текст оставлен; повторная отправка того же текста не создаст дубликат.';}
   finally{if(ticket===version&&threadTicket===threadVersion)setSending(false);}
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
