const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {JSDOM}=require('jsdom');
const Model=require('../vendor/reader-model');
const me='11111111-1111-4111-8111-111111111111';
const flush=async()=>{for(let i=0;i<8;i++)await new Promise(setImmediate);};
const day=(d,h=12)=>Date.parse(`2026-12-0${d}T${String(h-3).padStart(2,'0')}:00:00Z`);
const state=()=>({sectionsVersion:1,navItems:[{id:'politics',label:'Политика'},{id:'senate',label:'Сенат',parentId:'politics'},{id:'army',label:'Армия'}],
 articles:{a:{title:'Сенат принял бюджет',lead:'Голосование',paragraphs:['<b>Бюджет</b> флота'],sectionId:'senate',createdAt:day(1),aiTopicId:'budget'},
  b:{title:'Флот на учениях',paragraphs:['Учения у Кореллии'],sectionId:'army',createdAt:day(2),newsPriority:'important',aiTopicId:'budget'},
  c:{title:'Бюджет: продолжение',paragraphs:['Вторая часть'],sectionId:'politics',createdAt:day(3),relatedPosts:['a','missing','c'],bylineMode:'named',suggestionAuthorId:me}},postOrder:['c','b','a']});

test('Reader model: archive search by words/section tree/label/CRS dates, storyline order, follows and preflight',()=>{
 const s=state();
 assert.deepEqual(Model.search(s,{query:'бюджет'}),['c','a']);
 assert.deepEqual(Model.search(s,{section:'politics'}),['c','a'],'parent section includes subsections');
 assert.deepEqual(Model.search(s,{label:'important'}),['b']);
 assert.deepEqual(Model.search(s,{from:'2026-12-02',to:'2026-12-02'}),['b']);
 assert.deepEqual(Model.search(s,{query:'b'}),[],'markup is not searchable text');
 assert.deepEqual(Model.chain(s,'c'),['a','c']);assert.deepEqual(Model.chain(s,'a'),['a','c'],'two-way');assert.deepEqual(Model.chain(s,'b'),[],'same AI topic no longer links');
 assert.deepEqual(Model.links(s,'a'),['c']);assert.deepEqual(Model.cleanLinks(['a','a','zz','c',3],s,'c'),['a']);
 const t={articles:{x:{createdAt:5,relatedPosts:['y']},y:{createdAt:1},z:{createdAt:3,relatedPosts:['y']},w:{createdAt:9}},postOrder:['w','x','z','y']};
 assert.deepEqual(Model.chain(t,'x'),['y','z','x'],'transitive storyline in release order');assert.deepEqual(Model.chain(t,'w'),[]);
 assert.deepEqual(Model.personal(t,[{kind:'story',target:'y'}]),['x','z','y']);
 assert.deepEqual(Model.personal(s,[{kind:'section',target:'politics'}]),['c','a']);
 assert.deepEqual(Model.personal(s,[{kind:'character',target:me}]),['c']);
 assert.deepEqual(Model.profile(s,me).authored,['c']);
 const bad=Model.preflight({title:'',paragraphs:[],issuePoll:{question:'Q',options:[{id:'left',label:'Да'},{id:'right',label:'да'}]}});
 assert.equal(bad.errors.length,3);assert.ok(Model.preflight({title:'T',paragraphs:['x'],lead:'l',bannerImage:'x'}).errors.length===0);
 assert.equal(Model.videoEmbed('https://youtu.be/dQw4w9WgXcQ'),'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
 assert.equal(Model.videoEmbed('https://rutube.ru/video/0123456789abcdef0123456789abcdef/'),'https://rutube.ru/play/embed/0123456789abcdef0123456789abcdef/');
 for(const url of ['javascript:alert(1)','http://youtu.be/dQw4w9WgXcQ','https://evil.test/watch?v=dQw4w9WgXcQ'])assert.equal(Model.videoEmbed(url),'');
 assert.equal(Model.safeURL('javascript:alert(1)'),'');
});

function page(){
 const dom=new JSDOM('<header><div class="voc-header-left"></div></header><article id="mainArticleCard"><div class="portal-article-nav"></div></article><select id="discussionTopicSelect"><option value="hub-1">Видео</option></select><section id="discussionsCard"></section>',{url:'https://voc.test/index.html?x=1#top',runScripts:'outside-only'}),w=dom.window;
 for(const f of ['vendor/portal-model.js','vendor/reader-model.js','vendor/editor-tools.js','vendor/reader-ui.js'])w.eval(fs.readFileSync(f,'utf8'));
 let user={key:me,characterId:me},article='c',opened=[],toasts=[],calls=[],copied='';const s=state();
 w.navigator.clipboard={writeText:async t=>{copied=t;}};w.confirm=()=>true;
 const client={async reader(action,data){calls.push({action,data});if(action==='hub')return {items:[{id:'e1',kind:'event',title:'<img src=x onerror=alert(1)>Обращение',body:'Условия',video_url:'https://www.youtube.com/watch?v=dQw4w9WgXcQ',topic_id:'hub-1',revision:1}]};
  if(action==='feed')return {since:new Date(day(1,13)).toISOString(),asOf:new Date(day(3,13)).toISOString(),newPosts:['b','c','gone'],follows:[{kind:'section',target:'politics'}],discussions:[{id:'m',topic:'hub-1',text:'Ответ',ts:1}]};
  if(action==='profile')return {events:[{title:'Обращение',joined_at:new Date(day(2)).toISOString(),active:true}]};return {ok:true};},
  async articleHistory(action,data){calls.push({action,data});if(action==='list')return {stateRevision:7,items:[{id:'5',created_at:new Date(day(1)).toISOString(),author:'Dofri',title:'Старый'}]};if(action==='get')return {article:{title:'Старый',paragraphs:['<script>x</script>было']}};return {ok:true};}};
 const ui=w.VocReaderUI.create({getClient:()=>client,getUser:()=>user,getState:()=>s,cloud:()=>true,getArticleId:()=>article,openArticle:id=>opened.push(id),canEdit:()=>true,isEditing:()=>false,toast:t=>toasts.push(t),onLogin:()=>toasts.push('login')});
 ui.mount();ui.update();
 return {w,d:w.document,ui,calls,opened,toasts,get copied(){return copied;},setUser(v){user=v;},setArticle(v){article=v;}};
}

test('Reader UI: share link, storyline navigation, while-away grouping, safe video events, follows, history restore with CAS',async()=>{
 const f=page();try{
  await f.ui.refresh();await flush();
  const tools=f.d.getElementById('readerArticleTools');assert.equal(tools.hidden,false);
  [...tools.querySelectorAll('button')].find(b=>b.textContent.includes('Скопировать ссылку')).click();await flush();
  assert.equal(f.copied,'https://voc.test/index.html?post=c');
  assert.match(tools.querySelector('.reader-story').textContent,/материал 2 из 2/);
  [...tools.querySelectorAll('button')].find(b=>b.textContent==='← Предыдущий').click();assert.deepEqual(f.opened,['a']);
  assert.match(tools.querySelector('.reader-story').textContent,/Связано с:Сенат принял бюджет/);
  [...tools.querySelectorAll('button')].find(b=>b.textContent.includes('Следить за сюжетом')).click();await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls.find(c=>c.action==='follow').data)),{kind:'story',target:'a',enabled:true});
  f.setArticle('b');f.ui.update();assert.equal(f.d.getElementById('readerArticleTools').querySelector('.reader-story'),null,'unlinked article: no storyline or story follow');
  assert.ok(![...f.d.querySelectorAll('#readerArticleTools button')].some(x=>/сюжет/i.test(x.textContent)));f.setArticle('c');f.ui.update();
  // while away: personal (followed politics) first, unknown ids dropped, replies listed
  assert.equal(f.d.querySelector('#whileAwayBtn [data-count]').textContent,'3');
  f.d.getElementById('whileAwayBtn').click();const dlg=f.d.querySelector('.reader-dialog');
  const lists=[...dlg.querySelectorAll('.reader-results')].map(l=>l.textContent);
  assert.match(lists[0],/продолжение/);assert.match(lists[1],/Флот/);assert.doesNotMatch(lists[1],/продолжение/);assert.match(lists[2],/Обращение · Ответ/);
  [...dlg.querySelectorAll('button')].find(b=>b.textContent==='Отметить всё просмотренным').click();await flush();
  assert.equal(f.calls.find(c=>c.action==='seen').data.through,new Date(day(3,13)).toISOString());
  // hub card: text only, video only via nocookie embed, join uses current character
  const hub=f.d.getElementById('readerHubCard');assert.equal(hub.hidden,false);assert.equal(hub.querySelector('img'),null);
  [...hub.querySelectorAll('button')].find(b=>b.textContent==='Подробнее').click();
  const frame=f.d.querySelector('.reader-dialog iframe');assert.equal(frame.src,'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  [...f.d.querySelectorAll('.reader-dialog button')].find(b=>b.textContent==='Участвовать').click();await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls.find(c=>c.action==='join').data)),{id:'e1',character:me});
  [...f.d.querySelectorAll('.reader-dialog button')].find(b=>b.textContent==='Обсудить').click();assert.equal(f.d.getElementById('discussionTopicSelect').value,'hub-1');
  // search opens results
  f.d.getElementById('archiveSearchBtn').click();const q=f.d.querySelector('.reader-search input');q.value='учения';f.d.querySelector('.reader-search').dispatchEvent(new f.w.Event('submit',{cancelable:true}));
  assert.match(f.d.querySelector('.reader-dialog [role=status]').textContent,/Найдено: 1/);
  // history: compare renders text only, restore sends expected revision
  await f.ui.openHistory('c');await flush();
  [...f.d.querySelectorAll('.reader-dialog button')].find(b=>b.textContent==='Сравнить').click();await flush();
  assert.equal(f.d.querySelector('.reader-compare script'),null);
  [...f.d.querySelectorAll('.reader-dialog button')].find(b=>b.textContent==='Восстановить эту версию').click();await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls.find(c=>c.action==='restore').data)),{post:'c',id:'5',expected:7});
  // profile participation and identity change discard private data
  const host=f.d.createElement('div');f.d.body.append(host);f.setUser({key:'22222222-2222-4222-8222-222222222222'});await f.ui.renderProfile(me,host);
  assert.match(host.textContent,/Участие в событиях редакции/);assert.match(host.textContent,/Следить за публикациями/);
  f.setUser(null);f.ui.identityChanged();assert.equal(f.d.getElementById('whileAwayBtn').hidden,true);
 }finally{f.w.close();}
});

