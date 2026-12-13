const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const photo='data:image/jpeg;base64,YQ==';
function fixture(){
 const dom=new JSDOM('<textarea id="source"></textarea><div id="host"></div>',{runScripts:'outside-only'}),w=dom.window,errors=[];
 w.VocImageTools={read:async()=>photo};w.eval(fs.readFileSync('vendor/draft-editor.js','utf8'));
 const source=w.document.getElementById('source'),host=w.document.getElementById('host');
 const editor=w.VocDraftEditor.create({host,source,getSections:()=>[{id:'army',label:'Армия'},{id:'politics',label:'Политика'}],onError:e=>errors.push(e)});
 editor.load({paragraphs:['Первый абзац.','Второй абзац.']},{sectionId:'politics'});
 return {dom,w,source,host,editor,errors,close:()=>w.close()};
}
const clean=value=>JSON.parse(JSON.stringify(value));
test('Visual draft editor: structured safe formatting, text changes, section and no arbitrary HTML',()=>{
 const f=fixture();try{
  const {w,host,editor,source}=f,p=host.querySelector('[data-rich-paragraph]');
  const range=w.document.createRange();range.setStart(p.firstChild,0);range.setEnd(p.firstChild,6);w.getSelection().addRange(range);
  host.querySelector('[data-format="bold"]').click();assert.deepEqual(clean(editor.value().richParagraphs[0]),[{text:'Первый',bold:true},{text:' абзац.'}]);
  host.querySelector('[data-draft-section]').value='army';assert.equal(editor.value().sectionId,'army');
  source.value='Новый текст <img src=x onerror=bad>';source.dispatchEvent(new w.Event('input'));
  assert.equal(host.querySelector('img'),null);assert.equal(editor.value().richParagraphs[0][0].text,source.value);
  editor.waiting();assert.throws(()=>editor.value(),/Дождитесь/);assert.ok(host.querySelector('[data-format]').disabled);
 }finally{f.close();}
});
test('Visual draft editor: photos/captions/layout, compression result and photo deletion are retained in presentation',async()=>{
 const f=fixture();try{
  const {w,host,editor}=f,input=host.querySelector('[data-photo-kind="inline"]');Object.defineProperty(input,'files',{value:[new w.File(['data'],'photo.png',{type:'image/png'})]});
  input.dispatchEvent(new w.Event('change'));await new Promise(setImmediate);
  const caption=host.querySelector('[aria-label="Подпись к фото"]');caption.value='Командование операции';caption.dispatchEvent(new w.Event('input'));
  const layout=host.querySelector('[aria-label="Расположение фото"]');layout.value='side';layout.dispatchEvent(new w.Event('change'));
  assert.deepEqual(clean(editor.value().inlineImages),[{url:photo,caption:'Командование операции',layout:'side',width:100}]);
  host.querySelector('.draft-photo-card button').click();assert.equal(editor.value().inlineImages.length,0);
 }finally{f.close();}
});
test('Image tool: unsafe formats and oversized input are rejected before reading a file',async()=>{
 const dom=new JSDOM('',{runScripts:'outside-only'});try{
  dom.window.eval(fs.readFileSync('vendor/image-tools.js','utf8'));
  await assert.rejects(dom.window.VocImageTools.read({type:'image/svg+xml',size:20}),/JPEG/);
  await assert.rejects(dom.window.VocImageTools.read({type:'image/jpeg',size:26*1024*1024}),/25 МБ/);
 }finally{dom.window.close();}
});

