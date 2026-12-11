/* GN-7 Golo: local site-help menu. No AI, accounts, storage or network calls. */
(function(root){
 'use strict';
 const TOPICS=[
  {id:'news',label:'Где читать новости?',text:'Новости — на главной странице. Выберите раздел или откройте статью. Старые публикации доступны в архиве. Для чтения регистрация не нужна.',links:[['Открыть главную','index.html']]},
  {id:'register',label:'Как зарегистрироваться?',text:'Нажмите кнопку аккаунта в шапке главной → «Регистрация». Придумайте логин и пароль, почта не нужна. Логин — 3–24 символа: латинские буквы, цифры, точка, дефис или подчёркивание. Старые аккаунты входят по прежнему email и паролю. Сохраните пароль: восстановление письмом для новых логинов недоступно. Позывной можно менять в профиле, логин остаётся прежним. Пароли мне не присылайте.',action:'register'},
  {id:'chat',label:'Как написать человеку?',text:'Войдите в аккаунт → «Создать чат» рядом с «ЛС» → введите минимум два символа позывного → «Найти» → «Написать». Внизу есть поле «Сообщение» и кнопка «Отправить». Для группы выберите «Группа», название и минимум двух других участников.',action:'messages'},
  {id:'suggest',label:'Как предложить статью?',text:'Откройте «Предложить пост», войдите в аккаунт и подготовьте материал. Можно подписать своим именем или от лица редакции. На странице предложений также виден статус вашей заявки. Идеи по самому сайту, ошибки и вопросы отправляйте через «Обращение в редакцию» — это можно и без входа.',links:[['Предложить пост','suggest.html'],['Обращение в редакцию','appeal.html']]},
  {id:'characters',label:'Как сменить персонажа?',text:'Откройте свой аккаунт в шапке главной. В профиле можно переключать персонажей и создавать новых: всего до трёх, включая первого. Это одна учётная запись, не три отдельных входа.',action:'account'},
  {id:'badges',label:'Где достижения и оценки?',text:'Достижения находятся в профиле аккаунта и общие для всех ваших персонажей. ЛС и оценки не дают прогресса активности. Под открытой статьёй есть лайк и дизлайк: одна оценка на аккаунт, её можно поменять или убрать.',action:'account'},
  {id:'editorial',label:'Где кабинет редакции?',text:'Кабинет редакции — отдельная страница. Для работы нужна редакторская роль, которую назначает руководство сайта. Здесь сотрудники работают с материалами и объявлениями. Голо только подсказывает путь к кабинету.',links:[['Кабинет редакции','editorial.html']]}
 ];
 function guide(id){return TOPICS.find(t=>t.id===id)||{text:'Выберите нужную тему в меню — я подскажу, где найти раздел или кнопку.',links:[]};}
 function create({onNavigate}={}){
  const doc=root.document,node=(tag,text,cls)=>{const e=doc.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
  const button=(text,cls='ed-btn')=>{const b=node('button',text,cls);b.type='button';return b;};
  const avatar=()=>{const image=node('img');image.src='assets/golo-avatar.webp';image.alt='ГН-7 Голо — синий протокольный дроид';image.width=image.height=48;return image;};
  let returnFocus=null;
  const launch=button('','golo-launch');launch.id='goloHelpBtn';launch.setAttribute('aria-label','Голо — помощь по сайту');launch.setAttribute('aria-controls','goloModal');launch.setAttribute('aria-expanded','false');launch.append(avatar(),node('span','Голо · помощь'));doc.body.append(launch);
  const modal=node('div',undefined,'golo-backdrop');modal.id='goloModal';modal.hidden=true;
  const panel=node('section',undefined,'golo-panel');panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-labelledby','goloTitle');
  const header=node('header',undefined,'golo-header'),heading=node('div'),title=node('h2','ГН-7 «Голо»');title.id='goloTitle';heading.append(title,node('p','Дроид-проводник Голонета'));
  const close=button('✕','voc-modal-close');close.setAttribute('aria-label','Закрыть Голо');header.append(avatar(),heading,close);
  const context=node('p','Помощь по сайту · без ИИ и регистрации','golo-context');context.id='goloContext';
  const topics=node('nav',undefined,'golo-topics');topics.setAttribute('aria-label','Темы справки');
  const answer=node('article',undefined,'golo-message');answer.id='goloAnswer';answer.setAttribute('aria-live','polite');
  function showTopic(id){
   const topic=guide(id);answer.replaceChildren(node('p',topic.text));
   for(const [label,href]of topic.links||[]){const a=node('a',label,'ed-btn');a.href=href;answer.append(a);}
   if(topic.action){const b=button(topic.action==='messages'?'Открыть чаты':topic.action==='register'?'Открыть регистрацию':'Открыть аккаунт');b.onclick=()=>{hide();if(onNavigate)onNavigate(topic.action);else root.location.href='index.html';};answer.append(b);}
   for(const b of topics.children)b.setAttribute('aria-pressed',String(b.dataset.topic===id));
  }
  for(const topic of TOPICS){const b=button(topic.label);b.dataset.topic=topic.id;b.onclick=()=>showTopic(topic.id);topics.append(b);}
  const privacy=node('p','Выберите тему выше. Это готовая справка: Голо не ведёт беседу, не обрабатывает тексты и не отправляет данные внешним ИИ-сервисам.','golo-footer');
  panel.append(header,context,topics,answer,privacy);modal.append(panel);doc.body.append(modal);
  function open(){if(modal.hidden)returnFocus=doc.activeElement;modal.hidden=false;launch.setAttribute('aria-expanded','true');close.focus();}
  function hide(){modal.hidden=true;launch.setAttribute('aria-expanded','false');returnFocus?.focus?.();}
  launch.onclick=open;close.onclick=hide;modal.onclick=e=>{if(e.target===modal)hide();};
  modal.onkeydown=e=>{
   if(e.key==='Escape'){e.stopPropagation();hide();}
   if(e.key==='Tab'){const items=[...panel.querySelectorAll('button,a')].filter(e=>!e.disabled&&e.getClientRects().length);const first=items[0],last=items.at(-1);if(e.shiftKey&&doc.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&doc.activeElement===last){e.preventDefault();first?.focus();}}
  };
  showTopic();return {update(){},open,close:hide};
 }
 root.VocGolo={create,guide};
})(window);
