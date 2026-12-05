/* Public profile data and small, re-encoded JPEG avatars. No external tracking URLs. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.VocProfile=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const avatarLimit=65536;
  function validAvatar(value){return value==='' || (typeof value==='string'&&value.length<=avatarLimit&&/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(value));}
  function initials(name){return Array.from(String(name||'У').trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]||'').join('').toUpperCase()).slice(0,2).join('')||'У';}
  function clean(value){return {...(['owner','deputy','editor','moderator','member'].includes(value.accessRole)?{accessRole:value.accessRole}:{}),key:String(value.key||''),username:String(value.username||'Участник').slice(0,24),bio:String(value.bio||'').slice(0,500),location:String(value.location||'').slice(0,80),role:String(value.role||'Гражданин').slice(0,80),avatarData:validAvatar(value.avatarData||'')?value.avatarData||'':'',updatedAt:Number(value.updatedAt)||0};}
  async function prepareAvatar(file,env){
    if(!file||!['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error('Выберите фото JPG, PNG или WebP. SVG и анимированные изображения не поддерживаются.');
    if(!file.size||file.size>5*1024*1024)throw new Error('Размер исходного фото — до 5 МБ.');
    env=env||{decode:async file=>{
      if(typeof createImageBitmap==='function')return createImageBitmap(file,{imageOrientation:'from-image'});
      return new Promise((resolve,reject)=>{const url=URL.createObjectURL(file),image=new Image();image.onload=()=>{URL.revokeObjectURL(url);resolve(image);};image.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('Не удалось прочитать фото.'));};image.src=url;});
    },canvas:()=>document.createElement('canvas')};
    let image;
    try{
      try {image=await env.decode(file);}catch(_){throw new Error('Не удалось прочитать фото. Выберите исправный JPG, PNG или WebP.');}
      if(!image.width||!image.height||image.width*image.height>25000000)throw new Error('Фото слишком большое по разрешению. Уменьшите его до 25 мегапикселей.');
      const canvas=env.canvas();canvas.width=canvas.height=160;
      const context=canvas.getContext('2d');if(!context)throw new Error('Браузер не смог обработать фото.');
      const side=Math.min(image.width,image.height);
      context.fillStyle='#14233b';context.fillRect(0,0,160,160);
      context.drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,160,160);
      const data=canvas.toDataURL('image/jpeg',0.82);
      if(!validAvatar(data))throw new Error('Не удалось подготовить аватар. Попробуйте другое фото.');
      return data;
    }catch(error){if(error.message)throw error;throw new Error('Не удалось прочитать изображение.');}
    finally{image?.close?.();}
  }
  return {avatarLimit,validAvatar,initials,clean,prepareAvatar};
});