async function fullFixture({saveFails=false,legacyPhotoLimit=false,photoFailure=false,kind='assistant',formattingVersion=2}={}){
 const dom=new JSDOM(fs.readFileSync('ai.html','utf8'),{url:'https://site.test/ai.html',runScripts:'outside-only'}),w=dom.window,calls=[];
 let item={id:'31111111-1111-4111-8111-111111111111',kind,target_date:kind==='rp'?'2026-12-05':null,owner_id:'11111111-1111-4111-8111-111111111111',generation_mode:'topic',revision:2,status:'draft',notes:'Тема редактора',body:{topicId:'preserved-topic',title:'Матч на Чандриле',lead:'Команда победила в товарищеской встрече.',paragraphs:['Первый абзац.'],planet:'Чандрила',tags:'спорт'},presentation:{sectionId:'army',bannerImage:photo}};
 w.TextEncoder=TextEncoder;w.VocAccess=require('../vendor/access-model');w.VOC_SYNC_CONFIG={supabase:{url:'https://project.supabase.co',publishableKey:'public'}};w.AbortSignal=AbortSignal;w.confirm=()=>true;w.HTMLElement.prototype.scrollIntoView=function(){};
 if(legacyPhotoLimit)item.presentation.bannerImage='data:image/jpeg;base64,'+'YWFh'.repeat(22000);
 w.VocCloudSync=(_c,h)=>({accessToken:async()=> 'owner-token-valid',start:async()=>{h.snapshot({state:{navItems:[{id:'army',label:'Армия'},{id:'politics',label:'Политика'}],articles:{p1:{title:'Начало сюжета',paragraphs:['x'],createdAt:1}},postOrder:['p1']}});h.user({key:'11111111-1111-4111-8111-111111111111',username:'Owner',accessRole:'owner'});},sync:async()=>{},publications:async(action,data)=>{calls.push({url:'voc_publications',data:{p_action:action,p_data:data}});return {id:data.requestId,status:'pending',publish_at:data.publishAt};}});
 w.VocImageTools={read:async()=>photo};w.eval(fs.readFileSync('vendor/draft-editor.js','utf8'));
 w.fetch=async(url,opts)=>{
  const data=JSON.parse(opts.body);calls.push({url:String(url),data});
  if(data.action==='status')return Response.json({configured:true});
  if(String(url).endsWith('/voc_ai_draft')){
   if(data.p_action==='version')return Response.json({version:formattingVersion});
   if(data.p_action==='get')return Response.json(item);
   if(data.p_action==='delete'){item=null;return Response.json({ok:true});}
   if(data.p_action==='save'){
    if(saveFails)return Response.json({message:'AI_REVISION_CONFLICT'},{status:409});
    if(legacyPhotoLimit&&item.body.title!==data.p_data.body.title&&Buffer.byteLength(JSON.stringify(data.p_data))>40000)return Response.json({code:'P0001',message:'AI_INPUT_TOO_LARGE'},{status:400});
    if(photoFailure&&item.body.title===data.p_data.body.title)return Response.json({message:'AI_REVISION_CONFLICT'},{status:409});
    assert.equal(data.p_data.revision,item.revision);item={...item,body:data.p_data.body,presentation:data.p_data.presentation,revision:item.revision+1};return Response.json({ok:true});
   }
  }
  if(data.p_action==='save'){assert.equal(data.p_data.presentation,undefined);assert.ok(Buffer.byteLength(JSON.stringify(data.p_data))<40000);assert.equal(data.p_data.revision,item.revision);item={...item,body:data.p_data.body,notes:data.p_data.notes,revision:item.revision+1};return Response.json({ok:true});}
  if(data.p_action==='publish'){assert.equal(data.p_data.revision,item.revision);item={...item,status:'published',post_id:'ai-post',revision:item.revision+1};return Response.json({ok:true,result:'ai-post'});}
  if(data.p_action==='list')return Response.json({items:item?[{...item,revision:1,body:{...item.body,title:'Старая версия из списка'},presentation:undefined}]:[],media:[],today:'2026-12-04',config:{draftEditorVersion:1,enabled:false,autoPublish:false}});
  throw Error('Unexpected '+url);
 };
 for(const file of ['vendor/portal-model.js','vendor/reader-model.js','vendor/editor-tools.js','vendor/link-picker.js'])w.eval(fs.readFileSync(file,'utf8'));
 w.eval(fs.readFileSync('vendor/publication-time.js','utf8'));
 w.eval(fs.readFileSync('ai-page.js','utf8'));const flush=async()=>{for(let n=0;n<12;n++)await new Promise(setImmediate);};await flush();
 return {w,d:w.document,calls,flush,close:()=>w.close()};
}
test('AI page integration: fetched private presentation, selected section and typed text are saved before publication',async()=>{
 const f=await fullFixture();try{
  [...f.d.querySelectorAll('#aiAssistantList button')].find(b=>b.textContent==='Открыть материал').click();await f.flush();
  assert.equal(f.d.getElementById('aiTitle').value,'Матч на Чандриле');
  assert.match(f.d.getElementById('aiDraftMeta').textContent,/версия 2/);
  assert.equal(f.d.querySelector('[data-draft-section]').value,'army');assert.equal(f.d.querySelector('.draft-photo-card img').getAttribute('src'),photo);
  f.d.getElementById('aiTitle').value='Изменённый заголовок';f.d.querySelector('[data-draft-section]').value='politics';
  f.d.getElementById('aiPublish').click();await f.flush();
  const save=f.calls.find(c=>c.data.p_action==='save');assert.equal(save.data.p_data.body.title,'Изменённый заголовок');assert.equal(save.data.p_data.body.topicId,'preserved-topic');assert.equal(save.data.p_data.presentation.sectionId,'politics');assert.equal(save.data.p_data.presentation.bannerImage,photo);
  assert.equal(f.calls.filter(c=>c.data.p_action==='publish').length,1);assert.ok(f.calls.indexOf(save)<f.calls.findIndex(c=>c.data.p_action==='publish'));
 }finally{f.close();}
});
test('AI page integration: save conflict prevents publication and draft deletion disappears only after server acknowledgement',async()=>{
 const f=await fullFixture({saveFails:true});try{
  [...f.d.querySelectorAll('#aiAssistantList button')].find(b=>b.textContent==='Открыть материал').click();await f.flush();
  f.d.getElementById('aiPublish').click();await f.flush();assert.equal(f.calls.filter(c=>c.data.p_action==='publish').length,0);
  assert.match(f.d.getElementById('aiStatus').textContent,/изменён другим редактором/);
  f.d.getElementById('aiDeleteDraft').click();await f.flush();assert.equal(f.calls.filter(c=>c.data.p_action==='delete').length,1);assert.equal(f.d.getElementById('aiDraftEditor').hidden,true);assert.equal(f.d.querySelectorAll('#aiAssistantList .ai-day').length,0);
 }finally{f.close();}
});

