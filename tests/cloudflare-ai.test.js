const {test}=require('node:test');
const assert=require('node:assert/strict');

test('Cloudflare Worker: public health never runs AI; secret required; bounded input and sanitized errors',async()=>{
 const {default:worker}=await import('../cloud/cloudflare-ai-worker.mjs');
 let calls=0,fail=false;
 const env={AI_SHARED_SECRET:'s'.repeat(48),AI:{run:async(model,input)=>{calls++;assert.equal(model,'@cf/google/gemma-4-26b-a4b-it');assert.equal(input.max_completion_tokens,5000);assert.deepEqual(input.chat_template_kwargs,{enable_thinking:false});if(fail)throw Error('private upstream error');assert.deepEqual(input.response_format,{type:'json_object'});return {choices:[{finish_reason:'stop',message:{content:'{"ok":true}'}}]};}}};
 const request=(body,secret=env.AI_SHARED_SECRET)=>new Request('https://aura-ai.example.workers.dev/generate',{method:'POST',headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.deepEqual(await (await worker.fetch(new Request('https://aura-ai.example.workers.dev/'),env)).json(),{service:'aura-ai',binding:true,protected:true});
 assert.equal(calls,0);
 assert.equal((await worker.fetch(request({system:'JSON',prompt:'test'},'wrong'),env)).status,401);
 assert.equal((await worker.fetch(request({system:'JSON',prompt:'test'}),{AI:env.AI})).status,503);
 assert.equal((await worker.fetch(request({system:'JSON',prompt:'x'.repeat(1000001)}),env)).status,413);
 assert.equal((await worker.fetch(request({system:'JSON',prompt:'x'.repeat(240001)}),env)).status,400);
 assert.equal(calls,0);
 // Regression: valid Russian and ASCII archives can exceed the old byte limit
 // and still fit within both independent limits after JSON encoding.
 const prompt=JSON.stringify({archive:'я'.repeat(90275)});
 assert.ok(Buffer.byteLength(JSON.stringify({system:'JSON',prompt}))>180580);
 assert.ok(prompt.length<240000);
 assert.equal((await worker.fetch(request({system:'JSON',prompt}),env)).status,200);
 assert.equal((await worker.fetch(request({system:'JSON',prompt:'x'.repeat(180580)}),env)).status,200);
 assert.equal((await worker.fetch(request({system:'JSON',prompt:'test'}),env)).status,200);
 assert.equal(calls,3);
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

test('Cloudflare diagnostics: only fixed categories/numeric codes; never raw exception or credentials',async(t)=>{
 const {default:worker}=await import('../cloud/cloudflare-ai-worker.mjs');
 const logs=[];t.mock.method(console,'error',text=>logs.push(JSON.parse(text)));
 let failure;
 const env={AI_SHARED_SECRET:'s'.repeat(48),AI:{run:async()=>{throw failure;}}};
 const check=async(error)=>{
  failure=error;
  await worker.fetch(new Request('https://aura-ai.example.workers.dev/generate',{method:'POST',headers:{Authorization:'Bearer '+env.AI_SHARED_SECRET,'Content-Type':'application/json'},body:JSON.stringify({system:'JSON',prompt:'test'})}),env);
  return logs.at(-1);
 };
 assert.deepEqual(await check(new Error('3040: quota exceeded private request')),{event:'aura_ai_inference_failed',code:'3040',reason:'QUOTA_OR_RATE_LIMIT'});
 assert.equal((await check({message:'input context too long SECRET',code:4006})).reason,'INPUT_OR_TOKEN_LIMIT');
 assert.equal((await check({message:'accept model license SECRET'})).reason,'MODEL_TERMS');
 assert.equal((await check({message:'5028: unavailable'})).reason,'MODEL_RETIRED');
 assert.equal((await check({code:5035,message:'not available'})).reason,'PAID_MODEL_BLOCKED');
 for(const error of [null,{},new Error('private upstream error SECRET'),{code:'SECRET',message:'Bearer SECRET'}, {message:42}]){
  const entry=await check(error),text=JSON.stringify(entry);assert.ok(!text.includes('SECRET'));assert.ok(!text.includes('private'));assert.equal(entry.code,'UNKNOWN');
 }
});


test('Cloudflare Worker accepts chat-completion output but rejects truncation and reasoning-only responses',async(t)=>{
 const {default:worker}=await import('../cloud/cloudflare-ai-worker.mjs');
 const logs=[];t.mock.method(console,'error',text=>logs.push(JSON.parse(text)));
 let result;
 const env={AI_SHARED_SECRET:'s'.repeat(48),AI:{run:async()=>result}};
 const run=()=>worker.fetch(new Request('https://aura-ai.example.workers.dev/generate',{method:'POST',headers:{Authorization:'Bearer '+env.AI_SHARED_SECRET,'Content-Type':'application/json'},body:JSON.stringify({system:'JSON',prompt:'test'})}),env);
 result={choices:[{finish_reason:'stop',message:{content:'{"ok":true}',reasoning_content:'private reasoning'}}]};
 assert.deepEqual(await (await run()).json(),{text:'{"ok":true}'});
 result={choices:[{finish_reason:'length',message:{content:'{"partial":'}}]};assert.equal((await run()).status,502);
 assert.deepEqual(logs.at(-1),{event:'aura_ai_incomplete_response',finishReason:'length'});
 result={choices:[{finish_reason:'SECRET_MODEL_OUTPUT',message:{content:'secret'}}]};assert.equal((await run()).status,502);
 assert.deepEqual(logs.at(-1),{event:'aura_ai_incomplete_response',finishReason:'other'});
 result={choices:[{finish_reason:'stop',message:{content:null,reasoning_content:'private reasoning'}}]};const response=await run();assert.equal(response.status,502);assert.ok(!(await response.text()).includes('private reasoning'));
});

test('Cloudflare Worker reports identified quota failures as 429, not an endlessly retried 503',async(t)=>{
 const {default:worker}=await import('../cloud/cloudflare-ai-worker.mjs');
 const logs=[];t.mock.method(console,'error',text=>logs.push(JSON.parse(text)));
 let failure;const env={AI_SHARED_SECRET:'s'.repeat(48),AI:{run:async()=>{throw failure;}}};
 const run=async(error)=>{failure=error;return worker.fetch(new Request('https://aura-ai.example.workers.dev/generate',{method:'POST',headers:{Authorization:'Bearer '+env.AI_SHARED_SECRET,'Content-Type':'application/json'},body:JSON.stringify({system:'JSON',prompt:'test'})}),env);};
 for(const code of [4006,3036]){
  const response=await run({code,message:'daily free allocation quota exceeded PRIVATE'});
  assert.equal(response.status,429);assert.deepEqual(await response.json(),{error:'AI_QUOTA_OR_RATE_LIMIT'});
  assert.equal(logs.at(-1).code,String(code));assert.ok(!JSON.stringify(logs.at(-1)).includes('PRIVATE'));
 }
 assert.equal((await run({code:4006,message:'input context too long'})).status,503);
 assert.equal((await run({code:3040,message:'quota exceeded'})).status,503);
});

test('Cloudflare quota response reaches the Edge fail RPC as provider limit',async()=>{
 const {createHandler}=await import('../supabase/functions/ai-editor/handler.mjs');
 const id='11111111-1111-4111-8111-111111111111';let failed;
 const config={provider:'cloudflare',supabaseUrl:'https://project.supabase.co',anonKey:'public',serviceKey:'service',workerUrl:'https://aura-ai.example.workers.dev',workerSecret:'s'.repeat(48),freeTierConfirmed:'true',siteUrl:'https://site.test'};
 const network=async(url,opts={})=>{
  const data=opts.body?JSON.parse(opts.body):{};
  if(url.endsWith('/auth/v1/user'))return Response.json({id});
  if(url.endsWith('/voc_access_me'))return Response.json({accessRole:'editor'});
  if(url.endsWith('/voc_ai_worker')){if(data.p_action==='fail')failed=data.p_data;return Response.json(data.p_action==='claim'?{item:{id,kind:'assistant'},lease:id,archive:[],plan:[]}:{ok:true});}
  assert.equal(url,config.workerUrl+'/generate');return Response.json({error:'AI_QUOTA_OR_RATE_LIMIT'},{status:429});
 };
 const req=new Request('https://project.supabase.co/functions/v1/ai-editor',{method:'POST',headers:{Authorization:'Bearer user-token-valid',origin:'https://site.test'},body:JSON.stringify({action:'generate',id})});
 const response=await createHandler(config,{network})(req);
 assert.equal((await response.json()).code,'AI_PROVIDER_LIMIT');assert.equal(failed.error,'AI_PROVIDER_LIMIT');
});
