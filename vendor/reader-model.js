/* Public article discovery and editorial checks. No persistence or network. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory(require('./portal-model'));else root.VocReaderModel=factory(root.VocPortal);})(typeof globalThis!=='undefined'?globalThis:this,function(Portal){
 'use strict';
 const plain=value=>String(value||'').replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
 const MAX_LINKS=500;
 // Manual links between publications. Display is two-way; a storyline is every
 // publication reachable through links, ordered by release date.
 function cleanLinks(list,state,self){if(!Array.isArray(list))return [];const out=[];for(const v of list){if(typeof v==='string'&&v!==self&&state?.articles?.[v]&&!out.includes(v))out.push(v);if(out.length>=MAX_LINKS)break;}return out;}
 function graph(state){const g=new Map(),add=(a,b)=>{if(!g.has(a))g.set(a,new Set());g.get(a).add(b);};for(const [id,a] of Object.entries(state?.articles||{}))for(const t of cleanLinks(a?.relatedPosts,state,id)){add(id,t);add(t,id);}return g;}
 function byDate(state,ids){const order=new Map(Portal.latest(state).map((id,i)=>[id,i]));return [...ids].sort((a,b)=>(Number(state.articles[a].createdAt)||0)-(Number(state.articles[b].createdAt)||0)||(order.get(b)??0)-(order.get(a)??0));}
 function links(state,id,g=graph(state)){return byDate(state,[...(g.get(id)||[])]);}
 // Editing links of one article: removing a link set on the other side edits that article.
 function applyLinks(state,id,ids){const before=links(state,id),next=cleanLinks(ids,state,id),removed=before.filter(k=>!next.includes(k)),art=state.articles[id];
  const own=cleanLinks(art.relatedPosts,state,id).filter(k=>!removed.includes(k));
  for(const k of next)if(!own.includes(k)&&!cleanLinks(state.articles[k].relatedPosts,state,k).includes(id))own.push(k);
  if(own.length)art.relatedPosts=own;else delete art.relatedPosts;
  for(const k of removed){const other=state.articles[k];if(!Array.isArray(other?.relatedPosts))continue;const rest=cleanLinks(other.relatedPosts,state,k).filter(v=>v!==id);if(rest.length)other.relatedPosts=rest;else delete other.relatedPosts;}
  return next;}
 function chain(state,id,g=graph(state)){if(!state?.articles?.[id]||!g.has(id))return [];const seen=new Set([id]),queue=[id];while(queue.length){for(const n of g.get(queue.shift())||[])if(!seen.has(n)){seen.add(n);queue.push(n);}}return byDate(state,seen);}
 function search(state,{query='',section='',from='',to='',label=''}={}){
  const words=plain(query).toLocaleLowerCase('ru').split(/\s+/).filter(Boolean),sections=section?Portal.descendants(state,section):null;
  return Portal.latest(state).filter(id=>{const a=state.articles[id],stamp=Number(a.createdAt),day=Number.isFinite(stamp)&&Number.isFinite(new Date(stamp).getTime())?Portal.tickerDay(stamp):'';
   if(sections&&!sections.has(Portal.sectionOf(state,{...a,id}))||label&&Portal.priority(a,state).id!==label||from&&(!day||day<from)||to&&(!day||day>to))return false;
   const text=plain([a.title,a.lead,...a.paragraphs||[]].join(' ')).toLocaleLowerCase('ru');return words.every(w=>text.includes(w));});
 }
 function profile(state,key){return {authored:Portal.latest(state).filter(id=>{const a=state.articles[id];return a.bylineMode==='named'&&a.suggestionAuthorId===key;})};}
 function matchesFollow(state,id,f,g=graph(state)){const a=state.articles[id];if(f.kind==='section')return Portal.descendants(state,f.target).has(Portal.sectionOf(state,{...a,id}));if(f.kind==='story')return chain(state,f.target,g).includes(id);return f.kind==='character'&&a.bylineMode==='named'&&a.suggestionAuthorId===f.target;}
 function personal(state,follows,limit=20){const list=Array.isArray(follows)?follows:[],g=graph(state);return Portal.latest(state).filter(id=>list.some(f=>matchesFollow(state,id,f,g))).slice(0,limit);}
 function preflight(a){const errors=[],warnings=[];if(!String(a?.title||'').trim())errors.push('Укажите заголовок.');if(!(a?.paragraphs||[]).some(p=>plain(p)))errors.push('Добавьте текст статьи.');
  if(!a?.bannerImage)warnings.push('Нет обложки.');if(!String(a?.lead||'').trim())warnings.push('Нет краткого вступления.');
  if(a?.issuePoll&&!a.pollDisabled){try{Portal.validatePoll(String(a.issuePoll.question||'').trim(),Portal.pollOptions(a.issuePoll));}catch(e){errors.push(e.message);}}
  const html=(a?.paragraphs||[]).join('');if((html.match(/class=["'][^"']*(?:hl-|text-(?:xl|2xl))/g)||[]).length>6)warnings.push('Много цветных или крупных фрагментов — проверьте читаемость.');
  return {errors,warnings};
 }
 function safeURL(value,base){try{const u=new URL(value,base);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href:'';}catch(_){return '';}}
 function videoEmbed(value){try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)return '';if(['youtube.com','www.youtube.com','m.youtube.com','youtu.be'].includes(u.hostname)){const id=u.hostname==='youtu.be'?u.pathname.slice(1):u.searchParams.get('v');if(/^[\w-]{11}$/.test(id||''))return 'https://www.youtube-nocookie.com/embed/'+id;}
  const match=u.hostname==='rutube.ru'&&u.pathname.match(/^\/video\/([a-f0-9]{32})\/?$/i);return match?'https://rutube.ru/play/embed/'+match[1]+'/':'';}catch(_){return '';}}
 return {plain,MAX_LINKS,cleanLinks,graph,links,chain,applyLinks,search,profile,personal,matchesFollow,preflight,safeURL,videoEmbed};
});
