const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {JSDOM}=require('jsdom');
function setup(){const dom=new JSDOM('<div id="editorialWorkspace"><div class="ai-actions"></div></div>',{url:'https://site.test',runScripts:'outside-only'}),w=dom.window;const navigation=[];let remote=0;
 w.fetch=()=>{remote++;throw Error('No network allowed');};w.eval(fs.readFileSync('vendor/golo.js','utf8'));const ui=w.VocGolo.create({onNavigate:x=>navigation.push(x),getClient:()=>{remote++;throw Error('No client allowed');},getUser:()=>{throw Error('No login needed');},editorial:true});
 return {w,doc:w.document,ui,navigation,get remote(){return remote;},close:()=>w.close()};}
function topic(p,id){p.doc.querySelector(`[data-topic="${id}"]`).click();return p.doc.getElementById('goloAnswer');}

test('Golo is a local help menu without AI, login, free-text input or editorial generation',()=>{const p=setup();try{
 p.doc.getElementById('goloHelpBtn').click();assert.equal(p.doc.getElementById('goloModal').hidden,false);assert.match(p.doc.getElementById('goloContext').textContent,/без ИИ/);
 assert.equal(p.doc.querySelectorAll('.golo-topics button').length,7);assert.equal(p.doc.querySelector('form,textarea,input,#goloChatTab,#goloEditorTab,#editorialGoloBtn,#goloConsent'),null);
 for(const b of p.doc.querySelectorAll('.golo-topics button')){b.click();assert.ok(p.doc.getElementById('goloAnswer').textContent.length>50);}
 p.ui.update();p.ui.open('chat');assert.equal(p.remote,0);assert.equal(p.w.localStorage.length,0);assert.equal(p.w.sessionStorage.length,0);
 }finally{p.close();}});

test('Golo topic menu opens trusted navigation and keeps only the current help card',()=>{const p=setup();try{
 p.ui.open();let answer=topic(p,'chat');assert.match(answer.textContent,/Создать чат/);answer.querySelector('button').click();assert.deepEqual(p.navigation,['messages']);assert.equal(p.doc.getElementById('goloModal').hidden,true);
 p.ui.open();answer=topic(p,'register');answer.querySelector('button').click();assert.deepEqual(p.navigation,['messages','register']);
 p.ui.open();answer=topic(p,'characters');answer.querySelector('button').click();assert.equal(p.navigation.at(-1),'account');
 for(const [id,href] of [['news','index.html'],['suggest','suggest.html'],['editorial','editorial.html']])assert.equal(topic(p,id).querySelector('a').getAttribute('href'),href);
 assert.equal(p.doc.querySelectorAll('#goloAnswer').length,1);assert.doesNotMatch(topic(p,'editorial').textContent,/вычитать|выбранный текст/);assert.equal(p.remote,0);
 }finally{p.close();}});

test('Golo modal closes with Escape/backdrop and restores launcher focus',()=>{const p=setup();try{
 const launch=p.doc.getElementById('goloHelpBtn'),modal=p.doc.getElementById('goloModal');launch.focus();launch.click();assert.equal(launch.getAttribute('aria-expanded'),'true');
 modal.dispatchEvent(new p.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(modal.hidden,true);assert.equal(p.doc.activeElement,launch);assert.equal(launch.getAttribute('aria-expanded'),'false');
 launch.click();modal.click();assert.equal(modal.hidden,true);
 }finally{p.close();}});

test('Golo retired AI has no transport, function, installation bundle or build command',()=>{
 const source=fs.readFileSync('vendor/cloud-sync.js','utf8');assert.doesNotMatch(source,/goloStatus|golo-assistant|GOLO_/);assert.doesNotMatch(fs.readFileSync('vendor/golo.js','utf8'),/fetch\(|getClient\b|OpenRouter|randomUUID|localStorage|sessionStorage/);
 assert.equal(JSON.parse(fs.readFileSync('package.json','utf8')).scripts['build:golo-function'],undefined);assert.doesNotMatch(fs.readFileSync('supabase/config.toml','utf8'),/golo-assistant/);
 for(const path of ['supabase/functions/golo-assistant','cloud/golo-assistant.ts','cloud/golo.sql','docs/golo-install.txt','docs/golo-function-install.txt'])assert.equal(fs.existsSync(path),false,path);
 assert.ok(fs.existsSync('supabase/functions/ai-editor/index.ts'));assert.ok(fs.existsSync('assets/golo-avatar.webp'));
});
