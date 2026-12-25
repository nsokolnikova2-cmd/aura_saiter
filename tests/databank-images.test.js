const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');
const catalog=JSON.parse(fs.readFileSync('supabase/functions/ai-editor/databank-catalog.json','utf8'));
const adapter=import('../supabase/functions/ai-editor/databank-images.mjs');
test('Official catalogue: exact published Databank image+source pairs only, no shared-CDN proxy or forged attribution',async()=>{
 const {databankImageUrl,isDatabankMedia,isDatabankSource}=await adapter;assert.equal(catalog.length,139);
 for(const row of catalog){const u=new URL(row.image);assert.equal(u.hostname,'lumiere-a.akamaihd.net');assert.equal(u.searchParams.size,1);assert.match(u.searchParams.get('region'),/^\d+,\d+,\d+,\d+$/);assert.match(row.source,/^https:\/\/www\.starwars\.com\/(databank|series\/clone-wars)\/[a-z0-9-]+$/);assert.equal(isDatabankSource(row.source),true);assert.equal(databankImageUrl(row.image),row.image+'&width=1280');assert.equal(isDatabankMedia({...row,url:row.image}),true);}
 const first=catalog[0];for(const url of [first.image.replace('lumiere-a.akamaihd.net','evil.test'),first.image+'&evil=1',first.image+'&width=2000',first.image+'&width=1280&width=1280',first.image.replace('/v1/images/','/private/'),first.image+'#fragment',first.image.replace('https:','http:'),first.image.replace('245%2C0%2C1430%2C804','0%2C0%2C1%2C1')])assert.equal(databankImageUrl(url),'');
 assert.equal(isDatabankMedia({url:first.image,source:catalog[1].source}),false);assert.equal(isDatabankSource(first.source+'?redirect=1'),false);
});
test('Official search uses finite real scene catalogue, Russian/English, respects article planet and never defaults an unknown planet to Coruscant',async()=>{
 const {searchDatabank,databankForArticle}=await adapter;
 assert.deepEqual(searchDatabank('Корусант').map(r=>r.source).sort(),searchDatabank('Coruscant').map(r=>r.source).sort());assert.equal(searchDatabank('Coruscant').length,38);assert.equal(searchDatabank('Rebel Legion').length,0);assert.equal(searchDatabank('Summer Vacation poster').length,0);assert.equal(searchDatabank('cosplay').length,0);
 assert.equal(searchDatabank('astromech')[0].source,'https://www.starwars.com/databank/astromech-droid');
 assert.equal(databankForArticle({planet:'Илум',topicId:'hydroponics',title:'Новая ферма'}).length,0);
 assert.equal(databankForArticle({planet:'Чандрила',topicId:'local-sport',title:'Городской турнир'})[0].source,'https://www.starwars.com/databank/chandrila');
 assert.equal(databankForArticle({planet:'Корусант',title:'Городское воздушное такси',topicId:'city-transport'})[0].source,'https://www.starwars.com/databank/coruscant-air-taxi');
 assert.equal(databankForArticle({planet:'Корусант',title:'Музыка в оперном театре',topicId:'music-festivals'})[0].source,'https://www.starwars.com/databank/galaxies-opera-house');
 for(const image of searchDatabank('Star Wars')){assert.equal(image.license,'Несвободное изображение; разрешение не подтверждено');assert.ok(!image.credit.includes('CC BY'));assert.equal(image.mime,'image/jpeg');assert.ok(image.width>=640&&image.height>=360);}
});
test('Official mirror keeps bounded Storage accounting and never sends service credentials to Disney CDN',async()=>{
 const {searchDatabank}=await adapter;const {createCoverMirror}=await import('../supabase/functions/ai-editor/cover-cache.mjs');let ready=false,uploads=0,downloads=0;const image=searchDatabank('Coruscant')[0];
 const mirror=createCoverMirror({supabase:'https://project.supabase.co',serviceKey:'SERVICE',cacheRpc:async(action)=>action==='get'?{ready}:action==='reserve'?{lease:'lease'}:(ready=true,{ready:true}),network:async(url,opts)=>{
  assert.equal(opts.redirect,'error');if(new URL(url).hostname==='lumiere-a.akamaihd.net'){downloads++;assert.equal(opts.headers.Authorization,undefined);assert.equal(opts.headers.apikey,undefined);assert.equal(url,image.url);return new Response(Uint8Array.from([255,216,255,0]),{headers:{'content-type':'image/jpeg'}});}
  assert.equal(new URL(url).origin,'https://project.supabase.co');assert.equal(opts.headers.Authorization,'Bearer SERVICE');uploads++;return Response.json({ok:true});
 }});
 const local=await mirror(image);assert.match(local.url,/voc-ai-covers\/[a-f0-9]{64}\.jpg$/);assert.equal(local.source,image.source);assert.equal((await mirror(image)).url,local.url);assert.equal(uploads,1);assert.equal(downloads,1);
});

