const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM, VirtualConsole} = require('jsdom');
const Portal = require('../vendor/portal-model');
const initial = require('../state.json');
const clone = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setImmediate(resolve));

test('portal model: latest is chronological, sections migrate and preserve explicit assignment', () => {
  const state = clone(initial);
  state.postOrder.reverse();
  assert.equal(Portal.latest(state)[0], 'post-1');
  assert.equal(Portal.sectionOf(state, state.articles['post-7']), 'army');
  assert.equal(Portal.sectionOf(state, state.articles['post-8']), 'holonet');
  state.articles.new = {id:'new',createdAt:9999999999999,sectionId:'politics',categoryLine:'ОБЩЕСТВО'};
  assert.equal(Portal.latest(state)[0], 'new');
  assert.equal(Portal.latest(state,'politics')[0], 'new');
  assert.ok(!Portal.latest(state,'society').includes('new'));
  state.postOrder.unshift('new','missing');
  assert.equal(Portal.latest(state).filter(id => id==='new').length, 1);
});

test('poll model: independent fallback ids, zero artificial votes, empty results and rounding', () => {
  const state=clone(initial);
  const a=Portal.poll(state,{id:'a'}), b=Portal.poll(state,{id:'b'});
  assert.notEqual(a.id,b.id);
  assert.equal(a.baseLeft,0);
  assert.equal(Portal.results({},'me').total,0);
  assert.equal(Portal.results({},'me').rightPct,0);
  assert.deepEqual(Portal.results({me:'left',two:'right',three:'right',bad:'other'},'me'),{
    left:1,right:2,total:3,leftPct:33,rightPct:67,mine:'left'
  });
});

async function page(isAdmin=false, state=clone(initial), options={}) {
  const errors=[];
  const virtualConsole=new VirtualConsole();
  virtualConsole.on('jsdomError',error=>errors.push(error.message));
  const dom=new JSDOM(fs.readFileSync('index.html','utf8'),{url:'https://example.test/aura_saiter/',runScripts:'outside-only',virtualConsole});
  const w=dom.window;
  const intervals=[];
  if(options.clock){w.Date.now=()=>options.clock.now;const interval=w.setInterval.bind(w);w.setInterval=(fn,delay)=>{intervals.push({fn,delay});return interval(fn,delay);};}
  const packets=[];
  let hooks;
  const serverVotes = {};
  const pending = [];
  function acknowledge(packet) {
    if (packet.type === 'vote') {
      serverVotes[packet.pollId] ||= {};
      if (packet.choice) serverVotes[packet.pollId]['user-1'] = packet.choice;
      else delete serverVotes[packet.pollId]['user-1'];
      pending.splice(pending.indexOf(packet),1);
      hooks.snapshot({state:clone(state),votes:clone(serverVotes),chat:[],discussions:[],cloudRevision:packets.length});
      hooks.settled?.();
    }
  }
  w.scrollTo=()=>{};
  w.confirm=()=>true;
  w.fetch=async()=>({ok:true,json:async()=>clone(state)});
  w.VOC_SYNC_CONFIG={supabase:{url:'https://example.supabase.co',publishableKey:'sb_publishable_test'}};
  w.VocPortal=options.clock?{...Portal,feed:(s,id)=>Portal.feed(s,id,options.clock.now),tickerPosts:s=>Portal.tickerPosts(s,options.clock.now),tickerLines:s=>Portal.tickerLines(s,options.clock.now)}:Portal;
  w.VocAccess=require('../vendor/access-model');
  w.eval(fs.readFileSync('vendor/staff-manager.js','utf8'));
  w.VocAchievements=require('../vendor/achievements');
  w.VocProfile=options.profileModel || require('../vendor/profile-model');
  w.VocSyncWire=require("../vendor/sync-wire");
  w.VocCloudSync=(_config,h)=>{
    hooks=h;
    return {ready:true,async start(){
      hooks.snapshot({state:clone(state),votes:{},chat:[],discussions:[]});
      hooks.user(options.guest?null:options.user || {key:'user-1',username:'Редактор',isAdmin});
    },
    publications:options.publications,
    auth:options.auth,resendConfirmation:options.resendConfirmation,
    get loginIdentifier(){return options.loginIdentifier||'';},
    achievements:options.achievements,
    deleteDiscussionTopic:options.deleteDiscussionTopic,
    createDiscussionTopic:options.createDiscussionTopic,
    characters:options.characters,
    selectCharacter:options.selectCharacter ? async id=>{const value=await options.selectCharacter(id);hooks.user(value);return value;} : undefined,
    createCharacter:options.createCharacter ? async name=>{const value=await options.createCharacter(name);hooks.user(value);return value;} : undefined,
    staffMembers:options.staffMembers,setAccessRole:options.setAccessRole,moderateMember:options.moderateMember,
    publicProfiles:options.profiles ? async(ids,known={})=>ids.map(id=>options.profiles[id]).filter(value=>value&&String(known[value.key])!==String(value.updatedAt)).map(clone) : undefined,
    saveProfile:options.profileSave ? async draft=>{const result=await options.profileSave(draft);hooks.user(result);return result;} : undefined,
    pendingIssues:options.pendingIssues||[],discussionTopics:clone(state.discussionTopics||[]),recoverDiscussion:options.recoverDiscussion,
    async sync(){}, get pendingVotes(){return pending;}, get pendingCount(){return pending.length;}, send(packet){packets.push(clone(packet));if(packet.type === 'vote'){pending.push(packet);if(!options.delayVotes) queueMicrotask(()=>acknowledge(packet));}}, registrationInfo:options.registrationInfo|| (async()=>({mailer_autoconfirm:true}))};
  };
  options.beforeLoad?.(w);
  w.eval(fs.readFileSync('vendor/reader-model.js','utf8'));w.eval(fs.readFileSync('vendor/link-picker.js','utf8'));
  w.eval(fs.readFileSync('vendor/publication-time.js','utf8'));
  w.eval(fs.readFileSync('app.js','utf8'));
  await tick(); await tick();
  assert.equal(errors.length,0,errors.join('\n'));
  return {w,doc:w.document,packets,hooks,errors,clockTick(){const item=intervals.find(x=>x.delay===1000&&x.fn.name==='tick');assert.ok(item,'clock callback registered');item.fn();},acknowledge:()=>pending.slice().forEach(acknowledge),close:()=>w.close()};
}

test('DOM: home lead, every section, reading article, latest snapshot does not hijack navigation',async()=>{
  const p=await page();
  try {
    assert.equal(p.doc.querySelector('.portal-featured').dataset.portalPost,'post-1');
    assert.equal(p.doc.querySelectorAll('[data-portal-section]').length,5);
    assert.equal(p.doc.querySelector('[data-create-section]'),null);
    p.doc.querySelector('[data-nav-id="army"]').click();
    assert.match(p.doc.querySelector('#portalCard').textContent,/АРМИЯ/);
    assert.ok(p.doc.querySelector('[data-portal-post="post-7"]'));
    p.doc.querySelector('[data-portal-post="post-7"]').click();
    assert.equal(p.doc.getElementById('mainArticleCard').hidden,false);
    assert.equal(p.doc.getElementById('portalCard').hidden,true);
    assert.equal(p.doc.getElementById('discussionsCard').hidden,false);
    const next=clone(initial);
    next.articles.latest={...clone(next.articles['post-1']),id:'latest',title:'Новая новость',createdAt:Date.now()};
    next.postOrder.unshift('latest'); next.activeArticleId='latest'; next.broadcastSeq=100;
    p.hooks.snapshot({state:next,votes:{},chat:[],discussions:[]});
    assert.equal(p.doc.getElementById('articleTitle').textContent,initial.articles['post-7'].title);
    p.doc.querySelector('[data-nav-id="main"]').click();
    assert.equal(p.doc.querySelector('.portal-featured').dataset.portalPost,'latest');
    assert.equal(p.errors.length,0,p.errors.join('\n'));
  } finally {p.close();}
});

test('DOM: editor creates a post in section, can move it, and feed survives reload from saved state',async()=>{
  const p=await page(true);
  let saved;
  try {
    p.doc.getElementById('editorToggleBtn').click();
    p.doc.querySelector('[data-nav-id="army"]').click();
    p.doc.querySelector('[data-create-section="army"]').click();
    assert.equal(p.doc.getElementById('npSection').value,'army');
    p.doc.getElementById('npTitle').value='Новый армейский пост';
    p.doc.getElementById('npBody').value='Первый абзац\n\nВторой абзац';
    p.doc.getElementById('npPollQuestion').value='Нужны ли подкрепления?';
    p.doc.getElementById('npPollLeft').value='Нужны';
    p.doc.getElementById('npPollRight').value='Справимся';
    p.doc.getElementById('publishNewPostBtn').click();
    saved=p.packets.filter(packet=>packet.type==='state_commit').at(-1)?.state;
    assert.ok(saved);
    const id=saved.postOrder[0];
    assert.equal(saved.articles[id].sectionId,'army');
    assert.equal(saved.articles[id].issuePoll.baseLeft,0);
    assert.equal(saved.articles[id].issuePoll.question,'Нужны ли подкрепления?');
    assert.equal(saved.articles[id].issuePoll.leftLabel,'Нужны');
    const select=p.doc.getElementById('articleSectionSelect');
    select.value='politics'; select.dispatchEvent(new p.w.Event('change'));
    saved=p.packets.filter(packet=>packet.type==='state_commit').at(-1).state;
    assert.equal(saved.articles[id].sectionId,'politics');
    p.doc.querySelector('[data-nav-id="politics"]').click();
    assert.ok(p.doc.querySelector(`[data-portal-post="${id}"]`));
    p.doc.querySelector('[data-nav-id="army"]').click();
    assert.equal(p.doc.querySelector(`[data-portal-post="${id}"]`),null);
    assert.equal(p.errors.length,0,p.errors.join('\n'));
  } finally {p.close();}
  const reloaded=await page(false,saved);
  try {
    assert.match(reloaded.doc.querySelector('.portal-featured').textContent,/Новый армейский пост/);
    reloaded.doc.querySelector('[data-nav-id="politics"]').click();
    assert.match(reloaded.doc.querySelector('#portalCard').textContent,/Новый армейский пост/);
  } finally {reloaded.close();}
});

test('DOM: polls start at zero, select/change/cancel, snapshot totals, editor changes reset poll identity',async()=>{
  const p=await page(true);
  try {
    assert.equal(p.doc.getElementById('pollTotal').textContent,'Участников: 0');
    p.doc.getElementById('pollBtnLeft').click();
    await tick();
    assert.equal(p.packets.at(-1).type,'vote');
    assert.equal(p.packets.at(-1).choice,'left');
    assert.equal(p.doc.getElementById('pollBtnLeft').getAttribute('aria-pressed'),'true');
    p.doc.getElementById('pollBtnRight').click();
    await tick();
    assert.equal(p.doc.getElementById('pollTotal').textContent,'Участников: 1');
    p.doc.getElementById('pollCancelBtn').click();
    await tick();
    assert.equal(p.packets.at(-1).choice,null);
    assert.equal(p.doc.getElementById('pollTotal').textContent,'Участников: 0');
    const pid=initial.articles['post-1'].issuePoll.id;
    p.hooks.snapshot({state:clone(initial),votes:{[pid]:{a:'left',b:'right',c:'left'}},chat:[],discussions:[]});
    assert.equal(p.doc.getElementById('pollTotal').textContent,'Участников: 3');
    assert.equal(p.doc.getElementById('pollLeftPct').textContent,'2 · 67%');
    p.doc.getElementById('editorToggleBtn').click();
    p.doc.getElementById('editPollVotesBtn').click();
    p.doc.getElementById('psQuestion').value='Новый вопрос?';
    p.doc.getElementById('savePollCfgBtn').click();
    const saved=p.packets.filter(packet=>packet.type==='state_commit').at(-1).state;
    assert.notEqual(saved.articles['post-1'].issuePoll.id,pid);
    assert.equal(p.doc.getElementById('pollTotal').textContent,'Участников: 0');
    assert.equal(p.errors.length,0,p.errors.join('\n'));
  } finally {p.close();}
});

test('DOM: section pagination, empty state and safe text in home titles',async()=>{
  const state=clone(initial);
  const title='<img src=x onerror="alert(1)">';
  for(let i=0;i<13;i++) state.articles['army-'+i]={...clone(state.articles['post-7']),id:'army-'+i,title:i===12?title:'Публикация '+i,createdAt:Date.now()+i,sectionId:'army'};
  // Leave the existing articles out of postOrder on purpose: latest must still include them.
  const p=await page(false,state);
  try {
    assert.match(p.doc.querySelector('.portal-featured').textContent,/<img src=x/);
    assert.equal(p.doc.querySelector('.portal-featured [onerror]'),null);
    p.doc.querySelector('[data-nav-id="army"]').click();
    assert.equal(p.doc.querySelectorAll('#portalCard [data-portal-post]').length,9);
    p.doc.querySelector('[data-section-page="2"]').click();
    assert.equal(p.doc.querySelectorAll('#portalCard [data-portal-post]').length,5);
    assert.match(p.doc.querySelector('.portal-pagination').textContent,/2 \/ 2/);
    assert.equal(p.errors.length,0,p.errors.join('\n'));
  } finally {p.close();}
  state.articles={}; state.postOrder=[];
  const empty=await page(false,state);
  try {
    assert.match(empty.doc.getElementById('portalCard').textContent,/Новостей пока нет/);
    assert.equal(empty.doc.getElementById('pollCard').hidden,true);
    empty.doc.querySelector('[data-nav-id="holonet"]').click();
    assert.match(empty.doc.getElementById('portalCard').textContent,/пока нет публикаций/);
  } finally {empty.close();}
});

test('DOM: legacy shared poll ids are separated, no cross-article vote leakage',async()=>{
  const state=clone(initial);
  state.articles['post-2'].issuePoll.id=state.articles['post-1'].issuePoll.id;
  const p=await page(false,state);
  try {
    p.doc.getElementById('pollBtnLeft').click();
    await tick();
    const firstId=p.packets.at(-1).pollId;
    p.doc.querySelector('[data-portal-post="post-2"]').click();
    assert.equal(p.doc.getElementById('pollTotal').textContent,'Участников: 0');
    p.doc.getElementById('pollBtnRight').click();
    await tick();
    assert.notEqual(p.packets.at(-1).pollId,firstId);
    assert.equal(p.doc.getElementById('pollTotal').textContent,'Участников: 1');
  } finally {p.close();}
});