test('AI page legacy SQL: size rejection with changed text and large photo safely saves text separately, then publishes full photo',async()=>{
 const f=await fullFixture({legacyPhotoLimit:true});try{
  [...f.d.querySelectorAll('#aiAssistantList button')].find(b=>b.textContent==='Открыть материал').click();await f.flush();
  f.d.getElementById('aiTitle').value='Открытие новой медицинской станции';f.d.getElementById('aiPublish').click();await f.flush();
  const writes=f.calls.filter(c=>c.data.p_action==='save');assert.equal(writes.length,3);
  assert.ok(writes[0].url.endsWith('/voc_ai_draft'));assert.ok(writes[1].url.endsWith('/voc_ai'));assert.ok(writes[2].url.endsWith('/voc_ai_draft'));
  assert.equal(writes[2].data.p_data.revision,writes[1].data.p_data.revision+1);assert.equal(writes[1].data.p_data.presentation,undefined);
  assert.ok(writes[2].data.p_data.presentation.bannerImage.length>40000);assert.equal(writes[2].data.p_data.body.title,'Открытие новой медицинской станции');
  assert.equal(f.calls.filter(c=>c.data.p_action==='publish').length,1);assert.match(f.d.getElementById('aiStatus').textContent,/Материал опубликован/);
 }finally{f.close();}
});
test('AI page legacy SQL: photo save conflict after text-only save never publishes and preserves form for retry',async()=>{
 const f=await fullFixture({legacyPhotoLimit:true,photoFailure:true});try{
  [...f.d.querySelectorAll('#aiAssistantList button')].find(b=>b.textContent==='Открыть материал').click();await f.flush();
  f.d.getElementById('aiTitle').value='Открытие новой медицинской станции';f.d.getElementById('aiPublish').click();await f.flush();
  assert.equal(f.calls.filter(c=>c.data.p_action==='publish').length,0);assert.match(f.d.getElementById('aiStatus').textContent,/Текст сохранён, но фото и оформление не подтверждены/);
  assert.equal(f.d.getElementById('aiTitle').value,'Открытие новой медицинской станции');assert.ok(f.d.querySelector('.draft-photo-card img').getAttribute('src').length>40000);
 }finally{f.close();}
});

