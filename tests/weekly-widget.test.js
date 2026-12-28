'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {JSDOM}=require('jsdom');
const code=fs.readFileSync('vendor/weekly-brief.js','utf8');
test('weekly widget escapes AI output, provides source links and never publishes',async()=>{
 const dom=new JSDOM('<!doctype html><div id="x"></div>',{url:'https://site.test/ai.html',runScripts:'outside-only'}),w=dom.window;
 let seen=[];w.fetch=async(url,options)=>{seen.push({url,options});return {ok:true,json:async()=>({hourCRS:20,schedulerReady:true,items:[{period_start:'2026-12-13T17:00:00Z',period_end:'2026-12-20T17:00:00Z',state:'done',source_total:2,sources:[{key:'1',id:'post 1',title:'<img src=x onerror=alert(1)>'}],result:[{source:'1',summary:'<script>alert(1)</script>'}]}]})};};
 w.eval(code);const widget=w.VocWeeklyBrief.create({host:w.document.getElementById('x'),side:'voc',config:{url:'https://p.supabase.co',publishableKey:'public'},token:async()=> 'test-token'});
 await widget.refresh();const host=w.document.getElementById('x');
 assert.match(host.textContent,/воскресенье/);assert.match(host.textContent,/ИИ может ошибаться/);assert.match(host.textContent,/последние 1 из 2/);
 assert.equal(host.querySelector('script'),null);assert.equal(host.querySelector('img'),null);
 assert.equal(host.querySelector('a').getAttribute('href'),'index.html?post=post%201');
 assert.equal(seen.length,1);assert.deepEqual(JSON.parse(seen[0].options.body),{p_side:'voc'});
 assert.ok(seen[0].url.endsWith('/rest/v1/rpc/voc_weekly'));dom.window.close();
});
test('weekly widget discards an in-flight result when the editor session changes',async()=>{
 const dom=new JSDOM('<div id="x"></div>',{url:'https://site.test/signal.html',runScripts:'outside-only'}),w=dom.window;
 let resolve,active=true;w.fetch=()=>new Promise(r=>resolve=r);w.eval(code);
 const host=w.document.getElementById('x'),widget=w.VocWeeklyBrief.create({host,side:'cis',config:{url:'https://p.supabase.co',publishableKey:'public'},token:async()=> 'token',active:()=>active});
 const pending=widget.refresh();await new Promise(r=>setImmediate(r));active=false;widget.clear();resolve({ok:true,json:async()=>({items:[{state:'done',result:[{summary:'PRIVATE'}]}]})});await pending;
 assert.ok(!host.textContent.includes('PRIVATE'));dom.window.close();
});
test('standalone Edge and SQL install copies match their canonical sources',()=>{
 const source=fs.readFileSync('supabase/functions/weekly-ai/handler.mjs','utf8').replace(/^export (async function|function|const) /gm,'$1 ');
 const index=fs.readFileSync('supabase/functions/weekly-ai/index.ts','utf8').split('\n').filter(x=>!x.startsWith('import ')).join('\n').trim();
 const expected='// Еженедельная сводка для редакции. Вставьте целиком в weekly-ai/index.ts.\n'+source.trimEnd()+'\n\n'+index+'\n';
 assert.equal(fs.readFileSync('cloud/weekly-ai.ts','utf8'),expected);
 assert.equal(fs.readFileSync('docs/weekly-ai-function.txt','utf8'),expected);
 assert.equal(fs.readFileSync('docs/weekly-brief-install.txt','utf8'),fs.readFileSync('cloud/weekly-brief.sql','utf8'));
});
