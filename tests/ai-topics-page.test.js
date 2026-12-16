const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {JSDOM}=require('jsdom');
const id='31111111-1111-4111-8111-111111111111';
const flush=async()=>{for(let i=0;i<8;i++)await new Promise(setImmediate);};
async function fixture({ready=true,background=true,staged=false,fail='',idle=false,idleReason='busy',confirm=true,shadow=false}={}){
 const dom=new JSDOM(fs.readFileSync('ai.html','utf8'),{url:'https://site.test/ai.html',runScripts:'outside-only'}),w=dom.window;let hooks,item=null,creates=0,generates=0,publishes=0,failMode=fail,confirmResult=confirm;const calls=[];const scheduled=[];let job=null,polls=0,twinPost=null;w.setTimeout=(fn)=>setImmediate(fn);
 w.VocAccess=require('../vendor/access-model');w.VOC_SYNC_CONFIG={supabase:{url:'https://project.supabase.co',publishableKey:'public'}};w.AbortSignal=AbortSignal;w.HTMLElement.prototype.scrollIntoView=function(){};w.confirm=()=>confirmResult;
 w.VocCloudSync=(_cfg,h)=>(hooks=h,{accessToken:async()=> 'user-token-valid',start:async()=>h.user({key:id,username:'Editor',accessRole:'editor'}),sync:async()=>{},publications:async(action,data)=>{scheduled.push({action,data});return {id:data.requestId,status:'pending',publish_at:data.publishAt};}});
 w.fetch=async(url,opts)=>{
  const data=JSON.parse(opts.body);calls.push({url:String(url),data});
  if(data.action==='status')return Response.json({configured:true,editorialTopics:ready,backgroundJobs:background});
  if(String(url).endsWith('/voc_shadow')){if(data.p_action==='me')return Response.json({canEdit:Boolean(shadow),isOwner:false});
   if(data.p_action==='twin_get')return Response.json({post:twinPost,task:twinPost?{id:'t-1',status:'done'}:null,rubrics:[]});
   if(data.p_action==='save'){twinPost={...twinPost,...data.p_data,revision:twinPost.revision+1};return Response.json({post:twinPost});}
   if(data.p_action==='media')return Response.json({items:[{url:'https://example.org/lib.jpg',title:'Флот КНС',own:true}]});
   if(data.p_action==='twin'&&shadow!=='fail'){twinPost={id:'sh-1',rubric:'shame',title:'Фестиваль: правда КНС',lead:'Лид КНС',body:'Абзац КНС',claim:'',claimOn:false,claimLabel:'',image:'https://example.org/main.jpg',imageSame:true,status:'waiting',revision:1,author:'Служба перехвата КНС',sourceId:null,pinned:false,important:false,urgent:false};}if(shadow==='fail')return Response.json({message:'SHADOW_TASK_LIMIT'},{status:400});return Response.json({id:'t-1',status:'queued'});}
  if(String(url).endsWith('/voc_ai_topic')){creates++;item={id,owner_id:id,kind:'assistant',generation_mode:'topic',revision:1,status:'draft',notes:'Тема редактора: '+data.p_data.topic+'\n\nПожелания редактора: '+data.p_data.brief,body:null};return Response.json(item);}
  if(data.action==='generate_start'){
   generates++;assert.equal(data.id,id);assert.equal(data.notes,item.notes);
   if(failMode==='continuity'){item={...item,status:'stale',revision:item.revision+1};return Response.json({jobId:id,itemId:id,state:'failed',error:'AI_CONTINUITY_FAILED'});}
   if(failMode==='generate')return Response.json({jobId:id,itemId:id,state:'failed',error:'AI_PROVIDER_LIMIT'});
   if(idle===true||(typeof idle==='number'&&generates<=idle))return Response.json({idle:true,reason:idleReason});
   if(failMode==='revoke')hooks.user({key:id,username:'Editor',accessRole:'member'});
   item={...item,revision:item.revision+1,body:{title:'Ночной фестиваль',lead:'Жители собрались на музыкальный вечер.',paragraphs:['Во дворе прошёл концерт.'],planet:'Корусант',tags:'музыка'}};job={jobId:id,itemId:id,state:staged?'queued':'done',phase:'write',result:{ok:true,postId:null}};return Response.json(job);
  }
  if(data.action==='generate_resume')return Response.json(job||{idle:true});
  if(data.action==='generate_poll'){
   assert.equal(data.jobId,id);polls++;
   if(failMode==='poll_transient'&&polls<=2){if(polls===1)throw new w.TypeError('Network lost');return Response.json({error:'Temporary gateway'},{status:502});}
   if(failMode==='retry_wait'&&polls===1)return Response.json({...job,state:'queued',retryCount:1,retryAt:new Date(Date.now()+30000).toISOString(),error:'AI_PROVIDER_TIMEOUT'});
   if(failMode==='revoke_poll'){hooks.user({key:id,username:'Editor',accessRole:'member'});return Response.json({...job,state:'done'});}
   if(failMode==='timeout')return Response.json({...job,state:'failed',error:'AI_PROVIDER_TIMEOUT'});
   job={...job,state:polls>=3?'done':'queued',phase:polls===1?'check':'cover'};
   return Response.json(job);
  }
  if(data.p_action==='publish'){
   assert.equal(data.p_data.revision,item.revision);publishes++;
   if(failMode==='publish')return Response.json({code:'AI_REVISION_CONFLICT',error:'AI_REVISION_CONFLICT'},{status:409});
   item={...item,status:'published',revision:item.revision+1,post_id:'ai-'+id};if(failMode==='publish_lost')return Response.json({error:'Ответ потерян'},{status:502});return Response.json({ok:true,result:'ai-'+id});
  }
  if(data.p_action==='list')return Response.json({items:item?[item]:[],media:[],today:'2026-12-04',config:{used:item?.body?2:0,dailyLimit:20}});
  throw Error('Unexpected call '+url+' '+JSON.stringify(data));
 };
 w.eval(fs.readFileSync('vendor/publication-time.js','utf8'));
 w.eval(fs.readFileSync('ai-shadow.js','utf8'));w.VocImageTools={read:async()=> 'https://p.supabase.co/storage/v1/object/public/voc-images/u/1.webp'};
 w.eval(fs.readFileSync('ai-page.js','utf8'));await flush();const d=w.document;
 function submit(publish=false){d.getElementById('aiTopicForm').dispatchEvent(new w.SubmitEvent('submit',{bubbles:true,cancelable:true,submitter:d.getElementById(publish?'aiTopicPublish':'aiTopicPrepare')}));}
 function fill(){d.getElementById('aiTopic').value='Ночной фестиваль на Корусанте';d.getElementById('aiTopicBrief').value='<script>не HTML</script> Камерный концерт';}
 return {w,d,calls,scheduled,submit,fill,hooks:()=>hooks,counts:()=>({creates,generates,publishes}),fail:value=>{failMode=value;},confirm:value=>{confirmResult=value;},close:()=>w.close()};
}
test('Editor topic form: one submit creates durable task + checked draft, safe text and no calendar/publish calls',async()=>{
 const f=await fixture();try{
  f.fill();f.submit();f.submit();await flush();assert.deepEqual(f.counts(),{creates:1,generates:1,publishes:0});
  assert.equal(f.d.getElementById('aiTitle').value,'Ночной фестиваль');assert.match(f.d.getElementById('aiDraftHeading').textContent,/по теме редактора/);assert.match(f.d.getElementById('aiTopicStatus').textContent,/публикации на сайте пока нет/);assert.equal(f.d.querySelector('#aiAssistantList script'),null);assert.equal(f.d.getElementById('aiTopic').value,'');
  assert.ok(!f.calls.some(c=>['seed','replace','batch_start','settings'].includes(c.data.p_action)));
 }finally{f.close();}
});
test('Editor topic form: explicit confirmation publishes latest saved revision once; cancellation creates nothing',async()=>{
 const f=await fixture({confirm:false});try{
  f.fill();f.submit(true);await flush();assert.deepEqual(f.counts(),{creates:0,generates:0,publishes:0});f.confirm(true);f.submit(true);await flush();
  assert.deepEqual(f.counts(),{creates:1,generates:1,publishes:1});assert.match(f.d.getElementById('aiTopicStatus').textContent,/создана на основном сайте/);assert.equal(f.d.querySelector('#aiTopicStatus a').getAttribute('href'),'index.html?post=ai-'+id);assert.equal(f.d.getElementById('aiDraftEditor').hidden,true);
 }finally{f.close();}
});
test('Editor topic form: old Edge, empty input, busy lease and provider failure never publish; retry reuses saved request',async()=>{
 const old=await fixture({ready:false});try{old.fill();old.submit(true);await flush();assert.deepEqual(old.counts(),{creates:0,generates:0,publishes:0});assert.match(old.d.getElementById('aiStatus').textContent,/обновление/);}finally{old.close();}
 const busy=await fixture({idle:true});try{busy.fill();busy.submit(true);for(let i=0;i<30;i++)await flush();assert.deepEqual(busy.counts(),{creates:1,generates:25,publishes:0});assert.ok(busy.d.getElementById('aiTopic').value);assert.match(busy.d.getElementById('aiTopicStatus').textContent,/очередь всё ещё занята/);assert.equal(new Set(busy.calls.filter(c=>c.data.action==='generate_start').map(c=>c.data.requestId)).size,1);}finally{busy.close();}
 const fail=await fixture({fail:'generate'});try{
  fail.submit();await flush();assert.deepEqual(fail.counts(),{creates:0,generates:0,publishes:0});fail.fill();fail.submit(true);await flush();assert.deepEqual(fail.counts(),{creates:1,generates:1,publishes:0});assert.ok(fail.d.getElementById('aiTopic').value);assert.match(fail.d.getElementById('aiNotes').value,/Ночной фестиваль/);
  fail.fail('');fail.submit();await flush();assert.deepEqual(fail.counts(),{creates:1,generates:2,publishes:0});assert.equal(fail.d.getElementById('aiTitle').value,'Ночной фестиваль');
 }finally{fail.close();}
});
test('Editor topic form: publish error retains generated draft; access loss clears theme and hides workspace',async()=>{
 const f=await fixture({fail:'publish'});try{
  f.fill();f.submit(true);await flush();assert.deepEqual(f.counts(),{creates:1,generates:1,publishes:1});assert.equal(f.d.getElementById('aiTitle').value,'Ночной фестиваль');assert.ok(f.d.getElementById('aiTopic').value);assert.match(f.d.getElementById('aiStatus').textContent,/Материал изменён/);
  f.hooks().user({key:id,username:'Editor',accessRole:'member'});assert.equal(f.d.getElementById('aiWorkspace').hidden,true);assert.equal(f.d.getElementById('aiTopic').value,'');f.submit(true);await flush();assert.equal(f.counts().creates,1);
 }finally{f.close();}
});


