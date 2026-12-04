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

async function page(isAdmin=false, state=clone(initial)) {
  const errors=[];
  const virtualConsole=new VirtualConsole();
  virtualConsole.on('jsdomError',error=>errors.push(error.message));
  const dom=new JSDOM(fs.readFileSync('index.html','utf8'),{url:'https://example.test/aura_saiter/',runScripts:'outside-only',virtualConsole});
  const w=dom.window;
  const packets=[];
  let hooks;
  w.scrollTo=()=>{};
  w.confirm=()=>true;
  w.fetch=async()=>({ok:true,json:async()=>clone(state)});
  w.VOC_SYNC_CONFIG={supabase:{url:'https://example.supabase.co',publishableKey:'sb_publishable_test'}};
  w.VocPortal=Portal;
  w.VocSyncWire=require("../vendor/sync-wire");
  w.VocCloudSync=(_config,h)=>{
    hooks=h;
    return {ready:true,async start(){
      hooks.snapshot({state:clone(state),votes:{},chat:[],discussions:[]});
      hooks.user({key:'user-1',username:'Редактор',isAdmin});
    },async sync(){}, send(packet){packets.push(clone(packet));}, registrationInfo:async()=>({mailer_autoconfirm:true})};
  };
  w.eval(fs.readFileSync('app.js','utf8'));
  await tick(); await tick();
  assert.equal(errors.length,0,errors.join('\n'));
  return {w,doc:w.document,packets,hooks,errors,close:()=>w.close()};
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
    assert.equal(p.packets.at(-1).type,'vote');
    assert.equal(p.packets.at(-1).choice,'left');
    assert.equal(p.doc.getElementById('pollBtnLeft').getAttribute('aria-pressed'),'true');
    p.doc.getElementById('pollBtnRight').click();
    assert.equal(p.doc.getElementById('pollTotal').textContent,'Участников: 1');
    p.doc.getElementById('pollCancelBtn').click();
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
    const firstId=p.packets.at(-1).pollId;
    p.doc.querySelector('[data-portal-post="post-2"]').click();
    assert.equal(p.doc.getElementById('pollTotal').textContent,'Участников: 0');
    p.doc.getElementById('pollBtnRight').click();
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
