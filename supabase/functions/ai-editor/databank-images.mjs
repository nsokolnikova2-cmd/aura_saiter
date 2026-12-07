// Curated official Databank scenes, not unrestricted web search. Each exact image
// was observed on its source page. One CDN download was verified in live Supabase;
// other entries may still fail and must never fall back to unrelated/Earth media.
import catalog from './databank-catalog.json' with {type:'json'};
import {STARWARS_RIGHTS} from './starwars-images.mjs';
export const DATABANK_CATALOG=Object.freeze(catalog.map(row=>Object.freeze({...row})));
const normalize=v=>String(v||'').toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/g,' ').trim();
const contains=(text,phrase)=>(' '+text+' ').includes(' '+normalize(phrase)+' ');
function placeMatches(text){return [...new Set(catalog.filter(r=>r.place&&(contains(text,r.place)||contains(text,r.placeRu))).map(r=>r.place))];}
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
export function isDatabankMedia(media){const row=catalog.find(row=>row.source===media?.source);return Boolean(row&&databankImageUrl(media?.url)===row.image+'&width=1280');}
function media(row){const crop=new URL(row.image).searchParams.get('region').split(',').map(Number);return {title:row.title,url:row.image+'&width=1280',thumbnail:row.image+'&width=1280',source:row.source,width:crop[2],height:crop[3],mime:'image/jpeg',attributed:true,credit:'StarWars.com · автор и правообладатель: см. источник',license:STARWARS_RIGHTS,tags:[row.place,row.placeRu,row.terms].join(' ')};}
function ranked(rows,query){const words=normalize(query).split(' ').filter(w=>w.length>2);return rows.map((row,index)=>({row,index,score:words.filter(w=>normalize(row.title+' '+row.terms+' '+row.slug).includes(w)).length})).sort((a,b)=>b.score-a.score||a.index-b.index).map(({row})=>media(row));}
export function searchDatabank(query){
 const text=normalize(query),places=placeMatches(text);
 if(places.length)return ranked(catalog.filter(row=>places.includes(row.place)),query);
 if(['star wars','звездные войны','databank'].includes(text))return catalog.map(media);
 const words=text.split(' ').filter(w=>w.length>2);
 return ranked(catalog.filter(row=>words.some(w=>normalize(row.title+' '+row.terms+' '+row.slug).includes(w))),query);
}
export function databankForArticle(body){
 // Planet context is mandatory for place-specific scenes. Never silently replace
 // an unknown planet with Coruscant, a Tatooine farm or another planet's arena.
 if(body.topicId==='everyday-droids')return catalog.filter(row=>!row.place&&row.slug==='astromech-droid').map(media);
 const places=placeMatches(normalize(body.planet));
 if(places.length)return ranked(catalog.filter(row=>places.includes(row.place)),[body.title,body.topicId,body.tags].join(' ')).slice(0,1);
 return [];
}