test('Editor topic form: continuity failure retries same saved task; lost publish response never creates a second item',async()=>{
 const f=await fixture({fail:'continuity'});try{
  f.fill();f.submit(true);await flush();assert.deepEqual(f.counts(),{creates:1,generates:1,publishes:0});f.fail('');f.submit();await flush();assert.deepEqual(f.counts(),{creates:1,generates:2,publishes:0});
 }finally{f.close();}
 const lost=await fixture({fail:'publish_lost'});try{
  lost.fill();lost.submit(true);await flush();assert.deepEqual(lost.counts(),{creates:1,generates:1,publishes:1});lost.fail('');lost.submit(true);await flush();assert.deepEqual(lost.counts(),{creates:1,generates:1,publishes:1});assert.match(lost.d.getElementById('aiTopicStatus').textContent,/уже опубликован/);
 }finally{lost.close();}
});

test('Editor topic form: access revocation during generation prevents the follow-up publication',async()=>{
 const f=await fixture({fail:'revoke'});try{f.fill();f.submit(true);await flush();assert.deepEqual(f.counts(),{creates:1,generates:1,publishes:0});assert.equal(f.d.getElementById('aiWorkspace').hidden,true);assert.equal(f.d.getElementById('aiTopic').value,'');}finally{f.close();}
});

