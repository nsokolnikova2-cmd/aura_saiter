const {test}=require('node:test');
const assert=require('node:assert/strict');
const createStorage=require('../vendor/media-storage');
const config={url:'https://project.supabase.co',publishableKey:'sb_publishable_example'};
const user={key:'user-id',isAdmin:true};
const auth={user:()=>user,token:async()=>'user-token'};

test('media: binary upload, opaque filename, public playback URL, no base64 or privileged key',async()=>{
  const file={size:49*1024*1024,type:'video/mp4',name:'private filename.mp4'};
  let call;
  const storage=createStorage(config,auth,{random:()=> 'opaque-id',fetch:async(url,options)=>{call={url,options};return {ok:true};}});
  const url=await storage.upload(file);
  assert.equal(url,'https://project.supabase.co/storage/v1/object/public/voc-videos/user-id/opaque-id.mp4');
  assert.equal(call.options.body,file);
  assert.equal(call.options.headers.Authorization,'Bearer user-token');
  assert.equal(call.options.headers['x-upsert'],'false');
  assert.ok(!call.url.includes('private'));
});

test('media: local limits/roles checked before network and server failures are not reported as success',async()=>{
  let calls=0;
  const env={random:()=> 'id',fetch:async()=>{calls++;return {ok:false,status:400,json:async()=>({message:'Bucket not found'})};}};
  const storage=createStorage(config,auth,env);
  await assert.rejects(storage.upload({size:51*1024*1024,type:'video/mp4'}),/50 МБ/);
  await assert.rejects(storage.upload({size:1,type:'text/html'}),/MP4/);
  await assert.rejects(createStorage(config,{...auth,user:()=>({isAdmin:false})},env).upload({size:1,type:'video/mp4'}),/редактору/);
  assert.equal(calls,0);
  await assert.rejects(storage.upload({size:10,type:'video/mp4'}),/storage.sql/);
  assert.equal(calls,1);
  const capped=createStorage({...config,maximumBytes:200*1024*1024},auth,env);
  assert.equal(capped.maximumBytes,100*1024*1024);
});

test('media: shadow editors upload videos into shadow/<account> (the database checks the shadow-editor right)',async()=>{
  let call;const storage=createStorage(config,{user:()=>({key:'shadow-user'}),token:async()=>'t'},{random:()=>'vid',fetch:async(url,options)=>{call={url,options};return {ok:true};}});
  await assert.rejects(storage.upload({size:1,type:'video/mp4'}),/редактору/,'main-site upload still needs a site editor');
  const url=await storage.upload({size:10,type:'video/webm'},{folder:'shadow'});
  assert.equal(url,'https://project.supabase.co/storage/v1/object/public/voc-videos/shadow/shadow-user/vid.webm');assert.match(call.url,/\/voc-videos\/shadow\/shadow-user\/vid\.webm$/);
});