test('AI draft schedule: assistant and RP save selected text/presentation and use latest revision, never publish immediately',async()=>{
 for(const kind of ['assistant','rp']){const f=await fullFixture({kind});try{
  [...f.d.querySelectorAll(kind==='rp'?'#aiCalendar button':'#aiAssistantList button')].find(b=>b.textContent==='Открыть материал').click();await f.flush();
  f.d.getElementById('aiTitle').value='Запланированная версия';f.d.getElementById('aiPublishAt').value=new Date(Math.floor((Date.now()+86400000)/1000)*1000+10800000).toISOString().slice(0,19);f.d.getElementById('aiSchedulePost').click();await f.flush();
  const save=f.calls.find(c=>c.data.p_action==='save'),queued=f.calls.find(c=>c.data.p_action==='schedule');assert.equal(save.data.p_data.body.title,'Запланированная версия');assert.equal(queued.data.p_data.sourceRevision,3);assert.ok(!f.calls.some(c=>c.data.p_action==='publish'));assert.match(f.d.getElementById('aiStatus').textContent,/Запланировано/);
 }finally{f.close();}}
});

test('AI visual editor v2: all colors/sizes, multi-paragraph selection, source roundtrip and structured reload',()=>{
 const f=fixture();try{
  const {host,w,editor,source}=f;assert.equal(host.querySelector('[data-text-color]').options.length,14);assert.equal(host.querySelector('[data-text-size]').options.length,7);
  let paragraphs=host.querySelectorAll('[data-rich-paragraph]');const range=w.document.createRange();range.setStart(paragraphs[0].firstChild,0);range.setEnd(paragraphs[1].firstChild,6);w.getSelection().removeAllRanges();w.getSelection().addRange(range);
  const color=host.querySelector('[data-text-color]');color.value='purple';color.dispatchEvent(new w.Event('change'));assert.equal(editor.value().richParagraphs[0][0].tone,'purple');assert.equal(editor.value().richParagraphs[1][0].tone,'purple');
  host.querySelector('[data-format-all]').checked=true;const size=host.querySelector('[data-text-size]');size.value='xl';size.dispatchEvent(new w.Event('change'));
  let value=clean(editor.value());assert.equal(value.richParagraphs[0][0].size,'xl');assert.equal(value.richParagraphs[0][0].tone,'purple');assert.equal(w.VocDraftEditor.needsUpgrade(value),true);const plain=source.value;
  host.querySelector('[data-toggle-source]').click();host.querySelector('[data-toggle-source]').click();assert.deepEqual(clean(editor.value()),value);assert.equal(source.value,plain);
  editor.load({paragraphs:plain.split('\n\n')},value);assert.ok(host.querySelector('.text-xl'));assert.ok(host.querySelector('.hl-purple'));assert.equal(host.querySelector('[data-rich-paragraph]').textContent,'Первый абзац.');
  assert.equal(w.VocDraftEditor.segmentHtml({text:'<img>',size:'999px',tone:'evil'}),'&lt;img&gt;');
 }finally{f.close();}
});

test('AI visual editor v2: optional poll, 2–10 answers, validation and loaded state, waiting prevents stale actions',()=>{
 const f=fixture();try{
  const {host,w,editor}=f;assert.equal(editor.value().poll,undefined);host.querySelector('[data-add-poll-option]').click();let inputs=()=>[...host.querySelectorAll('[data-poll-label]')];assert.throws(()=>editor.value(),/разных/);inputs()[2].value='Третий вариант';
  while(inputs().length<10){host.querySelector('[data-add-poll-option]').click();inputs().at(-1).value='Ответ '+inputs().length;}
  assert.equal(host.querySelector('[data-add-poll-option]').disabled,true);inputs()[9].value=inputs()[0].value;assert.throws(()=>editor.value(),/разных/);host.querySelectorAll('[data-remove-poll-option]')[9].click();
  const saved=clean(editor.value());assert.equal(saved.poll.options.length,9);editor.load({paragraphs:['Первый абзац.','Второй абзац.']},saved);assert.equal(inputs().length,9);assert.equal(inputs()[2].value,'Третий вариант');
  host.querySelector('[data-poll-enabled]').checked=false;host.querySelector('[data-poll-enabled]').dispatchEvent(new w.Event('change'));assert.deepEqual(clean(editor.value().poll),{enabled:false});
  editor.waiting();assert.equal(host.querySelector('[data-add-poll-option]').disabled,true);assert.equal(host.querySelector('[data-text-size]').disabled,true);
 }finally{f.close();}
});

