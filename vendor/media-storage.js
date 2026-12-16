/* Binary uploads to managed Storage. Public key identifies the project; RLS authorizes the editor. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.VocMediaStorage = factory;
})(typeof globalThis !== 'undefined' ? globalThis : this, function(config, auth, env) {
  'use strict';
  env = env || {fetch:(...args)=>fetch(...args),random:()=>crypto.randomUUID()};
  if (!config.publishableKey || /^sb_secret_/.test(config.publishableKey)) throw new Error('Для хранилища нужен публичный ключ проекта, не секретный.');
  const hardLimit=100*1024*1024;
  const limit=Math.min(hardLimit, Number(config.maximumBytes)||50*1024*1024);
  const types={'video/mp4':'mp4','video/webm':'webm','video/ogg':'ogg'};
  const photoTypes={'image/jpeg':'jpg','image/webp':'webp','image/png':'png'};
  const photoLimit=5*1024*1024;
  return {
    maximumBytes:limit,
    // Compressed article photo (see image-tools.js). Immutable object, cached by browsers for a year.
    // {folder:'shadow'} — фото теневой страницы: папка shadow/<аккаунт>, право проверяет база (теневые редакторы).
    async uploadPhoto(blob, options) {
      const shadow=options?.folder==='shadow';
      if (!photoTypes[blob?.type]) throw new Error('Фото должно быть JPEG, WebP или PNG.');
      if (!(blob.size > 0) || blob.size > photoLimit) throw new Error('Сжатое фото должно быть не больше 5 МБ.');
      const user=auth.user();
      if (shadow ? !user?.key : !(user?.accessRole ? ['owner','deputy','editor'].includes(user.accessRole) : user?.isAdmin)) throw new Error('Загрузка фото доступна редактору.');
      const token=await auth.token();
      if (!token) throw new Error('Сначала войдите в аккаунт редактора.');
      const base=new URL(config.url);
      if (base.protocol!=='https:') throw new Error('Нужен HTTPS адрес хранилища.');
      const bucket=config.photoBucket||'voc-images';
      const path=(shadow?'shadow/':'')+encodeURIComponent(user.key)+'/'+encodeURIComponent(env.random())+'.'+photoTypes[blob.type];
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),60000);
      try {
        const response=await env.fetch(base.origin+'/storage/v1/object/'+encodeURIComponent(bucket)+'/'+path,{method:'POST',
          headers:{apikey:config.publishableKey,Authorization:'Bearer '+token,'Content-Type':blob.type,'x-upsert':'false','cache-control':'max-age=31536000'},body:blob,signal:controller.signal});
        if (!response.ok) {
          let message='';
          try { const data=await response.json(); message=String(data.message||data.error||''); } catch (_) {}
          if (/bucket.*not found/i.test(message)) throw new Error('Хранилище фото ещё не подключено: выполните единый SQL-установщик.');
          if (response.status===401 || response.status===403 || /row.level.security/i.test(message)) throw new Error('Хранилище фото отказало в доступе. Проверьте вход редактора и единый SQL-установщик.');
          throw new Error('Фото не загружено: ошибка хранилища ('+response.status+').');
        }
        return base.origin+'/storage/v1/object/public/'+encodeURIComponent(bucket)+'/'+path;
      } finally {clearTimeout(timer);}
    },
    // {folder:'shadow'} — видео теневой страницы: папка shadow/<аккаунт>, право проверяет база (теневые редакторы).
    async upload(file, options) {
      const shadow=options?.folder==='shadow';
      if (!types[file?.type]) throw new Error('Поддерживаются только MP4, WebM и Ogg.');
      if (!(file.size > 0) || file.size > limit) throw new Error('Размер видео должен быть от 1 байта до '+Math.floor(limit/1024/1024)+' МБ.');
      const user=auth.user();
      if (shadow ? !user?.key : !(user?.accessRole ? ['owner','deputy','editor'].includes(user.accessRole) : user?.isAdmin)) throw new Error('Загрузка видео доступна редактору.');
      const token=await auth.token();
      if (!token) throw new Error('Сначала войдите в аккаунт редактора.');
      const base=new URL(config.url);
      if (base.protocol!=='https:') throw new Error('Нужен HTTPS адрес хранилища.');
      const bucket=config.bucket||'voc-videos';
      const path=(shadow?'shadow/':'')+encodeURIComponent(user.key)+'/'+encodeURIComponent(env.random())+'.'+types[file.type];
      const endpoint=base.origin+'/storage/v1/object/'+encodeURIComponent(bucket)+'/'+path;
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),180000);
      try {
        const response=await env.fetch(endpoint,{method:'POST',headers:{apikey:config.publishableKey,Authorization:'Bearer '+token,'Content-Type':file.type,'x-upsert':'false'},body:file,signal:controller.signal});
        if (!response.ok) {
          let message='';
          try { const data=await response.json(); message=String(data.message||data.error||''); } catch (_) {}
          if (/bucket.*not found/i.test(message)) throw new Error('Хранилище ещё не подключено. Владельцу нужно выполнить cloud/storage.sql в Supabase.');
          if (response.status===413 || /maximum.*size|too large|exceeded.*size/i.test(message)) throw new Error('Видео превышает лимит хранилища. На бесплатном тарифе выберите файл до 50 МБ.');
          if (response.status===401 || response.status===403 || /row.level.security/i.test(message)) throw new Error('Хранилище отказало в доступе. Проверьте вход редактора и правила cloud/storage.sql.');
          throw new Error('Видео не загружено: ошибка хранилища ('+response.status+').');
        }
        return base.origin+'/storage/v1/object/public/'+encodeURIComponent(bucket)+'/'+path;
      } finally {clearTimeout(timer);}
    }
  };
});