test('DOM: fresh visitors see home despite historical broadcast; explicit new broadcast still opens article',async()=>{
  const state=clone(initial);
  state.broadcastRequestId='historical';
  state.activeArticleId='post-7';
  const p=await page(false,state);
  try {
    assert.equal(p.doc.getElementById('portalCard').hidden,false);
    assert.equal(p.doc.querySelector('.portal-featured').dataset.portalPost,'post-1');
    const live=clone(state); live.broadcastRequestId='new-explicit-request';
    p.hooks.snapshot({state:live,votes:{},chat:[],discussions:[]});
    assert.equal(p.doc.getElementById('mainArticleCard').hidden,false);
    assert.equal(p.doc.getElementById('articleTitle').textContent,state.articles['post-7'].title);
  } finally {p.close();}
});

test('taxonomy: nested feeds, rename/move cycle protection, safe deletion without restoring deleted defaults',()=>{
  const state=clone(initial);
  Portal.saveSection(state,{id:'squad',label:'Подразделения',parentId:'army'});
  Portal.saveSection(state,{id:'news-squad',label:'Новости части',parentId:'squad'});
  state.articles.nested={id:'nested',sectionId:'news-squad',createdAt:Date.now()};
  assert.ok(Portal.latest(state,'army').includes('nested'));
  assert.ok(Portal.latest(state,'squad').includes('nested'));
  assert.ok(!Portal.latest(state,'politics').includes('nested'));
  assert.throws(()=>Portal.saveSection(state,{id:'army',label:'Армия',parentId:'news-squad'}),/внутрь/);
  assert.throws(()=>Portal.saveSection(state,{id:'other',label:'подразделения',parentId:'army'}),/название уже/);
  Portal.saveSection(state,{id:'squad',label:'Военные подразделения',parentId:'army'});
  assert.equal(Portal.sections(state).find(s=>s.id==='squad').label,'Военные подразделения');
  Portal.removeSection(state,'army','society');
  assert.ok(!Portal.sections(state).some(s=>['army','squad','news-squad'].includes(s.id)));
  assert.equal(state.articles.nested.sectionId,'society');
  assert.equal(state.articles['post-7'].sectionId,'society');
  assert.ok(state.articles['post-7']);
});

test('DOM: manage sections/subsections, publish there, rename and delete with post transfer',async()=>{
  const p=await page(true);
  try {
    p.doc.getElementById('editorToggleBtn').click();
    p.doc.getElementById('manageSectionsBtn').click();
    p.doc.querySelector('[data-section-child="army"]').click();
    assert.equal(p.doc.getElementById('sectionParent').value,'army');
    p.doc.getElementById('sectionName').value='Гарнизоны';
    p.doc.getElementById('saveSectionBtn').click();
    const saved=p.packets.filter(packet=>packet.type==='state_commit').at(-1).state;
    const child=saved.navItems.find(s=>s.label==='Гарнизоны');
    assert.equal(child.parentId,'army');
    p.doc.getElementById('utilityModal').hidden=true;
    p.doc.querySelector('[data-nav-id="army"]').click();
    p.doc.querySelector(`[data-nav-id="${child.id}"]`).click();
    p.doc.querySelector(`[data-create-section="${child.id}"]`).click();
    assert.equal(p.doc.getElementById('npSection').value,child.id);
    p.doc.getElementById('npTitle').value='Сводка гарнизона';
    p.doc.getElementById('publishNewPostBtn').click();
    const post=p.packets.filter(packet=>packet.type==='state_commit').at(-1).state.postOrder[0];
    p.doc.querySelector('[data-nav-id="army"]').click();
    assert.ok(p.doc.querySelector(`[data-portal-post="${post}"]`));
    p.doc.getElementById('manageSectionsBtn').click();
    p.doc.querySelector(`[data-section-edit="${child.id}"]`).click();
    p.doc.getElementById('sectionName').value='Новости гарнизонов';
    p.doc.getElementById('saveSectionBtn').click();
    assert.match(p.doc.querySelector(`[data-nav-id="${child.id}"]`).textContent,/Новости гарнизонов/);
    p.doc.querySelector('[data-section-remove="army"]').click();
    p.doc.getElementById('sectionMoveTarget').value='society';
    p.doc.getElementById('confirmRemoveSection').click();
    const final=p.packets.filter(packet=>packet.type==='state_commit').at(-1).state;
    assert.equal(final.articles[post].sectionId,'society');
    assert.equal(p.doc.querySelector('[data-nav-id="army"]'),null);
    assert.equal(p.doc.querySelector(`[data-nav-id="${child.id}"]`),null);
    assert.deepEqual(p.errors,[]);
  } finally {p.close();}
});

test('DOM: pending vote cannot invent confirmed counts, vote remains disabled until SQL snapshot and ACK',async()=>{
  const p=await page(false,clone(initial),{delayVotes:true});
  try {
    p.doc.getElementById('pollBtnLeft').click();
    assert.equal(p.doc.getElementById('pollTotal').textContent,'Участников: 0');
    assert.match(p.doc.getElementById('pollStatus').textContent,/отправляется/);
    assert.equal(p.doc.getElementById('pollBtnLeft').disabled,true);
    p.doc.getElementById('pollBtnRight').click();
    assert.equal(p.packets.filter(packet=>packet.type==='vote').length,1);
    p.acknowledge();await tick();
    assert.equal(p.doc.getElementById('pollTotal').textContent,'Участников: 1');
    assert.equal(p.doc.getElementById('pollBtnLeft').disabled,false);
  } finally {p.close();}
});


