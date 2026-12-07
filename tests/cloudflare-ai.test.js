const {test}=require('node:test');
const assert=require('node:assert/strict');

test('Cloudflare Worker: public health never runs AI; secret required; bounded input and sanitized errors',async()=>{
 const {default:worker}=await import('../cloud/cloudflare-ai-worker.mjs');
 let calls=0,fail=false;
 const env={AI_SHARED_SECRET:'s'.repeat(48),AI:{run:async(model,input)=>{calls++;assert.equal(model,'@cf/meta/llama-3.1-8b-instruct');assert.equal(input.max_tokens,5000);if(fail)throw Error('private upstream error');return {response:'{"ok":true}'};}}};
 const request=(body,secret=env.AI_SHARED_SECRET)=>new Request('https://aura-ai.example.workers.dev/generate',{method:'POST',headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.deepEqual(await (await worker.fetch(new Request('https://aura-ai.example.workers.dev/'),env)).json(),{service:'aura-ai',binding:true,protected:true});
 assert.equal(calls,0);
 assert.equal((await worker.fetch(request({system:'JSON',prompt:'test'},'wrong'),env)).status,401);
 assert.equal((await worker.fetch(request({system:'JSON',prompt:'test'}),{AI:env.AI})).status,503);
 assert.equal((await worker.fetch(request({system:'JSON',prompt:'x'.repeat(180001)}),env)).status,413);
 assert.equal(calls,0);
 assert.equal((await worker.fetch(request({system:'JSON',prompt:'test'}),env)).status,200);
 assert.equal(calls,1);
 fail=true;
 const failed=await worker.fetch(request({system:'JSON',prompt:'test'}),env);
 assert.equal(failed.status,503);assert.ok(!(await failed.text()).includes('private'));
});

test('Cloudflare Edge: two calls, no Google fallback, no secret in payload/results, reject unsafe Worker URLs',async()=>{
 const {createHandler}=await import('../supabase/functions/ai-editor/handler.mjs');
 const id='11111111-1111-4111-8111-111111111111';
 const config={provider:'cloudflare',supabaseUrl:'https://project.supabase.co',anonKey:'public',serviceKey:'service',workerUrl:'https://aura-ai.example.workers.dev',workerSecret:'s'.repeat(48),freeTierConfirmed:'true',siteUrl:'https://site.test'};
 const article={title:'Тестовая новость',lead:'Тестовый лид',paragraphs:['Тестовый текст.']};
 let calls=[],fail=false;
 const network=async(url,opts={})=>{
  const data=opts.body?JSON.parse(opts.body):{};
  if(url.endsWith('/auth/v1/user'))return Response.json({id});
  if(url.endsWith('/voc_access_me'))return Response.json({accessRole:'editor'});
  if(url.endsWith('/voc_ai_worker'))return Response.json(data.p_action==='claim'?{item:{id,kind:'assistant'},lease:id,archive:[],plan:[]}:{});
  assert.equal(url,config.workerUrl+'/generate');calls.push({url,opts,data});
  assert.equal(opts.redirect,'error');assert.equal(opts.headers.Authorization,'Bearer '+config.workerSecret);
  assert.ok(!opts.body.includes(config.workerSecret));
  if(fail)return Response.json({error:'private details'},{status:503});
  return Response.json({text:JSON.stringify(data.system.includes('проверяющий')?{consistent:true,problems:[]}:article)});
 };
 const req=action=>new Request('https://project.supabase.co/functions/v1/ai-editor',{method:'POST',headers:{Authorization:'Bearer user-token-valid',origin:'https://site.test'},body:JSON.stringify({action,id})});
 const handler=createHandler(config,{network});
 const response=await handler(req('generate'));assert.equal(response.status,200);assert.equal(calls.length,2);assert.ok(!(await response.text()).includes(config.workerSecret));
 calls=[];fail=true;
 const failure=await handler(req('generate'));assert.equal(failure.status,400);assert.equal(calls.length,1);const error=await failure.text();assert.match(error,/AI_PROVIDER_FAILED/);assert.ok(!error.includes('private'));
 for(const workerUrl of ['https://evil.test','http://aura-ai.example.workers.dev','https://aura-ai.example.workers.dev/?secret=x','https://user:password@aura-ai.example.workers.dev','https://aura-ai.example.workers.dev/generate']){
  const status=await createHandler({...config,workerUrl},{network})(req('status'));
  assert.equal((await status.json()).configured,false);
 }
});
