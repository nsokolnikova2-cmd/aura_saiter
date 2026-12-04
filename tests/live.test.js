const {test} = require('node:test');
const assert = require('node:assert/strict');
const createLive = require('../vendor/cloud-live');

function fakeRealtime() {
  const clients = [];
  let timers = [];
  class RealtimeClient {
    constructor(url, options) {
      this.url = url; this.options = options; clients.push(this);
      this.room = {
        handlers: {}, tracked: [], sent: [], state: {},
        on(type, filter, callback) { this.handlers[type+':'+filter.event]=callback; return this; },
        subscribe(callback) { this.status=callback; return this; },
        track(data) { this.tracked.push(data); return Promise.resolve('ok'); },
        send(data) { this.sent.push(data); return Promise.resolve('ok'); },
        presenceState() {return this.state;}
      };
    }
    channel(name, config) { this.name=name; this.config=config; return this.room; }
    setAuth() { this.authChanges=(this.authChanges||0)+1; return Promise.resolve(); }
    disconnect() { this.closed=true; return Promise.resolve(); }
  }
  return {clients,env:{RealtimeClient,setTimeout(fn){timers.push(fn);return fn;},clearTimeout(fn){timers=timers.filter(f=>f!==fn);}},flush(){const current=timers;timers=[];current.forEach(f=>f());}};
}
const config={url:'https://project.supabase.co',publishableKey:'sb_publishable_test',sessionId:'session-1',visitorId:'browser-1',identity:{},guestName:'Гость'};

test('live: guests, duplicate tabs, login/logout, disconnect/reconnect, no admin trust in presence', async () => {
  const fake=fakeRealtime(), presence=[];
  const live=createLive(config,{token:async()=>null,refresh(){},presence:(list,ready)=>presence.push({list,ready})},fake.env);
  live.start(); live.start();
  assert.equal(fake.clients.length,1);
  const sdk=fake.clients[0], room=sdk.room;
  assert.equal(sdk.url,'wss://project.supabase.co/realtime/v1');
  assert.equal(sdk.options.params.apikey,config.publishableKey);
  room.status('SUBSCRIBED');
  assert.equal(room.tracked[0].accountId,'');
  room.state={
    guest:[{id:'g1',visitorId:'guest-browser',accountId:'',name:'Гость'}],
    tabs:[{id:'s1',visitorId:'browser-1',accountId:'user-1',name:'Участник',isEditor:true},
          {id:'s2',visitorId:'browser-2',accountId:'user-1',name:'Участник'}],
    invalid:[{id:null,visitorId:'bad'}]
  };
  room.handlers['presence:sync']();
  assert.equal(presence.at(-1).ready,true);
  assert.equal(presence.at(-1).list.length,2,'one logged-in user, one guest');
  assert.ok(presence.at(-1).list.every(u=>!u.isEditor));
  live.identity({key:'user-1',username:'Читатель'});
  assert.equal(room.tracked.at(-1).name,'Читатель');
  live.identity(null);
  assert.equal(room.tracked.at(-1).accountId,'');
  room.status('CHANNEL_ERROR');
  assert.equal(live.connected,false);
  assert.equal(presence.at(-1).ready,false);
  assert.equal(presence.at(-1).list.length,0,'stale online list must disappear');
  room.status('SUBSCRIBED');
  assert.equal(live.connected,true);
  live.stop();
  assert.ok(sdk.closed);
  assert.equal(presence.at(-1).ready,false);
});

test('live: untrusted broadcast only invalidates SQL snapshot, bursts coalesced, stop clears callbacks', () => {
  const fake=fakeRealtime(); let refreshes=0;
  const live=createLive(config,{token:async()=>null,presence(){},refresh(){refreshes++;}},fake.env);
  live.start();
  const room=fake.clients[0].room;
  room.status('SUBSCRIBED');
  fake.flush(); assert.equal(refreshes,1);
  for(let i=0;i<20;i++) room.handlers['broadcast:refresh']({payload:{state:{evil:true}}});
  assert.equal(refreshes,1);
  fake.flush(); assert.equal(refreshes,2);
  live.committed();
  assert.deepEqual(room.sent[0],{type:'broadcast',event:'refresh',payload:{}});
  room.handlers['broadcast:refresh']({});
  live.stop(); fake.flush();
  assert.equal(refreshes,2);
});