test('Background form: queued stages are polled, publication waits for done, no extra generation on polls',async()=>{
 const f=await fixture({staged:true});try{
  f.fill();f.submit(true);
  for(let i=0;i<10;i++)await flush();
  assert.deepEqual(f.counts(),{creates:1,generates:1,publishes:1});
  assert.equal(f.calls.filter(c=>c.data.action==='generate_poll').length,3);
  assert.ok(f.calls.findIndex(c=>c.data.p_action==='publish')>f.calls.map(c=>c.data.action).lastIndexOf('generate_poll'));
 }finally{f.close();}
});
test('Background form: old backend is blocked before creating a topic, timeout preserves task, revoke while polling never publishes',async()=>{
 const old=await fixture({background:false});try{old.fill();old.submit(true);await flush();assert.deepEqual(old.counts(),{creates:0,generates:0,publishes:0});assert.match(old.d.getElementById('aiStatus').textContent,/фоновой генерации/);}finally{old.close();}
 const f=await fixture({staged:true,fail:'timeout'});try{
  f.fill();f.submit(true);for(let i=0;i<6;i++)await flush();assert.deepEqual(f.counts(),{creates:1,generates:1,publishes:0});assert.match(f.d.getElementById('aiStatus').textContent,/Модель не успела/);assert.ok(f.d.getElementById('aiTopic').value);
  f.fail('');f.submit();for(let i=0;i<10;i++)await flush();assert.equal(f.counts().creates,1);assert.equal(f.counts().generates,2);
 }finally{f.close();}
 const revoke=await fixture({staged:true,fail:'revoke_poll'});try{revoke.fill();revoke.submit(true);for(let i=0;i<8;i++)await flush();assert.equal(revoke.counts().publishes,0);assert.equal(revoke.d.getElementById('aiWorkspace').hidden,true);}finally{revoke.close();}
});
test('Background resume: explicit resume never carries over the publish intent',async()=>{
 const f=await fixture({staged:true,fail:'timeout'});try{
  f.fill();f.submit(true);for(let i=0;i<6;i++)await flush();f.fail('');
  f.d.getElementById('aiResume').click();for(let i=0;i<12;i++)await flush();
  assert.equal(f.counts().generates,1);assert.equal(f.counts().publishes,0);assert.match(f.d.getElementById('aiStatus').textContent,/не запускает публикацию/);
 }finally{f.close();}
});

