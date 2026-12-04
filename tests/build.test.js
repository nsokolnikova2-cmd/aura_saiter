const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

test('build guard: correct versions, cache-busting assets, visible prompt, no destructive auto-reload and offline tolerance',async()=>{
  const build=JSON.parse(fs.readFileSync('build.json')).build;
  const html=fs.readFileSync('index.html','utf8');
  assert.ok(html.includes('data-build="'+build+'"'));
  assert.ok(fs.readFileSync('app.js','utf8').includes('APP_BUILD = "'+build+'"'));
  for(const match of html.matchAll(/(?:src|href)="((?:vendor\/[^\"]+\.js|app\.js|sync-config\.js|styles\.css))([^\"]*)"/g)) assert.equal(match[2],'?v='+build);
  const elements={siteUpdateNotice:{hidden:true},siteUpdateText:{},siteUpdateBtn:{},siteBuildLabel:{}};
  let next=build, replaced=null, offline=false;
  const context=vm.createContext({URL,Date,window:{},location:{href:'https://example.test/portal/?join=1',replace:url=>{replaced=url;}},document:{documentElement:{dataset:{build}},baseURI:'https://example.test/portal/',visibilityState:'visible',addEventListener(){},getElementById:id=>elements[id]},setInterval(){},fetch:async(url,options)=>{
    assert.equal(options.cache,'no-store');assert.match(url.href,/\/portal\/build.json\?_t=/);
    if(offline) throw Error('offline');return {ok:true,json:async()=>({build:next})};
  }});
  vm.runInContext(fs.readFileSync('vendor/build-guard.js','utf8'),context);
  const guard=context.window.VocBuildGuard;
  await guard.check();assert.equal(guard.outdated,false);
  offline=true;await guard.check();assert.equal(guard.outdated,false);
  offline=false;next='a-new-build';await guard.check();
  assert.equal(guard.outdated,true);assert.equal(elements.siteUpdateNotice.hidden,false);
  assert.equal(replaced,null);
  elements.siteUpdateBtn.onclick();
  assert.equal(new URL(replaced).searchParams.get('join'),'1');
  assert.equal(new URL(replaced).searchParams.get('_v'),'a-new-build');
});
