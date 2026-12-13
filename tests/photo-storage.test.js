const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
const {PGlite}=require('@electric-sql/pglite');
const createStorage=require('../vendor/media-storage');
const ids=['a1111111-1111-4111-8111-111111111111','b2222222-2222-4222-8222-222222222222','c3333333-3333-4333-8333-333333333333'];

async function database(withStorage=true){
 const db=new PGlite();
 await db.exec("create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(let i=0;i<ids.length;i++){await db.query('insert into auth.users values($1)',[ids[i]]);await db.query('insert into public.voc_profiles(id,username,is_admin) values($1,$2,$3)',[ids[i],i?'Участник '+i:'Dofri Sanders',i===0]);}
 await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
 await db.query("update public.voc_profiles set access_role='editor' where id=$1",[ids[1]]);
 if(withStorage)await db.exec(`create schema storage;
  create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
  create table storage.objects(id serial primary key,bucket_id text,name text);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as $$select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1]$$;
  grant usage on schema storage to authenticated;grant insert,select on storage.objects to authenticated;grant usage on sequence storage.objects_id_seq to authenticated;`);
 return db;
}
async function insertAs(db,index,bucket,name){
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[ids[index]]);await db.exec('set role authenticated');
 try{await db.query('insert into storage.objects(bucket_id,name) values($1,$2)',[bucket,name]);}finally{await db.exec('reset role');}
}

test('Photo storage SQL: public photo bucket, staff upload only into their own folder, repeatable; harmless without Storage',async()=>{
 const db=await database();try{
  const sql=fs.readFileSync('cloud/photo-storage-upgrade.sql','utf8');
  await db.exec(sql);await db.exec(sql);
  const bucket=(await db.query("select * from storage.buckets where id='voc-images'")).rows[0];
  assert.equal(bucket.public,true);assert.equal(Number(bucket.file_size_limit),5242880);assert.deepEqual([...bucket.allowed_mime_types],['image/jpeg','image/webp','image/png']);
  assert.ok((await db.query("select 1 from storage.buckets where id='voc-videos'")).rows.length,'video bucket ensured too');
  await insertAs(db,0,'voc-images',ids[0]+'/photo.webp');
  await insertAs(db,1,'voc-images',ids[1]+'/photo.jpg');
  await assert.rejects(insertAs(db,1,'voc-images',ids[0]+'/foreign.jpg'),/row-level security/,'not into another person\'s folder');
  await assert.rejects(insertAs(db,2,'voc-images',ids[2]+'/member.jpg'),/row-level security/,'ordinary members cannot upload');
  await insertAs(db,1,'voc-videos',ids[1]+'/clip.mp4');
 }finally{await db.close();}
 const bare=await database(false);try{
  // No storage schema (or no rights): the installer must keep going.
  await bare.exec(fs.readFileSync('cloud/photo-storage-upgrade.sql','utf8'));
  assert.equal((await bare.query("select to_regprocedure('public.voc_storage_staff()') is not null ok")).rows[0].ok,true);
 }finally{await bare.close();}
});

test('Photo upload client: binary photo into own folder, year-long cache, staff only, clear errors',async()=>{
 const user={key:'user-id',accessRole:'editor'};let call;
 const storage=createStorage({url:'https://project.supabase.co',publishableKey:'sb_publishable_x'},{user:()=>user,token:async()=>'tok'},{random:()=>'rnd',fetch:async(url,options)=>{call={url,options};return {ok:true};}});
 const blob=new Blob([new Uint8Array(1000)],{type:'image/webp'});
 assert.equal(await storage.uploadPhoto(blob),'https://project.supabase.co/storage/v1/object/public/voc-images/user-id/rnd.webp');
 assert.equal(call.options.body,blob);assert.equal(call.options.headers['cache-control'],'max-age=31536000');assert.equal(call.options.headers['x-upsert'],'false');
 await assert.rejects(storage.uploadPhoto(new Blob(['x'],{type:'image/svg+xml'})),/JPEG/);
 await assert.rejects(storage.uploadPhoto(new Blob([new Uint8Array(6*1024*1024)],{type:'image/jpeg'})),/5 МБ/);
 await assert.rejects(createStorage({url:'https://project.supabase.co',publishableKey:'k'},{user:()=>({key:'m',accessRole:'member'}),token:async()=>'t'}).uploadPhoto(blob),/редактору/);
 const missing=createStorage({url:'https://project.supabase.co',publishableKey:'k'},{user:()=>user,token:async()=>'t'},{random:()=>'r',fetch:async()=>({ok:false,status:400,json:async()=>({message:'Bucket not found'})})});
 await assert.rejects(missing.uploadPhoto(blob),/установщик/);
});

