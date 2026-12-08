const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {JSDOM}=require('jsdom');const tick=()=>new Promise(setImmediate);
async function setup(options={}){const dom=new JSDOM('<div id="editorialWorkspace"><div class="ai-actions"></div></div>',{url:'https://site.test',runScripts:'outside-only'}),w=dom.window;let user=options.user??null,logins=0,navigation=[];const calls=[];
 const client={async goloStatus(){return {configured:true};},async golo(p){calls.push(p);return {id:p.requestId,text:'Ответ Голо'};},...options.client};w.eval(fs.readFileSync('vendor/golo.js','utf8'));const ui=w.VocGolo.create({getClient:()=>client,getUser:()=>user,onLogin:()=>logins++,onNavigate:x=>navigation.push(x),editorial:options.editorial===true});await tick();
 return {w,doc:w.document,ui,calls,client,navigation,get logins(){return logins;},setUser:u=>{user=u;ui.update();},close:()=>w.close()};}
const member={key:'account',characterId:'rex',username:'Рекс',accessRole:'member'};
function consent(p){const c=p.doc.getElementById('goloConsent');c.checked=true;c.dispatchEvent(new p.w.Event('change'));}
function submit(p,text){p.doc.getElementById('goloText').value=text;p.doc.querySelector('.golo-form').dispatchEvent(new p.w.Event('submit',{cancelable:true}));}

test('Golo UI: guest help is honest, usable without AI, navigation actions use trusted buttons/links',async()=>{
 let remote=0;const p=await setup({client:{async goloStatus(){remote++;throw Error('must not run');},async golo(){remote++;throw Error('must not run');}}});try{
  p.doc.getElementById('goloHelpBtn').click();assert.match(p.doc.getElementById('goloContext').textContent,/без ИИ/);submit(p,'Как написать человеку?');assert.match(p.doc.getElementById('goloMessages').textContent,/Создать чат/);
  p.doc.querySelector('#goloMessages article:last-child button').click();assert.deepEqual(p.navigation,['messages']);
  p.ui.open();submit(p,'<img src=x onerror=alert(1)>');assert.equal(p.doc.querySelector('#goloMessages img'),null);
  p.doc.getElementById('goloChatTab').click();assert.equal(p.doc.getElementById('goloLogin').hidden,false);assert.equal(p.doc.getElementById('goloSend').disabled,true);p.doc.getElementById('goloLogin').click();assert.equal(p.logins,1);assert.equal(remote,0);assert.equal(p.w.localStorage.length,0);
 }finally{p.close();}
});

test('Golo UI: consent required, literal safe AI text, no private state uploads and confirmed short history',async()=>{
 const p=await setup({user:member,client:{async golo(p){return {id:p.requestId,text:'<img src=x onerror=alert(1)> Ответ'};}}});try{
  p.ui.open('chat');await tick();assert.equal(p.doc.getElementById('goloSend').disabled,true);consent(p);assert.equal(p.doc.getElementById('goloSend').disabled,false);
  submit(p,'Привет');await tick();assert.equal(p.doc.getElementById('goloText').value,'');assert.match(p.doc.getElementById('goloMessages').textContent,/<img src=x/);assert.equal(p.doc.querySelector('#goloMessages img'),null);assert.equal(p.w.localStorage.length,0);
 }finally{p.close();}
});

test('Golo UI: uncertain request is retried with same UUID, text retained, late logout reply is ignored',async()=>{
 let fail=true,release;const packets=[];const p=await setup({user:member,client:{async golo(packet){packets.push(packet);if(fail)throw Error('offline');return new Promise(r=>release=r);}}});try{
  p.ui.open('chat');await tick();consent(p);submit(p,'Доставь один раз');await tick();assert.equal(p.doc.getElementById('goloText').value,'Доставь один раз');assert.match(p.doc.getElementById('goloStatus').textContent,/offline/);
  fail=false;submit(p,'Доставь один раз');await tick();assert.equal(packets[0].requestId,packets[1].requestId);
  p.setUser(null);release({id:packets[1].requestId,text:'Приватный ответ прошлого аккаунта'});await tick();assert.ok(!p.doc.getElementById('goloMessages').textContent.includes('Приватный ответ'));assert.equal(p.doc.getElementById('goloText').value,'');assert.equal(p.doc.getElementById('goloConsent').checked,false);
 }finally{p.close();}
});

test('Golo UI: editor mode explicit text only, separate history and role removal clears it',async()=>{
 const p=await setup({user:{...member,accessRole:'editor'},editorial:true});try{
  assert.equal(p.doc.getElementById('editorialGoloBtn').hidden,false);p.doc.getElementById('editorialGoloBtn').click();await tick();consent(p);submit(p,'Сократи только этот текст');await tick();assert.equal(p.calls[0].mode,'editor');assert.equal(p.calls[0].history.length,0);assert.equal(p.calls[0].text,'Сократи только этот текст');
  p.doc.getElementById('goloChatTab').click();await tick();submit(p,'Привет');await tick();assert.equal(p.calls[1].mode,'chat');assert.equal(p.calls[1].history.length,0);
  p.doc.getElementById('goloEditorTab').click();await tick();submit(p,'Ещё заголовок');await tick();assert.equal(p.calls[2].history.length,2);assert.equal(p.calls[2].history[0].content,'Сократи только этот текст');
  p.setUser(member);assert.equal(p.doc.getElementById('editorialGoloBtn').hidden,true);assert.equal(p.doc.getElementById('goloEditorTab').hidden,true);assert.ok(!p.doc.getElementById('goloMessages').textContent.includes('Сократи только'));
 }finally{p.close();}
});

test('Golo UI: missing deployment disables AI but never the built-in guide; known failed attempt gets new request ID',async()=>{
 const p=await setup({user:member,client:{async goloStatus(){return {configured:false};}}});try{
  p.ui.open('chat');await tick();assert.match(p.doc.getElementById('goloStatus').textContent,/ещё не подключён/);assert.equal(p.doc.getElementById('goloSend').disabled,true);p.doc.getElementById('goloGuideTab').click();submit(p,'новости');assert.match(p.doc.getElementById('goloMessages').textContent,/главной/);
 }finally{p.close();}
 const packets=[];const q=await setup({user:member,client:{async golo(packet){packets.push(packet);throw Object.assign(Error('Квота'),{code:'GOLO_PREVIOUS_FAILED'});}}});try{q.ui.open('chat');await tick();consent(q);submit(q,'Попробуй');await tick();submit(q,'Попробуй');await tick();assert.notEqual(packets[0].requestId,packets[1].requestId);}finally{q.close();}
});
