/* Shared, deterministic portal/section/poll rules. No DOM or network. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VocPortal = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  'use strict';
  const defaults = [
    {id:'core-worlds',label:'ЦЕНТРАЛЬНЫЕ МИРЫ'}, {id:'society',label:'ОБЩЕСТВО'},
    {id:'army',label:'АРМИЯ'}, {id:'politics',label:'ПОЛИТИКА'}, {id:'holonet',label:'ГОЛОНЕТ'}
  ];
  function sections(state) {
    const result = new Map(state.sectionsVersion === 1 ? [] : defaults.map(s=>[s.id,{...s}]));
    for (const item of state.navItems || []) if (!['main','archive'].includes(item.id) && typeof item.id === 'string' && item.id) result.set(item.id,{...item});
    const list=[...result.values()].map(item=>({...item,parentId:item.parentId||''}));
    const index=new Map(list.map(item=>[item.id,item]));
    for (const item of list) {
      let parent=item.parentId;
      const seen=new Set([item.id]);
      while (parent) {
        if (!index.has(parent) || seen.has(parent)) {item.parentId='';break;}
        seen.add(parent);parent=index.get(parent).parentId;
      }
    }
    const ordered=[];
    function visit(parentId,depth) {
      for (const item of list) if (item.parentId===parentId) {
        ordered.push({...item,depth});visit(item.id,depth+1);
      }
    }
    visit('',0);
    return ordered;
  }
  function descendants(state,id) {
    const list=sections(state), ids=new Set([id]);
    let changed=true;
    while(changed) {changed=false;for(const item of list) if(ids.has(item.parentId)&&!ids.has(item.id)){ids.add(item.id);changed=true;}}
    return ids;
  }
  function saveSection(state,item) {
    const list=sections(state);
    const label=String(item.label||'').trim();
    if (!label || label.length>80) throw new Error('Название раздела: от 1 до 80 символов.');
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(item.id) || ['main','archive'].includes(item.id)) throw new Error('Некорректный ID раздела.');
    const parentId=item.parentId||'';
    if (parentId && !list.some(s=>s.id===parentId)) throw new Error('Родительский раздел не найден.');
    if (descendants(state,item.id).has(parentId)) throw new Error('Нельзя поместить раздел внутрь самого себя или своего подраздела.');
    if (list.some(s=>s.id!==item.id&&s.parentId===parentId&&s.label.toLowerCase()===label.toLowerCase())) throw new Error('Такое название уже есть на этом уровне.');
    const existing=list.find(s=>s.id===item.id);
    if(existing) Object.assign(existing,{label,parentId});else list.push({id:item.id,label,parentId,mode:'section'});
    state.sectionsVersion=1;
    state.navItems=[{id:'main',label:'ГЛАВНАЯ',mode:'featured'},...list.map(({depth,...s})=>s),{id:'archive',label:'АРХИВ',mode:'archive'}];
  }
  function removeSection(state,id,target) {
    const list=sections(state), removed=descendants(state,id);
    if (!list.some(s=>s.id===id)) throw new Error('Раздел не найден.');
    if (!list.some(s=>s.id===target)||removed.has(target)) throw new Error('Выберите другой раздел для переноса публикаций.');
    for(const [key,art] of Object.entries(state.articles||{})) if(removed.has(sectionOf(state,{...art,id:key}))) art.sectionId=target;
    state.sectionsVersion=1;
    state.navItems=[{id:'main',label:'ГЛАВНАЯ',mode:'featured'},...list.filter(s=>!removed.has(s.id)).map(({depth,...s})=>s),{id:'archive',label:'АРХИВ',mode:'archive'}];
  }
  function sectionOf(state, article) {
    const list=sections(state);
    if (list.some(s=>s.id===article.sectionId)) return article.sectionId;
    // Legacy sections pointed at a single article. Preserve that affiliation on migration.
    const legacy=list.find(s=>s.articleId===article.id);
    if (legacy) return legacy.id;
    const category=String(article.categoryLine||'').toLowerCase();
    const rules=[['army',/арми|клон|вар\b/],['politics',/полит|сенат/],['holonet',/голонет/],['core-worlds',/центральн/]];
    const match=rules.find(([id,re])=>list.some(s=>s.id===id)&&re.test(category));
    return match ? match[0] : list.some(s=>s.id==='society') ? 'society' : list[0]?.id || '';
  }
  function latest(state, sectionId) {
    const articles=state.articles||{};
    const order=[...new Set([...(state.postOrder||[]),...Object.keys(articles)])].filter(id=>articles[id]);
    const included=sectionId ? descendants(state,sectionId) : null;
    return order.map((id,index)=>({id,index,at:Number(articles[id].createdAt)||0}))
      .filter(item=>!included||included.has(sectionOf(state,{...articles[item.id],id:item.id})))
      .sort((a,b)=>b.at-a.at||a.index-b.index).map(item=>item.id);
  }
  const priorities=[
    {id:'urgent',label:'ГОРЯЧАЯ НОВОСТЬ',heading:'ГОРЯЧИЕ НОВОСТИ'},
    {id:'important',label:'В ЦЕНТРЕ ВНИМАНИЯ',heading:'В ЦЕНТРЕ ВНИМАНИЯ'},
    {id:'normal',label:'НОВОСТИ',heading:'ЛЕНТА СОБЫТИЙ'},
    {id:'bulletin',label:'СВОДКА РЕДАКЦИИ',heading:'СВОДКА РЕДАКЦИЙ'}
  ];
  function priority(article) {
    return priorities.find(p=>p.id===article?.newsPriority) || priorities[article?.aiGenerated ? 3 : 2];
  }
  function feed(state,sectionId,now=Date.now()) {
    const today=tickerDay(now),articles=state.articles||{};
    const rank=id=>{
      const article=articles[id],type=priority(article).id,stamp=Number(article.createdAt);
      if(type==='bulletin')return 3;
      const current=Number.isFinite(stamp)&&tickerDay(stamp)===today;
      return current&&type==='important'?0:current&&type==='urgent'?1:2;
    };
    // Stable chronology within each tier. Labels survive midnight; their advantage does not.
    const ordered=latest(state,sectionId),ranks=new Map(ordered.map(id=>[id,rank(id)]));
    return ordered.sort((a,b)=>ranks.get(a)-ranks.get(b));
  }
  // Same lead as the homepage, then only today's publications (site timezone).
  // The reader's selected article/section and saved issue tickers do not affect it.
  const tickerDayFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'});
  function tickerDay(now=Date.now()) {
    const parts=Object.fromEntries(tickerDayFormatter.formatToParts(new Date(now)).map(p=>[p.type,p.value]));
    return parts.year+'-'+parts.month+'-'+parts.day;
  }
  function tickerPosts(state,now=Date.now()) {
    const lead=feed(state,null,now)[0];
    if(!lead)return [];
    const today=tickerDay(now);
    return [lead,...latest(state).filter(id=>{
      if(id===lead)return false;
      const date=new Date(Number(state.articles[id].createdAt));
      return Number.isFinite(date.getTime())&&tickerDay(date.getTime())===today;
    })];
  }
  function tickerLines(state,now=Date.now()) {
    const custom=state.tickerItems;
    if(custom?.mode==='daily'&&custom.day===tickerDay(now)&&Array.isArray(custom.items)) {
      const items=custom.items.filter(s=>typeof s==='string'&&s.trim()).map(s=>s.trim());
      if(items.length)return items;
    }
    const posts=tickerPosts(state,now);
    if(posts.length)return posts.map(id=>state.articles[id].title||'Без заголовка');
    // Legacy messages are only a fallback when there are no publications.
    // Expired daily overrides must never reappear through an article's issueTicker.
    return Array.isArray(custom)?custom.filter(s=>typeof s==='string'&&s.trim()):[];
  }
  // Reader sidebar: one fresh headline, two related stories, then editorial bulletins.
  // Per-article selections are optional; legacy issueSidebar data is never mutated.
  function recommendations(state,currentId,now=Date.now()) {
    const articles=state.articles||{},current=articles[currentId];
    const config=current?.recommendations||{},used=new Set([currentId]);
    const ordered=latest(state),isBulletin=id=>priority(articles[id]).id==='bulletin';
    const available=id=>typeof id==='string'&&Boolean(articles[id])&&!used.has(id);
    const take=(ids,count)=>{
      const result=[];
      for(const id of ids)if(available(id)&&result.length<count){result.push(id);used.add(id);}
      return result;
    };
    const headlines=ordered.filter(id=>!isBulletin(id)&&['urgent','important'].includes(priority(articles[id]).id));
    const main=take([config.mainId,...headlines,...ordered.filter(id=>!isBulletin(id))].filter(id=>articles[id]&&!isBulletin(id)),1);
    const configured=Array.isArray(config.sectionIds)?config.sectionIds.filter(id=>sections(state).some(s=>s.id===id)):[];
    const topics=configured.length?configured:current?[sectionOf(state,current)]:[];
    const included=new Set(topics.flatMap(id=>[...descendants(state,id)]));
    const pinned=Array.isArray(config.relatedIds)?config.relatedIds.slice(0,2):[];
    // A bulletin spans several themes: show today's stories, not older bulletins
    // sharing its default section. Explicit editorial themes still narrow the list.
    const currentBulletin=Boolean(current&&isBulletin(currentId)),today=tickerDay(now);
    const eligible=id=>articles[id]&&!isBulletin(id)&&(!currentBulletin||(
      Number.isFinite(Number(articles[id].createdAt))&&articles[id].createdAt!=null&&
      tickerDay(Number(articles[id].createdAt))===today));
    const matching=ordered.filter(id=>eligible(id)&&included.has(sectionOf(state,articles[id])));
    const freshThemes=currentBulletin&&!configured.length?ordered.filter(eligible):[];
    const related=take([...pinned.filter(eligible),...matching,...freshThemes],2);
    const count=[0,1,2].includes(config.bulletinCount)?config.bulletinCount:2;
    const bulletins=current&&isBulletin(currentId)?[]:take(ordered.filter(isBulletin),count);
    return {main,related,bulletins};
  }
  function isLegacyAiNotice(article,text) {
    return article?.aiGenerated===true && String(text).trim()==='Вымышленная RP-новость. Подготовлено с помощью ИИ; это не сообщение о реальном событии.';
  }
  function displayArticle(article) {
    if(!article?.aiGenerated)return article;
    return {...article,
      badge:['RP · ИИ','РЕДАКЦИЯ · ИИ'].includes(article.badge)?'РЕДАКЦИЯ':article.badge,
      categoryLine:article.categoryLine==='ВЫМЫШЛЕННЫЕ СОБЫТИЯ ГОЛОНЕТА'?'НОВОСТИ ГАЛАКТИКИ':article.categoryLine,
      paragraphs:(article.paragraphs||[]).filter(p=>!isLegacyAiNotice(article,p))};
  }
  function poll(state, article) {
    if (!article) return null;
    const fallback=state.poll||{};
    return article.issuePoll || {...fallback,id:'poll-'+article.id,baseLeft:0,baseRight:0};
  }
  function results(votes, voter) {
    const values=Object.values(votes||{});
    const left=values.filter(x=>x==='left').length, right=values.filter(x=>x==='right').length;
    const total=left+right;
    const leftPct=total?Math.round(left/total*100):0;
    return {left,right,total,leftPct,rightPct:total?100-leftPct:0,mine:votes?.[voter]||null};
  }
  return {sectionFeed:(state,id)=>latest(state,id),recommendations,sections,descendants,saveSection,removeSection,sectionOf,latest,feed,priorities,priority,displayArticle,isLegacyAiNotice,tickerDay,tickerPosts,tickerLines,poll,results};
});
