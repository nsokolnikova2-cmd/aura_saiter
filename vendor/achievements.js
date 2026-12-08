/* Cosmetic, account-wide badges. Award decisions come ONLY from the server. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.VocAchievements=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const catalog=Object.freeze([
  {id:'citizen',icon:'◉',title:'Гражданин галактики',description:'Зарегистрируйтесь на сайте.',metric:'citizen',goal:1},
  {id:'dossier',icon:'▤',title:'Личное дело',description:'Заполните описание и планету хотя бы одного персонажа.',metric:'dossier',goal:1},
  {id:'three_faces',icon:'◈',title:'Три роли',description:'Создайте трёх персонажей, включая первого.',metric:'three_faces',goal:3},
  {id:'first_signal',icon:'✦',title:'Первый сигнал',description:'Опубликуйте первый материал с именным авторством.',metric:'publications',goal:1},
  {id:'correspondent',icon:'✧',title:'Корреспондент',description:'Пять опубликованных материалов с именным авторством.',metric:'publications',goal:5},
  {id:'chronicler',icon:'✺',title:'Хроникёр',description:'Десять опубликованных материалов с именным авторством.',metric:'publications',goal:10},
  {id:'chat_10',icon:'◇',title:'На общей частоте',description:'10 зачтённых сообщений в общем чате.',metric:'chat',goal:10},
  {id:'chat_50',icon:'◈',title:'Голос Голонета',description:'50 зачтённых сообщений в общем чате.',metric:'chat',goal:50},
  {id:'chat_150',icon:'✵',title:'Легенда эфира',description:'150 зачтённых сообщений в общем чате.',metric:'chat',goal:150},
  {id:'comments_5',icon:'◌',title:'Есть мнение',description:'5 зачтённых комментариев в обсуждениях.',metric:'comments',goal:5},
  {id:'comments_25',icon:'◎',title:'Собеседник',description:'25 зачтённых комментариев в обсуждениях.',metric:'comments',goal:25},
  {id:'comments_100',icon:'✹',title:'Голос трибуны',description:'100 зачтённых комментариев в обсуждениях.',metric:'comments',goal:100}
 ].map(Object.freeze));
 function render(host,data,{own=false}={}){
  if(!Array.isArray(data?.earned))throw Error('Облако не подтвердило достижения');
  const doc=host.ownerDocument,node=(tag,text,cls)=>{const e=doc.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
  const earned=new Map(data.earned.filter(b=>catalog.some(c=>c.id===b?.id)&&Number.isFinite(b.earnedAt)&&b.earnedAt>0).map(b=>[b.id,b]));
  host.replaceChildren();host.classList.add('achievement-grid');
  for(const badge of catalog){
   const award=earned.get(badge.id);if(!own&&!award)continue;
   const card=node('article',undefined,'achievement-card'+(award?' is-earned':' is-locked'));
   card.setAttribute('aria-label',badge.title+(award?' — получено':' — пока не получено'));
   const icon=node('span',badge.icon,'achievement-icon');icon.setAttribute('aria-hidden','true');
   const copy=node('div',undefined,'achievement-copy');copy.append(node('h5',badge.title),node('p',badge.description));
   if(award){
    const date=new Date(award.earnedAt);copy.append(node('small','Получено '+date.toLocaleDateString('ru-RU',{timeZone:'Europe/Moscow'}),'achievement-date'));
   }else{
    const value=Number(data.progress?.[badge.metric]);const current=Number.isFinite(value)?Math.max(0,Math.min(badge.goal,Math.floor(value))):0;
    copy.append(node('small',current+' / '+badge.goal,'achievement-progress'));
   }
   card.append(icon,copy);host.append(card);
  }
  if(!own&&!earned.size)host.append(node('p','Первые достижения ещё впереди.','portal-muted'));
  return earned.size;
 }
 return {catalog,render};
});
