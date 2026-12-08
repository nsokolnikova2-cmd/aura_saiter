/* Same private, compressed raster-photo representation used by ordinary articles. */
(function(root){
 'use strict';
 async function read(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file?.type))throw Error('Выберите JPEG, PNG или WebP. SVG и другие форматы не поддерживаются.');
  if(!file.size||file.size>8*1024*1024)throw Error('Исходное фото должно быть не больше 8 МБ.');
  const source=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(Error('Не удалось прочитать фото.'));r.readAsDataURL(file);});
  const image=await new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(Error('Файл не удалось открыть как изображение.'));i.src=source;});
  if(image.width*image.height>40000000)throw Error('Изображение слишком большое: максимум 40 мегапикселей.');
  let width=Math.min(960,image.width),quality=.8;
  for(let n=0;n<6;n++){
   const canvas=document.createElement('canvas');canvas.width=width;canvas.height=Math.max(1,Math.round(image.height*width/image.width));
   const ctx=canvas.getContext('2d');if(!ctx)throw Error('Браузер не поддерживает обработку фото.');
   ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
   const result=canvas.toDataURL('image/jpeg',quality);if(result.length<=270000)return result;
   width=Math.max(240,Math.round(width*.8));quality=Math.max(.5,quality-.06);
  }
  throw Error('Не удалось уменьшить фото. Выберите менее детальное изображение.');
 }
 root.VocImageTools={read};
})(typeof globalThis!=='undefined'?globalThis:this);
