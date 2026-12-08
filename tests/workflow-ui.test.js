const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {JSDOM}=require('jsdom');
const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const flush=async()=>{for(let i=0;i<8;i++)await new Promise(setImmediate);};
function ui(){
 const dom=new JSDOM('<header><div class="voc-header-right"></div></header><main><button id="profileNotificationsBtn">Уведомления</button><div id="profileNotificationsHost"></div></main>',{url:'https://site.test/',runScripts:'outside-only'}),w=dom.window;
 let user={key:id,accessRole:'editor'},state={},release,hold=false,deleted=false,deleteFailure=false;const calls=[];
 w.confirm=()=>true;w.VocAccess=require('../vendor/access-model');w.eval(fs.readFileSync('vendor/workflow-ui.js','utf8'));
 const client={async editorial(action,data){calls.push({action,data});if(hold)await new Promise(r=>{release=r;});if(action==='notification_delete'){if(deleteFailure)throw Error('Установите notification-delete.sql');deleted=true;return {ok:true};}if(deleted)return {unread:0,items:[]};return {unread:2,items:[{id:other,suggestion_id:id,kind:'returned',title:'<img src=x onerror=alert(1)>',read_at:null}]};}};
 const controller=w.VocWorkflowUI.create({getClient:()=>client,getUser:()=>user,getState:()=>state});
 return {w,d:w.document,controller,calls,user(value){user=value;controller.update();},state(value){state=value;controller.update();},failDelete(){deleteFailure=true;},hold(){hold=true;},release(){hold=false;release();},close(){controller.destroy();w.close();}};
}
test('Workflow bell: safe previews, account/role changes discard stale private responses, guests get a login link',async()=>{
 const f=ui();try{
  await flush();assert.equal(f.d.querySelector('.notification-count').textContent,'2');assert.equal(f.d.getElementById('editorialDashboardLink').hidden,false);
  f.d.getElementById('notificationBell').click();await flush();const link=f.d.querySelector('.notification-item');assert.ok(link.href.endsWith('suggest.html?proposal='+id));assert.equal(link.querySelector('img'),null);assert.match(link.textContent,/на доработку/);
  f.hold();const pending=f.controller.refresh();await flush();f.user(null);f.release();await pending;assert.equal(f.d.querySelectorAll('.notification-item').length,0);assert.equal(f.d.querySelector('.notification-count').hidden,true);assert.equal(f.d.getElementById('editorialDashboardLink').hidden,true);
  f.d.getElementById('notificationBell').click();assert.equal(f.d.querySelector('.notification-list a').getAttribute('href'),'index.html?join=1');
  f.user({key:other,accessRole:'member'});assert.equal(f.d.getElementById('editorialDashboardLink').hidden,true);await flush();
 }finally{f.close();}
});
test('Workflow announcement: text-only rendering, independent of article/ticker, live automatic expiration and incoming removal',async()=>{
 const f=ui();try{
  f.state({announcement:{title:'<script>Hi</script>',text:'Первая строка\nВторая',expiresAt:Date.now()+120}});
  assert.equal(f.d.getElementById('pinnedAnnouncement').hidden,false);assert.equal(f.d.querySelector('#pinnedAnnouncement script'),null);assert.match(f.d.querySelector('#pinnedAnnouncement strong').textContent,/<script>/);
  await new Promise(r=>setTimeout(r,150));assert.equal(f.d.getElementById('pinnedAnnouncement').hidden,true);
  f.state({announcement:{title:'Новый выпуск',text:'Читайте',expiresAt:Date.now()+86400000}});assert.equal(f.d.getElementById('pinnedAnnouncement').hidden,false);f.state({});assert.equal(f.d.getElementById('pinnedAnnouncement').hidden,true);
 }finally{f.close();}
});
async function newsroom(role='editor'){
 const dom=new JSDOM(fs.readFileSync('editorial.html','utf8'),{url:'https://site.test/editorial.html',runScripts:'outside-only'}),w=dom.window;let hooks,fail=false;const calls=[];
 const model={counts:{pending:2,ready:1},proposals:[{id,title:'<img src=x>',status:'pending',author_name:'Автор',byline_mode:'editorial'}],ai:[{id,kind:'rp',status:'draft',target_date:'2026-12-05',title:'RP-выпуск'}],aiAvailable:true,aiConfig:{enabled:true,autoPublish:false,lastError:'AI_PROVIDER_TIMEOUT',used:2,dailyLimit:20},announcement:null};
 w.VOC_SYNC_CONFIG={supabase:{url:'https://project.supabase.co',publishableKey:'public'}};w.VocAccess=require('../vendor/access-model');w.confirm=()=>true;
 w.VocCloudSync=(_config,h)=>(hooks=h,{async start(){h.snapshot({state:{}});h.user(role?{key:id,username:'Сотрудник',accessRole:role}:null);},async sync(){},async editorial(action,data){calls.push({action,data});if(action==='dashboard')return structuredClone(model);if(fail)throw Error('ANNOUNCEMENT_CONFLICT: текст оставлен в форме');return {title:data.title,text:data.text,expiresAt:data.expiresAt,revision:1};}});
 w.eval(fs.readFileSync('editorial-page.js','utf8'));await flush();return {w,d:w.document,calls,model,hooks:()=>hooks,fail(){fail=true;},close(){w.close();}};
}
test('Editorial dashboard UI: staff queue, private AI role boundaries, safe strings and stale identity clearing',async()=>{
 const guest=await newsroom(null);try{assert.equal(guest.d.getElementById('editorialLocked').hidden,false);assert.equal(guest.calls.length,0);}finally{guest.close();}
 const mod=await newsroom('moderator');try{assert.equal(mod.d.getElementById('editorialAiBox').hidden,true);assert.equal(mod.d.getElementById('announcementBox').hidden,true);assert.equal(mod.d.querySelector('#editorialProposals img'),null);assert.ok(mod.d.querySelector('#editorialProposals a').href.includes('scope=all&proposal='));}finally{mod.close();}
 const f=await newsroom();try{
  assert.equal(f.d.getElementById('editorialAiBox').hidden,false);assert.match(f.d.getElementById('editorialAiError').textContent,/ИИ не успел/);assert.match(f.d.getElementById('editorialAiItems').textContent,/RP-выпуск/);
  f.hooks().user({key:other,username:'Другой',accessRole:'member'});assert.equal(f.d.getElementById('editorialWorkspace').hidden,true);assert.equal(f.d.getElementById('editorialProposals').children.length,0);assert.equal(f.d.getElementById('editorialAiItems').children.length,0);
 }finally{f.close();}
});
test('Editorial announcement UI: dirty text survives dashboard refresh/conflicts; request retries reuse UUID and revision',async()=>{
 const f=await newsroom();try{
  const title=f.d.getElementById('announcementTitle');title.value='Набор в редакцию';f.d.getElementById('announcementText').value='Ждём вас';title.dispatchEvent(new f.w.Event('input',{bubbles:true}));
  f.d.getElementById('editorialRefresh').click();await flush();assert.equal(title.value,'Набор в редакцию');
  f.fail();for(let n=0;n<2;n++){f.d.getElementById('announcementForm').dispatchEvent(new f.w.Event('submit',{bubbles:true,cancelable:true}));await flush();}
  const requests=f.calls.filter(c=>c.action==='announcement_save');assert.equal(requests.length,2);assert.equal(requests[0].data.requestId,requests[1].data.requestId);assert.equal(requests[0].data.revision,0);assert.equal(title.value,'Набор в редакцию');assert.match(f.d.getElementById('announcementStatus').textContent,/CONFLICT/);
 }finally{f.close();}
});
test('Workflow assets use one build and generated upgrade is atomic/additive with no AI or role mutations',()=>{
 const build=JSON.parse(fs.readFileSync('build.json')).build;
 for(const name of ['index','ai','suggest','editorial']){const html=fs.readFileSync(name+'.html','utf8');assert.ok(html.includes('data-build="'+build+'"'));assert.ok(html.includes('vendor/workflow-ui.js?v='+build));assert.ok(html.includes('workflow.css?v='+build));for(const match of html.matchAll(/(?:src|href)="([^"?]+\.(?:css|js))\?v=([^"]+)"/g))assert.equal(match[2],build);}
 const sql=fs.readFileSync('cloud/editorial-workflow.sql','utf8').replace(/^--.*$/gm,'');assert.match(sql,/begin;/);assert.match(sql,/commit;/);assert.ok(!/(?:update|delete from|insert into|alter table)\s+(?:public\.voc_profiles|voc_private\.ai_|cron\.)/i.test(sql));assert.match(sql,/revoke all on voc_private.editorial_notifications/);assert.ok(!/scheduler_token/.test(sql));
});