test('DOM: cloud video upload error is visible, retry attaches public URL without reading video as base64',async()=>{
  const p=await page(true);
  try {
    p.doc.getElementById('editorToggleBtn').click();
    p.doc.querySelector('[data-portal-post="post-1"]').click();
    p.doc.getElementById('btnAttachVideo').click();
    assert.match(p.doc.getElementById('uploadLocalVideoBtn').textContent,/50 МБ/);
    let fail=true, calls=0;
    p.w.FileReader=class {constructor(){throw Error('must not read video to base64');}};
    p.w.VocMediaStorage=()=>({async upload(){calls++;if(fail)throw Error('Выполните cloud/storage.sql');return 'https://project.supabase.co/storage/v1/object/public/voc-videos/u/video.mp4';}});
    const file=new p.w.File(['video bytes'],'video.mp4',{type:'video/mp4'});
    const input=p.doc.getElementById('videoFileInput');
    Object.defineProperty(input,'files',{configurable:true,value:[file]});
    p.doc.getElementById('uploadLocalVideoBtn').click();input.dispatchEvent(new p.w.Event('change'));await tick();
    assert.match(p.doc.getElementById('vidUploadStatus').textContent,/storage.sql/);
    assert.equal(p.doc.getElementById('saveVideoBtn').disabled,false);
    assert.equal(p.packets.filter(packet=>packet.type==='state_commit').length,0);
    fail=false;
    p.doc.getElementById('uploadLocalVideoBtn').click();input.dispatchEvent(new p.w.Event('change'));await tick();
    assert.match(p.doc.getElementById('vidUrlInput').value,/\/public\/voc-videos\//);
    p.doc.getElementById('saveVideoBtn').click();
    const saved=p.packets.filter(packet=>packet.type==='state_commit').at(-1).state;
    assert.match(saved.articles['post-1'].videos.at(-1).url,/https:/);
    assert.equal(calls,2);assert.deepEqual(p.errors,[]);
  } finally {p.close();}
});

test('DOM: admin legacy-base cleanup is revisioned once and never changes the canonical lead poll ID',async()=>{
  const state=clone(initial);
  state.articles['post-1'].issuePoll.baseLeft=65;
  state.articles['post-1'].issuePoll.baseRight=35;
  state.poll=clone(state.articles['post-1'].issuePoll);
  const p=await page(true,state);
  try {
    p.hooks.settled();
    const saved=p.packets.filter(packet=>packet.type==='state_commit').at(-1).state;
    assert.equal(saved.articles['post-1'].issuePoll.baseLeft,0);
    assert.equal(saved.poll.baseRight,0);
    assert.equal(saved.articles['post-1'].issuePoll.id,state.articles['post-1'].issuePoll.id);
    p.hooks.settled();
    assert.equal(p.packets.filter(packet=>packet.type==='state_commit').length,1);
  } finally {p.close();}
});

test('DOM: personal profile photo/bio/name save, failure preserves draft, confirmed header update and avatar removal',async()=>{
  const key='11111111-1111-4111-8111-111111111111',avatar='data:image/jpeg;base64,/9j/2Q==';
  let user={key,username:'Первый',role:'Гражданин',bio:'Старое описание',location:'',avatarData:'',updatedAt:1,isAdmin:false},fail=true;
  const directory={[key]:user};
  const p=await page(false,clone(initial),{user,profiles:directory,profileModel:{...require('../vendor/profile-model'),prepareAvatar:async()=>avatar},profileSave:async draft=>{
    if(fail)throw Error('Нет связи с облаком');user={...user,...draft,updatedAt:user.updatedAt+1};directory[key]=user;return user;
  }});
  try {
    p.doc.getElementById('userAccountBtn').click();
    assert.equal(p.doc.getElementById('profileUsername').value,'Первый');
    assert.equal(p.doc.querySelector('#personalProfileForm [name="isAdmin"]'),null);
    p.doc.getElementById('profileUsername').value='Новый позывной';
    p.doc.getElementById('profileBio').value='Описание <b>без HTML</b>';
    p.doc.getElementById('profileRole').value='Корреспондент';
    p.doc.getElementById('profileLocation').value='Корусант';
    Object.defineProperty(p.doc.getElementById('profilePhotoInput'),'files',{value:[new p.w.File(['photo'],'photo.png',{type:'image/png'})]});
    p.doc.getElementById('profilePhotoInput').dispatchEvent(new p.w.Event('change'));await tick();
    assert.equal(p.doc.querySelector('#profileAvatarPreview img').src,avatar);
    p.doc.getElementById('personalProfileForm').dispatchEvent(new p.w.Event('submit',{cancelable:true}));await tick();
    assert.match(p.doc.getElementById('profileSaveStatus').textContent,/Нет связи/);
    assert.equal(p.doc.getElementById('profileBio').value,'Описание <b>без HTML</b>');
    assert.equal(p.doc.getElementById('headerUserLabel').textContent,'Первый');
    fail=false;
    p.doc.getElementById('personalProfileForm').dispatchEvent(new p.w.Event('submit',{cancelable:true}));await tick();
    assert.equal(user.key,key);assert.equal(user.isAdmin,false);assert.equal(user.role,'Корреспондент');
    assert.equal(p.doc.getElementById('loggedRoleDisplay').textContent,'Статус: Корреспондент');
    assert.equal(p.doc.getElementById('headerUserLabel').textContent,'Новый позывной');
    assert.equal(p.doc.querySelector('#headerAvatar img').src,avatar);
    assert.match(p.doc.getElementById('profileSaveStatus').textContent,/сохранён/);
    p.doc.getElementById('userAccountBtn').click();
    assert.equal(p.doc.getElementById('profileBio').value,'Описание <b>без HTML</b>');
    p.doc.getElementById('profileRemovePhoto').click();
    assert.equal(p.doc.querySelector('#profileAvatarPreview img'),null);
    p.doc.getElementById('personalProfileForm').dispatchEvent(new p.w.Event('submit',{cancelable:true}));await tick();
    assert.equal(user.avatarData,'');assert.equal(p.doc.querySelector('#headerAvatar img'),null);
    p.hooks.user(null);
    assert.equal(p.doc.getElementById('profileBio').value,'');
    assert.equal(p.doc.getElementById('userGuestView').hidden,false);
    assert.deepEqual(p.errors,[]);
  }finally{p.close();}
});

test('DOM: profile changes refresh old chat authors without article rebuild; avatar opens safe public card, reply still works',async()=>{
  const first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222';
  const user={key:first,username:'Первый',role:'Гражданин',updatedAt:1};
  const profiles={[first]:user,[second]:{key:second,username:'Другой',role:'Гражданин',bio:'<img src=x onerror=alert(1)>',location:'Набу',avatarData:'data:image/jpeg;base64,/9j/2Q==',updatedAt:1}};
  const p=await page(false,clone(initial),{user,profiles});
  try {
    p.doc.querySelector('[data-portal-post="post-1"]').click();
    const body=p.doc.getElementById('articleBody'),paragraph=body.firstChild;
    const packet={state:clone(initial),chat:[{id:'a',accountKey:second,author:'Старое имя',text:'Сообщение',ts:1}],discussions:[],votes:{},profilesRevision:1};
    p.hooks.snapshot(packet);await tick();await tick();
    assert.match(p.doc.getElementById('chatMessagesBox').textContent,/Другой/);
    const button=p.doc.querySelector('#chatMessagesBox [data-open-profile]');
    button.click();await tick();
    assert.equal(p.doc.getElementById('memberProfileName').textContent,'Другой');
    assert.equal(p.doc.getElementById('memberProfileBio').textContent,'<img src=x onerror=alert(1)>');
    assert.equal(p.doc.querySelector('#memberProfileBio img'),null);
    assert.equal(p.doc.getElementById('memberProfileEditBtn').hidden,true);
    profiles[second]={...profiles[second],username:'Переименованный',updatedAt:2};
    p.hooks.snapshot({...packet,profilesRevision:2});await tick();await tick();
    assert.match(p.doc.getElementById('chatMessagesBox').textContent,/Переименованный/);
    assert.equal(p.doc.getElementById('articleBody').firstChild,paragraph);
    p.doc.querySelector('#chatMessagesBox [data-reply-nick]').click();
    assert.match(p.doc.getElementById('chatInput').value,/@Переименованный/);
    assert.deepEqual(p.errors,[]);
  }finally{p.close();}
});

function folderFixture() {
  const state=clone(initial);
  Portal.saveSection(state,{id:'squads',label:'Подразделения',parentId:'army'});
  Portal.saveSection(state,{id:'squad-news',label:'Сводки частей',parentId:'squads'});
  Portal.saveSection(state,{id:'senate-news',label:'Новости Сената',parentId:'politics'});
  state.articles['nested-story']={...clone(state.articles['post-7']),id:'nested-story',title:'Новость подраздела',sectionId:'squad-news',createdAt:Date.now()};
  state.postOrder.unshift('nested-story');
  return state;
}

function folderGroup(doc,id) {
  return doc.getElementById(doc.querySelector(`[data-nav-id="${id}"]`).getAttribute('aria-controls'));
}

test('DOM: section folders default closed; parent click opens feed/children, nested folding preserves focus and does not rewrite feed or shared state',async()=>{
  const state=folderFixture();
  const p=await page(false,state),other=await page(false,state);
  try {
    const nav=id=>p.doc.querySelector(`[data-nav-id="${id}"]`);
    assert.equal(folderGroup(p.doc,'army').hidden,true);
    assert.equal(folderGroup(p.doc,'squads').hidden,true);
    assert.equal(nav('squad-news').hasAttribute('aria-expanded'),false);
    nav('army').focus();nav('army').click();
    assert.equal(nav('army').getAttribute('aria-expanded'),'true');
    assert.equal(p.doc.activeElement,nav('army'));
    assert.equal(folderGroup(p.doc,'army').hidden,false);
    assert.equal(folderGroup(p.doc,'squads').hidden,true);
    assert.equal(folderGroup(other.doc,'army').hidden,true,'one visitor must not expand another visitor\'s menu');
    assert.match(p.doc.getElementById('portalCard').textContent,/АРМИЯ/);
    nav('squads').focus();nav('squads').click();
    assert.equal(folderGroup(p.doc,'squads').hidden,false);
    assert.equal(nav('squads').getAttribute('aria-current'),'page');
    const feed=p.doc.getElementById('portalCard').firstElementChild;
    nav('squads').click();
    assert.equal(folderGroup(p.doc,'squads').hidden,true);
    assert.equal(p.doc.getElementById('portalCard').firstElementChild,feed,'folding current parent must not rebuild its feed');
    nav('squads').click();
    nav('army').focus();nav('army').click();nav('army').click();
    assert.equal(folderGroup(p.doc,'army').hidden,true);
    nav('army').click();
    assert.equal(folderGroup(p.doc,'army').hidden,false);
    assert.equal(folderGroup(p.doc,'squads').hidden,false,'remember inner folder state while outer folder is folded');
    nav('army').click();
    const changed=clone(state);changed.siteSubtitle='Обновлённый подзаголовок';
    p.hooks.snapshot({state:changed,chat:[],discussions:[],votes:{}});
    assert.equal(folderGroup(p.doc,'army').hidden,true,'remote page updates must not reopen deliberately closed folder');
    assert.equal(p.packets.length,0,'opening/closing folders is local UI, not an editorial commit');
    assert.deepEqual(p.errors,[]);
  }finally{p.close();other.close();}
});

test('DOM: home links and articles reveal ancestor folders; remote reparent reveals new path, removal drops stale groups',async()=>{
  const state=folderFixture(),p=await page(false,state);
  try {
    p.doc.querySelector('[data-portal-section="squad-news"]').click();
    assert.equal(folderGroup(p.doc,'army').hidden,false);
    assert.equal(folderGroup(p.doc,'squads').hidden,false);
    assert.equal(p.doc.querySelector('[data-nav-id="squad-news"]').closest('[hidden]'),null);
    const moved=clone(state);Portal.saveSection(moved,{id:'squad-news',label:'Сводки частей',parentId:'politics'});
    p.hooks.snapshot({state:moved,chat:[],discussions:[],votes:{}});
    assert.equal(folderGroup(p.doc,'politics').hidden,false);
    assert.equal(folderGroup(p.doc,'politics').querySelector('[data-nav-id="squad-news"]').getAttribute('aria-current'),'page');
    p.doc.querySelector('[data-nav-id="main"]').click();
    p.doc.querySelector('[data-portal-post="nested-story"]').click();
    assert.equal(folderGroup(p.doc,'politics').hidden,false);
    assert.equal(p.doc.querySelector('[data-nav-id="squad-news"]').closest('[hidden]'),null);
    p.doc.getElementById('articleBackBtn').click();
    assert.equal(p.doc.getElementById('portalCard').hidden,false);
    const removed=clone(moved);Portal.removeSection(removed,'army','society');
    p.hooks.snapshot({state:removed,chat:[],discussions:[],votes:{}});
    assert.equal(p.doc.querySelector('[data-nav-id="army"]'),null);
    assert.equal(p.doc.querySelector('[data-nav-id="squads"]'),null);
    assert.equal(folderGroup(p.doc,'politics').hidden,false);
    assert.deepEqual(p.errors,[]);
  }finally{p.close();}
});



test('DOM RBAC: editor publishes without settings/moderation, live demotion closes editor; moderator manages participants outside editor',async()=>{
  const editor={key:'user-1',username:'Редактор',accessRole:'editor',isAdmin:false};
  const p=await page(false,clone(initial),{user:editor,staffMembers:async()=>[]});
  try{
    assert.equal(p.doc.getElementById('staffPanel').hidden,true);
    p.doc.getElementById('editorToggleBtn').click();
    assert.equal(p.doc.getElementById('editorToolbar').hidden,false);
    assert.equal(p.doc.getElementById('siteTitle').contentEditable,'false');
    assert.equal(p.doc.getElementById('manageSectionsBtn'),null);
    assert.equal(p.doc.getElementById('discordSettingsBtn'),null);
    assert.equal(p.doc.getElementById('btnBanManager').hidden,true);
    assert.equal(p.doc.getElementById('btnResetDefault').hidden,true);
    p.doc.getElementById('btnNewPost').click();
    p.doc.getElementById('npTitle').value='Публикация редактора';
    p.doc.getElementById('publishNewPostBtn').click();
    assert.ok(p.packets.some(packet=>packet.type==='state_commit'&&Object.values(packet.state.articles).some(a=>a.title==='Публикация редактора')));
    p.hooks.user({...editor,accessRole:'member'});
    assert.equal(p.doc.getElementById('editorToolbar').hidden,true);
    p.hooks.user({...editor,accessRole:'moderator'});
    assert.equal(p.doc.getElementById('staffPanel').hidden,false);
    p.doc.getElementById('staffManageBtn').click();await tick();await tick();
    assert.ok(p.doc.getElementById('staffSearch'));
    assert.equal(p.doc.getElementById('editorToolbar').hidden,true);
  }finally{p.close();}
});

test('DOM RBAC: deputy has settings/restore and role management, owner grants remain server-owned',async()=>{
  const p=await page(false,clone(initial),{user:{key:'user-1',username:'Помощник',accessRole:'deputy',isAdmin:true}});
  try{
    p.doc.getElementById('editorToggleBtn').click();
    assert.equal(p.doc.getElementById('siteTitle').contentEditable,'true');
    assert.ok(p.doc.getElementById('manageSectionsBtn'));
    assert.equal(p.doc.getElementById('btnResetDefault').hidden,false);
    assert.equal(p.doc.getElementById('staffPanel').hidden,false);
    p.hooks.user({key:'user-1',username:'Помощник',accessRole:'editor',isAdmin:false});
    assert.equal(p.doc.getElementById('staffPanel').hidden,true);
    assert.equal(p.doc.getElementById('siteTitle').contentEditable,'false');
    assert.equal(p.doc.getElementById('manageSectionsBtn'),null);
  }finally{p.close();}
});


test('DOM RBAC content boundary: an editor publication cannot run HTML or javascript embeds in a manager browser',async()=>{
  const malicious=clone(initial),article=malicious.articles['post-1'];
  article.paragraphs=['<img src=x onerror="window.pwned=true"><span class="hl-gold" onclick="window.pwned=true">News</span><script>window.pwned=true</script><strong>Safe</strong>'];
  article.videos=[{url:'javascript:window.pwned=true'}];
  article.docs=[{url:'javascript:window.pwned=true',title:'Unsafe'},{url:'data:text/html,<script>parent.pwned=true</script>',title:'Unsafe data'}];
  const p=await page(true,malicious);
  try{
    p.doc.querySelector('[data-portal-post="post-1"]').click();
    assert.equal(p.doc.querySelector('#articleBody img'),null);
    assert.equal(p.doc.querySelector('#articleBody script'),null);
    assert.equal(p.doc.querySelector('#articleBody [onclick]'),null);
    assert.equal(p.doc.querySelector('#articleBody .hl-gold').textContent,'News');
    assert.equal(p.doc.querySelector('#articleBody strong').textContent,'Safe');
    assert.equal(p.doc.querySelector('iframe[src^="javascript:"],iframe[src^="data:"],a[href^="javascript:"]'),null);
    assert.ok(!p.w.pwned);
  }finally{p.close();}
});

test('event feed: today focus outranks hot, chronological within tier, no state mutation',()=>{
 const state={articles:{a:{id:'a',createdAt:500,aiGenerated:true},b:{id:'b',createdAt:400},c:{id:'c',createdAt:10,newsPriority:'urgent'},d:{id:'d',createdAt:20,newsPriority:'important'},e:{id:'e',createdAt:30,newsPriority:'urgent'},f:{id:'f',createdAt:600,newsPriority:'<script>'}},postOrder:['a','b','c','d','e','f']};
 const before=JSON.stringify(state);
 assert.deepEqual(Portal.feed(state,null,1000),['d','e','c','f','b','a']);
 assert.equal(JSON.stringify(state),before);
 state.articles.a.newsPriority='urgent';assert.equal(Portal.feed(state,null,1000)[1],'a');assert.equal(Portal.feed(state,null,1000)[0],'d');
 assert.equal(Portal.latest(state)[0],'f','archive chronology helper remains chronological');
});

test('public editorial projection hides only legacy generated notices and preserves source and custom text',()=>{
 const notice='Вымышленная RP-новость. Подготовлено с помощью ИИ; это не сообщение о реальном событии.';
 const article={aiGenerated:true,badge:'RP · ИИ',categoryLine:'ВЫМЫШЛЕННЫЕ СОБЫТИЯ ГОЛОНЕТА',paragraphs:[notice,'Основной текст','Иллюстрация: автор, лицензия, источник.']};
 const shown=Portal.displayArticle(article);
 assert.equal(shown.badge,'РЕДАКЦИЯ');assert.equal(shown.categoryLine,'НОВОСТИ ГАЛАКТИКИ');
 assert.deepEqual(shown.paragraphs,['Основной текст','Иллюстрация: автор, лицензия, источник.']);
 assert.equal(article.paragraphs.length,3);assert.equal(article.aiGenerated,true);
 assert.equal(Portal.displayArticle({...article,aiGenerated:false}).paragraphs.length,3);
 assert.equal(Portal.displayArticle({...article,badge:'ЭКСКЛЮЗИВ'}).badge,'ЭКСКЛЮЗИВ');
});

test('DOM event hierarchy: hot lead stays first, editorial summary is immediately below, legacy AI labels are not shown to reader',async()=>{
 const state=clone(initial);const notice='Вымышленная RP-новость. Подготовлено с помощью ИИ; это не сообщение о реальном событии.';
 state.articles.hot={...clone(state.articles['post-1']),id:'hot',newsPriority:'urgent',title:'Срочная ручная новость',createdAt:Date.now()};
 state.articles.auto={...clone(state.articles['post-1']),id:'auto',aiGenerated:true,title:'Сводка',badge:'RP · ИИ',categoryLine:'ВЫМЫШЛЕННЫЕ СОБЫТИЯ ГОЛОНЕТА',paragraphs:[notice,'Текст сводки.'],createdAt:Date.now()+10000};
 state.postOrder.unshift('auto','hot');
 const p=await page(false,state);try{
  assert.equal(p.doc.querySelector('.portal-featured').dataset.portalPost,'hot');
  assert.equal(p.doc.querySelector('.portal-featured').dataset.priority,'urgent');
  const groups=[...p.doc.querySelectorAll('[data-news-group]')].map(x=>x.dataset.newsGroup);assert.equal(groups[0],'bulletin');
  const featured=p.doc.querySelector('.portal-featured');assert.equal(featured.nextElementSibling.dataset.newsGroup,'bulletin');
  assert.equal(featured.nextElementSibling.querySelector('h2').textContent,'СВОДКА РЕДАКЦИЙ');
  p.doc.querySelector('[data-portal-post="auto"]').click();
  assert.equal(p.doc.getElementById('articleBadge').textContent,'РЕДАКЦИЯ');
  assert.ok(!p.doc.getElementById('articleBody').textContent.includes(notice));
  assert.equal(p.doc.getElementById('articleAiSource'),null,'no AI notice in posts, not even for staff');
  assert.equal(p.errors.length,0,p.errors.join('\n'));
 }finally{p.close();}
});

test('DOM editor can set event priority at creation and change it on existing post; snapshot persists it',async()=>{
 const p=await page(true);try{
  p.doc.getElementById('editorToggleBtn').click();
  p.doc.querySelector('[data-create-section]').click();
  p.doc.getElementById('npPriority').value='important';
  p.doc.getElementById('npTitle').value='Особая новость';
  p.doc.getElementById('publishNewPostBtn').click();
  let saved=p.packets.filter(packet=>packet.type==='state_commit').at(-1).state;
  const id=saved.postOrder[0];assert.equal(saved.articles[id].newsPriority,'important');
  const select=p.doc.getElementById('articlePrioritySelect');select.value='urgent';select.dispatchEvent(new p.w.Event('change'));
  saved=p.packets.filter(packet=>packet.type==='state_commit').at(-1).state;
  assert.equal(saved.articles[id].newsPriority,'urgent');assert.equal(p.errors.length,0,p.errors.join('\n'));
 }finally{p.close();}
});

test('Homepage editorial summary precedes other news, latest bulletins first, main is not duplicated and displaced hot/focus join chronological events',async()=>{
 const state=clone(initial),template=clone(state.articles['post-1']);
 state.articles={
  main:{...template,id:'main',title:'Главная',newsPriority:'urgent',createdAt:10},
  otherHot:{...template,id:'otherHot',title:'Ещё срочная',newsPriority:'urgent',createdAt:9},
  important:{...template,id:'important',title:'В центре внимания',newsPriority:'important',createdAt:500},
  normal:{...template,id:'normal',title:'Остальные новости',newsPriority:'normal',createdAt:600},
  old:{...template,id:'old',title:'Предыдущая сводка',newsPriority:'bulletin',createdAt:100},
  fresh:{...template,id:'fresh',title:'Новая сводка',newsPriority:'bulletin',createdAt:200}
 };
 state.postOrder=['old','normal','main','fresh','important','otherHot'];
 for(const art of Object.values(state.articles))art.createdAt+=Date.parse(Portal.tickerDay()+'T00:00:00+03:00');
 const before=JSON.stringify(state),p=await page(false,state);
 try{
  const container=p.doc.getElementById('portalCard'),featured=container.querySelector('.portal-featured'),groups=[...container.querySelectorAll('[data-news-group]')];
  assert.equal(featured.dataset.portalPost,'important');assert.equal(featured.nextElementSibling,groups[0]);
  assert.deepEqual(groups.map(g=>g.dataset.newsGroup),['bulletin','normal']);
  assert.deepEqual([...groups[0].querySelectorAll('[data-portal-post]')].map(e=>e.dataset.portalPost),['fresh','old']);
  assert.deepEqual([...groups[1].querySelectorAll('[data-portal-post]')].map(e=>e.dataset.portalPost),['normal','main','otherHot']);
  assert.equal(container.querySelectorAll('.portal-featured').length,1);assert.ok(!groups.some(g=>g.querySelector('[data-portal-post="important"]')));
  assert.deepEqual(Portal.feed(state),['important','main','otherHot','normal','fresh','old']);assert.equal(JSON.stringify(state),before);assert.equal(p.errors.length,0);
  groups[0].querySelector('[data-portal-post="fresh"]').click();assert.equal(p.doc.getElementById('articleTitle').textContent,'Новая сводка');
 }finally{p.close();}
});

test('Homepage without bulletins has no empty summary; bulletin-only lead is never repeated in its summary',async()=>{
 const state=clone(initial);const noBulletins=await page(false,state);
 try{assert.equal(noBulletins.doc.querySelector('[data-news-group="bulletin"]'),null);}finally{noBulletins.close();}
 const template=clone(state.articles['post-1']);state.articles={one:{...template,id:'one',newsPriority:'bulletin',createdAt:2},two:{...template,id:'two',newsPriority:'bulletin',createdAt:1}};state.postOrder=['two','one'];
 const only=await page(false,state);try{assert.equal(only.doc.querySelector('.portal-featured').dataset.portalPost,'one');assert.deepEqual([...only.doc.querySelectorAll('[data-news-group="bulletin"] [data-portal-post]')].map(e=>e.dataset.portalPost),['two']);assert.equal(only.errors.length,0);}finally{only.close();}
});

test('Ticker model: homepage lead first, then only today newest first in Moscow, no mutation or repeated lead',()=>{
 const now=Date.parse('2026-12-04T22:00:00Z'),at=s=>Date.parse(s);
 const state={articles:{
  lead:{title:'Главная',newsPriority:'important',createdAt:now-1000},
  yesterday:{title:'Вчера',createdAt:at('2026-12-04T20:59:59Z')},
  midnight:{title:'Сегодня в полночь',createdAt:at('2026-12-04T21:00:00Z')},
  newest:{title:'Новая',newsPriority:'bulletin',createdAt:at('2026-12-04T21:59:00Z')},
  tomorrow:{title:'Завтра',createdAt:at('2026-12-05T21:00:00Z')},
  invalid:{title:'Без даты',createdAt:'no date'}
 },postOrder:['yesterday','midnight','lead','newest','newest','missing','tomorrow','invalid']};
 const before=JSON.stringify(state);
 assert.deepEqual(Portal.tickerPosts(state,now),['lead','newest','midnight']);
 assert.deepEqual(Portal.tickerPosts(state,at('2026-12-05T21:00:00Z')),['tomorrow']);
 assert.equal(JSON.stringify(state),before);
 assert.deepEqual(Portal.tickerPosts(state,at('2026-12-10T12:00:00Z')),['tomorrow'],'with no news today, the newest ordinary story remains');
 state.articles.lead.createdAt=now;assert.deepEqual(Portal.tickerPosts(state,now),['lead','newest','midnight']);
 assert.deepEqual(Portal.tickerPosts({articles:{},postOrder:[]},now),[]);
});

test('Ticker DOM: global lead and today remain on archive articles/sections; live publication and deletion update both loops safely',async()=>{
 const state=clone(initial),template=clone(state.articles['post-1']),now=Date.now();
 const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
 // Local site noon avoids crossing midnight when the test runs near the boundary.
 const noon=Date.parse(day+'T12:00:00+03:00');
 state.articles={
  lead:{...template,id:'lead',title:'Главная старая',newsPriority:'urgent',createdAt:noon-86400000,issueTicker:['Старая ручная строка']},
  old:{...template,id:'old',title:'Вчерашний выпуск',newsPriority:'normal',createdAt:noon-86400000},
  fresh:{...template,id:'fresh',title:'Сегодня <script>не HTML</script>',newsPriority:'bulletin',createdAt:noon},
  early:{...template,id:'early',title:'Ранняя сегодня',newsPriority:'normal',createdAt:noon-1000}
 };state.postOrder=['old','early','fresh','lead'];
 const p=await page(false,state);
 const headlines=()=>[...p.doc.querySelector('#tickerTrack > div').querySelectorAll('.voc-ticker-segment')].map(el=>el.firstChild.textContent);
 try{
  assert.deepEqual(headlines(),['Ранняя сегодня','Сегодня <script>не HTML</script>']);
  assert.equal(p.doc.querySelectorAll('#tickerTrack script').length,0);
  assert.equal(p.doc.querySelector('#tickerTrack').children[0].innerHTML,p.doc.querySelector('#tickerTrack').children[1].innerHTML);
  p.doc.querySelector('[data-portal-post="lead"]').click();assert.deepEqual(headlines(),['Ранняя сегодня','Сегодня <script>не HTML</script>']);
  const next=clone(state);delete next.articles.fresh;next.articles.new={...template,id:'new',title:'Ещё новее',createdAt:noon+1000};next.updatedAt=Date.now()+10000;
  p.hooks.snapshot({state:next,votes:{},chat:[],discussions:[]});await tick();await tick();
  assert.deepEqual(headlines(),['Ещё новее','Ранняя сегодня']);assert.equal(p.errors.length,0);
 }finally{p.close();}
});

test('Daily ticker model: expires exactly at Moscow midnight without writes, legacy snapshots cannot resurrect it',()=>{
 const now=Date.parse('2026-12-04T20:59:59Z'),midnight=Date.parse('2026-12-04T21:00:00Z');
 const state={articles:{lead:{title:'Главная',createdAt:now,issueTicker:['Старый текст']}},postOrder:['lead'],tickerItems:{mode:'daily',day:'2026-12-04',items:[' Придуманная новость ',123,'']}};
 const before=JSON.stringify(state);
 assert.equal(Portal.tickerDay(now),'2026-12-04');assert.equal(Portal.tickerDay(midnight),'2026-12-05');
 assert.deepEqual(Portal.tickerLines(state,now),['Придуманная новость']);
 assert.deepEqual(Portal.tickerLines(state,midnight),['Главная']);assert.equal(JSON.stringify(state),before);
 state.tickerItems.items=[];assert.deepEqual(Portal.tickerLines(state,now),['Главная']);
 state.tickerItems={mode:'daily',day:'2026-12-03',items:['Вчерашняя строка']};assert.deepEqual(Portal.tickerLines(state,now),['Главная']);
 state.articles={};assert.deepEqual(Portal.tickerLines(state,now),[]);
});

test('Daily ticker DOM: editor saves shared day-scoped override without changing articles; reload, unrelated commit, reset, role guard',async()=>{
 const p=await page(false,clone(initial),{user:{key:'user-1',username:'Редактор',accessRole:'editor'}});let saved;
 const headlines=doc=>[...doc.querySelectorAll('#tickerTrack > div:first-child .voc-ticker-segment')].map(el=>el.firstChild.textContent);
 try{
  p.doc.getElementById('editorToggleBtn').click();p.doc.getElementById('tickerQuickEditBtn').click();
  assert.match(p.doc.getElementById('utilityModal').textContent,/00:00 CRS/);
  const before=p.doc.querySelectorAll('#tickerTrack .voc-ticker-segment').length;assert.ok(before>0);
  p.doc.getElementById('tickerLinesInput').value='Своя главная\nПридуманная <img src=x onerror=alert(1)> новость';
  p.doc.getElementById('saveTickerBtn').click();
  saved=p.packets.filter(x=>x.type==='state_commit').at(-1).state;
  assert.equal(saved.tickerItems.mode,'daily');assert.equal(saved.tickerItems.day,Portal.tickerDay());
  assert.deepEqual(headlines(p.doc),saved.tickerItems.items);assert.equal(p.doc.querySelector('#tickerTrack img'),null);
  for(const id of Object.keys(initial.articles)){assert.equal(saved.articles[id].title,initial.articles[id].title);assert.deepEqual(saved.articles[id].issueTicker,initial.articles[id].issueTicker);}
  p.doc.querySelector('.portal-featured').click();
  const select=p.doc.getElementById('articlePrioritySelect');select.value='important';select.dispatchEvent(new p.w.Event('change'));
  const again=p.packets.filter(x=>x.type==='state_commit').at(-1).state;assert.deepEqual(again.tickerItems,saved.tickerItems,'unrelated commits must not copy back the legacy issue ticker');
  const reader=await page(false,saved);try{assert.deepEqual(headlines(reader.doc),saved.tickerItems.items);reader.doc.getElementById('tickerQuickEditBtn').click();assert.equal(reader.doc.getElementById('tickerLinesInput'),null);}finally{reader.close();}
  p.doc.getElementById('editorToggleBtn').click();
  const expired=clone(saved);expired.tickerItems.day='2000-01-01';p.hooks.snapshot({state:expired,votes:{},chat:[],discussions:[]});await tick();
  assert.deepEqual(headlines(p.doc),Portal.tickerPosts(expired).map(id=>expired.articles[id].title));
  p.doc.getElementById('editorToggleBtn').click();p.doc.getElementById('tickerQuickEditBtn').click();p.doc.getElementById('resetTickerBtn').click();
  assert.deepEqual(p.packets.filter(x=>x.type==='state_commit').at(-1).state.tickerItems.items,[]);
  assert.equal(p.errors.length,0,p.errors.join('\n'));
 }finally{p.close();}
});

test('DOM: named author has working public profile/publication links; editorial attribution never exposes account or lists opt-out articles',async()=>{
 const key='11111111-1111-4111-8111-111111111111',state=clone(initial);
 state.articles['post-1']={...state.articles['post-1'],bylineMode:'named',suggestionAuthorId:key,author:'Автор <img>'};
 state.articles['post-2']={...state.articles['post-2'],bylineMode:'editorial',suggestionAuthorId:key,author:'Скрытое имя'};
 const profile={key,username:'Автор',bio:'Профиль корреспондента',role:'Гражданин',accessRole:'member',updatedAt:1,avatarData:'',location:''};
 const p=await page(false,state,{profiles:{[key]:profile}});try{
  p.doc.querySelector('[data-portal-post="post-1"]').click();const byline=p.doc.getElementById('articleAuthorByline');assert.equal(byline.hidden,false);assert.equal(byline.querySelector('img'),null);assert.equal(byline.querySelector('button').dataset.openProfile,key);
  byline.querySelector('button').click();await tick();assert.equal(p.doc.getElementById('memberProfileModal').hidden,false);assert.equal(p.doc.getElementById('memberProfileName').textContent,'Автор');
  const links=p.doc.querySelectorAll('#memberProfilePublications a');assert.equal(links.length,1);assert.ok(links[0].href.endsWith('index.html?post=post-1'));links[0].click();assert.equal(p.doc.getElementById('memberProfileModal').hidden,true);
  p.hooks.snapshot({state:{...state,articles:{...state.articles,'post-1':{...state.articles['post-1'],bylineMode:'editorial'}}},votes:{},chat:[],discussions:[]});assert.equal(p.doc.getElementById('articleAuthorByline').querySelector('button'),null);assert.ok(!p.doc.getElementById('articleAuthorByline').textContent.includes('Автор <img>'));
 }finally{p.close();}
});

test('DOM: before discussion-create.sql the owner falls back to a topic commit before its first comment; guests must register',async()=>{
 const p=await page(true,clone(initial),{createDiscussionTopic:async()=>{throw Error('Чтобы участники могли создавать темы, владельцу нужно установить cloud/discussion-create.sql в Supabase.');}});try{
  p.doc.getElementById('newDiscussionTopicBtn').click();p.doc.getElementById('newTopicTitleInp').value='Новая тема';p.doc.getElementById('newTopicFirstMsg').value='Первое сообщение';p.doc.getElementById('createTopicConfirmBtn').click();await tick();
  const comment=p.packets.findIndex(x=>x.type==='disc_msg');assert.ok(comment>=0);
  const topicId=p.packets[comment].comment.topicId;const commit=p.packets.findIndex(x=>x.type==='state_commit'&&x.state.discussionTopics.some(t=>t.id===topicId));assert.ok(commit>=0&&commit<comment,'topic must precede its first comment');assert.equal(p.packets[comment].comment.text,'Первое сообщение');
 }finally{p.close();}
 let calls=0;
 const guest=await page(false,clone(initial),{guest:true,createDiscussionTopic:async()=>{calls++;}});try{
  const button=guest.doc.getElementById('newDiscussionTopicBtn');button.click();await tick();
  assert.equal(guest.doc.getElementById('newTopicTitleInp'),null);assert.equal(guest.doc.getElementById('userAuthModal').hidden,false);
  assert.equal(calls,0);assert.equal(guest.packets.filter(x=>x.type==='state_commit'||x.type==='disc_msg').length,0);
 }finally{guest.close();}
});

test('DOM: every registered member creates a discussion topic through the server, first message follows it, errors keep the form',async()=>{
 const requested=[];let fail=null;
 const p=await page(false,clone(initial),{user:{key:'user-2',username:'Читатель',accessRole:'member',isAdmin:false},createDiscussionTopic:async(id,title)=>{
  requested.push([id,title]);await tick();if(fail)throw Error(fail);return {id,title,author:'Читатель',accountKey:'user-2',createdAt:1};
 }});try{
  const button=p.doc.getElementById('newDiscussionTopicBtn');assert.equal(button.hidden,false);assert.equal(p.doc.getElementById('deleteDiscussionTopicBtn').hidden,true);
  fail='Слишком много новых тем подряд. Подождите несколько минут и попробуйте снова.';
  button.click();p.doc.getElementById('newTopicTitleInp').value='Тема читателя';p.doc.getElementById('newTopicFirstMsg').value='Привет всем';
  p.doc.getElementById('createTopicConfirmBtn').click();await tick();await tick();
  assert.equal(requested.length,1);assert.equal(p.doc.getElementById('utilityModal').hidden,false);assert.equal(p.doc.getElementById('newTopicTitleInp').value,'Тема читателя');
  assert.equal(p.packets.filter(x=>x.type==='disc_msg'||x.type==='state_commit').length,0);
  fail=null;p.doc.getElementById('createTopicConfirmBtn').click();await tick();await tick();
  assert.equal(requested.length,2);assert.equal(requested[1][1],'Тема читателя');
  const topicId=requested[1][0];const select=p.doc.getElementById('discussionTopicSelect');
  assert.equal(select.value,topicId);assert.ok([...select.options].some(o=>o.textContent==='Тема читателя'));
  const comment=p.packets.find(x=>x.type==='disc_msg');assert.equal(comment.comment.topicId,topicId);assert.equal(comment.comment.text,'Привет всем');
  assert.equal(p.packets.filter(x=>x.type==='state_commit').length,0,'members never send editor snapshots');
  assert.equal(p.doc.getElementById('utilityModal').hidden,true);assert.deepEqual(p.errors,[]);
 }finally{p.close();}
});

test('DOM: cloud discussions never use a fabricated topic, reject oversized comments without losing text and delete own chat with correct event',async()=>{
 const state=clone(initial);delete state.discussionTopics;
 const empty=await page(false,state);try{
  assert.equal(empty.doc.getElementById('discussionTopicSelect').options.length,0);assert.equal(empty.doc.getElementById('discussionTopicNotice').hidden,false);assert.equal(empty.doc.querySelector('#discussionForm button[type="submit"]').disabled,true);
  empty.doc.getElementById('discussionInput').value='Не терять';empty.doc.getElementById('discussionForm').dispatchEvent(new empty.w.Event('submit',{cancelable:true,bubbles:true}));assert.equal(empty.doc.getElementById('discussionInput').value,'Не терять');assert.ok(!empty.packets.some(p=>p.type==='disc_msg'));
 }finally{empty.close();}
 const p=await page();try{
  p.doc.getElementById('discussionInput').value='x'.repeat(801);p.doc.getElementById('discussionForm').dispatchEvent(new p.w.Event('submit',{cancelable:true,bubbles:true}));assert.equal(p.doc.getElementById('discussionInput').value.length,801);assert.ok(!p.packets.some(p=>p.type==='disc_msg'));
  const msg={id:'own-message',accountKey:'user-1',senderId:'user-1',author:'Редактор',text:'Удалить моё сообщение',ts:Date.now()};
  p.hooks.snapshot({state:clone(initial),chat:[msg],discussions:[],votes:{},cloudRevision:2});const button=p.doc.querySelector('[data-del-chat="own-message"]');assert.ok(button);button.click();assert.ok(p.packets.some(packet=>packet.type==='chat_delete'&&packet.id===msg.id));
  p.hooks.snapshot({state:clone(initial),chat:[],discussions:[],deletedChatIds:{'own-message':Date.now()},votes:{},cloudRevision:3});assert.equal(p.doc.querySelector('[data-del-chat="own-message"]'),null);
 }finally{p.close();}
});
test('DOM: preserved orphan comments are text-only, explicit recovery chooses an existing topic and logout clears private pending panel',async()=>{
 const recovered=[],entry={error:'TOPIC_NOT_FOUND',packet:{type:'disc_msg',msgId:'saved',comment:{id:'comment',topicId:'gone',text:'<script>Личный неотправленный текст</script>'}}};
 const p=await page(false,clone(initial),{pendingIssues:[entry],recoverDiscussion:async(...args)=>{recovered.push(args);}});try{
  const panel=p.doc.getElementById('cloudPendingList');assert.match(panel.textContent,/Личный неотправленный текст/);assert.equal(panel.querySelector('script'),null);assert.equal(recovered.length,0);panel.querySelector('select').value='topic-main';panel.querySelector('button').click();await tick();assert.deepEqual(recovered,[['saved','topic-main']]);
  p.hooks.user(null);assert.equal(panel.children.length,0);assert.ok(!panel.textContent.includes('Личный'));
 }finally{p.close();}
});

test('Homepage summary carousel: all bulletins newest first, three-card navigation, keyboard, edges and snapshot position',async()=>{
 const state=clone(initial),template=clone(state.articles['post-1']);
 state.articles={main:{...template,id:'main',newsPriority:'urgent',createdAt:1}};
 for(let i=1;i<=8;i++)state.articles['bulletin-'+i]={...template,id:'bulletin-'+i,title:'Сводка '+i,newsPriority:'bulletin',createdAt:i+10};
 state.postOrder=['main',...Array.from({length:8},(_,i)=>'bulletin-'+(i+1))];
 const before=JSON.stringify(state),p=await page(false,state);
 try{
  const summary=p.doc.querySelector('.portal-summary'),viewport=summary.querySelector('.portal-summary-viewport');
  const prev=summary.querySelector('[data-summary-direction="-1"]'),next=summary.querySelector('[data-summary-direction="1"]');
  const cards=[...viewport.querySelectorAll('[data-portal-post]')];
  assert.deepEqual(cards.map(c=>c.dataset.portalPost),Array.from({length:8},(_,i)=>'bulletin-'+(8-i)),'not truncated to six');
  assert.equal(summary.getAttribute('aria-labelledby'),summary.querySelector('h2').id);
  assert.equal(prev.getAttribute('aria-controls'),viewport.id);assert.equal(next.getAttribute('aria-controls'),viewport.id);
  let width=586; // Three 186px cards with two 14px gaps.
  Object.defineProperties(viewport,{clientWidth:{get:()=>width},scrollWidth:{get:()=>1586}});
  cards.forEach((card,index)=>Object.defineProperties(card,{offsetLeft:{get:()=>index*200},offsetWidth:{get:()=>186}}));
  const moves=[];viewport.scrollBy=opts=>{moves.push(opts);viewport.scrollLeft=Math.max(0,Math.min(1586-width,viewport.scrollLeft+opts.left));viewport.dispatchEvent(new p.w.Event('scroll'));};
  p.w.dispatchEvent(new p.w.Event('resize'));
  assert.equal(prev.disabled,true);assert.equal(next.disabled,false);assert.equal(summary.querySelector('[role="status"]').textContent,'1–3 из 8');
  next.click();assert.equal(viewport.scrollLeft,600);assert.equal(moves[0].left,600);assert.equal(summary.querySelector('[role="status"]').textContent,'4–6 из 8');
  assert.equal(p.doc.getElementById('portalCard').hidden,false,'navigation never opens an article');
  next.click();assert.equal(viewport.scrollLeft,1000);assert.equal(next.disabled,true);assert.equal(prev.disabled,false);
  prev.click();assert.equal(viewport.scrollLeft,400);
  viewport.dispatchEvent(new p.w.KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true,cancelable:true}));assert.equal(viewport.scrollLeft,0);assert.equal(prev.disabled,true);
  width=186;p.w.dispatchEvent(new p.w.Event('resize'));next.click();assert.equal(moves.at(-1).left,200,'one card per mobile-sized viewport');
  assert.equal(JSON.stringify(state),before,'no content/order mutations');assert.equal(p.packets.length,0,'carousel never publishes edits');
  p.hooks.snapshot({state:clone(state),votes:{},chat:[],discussions:[]});await tick();
  const restored=p.doc.querySelector('.portal-summary-viewport');assert.equal(restored.scrollLeft,200,'live refresh retains position');
  restored.querySelector('[data-portal-post="bulletin-1"]').click();assert.equal(p.doc.getElementById('articleTitle').textContent,'Сводка 1');
  assert.equal(p.errors.length,0,p.errors.join('\n'));
 }finally{p.close();}
});

