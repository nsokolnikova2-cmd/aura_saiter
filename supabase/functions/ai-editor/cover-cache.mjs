// Fixed-source, bounded raster mirror. No client URLs, open proxy or paid service.
import {isStarWarsMedia,isStarWarsSource,starWarsImageUrl} from './starwars-images.mjs';
import {isDatabankMedia,isDatabankSource,databankImageUrl} from './databank-images.mjs';
export const COVER_BUCKET='voc-ai-covers';
export const COVER_MAX_BYTES=2*1024*1024;
export function mirroredCoverUrl(value,supabase){
 try{const u=new URL(value),base=new URL(supabase);return u.origin===base.origin&&!u.username&&!u.password&&!u.search&&!u.hash&&new RegExp('^/storage/v1/object/public/'+COVER_BUCKET+'/[a-f0-9]{64}\\.(jpg|png|webp)$').test(u.pathname)?u.href:'';}catch(_){return '';}
}
export function isMirroredStarWarsMedia(media,supabase){
 return Boolean(mirroredCoverUrl(media?.url,supabase))&&(isStarWarsSource(media?.source)||isDatabankSource(media?.source));
}
export async function boundedImage(response,max=COVER_MAX_BYTES){
 const contentType=(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
 if(!['image/jpeg','image/png','image/webp'].includes(contentType)||Number(response.headers.get('content-length'))>max){try{await response.body?.cancel();}catch(_){}throw Error('AI_IMAGE_DOWNLOAD_FAILED');}
 const reader=response.body?.getReader();if(!reader)throw Error('AI_IMAGE_DOWNLOAD_FAILED');
 let size=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max)throw Error('AI_IMAGE_DOWNLOAD_FAILED');chunks.push(value);}}finally{try{await reader.cancel();}catch(_){}}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 const png=bytes.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v);
 const jpg=bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
 const webp=bytes.length>=12&&String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP';
 if(!(contentType==='image/png'&&png||contentType==='image/jpeg'&&jpg||contentType==='image/webp'&&webp))throw Error('AI_IMAGE_DOWNLOAD_FAILED');
 return {bytes,contentType};
}
export function createCoverMirror({supabase,serviceKey,network,cacheRpc}){
 const base=new URL(supabase).origin;
 return async function mirror(image){
  if(isMirroredStarWarsMedia(image,base))return image;
  if(!isStarWarsMedia(image)&&!isDatabankMedia(image))throw Error('AI_IMAGE_DOWNLOAD_FAILED');
  const upstream=isDatabankMedia(image)?databankImageUrl(image.url):starWarsImageUrl(image.url,1280),extensions={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
  const extension=extensions[image.mime]||(/\.png\/revision\//i.test(upstream)?'png':/\.webp\/revision\//i.test(upstream)?'webp':'jpg');
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(upstream)));
  const path=Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')+'.'+extension;
  const publicUrl=base+'/storage/v1/object/public/'+COVER_BUCKET+'/'+path;
  const cached=await cacheRpc('get',{path});if(cached.ready)return {...image,url:publicUrl,thumbnail:publicUrl,upstreamUrl:upstream};
  // Service credentials are NEVER sent to the upstream host. Do not follow redirects.
  let response;
  try{response=await network(upstream,{redirect:'error',signal:AbortSignal.timeout(8000),headers:{Accept:'image/jpeg,image/png,image/webp','User-Agent':'VoiceOfCoruscant/1.0 editorial cover cache'}});}catch(_){throw Error('AI_IMAGE_DOWNLOAD_FAILED');}
  if(!response.ok){try{await response.body?.cancel();}catch(_){}throw Error('AI_IMAGE_DOWNLOAD_FAILED');}
  const {bytes,contentType}=await boundedImage(response);
  if(extensions[contentType]!==extension)throw Error('AI_IMAGE_DOWNLOAD_FAILED');
  const reservation=await cacheRpc('reserve',{path,bytes:bytes.byteLength});
  if(reservation.ready)return {...image,url:publicUrl,thumbnail:publicUrl,upstreamUrl:upstream};
  if(!reservation.lease)throw Error('AI_IMAGE_CACHE_BUSY');
  const uploaded=await network(base+'/storage/v1/object/'+COVER_BUCKET+'/'+path,{method:'POST',redirect:'error',headers:{apikey:serviceKey,Authorization:'Bearer '+serviceKey,'Content-Type':contentType,'Cache-Control':'max-age=31536000','x-upsert':'true'},body:bytes,signal:AbortSignal.timeout(12000)}).catch(()=>null);
  if(!uploaded?.ok){try{await uploaded?.body?.cancel();}catch(_){}throw Error('AI_IMAGE_STORAGE_FAILED');}
  try{await uploaded.body?.cancel();}catch(_){}
  await cacheRpc('complete',{path,lease:reservation.lease});
  return {...image,url:publicUrl,thumbnail:publicUrl,upstreamUrl:upstream};
 };
}
