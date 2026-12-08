/* Shared notifications and time-limited public announcement. No private data in local storage. */
(function(root){
 'use strict';
 const labels={withdrawn:'Автор отозвал предложение',submitted:'Предложение принято на проверку',review_needed:'Новый материал на проверку',ready:'Материал проверен модератором',returned:'Материал возвращён на доработку',rejected:'Предложение отклонено',published:'Ваш материал опубликован'};
 const uuid=value=>/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(value||'');
 function create({getClient,getUser,getState}){
  const host=document.querySelector('.voc-header-right')||document.querySelector('.ai-header > div');
  if(!host)return null;
  let generation=0,signature='',loadId=0,opened=false,expiryTimer=null,bannerValue='',lastError='',loading=false,mutation=false;
  const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
  const button=node('button','🔔','holonet-pill notification-toggle');button.type='button';button.id='notificationBell';button.setAttribute('aria-expanded','false');button.setAttribute('aria-controls','notificationPanel');button.setAttribute('aria-label','Уведомления');
  const count=node('span','','notification-count');count.hidden=true;button.append(count);
  const newsroom=node('a','Редакция','holonet-pill suggest-post-link');newsroom.href='editorial.html';newsroom.id='editorialDashboardLink';newsroom.hidden=true;
  host.append(button,newsroom);
  const panel=node('section',undefined,'notification-panel');panel.id='notificationPanel';panel.hidden=true;panel.setAttribute('aria-label','Центр уведомлений');
  const heading=node('div',undefined,'notification-heading'),close=node('button','Закрыть','ed-btn'),readAll=node('button','Прочитать все','ed-btn');close.type=readAll.type='button';heading.append(node('h2','Уведомления'),close);
  const deleteAll=node('button','Удалить все уведомления','ed-btn ed-btn-danger');deleteAll.type='button';deleteAll.id='notificationDeleteAll';
  const content=node('div',undefined,'notification-list'),status=node('p','','portal-muted');status.setAttribute('role','status');panel.append(heading,status,readAll,deleteAll,content);document.body.append(panel);
  let banner=document.getElementById('pinnedAnnouncement');if(!banner){banner=node('aside',undefined,'pinned-announcement');banner.id='pinnedAnnouncement';banner.hidden=true;banner.setAttribute('aria-label','Объявление редакции');document.querySelector('header')?.after(banner);}
  function renderBanner(force=false){
   const a=getState()?.announcement||{};const key=JSON.stringify(a);if(!force&&bannerValue===key)return;bannerValue=key;
   clearTimeout(expiryTimer);banner.replaceChildren();
   const expiry=Number(a.expiresAt),active=typeof a.title==='string'&&typeof a.text==='string'&&a.title.trim()&&a.text.trim()&&Number.isFinite(expiry)&&expiry>Date.now();banner.hidden=!active;
   if(!active)return;
   banner.append(node('span','ОБЪЯВЛЕНИЕ РЕДАКЦИИ','pinned-eyebrow'),node('strong',a.title),node('p',a.text),node('small','До '+new Date(expiry).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК'));
   expiryTimer=setTimeout(()=>renderBanner(true),Math.min(86400000,Math.max(1,expiry-Date.now())));
  }
  const profileButton=document.getElementById('profileNotificationsBtn'),profileHost=document.getElementById('profileNotificationsHost');
  function attachProfile(value){panel.classList.toggle('notification-panel-inline',value);(value&&profileHost?profileHost:document.body).append(panel);}
  function visible(value){opened=value;panel.hidden=!value;button.setAttribute('aria-expanded',String(value));}
  function identity(){const u=getUser();return (u?.key||'guest')+'|'+(root.VocAccess?.role(u)||'member');}
  function update(){
   renderBanner();const next=identity();if(next===signature)return;
   signature=next;generation++;loadId++;loading=false;mutation=false;panel.querySelectorAll('button').forEach(b=>b.disabled=false);attachProfile(false);lastError='';count.hidden=true;count.textContent='';content.replaceChildren();status.textContent='';visible(false);
   const u=getUser(),p=root.VocAccess?.permissions(u);newsroom.hidden=!(u&&(p?.edit||p?.moderate));
   if(u)void refresh();
  }
  async function refresh(){
   if(identity()!==signature){update();return;}
   const u=getUser(),client=getClient();if(!u)return;
   if(!client?.editorial){lastError='Обновите сайт: уведомления требуют новой облачной части.';if(opened)status.textContent=lastError;return;}
   const owner=generation,request=++loadId;loading=true;
   try{
    const result=await client.editorial('notifications',{preview:opened});
    if(owner!==generation||request!==loadId||identity()!==signature)return;
    lastError='';const unread=Math.max(0,Number(result.unread)||0);count.hidden=!unread;count.textContent=unread>99?'99+':String(unread);button.setAttribute('aria-label','Уведомления: непрочитанных '+unread);
    if(opened){
     content.replaceChildren();status.textContent=unread?'Непрочитанных: '+unread:'Нет непрочитанных уведомлений.';
     (result.items||[]).forEach(item=>{
      if(!uuid(item.suggestion_id))return;
      const card=node('div',undefined,'notification-card');
      const link=node('a',undefined,'notification-item'+(item.read_at?'':' is-unread'));link.href='suggest.html?proposal='+encodeURIComponent(item.suggestion_id);
      link.append(node('strong',labels[item.kind]||'Обновление материала'),node('span',item.title||'Материал редакции'));if(item.comment)link.append(node('small',item.comment));
      link.onclick=async event=>{
       event.preventDefault();if(loading)return;loading=true;const context=generation;
       try{await client.editorial('notification_read',{id:item.id});if(context===generation&&identity()===signature)location.href=link.href;}
       catch(error){if(context===generation)status.textContent=error.message;}finally{if(context===generation)loading=false;}
      };const remove=node('button','Удалить','ed-btn notification-delete');remove.type='button';remove.setAttribute('aria-label','Удалить уведомление: '+(item.title||'Материал редакции'));remove.onclick=()=>void removeNotices({id:item.id});card.append(link,remove);content.append(card);
     });
    }
   }catch(error){if(owner===generation&&request===loadId){lastError=error.message;if(opened)status.textContent=lastError;}}
   finally{if(owner===generation&&request===loadId)loading=false;}
  }
  async function removeNotices(data){
   if(!getUser()||loading||mutation)return;
   if(data.all&&!root.confirm('Удалить все ваши уведомления? Заявки и публикации останутся.'))return;
   const owner=generation;mutation=true;loadId++;
   panel.querySelectorAll('button').forEach(b=>b.disabled=true);status.textContent='Удаляем уведомления…';
   try{
    const result=await getClient().editorial('notification_delete',data);
    if(owner!==generation||identity()!==signature)return;
    if(result?.ok!==true)throw Error('Сервер не подтвердил удаление. Повторите попытку.');
    mutation=false;await refresh();
   }catch(error){if(owner===generation)status.textContent=error.message;}
   finally{if(owner===generation){mutation=false;panel.querySelectorAll('button').forEach(b=>b.disabled=false);}}
  }
  deleteAll.onclick=()=>void removeNotices({all:true});
  if(profileButton)profileButton.onclick=()=>{update();if(!getUser())return;attachProfile(true);visible(true);status.textContent='Загружаем…';void refresh();};
  button.onclick=()=>{update();attachProfile(false);visible(!opened);content.replaceChildren();if(!getUser()){const login=node('a','Войдите в аккаунт, чтобы читать уведомления.','ed-btn');login.href='index.html?join=1';content.append(login);return;}status.textContent=lastError||'Загружаем…';void refresh();};
  close.onclick=()=>{visible(false);button.focus();};
  readAll.onclick=async()=>{if(!getUser()||loading)return;const owner=generation;loading=true;try{await getClient().editorial('notification_read',{all:true});if(owner===generation)await refresh();}catch(error){if(owner===generation)status.textContent=error.message;}finally{if(owner===generation)loading=false;}};
  panel.addEventListener('keydown',event=>{if(event.key==='Escape'){visible(false);button.focus();}});
  const interval=setInterval(()=>{update();if(getUser()&&!document.hidden&&!mutation)void refresh();},30000);
  const focus=()=>{update();if(getUser())void refresh();};root.addEventListener('focus',focus);
  update();
  return {update,refresh,renderBanner,destroy(){generation++;clearInterval(interval);clearTimeout(expiryTimer);root.removeEventListener('focus',focus);if(profileButton)profileButton.onclick=null;button.remove();newsroom.remove();panel.remove();banner.remove();}};
 }
 root.VocWorkflowUI={create};
})(typeof window!=='undefined'?window:globalThis);