test('Variety: full planet pool, same-source gallery frames, generic droids and Malastare aliases',async()=>{
 const {databankForArticle,isDatabankMedia,searchDatabank}=await adapter;
 assert.equal(databankForArticle({planet:'Корусант'}).length,5);
 assert.equal(databankForArticle({planet:'Татуин'}).length,6);
 const alderaan=databankForArticle({planet:'Альдераан'});assert.equal(alderaan.length,3);assert.equal(new Set(alderaan.map(m=>m.url)).size,3);
 assert.equal(new Set(alderaan.map(m=>m.source)).size,1);for(const m of alderaan)assert.equal(isDatabankMedia(m),true);
 assert.equal(isDatabankMedia({...alderaan[1],source:searchDatabank('Корусант')[0].source}),false);
 assert.equal(databankForArticle({planet:'Маластаре'}).length,1);assert.equal(databankForArticle({planet:'Тид, Набу'}).length,1);
 assert.equal(databankForArticle({topicId:'everyday-droids',planet:'Илум'}).length,2);
 assert.equal(databankForArticle({topicId:'civil-medicine',planet:'Илум'})[0].source,'https://www.starwars.com/databank/medical-droid');
});
test('Variety: weighted shuffle is injectable, not a title hash; unused first, least-used on exhaustion, distinct images not sources',async()=>{
 const {orderDatabankImages}=await adapter;const {coverObjectPath}=await import('../supabase/functions/ai-editor/cover-key.mjs');
 const body={planet:'Корусант',title:'Новости города'};let i=0;
 const a=await orderDatabankImages(body,{random:()=>[.01,.2,.3,.4,.5][i++]});i=0;
 const b=await orderDatabankImages(body,{random:()=>[.99,.8,.7,.6,.01][i++]});assert.notEqual(a[0].url,b[0].url);
 assert.equal(new Set(a.map(m=>m.url)).size,5);
 const local=m=>'https://project.supabase.co/storage/v1/object/public/voc-ai-covers/'+m.cachePath;
 for(const m of a)assert.equal(m.cachePath,await coverObjectPath(m.url,'jpg'));
 const history=[local(a[0]),local(a[0]),local(a[1])];const c=await orderDatabankImages(body,{history,random:()=>.5});
 assert.ok(c.slice(0,3).every(m=>!history.includes(local(m))));assert.equal(c.at(-1).url,a[0].url);
 const all=await orderDatabankImages(body,{history:[...a.map(local),local(a[0])],random:()=>.5});assert.equal(all.at(-1).url,a[0].url);
 const gallery=await orderDatabankImages({planet:'Альдераан'},{random:()=>.5});
 assert.notEqual((await orderDatabankImages({planet:'Альдераан'},{history:[local(gallery[0])],random:()=>.5}))[0].url,gallery[0].url);
 const unknown=await orderDatabankImages({planet:'Илум'},{random:()=>{throw Error('no random unrelated fallback');}});assert.deepEqual(unknown,[]);
});
test('Variety: seeded sampling reaches every eligible Coruscant frame for identical article and favours topic match',async()=>{
 const {orderDatabankImages,randomUnit}=await adapter;let seed=20261204;
 const random=()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};
 const counts=new Map();for(let n=0;n<800;n++){const [m]=await orderDatabankImages({planet:'Корусант',title:'Такси',topicId:'city-transport'},{random});counts.set(m.source,(counts.get(m.source)||0)+1);}
 assert.equal(counts.size,5);assert.ok(counts.get('https://www.starwars.com/databank/coruscant-air-taxi')>counts.get('https://www.starwars.com/databank/jedi-temple')*2);
 for(let n=0;n<100;n++){const r=randomUnit();assert.ok(r>=0&&r<1);}
});