test('Editor preview: no persistence, mobile toggle, sanitised rich text, blocking preflight on publish',async()=>{
 const dom=new JSDOM('<form id="f"><div><button id="pub" type="button">Опубликовать</button></div></form>',{url:'https://voc.test/ai.html',runScripts:'outside-only'}),w=dom.window;
 for(const f of ['vendor/portal-model.js','vendor/reader-model.js','vendor/editor-tools.js'])w.eval(fs.readFileSync(f,'utf8'));
 let article={title:'',paragraphs:[]},published=0;const d=w.document;d.getElementById('pub').addEventListener('click',()=>published++);
 w.VocEditorTools.mount({container:d.getElementById('f'),read:()=>article,publish:d.getElementById('pub')});
 d.getElementById('pub').click();assert.equal(published,0);assert.match(d.querySelector('.editor-preflight').textContent,/заголовок/);
 article={title:'Готово',lead:'Лид',bannerImage:'javascript:alert(1)',paragraphs:['<span class="hl-gold text-xl" onclick="x()">Золото</span><script>bad()</script><img src=x onerror=y>'],issuePoll:{question:'Как?',options:[{id:'left',label:'А'},{id:'right',label:'Б'}]}};
 d.querySelector('[data-editor-preview]').click();const preview=d.querySelector('.preview-article');
 assert.equal(preview.querySelector('script,img,[onclick]'),null);assert.equal(preview.querySelector('span').className,'hl-gold text-xl');
 assert.match(preview.textContent,/Как\?АБ/);
 [...d.querySelectorAll('.preview-dialog button')].find(b=>b.textContent==='Мобильный вид').click();assert.ok(preview.classList.contains('preview-mobile'));
 preview.closest('.reader-overlay').dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(d.querySelector('.preview-overlay'),null);
 d.getElementById('pub').click();assert.equal(published,1);
 w.close();
});

