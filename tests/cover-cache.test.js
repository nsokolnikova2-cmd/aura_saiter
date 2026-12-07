const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {PGlite}=require('@electric-sql/pglite');
const image={title:'File:Coruscant city.png',url:'https://static.wikia.nocookie.net/starwars/images/a/ab/Coruscant_city.png/revision/latest/scale-to-width-down/1280',source:'https://starwars.fandom.com/wiki/File%3ACoruscant_city.png',credit:'См. источник',license:'Несвободное изображение; разрешение не подтверждено',mime:'image/png'};
const png=Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,0]);
const modulePromise=import('../supabase/functions/ai-editor/cover-cache.mjs');
async function cacheDb(){const db=new PGlite();await db.exec('create role anon;create role authenticated;create role service_role;create schema voc_private');await db.exec(fs.readFileSync('cloud/ai-cover-cache.sql','utf8'));return db;}
async function rpc(db,action,data){await db.exec('set role service_role');try{return (await db.query('select public.voc_ai_cover_cache($1,$2::jsonb) as r',[action,JSON.stringify(data)])).rows[0].r;}finally{await db.exec('reset role');}}

test('Cover mirror: bounded raster stream rejects HTML, SVG, oversized and mismatched bodies before upload',async()=>{
 const {boundedImage}=await modulePromise;
 assert.equal((await boundedImage(new Response(png,{headers:{'content-type':'image/png'}}))).bytes.length,png.length);
 for(const res of [new Response('<html>denied</html>',{headers:{'content-type':'text/html'}}),new Response('<svg/>',{headers:{'content-type':'image/svg+xml'}}),new Response('<html>denied</html>',{headers:{'content-type':'image/png'}}),new Response(png,{headers:{'content-type':'image/png','content-length':String(2097153)}}),new Response(new Uint8Array(100),{headers:{'content-type':'image/png'}})])await assert.rejects(boundedImage(res),/AI_IMAGE_DOWNLOAD_FAILED/);
 await assert.rejects(boundedImage(new Response(new Uint8Array(100),{headers:{'content-type':'image/png'}}),50),/AI_IMAGE_DOWNLOAD_FAILED/);
});

test('Cover cache SQL: service-only reservations, idempotence, expiry and strict 64 MiB / 256-object cap',async()=>{
 const db=await cacheDb();try{
  const path='a'.repeat(64)+'.png';
  for(const role of ['anon','authenticated']){await db.exec('set role '+role);await assert.rejects(db.query("select public.voc_ai_cover_cache('get',$1::jsonb)",[JSON.stringify({path})]),/permission denied/);await db.exec('reset role');}
  assert.equal((await rpc(db,'get',{path})).ready,false);let reservation=await rpc(db,'reserve',{path,bytes:12});assert.ok(reservation.lease);
  assert.equal((await rpc(db,'reserve',{path,bytes:12})).busy,true);await assert.rejects(rpc(db,'complete',{path,lease:null}),/AI_IMAGE_STORAGE_FAILED/);
  await rpc(db,'complete',{path,lease:reservation.lease});assert.equal((await rpc(db,'get',{path})).ready,true);assert.equal((await rpc(db,'reserve',{path,bytes:100})).ready,true);
  await db.exec('delete from voc_private.ai_cover_cache');
  for(let n=0;n<32;n++)await rpc(db,'reserve',{path:n.toString(16).padStart(64,'0')+'.png',bytes:2097152});
  await assert.rejects(rpc(db,'reserve',{path:'b'.repeat(64)+'.png',bytes:1}),/AI_IMAGE_STORAGE_FULL/);
  await db.exec('delete from voc_private.ai_cover_cache');
  await db.exec("insert into voc_private.ai_cover_cache(path,bytes) select lpad(to_hex(n),64,'0')||'.png',1 from generate_series(1,256) n");
  await assert.rejects(rpc(db,'reserve',{path:'b'.repeat(64)+'.png',bytes:1}),/AI_IMAGE_STORAGE_FULL/);
  await assert.rejects(rpc(db,'reserve',{path:'../evil.svg',bytes:1}),/AI_IMAGE_STORAGE_FAILED/);
 }finally{await db.close();}
});

test('Cover mirror: fixed upstream, no credential leak, same-project Storage, no browser CDN URL, dedup without repeat downloads',async()=>{
 const {createCoverMirror,isMirroredStarWarsMedia,mirroredCoverUrl}=await modulePromise;const db=await cacheDb();try{
  let downloads=0,uploads=0;const network=async(url,options)=>{
   if(new URL(url).hostname==='static.wikia.nocookie.net'){downloads++;assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,undefined);assert.equal(options.headers.apikey,undefined);return new Response(png,{headers:{'content-type':'image/png'}});}
   assert.ok(url.startsWith('https://project.supabase.co/storage/v1/object/voc-ai-covers/'));assert.equal(options.headers.Authorization,'Bearer SERVICE');assert.equal(options.redirect,'error');assert.deepEqual(options.body,png);uploads++;return Response.json({ok:true});
  };
  const mirror=createCoverMirror({supabase:'https://project.supabase.co',serviceKey:'SERVICE',network,cacheRpc:(action,data)=>rpc(db,action,data)});
  const stored=await mirror(image);assert.equal(new URL(stored.url).origin,'https://project.supabase.co');assert.equal(stored.thumbnail,stored.url);assert.equal(stored.source,image.source);assert.equal(stored.license,image.license);assert.equal(downloads,1);assert.equal(uploads,1);assert.equal(isMirroredStarWarsMedia(stored,'https://project.supabase.co'),true);
  assert.equal((await mirror(image)).url,stored.url);assert.equal(downloads,1);assert.equal(uploads,1);
  assert.equal(mirroredCoverUrl(stored.url.replace('project.supabase.co','evil.test'),'https://project.supabase.co'),'');
  await assert.rejects(mirror({...image,url:image.url.replace('static.wikia.nocookie.net','evil.test')}),/AI_IMAGE_DOWNLOAD_FAILED/);assert.equal(downloads,1);
 }finally{await db.close();}
});

test('Cover mirror: upstream timeout, redirects, forbidden response, upload failure and quota do not return direct image fallback',async()=>{
 const {createCoverMirror}=await modulePromise;
 for(const mode of ['timeout','redirect','forbidden','upload','quota']){
  const mirror=createCoverMirror({supabase:'https://project.supabase.co',serviceKey:'SERVICE',cacheRpc:async(action)=>{if(action==='get')return {ready:false};if(mode==='quota')throw Error('AI_IMAGE_STORAGE_FULL');return {lease:'test-lease'};},network:async(url)=>{
   if(new URL(url).hostname==='static.wikia.nocookie.net'){if(mode==='timeout')throw Error('timeout');if(mode==='redirect')return new Response(null,{status:302,headers:{location:'https://evil.test/'}});if(mode==='forbidden')return new Response(null,{status:403});return new Response(png,{headers:{'content-type':'image/png'}});}
   return new Response(null,{status:500});
  }});
  await assert.rejects(mirror(image),mode==='quota'?/AI_IMAGE_STORAGE_FULL/:mode==='upload'?/AI_IMAGE_STORAGE_FAILED/:/AI_IMAGE_DOWNLOAD_FAILED/);
 }
});