test('AI editors v2: assistant/topic and RP save poll/size/color before publication or scheduling, old SQL blocks without discarding form',async()=>{
 for(const kind of ['assistant','rp']){
  const f=await fullFixture({kind});try{
   [...f.d.querySelectorAll(kind==='rp'?'#aiCalendar button':'#aiAssistantList button')].find(b=>b.textContent==='Открыть материал').click();await f.flush();
   f.d.querySelector('[data-format-all]').checked=true;const size=f.d.querySelector('[data-text-size]');size.value='2xl';size.dispatchEvent(new f.w.Event('change'));const color=f.d.querySelector('[data-text-color]');color.value='cyan';color.dispatchEvent(new f.w.Event('change'));
   f.d.querySelector('[data-add-poll-option]').click();f.d.querySelectorAll('[data-poll-label]')[2].value='Третий ответ';
   if(kind==='rp'){f.d.getElementById('aiPublishAt').value=new Date(Math.floor((Date.now()+86400000)/1000)*1000+10800000).toISOString().slice(0,19);f.d.getElementById('aiSchedulePost').click();}else f.d.getElementById('aiPublish').click();await f.flush();
   assert.ok(f.calls.some(c=>c.data.p_action==='version'),kind+': '+f.d.getElementById('aiStatus').textContent);const saved=f.calls.find(c=>c.data.p_action==='save');assert.equal(saved.data.p_data.presentation.poll.options.length,3);assert.equal(saved.data.p_data.presentation.richParagraphs[0][0].size,'2xl');assert.equal(saved.data.p_data.presentation.richParagraphs[0][0].tone,'cyan');assert.ok(f.calls.some(c=>c.data.p_action===(kind==='rp'?'schedule':'publish')));
  }finally{f.close();}
 }
 const old=await fullFixture({formattingVersion:1});try{
  [...old.d.querySelectorAll('#aiAssistantList button')].find(b=>b.textContent==='Открыть материал').click();await old.flush();old.d.querySelector('[data-add-poll-option]').click();old.d.querySelectorAll('[data-poll-label]')[2].value='Правка сохранится в форме';old.d.getElementById('aiPublish').click();await old.flush();assert.ok(!old.calls.some(c=>['save','publish'].includes(c.data.p_action)));assert.match(old.d.getElementById('aiStatus').textContent,/ai-formatting-install.txt/);assert.equal(old.d.querySelectorAll('[data-poll-label]')[2].value,'Правка сохранится в форме');
 }finally{old.close();}
});

test('AI drafts (assistant, editor topic and RP): "Связать с публикациями" saves links with the draft before publishing/scheduling',async()=>{
 for(const kind of ['assistant','rp']){const f=await fullFixture({kind});try{
  [...f.d.querySelectorAll(kind==='rp'?'#aiCalendar button':'#aiAssistantList button')].find(b=>b.textContent==='Открыть материал').click();await f.flush();
  const field=f.d.querySelector('#aiDraftForm .link-picker-field');assert.equal(field.hidden,false);
  field.querySelector('[data-link-picker]').click();f.d.querySelector('.link-picker [data-post="p1"]').click();[...f.d.querySelectorAll('.link-picker button')].find(b=>b.textContent==='Готово').click();
  assert.match(field.textContent,/Начало сюжета/);
  if(kind==='rp'){f.d.getElementById('aiPublishAt').value=new Date(Math.floor((Date.now()+86400000)/1000)*1000+10800000).toISOString().slice(0,19);f.d.getElementById('aiSchedulePost').click();}
  else f.d.getElementById('aiPublish').click();
  await f.flush();
  const save=f.calls.find(c=>c.data.p_action==='save');assert.deepEqual(save.data.p_data.presentation.relatedPosts,['p1']);
 }finally{f.close();}}
});