test('Homepage carousels: short feeds disable both arrows and normal events have independent navigation',async()=>{
 const state=clone(initial),template=clone(state.articles['post-1']);
 state.articles={main:{...template,id:'main',newsPriority:'urgent'},summary:{...template,id:'summary',newsPriority:'bulletin'},normal:{...template,id:'normal',newsPriority:'normal'}};state.postOrder=['main','summary','normal'];
 const p=await page(false,state);try{
  const summary=p.doc.querySelector('.portal-summary'),viewport=summary.querySelector('.portal-summary-viewport');
  Object.defineProperties(viewport,{clientWidth:{get:()=>600},scrollWidth:{get:()=>600}});
  p.w.dispatchEvent(new p.w.Event('resize'));
  assert.ok([...summary.querySelectorAll('.portal-summary-arrow')].every(b=>b.disabled));
  assert.equal(viewport.querySelectorAll('[data-portal-post]').length,1);
  assert.ok(p.doc.querySelector('[data-news-group="normal"] .portal-summary-viewport'));
  assert.equal(p.doc.querySelector('[data-news-group="normal"] > .portal-story-grid'),null);
  assert.equal(p.errors.length,0);
 }finally{p.close();}
});

test('Recommendations: freshest main, two matching stories and two bulletins, no current article, duplicates or unrelated filler',()=>{
 const art=(id,sectionId,newsPriority,createdAt)=>({id,title:id,sectionId,newsPriority,createdAt});
 const state={navItems:initial.navItems,articles:{current:art('current','politics','normal',100),oldMain:art('oldMain','army','urgent',50),newMain:art('newMain','society','urgent',60),p1:art('p1','politics','normal',90),p2:art('p2','politics','normal',80),unrelated:art('unrelated','army','normal',500),b1:art('b1','holonet','bulletin',70),b2:art('b2','holonet','bulletin',60),b3:art('b3','holonet','bulletin',40)}};
 const before=JSON.stringify(state),groups=Portal.recommendations(state,'current');assert.deepEqual(groups,{main:['newMain'],related:['p1','p2'],bulletins:['b1','b2']});
 assert.equal(new Set(Object.values(groups).flat()).size,5);assert.equal(JSON.stringify(state),before);
 state.articles.current.newsPriority='bulletin';state.articles.current.recommendations={relatedIds:['b1']};assert.deepEqual(Portal.recommendations(state,'current').bulletins,[]);assert.ok(!Portal.recommendations(state,'current').related.includes('b1'));
 state.articles={current:art('current','politics','normal',100)};assert.deepEqual(Portal.recommendations(state,'current'),{main:[],related:[],bulletins:[]});
});

