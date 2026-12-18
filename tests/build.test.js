const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

function guardContext({build,href='https://example.test/portal/?join=1',nextBuild,openedAgo=0,active=null,session=new Map()}){
  const elements={siteUpdateNotice:{hidden:true},siteUpdateText:{},siteUpdateBtn:{},siteBuildLabel:{}};
  const log={replaced:null,reloadFetch:0,next:nextBuild||build,offline:false,historyUrl:null};
  const start=Date.now();let clockOffset=0;
  const FakeDate=class extends Date{static now(){return start+clockOffset;}};
  const listeners={},timers=[];
  const context=vm.createContext({URL,Date:FakeDate,setInterval(){},setTimeout(fn,ms){timers.push({fn,ms});},window:{},
    sessionStorage:{getItem:k=>session.get(k)??null,setItem:(k,v)=>session.set(k,String(v))},
    history:{state:null,replaceState:(_s,_t,url)=>{log.historyUrl=url;}},
    location:{href,replace:url=>{log.replaced=url;}},
    document:{documentElement:{dataset:{build}},body:{},activeElement:active,baseURI:'https://example.test/portal/',visibilityState:'visible',addEventListener(type,fn){listeners[type]=fn;},getElementById:id=>elements[id]},
    fetch:async(url,options)=>{
      if(options.cache==='reload'){log.reloadFetch++;return {ok:true};}
      assert.equal(options.cache,'no-store');assert.match(url.href,/\/portal\/build.json\?_t=/);
      if(log.offline)throw Error('offline');return {ok:true,json:async()=>({build:log.next})};
    }});
  context.window=context;
  vm.runInContext(fs.readFileSync('vendor/build-guard.js','utf8'),context);
  clockOffset=openedAgo;
  return {guard:context.VocBuildGuard,elements,log,session,listeners,timers,later:ms=>{clockOffset+=ms;}};
}
const flush=()=>new Promise(r=>setTimeout(r,0));

test('build guard: correct versions and cache-busting assets on every page',()=>{
  const build=JSON.parse(fs.readFileSync('build.json')).build;
  for(const page of ['index.html','ai.html','editorial.html','suggest.html','appeal.html','signal.html','breach.html','cantina.html','cantina-cis.html','map.html']){
    const html=fs.readFileSync(page,'utf8');
    assert.ok(html.includes('data-build="'+build+'"'),page);
    for(const match of html.matchAll(/(?:src|href)="((?:vendor\/[^\"]+\.js|app\.js|[a-z-]+-page\.js|sync-config\.js|[a-z]+\.css))([^\"]*)"/g)) assert.equal(match[2],'?v='+build,page+' '+match[1]);
  }
  assert.ok(fs.readFileSync('app.js','utf8').includes('APP_BUILD = "'+build+'"'));
});

test('build guard: a new version loads by itself (no Ctrl+F5), but never interrupts editing or typing and never loops',async()=>{
  const build=JSON.parse(fs.readFileSync('build.json')).build;
  // Right after opening: offline/unchanged are not updates; a new build reloads automatically, keeping ?join=1.
  let g=guardContext({build});
  await g.guard.check();assert.equal(g.guard.outdated,false);
  g.log.offline=true;await g.guard.check();assert.equal(g.guard.outdated,false);
  g.log.offline=false;g.log.next='a-new-build';await g.guard.check();await flush();
  assert.equal(g.guard.outdated,true);assert.equal(g.log.reloadFetch,1,'cached page refreshed first');
  assert.equal(new URL(g.log.replaced).searchParams.get('join'),'1');assert.equal(new URL(g.log.replaced).searchParams.get('_v'),'a-new-build');
  // Same tab, still the old page (CDN not updated yet): no reload loop, the bar is shown instead.
  g=guardContext({build,nextBuild:'a-new-build',session:g.session});await g.guard.check();await flush();
  assert.equal(g.log.replaced,null);assert.equal(g.elements.siteUpdateNotice.hidden,false);
  // Long-open tab while editing: bar only; when the page reports it is safe again, it updates itself.
  g=guardContext({build,nextBuild:'newer',openedAgo:60000});let editing=true;g.guard.safeToReload=()=>!editing;
  await g.guard.check();await flush();assert.equal(g.log.replaced,null);assert.equal(g.elements.siteUpdateNotice.hidden,false);
  editing=false;g.guard.retry();await flush();assert.equal(new URL(g.log.replaced).searchParams.get('_v'),'newer');
  // Typing in a field right after opening: no automatic reload; the button still works.
  g=guardContext({build,nextBuild:'newer2',active:{tagName:'TEXTAREA',type:'textarea'}});
  await g.guard.check();await flush();assert.equal(g.log.replaced,null);
  g.elements.siteUpdateBtn.onclick();await flush();assert.equal(new URL(g.log.replaced).searchParams.get('_v'),'newer2');
  // Pages without their own check (forms) update by themselves only shortly after opening.
  g=guardContext({build,nextBuild:'newer3',openedAgo:60000});await g.guard.check();await flush();assert.equal(g.log.replaced,null);
  // After an automatic update the helper parameter disappears from the address.
  g=guardContext({build,href:'https://example.test/portal/?post=p1&_v='+build});
  assert.equal(g.log.historyUrl,'https://example.test/portal/?post=p1');
});

test('build guard: Ctrl+F5 hint — in the update bar, as a short note right after an automatic update, and next to the version',async()=>{
  const build=JSON.parse(fs.readFileSync('build.json')).build;
  // After an automatic update: small note with Ctrl+F5, closes by button or by itself.
  let g=guardContext({build,href:'https://example.test/portal/?_v='+build});
  g.listeners.DOMContentLoaded();
  assert.equal(g.elements.siteBuildLabel.textContent,'Версия '+build+' · если сайт выглядит по-старому, нажмите Ctrl+F5');
  assert.equal(g.elements.siteUpdateNotice.hidden,false);assert.match(g.elements.siteUpdateText.textContent,/^Сайт обновлён\. .*Ctrl\+F5/);
  assert.equal(g.elements.siteUpdateBtn.textContent,'Понятно');g.elements.siteUpdateBtn.onclick();assert.equal(g.elements.siteUpdateNotice.hidden,true);
  assert.equal(g.log.replaced,null,'the note never reloads');
  g=guardContext({build,href:'https://example.test/portal/?_v='+build});g.listeners.DOMContentLoaded();
  const hide=g.timers.find(t=>t.ms===15000);assert.ok(hide);hide.fn();assert.equal(g.elements.siteUpdateNotice.hidden,true);
  // A normal open: no note.
  g=guardContext({build});g.listeners.DOMContentLoaded();assert.equal(g.elements.siteUpdateNotice.hidden,true);
  // A newer version while the note is shown: the bar switches to the update offer and keeps it.
  g=guardContext({build,href:'https://example.test/portal/?_v='+build,nextBuild:'newer4',openedAgo:60000});g.listeners.DOMContentLoaded();await flush();await flush();
  assert.equal(g.elements.siteUpdateNotice.hidden,false);assert.match(g.elements.siteUpdateText.textContent,/^Доступна новая версия сайта\. Нажмите Ctrl\+F5/);
  assert.equal(g.elements.siteUpdateBtn.textContent,'Обновить сайт');g.timers.find(t=>t.ms===15000).fn();assert.equal(g.elements.siteUpdateNotice.hidden,false,'auto-hide does not hide an update offer');
});
