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
    const result = new Map(defaults.map(s=>[s.id,{...s}]));
    for (const item of state.navItems || []) if (!['main','archive'].includes(item.id) && item.id) result.set(item.id,{...item});
    return [...result.values()];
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
    return match ? match[0] : 'society';
  }
  function latest(state, sectionId) {
    const articles=state.articles||{};
    const order=[...new Set([...(state.postOrder||[]),...Object.keys(articles)])].filter(id=>articles[id]);
    return order.map((id,index)=>({id,index,at:Number(articles[id].createdAt)||0}))
      .filter(item=>!sectionId||sectionOf(state,{...articles[item.id],id:item.id})===sectionId)
      .sort((a,b)=>b.at-a.at||a.index-b.index).map(item=>item.id);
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
  return {sections,sectionOf,latest,poll,results};
});
