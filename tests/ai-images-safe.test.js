const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const sql=fs.readFileSync('cloud/ai-images-safe.sql','utf8');
function definition(file,name){const source=fs.readFileSync(file,'utf8');const start=source.indexOf('create or replace function '+name+'(');const end=source.indexOf('$$;',source.indexOf('as $$',start)+5)+3;return source.slice(start,end);}

test('Image-only upgrade is generated from current canonical functions, without mutations or scheduling',()=>{
 assert.equal(fs.readFileSync('docs/ai-images-sql.txt','utf8'),sql);
 assert.equal(fs.readFileSync('docs/ai-images-function.txt','utf8'),fs.readFileSync('cloud/ai-editor.ts','utf8'));
 for(const [file,name] of [['cloud/ai-editor.sql','voc_private.ai_starwars_source_ok'],['cloud/shadow.sql','voc_private.shadow_pick_cover']])assert.ok(sql.includes(definition(file,name)));
 assert.doesNotMatch(sql.replace(/^\s*--.*$/gm,''),/\b(insert|update|delete|truncate|alter|drop|cron\.schedule)\b/i);
});

test('Image-only upgrade is repeatable, preserves queue, settings and existing images, and changes future lookup only',async()=>{
 const db=new PGlite();try{
  await db.exec(`create role anon; create role authenticated; create schema voc_private;
   create table voc_private.ai_config(id int primary key,image_provider text,image_source text,batch_until date);
   insert into voc_private.ai_config values(1,'databank','starwars','2027-01-05');
   create table voc_private.ai_items(id int,status text,body text,image_attempts int);
   insert into voc_private.ai_items values(1,'approved','existing-image',4),(2,'queued','draft',2);
   create table voc_private.shadow_tasks(id int,status text); insert into voc_private.shadow_tasks values(1,'queued');
   create table public.voc_shadow_posts(id int,image text); insert into public.voc_shadow_posts values(1,'https://existing/image.jpg');
   create table voc_private.shadow_media(url text,title text,tags text);
   insert into voc_private.shadow_media values('https://example.org/city.jpg','Город Рилота','Рилот город');
   create table voc_private.ai_media(url text,title text,tags text,source text,approved boolean);
   create function voc_private.ai_starwars_source_ok(text) returns boolean language sql as $$select false$$;
   create function voc_private.shadow_pick_cover(text) returns text language sql as $$select 'previous'::text$$;`);
  const snapshot=async()=>JSON.stringify((await db.query(`select (select json_agg(x) from voc_private.ai_config x) config,(select json_agg(x) from voc_private.ai_items x) items,(select json_agg(x) from voc_private.shadow_tasks x) tasks,(select json_agg(x) from public.voc_shadow_posts x) posts,(select json_agg(x) from voc_private.shadow_media x) media`)).rows);
  const before=await snapshot();await db.exec(sql);await db.exec(sql);assert.equal(await snapshot(),before);
  const q=await db.query(`select voc_private.ai_starwars_source_ok('https://www.starwars.com/series/clone-wars/defenders-of-peace-concept-art-gallery') known,voc_private.ai_starwars_source_ok('https://evil.example/photo') unknown,voc_private.shadow_pick_cover('Обновление города на Рилоте') matched,voc_private.shadow_pick_cover('Музыкальный фестиваль') unmatched`);
  assert.deepEqual(q.rows[0],{known:true,unknown:false,matched:'https://example.org/city.jpg',unmatched:''});
 }finally{await db.close();}
});

test('Image-only upgrade fails closed when prerequisite installations are missing',async()=>{
 const db=new PGlite();try{await db.exec('create role anon; create role authenticated;');await assert.rejects(db.exec(sql),/IMAGE_UPGRADE_PREREQUISITES/);}finally{await db.close();}
});
