const {test}=require('node:test');const assert=require('node:assert/strict');
const mod=import('../supabase/functions/ai-cover-check/handler.mjs');
const config={supabaseUrl:'https://project.supabase.co',anonKey:'ANON',serviceKey:'SERVICE-SECRET-123456'};
const cdn='https://static.wikia.nocookie.net/starwars/images/1/1b/Insider34-Coruscant.png/revision/latest/scale-to-width-down/1280?cb=123456789';
const png=Uint8Array.from([137,80,78,71,13,10,26,10]);
function request(token=config.serviceKey){return new Request('https://project.supabase.co/functions/v1/ai-cover-check',{method:'POST',headers:{authorization:'Bearer '+token},body:'{}'});}
function pages(url=cdn){return Response.json({query:{pages:{1:{imageinfo:[{url,thumburl:url,mime:'image/png'}]}}}});}
test('Read-only diagnostic: compares API URL with loader URL, no uploads, LLM, credentials or raw payload in result',async()=>{
 const {createCoverCheck}=await mod;const calls=[];
 const handler=createCoverCheck(config,{network:async(url,options)=>{calls.push({url,options});assert.equal(options.method,undefined);assert.equal(options.headers.Authorization,undefined);assert.equal(options.headers.apikey,undefined);if(url.startsWith('https://starwars.fandom.com/'))return pages();assert.equal(new URL(url).hostname,'static.wikia.nocookie.net');assert.equal(options.redirect,'manual');return new Response(png,{headers:{'content-type':'image/png'}});}});
 const response=await handler(request());assert.equal(response.status,200);const report=await response.json();assert.equal(report.apiUrl.result,'raster_ok');assert.equal(report.currentLoaderUrl.result,'raster_ok');assert.equal(report.changesMade,false);assert.equal(calls.length,3);assert.ok(calls.some(c=>new URL(c.url).searchParams.has('cb')));assert.ok(calls.some(c=>new URL(c.url).hostname==='static.wikia.nocookie.net'&&!new URL(c.url).search));assert.ok(!JSON.stringify(report).includes(config.serviceKey));
});
test('Read-only diagnostic: transport/status/redirect/MIME/size/signature categories are distinct and redacted',async()=>{
 const {createCoverCheck}=await mod;
 for(const [mode,expected] of [['timeout','timeout'],['network','network_error'],['403','http_error'],['redirect','redirect'],['html','unexpected_content_type'],['large','over_2_mib'],['bad','signature_mismatch']]){
  const handler=createCoverCheck(config,{network:async(url)=>{
   if(url.startsWith('https://starwars.fandom.com/'))return pages();
   if(mode==='timeout')throw new DOMException('secret connection details','TimeoutError');if(mode==='network')throw Error('SERVICE-SECRET-123456');
   if(mode==='403')return new Response('secret provider body',{status:403});
   if(mode==='redirect')return new Response(null,{status:302,headers:{location:'https://evil.test/collect'}});
   if(mode==='html')return new Response('secret provider body',{headers:{'content-type':'text/html'}});
   if(mode==='large')return new Response(png,{headers:{'content-type':'image/png','content-length':'2097153'}});
   return new Response('bad signature',{headers:{'content-type':'image/png'}});
  }});
  const report=await (await handler(request())).json();assert.equal(report.apiUrl.result,expected);if(mode==='403')assert.equal(report.apiUrl.http,403);if(mode==='redirect')assert.equal(report.apiUrl.redirectToSameAllowedCdn,false);assert.ok(!JSON.stringify(report).includes('secret'));assert.ok(!JSON.stringify(report).includes('evil.test'));
 }
});
test('Read-only diagnostic: cannot be an open proxy or public endpoint; admin and staff only, fixed file and hosts',async()=>{
 const {createCoverCheck}=await mod;let external=0;
 const handler=createCoverCheck(config,{network:async(url,options)=>{
  if(url.endsWith('/auth/v1/user'))return Response.json({id:'00000000-0000-4000-8000-000000000001'});
  if(url.endsWith('/voc_access_me'))return Response.json({accessRole:'member'});
  external++;throw Error('unexpected');
 }});
 assert.equal((await handler(request('not-authorized-token'))).status,403);assert.equal(external,0);
 for(const url of [cdn.replace('static.wikia.nocookie.net','evil.test'),cdn+'&secret=1',cdn.replace('/1/1b/','/../private/'),cdn.replace('https:','http:')]){
  let count=0;const check=createCoverCheck(config,{network:async()=>{count++;return pages(url);}});
  const report=await (await check(request())).json();assert.equal(report.result,'unsafe_url_rejected');assert.equal(count,1);
 }
});