test('Lothal imperial-era scenes are not offered again, but existing media remains valid',async()=>{
 const {searchDatabank,databankForArticle,isDatabankMedia}=await adapter;
 const legacy=catalog.filter(row=>row.legacyOnly);assert.equal(legacy.length,4);
 assert.equal(searchDatabank('Лотал').length,0);
 assert.equal(searchDatabank('Star Wars').length,135);
 assert.equal(databankForArticle({planet:'Лотал',title:'Город'}).length,0);
 for(const row of legacy)assert.equal(isDatabankMedia({url:row.image,source:row.source}),true);
});

test('Reviewed civilian frames and concept art are searchable by tags but need editorial approval',async()=>{
 const {searchDatabank,databankForArticle,isDatabankMedia}=await adapter;
 const spa=searchDatabank('салон').find(x=>x.title.includes('Дроидный'));
 const cake=searchDatabank('банкет').find(x=>x.title.includes('Подготовка'));
 const art=searchDatabank('концепт').find(x=>x.title.includes('Раксус'));
 for(const image of [spa,cake,art]){assert.ok(image);assert.ok(isDatabankMedia(image));assert.equal(image.license,'Несвободное изображение; разрешение не подтверждено');}
 assert.equal(databankForArticle({planet:'Корусант'}).some(x=>x.url===spa.url||x.url===cake.url),false);
 assert.deepEqual(databankForArticle({planet:'Раксус',topicId:'spaceport-life'}),[]);
 assert.deepEqual(databankForArticle({planet:'Моролондия',topicId:'spaceport-life'}),[]);
});

test('New curated civilian scenes remain manual and cannot be used for a different planet',async()=>{
 const {searchDatabank,databankForArticle}=await adapter;
 for(const query of ['панорама','переговоры','делегация','Сундари'])assert.ok(searchDatabank(query).some(x=>x.source.includes('/series/clone-wars/')));
 for(const row of catalog.filter(r=>r.source.includes('/series/clone-wars/'))) {
  assert.equal(row.manualOnly,true);
  assert.ok(!databankForArticle({planet:row.placeRu,topicId:'infrastructure'}).some(m=>m.url.startsWith(row.image)));
  assert.ok(!databankForArticle({planet:'Моролондия',topicId:'infrastructure'}).some(m=>m.url.startsWith(row.image)));
 }
});

test('Official search: explicit planet and topic both constrain results',async()=>{
 const {searchDatabank}=await adapter;
 const raxus=searchDatabank('Раксус переговоры');assert.ok(raxus.length>0);
 for(const result of raxus){const row=catalog.find(x=>result.url.startsWith(x.image));assert.equal(row.place,'Raxus');assert.match((row.title+' '+row.terms).toLowerCase(),/переговоры/);}
 assert.deepEqual(searchDatabank('Раксус мармелад'),[]);
 assert.ok(searchDatabank('Като Неймодия библиотека').some(x=>x.title.includes('Библиотека')));
 assert.ok(searchDatabank('На Раксус').length>0);
});


test('Corellia transliteration is recognised without guessing other planet names',async()=>{
 const {databankForArticle,searchDatabank}=await adapter;
 const standard=databankForArticle({planet:'Кореллия',title:'Город'});
 assert.ok(standard.length>0);
 for(const alias of ['Кореллиа','КОРЕЛЛИА','На Кореллиа'])assert.deepEqual(databankForArticle({planet:alias,title:'Город'}),standard);
 assert.deepEqual(searchDatabank('Кореллиа'),searchDatabank('Кореллия'));
 assert.deepEqual(databankForArticle({planet:'Кореллиакс',title:'Город'}),[]);
 assert.deepEqual(databankForArticle({planet:'Моролондия',title:'Город'}),[]);
});
