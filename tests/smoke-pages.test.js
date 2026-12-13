// Whole-page smoke test: every page is loaded like a browser does it (real HTML, every <script> tag
// from disk, inline scripts included) against a fake cloud with a realistic, large site. Any script
// error, unhandled rejection or console.error fails the test. Guest and signed-in owner.
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom');
const base=require('../state.json');
const owner='a1111111-1111-4111-8111-111111111111';

function bigSite(){
 const s=JSON.parse(JSON.stringify(base));
 for(let i=0;i<150;i++){const id='p'+i;s.articles[id]={...JSON.parse(JSON.stringify(base.articles['post-2'])),id,title:'Публикация '+i,createdAt:Date.now()-i*3600e3,
  bannerImage:i%3?'https://sjpdmrelfhmjyprtiohb.supabase.co/storage/v1/object/public/voc-images/u/'+i+'.webp':'',relatedPosts:i%10===1?['p'+(i-1)]:undefined};s.postOrder.unshift(id);}
 s.discussionTopicsInitialized=true;s.discussionTopics=[{id:'topic-main',title:'Общая тема'}];
 return s;
}
// Same order as the browser: each <script src> is replaced by the file's content (inline scripts stay).
function inlineScripts(html){
 return html.replace(/<script src="([^"?]+)(?:\?[^"]*)?"><\/script>/g,(_m,file)=>'<script>'+fs.readFileSync(path.join(__dirname,'..',file),'utf8').replace(/<\/script/gi,'<\\/script')+'\n</script>');
}
async function boot(page,signedIn){
 const errors=[],site=bigSite();
 const virtualConsole=new VirtualConsole();
 virtualConsole.on('jsdomError',e=>errors.push('jsdomError: '+(e.detail?.stack||e.stack||e.message)));
 virtualConsole.on('error',(...a)=>errors.push('console.error: '+a.map(String).join(' ')));
 const reply=(data,status=200)=>({ok:status<300,status,json:async()=>JSON.parse(JSON.stringify(data)),text:async()=>JSON.stringify(data)});
 const dom=new JSDOM(inlineScripts(fs.readFileSync(page,'utf8')),{url:'https://example.test/site/'+page,runScripts:'dangerously',pretendToBeVisual:true,virtualConsole,
  beforeParse(w){
   w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=function(){};w.confirm=()=>true;w.alert=()=>{};
   w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}}));
   w.addEventListener('unhandledrejection',e=>errors.push('unhandledrejection: '+(e.reason?.stack||e.reason)));
   if(signedIn)w.localStorage.setItem('voc_cloud_sjpdmrelfhmjyprtiohb.supabase.co_session',JSON.stringify({access_token:'t',refresh_token:'r',expires_at:9999999999,user:{id:owner,email:'owner@example.test',user_metadata:{username:'Dofri Sanders'}}}));
   w.WebSocket=class{constructor(){setTimeout(()=>this.onclose?.({code:1006}),5);}send(){}close(){}};
   w.fetch=async(url,options={})=>{
    const href=String(url instanceof w.URL?url.href:url);
    if(href.includes('example.test/site/')){const file=new URL(href).pathname.replace(/^\/site\//,'');return reply(JSON.parse(fs.readFileSync(path.join(__dirname,'..',file),'utf8')));}
    const name=href.split('/rpc/')[1]?.split('?')[0];
    const me={key:owner,username:'Dofri Sanders',role:'Главный редактор',accessRole:'owner',isAdmin:true,accessRevision:1};
    if(href.includes('/auth/v1/'))return reply({access_token:'t',refresh_token:'r',expires_at:9999999999,user:{id:owner,user_metadata:{username:'Dofri Sanders'}}});
    if(name==='voc_snapshot')return reply({cloudRevision:1,stateRevision:1,accessRevision:1,profilesRevision:1,state:site,chat:[],discussions:[],votes:{},deletedChatIds:{},deletedDiscIds:{}});
    if(name==='voc_me'||name==='voc_access_me')return reply(me);
    if(name==='voc_characters')return reply({characters:[],limit:3});
    if(name==='voc_editorial_appeals')return reply({version:1,appeals:[],items:[]});
    if(name==='voc_ai_draft')return reply({version:2,drafts:[],topics:[],config:{}});
    if(name==='voc_reader')return reply({version:1,items:[],subscriptions:[],hub:{},history:[]});
    if(name==='voc_publications'||name==='voc_suggestions')return reply({items:[],publications:[],suggestions:[]});
    if(href.includes('/functions/v1/'))return reply({configured:false});
    return reply([]);
   };
  }});
 const w=dom.window;
 await new Promise(resolve=>{if(w.document.readyState==='complete')resolve();else w.addEventListener('load',resolve);});
 for(let i=0;i<40;i++)await new Promise(r=>setTimeout(r,10));
 return {w,doc:w.document,errors,close:()=>w.close()};
}

for(const page of ['index.html','ai.html','editorial.html','suggest.html','appeal.html'])for(const signedIn of [false,true]){
 test(`smoke: ${page} boots without script errors (${signedIn?'owner':'guest'})`,async()=>{
  const p=await boot(page,signedIn);
  try{
   assert.deepEqual(p.errors,[],p.errors.join('\n\n'));
   if(page==='index.html'){
    assert.equal(p.doc.body.classList.contains('voc-first-load'),false,'loading cover gone after the cloud copy');
    assert.equal(p.doc.querySelector('.portal-featured')?.dataset.portalPost,'p0','newest cloud publication leads the front page');
    assert.match(p.doc.getElementById('syncStatusLabel').textContent,/подключена/);
    assert.ok(p.doc.querySelectorAll('[data-portal-post]').length>5,'news feed rendered');
    assert.equal(p.doc.getElementById('articleAiSource'),null);
    assert.equal(typeof p.w.mqtt,'undefined','MQTT library not loaded in cloud mode');
    // Open an article and walk the sections: still no errors.
    p.doc.querySelector('[data-portal-post]').click();
    for(const nav of p.doc.querySelectorAll('[data-nav-id]'))nav.click();
    for(let i=0;i<5;i++)await new Promise(r=>setTimeout(r,10));
    assert.deepEqual(p.errors,[],p.errors.join('\n\n'));
    if(signedIn)assert.equal(p.w.VocImageTools.storageReady,true,'photo storage configured for staff');
   }else if(page==='ai.html'){
    assert.equal(p.doc.getElementById('aiLocked').hidden,signedIn,'owner unlocked, guest locked');
   }
  }finally{p.close();}
 });
}