function imageContext(){
 // Minimal browser: decoded 4000×3000 photo; encoded size proportional to pixels × quality.
 const made=[];
 const canvas=()=>{const c={width:0,height:0,getContext:()=>({fillRect(){},drawImage(){}}),
  toBlob(cb,type,quality){made.push({type,width:c.width,height:c.height});cb(new Blob([new Uint8Array(Math.round(c.width*c.height*quality*.35))],{type:type==='image/webp'?'image/webp':'image/jpeg'}));},
  toDataURL(){return 'data:image/jpeg;base64,'+'A'.repeat(Math.min(260000,Math.round(c.width*c.height/10)));}};return c;};
 const context=vm.createContext({Blob,Uint8Array,atob,setTimeout,URL,createImageBitmap:async()=>({width:4000,height:3000,close(){}}),document:{createElement:()=>canvas()}});
 vm.runInContext(fs.readFileSync('vendor/image-tools.js','utf8'),context);
 return {tools:context.VocImageTools,made};
}
test('Photo processing: high-quality copy ≤1600 px / ≤900 KB goes to storage; falls back to the small embedded photo with one notice',async()=>{
 const file={type:'image/jpeg',size:12*1024*1024};
 let {tools,made}=imageContext();
 assert.match(await tools.read(file),/^data:image\/jpeg;base64,/,'no storage configured: old embedded format');
 let uploaded;tools.configure({upload:async blob=>{uploaded=blob;return 'https://project.supabase.co/storage/v1/object/public/voc-images/u/p.webp';}});
 assert.equal(await tools.read(file),'https://project.supabase.co/storage/v1/object/public/voc-images/u/p.webp');
 assert.ok(uploaded.size<=900*1024&&uploaded.size>0);assert.equal(uploaded.type,'image/webp');
 const last=made.filter(x=>x.type==='image/webp').at(-1);assert.ok(Math.max(last.width,last.height)<=1600);assert.equal(Math.round(last.width/last.height*100),133,'aspect ratio kept');
 const notices=[];tools.configure({upload:async()=>{throw Error('offline');},fallback:error=>notices.push(error.message)});
 assert.match(await tools.read(file),/^data:image\/jpeg/);assert.match(await tools.read(file),/^data:image\/jpeg/);assert.deepEqual(notices,['offline']);
 await assert.rejects(tools.read({type:'image/gif',size:10}),/JPEG/);await assert.rejects(tools.read({type:'image/png',size:26*1024*1024}),/25 МБ/);
 const blob=tools.dataUrlToBlob('data:image/png;base64,iVBORw0KGgo=');assert.equal(blob.type,'image/png');assert.equal(blob.size,8);
 assert.equal(tools.dataUrlToBlob('javascript:alert(1)'),null);assert.equal(tools.isEmbedded('data:image/webp;base64,AAAA'),true);assert.equal(tools.isEmbedded('https://x'),false);
});

test('State cache (IndexedDB) is best-effort: no IndexedDB means no cache, never an error',async()=>{
 const context=vm.createContext({setTimeout,clearTimeout,Promise});
 vm.runInContext(fs.readFileSync('vendor/state-cache.js','utf8'),context);
 assert.equal(await context.VocStateCache.get(50),null);
 context.VocStateCache.put({version:4,articles:{}});await new Promise(r=>setTimeout(r,800));
});
