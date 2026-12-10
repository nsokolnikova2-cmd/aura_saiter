const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM,VirtualConsole}=require('jsdom');
const {PGlite}=require('@electric-sql/pglite');
const createCloud=require('../vendor/cloud-sync');
const initial=require('../state.json');
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
const clone=x=>JSON.parse(JSON.stringify(x));
async function until(predicate) {
  const deadline=Date.now()+7000;
  while(!predicate()) {if(Date.now()>deadline) throw new Error('Timed out waiting for SQL-backed UI');await new Promise(resolve=>setTimeout(resolve,10));}
}

for(const multi of [false,true])test(`isolated DOM clients + actual cloud/SQL: polls, lost ACK, profile update and reload; multi=${multi}`,async()=>{
  const db=new PGlite();
  const pages=[];
  try {
    await db.exec(`create role anon;create role authenticated;create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      insert into auth.users values('${ids[0]}'),('${ids[1]}');`);
    await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
    if(multi){await db.query('insert into public.voc_profiles(id,username,is_admin) values($1,$2,true)',[ids[0],'Dofri Sanders']);await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));await db.exec(fs.readFileSync('cloud/polls-upgrade.sql','utf8'));}
    const state=clone(initial);
    state.articles['post-1'].issuePoll.id='persisted-lead-poll';
    state.articles['post-1'].issuePoll.baseLeft=65;state.articles['post-1'].issuePoll.baseRight=35;
    if(multi)state.articles['post-1'].issuePoll.options=[{id:'left',label:'Первый'},{id:'right',label:'Второй'},{id:'option-3',label:'Третий'}];
    state.poll=clone(state.articles['post-1'].issuePoll); // This is what commitStateImmediate persists.
    await db.query('update public.voc_room set state=$1::jsonb',[JSON.stringify(state)]);
    let serial=Promise.resolve(), loseAck=false;
    const backend=async(url,options={})=>{
      if(!url.includes('/rest/v1/')) return {ok:true,json:async()=>clone(state)};
      const run=async()=>{
        const index=options.headers.Authorization==='Bearer token-0'?0:options.headers.Authorization==='Bearer token-1'?1:null;
        const uid=index===null?null:ids[index], body=JSON.parse(options.body);
        await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid||'']);
        await db.exec('set role '+(uid?'authenticated':'anon'));
        let value;
        try {
          if(url.endsWith('voc_me')) value=(await db.query('select public.voc_me($1,$2) as result',[body.p_username,body.p_role])).rows[0].result;
          else if(url.endsWith('voc_access_me')&&multi) value=(await db.query('select public.voc_access_me() as result')).rows[0].result;
          else if(url.endsWith('voc_profile_update')) value=(await db.query('select public.voc_profile_update($1,$2,$3,$4,$5) as result',[body.p_username,body.p_bio,body.p_location,body.p_avatar_data,body.p_role??null])).rows[0].result;
          else if(url.endsWith('voc_public_profiles')) value=(await db.query('select public.voc_public_profiles($1::uuid[],$2::jsonb) as result',[body.p_ids,JSON.stringify(body.p_known)])).rows[0].result;
          else if(url.endsWith('voc_snapshot')) value=(await db.query('select public.voc_snapshot($1) as result',[body.p_since])).rows[0].result;
          else if(url.endsWith('voc_poll_vote')) value=(await db.query('select public.voc_poll_vote($1::jsonb,$2) as result',[JSON.stringify(body.p_event),body.p_expected])).rows[0].result;
          else if(url.endsWith('voc_apply')) value=(await db.query('select public.voc_apply($1::jsonb,$2) as result',[JSON.stringify(body.p_event),body.p_expected])).rows[0].result;
          else throw new Error('Unexpected endpoint');
        } finally {await db.exec('reset role');}
        if((url.endsWith('voc_apply')||url.endsWith('voc_poll_vote'))&&loseAck){loseAck=false;throw new Error('lost ACK after commit');}
        return {ok:true,status:200,json:async()=>value};
      };
      const operation=serial.then(run);serial=operation.catch(()=>{});return operation;
    };
    async function page(index) {
      const errors=[], vc=new VirtualConsole();vc.on('jsdomError',err=>errors.push(err.message));
      const dom=new JSDOM(fs.readFileSync('index.html','utf8'),{url:'https://site.test/',runScripts:'outside-only',virtualConsole:vc});
      pages.push(dom);
      const w=dom.window;
      w.scrollTo=()=>{};w.confirm=()=>true;w.fetch=backend;
      w.VOC_SYNC_CONFIG={supabase:{url:'https://project.supabase.co',publishableKey:'sb_publishable_test'}};
      w.VocProfile=require('../vendor/profile-model');
      w.VocPortal=require('../vendor/portal-model');w.VocSyncWire=require('../vendor/sync-wire');
      w.localStorage.setItem('voc_cloud_project.supabase.co_session',JSON.stringify({access_token:'token-'+index,expires_at:9999999999,user:{id:ids[index],user_metadata:{username:'Участник-'+index}}}));
      let api;
      w.VocCloudSync=(config,hooks)=>(api=createCloud(config,hooks,{fetch:backend,storage:w.localStorage,now:()=>Date.now()}));
      w.eval(fs.readFileSync('app.js','utf8'));
      await until(()=>w.document.getElementById('headerUserLabel').textContent!=='Вход');
      await until(()=>w.document.getElementById('pollBtnLeft').disabled===false);
      return {w,doc:w.document,api,errors,refresh(){w.dispatchEvent(new w.Event('online'));}};
    }
    const a=await page(0), b=await page(1);
    assert.match(a.doc.getElementById('pollSyncInfo').textContent,/persisted-lead-poll/);
    assert.match(b.doc.getElementById('pollSyncInfo').textContent,/persisted-lead-poll/);
    a.doc.getElementById('pollBtnLeft').click();
    // The click itself must not display an unconfirmed 100% result.
    assert.equal(a.doc.getElementById('pollTotal').textContent,'Участников: 0');
    await until(()=>a.doc.getElementById('pollTotal').textContent==='Участников: 1');
    b.refresh();await until(()=>b.doc.getElementById('pollTotal').textContent==='Участников: 1');
    b.doc.getElementById('pollBtnRight').click();
    await until(()=>b.doc.getElementById('pollTotal').textContent==='Участников: 2');
    a.refresh();await until(()=>a.doc.getElementById('pollTotal').textContent==='Участников: 2');
    assert.equal(a.doc.getElementById('pollLeftPct').textContent,'1 · 50%');
    assert.equal(b.doc.getElementById('pollRightPct').textContent,'1 · 50%');
    loseAck=true;
    a.doc.getElementById('pollBtnRight').click();
    await until(()=>a.doc.getElementById('syncStatusLabel').textContent.includes('lost ACK'));
    assert.equal(a.doc.getElementById('pollBtnRight').disabled,true);
    a.refresh();
    await until(()=>a.doc.getElementById('pollRightPct').textContent==='2 · 100%');
    assert.equal(a.doc.getElementById('pollTotal').textContent,'Участников: 2');
    a.doc.getElementById('pollCancelBtn').click();
    await until(()=>a.doc.getElementById('pollTotal').textContent==='Участников: 1');
    b.refresh();await until(()=>b.doc.getElementById('pollTotal').textContent==='Участников: 1');
    if(multi){
      a.doc.querySelector('[data-poll-choice="option-3"]').click();
      await until(()=>a.doc.getElementById('pollTotal').textContent==='Участников: 2');
      assert.equal(a.doc.querySelector('[data-poll-choice="option-3"]').getAttribute('aria-pressed'),'true');
      b.refresh();await until(()=>b.doc.querySelector('[data-poll-choice="option-3"]').textContent.includes('1 · 50%'));
      a.doc.getElementById('pollCancelBtn').click();await until(()=>a.doc.getElementById('pollTotal').textContent==='Участников: 1');
    }
    const reloaded=await page(1);
    assert.equal(reloaded.doc.getElementById('pollTotal').textContent,'Участников: 1');
    assert.match(reloaded.doc.getElementById('pollSyncInfo').textContent,/persisted-lead-poll/);
    a.doc.getElementById('chatInput').value='Сообщение для проверки профиля';
    a.doc.getElementById('chatForm').dispatchEvent(new a.w.Event('submit',{cancelable:true}));
    await until(()=>a.api.pendingCount===0);
    b.refresh();await until(()=>b.doc.getElementById('chatMessagesBox').textContent.includes('Сообщение для проверки профиля'));
    const avatar='data:image/jpeg;base64,/9j/2Q==';
    await a.api.saveProfile({username:'Изменённый участник',role:'Корреспондент',bio:'Описание профиля',location:'Корусант',avatarData:avatar});
    b.refresh();await until(()=>b.doc.getElementById('chatMessagesBox').textContent.includes('Изменённый участник'));
    assert.equal(b.doc.querySelector('#chatMessagesBox .profile-avatar img').src,avatar);
    b.doc.querySelector('#chatMessagesBox [data-open-profile]').click();
    await until(()=>b.doc.getElementById('memberProfileBio').textContent==='Описание профиля');
    assert.equal(b.doc.getElementById('memberProfileLocation').textContent,'Местоположение: Корусант');
    const restoredProfile=await page(0);
    assert.equal(restoredProfile.doc.getElementById('headerUserLabel').textContent,'Изменённый участник');
    restoredProfile.doc.getElementById('userAccountBtn').click();
    assert.equal(restoredProfile.doc.getElementById('profileBio').value,'Описание профиля');
    assert.equal(restoredProfile.doc.getElementById('profileRole').value,'Корреспондент');
    assert.equal(b.doc.getElementById('memberProfileRole').textContent,'Корреспондент');
    for(const p of [a,b,reloaded,restoredProfile]) assert.deepEqual(p.errors,[]);
  } finally {for(const page of pages) page.window.close();await db.close();}
});