test('Recommendations: per-article manual topics/pins, missing/deleted choices, descendants and no mutation',()=>{
 const state=clone(initial);state.sectionsVersion=1;state.navItems=[{id:'main'},{id:'army',label:'Армия'},{id:'fleet',label:'Флот',parentId:'army'},{id:'politics',label:'Политика'}];
 state.articles={current:{id:'current',sectionId:'politics',recommendations:{mainId:'manual',sectionIds:['army','removed'],relatedIds:['missing','current'],bulletinCount:1}},manual:{id:'manual',sectionId:'politics',createdAt:1},fleet:{id:'fleet',sectionId:'fleet',createdAt:5},army:{id:'army',sectionId:'army',createdAt:4},other:{id:'other',sectionId:'politics',createdAt:100},bulletin:{id:'bulletin',newsPriority:'bulletin',createdAt:10}};
 const before=JSON.stringify(state);assert.deepEqual(Portal.recommendations(state,'current'),{main:['manual'],related:['fleet','army'],bulletins:['bulletin']});assert.equal(JSON.stringify(state),before);
});

test('DOM article recommendations: contextual navigation and editorial per-article settings persist independently',async()=>{
 const state=clone(initial);state.articles['post-1'].sectionId='politics';
 const p=await page(true,state);try{
  p.doc.querySelector('[data-portal-post="post-1"]').click();
  assert.ok(!p.doc.querySelector('[data-recommend-post="post-1"]'));
  assert.ok(p.doc.querySelectorAll('[data-recommend-group="main"] [data-recommend-post]').length<=1);
  p.doc.getElementById('editorToggleBtn').click();p.doc.querySelector('[data-recommendations-settings]').click();
  p.doc.querySelector('[name="recommendTopic"][value="army"]').checked=true;
  p.doc.getElementById('recommendBulletins').value='1';p.doc.getElementById('saveRecommendations').click();
  const saved=p.packets.filter(packet=>packet.type==='state_commit').at(-1).state;
  assert.deepEqual(saved.articles['post-1'].recommendations.sectionIds,['army']);assert.equal(saved.articles['post-1'].recommendations.bulletinCount,1);
  assert.equal(saved.articles['post-2'].recommendations,undefined);
  assert.equal(p.errors.length,0,p.errors.join('\n'));
 }finally{p.close();}
});

test('Recommendations: bulletin has today’s themes across sections, never yesterday, tomorrow or another bulletin (Moscow day)',()=>{
 const now=Date.parse('2026-12-04T22:30:00Z'); // Dec 5 in Moscow, still Dec 4 in UTC.
 const art=(id,sectionId,newsPriority,at)=>({id,title:id,sectionId,newsPriority,createdAt:Date.parse(at)});
 const state={navItems:initial.navItems,articles:{
  current:art('current','holonet','bulletin','2026-12-04T21:10:00Z'),
  main:art('main','army','urgent','2026-12-04T22:20:00Z'),
  politics:art('politics','politics','normal','2026-12-04T22:00:00Z'),
  army:art('army','army','normal','2026-12-04T21:00:00Z'),
  yesterday:art('yesterday','holonet','normal','2026-12-04T20:59:59Z'),
  tomorrow:art('tomorrow','holonet','normal','2026-12-05T21:00:00Z'),
  otherBulletin:art('otherBulletin','holonet','bulletin','2026-12-04T22:25:00Z'),
  undated:{id:'undated',sectionId:'holonet'}
 }};
 assert.deepEqual(Portal.recommendations(state,'current',now),{main:['main'],related:['politics','army'],bulletins:[]});
 state.articles.current.recommendations={relatedIds:['yesterday','otherBulletin']};
 assert.deepEqual(Portal.recommendations(state,'current',now).related,['politics','army']);
 state.articles.current.recommendations={sectionIds:['army']};
 assert.deepEqual(Portal.recommendations(state,'current',now).related,['army']);
 delete state.articles.army;delete state.articles.politics;
 assert.deepEqual(Portal.recommendations(state,'current',now).related,[]);
});

