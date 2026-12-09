const {test}=require('node:test');const assert=require('node:assert/strict');const Portal=require('../vendor/portal-model');
const at=value=>Date.parse(value),art=(type,time)=>({newsPriority:type,createdAt:at(time),sectionId:'army'});
function state(){return {navItems:[{id:'army'}],postOrder:['focus','hot','normal','bulletin'],articles:{focus:art('important','2026-12-04T18:00:00Z'),hot:art('urgent','2026-12-04T19:00:00Z'),normal:art('normal','2026-12-04T20:00:00Z'),bulletin:art('bulletin','2026-12-04T20:30:00Z')}};}
test('Homepage today: focus beats newer hot and ordinary stories; newest within a label wins',()=>{
 const s=state(),now=at('2026-12-04T20:59:59Z');assert.deepEqual(Portal.feed(s,null,now),['focus','hot','normal','bulletin']);
 s.articles.newHot=art('urgent','2026-12-04T20:50:00Z');assert.equal(Portal.feed(s,null,now)[0],'focus');assert.equal(Portal.feed(s,null,now)[1],'newHot');
 s.articles.newFocus=art('important','2026-12-04T20:40:00Z');assert.equal(Portal.feed(s,null,now)[0],'newFocus');
});
test('Homepage expiry is exactly CRS midnight, not 24 hours after publication; no mutation or deletion',()=>{
 const s=state();s.articles.focus.createdAt=at('2026-12-04T20:59:58Z');s.articles.normal.createdAt=at('2026-12-04T20:59:59Z');const before=JSON.stringify(s);
 assert.equal(Portal.feed(s,null,at('2026-12-04T20:59:59Z'))[0],'focus');assert.equal(Portal.feed(s,null,at('2026-12-04T21:00:00Z'))[0],'normal');assert.equal(JSON.stringify(s),before);
 assert.equal(s.articles.focus.newsPriority,'important');assert.equal(s.articles.hot.newsPriority,'urgent');assert.equal(Object.keys(s.articles).length,4);
});
test('New CRS day: ordinary news beats yesterday focus/hot, and a new hot beats both expired labels',()=>{
 const s=state(),now=at('2026-12-04T21:01:00Z');s.articles.newNormal=art('normal','2026-12-04T21:00:01Z');assert.equal(Portal.feed(s,null,now)[0],'newNormal');
 s.articles.newHot=art('urgent','2026-12-04T21:00:00Z');assert.equal(Portal.feed(s,null,now)[0],'newHot');
 s.articles.newFocus=art('important','2026-12-04T21:00:00Z');assert.equal(Portal.feed(s,null,now)[0],'newFocus');
});
test('With no new posts after midnight, latest ordinary story can remain lead; sections stay strictly chronological',()=>{
 const s=state(),after=at('2026-12-04T21:00:00Z');assert.equal(Portal.feed(s,null,after)[0],'normal');
 assert.deepEqual(Portal.sectionFeed(s,'army'),['bulletin','normal','hot','focus']);
 const expectedLead=Portal.feed(s,null,after)[0];assert.equal(Portal.tickerPosts(s,after)[0],expectedLead);
});
