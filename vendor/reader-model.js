/* Public article discovery and editorial checks. No persistence or network. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory(require('./portal-model'));else root.VocReaderModel=factory(root.VocPortal);})(typeof globalThis!=='undefined'?globalThis:this,function(Portal){
 'use strict';
 const plain=value=>String(value||'').replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
 const storyKey=a=>String(a?.storyKey||a?.aiTopicId||'').trim().slice(0,80);
 function search(state,{query='',section='',from='',to='',label=''}={}){
  const words=plain(query).toLocaleLowerCase('ru').split(/\s+/).filter(Boolean),sections=section?Portal.descendants(state,section):null;
  return Portal.latest(state).filter(id=>{const a=state.articles[id],stamp=Number(a.createdAt),day=Number.isFinite(stamp)&&Number.isFinite(new Date(stamp).getTime())?Portal.tickerDay(stamp):'';
   if(sections&&!sections.has(Portal.sectionOf(state,{...a,id}))||label&&Portal.priority(a,state).id!==label||from&&(!day||day<from)||to&&(!day||day>to))return false;
   const text=plain([a.title,a.lead,...a.paragraphs||[]].join(' ')).toLocaleLowerCase('ru');return words.every(w=>text.includes(w));});
 }
 function story(state,id){const key=storyKey(state.articles?.[id]);if(!key)return [];return Portal.latest(state).filter(k=>storyKey(state.articles[k])===key).reverse();}
 function profile(state,key){return {authored:Portal.latest(state).filter(id=>{const a=state.articles[id];return a.bylineMode==='named'&&a.suggestionAuthorId===key;})};}
 function matchesFollow(state,id,f){const a=state.articles[id];if(f.kind==='section')return Portal.descendants(state,f.target).has(Portal.sectionOf(state,{...a,id}));if(f.kind==='story')return storyKey(a)===f.target;return f.kind==='character'&&a.bylineMode==='named'&&a.suggestionAuthorId===f.target;}
 function personal(state,follows,limit=20){const list=Array.isArray(follows)?follows:[];return Portal.latest(state).filter(id=>list.some(f=>matchesFollow(state,id,f))).slice(0,limit);}
 function preflight(a){const errors=[],warnings=[];if(!String(a?.title||'').trim())errors.push('Укажите заголовок.');if(!(a?.paragraphs||[]).some(p=>plain(p)))errors.push('Добавьте текст статьи.');
  if(!a?.bannerImage)warnings.push('Нет обложки.');if(!String(a?.lead||'').trim())warnings.push('Нет краткого вступления.');
  if(a?.issuePoll&&!a.pollDisabled){try{Portal.validatePoll(String(a.issuePoll.question||'').trim(),Portal.pollOptions(a.issuePoll));}catch(e){errors.push(e.message);}}
  const html=(a?.paragraphs||[]).join('');if((html.match(/class=["'][^"']*(?:hl-|text-(?:xl|2xl))/g)||[]).length>6)warnings.push('Много цветных или крупных фрагментов — проверьте читаемость.');
  return {errors,warnings};
 }
 function safeURL(value,base){try{const u=new URL(value,base);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href:'';}catch(_){return '';}}
 function videoEmbed(value){try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)return '';if(['youtube.com','www.youtube.com','m.youtube.com','youtu.be'].includes(u.hostname)){const id=u.hostname==='youtu.be'?u.pathname.slice(1):u.searchParams.get('v');if(/^[\w-]{11}$/.test(id||''))return 'https://www.youtube-nocookie.com/embed/'+id;}
  const match=u.hostname==='rutube.ru'&&u.pathname.match(/^\/video\/([a-f0-9]{32})\/?$/i);return match?'https://rutube.ru/play/embed/'+match[1]+'/':'';}catch(_){return '';}}
 return {plain,storyKey,search,story,profile,personal,matchesFollow,preflight,safeURL,videoEmbed};
});