test('DOM bulletin recommendations: today’s articles remain visible under their own heading without other summaries',async()=>{
 const state=clone(initial),now=Date.now();
 state.articles['post-1'].newsPriority='bulletin';state.articles['post-1'].sectionId='holonet';
 state.articles['post-2'].newsPriority='normal';state.articles['post-2'].sectionId='politics';state.articles['post-2'].createdAt=now;
 state.articles.fresh={...state.articles['post-2'],id:'fresh',sectionId:'army',title:'Свежая новость армии',createdAt:now-1};
 state.articles.main={...state.articles['post-2'],id:'main',newsPriority:'urgent',title:'Главная новость дня',createdAt:now};
 const p=await page(true,state);try{
  p.doc.querySelector('[data-portal-post="post-1"]').click();
  assert.equal(p.doc.querySelector('[data-recommend-group="related"] h3').textContent,'СЕГОДНЯ В РАЗДЕЛАХ');
  assert.equal(p.doc.querySelectorAll('[data-recommend-group="related"] [data-recommend-post]').length,2);
  assert.equal(p.doc.querySelector('[data-recommend-group="bulletins"]'),null);
  assert.equal(p.errors.length,0);
 }finally{p.close();}
});

test('Publication dates: article displays explicit Moscow publication time, sidebar also dates each recommendation',async()=>{
 const state=clone(initial);state.articles['post-1'].createdAt=Date.parse('2026-12-04T21:05:00Z');
 const p=await page(false,state);try{
  p.doc.querySelector('[data-portal-post="post-1"]').click();
  const stamp=p.doc.getElementById('articleDateStamp');assert.equal(stamp.tagName,'TIME');assert.match(stamp.textContent,/Опубликовано: 05\.12\.2026 00:05:00 CRS/);assert.equal(stamp.dateTime,'2026-12-04T21:05:00.000Z');
  const recommendations=p.doc.querySelectorAll('[data-recommend-post]');assert.ok(recommendations.length);
  recommendations.forEach(card=>assert.ok(card.querySelector('time').textContent));assert.equal(p.errors.length,0);
 }finally{p.close();}
});

test('DOM: retired Discord stays absent even with old saved settings, profile and editor still work',async()=>{
  const state=clone(initial);state.discord={inviteUrl:'https://discord.gg/old',serverId:'123456789012345678'};
  const p=await page(true,state);
  try {
    assert.equal(p.doc.querySelector('[id^="discord"]'),null);
    assert.ok([...p.doc.scripts].every(script=>!script.src.split('?')[0].includes('discord')));
    p.doc.getElementById('userAccountBtn').click();
    assert.equal(p.doc.getElementById('discordAccountLink'),null);
    p.doc.querySelector('#userAuthModal [data-close-modal]').click();
    p.doc.getElementById('editorToggleBtn').click();
    assert.equal(p.doc.getElementById('editorToolbar').hidden,false);
    assert.equal(p.doc.getElementById('discordSettingsBtn'),null);
    assert.deepEqual(p.errors,[]);
  }finally{p.close();}
});

test('DOM characters: all registered players can create/switch, three-slot limit, cancel dirty edits and character-specific public chat',async()=>{
 const account='22222222-2222-4222-8222-222222222222',alt='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',third='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 const main={key:account,username:'Основной',role:'Гражданин',bio:'',location:'',avatarData:'',updatedAt:1,accessRole:'member'};
 let rows=[main],created=0;
 const p=await page(false,clone(initial),{
  user:main,characters:async()=>({characters:clone(rows),limit:3}),
  createCharacter:async name=>{const value={...main,key:created++?third:alt,username:name,role:'ВАР',updatedAt:2};rows.push(value);return {...value,key:account,characterId:value.key};},
  selectCharacter:async id=>({...rows.find(c=>c.key===id),key:account,characterId:id}),
  profiles:{[account]:main,[alt]:{...main,key:alt,username:'Рекс',updatedAt:2}},
 });
 try{
  p.doc.getElementById('userAccountBtn').click();await tick();
  assert.equal(p.doc.getElementById('charactersSection').hidden,false);
  assert.equal(p.doc.getElementById('characterCount').textContent,'1 / 3');
  const create=p.doc.getElementById('characterCreateForm');
  p.doc.getElementById('characterNewName').value='Рекс';create.dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));await tick();
  assert.equal(p.doc.getElementById('profileUsername').value,'Рекс');
  assert.equal(p.doc.getElementById('headerUserLabel').textContent,'Рекс');
  assert.equal(p.doc.getElementById('editorToolbar').hidden,true);
  p.doc.getElementById('profileBio').value='Несохранённое';p.w.confirm=()=>false;
  p.doc.querySelector(`[data-character-id="${account}"]`).click();await tick();
  assert.equal(p.doc.getElementById('profileUsername').value,'Рекс');assert.equal(p.doc.getElementById('profileBio').value,'Несохранённое');
  p.w.confirm=()=>true;p.doc.querySelector(`[data-character-id="${account}"]`).click();await tick();
  assert.equal(p.doc.getElementById('profileUsername').value,'Основной');
  p.doc.getElementById('characterNewName').value='Сенатор';create.dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));await tick();
  assert.equal(p.doc.getElementById('characterCount').textContent,'3 / 3');assert.equal(create.hidden,true);
  p.hooks.snapshot({state:clone(initial),votes:{},discussions:[],chat:[
   {id:'main-message',accountKey:account,characterId:account,author:'Основной',text:'Первый',ts:1},
   {id:'alt-message',accountKey:account,characterId:alt,author:'Рекс',text:'Второй',ts:2},
  ]});await tick();await tick();
  assert.match(p.doc.getElementById('chatMessagesBox').textContent,/Основной/);
  assert.match(p.doc.getElementById('chatMessagesBox').textContent,/Рекс/);
  assert.ok(p.doc.querySelector(`[data-open-profile="${alt}"]`));
  assert.deepEqual(p.errors,[]);
 }finally{p.close();}
});

test('DOM characters: failed/missing migration shows retry and leaves original profile editable',async()=>{
 const p=await page(false,clone(initial),{characters:async()=>{throw Error('Установите cloud/characters.sql');}});
 try{
  p.doc.getElementById('userAccountBtn').click();await tick();
  assert.match(p.doc.getElementById('characterStatus').textContent,/characters.sql/);
  assert.equal(p.doc.getElementById('characterRetryBtn').hidden,false);
  assert.equal(p.doc.getElementById('profileSaveBtn').disabled,false);
  assert.equal(p.doc.getElementById('characterCreateBtn').disabled,true);
  assert.deepEqual(p.errors,[]);
 }finally{p.close();}
});

test('Homepage events carousel: all events newest first, five per desktop row, independent summary position, keyboard and live refresh',async()=>{
 const state=clone(initial),template=clone(state.articles['post-1']);
 state.articles={main:{...template,id:'main',newsPriority:'urgent',createdAt:Date.now()}};
 for(let i=1;i<=12;i++)state.articles['event-'+i]={...template,id:'event-'+i,title:'Событие '+i,newsPriority:'normal',createdAt:i+10};
 for(let i=1;i<=4;i++)state.articles['brief-'+i]={...template,id:'brief-'+i,newsPriority:'bulletin',createdAt:i+30};
 state.postOrder=Object.keys(state.articles);const before=JSON.stringify(state),p=await page(false,state);
 try{
  const events=p.doc.querySelector('[data-news-group="normal"]'),summary=p.doc.querySelector('[data-news-group="bulletin"]');
  const viewport=events.querySelector('.portal-summary-viewport'),other=summary.querySelector('.portal-summary-viewport');
  const cards=[...viewport.querySelectorAll('[data-portal-post]')];
  assert.deepEqual(cards.map(c=>c.dataset.portalPost),Array.from({length:12},(_,i)=>'event-'+(12-i)));
  assert.equal(new Set([...p.doc.querySelectorAll('[id]')].map(e=>e.id)).size,p.doc.querySelectorAll('[id]').length,'no duplicate IDs');
  assert.equal(events.querySelector('[data-summary-direction="1"]').getAttribute('aria-controls'),viewport.id);
  let width=986;
  Object.defineProperties(viewport,{clientWidth:{get:()=>width},scrollWidth:{get:()=>2386}});
  cards.forEach((card,i)=>Object.defineProperties(card,{offsetLeft:{get:()=>i*200},offsetWidth:{get:()=>186}}));
  viewport.scrollBy=opts=>{viewport.scrollLeft=Math.max(0,Math.min(2386-width,viewport.scrollLeft+opts.left));viewport.dispatchEvent(new p.w.Event('scroll'));};
  p.w.dispatchEvent(new p.w.Event('resize'));
  const next=events.querySelector('[data-summary-direction="1"]'),prev=events.querySelector('[data-summary-direction="-1"]');
  assert.equal(events.querySelector('[role="status"]').textContent,'1–5 из 12');assert.equal(prev.disabled,true);
  next.click();assert.equal(viewport.scrollLeft,1000);assert.equal(events.querySelector('[role="status"]').textContent,'6–10 из 12');assert.equal(other.scrollLeft,0);
  next.click();assert.equal(viewport.scrollLeft,1400);assert.equal(next.disabled,true);
  viewport.dispatchEvent(new p.w.KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true,cancelable:true}));assert.equal(viewport.scrollLeft,400);
  viewport.scrollLeft=1000;viewport.dispatchEvent(new p.w.Event('scroll'));
  p.hooks.snapshot({state:clone(state),votes:{},chat:[],discussions:[]});await tick();
  assert.equal(p.doc.getElementById('portalEventsViewport').scrollLeft,1000);
  assert.equal(p.doc.getElementById('portalSummaryViewport').scrollLeft,0);
  assert.equal(JSON.stringify(state),before);assert.equal(p.packets.length,0);
  p.doc.querySelector('[data-portal-post="event-1"]').click();assert.equal(p.doc.getElementById('articleTitle').textContent,'Событие 1');
  assert.deepEqual(p.errors,[]);
 }finally{p.close();}
});

test('DOM topic deletion: owner confirmation, server-only removal, current-topic fallback, empty state and no state commits',async()=>{
 const state=clone(initial);state.discussionTopics=[{id:'one',title:'Первая <тема>'},{id:'two',title:'Вторая'}];
 let release,requested=[],fail=false;
 const p=await page(false,state,{user:{key:'user-1',username:'Owner',accessRole:'owner',isAdmin:true},deleteDiscussionTopic:async id=>{
  requested.push(id);if(fail)throw Error('Установите cloud/discussion-delete.sql');return new Promise(r=>release=r);
 }});
 try{
  const button=p.doc.getElementById('deleteDiscussionTopicBtn'),select=p.doc.getElementById('discussionTopicSelect');
  assert.equal(button.hidden,false);p.w.confirm=()=>false;button.click();await tick();assert.equal(requested.length,0);
  let prompt;p.w.confirm=text=>{prompt=text;return true;};button.click();await tick();
  assert.match(prompt,/Первая <тема>/);assert.match(prompt,/комментариями/);assert.deepEqual(requested,['one']);assert.equal(button.disabled,true);
  assert.equal(select.options.length,2,'no optimistic topic deletion');
  const next=clone(state);next.discussionTopics=[{id:'two',title:'Вторая'}];next.discussionTopicsInitialized=true;
  p.hooks.snapshot({state:next,votes:{},chat:[],discussions:[]});release({ok:true,id:'one'});await tick();
  assert.equal(select.value,'two');assert.equal(select.options.length,1);assert.equal(button.disabled,false);
  fail=true;button.click();await tick();assert.equal(select.options.length,1,'failed deletion preserves topic');assert.equal(button.disabled,false);
  next.discussionTopics=[];p.hooks.snapshot({state:next,votes:{},chat:[],discussions:[]});await tick();
  assert.equal(button.hidden,true);assert.equal(select.options.length,0);assert.match(p.doc.getElementById('discussionTopicNotice').textContent,/Тем пока нет/);
  assert.ok(!p.packets.some(packet=>packet.type==='state_commit'));assert.deepEqual(p.errors,[]);
 }finally{p.close();}
});

test('DOM topic deletion: members, editors and moderators cannot delete topics or reuse an owner button after demotion',async()=>{
 const state=clone(initial);state.discussionTopics=[{id:'one',title:'Тема'}];let calls=0;
 const p=await page(false,state,{user:{key:'user-1',username:'Owner',accessRole:'owner',isAdmin:true},deleteDiscussionTopic:async()=>calls++});
 try{
  const button=p.doc.getElementById('deleteDiscussionTopicBtn');assert.equal(button.hidden,false);
  for(const role of ['editor','moderator','member']){
   p.hooks.user({key:'user-1',username:'Other',accessRole:role,isAdmin:false});
   assert.equal(button.hidden,true);button.click();await tick();
  }
  assert.equal(calls,0);assert.deepEqual(p.errors,[]);
 }finally{p.close();}
});

test('DOM achievements: own locked progress and public earned badges, no client awards or content mutations',async()=>{
 const key='22222222-2222-4222-8222-222222222222',other='33333333-3333-4333-8333-333333333333';
 const p=await page(false,clone(initial),{user:{key,username:'Игрок',accessRole:'member'},profiles:{[other]:{key:other,username:'Другой',updatedAt:1}},achievements:async profile=>({earned:[{id:'citizen',earnedAt:Date.now()}],...(profile?{}:{progress:{citizen:1,three_faces:2,publications:0,dossier:0}})})});
 try{
  p.doc.getElementById('userAccountBtn').click();await tick();
  const own=p.doc.getElementById('profileAchievementsList');assert.equal(own.querySelectorAll('.achievement-card').length,12);assert.equal(own.querySelectorAll('.is-earned').length,1);assert.equal(p.doc.getElementById('profileAchievementCount').textContent,'1 / 12');assert.match(own.textContent,/2 \/ 3/);
  p.doc.querySelector('#userAuthModal [data-close-modal]').click();
  p.hooks.snapshot({state:clone(initial),chat:[{id:'one',accountKey:other,author:'Другой',text:'Привет',ts:Date.now()}],discussions:[],votes:{}});await tick();
  p.doc.querySelector(`[data-open-profile="${other}"]`).click();await tick();
  const pub=p.doc.getElementById('memberAchievementsList');assert.equal(pub.querySelectorAll('.achievement-card').length,1);assert.equal(pub.querySelector('.is-locked'),null);
  assert.equal(p.packets.length,0);assert.deepEqual(p.errors,[]);
 }finally{p.close();}
});