test('AI recovery UI: temporary polling failures retry same job without another draft/generation; server delay remains queued',async()=>{
 for(const fail of ['poll_transient','retry_wait']){
  const f=await fixture({staged:true,fail});try{
   f.fill();f.submit();for(let i=0;i<15;i++)await flush();assert.deepEqual(f.counts(),{creates:1,generates:1,publishes:0});assert.ok(f.calls.filter(c=>c.data.action==='generate_poll').length>=3);assert.ok(f.calls.filter(c=>c.data.action==='generate_poll').every(c=>c.data.jobId===id));assert.equal(f.d.getElementById('aiTitle').value,'Ночной фестиваль');
  }finally{f.close();}
 }
});

test('Editor topic form: busy cloud lease waits and retries the same task, publishes only that task after confirmed completion',async()=>{
 const f=await fixture({idle:2,staged:true});try{
  f.fill();f.submit(true);for(let i=0;i<12;i++)await flush();
  assert.deepEqual(f.counts(),{creates:1,generates:3,publishes:1});
  const starts=f.calls.filter(c=>c.data.action==='generate_start');
  assert.equal(new Set(starts.map(c=>c.data.requestId)).size,1);assert.ok(starts.every(c=>c.data.id===id));
  assert.ok(!f.calls.some(c=>c.data.action==='generate_resume'));
  assert.match(f.d.getElementById('aiTopicStatus').textContent,/создана на основном сайте/);
 }finally{f.close();}
});
test('Editor topic form: no-task reasons do not masquerade as a busy worker or trigger lease retries',async()=>{
 for(const [reason,text] of [['retry_wait',/отложена после временной ошибки/],['needs_attention',/приостановлена после ошибок/],['',/не выдал задание/]]){
  const f=await fixture({idle:true,idleReason:reason});try{
   f.fill();f.submit(true);await flush();assert.deepEqual(f.counts(),{creates:1,generates:1,publishes:0});
   assert.match(f.d.getElementById('aiTopicStatus').textContent,text);
  }finally{f.close();}
 }
});
test('Editor topic form: losing access while waiting for cloud lease stops retries and publication',async()=>{
 const f=await fixture({idle:true});try{
  f.fill();f.submit(true);await flush();
  f.hooks().user({key:id,username:'Editor',accessRole:'member'});const count=f.counts().generates;
  for(let i=0;i<5;i++)await flush();assert.equal(f.counts().generates,count);assert.equal(f.counts().publishes,0);assert.equal(f.d.getElementById('aiWorkspace').hidden,true);
 }finally{f.close();}
});

