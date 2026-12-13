/* Last site version seen from the cloud, kept in IndexedDB (large quota, separate from localStorage,
   which stays free for the outbox of unsent changes). Lets the page show news instantly on the next
   visit while the fresh copy downloads. Everything here is best-effort: failures just mean "no cache". */
(function(root){
 'use strict';
 const DB='voc_cache',STORE='kv',KEY='site_state_v4';
 let opening=null;
 function open(){
  if(opening)return opening;
  opening=new Promise((resolve,reject)=>{
   if(!root.indexedDB){reject(Error('no indexedDB'));return;}
   const request=root.indexedDB.open(DB,1);
   request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE);};
   request.onsuccess=()=>resolve(request.result);
   request.onerror=()=>reject(request.error||Error('indexedDB'));
   request.onblocked=()=>reject(Error('indexedDB blocked'));
  });
  opening.catch(()=>{opening=null;});
  return opening;
 }
 function withTimeout(promise,ms){return Promise.race([promise,new Promise(resolve=>setTimeout(()=>resolve(null),ms))]);}
 async function get(ms=800){
  try{
   return await withTimeout(open().then(db=>new Promise(resolve=>{
    const request=db.transaction(STORE,'readonly').objectStore(STORE).get(KEY);
    request.onsuccess=()=>{const value=request.result;resolve(value&&value.state&&typeof value.state==='object'?value:null);};
    request.onerror=()=>resolve(null);
   })),ms);
  }catch(_){return null;}
 }
 let timer=null,latest=null;
 function put(state){
  latest=state;clearTimeout(timer);
  // Debounced and off the critical path: rendering never waits for the cache.
  timer=setTimeout(()=>{const value=latest;latest=null;void open().then(db=>new Promise(resolve=>{
   try{const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).put({state:value,savedAt:Date.now()},KEY);tx.oncomplete=tx.onerror=tx.onabort=()=>resolve();}catch(_){resolve();}
  })).catch(()=>{});},700);
 }
 root.VocStateCache={get,put};
})(typeof globalThis!=='undefined'?globalThis:this);