test('DOM achievements: missing migration is recoverable; late own responses cannot populate a logged-out profile',async()=>{
 const key='22222222-2222-4222-8222-222222222222',other='33333333-3333-4333-8333-333333333333';let missing=true;const releases=[];
 const p=await page(false,clone(initial),{user:{key,username:'Игрок',accessRole:'member'},achievements:async()=>{if(missing)throw Error('Установите cloud/achievements.sql');return new Promise(r=>releases.push(r));}});
 try{
  p.doc.getElementById('userAccountBtn').click();await tick();
  assert.match(p.doc.getElementById('profileAchievementsStatus').textContent,/achievements.sql/);assert.equal(p.doc.getElementById('profileAchievementsRefresh').disabled,false);
  missing=false;p.doc.getElementById('profileAchievementsRefresh').click();await tick();
  p.hooks.user({key:other,username:'Другой',accessRole:'member'});await tick();
  p.hooks.user(null);for(const release of releases)release({earned:[{id:'chronicler',earnedAt:Date.now()}]});await tick();
  assert.equal(p.doc.getElementById('profileAchievementsList').children.length,0);assert.equal(p.doc.getElementById('profileAchievementCount').textContent,'');assert.deepEqual(p.errors,[]);
 }finally{p.close();}
});

test('DOM: section ignores priority while homepage stays unchanged; scheduling a new article never puts it in public state',async()=>{
 const s=clone(initial);s.articles.oldUrgent={id:'oldUrgent',createdAt:1,title:'Старая срочная',sectionId:'army',newsPriority:'urgent'};s.articles.freshNormal={id:'freshNormal',createdAt:Date.now(),title:'Свежая обычная',sectionId:'army',newsPriority:'normal'};
 const scheduled=[];const p=await page(true,s,{publications:async(action,data)=>{scheduled.push({action,data});return {id:data.requestId,status:'pending',publish_at:data.publishAt};}});
 try{
  const before=p.doc.querySelector('.portal-featured').dataset.portalPost;p.doc.getElementById('editorToggleBtn').click();p.doc.querySelector('[data-nav-id="army"]').click();
  assert.equal(p.doc.querySelector('#portalCard [data-portal-post]').dataset.portalPost,'freshNormal');assert.match(p.doc.querySelector('#portalCard').textContent,/По дате публикации/);
  p.doc.querySelector('[data-create-section="army"]').click();p.doc.getElementById('npTitle').value='Скрытый до срока пост';p.doc.getElementById('npBody').value='Не показывать до срока';
  const when=new Date(Date.now()+86400000);p.doc.getElementById('npPublishAt').value=new Date(Math.floor(when.getTime()/1000)*1000+10800000).toISOString().slice(0,19);p.doc.getElementById('publishNewPostBtn').click();await tick();await tick();
  assert.equal(scheduled.length,1);assert.equal(scheduled[0].action,'schedule');assert.equal(scheduled[0].data.kind,'manual');assert.equal(scheduled[0].data.article.title,'Скрытый до срока пост');assert.equal(scheduled[0].data.article.createdAt,undefined);
  assert.ok(!p.packets.some(packet=>JSON.stringify(packet).includes('Скрытый до срока пост')));p.doc.querySelector('[data-nav-id="main"]').click();assert.equal(p.doc.querySelector('.portal-featured').dataset.portalPost,before);
 }finally{p.close();}
});

test('Homepage at CRS midnight: reranks without reload/writes, displaced labels share events, summary remains separate',async()=>{
 const s=clone(initial),template=clone(s.articles['post-1']),stamp=Date.parse('2026-12-04T20:59:59Z'),clock={now:stamp};
 s.articles={focus:{...template,id:'focus',newsPriority:'important',title:'Важная вчера',createdAt:stamp-60000},hot:{...template,id:'hot',newsPriority:'urgent',title:'Горячая вчера',createdAt:stamp-30000},normal:{...template,id:'normal',newsPriority:'normal',title:'Обычная свежая',createdAt:stamp-1000},bulletin:{...template,id:'bulletin',newsPriority:'bulletin',createdAt:stamp}};s.postOrder=['focus','hot','normal','bulletin'];
 const p=await page(false,s,{clock});const lead=()=>p.doc.querySelector('.portal-featured').dataset.portalPost,events=()=>[...p.doc.querySelectorAll('[data-news-group="normal"] [data-portal-post]')].map(e=>e.dataset.portalPost);
 try{
  assert.equal(lead(),'focus');assert.deepEqual(events(),['normal','hot']);assert.equal(p.doc.querySelector('[data-news-group="urgent"],[data-news-group="important"]'),null);
  const before=p.packets.length;clock.now=Date.parse('2026-12-04T21:00:00Z');p.clockTick();assert.equal(lead(),'normal');assert.deepEqual(events(),['hot','focus']);assert.equal(p.packets.length,before);
  assert.equal(p.doc.querySelector('[data-news-group="bulletin"] [data-portal-post]').dataset.portalPost,'bulletin');
  const next=clone(s);next.articles.new={...template,id:'new',newsPriority:'normal',title:'Обычная после полуночи',createdAt:clock.now+1000};clock.now+=1000;next.updatedAt=clock.now;p.hooks.snapshot({state:next,votes:{},chat:[],discussions:[]});await tick();await tick();assert.equal(lead(),'new');assert.deepEqual(events(),['normal','hot','focus']);
  assert.equal(p.errors.length,0,p.errors.join('\n'));
 }finally{p.close();}
});

test('Auth UI: only login and password for new users; old email signin remains available without registration',async()=>{
 const calls=[];const p=await page(false,clone(initial),{guest:true,auth:async data=>{calls.push(data);return {user:{key:'user-1'}};}});
 try{
  p.doc.getElementById('userAccountBtn').click();await tick();assert.equal(p.doc.getElementById('uaUsernameRow').hidden,true);assert.equal(p.doc.getElementById('uaUsername').required,false);assert.equal(p.doc.getElementById('uaUsername').disabled,true);
  const login=p.doc.getElementById('uaEmail');assert.equal(login.type,'text');assert.equal(login.autocomplete,'username');assert.equal(login.required,true);assert.match(p.doc.getElementById('uaRegistrationHint').textContent,/Почта не нужна/);
  login.value='Captain_Rex';p.doc.getElementById('uaPassword').value='Test Password123';p.doc.getElementById('userAuthForm').dispatchEvent(new p.w.Event('submit',{cancelable:true}));await tick();assert.equal(calls[0].login,'Captain_Rex');assert.equal(calls[0].username,undefined);assert.equal(calls[0].register,true);assert.equal(calls[0].email,undefined);
  p.doc.getElementById('userAccountBtn').click();p.doc.getElementById('tabLoginBtn').click();assert.match(p.doc.getElementById('uaLoginLabel').textContent,/ПРЕЖНИЙ EMAIL/);login.value='old@example.test';p.doc.getElementById('uaPassword').value='Old Password123';p.doc.getElementById('userAuthForm').dispatchEvent(new p.w.Event('submit',{cancelable:true}));await tick();assert.equal(calls[1].login,'old@example.test');assert.equal(calls[1].register,false);assert.equal(p.doc.getElementById('uaPassword').minLength,1);assert.equal(p.doc.getElementById('uaResendConfirmation').hidden,true);
 }finally{p.close();}
});

test('Auth UI: initial callsign collision adds a repair field without changing immutable login or losing password',async()=>{
 const calls=[];let collision=true;const p=await page(false,clone(initial),{guest:true,auth:async data=>{calls.push(data);if(collision)throw Object.assign(Error('Позывной занят'),{needsNickname:true});return {user:{key:'user-1'}};}});
 try{
  p.doc.getElementById('userAccountBtn').click();p.doc.getElementById('uaEmail').value='Captain_Rex';p.doc.getElementById('uaPassword').value='password123';const form=p.doc.getElementById('userAuthForm');form.dispatchEvent(new p.w.Event('submit',{cancelable:true}));await tick();
  assert.equal(p.doc.getElementById('uaUsernameRow').hidden,false);assert.equal(p.doc.getElementById('uaUsername').required,true);assert.equal(p.doc.getElementById('uaEmail').value,'Captain_Rex');assert.equal(p.doc.getElementById('uaPassword').value,'password123');assert.match(p.doc.getElementById('uaErrorMsg').textContent,/Логин менять не нужно/);
  collision=false;p.doc.getElementById('uaUsername').value='Другой Рекс';form.dispatchEvent(new p.w.Event('submit',{cancelable:true}));await tick();assert.equal(calls[1].login,'Captain_Rex');assert.equal(calls[1].username,'Другой Рекс');
 }finally{p.close();}
});

test('Auth UI: stale registration settings do not overwrite login tab; own login is shown only in private account modal',async()=>{
 let release;const p=await page(false,clone(initial),{guest:true,registrationInfo:()=>new Promise(r=>release=r)});
 try{p.doc.getElementById('userAccountBtn').click();p.doc.getElementById('tabLoginBtn').click();const hint=p.doc.getElementById('uaRegistrationHint').textContent;release({mailer_autoconfirm:false});await tick();assert.equal(p.doc.getElementById('uaRegistrationHint').textContent,hint);}finally{p.close();}
 const own=await page(false,clone(initial),{loginIdentifier:'captain_rex'});try{own.doc.getElementById('userAccountBtn').click();assert.equal(own.doc.getElementById('accountLoginLabel').hidden,false);assert.match(own.doc.getElementById('accountLoginLabel').textContent,/captain_rex/);own.hooks.user(null);assert.equal(own.doc.getElementById('accountLoginLabel').textContent,'');assert.equal(own.doc.getElementById('accountLoginLabel').hidden,true);}finally{own.close();}
});

test('Article formatting: no drop cap, 12 colors, sizes preserve color/bold and span multiple paragraphs safely, Undo and reload',async()=>{
 const state=clone(initial);state.articles['post-1'].paragraphs=['Первый <strong>важный</strong> абзац','Второй абзац'];
 const p=await page(true,state);let saved;
 try{
  assert.ok(!fs.readFileSync('styles.css','utf8').includes('.voc-paragraph::first-letter'));
  p.doc.querySelector('[data-portal-post="post-1"]').click();p.doc.getElementById('editorToggleBtn').click();
  let paragraphs=p.doc.querySelectorAll('#articleBody .voc-paragraph');const range=p.doc.createRange();range.setStart(paragraphs[0].firstChild,0);range.setEnd(paragraphs[1].firstChild,6);p.w.getSelection().removeAllRanges();p.w.getSelection().addRange(range);
  const color=p.doc.getElementById('btnColorHighlight');color.dispatchEvent(new p.w.MouseEvent('mousedown',{bubbles:true}));color.click();
  assert.equal(p.doc.querySelectorAll('[data-format^="hl-"]').length,13);p.doc.querySelector('[data-format="hl-purple"]').click();
  assert.equal(p.doc.querySelectorAll('#articleBody .hl-purple').length,4);assert.equal(p.doc.querySelector('#articleBody strong').textContent,'важный');
  const textBefore=p.doc.getElementById('articleBody').textContent;
  paragraphs=p.doc.querySelectorAll('#articleBody .voc-paragraph');const r=p.doc.createRange();r.selectNodeContents(paragraphs[0]);p.w.getSelection().removeAllRanges();p.w.getSelection().addRange(r);
  const size=p.doc.getElementById('btnTextSize');size.dispatchEvent(new p.w.MouseEvent('mousedown',{bubbles:true}));size.click();p.doc.querySelector('[data-format="text-xl"]').click();
  assert.ok(p.doc.querySelector('#articleBody .hl-purple .text-xl'));assert.equal(p.doc.getElementById('articleBody').textContent,textBefore);
  saved=clone(p.packets.filter(x=>x.type==='state_commit').at(-1).state);assert.match(saved.articles['post-1'].paragraphs[0],/text-xl/);assert.match(saved.articles['post-1'].paragraphs[0],/hl-purple/);
  p.doc.getElementById('btnUndo').click();assert.equal(p.doc.querySelector('#articleBody .text-xl'),null);assert.ok(p.doc.querySelector('#articleBody .hl-purple'));assert.equal(p.errors.length,0,p.errors.join('\n'));
 }finally{p.close();}
 const reload=await page(false,saved);try{reload.doc.querySelector('[data-portal-post="post-1"]').click();assert.ok(reload.doc.querySelector('#articleBody .hl-purple .text-xl'));}finally{reload.close();}
});

test('Article formatting: whole-article size works without selection; arbitrary style/events are still stripped',async()=>{
 const state=clone(initial);state.articles['post-1'].paragraphs=['<span class="hl-pink text-lg evil" onclick="alert(1)" style="position:fixed">Текст</span>','Другой абзац'];const p=await page(true,state);
 try{
  p.doc.querySelector('[data-portal-post="post-1"]').click();assert.equal(p.doc.querySelector('#articleBody [onclick]'),null);assert.equal(p.doc.querySelector('#articleBody .voc-paragraph [style]'),null);assert.equal(p.doc.querySelector('#articleBody .evil'),null);assert.ok(p.doc.querySelector('#articleBody .hl-pink.text-lg'));
  p.doc.getElementById('editorToggleBtn').click();p.doc.getElementById('btnTextSize').click();p.doc.getElementById('formatWholeArticle').checked=true;p.doc.querySelector('[data-format="text-sm"]').click();assert.equal(p.doc.querySelectorAll('#articleBody .text-sm').length,2);
 }finally{p.close();}
});