test('No new autosave or reader text-size settings were introduced by reader tools',()=>{
 for(const file of ['vendor/reader-ui.js','vendor/editor-tools.js','vendor/hub-editor.js','vendor/reader-model.js']){const src=fs.readFileSync(file,'utf8');
  assert.doesNotMatch(src,/localStorage|setInterval|autosave|font-size|fontSize/i,file);}
});

test('Editorial hub editor: editors only, explicit save with idempotent id/revision, archive, video preview limited to YouTube/RuTube',async()=>{
 const dom=new JSDOM('<div id="ws"></div>',{url:'https://voc.test/editorial.html',runScripts:'outside-only'}),w=dom.window,d=w.document;
 for(const f of ['vendor/portal-model.js','vendor/reader-model.js','vendor/hub-editor.js'])w.eval(fs.readFileSync(f,'utf8'));
 let edit=true;const calls=[],items=[];w.confirm=()=>true;
 const client={async reader(action,data){calls.push({action,data:JSON.parse(JSON.stringify(data||{}))});if(action==='hub')return {items};if(action==='hub_save')items.splice(0,items.length,{...data,video_url:data.video,revision:1});if(action==='hub_archive')items.length=0;return {ok:true};}};
 const hub=w.VocHubEditor.create({container:d.getElementById('ws'),getClient:()=>client,getUser:()=>({key:me}),canEdit:()=>edit});
 await hub.refresh();await flush();const box=d.getElementById('hubEditorBox');assert.equal(box.hidden,false);
 box.querySelector('[data-title]').value='Вопрос недели';box.querySelector('[data-video]').value='javascript:alert(1)';box.querySelector('form').dispatchEvent(new w.Event('submit',{cancelable:true}));await flush();
 assert.ok(!calls.some(c=>c.action==='hub_save'));assert.match(box.querySelector('[data-status]').textContent,/https/);
 box.querySelector('[data-kind]').value='event';box.querySelector('[data-video]').value='https://youtu.be/dQw4w9WgXcQ';box.querySelector('[data-preview]').click();
 assert.equal(box.querySelector('[data-video-preview] iframe').src,'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
 box.querySelector('form').dispatchEvent(new w.Event('submit',{cancelable:true}));await flush();
 const saved=calls.find(c=>c.action==='hub_save').data;assert.equal(saved.revision,0);assert.match(saved.id,/^[0-9a-f-]{36}$/);assert.equal(saved.kind,'event');
 assert.match(box.querySelector('[data-list]').textContent,/Вопрос недели/);
 [...box.querySelectorAll('[data-list] button')].find(b=>b.textContent==='Закрыть').click();await flush();
 assert.deepEqual(calls.find(c=>c.action==='hub_archive').data,{id:saved.id,revision:1});assert.match(box.querySelector('[data-status]').textContent,/закрыта/);
 edit=false;hub.identity();await flush();assert.equal(box.hidden,true);
 w.close();
});

test('Links: two-way edit from either side, picker search/select/remove, AI draft and proposal forms carry links',async()=>{
 const s=state();
 // From article a (link is stored on c): removing it edits c; adding b stores on a.
 assert.deepEqual(Model.applyLinks(s,'a',['b']),['b']);assert.equal(s.articles.c.relatedPosts,undefined);assert.deepEqual(s.articles.a.relatedPosts,['b']);
 assert.deepEqual(Model.chain(s,'b'),['a','b']);Model.applyLinks(s,'b',[]);assert.equal(s.articles.a.relatedPosts,undefined);assert.deepEqual(Model.chain(s,'a'),[]);
 const dom=new JSDOM('<form id="f"><div class="ai-actions"><button id="send" type="button">Отправить</button></div></form>',{url:'https://voc.test/suggest.html',runScripts:'outside-only'}),w=dom.window,d=w.document;
 for(const f of ['vendor/portal-model.js','vendor/reader-model.js','vendor/link-picker.js'])w.eval(fs.readFileSync(f,'utf8'));
 const site=state();let changed=null;
 const picker=w.VocLinkPicker.create({container:d.getElementById('f'),before:d.querySelector('.ai-actions'),getState:()=>site,exclude:()=>'c',onChange:v=>{changed=v;}});
 assert.equal(d.getElementById('f').firstElementChild,picker.element,'placed before the action buttons');
 d.querySelector('[data-link-picker]').click();let dlg=d.querySelector('.link-picker');
 assert.ok(!dlg.querySelector('[data-post="c"]'),'cannot link to itself');
 const q=dlg.querySelector('input[type=search]');q.value='учения';q.dispatchEvent(new w.Event('input'));
 assert.deepEqual([...dlg.querySelectorAll('[data-post]')].map(x=>x.dataset.post),['b']);
 dlg.querySelector('[data-post="b"]').click();q.value='';q.dispatchEvent(new w.Event('input'));dlg.querySelector('[data-post="a"]').click();
 [...dlg.querySelectorAll('button')].find(b=>b.textContent==='Готово').click();
 assert.deepEqual([...picker.get()],['a','b'],'release order');assert.deepEqual([...changed],['a','b']);assert.equal(d.querySelector('.link-picker'),null);
 assert.match(d.querySelector('[data-link-picker]').textContent,/Связано с публикациями: 2/);
 d.querySelector('.link-picker-remove').click();assert.deepEqual([...picker.get()],['b']);
 picker.disable(true);assert.equal(d.querySelector('.link-picker-remove'),null);assert.equal(d.querySelector('[data-link-picker]').hidden,true);
 // Draft editor round-trips links inside the saved presentation.
 const ed=new JSDOM('<div id="h"></div><textarea id="src"></textarea>',{runScripts:'outside-only'});ed.window.VocImageTools={read:async()=>''};ed.window.eval(fs.readFileSync('vendor/draft-editor.js','utf8'));
 const editor=ed.window.VocDraftEditor.create({host:ed.window.document.getElementById('h'),source:ed.window.document.getElementById('src'),getSections:()=>[{id:'army',label:'Армия'}]});
 editor.load({paragraphs:['Текст']},{sectionId:'army',relatedPosts:['a']},[{id:'army',label:'Армия'}],'assistant');
 assert.deepEqual([...editor.related()],['a']);editor.setRelated(['a','b','a']);assert.deepEqual(JSON.parse(JSON.stringify(editor.value().relatedPosts)),['a','b']);
 editor.setRelated([]);assert.equal(editor.value().relatedPosts,undefined);
 w.close();ed.window.close();
});
