// Curated official Databank scenes, not unrestricted web search. Each exact image
// was observed on its source page. One CDN download was verified in live Supabase;
// other entries may still fail and must never fall back to unrelated/Earth media.
import catalog from './databank-catalog.json' with {type:'json'};
import {coverObjectPath} from './cover-key.mjs';
import {STARWARS_RIGHTS} from './starwars-images.mjs';
export const DATABANK_CATALOG=Object.freeze(catalog.map(row=>Object.freeze({...row})));
// Known Russian transliteration of Corellia; do not use fuzzy planet matching,
// which could silently attach an image from an unrelated world.
const normalize=v=>String(v||'').toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/g,' ').trim().replace(/(^| )кореллиа(?= |$)/g,'$1кореллия');
const contains=(text,phrase)=>(' '+text+' ').includes(' '+normalize(phrase)+' ');
function placeMatches(text){text=text.replace(/\btheed\b|т[еэ]д(?:а|е)?(?= |$)/g,'naboo').replace(/маластар[ае](?= |$)/g,'маластар');return [...new Set(catalog.filter(r=>r.place&&(contains(text,r.place)||contains(text,r.placeRu))).map(r=>r.place))];}
export function isDatabankSource(value){return catalog.some(row=>row.source===value);}
export function databankImageUrl(value){
 // Only known exact file+crop pairs; no shared-CDN open proxy, user crop or format.
 try{const u=new URL(value);if(u.username||u.password||u.hash)return '';
  const width=u.searchParams.get('width');if(width!==null&&width!=='1280')return '';
  if(u.searchParams.getAll('width').length>1)return '';
  u.searchParams.delete('width');
  const row=catalog.find(row=>row.image===u.href);return row?row.image+'&width=1280':'';
 }catch(_){return '';}
}
export function isDatabankMedia(media){const image=databankImageUrl(media?.url);return Boolean(image&&catalog.some(row=>row.source===media?.source&&image===row.image+'&width=1280'));}
function media(row){const crop=new URL(row.image).searchParams.get('region').split(',').map(Number);return {title:row.title,url:row.image+'&width=1280',thumbnail:row.image+'&width=1280',source:row.source,width:crop[2],height:crop[3],mime:'image/jpeg',selectionTerms:row.terms,attributed:true,credit:'StarWars.com · автор и правообладатель: см. источник',license:STARWARS_RIGHTS,tags:[row.place,row.placeRu,row.terms].join(' ')};}
function ranked(rows,query){const words=normalize(query).split(' ').filter(w=>w.length>2);return rows.map((row,index)=>({row,index,score:words.filter(w=>normalize(row.title+' '+row.terms+' '+row.slug).includes(w)).length})).sort((a,b)=>b.score-a.score||a.index-b.index).map(({row})=>media(row));}
export function searchDatabank(query){
 const text=normalize(query),places=placeMatches(text);
 if(places.length){
  // When a place and a subject are supplied, the place is a hard constraint,
  // not a substitute for matching the requested subject. A planet-only search
  // still browses every scene from that planet.
  let rest=' '+text+' ';
  for(const row of catalog.filter(r=>places.includes(r.place)))for(const name of [row.place,row.placeRu]){
   const phrase=normalize(name);if(phrase)rest=rest.replaceAll(' '+phrase+' ',' ');
  }
  const words=rest.trim().split(/\s+/).filter(w=>w.length>2&&!['на','для','про','из','над','при','планета','планете','планеты','the','and','from'].includes(w));
  const rows=catalog.filter(row=>!row.legacyOnly&&places.includes(row.place));
  return ranked(words.length?rows.filter(row=>words.some(w=>normalize(row.title+' '+row.terms+' '+row.slug).includes(w))):rows,query);
 }
 if(['star wars','звездные войны','databank'].includes(text))return catalog.filter(row=>!row.legacyOnly).map(media);
 const words=text.split(' ').filter(w=>w.length>2);
 return ranked(catalog.filter(row=>!row.legacyOnly&&words.some(w=>normalize(row.title+' '+row.terms+' '+row.slug).includes(w))),query);
}
export function databankForArticle(body){
 // Planet context is mandatory for place-specific scenes. Never silently replace
 // an unknown planet with another planet's landscape. Legacy-only records remain
 // valid for existing media but must not be offered as new covers. Manual-only
 // records can be searched by an editor but are never automatically selected.
 const eligible=row=>!row.legacyOnly&&!row.manualOnly;
 if(body.topicId==='civil-medicine')return catalog.filter(row=>eligible(row)&&!row.place&&row.slug==='medical-droid').map(media);
 if(body.topicId==='everyday-droids')return catalog.filter(row=>eligible(row)&&!row.place&&['astromech-droid','medical-droid'].includes(row.slug)).map(media);
 const places=placeMatches(normalize(body.planet));
 if(places.length)return ranked(catalog.filter(row=>eligible(row)&&places.includes(row.place)),[body.title,body.topicId,body.tags].join(' '));
 return [];
}

const topicWords={'city-transport':'transport taxi шаттл такси транспорт','music-festivals':'music opera музыка опера','holocinema':'theatre opera театр опера','food-markets':'market food рынок кухня','urban-gardens':'nature landscape природа пейзаж','planet-weather':'weather landscape погода пейзаж','hydroponics':'farm agriculture ферма хозяйство','education':'education academy образование','museums-history':'history museum история','spaceport-life':'spaceport port космопорт порт','infrastructure':'infrastructure architecture инфраструктура архитектура'};
export function randomUnit(){return crypto.getRandomValues(new Uint32Array(1))[0]/4294967296;}
export async function orderDatabankImages(body,{history=[],random=randomUnit}={}){
 const candidates=databankForArticle(body),words=normalize([body.title,body.tags,topicWords[body.topicId]||''].join(' ')).split(' ').filter(w=>w.length>3);
 const recent=history.filter(v=>typeof v==='string').slice(0,60);
 const scored=await Promise.all(candidates.map(async image=>{
  const path=await coverObjectPath(image.url,'jpg');
  const uses=recent.reduce((n,url,index)=>n+(url.endsWith('/'+path)?(index<8?5:1):0),0);
  const relevance=words.filter(word=>normalize(image.selectionTerms).includes(word)).length;
  // Exponential-race weighted sampling WITHOUT replacement. Never a title hash.
  const u=Math.max(Number.MIN_VALUE,Math.min(1-Number.EPSILON,Number(random())||0));
  return {image:{...image,cachePath:path},uses,key:-Math.log(1-u)/(1+Math.min(6,relevance)*2)};
 }));
 // Unused relevant alternatives before repeats; when all used, choose least used.
 return scored.sort((a,b)=>a.uses-b.uses||a.key-b.key).map(x=>x.image);
}