test('Notifications in own profile: delete one or all updates list/bell; cancel never sends mutation',async()=>{
 for(const all of [false,true]){
  const f=ui();try{
   await flush();f.d.getElementById('profileNotificationsBtn').click();await flush();assert.equal(f.d.getElementById('notificationPanel').parentElement.id,'profileNotificationsHost');assert.ok(f.d.getElementById('notificationPanel').classList.contains('notification-panel-inline'));
   if(all){f.w.confirm=()=>false;f.d.getElementById('notificationDeleteAll').click();await flush();assert.ok(!f.calls.some(c=>c.action==='notification_delete'));f.w.confirm=()=>true;}
   (all?f.d.getElementById('notificationDeleteAll'):f.d.querySelector('.notification-delete')).click();await flush();
   const mutation=f.calls.find(c=>c.action==='notification_delete');assert.deepEqual(JSON.parse(JSON.stringify(mutation.data)),all?{all:true}:{id:other});assert.equal(f.d.querySelectorAll('.notification-card').length,0);assert.equal(f.d.querySelector('.notification-count').hidden,true);
   f.d.getElementById('notificationBell').click();assert.equal(f.d.getElementById('notificationPanel').parentElement,f.d.body);
  }finally{f.close();}
 }
});
test('Notification delete failure preserves list and install guidance; account change during deletion does not leak old list or leave disabled controls',async()=>{
 const f=ui();try{
  await flush();f.d.getElementById('notificationBell').click();await flush();f.failDelete();f.d.querySelector('.notification-delete').click();await flush();assert.equal(f.d.querySelectorAll('.notification-card').length,1);assert.match(f.d.querySelector('#notificationPanel [role=status]').textContent,/notification-delete.sql/);assert.equal(f.d.getElementById('notificationDeleteAll').disabled,false);
 }finally{f.close();}
 const g=ui();try{
  await flush();g.d.getElementById('profileNotificationsBtn').click();await flush();g.hold();g.d.querySelector('.notification-delete').click();await flush();g.user(null);g.release();await flush();assert.equal(g.d.querySelectorAll('.notification-card').length,0);assert.equal(g.d.getElementById('notificationPanel').hidden,true);assert.equal(g.d.getElementById('notificationDeleteAll').disabled,false);
 }finally{g.close();}
});

