'use strict';
// Test double for VocRealtime.RealtimeClient: channels with the same name in different JSDOM windows share one bus.
function createBus({delay=3}={}){
 const topics=new Map();
 const later=fn=>setTimeout(fn,delay);
 const clone=v=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
 function topic(name){if(!topics.has(name))topics.set(name,new Set());return topics.get(name);}
 function syncAll(name){for(const ch of topic(name))later(()=>ch._emitPresence());}
 class Channel{
  constructor(name,opts,client){this.name=name;this.key=opts?.config?.presence?.key||Math.random().toString(36);this.client=client;this.bc=[];this.pres=[];this.meta=null;this.joined=false;}
  on(type,filter,cb){(type==='broadcast'?this.bc:this.pres).push({event:filter.event,cb});return this;}
  subscribe(cb){topic(this.name).add(this);this.joined=true;later(()=>cb&&cb('SUBSCRIBED'));return this;}
  track(meta){this.meta=clone(meta);syncAll(this.name);return Promise.resolve('ok');}
  untrack(){this.meta=null;syncAll(this.name);return Promise.resolve('ok');}
  presenceState(){const out={};for(const ch of topic(this.name))if(ch.meta)out[ch.key]=[clone(ch.meta)];return out;}
  _emitPresence(){if(!this.joined)return;for(const h of this.pres)if(h.event==='sync')h.cb();}
  send(msg){
   const data=clone(msg);bus.sent.push({topic:this.name,...data});
   for(const ch of topic(this.name))if(ch!==this)later(()=>{if(ch.joined)for(const h of ch.bc)if(h.event===data.event)h.cb({type:'broadcast',event:data.event,payload:clone(data.payload)});});
   return Promise.resolve('ok');
  }
  _leave(){this.joined=false;topic(this.name).delete(this);syncAll(this.name);}
 }
 const bus={sent:[],topics,
  Client:class{constructor(url,opts){bus.urls.push(url);bus.opts.push(opts);this.chs=[];}
   channel(name,opts){const ch=new Channel(name,opts,this);this.chs.push(ch);return ch;}
   removeChannel(ch){ch._leave();return Promise.resolve('ok');}
   disconnect(){for(const ch of this.chs)ch._leave();return Promise.resolve('ok');}},
  urls:[],opts:[]};
 return bus;
}
module.exports={createBus};