test('Editor topic: explicit seconds schedule saves checked source revision and never calls immediate publish',async()=>{
 const f=await fixture();try{f.fill();f.d.getElementById('aiTopicPublishAt').value=new Date(Math.floor((Date.now()+86400000)/1000)*1000+10800000).toISOString().slice(0,19);f.submit(true);await flush();
 assert.deepEqual(f.counts(),{creates:1,generates:1,publishes:0});assert.equal(f.scheduled.length,1);assert.equal(f.scheduled[0].data.kind,'ai');assert.equal(f.scheduled[0].data.sourceRevision,2);assert.match(f.d.getElementById('aiTopicStatus').textContent,/Запланировано/);
 }finally{f.close();}
});

test('Editor topic form: «Одновременно для КНС» is shown only to shadow editors and queues a КНС-version after publishing; its failure never blocks the main post',async()=>{
 const none=await fixture();try{assert.equal(none.d.getElementById('aiShadowTwinBox').hidden,true,'hidden without shadow access');
  none.fill();none.submit(true);await flush();assert.ok(!none.calls.some(c=>c.data.p_action==='twin'));}finally{none.close();}
 const f=await fixture({shadow:true});try{
  const box=f.d.getElementById('aiShadowTwinBox');assert.equal(box.hidden,false);assert.match(box.textContent,/Одновременно написать по этой теме для КНС/);
  const wish=f.d.getElementById('aiTopicBriefShadowLabel');assert.equal(wish.hidden,true);
  f.fill();const check=f.d.getElementById('aiShadowTwin');check.checked=true;check.dispatchEvent(new f.w.Event('change'));assert.equal(wish.hidden,false,'second wish field for the КНС version');
  f.d.getElementById('aiTopicBriefShadow').value='Злее про Сенат';f.submit(true);await flush();
  const twin=f.calls.find(c=>c.data.p_action==='twin');assert.ok(twin,'twin requested');
  assert.deepEqual(JSON.parse(JSON.stringify(twin.data.p_data)),{itemId:id,mode:'wait',brief:'Злее про Сенат',postId:'ai-'+id});
  assert.ok(!/Злее про Сенат/.test(f.calls.find(c=>c.url.endsWith('/voc_ai_topic')).data.p_data.brief),'КНС wishes are not sent to the main draft');
  assert.equal(f.counts().publishes,1);assert.match(f.d.getElementById('aiTopicStatus').textContent,/создана на основном сайте.*КНС-версия выйдет/);
  assert.equal(f.d.getElementById('aiShadowTwin').checked,false,'unchecked after use');
  f.hooks().user({key:id,username:'Editor',accessRole:'member'});assert.equal(box.hidden,true,'reset when the account changes');
 }finally{f.close();}
 const draft=await fixture({shadow:true});try{draft.fill();draft.d.getElementById('aiShadowTwin').checked=true;draft.submit();await flush();
  assert.equal(draft.calls.find(c=>c.data.p_action==='twin').data.p_data.mode,'wait');assert.match(draft.d.getElementById('aiTopicStatus').textContent,/под черновиком.*через 5 минут после публикации/);}finally{draft.close();}
 const bad=await fixture({shadow:'fail'});try{bad.fill();bad.d.getElementById('aiShadowTwin').checked=true;bad.submit(true);await flush();
  assert.equal(bad.counts().publishes,1);assert.match(bad.d.getElementById('aiTopicStatus').textContent,/создана на основном сайте.*КНС-версию создать не удалось/);
  assert.equal(bad.d.querySelector('#aiTopicStatus a').getAttribute('href'),'index.html?post=ai-'+id);}finally{bad.close();}
});