const fs=require('node:fs');const {JSDOM}=require('jsdom');
const flush=async()=>{await new Promise(setImmediate);await new Promise(setImmediate);};
function pageHarness({report,delayed=false,status=200}={}){
 const dom=new JSDOM(fs.readFileSync('ai.html','utf8'),{url:'https://site.test/ai.html',runScripts:'outside-only'}),w=dom.window,calls=[];let hooks,resolve;
 w.VocAccess=require('../vendor/access-model');w.VOC_SYNC_CONFIG={supabase:{url:'https://project.supabase.co',publishableKey:'public'}};
 w.AbortSignal=AbortSignal;
 w.VocCloudSync=(_cfg,h)=>(hooks=h,{accessToken:async()=> 'user-token-valid',start:async()=>h.user({key:'00000000-0000-4000-8000-000000000001',username:'Editor',accessRole:'editor'}),sync:async()=>{}});
 w.fetch=async(url,options)=>{
  calls.push({url,options,body:JSON.parse(options.body)});
  if(url.endsWith('/ai-cover-check')){if(delayed)await new Promise(r=>resolve=r);return Response.json(report,{status});}
  return Response.json(url.includes('/functions/')?{configured:false}:{items:[],media:[],today:'2026-12-04',config:{enabled:false,used:20,dailyLimit:20}});
 };
 w.eval(fs.readFileSync('ai-page.js','utf8'));return {dom,w,calls,get hooks(){return hooks;},release(){resolve();}};
}
test('Diagnostic button uses signed-in staff session, fixed endpoint and safe schema; no generation or writes',async()=>{
 const h=pageHarness({report:{diagnostic:'cover-check-v1',apiUrl:{http:403,result:'http_error',raw:'SECRET',type:'<img src=x onerror=alert(1)>'},currentLoaderUrl:{result:'timeout'},officialCdn:{http:200,result:'raster_ok',secret:'SECRET'},secret:'SECRET'}});
 try{
  await flush();h.w.document.getElementById('aiCoverCheck').click();await flush();const call=h.calls.find(c=>c.url.endsWith('/ai-cover-check'));assert.ok(call);assert.deepEqual(call.body,{});assert.equal(call.options.headers.Authorization,'Bearer user-token-valid');assert.equal(call.options.headers.apikey,'public');
  const output=h.w.document.getElementById('aiCoverCheckResult');assert.equal(output.hidden,false);assert.match(output.textContent,/403/);assert.match(output.textContent,/timeout/);assert.match(output.textContent,/officialCdn/);assert.match(output.textContent,/raster_ok/);assert.ok(!output.textContent.includes('SECRET'));assert.equal(output.querySelector('img'),null);assert.equal(h.w.document.getElementById('aiCoverCheck').disabled,false);
  assert.ok(!h.calls.some(c=>c.body.action==='generate'||['save','configure','seed','media'].includes(c.body.p_action)));
 }finally{h.w.close();}
});
test('Diagnostic button cancels stale UI results on signout and cannot run as nonstaff',async()=>{
 const h=pageHarness({delayed:true,report:{diagnostic:'cover-check-v1',apiUrl:{result:'raster_ok'},currentLoaderUrl:{result:'raster_ok'}}});
 try{
  await flush();h.w.document.getElementById('aiCoverCheck').click();await flush();h.hooks.user(null);h.release();await flush();const output=h.w.document.getElementById('aiCoverCheckResult');assert.equal(output.hidden,true);assert.equal(output.textContent,'');
  const count=h.calls.length;h.w.document.getElementById('aiCoverCheck').click();await flush();assert.equal(h.calls.length,count);
 }finally{h.w.close();}
});
test('Diagnostic button shows authorization failure without treating it as a CDN result',async()=>{
 const h=pageHarness({status:403,report:{error:'Staff authorization required'}});
 try{await flush();h.w.document.getElementById('aiCoverCheck').click();await flush();const text=h.w.document.getElementById('aiCoverCheckResult').textContent;assert.match(text,/Проверка не выполнена/);assert.match(text,/Staff authorization required/);assert.ok(!text.includes('raster_ok'));}finally{h.w.close();}
});

test('Official CDN probe is fixed to a fetched Databank asset, bounded, no credentials, no redirects, no Storage mutations',async()=>{
 const {createCoverCheck}=await mod;const calls=[];
 const handler=createCoverCheck({...config,checkOfficial:true},{network:async(url,options)=>{
  calls.push(url);assert.equal(options.headers.Authorization,undefined);assert.equal(options.headers.apikey,undefined);assert.equal(options.method,undefined);
  if(url.startsWith('https://starwars.fandom.com/'))return pages();
  if(url.startsWith('https://static.wikia.nocookie.net/'))return new Response('Forbidden',{status:403,headers:{'content-type':'text/html'}});
  assert.equal(url,'https://lumiere-a.akamaihd.net/v1/images/coruscant-main_d2fad5f2.jpeg?region=245%2C0%2C1430%2C804&width=1280');assert.equal(options.redirect,'manual');
  return new Response(Uint8Array.from([255,216,255,0]),{headers:{'content-type':'image/jpeg'}});
 }});
 const report=await (await handler(request())).json();assert.equal(report.apiUrl.http,403);assert.equal(report.currentLoaderUrl.http,403);assert.equal(report.officialCdn.result,'raster_ok');assert.equal(report.officialCdn.http,200);assert.equal(calls.length,4);assert.equal(report.changesMade,false);
});
