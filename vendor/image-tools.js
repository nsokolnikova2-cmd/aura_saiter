/* Article photos. Preferred: a high-quality compressed copy uploaded to the public photo bucket
   (only its https link goes into the post, so the site stays small and loads fast).
   Fallback when the bucket is not installed/unreachable: the old small embedded JPEG (≤270 KB). */
(function(root){
 'use strict';
 const TYPES=['image/jpeg','image/png','image/webp'];
 const SOURCE_LIMIT=25*1024*1024, PIXEL_LIMIT=50000000;
 const STORED_SIDE=1600, STORED_BYTES=900*1024, EMBEDDED_CHARS=270000;
 let uploader=null, fallbackNotice=null, noticeShown=false;
 function check(file){
  if(!TYPES.includes(file?.type))throw Error('Выберите JPEG, PNG или WebP. SVG и другие форматы не поддерживаются.');
  if(!file.size||file.size>SOURCE_LIMIT)throw Error('Исходное фото должно быть не больше 25 МБ.');
 }
 async function decode(file){
  // createImageBitmap decodes off the main thread and uses less memory than an <img> with a data URL.
  if(typeof root.createImageBitmap==='function'){try{const bitmap=await root.createImageBitmap(file);return {source:bitmap,width:bitmap.width,height:bitmap.height,close:()=>bitmap.close?.()};}catch(_){}}
  const url=URL.createObjectURL(file);
  try{
   const image=await new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(Error('Файл не удалось открыть как изображение.'));i.src=url;});
   return {source:image,width:image.naturalWidth||image.width,height:image.naturalHeight||image.height,close(){}};
  }finally{setTimeout(()=>URL.revokeObjectURL(url),0);}
 }
 function draw(picture,width){
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=Math.max(1,Math.round(picture.height*width/picture.width));
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('Браузер не поддерживает обработку фото.');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(picture.source,0,0,canvas.width,canvas.height);
  return canvas;
 }
 const toBlob=(canvas,type,quality)=>new Promise(resolve=>{try{canvas.toBlob(resolve,type,quality);}catch(_){resolve(null);}});
 function sideFor(picture,limit){return Math.max(1,Math.round(Math.min(limit,Math.max(picture.width,picture.height))*(picture.width>=picture.height?1:picture.width/picture.height)));}
 async function openPicture(file){
  check(file);
  const picture=await decode(file);
  if(!(picture.width>0&&picture.height>0)){picture.close();throw Error('Файл не удалось открыть как изображение.');}
  if(picture.width*picture.height>PIXEL_LIMIT){picture.close();throw Error('Изображение слишком большое: максимум 50 мегапикселей.');}
  return picture;
 }
 // High-quality copy for the photo bucket: longest side ≤1600 px, ≤900 KB, WebP when the browser can encode it.
 async function compress(picture,limits){
  const maxBytes=Math.min(4.5*1024*1024,Number(limits?.bytes)||STORED_BYTES);
  let width=sideFor(picture,Math.min(4096,Number(limits?.side)||STORED_SIDE)),quality=.86;
  for(let n=0;n<7;n++){
   const canvas=draw(picture,width);
   let blob=await toBlob(canvas,'image/webp',quality);
   if(!blob||blob.type!=='image/webp')blob=await toBlob(canvas,'image/jpeg',quality);
   canvas.width=canvas.height=0;
   if(blob&&blob.size<=maxBytes)return blob;
   width=Math.max(480,Math.round(width*.85));quality=Math.max(.6,quality-.05);
  }
  throw Error('Не удалось уменьшить фото. Выберите менее детальное изображение.');
 }
 // Old embedded representation (kept for offline/fallback use and for tests).
 function embedded(picture){
  let width=Math.min(960,picture.width),quality=.8;
  for(let n=0;n<6;n++){
   const canvas=draw(picture,width);const result=canvas.toDataURL('image/jpeg',quality);canvas.width=canvas.height=0;
   if(result.length<=EMBEDDED_CHARS)return result;
   width=Math.max(240,Math.round(width*.8));quality=Math.max(.5,quality-.06);
  }
  throw Error('Не удалось уменьшить фото. Выберите менее детальное изображение.');
 }
 // options (карта Галактики): {upload, side, bytes} — своя загрузка и размер, без встроенной копии при ошибке.
 async function read(file,options){
  const picture=await openPicture(file);
  try{
   if(options&&typeof options.upload==='function'){
    const url=await options.upload(await compress(picture,options));
    if(typeof url==='string'&&/^https:\/\//.test(url))return url;
    throw Error('Хранилище не вернуло ссылку на фото.');
   }
   if(uploader){
    try{
     const url=await uploader(await compress(picture));
     if(typeof url==='string'&&/^https:\/\//.test(url))return url;
    }catch(error){
     if(fallbackNotice&&!noticeShown){noticeShown=true;try{fallbackNotice(error);}catch(_){}}
    }
   }
   return embedded(picture);
  }finally{picture.close();}
 }
 function dataUrlToBlob(value){
  const match=/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(value||''));
  if(!match)return null;
  const binary=atob(match[2]),bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return new Blob([bytes],{type:match[1]});
 }
 root.VocImageTools={
  read,dataUrlToBlob,
  isEmbedded:value=>typeof value==='string'&&/^data:image\/(jpeg|png|webp);base64,/.test(value),
  configure(options={}){uploader=typeof options.upload==='function'?options.upload:null;fallbackNotice=typeof options.fallback==='function'?options.fallback:null;noticeShown=false;},
  get storageReady(){return Boolean(uploader);},
  limits:{sourceBytes:SOURCE_LIMIT,pixels:PIXEL_LIMIT,storedSide:STORED_SIDE,storedBytes:STORED_BYTES,embeddedChars:EMBEDDED_CHARS}
 };
})(typeof globalThis!=='undefined'?globalThis:this);