test('AI editorial: «Что увидят в Конфедерации» under the draft — shadow editors read/edit the КНС version, lie block, photo (same / library / upload); hidden for others',async()=>{
 const none=await fixture();try{none.fill();none.submit();await flush();assert.equal(none.d.getElementById('aiShadowBlock').hidden,true);
  assert.ok(!none.calls.some(c=>c.data.p_action==='twin_get'));}finally{none.close();}
 const f=await fixture({shadow:true});try{
  f.fill();const check=f.d.getElementById('aiShadowTwin');check.checked=true;f.submit();await flush();await flush();
  const block=f.d.getElementById('aiShadowBlock');assert.equal(block.hidden,false);
  assert.match(block.textContent,/Что увидят в Конфедерации/);assert.match(block.textContent,/через 5 минут после публикации/);
  const title=block.querySelector('input[maxlength="180"]');assert.equal(title.value,'Фестиваль: правда КНС');
  assert.equal(block.querySelector('.ai-kns-lie').hidden,true);
  title.value='Фестиваль под надзором Сената';title.dispatchEvent(new f.w.Event('input'));
  const lie=[...block.querySelectorAll('.ai-kns-check input')][0];lie.checked=true;lie.dispatchEvent(new f.w.Event('change'));
  block.querySelector('.ai-kns-lie input').value='Сказки Сената';block.querySelector('.ai-kns-lie textarea').value='Праздник для всех';
  const save=()=>[...block.querySelectorAll('button')].find(b=>b.textContent==='Сохранить КНС-версию').click();
  save();await flush();
  let sent=f.calls.filter(c=>c.data.p_action==='save').pop().data.p_data;
  assert.deepEqual([sent.id,sent.revision,sent.title,sent.claimOn,sent.claimLabel,sent.claim,sent.imageSame,sent.image,sent.status],['sh-1',1,'Фестиваль под надзором Сената',true,'Сказки Сената','Праздник для всех',true,'https://example.org/main.jpg','waiting']);
  // Own photo from the library, then upload.
  [...block.querySelectorAll('button')].find(b=>b.textContent==='🖼 Библиотека').click();await flush();
  block.querySelector('.ai-kns-gallery button').click();save();await flush();
  sent=f.calls.filter(c=>c.data.p_action==='save').pop().data.p_data;assert.deepEqual([sent.imageSame,sent.image,sent.revision],[false,'https://example.org/lib.jpg',2]);
  const file=block.querySelector('input[type=file]');Object.defineProperty(file,'files',{value:[new f.w.File(['x'],'a.png',{type:'image/png'})]});file.dispatchEvent(new f.w.Event('change'));await flush();
  save();await flush();sent=f.calls.filter(c=>c.data.p_action==='save').pop().data.p_data;assert.equal(sent.image,'https://p.supabase.co/storage/v1/object/public/voc-images/u/1.webp');
  // Rewrite with wishes → twin again; remove.
  block.querySelector('textarea[maxlength="4000"]').value='Короче';[...block.querySelectorAll('button')].find(b=>b.textContent==='✦ Переработать КНС-версию').click();await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls.filter(c=>c.data.p_action==='twin').pop().data.p_data)),{itemId:id,mode:'wait',brief:'Короче'});
  [...block.querySelectorAll('button')].find(b=>b.textContent==='Убрать КНС-версию').click();await flush();
  assert.equal(f.calls.filter(c=>c.data.p_action==='delete').pop().data.p_data.id,'sh-1');
  f.d.getElementById('aiCloseDraft').click();assert.equal(block.hidden,true);
 }finally{f.close();}
});
