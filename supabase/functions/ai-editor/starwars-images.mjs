// Wookieepedia is a source, not a grant of image rights. Never inherit the wiki's
// text CC license for a screenshot/artwork. Only fixed Star Wars wiki/CDN hosts.
export const STARWARS_RIGHTS='Несвободное изображение; разрешение не подтверждено';
export function starWarsImageUrl(value,width=1280){
 try{
  const u=new URL(value);
  if(u.protocol!=='https:'||u.hostname!=='static.wikia.nocookie.net'||u.username||u.password||u.port)return '';
  const match=u.pathname.match(/^(\/starwars\/images\/[a-f0-9]\/[a-f0-9]{2}\/[^/]+\.(?:jpe?g|png|webp))\/revision\/latest(?:\/scale-to-width-down\/\d{2,4})?$/i);
  if(!match||/%(?:00|0a|0d|2f|5c)/i.test(match[1]))return '';
  return u.origin+match[1]+'/revision/latest/scale-to-width-down/'+Math.max(320,Math.min(1280,width));
 }catch(_){return '';}
}
export function isStarWarsSource(value){
 try{const u=new URL(value);return u.protocol==='https:'&&u.hostname==='starwars.fandom.com'&&!u.port&&!u.username&&!u.password&&/^\/wiki\/File(?::|%3a)[^/]+$/i.test(u.pathname);}catch(_){return false;}
}
export function isStarWarsMedia(media){return isStarWarsSource(media?.source)&&Boolean(starWarsImageUrl(media?.url));}
const PLANETS={'корусант':'Coruscant','чандрила':'Chandrila','маластар':'Malastare','маластаре':'Malastare','татуин':'Tatooine','набу':'Naboo','альдераан':'Alderaan','кореллия':'Corellia','беспин':'Bespin','кашиик':'Kashyyyk','рилот':'Ryloth','те́д':'Theed','тед':'Theed','хот':'Hoth','дагоба':'Dagobah','мон-кала':'Mon Cala','мандалор':'Mandalore','дантуин':'Dantooine','илум':'Ilum','суллуст':'Sullust','тэлос':'Telos IV','телос':'Telos IV'};
const THEMES={'speeder-racing':'podrace','local-sport':'stadium','music-festivals':'Galaxies Opera House','holocinema':'Galaxies Opera House','food-markets':'market','urban-gardens':'garden','astronomy':'observatory','civil-medicine':'medical droid','everyday-droids':'astromech','city-transport':'air taxi','infrastructure':'city','spaceport-life':'spaceport','museums-history':'museum','education':'academy','recycling':'scrapyard','planet-weather':'landscape','hydroponics':'farm','holonet-culture':'HoloNet','volunteers':'city','craft-technology':'workshop'};
export function starWarsQueries(body={}){
 const place=String(body.planet||'').toLowerCase().trim();
 const planet=PLANETS[place]||Object.entries(PLANETS).find(([ru])=>place.includes(ru))?.[1]||(/^[a-z][a-z '\-]{1,60}$/i.test(place)?place:'Coruscant');
 let theme=THEMES[body.topicId];
 if(!theme){const text=String(body.title||'').toLowerCase();theme=/сад|растени|оранжере/.test(text)?'garden':/гонк|турнир|спорт/.test(text)?'podrace':/дроид/.test(text)?'astromech':/музык|театр|фестив/.test(text)?'Galaxies Opera House':'city';}
 return [...new Set([planet+' '+theme,planet,theme])];
}
const EXCLUDE=/cosplay|cosplayer|comic.?con|celebration|premiere|red.?carpet|behind.?the.?scenes|filming|lego|legoland|hasbro|action.?figure|disneyland|disney.?world|disney.?park|fan.?convention|this.?week.?in.?star.?wars|star.?wars.?show|show.?host|presenter/i;
export async function searchStarWars(network,query,{timeout=5000,width=1280}={},read){
 const url=new URL('https://starwars.fandom.com/api.php');
 url.search=new URLSearchParams({action:'query',format:'json',generator:'search',gsrnamespace:'6',gsrsearch:query+' -cosplay -LEGO -Hasbro -premiere -Celebration',gsrlimit:'16',prop:'imageinfo',iiprop:'url|size|mime|extmetadata',iiextmetadatafilter:'Artist|Credit',iiurlwidth:String(width)}).toString();
 const response=await network(url.href,{signal:AbortSignal.timeout(timeout),redirect:'error',headers:{'User-Agent':'VoiceOfCoruscant/1.0 editorial image search','Accept':'application/json'}});
 if(!response.ok){try{await response.body?.cancel();}catch(_){}throw Error(response.status===429?'AI_IMAGE_RATE_LIMIT':'AI_SEARCH_FAILED');}
 const data=JSON.parse(await read(response,500000));
 if(data.error)throw Error(['ratelimited','maxlag'].includes(data.error.code)?'AI_IMAGE_RATE_LIMIT':'AI_SEARCH_FAILED');
 const clean=v=>String(v||'').replace(/<[^>]*>/g,' ').replace(/&[^;]+;/g,' ').replace(/\s+/g,' ').trim();
 return Object.values(data.query?.pages||{}).sort((a,b)=>(a.index||0)-(b.index||0)).flatMap(page=>{
  const info=page.imageinfo?.[0],title=clean(page.title);
  if(!/^File:.+/i.test(title)||EXCLUDE.test(title)||!/^image\/(jpeg|png|webp)$/.test(info?.mime||''))return [];
  const image=starWarsImageUrl(info.thumburl||info.url,width)||starWarsImageUrl(info.url,width);if(!image)return [];
  const artist=clean(info.extmetadata?.Artist?.value||info.extmetadata?.Credit?.value).slice(0,900);
  return [{width:info.width||0,height:info.height||0,mime:info.mime,attributed:true,title:title.slice(0,200),url:image,thumbnail:image,source:'https://starwars.fandom.com/wiki/'+encodeURIComponent(page.title.replaceAll(' ','_')),credit:artist||'Автор и правообладатель: см. страницу источника',license:STARWARS_RIGHTS,tags:'starwars '+query}];
 });
}