test('Editorial dashboard: publication totals use live site articles, not proposal counters; dates, links, pagination and safe text',async()=>{
 const f=await newsroom();try{
  const articles={};for(let i=0;i<23;i++)articles['story-'+i]={title:i===22?'<img src=x onerror=alert(1)>':'Статья '+i,createdAt:Date.now()-i*1000};
  f.hooks().snapshot({state:{articles}});
  assert.equal(f.d.querySelector('[data-editorial-count="site"] strong').textContent,'23');
  assert.equal(f.d.querySelector('[data-editorial-count="today"] strong').textContent,'23');
  assert.equal(f.d.querySelectorAll('#editorialPublications a').length,20);assert.equal(f.d.getElementById('editorialMorePublications').hidden,false);
  assert.match(f.d.getElementById('editorialCounts').textContent,/Заявки: опубликовано/);
  assert.equal(f.d.querySelector('#editorialPublications a').getAttribute('href'),'index.html?post=story-0');
  const time=f.d.querySelector('#editorialPublications time');assert.match(time.textContent,/Опубликовано: .*МСК/);assert.equal(Date.parse(time.dateTime),articles['story-0'].createdAt);
  f.d.getElementById('editorialMorePublications').click();assert.equal(f.d.querySelectorAll('#editorialPublications a').length,23);assert.equal(f.d.getElementById('editorialMorePublications').hidden,true);assert.equal(f.d.querySelector('#editorialPublications img'),null);
  f.hooks().snapshot({state:{articles:{'old-post':{title:'Без даты'}}}});assert.equal(f.d.querySelector('[data-editorial-count="site"] strong').textContent,'1');assert.equal(f.d.querySelector('[data-editorial-count="today"] strong').textContent,'0');assert.match(f.d.querySelector('#editorialPublications time').textContent,/не указана/);
  assert.ok(!f.calls.some(c=>/publish|seed|settings|batch/.test(c.action)));
  f.hooks().user(null);assert.equal(f.d.getElementById('editorialPublications').children.length,0);assert.equal(f.d.getElementById('editorialOverview').children.length,0);
 }finally{f.close();}
});
test('Editorial dashboard: published today follows Moscow midnight, independent of target dates and proposal counts',async()=>{
 const f=await newsroom();try{
  const now=Date.parse('2026-12-04T21:01:00Z');f.w.Date.now=()=>now;
  // Constructors also need a fixed clock for the dashboard’s current-day comparison.
  const NativeDate=f.w.Date;f.w.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
  f.hooks().snapshot({state:{articles:{yesterday:{title:'Вчера',createdAt:Date.parse('2026-12-04T20:59:59Z')},today:{title:'Сегодня',createdAt:Date.parse('2026-12-04T21:00:00Z')},future:{title:'Завтра',createdAt:Date.parse('2026-12-05T21:00:00Z')}}}});
  assert.equal(f.d.querySelector('[data-editorial-count="site"] strong').textContent,'3');assert.equal(f.d.querySelector('[data-editorial-count="today"] strong').textContent,'1');
  assert.match(f.d.querySelectorAll('#editorialPublications time')[1].textContent,/05\.12\.2026/);
 }finally{f.close();}
});