test('Multi-option UI: add/remove, validation, ten-answer cap, vote/change/cancel, no-op edit preserves identity, reset rotates identity',async()=>{
 const p=await page(true);try{
  p.doc.getElementById('editorToggleBtn').click();p.doc.getElementById('editPollVotesBtn').click();const original=initial.articles['post-1'].issuePoll.id;
  p.doc.getElementById('savePollCfgBtn').click();assert.ok(p.doc.getElementById('utilityModal').hidden);assert.match(p.doc.getElementById('pollSyncInfo').textContent,new RegExp(original));
  p.doc.getElementById('editPollVotesBtn').click();p.doc.getElementById('psAddOption').click();const inputs=()=>[...p.doc.querySelectorAll('#psOptions input')];assert.equal(inputs().length,3);
  p.doc.getElementById('savePollCfgBtn').click();assert.equal(p.doc.getElementById('utilityModal').hidden,false);inputs()[2].value='Третий ответ';
  while(inputs().length<10){p.doc.getElementById('psAddOption').click();inputs().at(-1).value='Ответ '+inputs().length;}
  assert.equal(p.doc.getElementById('psAddOption').disabled,true);p.doc.querySelectorAll('#psOptions [data-delete-option]')[9].click();assert.equal(inputs().length,9);p.doc.getElementById('savePollCfgBtn').click();
  const saved=clone(p.packets.filter(x=>x.type==='state_commit').at(-1).state),poll=saved.articles['post-1'].issuePoll;assert.equal(poll.options.length,9);assert.notEqual(poll.id,original);
  p.doc.getElementById('editorToggleBtn').click();p.doc.querySelector('[data-poll-choice="option-3"]').click();await tick();assert.equal(p.packets.at(-1).pollVersion,2);assert.equal(p.doc.querySelector('[data-poll-choice="option-3"]').getAttribute('aria-pressed'),'true');assert.equal(p.doc.getElementById('pollTotal').textContent,'Участников: 1');
  p.doc.getElementById('pollBtnRight').click();await tick();assert.equal(p.doc.querySelector('[data-poll-choice="option-3"]').getAttribute('aria-pressed'),'false');assert.equal(p.doc.getElementById('pollBtnRight').getAttribute('aria-pressed'),'true');
  p.doc.getElementById('pollCancelBtn').click();await tick();assert.equal(p.doc.getElementById('pollTotal').textContent,'Участников: 0');
  p.doc.getElementById('editorToggleBtn').click();p.doc.getElementById('editPollVotesBtn').click();p.doc.getElementById('resetLiveVotesBtn').click();const reset=p.packets.filter(x=>x.type==='state_commit').at(-1).state.articles['post-1'].issuePoll;assert.notEqual(reset.id,poll.id);assert.equal(reset.options.length,9);assert.equal(p.errors.length,0,p.errors.join('\n'));
 }finally{p.close();}
});

test('Event labels UI: add, rename, reorder, persist, assign, delete without deleting article; escaped output and role boundary',async()=>{
 const p=await page(true);let saved;
 try{
  p.doc.querySelector('[data-portal-post="post-1"]').click();p.doc.getElementById('editorToggleBtn').click();p.doc.getElementById('manageEventLabelsBtn').click();p.doc.getElementById('addEventLabelBtn').click();let rows=p.doc.getElementById('eventLabelRows');let input=rows.querySelectorAll('input')[2];const labelId=input.dataset.labelId;input.value='<img src=x onerror=alert(1)> Экстренно';rows.querySelector('[data-move="2"][data-dir="-1"]').click();rows.querySelector('[data-move="1"][data-dir="-1"]').click();p.doc.getElementById('saveEventLabelsBtn').click();
  saved=clone(p.packets.filter(x=>x.type==='state_commit').at(-1).state);assert.equal(saved.eventLabels[0].id,labelId);let select=p.doc.getElementById('articlePrioritySelect');select.value=labelId;select.dispatchEvent(new p.w.Event('change'));assert.equal(p.doc.getElementById('articleEventTag').textContent,'<img src=x onerror=alert(1)> Экстренно');assert.equal(p.doc.querySelector('#articleEventTag img'),null);
  p.doc.getElementById('manageEventLabelsBtn').click();p.doc.querySelector('[data-remove="0"]').click();p.doc.getElementById('saveEventLabelsBtn').click();saved=clone(p.packets.filter(x=>x.type==='state_commit').at(-1).state);assert.equal(saved.articles['post-1'].newsPriority,'normal');assert.equal(Object.keys(saved.articles).length,Object.keys(initial.articles).length);assert.ok(!saved.eventLabels.some(x=>x.id===labelId));assert.equal(p.errors.length,0,p.errors.join('\n'));
 }finally{p.close();}
 const editor=await page(false,saved,{user:{key:'user-1',username:'Редактор',accessRole:'editor'}});try{editor.doc.querySelector('[data-portal-post="post-1"]').click();editor.doc.getElementById('editorToggleBtn').click();assert.equal(editor.doc.getElementById('manageEventLabelsBtn').hidden,true);editor.doc.getElementById('manageEventLabelsBtn').click();assert.equal(editor.doc.getElementById('utilityModal').hidden,true);}finally{editor.close();}
});

test('Article day columns: hot/focus on left, same CRS date bulletins on right, archive unaffected by today, links and escaped titles',async()=>{
 const s=clone(initial),template=s.articles['post-1'];const article=(id,type,time,title=id)=>({...clone(template),id,newsPriority:type,createdAt:Date.parse(time),title});
 s.articles={current:article('current','normal','2026-11-20T21:00:00Z'),hot:article('hot','urgent','2026-11-21T19:00:00Z'),focus:article('focus','important','2026-11-21T10:00:00Z'),same:article('same','bulletin','2026-11-21T20:59:59Z','Сводка <img src=x>'),previous:article('previous','bulletin','2026-11-20T20:59:59Z'),next:article('next','bulletin','2026-11-21T21:00:00Z'),today:article('today','bulletin',new Date().toISOString()),ordinary:article('ordinary','normal','2026-11-21T12:00:00Z')};s.postOrder=Object.keys(s.articles);
 const p=await page(true,s);try{
  p.doc.querySelector('[data-portal-post="current"]').click();
  assert.deepEqual([...p.doc.querySelectorAll('#otherHeadlinesList [data-day-post]')].map(b=>b.dataset.dayPost),['focus','hot']);assert.deepEqual([...p.doc.querySelectorAll('#alsoInNewsList [data-day-post]')].map(b=>b.dataset.dayPost),['same']);assert.equal(p.doc.querySelector('#alsoInNewsList img'),null);assert.match(p.doc.getElementById('alsoInNewsList').getAttribute('aria-label'),/2026-11-21/);
  p.doc.getElementById('editorToggleBtn').click();assert.equal(p.doc.getElementById('addAlsoNewsBtn').hidden,true);assert.equal(p.doc.getElementById('addOtherHeadlineBtn').hidden,true);
  p.doc.querySelector('#alsoInNewsList [data-day-post]').click();assert.equal(p.doc.getElementById('articleTitle').textContent,'Сводка <img src=x>');assert.equal(p.doc.querySelector('#alsoInNewsList [data-day-post="same"]'),null);assert.match(p.doc.getElementById('alsoInNewsList').textContent,/Сводок.*нет/);assert.equal(p.errors.length,0,p.errors.join('\n'));
 }finally{p.close();}
});

test('AI article without poll: snapshot, reader and editor do not recreate fallback poll or artificial votes',async()=>{
 const s=clone(initial);s.articles['post-1'].pollDisabled=true;s.articles['post-1'].issuePoll=null;const p=await page(true,s);
 try{p.doc.querySelector('[data-portal-post="post-1"]').click();assert.equal(p.doc.getElementById('pollCard').hidden,true);p.doc.getElementById('editorToggleBtn').click();assert.equal(p.doc.getElementById('pollCard').hidden,true);assert.equal(p.errors.length,0,p.errors.join('\n'));}finally{p.close();}
});

test('DOM: "Связать с публикациями" when creating a post and when editing either linked article (two-way)',async()=>{
  const p=await page(true);
  try {
    p.doc.getElementById('editorToggleBtn').click();
    p.doc.querySelector('[data-nav-id="army"]').click();
    p.doc.querySelector('[data-create-section="army"]').click();
    p.doc.getElementById('npTitle').value='Продолжение истории';p.doc.getElementById('npBody').value='Абзац';
    p.doc.querySelector('#npLinksHost [data-link-picker]').click();
    p.doc.querySelector('.link-picker [data-post="post-1"]').click();
    [...p.doc.querySelectorAll('.link-picker button')].find(b=>b.textContent==='Готово').click();
    assert.match(p.doc.getElementById('npLinksHost').textContent,/Связано с публикациями: 1/);
    p.doc.getElementById('publishNewPostBtn').click();
    let saved=p.packets.filter(packet=>packet.type==='state_commit').at(-1).state;const id=saved.postOrder[0];
    assert.deepEqual(saved.articles[id].relatedPosts,['post-1']);
    // Now edit the OLDER article: the link is visible there too and can be removed from that side.
    assert.match(p.doc.getElementById('articleLinksBtn').textContent,/Связано с публикациями: 1/);
    p.doc.getElementById('articleBackBtn').click();
    p.doc.querySelector('[data-nav-id="main"]')?.click();
    const open=p.doc.querySelector('[data-portal-post="post-1"]');open.click();
    assert.match(p.doc.getElementById('articleLinksBtn').textContent,/Связано с публикациями: 1/);
    p.doc.getElementById('articleLinksBtn').click();
    const box=p.doc.querySelector(`.link-picker [data-post="${id}"]`);assert.equal(box.checked,true);box.click();
    [...p.doc.querySelectorAll('.link-picker button')].find(b=>b.textContent==='Готово').click();
    saved=p.packets.filter(packet=>packet.type==='state_commit').at(-1).state;
    assert.equal(saved.articles[id].relatedPosts,undefined);assert.equal(saved.articles['post-1'].relatedPosts,undefined);
    assert.equal(p.errors.length,0,p.errors.join('\n'));
  } finally {p.close();}
});

test('DOM: oversized local history from old builds is trimmed on load and a new post is still sent',async()=>{
  const huge=JSON.stringify(Array.from({length:40},(_,i)=>({id:'rev'+i,ts:i,stateSnap:{articles:{x:{paragraphs:['я'.repeat(100000)]}}}})));
  const p=await page(true,clone(initial),{beforeLoad:w=>w.localStorage.setItem('voc_revisions_v4_2026',huge)});
  try {
    assert.ok((p.w.localStorage.getItem('voc_revisions_v4_2026')||'').length<=1200000,'trimmed to the budget');
    p.doc.getElementById('editorToggleBtn').click();
    p.doc.querySelector('[data-nav-id="army"]').click();p.doc.querySelector('[data-create-section="army"]').click();
    p.doc.getElementById('npTitle').value='Пост при полной памяти';p.doc.getElementById('npBody').value='Абзац';
    p.doc.getElementById('publishNewPostBtn').click();
    const saved=p.packets.filter(packet=>packet.type==='state_commit').at(-1)?.state;
    assert.equal(saved.articles[saved.postOrder[0]].title,'Пост при полной памяти');
    assert.ok((p.w.localStorage.getItem('voc_revisions_v4_2026')||'').length<=1200000);
    assert.equal(p.errors.length,0,p.errors.join('\n'));
  } finally {p.close();}
});

test('Photos: owner browser moves old embedded photos to storage once (links only), never while editing or for editors',async()=>{
 const photo='data:image/jpeg;base64,'+'/9j/'+'A'.repeat(5000),second='data:image/png;base64,'+'iVBO'+'B'.repeat(4000);
 const withPhotos=clone(initial);withPhotos.articles['post-1'].bannerImage=photo;withPhotos.articles['post-2'].bannerImage=photo;
 withPhotos.articles['post-3'].inlineImages=[{url:second,caption:'Подпись',layout:'center'}];
 const run=async(user,editing=false)=>{
  const uploads=[];
  const p=await page(true,clone(withPhotos),{user,beforeLoad:w=>{
   w.eval(fs.readFileSync('vendor/image-tools.js','utf8'));
   w.VocMediaStorage=()=>({uploadPhoto:async blob=>{uploads.push(blob.type);return 'https://project.supabase.co/storage/v1/object/public/voc-images/u/'+uploads.length+'.jpg';}});
  }});
  if(editing)p.doc.getElementById('editorToggleBtn').click();
  p.hooks.settled();for(let i=0;i<20;i++)await tick();
  return {p,uploads,commits:p.packets.filter(x=>x.type==='state_commit')};
 };
 const owner=await run({key:'user-1',username:'Редактор',isAdmin:true,accessRole:'owner'});
 try{
  assert.deepEqual(owner.uploads,['image/jpeg','image/png'],'each distinct photo uploaded once, original format kept');
  assert.equal(owner.commits.length,1);const saved=owner.commits[0].state;
  assert.match(saved.articles['post-1'].bannerImage,/^https:\/\/project\.supabase\.co\//);assert.equal(saved.articles['post-1'].bannerImage,saved.articles['post-2'].bannerImage);
  assert.equal(saved.articles['post-3'].inlineImages[0].caption,'Подпись');assert.match(saved.articles['post-3'].inlineImages[0].url,/^https:/);
  assert.ok(!JSON.stringify(saved).includes('data:image/'),'no embedded photo left');
  assert.equal(saved.articles['post-1'].title,initial.articles['post-1'].title,'nothing else changed');
  assert.equal(owner.p.errors.length,0,owner.p.errors.join('\n'));
 }finally{owner.p.close();}
 for(const [user,editing] of [[{key:'user-1',username:'Редактор',isAdmin:false,accessRole:'editor'},false],[{key:'user-1',username:'Редактор',isAdmin:true,accessRole:'owner'},true]]){
  const other=await run(user,editing);
  try{assert.equal(other.uploads.length,0);assert.equal(other.commits.length,0);}finally{other.p.close();}
 }
});

test('Instant open: cached cloud copy is shown before the cloud answers; first visit shows a loading cover, not the starter posts',async()=>{
 const cachedState=clone(initial);cachedState.articles.cached={...clone(initial.articles['post-1']),id:'cached',title:'Новость из кэша',createdAt:Date.now()};cachedState.postOrder.unshift('cached');
 for(const withCache of [true,false]){
  let open,puts=[];const gate=new Promise(r=>{open=r;});
  const p=await page(false,clone(initial),{beforeLoad:w=>{
   w.VocStateCache={get:async()=>withCache?{state:clone(cachedState)}:null,put:value=>puts.push(JSON.parse(JSON.stringify(value)))};
   const original=w.VocCloudSync;w.VocCloudSync=(c,h)=>{const api=original(c,h),start=api.start;api.start=()=>gate.then(()=>start.call(api));return api;};
  }});
  try{
   assert.equal(p.doc.body.classList.contains('voc-first-load'),!withCache);
   if(withCache)assert.equal(p.doc.querySelector('.portal-featured').dataset.portalPost,'cached','cached news visible immediately');
   open();for(let i=0;i<5;i++)await tick();
   assert.equal(p.doc.body.classList.contains('voc-first-load'),false,'cover removed by the first cloud copy');
   assert.equal(p.doc.querySelector('.portal-featured').dataset.portalPost,'post-1','fresh cloud copy replaces the cache');
   assert.ok(puts.length&&puts.at(-1).postOrder[0]==='post-1','fresh copy cached in IndexedDB');
   assert.equal(p.w.localStorage.getItem('voc_state_v4_2026'),null,'site copy not stored in localStorage (kept free for unsent changes)');
   assert.equal(p.errors.length,0,p.errors.join('\n'));
  }finally{p.close();}
 }
});
