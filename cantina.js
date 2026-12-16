/* «Кантина» — игры «Голоса Корусанта» и канала КНС: оболочка, общий звук, «Война за эфир» (тестовый счёт в браузере).
   Игры лежат в games/*.js и регистрируются через VocCantina.register({id,title,icon,desc,modes,mount}). */
(function(){
 'use strict';
 const root=window;
 const store={get:k=>{try{return localStorage.getItem(k);}catch(_){return null;}},set:(k,v)=>{try{localStorage.setItem(k,v);}catch(_){}}};
 function $(tag,attrs={},...kids){
  const node=document.createElement(tag);
  for(const [k,v] of Object.entries(attrs||{})){if(v==null||v===false)continue;if(k==='class')node.className=v;else if(k==='style')node.setAttribute('style',v);else if(k.startsWith('on'))node.addEventListener(k.slice(2),v);else node.setAttribute(k,v===true?'':v);}
  for(const kid of kids.flat())if(kid!=null&&kid!==false)node.append(kid.nodeType?kid:document.createTextNode(String(kid)));
  return node;
 }
 const SIDES={
  rep:{id:'rep',name:'Республика',color:'#5aa9ff',glow:'rgba(90,169,255,.55)',saber:'#4fb4ff',laser:'#ff4b4b'},
  cis:{id:'cis',name:'КНС',color:'#ff6a4e',glow:'rgba(255,106,78,.55)',saber:'#ff3344',laser:'#7cff6b'}
 };
 const other=s=>s==='rep'?'cis':'rep';
 const params=new URLSearchParams(location.search);
 const lock=document.body&&(document.body.dataset.lock==='cis'||document.body.dataset.lock==='rep')?document.body.dataset.lock:'';
 let side=lock||(params.get('side')==='cis'||params.get('side')==='rep'?params.get('side'):(store.get('voc_cantina_side')==='cis'?'cis':'rep'));

 // ---------- звук (Web Audio, без файлов) ----------
 const sfx=(()=>{
  const AC=root.AudioContext||root.webkitAudioContext;
  let ctx=null,master=null,verb=null,white=null,muted=store.get('voc_cantina_mute')==='1';
  function unlock(){
   if(!AC)return;
   try{
    if(!ctx){
     ctx=new AC();master=ctx.createGain();master.gain.value=muted?0:.8;
     const comp=ctx.createDynamicsCompressor();comp.threshold.value=-16;comp.ratio.value=4;master.connect(comp);comp.connect(ctx.destination);
     const len=Math.floor(ctx.sampleRate*.6),ir=ctx.createBuffer(2,len,ctx.sampleRate);
     for(let c=0;c<2;c++){const d=ir.getChannelData(c);for(let i=0;i<len;i++)d[i]=(Math.random()*2-1)*Math.pow(1-i/len,2.6);}
     const conv=ctx.createConvolver();conv.buffer=ir;verb=ctx.createGain();verb.gain.value=.2;verb.connect(conv);conv.connect(master);
     white=ctx.createBuffer(1,ctx.sampleRate*2,ctx.sampleRate);const w=white.getChannelData(0);for(let i=0;i<w.length;i++)w[i]=Math.random()*2-1;
    }
    if(ctx.state==='suspended')void ctx.resume();
   }catch(_){ctx=null;}
  }
  const live=()=>Boolean(ctx&&master);
  const out=(n,wet=true)=>{n.connect(master);if(wet&&verb)n.connect(verb);};
  function env(g,t,vol,a,d){g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(Math.max(.0002,vol),t+a);g.gain.exponentialRampToValueAtTime(.0001,t+d);}
  function osc(f,d,{type='sine',vol=.05,at=0,slide=0,attack=.004,lp=0,wet=true,detune=0}={}){
   if(!live())return;
   try{const t=ctx.currentTime+at,o=ctx.createOscillator(),g=ctx.createGain();o.type=type;o.detune.value=detune;o.frequency.setValueAtTime(f,t);
    if(slide)o.frequency.exponentialRampToValueAtTime(Math.max(20,f+slide),t+d);
    let last=o;if(lp){const fl=ctx.createBiquadFilter();fl.type='lowpass';fl.frequency.value=lp;o.connect(fl);last=fl;}
    last.connect(g);env(g,t,vol,attack,d);out(g,wet);o.start(t);o.stop(t+d+.05);}catch(_){}
  }
  function noise(d,{freq=2000,q=1,vol=.08,at=0,type='bandpass',attack=.002,sweep=0,wet=true}={}){
   if(!live())return;
   try{const t=ctx.currentTime+at,s=ctx.createBufferSource(),f=ctx.createBiquadFilter(),g=ctx.createGain();s.buffer=white;f.type=type;f.frequency.setValueAtTime(freq,t);f.Q.value=q;
    if(sweep)f.frequency.exponentialRampToValueAtTime(Math.max(40,freq+sweep),t+d);
    s.connect(f);f.connect(g);env(g,t,vol,attack,d);out(g,wet);s.start(t,Math.random()*1.4,d+.05);}catch(_){}
  }
  return {unlock,isMuted:()=>muted,
   toggle(){muted=!muted;store.set('voc_cantina_mute',muted?'1':'0');if(master)master.gain.setTargetAtTime(muted?0:.8,ctx.currentTime,.02);return muted;},
   click:()=>{noise(.012,{freq:3800,q:3,vol:.05,wet:false});},
   flap:()=>{noise(.16,{freq:500,q:.8,vol:.09,sweep:1400,attack:.01});osc(90,.12,{type:'sawtooth',vol:.03,lp:400,slide:60});},
   score:()=>{osc(880,.07,{type:'square',vol:.03,lp:3000});osc(1320,.1,{type:'square',vol:.03,at:.06,lp:3000});},
   laser:(pitch=1)=>{osc(1500*pitch,.16,{type:'sawtooth',vol:.05,slide:-1200*pitch,lp:4000});osc(760*pitch,.12,{type:'square',vol:.025,slide:-500*pitch,lp:2500});},
   thrust:()=>noise(.07,{freq:380,q:.7,vol:.04,type:'lowpass',wet:false}),
   boom:(big=false)=>{noise(big?1.3:.6,{freq:big?900:1400,q:.5,vol:big?.32:.2,type:'lowpass',sweep:big?-820:-1200,attack:.005});osc(big?70:110,big?.9:.4,{type:'sine',vol:big?.18:.1,slide:-40,wet:false});},
   swing:()=>{noise(.22,{freq:700,q:4,vol:.07,sweep:900,attack:.03});osc(110,.25,{type:'sawtooth',vol:.04,lp:600,slide:40});},
   clash:()=>{noise(.09,{freq:4200,q:1.5,vol:.16});osc(1760,.5,{type:'triangle',vol:.03,at:.01});osc(2637,.4,{type:'triangle',vol:.02,at:.01});osc(140,.18,{type:'sawtooth',vol:.06,lp:900});},
   hit:()=>{noise(.18,{freq:1200,q:.9,vol:.14,sweep:-800});osc(190,.25,{type:'sawtooth',vol:.06,lp:800,slide:-120});},
   force:()=>{noise(.7,{freq:200,q:.6,vol:.2,type:'lowpass',sweep:600,attack:.08});osc(55,.7,{vol:.12,slide:30,attack:.06,wet:false});},
   hum:()=>{osc(92,.5,{type:'sawtooth',vol:.035,lp:500,attack:.05});osc(93.5,.5,{type:'sawtooth',vol:.03,lp:500,attack:.05});},
   card:()=>{noise(.05,{freq:2600,q:1.2,vol:.08,sweep:-1500});},
   chip:()=>{osc(2400,.05,{type:'triangle',vol:.05});osc(3100,.07,{type:'triangle',vol:.04,at:.03});},
   dice:()=>{for(let i=0;i<5;i++)noise(.03,{freq:1800+Math.random()*1500,q:3,vol:.08,at:i*.06+Math.random()*.03});},
   win:()=>[523,659,784,1047].forEach((f,i)=>osc(f,.4,{type:'triangle',vol:.06,at:i*.1})),
   lose:()=>[392,330,262,196].forEach((f,i)=>osc(f,.4,{type:'triangle',vol:.05,at:i*.14}))};
 })();
 for(const type of ['pointerdown','keydown'])document.addEventListener(type,()=>sfx.unlock(),{passive:true});

 // ---------- «Война за эфир» (тест: счёт хранится в этом браузере) ----------
 let war={rep:0,cis:0};try{const saved=JSON.parse(store.get('voc_cantina_war')||'{}');war={rep:Number(saved.rep)||0,cis:Number(saved.cis)||0};}catch(_){}
 const warBar=$('div',{class:'war',role:'status','aria-live':'polite'});
 function renderWar(){
  const total=war.rep+war.cis,rep=total?Math.round(war.rep/total*100):50;
  warBar.replaceChildren($('span',{class:'war-lab'},'ВОЙНА ЗА ЭФИР'),
   $('div',{class:'war-track'},$('div',{class:'war-rep',style:'width:'+rep+'%'}),$('div',{class:'war-cis',style:'width:'+(100-rep)+'%'})),
   $('span',{class:'war-num'},'Республика '+rep+'% · КНС '+(100-rep)+'%'),$('small',{},'(тест: '+war.rep+' : '+war.cis+' очков)'));
 }
 const toastBox=$('div',{class:'toast',role:'status','aria-live':'polite',hidden:true});let toastTimer=0;
 function toast(text){toastBox.textContent=text;toastBox.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{toastBox.hidden=true;},3200);}
 function award(s,points,reason){if(!(points>0))return;war[s]+=points;store.set('voc_cantina_war',JSON.stringify(war));renderWar();toast('+'+points+' '+SIDES[s].name+(reason?' · '+reason:''));}

 // ---------- холст с масштабированием под экран ----------
 function makeCanvas(host,W,H){
  const canvas=$('canvas',{class:'stage',width:String(W),height:String(H)});host.append(canvas);
  let ctx=null;try{ctx=canvas.getContext('2d');}catch(_){ctx=null;}
  const fit=()=>{const dpr=Math.min(2,root.devicePixelRatio||1);canvas.width=W*dpr;canvas.height=H*dpr;if(ctx)ctx.setTransform(dpr,0,0,dpr,0,0);};
  fit();
  return {canvas,ctx,W,H,fit};
 }
 // Общий игровой цикл.
 function loop(step){
  let last=performance.now(),raf=0,alive=true;
  const frame=now=>{if(!alive)return;const dt=Math.min(.05,(now-last)/1000);last=now;step(dt);raf=requestAnimationFrame(frame);};
  raf=requestAnimationFrame(frame);
  return ()=>{alive=false;cancelAnimationFrame(raf);};
 }

 // ---------- игра с другом по сети (Supabase Realtime: публичный broadcast + presence, без базы данных) ----------
 let cleanups=[];
 const net=(()=>{
  const ALPH='ABCDEFGHJKLMNPQRSTUVWXYZ23456789',PREFIX={blockade:'B',duel:'D',dogfight:'F',sabacc:'S'};
  const cfg=()=>root.VOC_SYNC_CONFIG&&root.VOC_SYNC_CONFIG.supabase;
  const RT=()=>root.__VOC_CANTINA_RT__||(root.VocRealtime&&root.VocRealtime.RealtimeClient);
  const available=()=>Boolean(RT()&&cfg()&&cfg().url&&cfg().publishableKey);
  const normCode=t=>String(t||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,6);
  const gameOfCode=code=>{code=normCode(code);return code.length===6?Object.keys(PREFIX).find(k=>PREFIX[k]===code[0])||null:null;};
  function newCode(game){let c=PREFIX[game]||'X';for(let i=0;i<5;i++)c+=ALPH[Math.floor(Math.random()*ALPH.length)];return c;}
  let client=null;
  const getClient=()=>client||(client=new (RT())(new URL('/realtime/v1',cfg().url).href.replace(/^https:/,'wss:'),{params:{apikey:cfg().publishableKey},heartbeatIntervalMs:15000}));
  // Роли: создатель комнаты — хозяин (ведёт игру), открывший ссылку — гость. Третий лишний видит «комната занята».
  function join(code,{host,side:mySide}){
   const me=Math.random().toString(36).slice(2,10)+Date.now().toString(36);
   const handlers={},statusFns=[];let status='connecting',peer=null,closed=false,ch=null,welcomed=false,helloTimer=0;
   const setStatus=st=>{if(closed||status===st)return;status=st;for(const fn of statusFns)try{fn(st,peer);}catch(e){console.error(e);}};
   const send=(ev,d)=>{if(closed||!ch)return;try{const r=ch.send({type:'broadcast',event:'m',payload:{ev,d:d===undefined?null:d,from:me}});if(r&&r.catch)r.catch(()=>{});}catch(_){}};
   const ready=()=>{if(peer&&welcomed)setStatus('ready');};
   const sync=()=>{
    let list=[];try{list=Object.entries(ch.presenceState()||{}).map(([id,metas])=>({id,...((metas&&metas[0])||{})}));}catch(_){}
    list.sort((a,b)=>(a.t||0)-(b.t||0)||String(a.id).localeCompare(String(b.id)));
    const guests=list.filter(x=>!x.host),hosts=list.filter(x=>x.host);
    if(!host&&guests.length&&guests[0].id!==me&&guests.some(x=>x.id===me)){setStatus('full');return;}
    const other=host?guests[0]:hosts[0];
    if(other){if(!peer||peer.id!==other.id)peer={id:other.id,side:other.side==='cis'?'cis':'rep'};
     if(!host&&!welcomed){send('hello',{side:mySide});clearInterval(helloTimer);helloTimer=setInterval(()=>{if(welcomed||closed)clearInterval(helloTimer);else send('hello',{side:mySide});},1200);}
     ready();}
    else if(status==='ready'||status==='left'){setStatus('left');}
    else setStatus('waiting');
   };
   try{
    ch=getClient().channel('voc-cantina-v1:'+code,{config:{broadcast:{self:false},presence:{key:me},private:false}});
    ch.on('broadcast',{event:'m'},msg=>{
     const m=msg&&msg.payload;if(!m||closed||m.from===me||typeof m.ev!=='string')return;
     if(peer&&m.from!==peer.id&&m.ev!=='hello')return;
     if(m.ev==='hello'&&host){if(peer&&m.from!==peer.id)return;if(!peer)peer={id:m.from,side:m.d&&m.d.side==='cis'?'cis':'rep'};else peer.side=m.d&&m.d.side==='cis'?'cis':'rep';welcomed=true;send('welcome',{side:mySide});ready();return;}
     if(m.ev==='welcome'&&!host){welcomed=true;clearInterval(helloTimer);if(peer)peer.side=m.d&&m.d.side==='cis'?'cis':'rep';ready();return;}
     const fn=handlers[m.ev];if(fn)try{fn(m.d);}catch(e){console.error(e);}
    });
    ch.on('presence',{event:'sync'},sync);
    ch.subscribe(st=>{
     if(st==='SUBSCRIBED'){try{const r=ch.track({host:Boolean(host),side:mySide,t:Date.now()});if(r&&r.catch)r.catch(()=>{});}catch(_){}if(status==='connecting')setStatus('waiting');}
     else if(st==='CHANNEL_ERROR'||st==='TIMED_OUT')setStatus('error');
    });
   }catch(_){setTimeout(()=>setStatus('error'),0);}
   return {code,host:Boolean(host),get status(){return status;},get peer(){return peer;},send,
    on(ev,fn){handlers[ev]=fn;},onStatus(fn){statusFns.push(fn);},
    close(){if(closed)return;closed=true;clearInterval(helloTimer);try{const r=getClient().removeChannel(ch);if(r&&r.catch)r.catch(()=>{});}catch(_){}}};
  }
  return {available,newCode,gameOfCode,normCode,join};
 })();
 const inviteLink=code=>location.origin+location.pathname+'#'+net.gameOfCode(code)+'/'+code;
 async function copyText(text){try{await navigator.clipboard.writeText(text);return true;}catch(_){return false;}}
 // Экран комнаты: создать и отправить ссылку/код, или войти по коду. onStart(room) — когда друг на месте.
 function lobby(host,gameId,{onStart,onBack,invite}){
  let room=null;
  const box=$('div',{class:'lobby'});host.replaceChildren(box);
  const leave=()=>{room?.close();room=null;};
  cleanups.push(leave);
  const back=$('button',{type:'button',class:'btn ghost',onclick:()=>{leave();onBack();}},'← Назад');
  const statusLine=$('p',{class:'lobby-status',role:'status','aria-live':'polite'});
  const TEXT={connecting:'Подключение к Голонету…',error:'Нет связи с сервером игр. Проверьте интернет и попробуйте ещё раз.',full:'В этой комнате уже играют двое. Попросите у друга новый код.',left:'Друг вышел из комнаты.'};
  function open(code,asHost){
   leave();
   if(!net.available()){statusLine.textContent=TEXT.error;return;}
   room=net.join(code,{host:asHost,side});
   const r=room;
   r.onStatus(st=>{
    if(r!==room)return;
    if(st==='ready'){cleanups.push(()=>r.close());room=null;onStart(r);return;}
    statusLine.textContent=st==='waiting'?(asHost?'Ждём друга… Отправьте ему ссылку или код.':'Ждём, пока друг откроет комнату…'):(TEXT[st]||'');
   });
   statusLine.textContent=TEXT.connecting;
  }
  function hostView(){
   const code=net.newCode(gameId),link=inviteLink(code);
   const copied=$('span',{class:'lobby-copied',hidden:true},'Скопировано!');
   box.replaceChildren($('h3',{},'Комната создана'),
    $('p',{},'Отправьте другу ссылку или продиктуйте код. Код работает в обеих Кантинах — и Республики, и КНС.'),
    $('div',{class:'lobby-code','aria-label':'Код комнаты'},code),
    $('div',{class:'lobby-link'},$('input',{class:'lobby-input',readonly:true,value:link,'aria-label':'Ссылка для друга',onfocus:e=>e.target.select()}),
     $('button',{type:'button',class:'btn',onclick:async()=>{copied.hidden=!(await copyText(link));if(copied.hidden){box.querySelector('.lobby-input').select();}}},'Скопировать ссылку'),copied),
    statusLine,$('div',{class:'acts-row'},back));
   open(code,true);
  }
  function joinView(code){
   box.replaceChildren($('h3',{},'Вход в комнату '+code),statusLine,$('div',{class:'acts-row'},back));
   open(code,false);
  }
  if(invite){joinView(invite);return;}
  const input=$('input',{class:'lobby-input code',maxlength:'8',placeholder:'например D7KQ2X',autocomplete:'off',spellcheck:'false','aria-label':'Код комнаты'});
  const err=$('p',{class:'lobby-status'});
  const tryJoin=()=>{const code=net.normCode(input.value);if(net.gameOfCode(code)!==gameId){err.textContent=net.gameOfCode(code)?'Это код другой игры — откройте её из меню Кантины.':'Код — 6 символов, например D7KQ2X.';return;}joinView(code);};
  input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();tryJoin();}});
  box.replaceChildren($('h3',{},'Игра с другом по сети'),
   $('p',{},'Каждый играет со своего устройства. Один создаёт комнату и отправляет ссылку, второй её открывает.'),
   $('div',{class:'acts-row'},$('button',{type:'button',class:'btn',onclick:hostView},'Создать комнату')),
   $('div',{class:'lobby-join'},$('span',{},'Есть код от друга?'),input,$('button',{type:'button',class:'btn ghost',onclick:tryJoin},'Войти')),err,
   $('div',{class:'acts-row'},back));
 }
 // ---------- рекорды: одна таблица для Кантин Республики и КНС, только зарегистрированные пользователи ----------
 // Вход — общий с «Голосом Корусанта» (тот же аккаунт в этом браузере). Сервер сам засекает время полёта и хранит
 // у каждого аккаунта лучший (максимальный) результат; места — от первого до последнего (cloud/games.sql).
 const records=(()=>{
  const cfg=()=>root.VOC_SYNC_CONFIG&&root.VOC_SYNC_CONFIG.supabase;
  let client=null,booting=null,me=null;
  function boot(){
   if(booting)return booting;
   const factory=root.__VOC_CANTINA_CLOUD__||root.VocCloudSync;
   if(typeof factory!=='function'||!cfg()||!cfg().url||!cfg().publishableKey)return booting=Promise.resolve(null);
   try{client=factory(cfg(),{status(){},snapshot(){},user:u=>{me=u||null;}});}catch(_){client=null;return booting=Promise.resolve(null);}
   return booting=Promise.resolve().then(()=>client.identify()).then(u=>{me=u||null;return me;},()=>null);
  }
  async function top(game,offset=0){await boot();if(!client)throw Error('offline');return client.games('top',{game,offset,limit:50});}
  // Старт полёта: номер забега от сервера (гостям — null, их результат никуда не уходит).
  async function begin(game){const u=await boot();if(!u||!client)return null;try{const r=await client.games('start',{game});return r&&r.run||null;}catch(_){return null;}}
  async function finish(game,runPromise,score){
   const run=await runPromise;if(!run||!client)return null;
   return client.games('finish',{game,run,score:Math.max(0,score|0),side,character:me&&me.characterId||''});
  }
  return {boot,top,begin,finish,get me(){return me;},get online(){return Boolean(client);}};
 })();
 const MEDAL=['🥇','🥈','🥉'];
 const signInHint=()=>side==='cis'
  ?$('span',{},'Войдите в аккаунт на «Голосе Корусанта» (канал КНС → ',$('a',{href:'signal.html'},'«⚡ Взлом сети Республики»'),') — тогда рекорды попадут в таблицу.')
  :$('span',{},$('a',{href:'index.html'},'Войдите на «Голосе Корусанта»'),' (кнопка входа вверху сайта) — тогда рекорды попадут в таблицу.');
 // Панель «Таблица рекордов». refresh() — перечитать после полёта.
 function board(host,game,{onData}={}){
  const list=$('ol',{class:'rec-list'}),mine=$('p',{class:'rec-me'}),status=$('p',{class:'rec-status',role:'status','aria-live':'polite'});
  const more=$('button',{type:'button',class:'btn ghost rec-more',hidden:true},'Показать ещё');
  const reload=$('button',{type:'button',class:'rec-reload',title:'Обновить таблицу','aria-label':'Обновить таблицу'},'⟳');
  host.append($('section',{class:'records','aria-label':'Таблица рекордов'},
   $('div',{class:'rec-head'},$('h3',{},'🏆 Таблица рекордов'),reload),
   $('p',{class:'rec-note'},'Общая для Кантин Республики и КНС · у каждого игрока его лучший результат · только зарегистрированные'),
   mine,status,list,more));
  let shown=0,alive=true,ticket=0;cleanups.push(()=>{alive=false;});
  const row=it=>$('li',{class:'rec-row'+(it.me?' me':'')+(it.place<=3?' podium':'')},
   $('span',{class:'rec-place'},it.place<=3?MEDAL[it.place-1]:String(it.place)),
   $('span',{class:'rec-name'},String(it.name||'—'),it.me?$('small',{},' · вы'):null),
   $('span',{class:'rec-side '+(it.side==='cis'?'cis':'rep'),title:'Где поставлен рекорд'},it.side==='cis'?'⬢ КНС':'⬡ Республика'),
   $('b',{class:'rec-score'},String(it.score|0)));
  async function load(reset){
   const my=++ticket;status.textContent=reset?'Загрузка таблицы…':'';more.disabled=true;
   try{
    const data=await records.top(game,reset?0:shown);if(!alive||my!==ticket)return;
    const items=Array.isArray(data&&data.items)?data.items:[];
    if(reset){list.replaceChildren();shown=0;}
    list.append(...items.map(row));shown+=items.length;
    const total=(data&&data.total)|0;
    status.textContent=total?'':'Пока пусто — станьте первым!';
    more.hidden=shown>=total;more.disabled=false;
    const me=data&&data.me;if(onData)try{onData(data);}catch(_){}
    mine.replaceChildren(me?$('span',{},'Ваше место: ',$('b',{},'№'+me.place),' из '+total+' · рекорд ',$('b',{},String(me.score))):
     records.me?$('span',{},'Вас пока нет в таблице — пролетите хотя бы один корпус.'):signInHint());
   }catch(_){if(alive&&my===ticket){status.textContent='Таблица рекордов сейчас недоступна. Попробуйте позже.';more.disabled=false;}}
  }
  more.addEventListener('click',()=>void load(false));reload.addEventListener('click',()=>{sfx.click();void load(true);});
  void load(true);
  return {refresh:()=>load(true)};
 }

 // Общая заставка «друг отключился» для игр.
 const peerName=room=>'Друг ('+SIDES[room.peer?.side||'rep'].name+')';

 const games=[];
 const register=game=>{games.push(game);if(started)renderMenu();};
 let started=false,current=null;
 const app=document.getElementById('cantina');
 function api(){
  const invite=pendingInvite;pendingInvite=null;
  return {side,other:other(side),SIDES,sfx,award,$,makeCanvas,loop,toast,invite,netAvailable:net.available,peerName,records,board,
   lobby:(host,gameId,opts)=>lobby(host,gameId,{...opts,invite:opts.invite}),
   listen(target,type,fn,opts){target.addEventListener(type,fn,opts);cleanups.push(()=>target.removeEventListener(type,fn,opts));}};
 }
 let pendingInvite=null;
 function closeGame(){if(current?.destroy)try{current.destroy();}catch(_){}current=null;for(const fn of cleanups)fn();cleanups=[];}
 function openGame(id,invite){
  const game=games.find(g=>g.id===id);if(!game)return;
  closeGame();sfx.click();history.replaceState(null,'','#'+id+(invite?'/'+invite:''));pendingInvite=invite||null;warBar.hidden=true;
  const host=$('div',{class:'game-host'});
  app.replaceChildren($('div',{class:'game-top'},$('button',{class:'btn ghost',type:'button',onclick:()=>{closeGame();history.replaceState(null,'',location.pathname+location.search);renderMenu();}},'← Кантина'),
   $('h2',{},game.icon+' '+game.title)),host);
  current=game.mount(host,api())||null;
 }
 function sideToggle(){
  return $('div',{class:'side-pick',role:'group','aria-label':'За кого играете'},$('span',{},'Играю за:'),
   ['rep','cis'].map(s=>$('button',{type:'button',class:'side-btn '+s+(side===s?' on':''),'aria-pressed':String(side===s),onclick:()=>{side=s;store.set('voc_cantina_side',s);sfx.click();renderMenu();}},s==='rep'?'⬡ Республика':'⬢ КНС')));
 }
 function renderMenu(){
  closeGame();document.body.dataset.side=side;warBar.hidden=false;
  app.replaceChildren(lock?$('p',{class:'side-fixed'},'Вы играете за ',$('b',{},SIDES[side].name),' — каждая победа добавляет очки вашей стороне в «Войне за эфир».'):sideToggle(),
   $('div',{class:'menu'},games.map(g=>$('button',{type:'button',class:'game-card',onclick:()=>openGame(g.id)},
    $('span',{class:'gc-ic','aria-hidden':'true'},g.icon),$('b',{},g.title),$('p',{},g.desc),$('span',{class:'gc-modes'},g.modes)))),
   codeForm());
 }
 function codeForm(){
  const input=$('input',{class:'lobby-input code',maxlength:'8',placeholder:'D7KQ2X',autocomplete:'off',spellcheck:'false','aria-label':'Код комнаты от друга'}),err=$('span',{class:'lobby-status'});
  const go=()=>{const code=net.normCode(input.value),id=net.gameOfCode(code);if(!id||!games.some(g=>g.id===id)){err.textContent='Код — 6 символов, например D7KQ2X.';return;}openGame(id,code);};
  input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();go();}});
  return $('div',{class:'lobby-join menu-join'},$('span',{},'🌐 Друг прислал код комнаты?'),input,$('button',{type:'button',class:'btn ghost',onclick:go},'Войти'),err);
 }
 function start(){
  started=true;
  const mute=$('button',{type:'button',class:'snd'});const label=()=>{mute.textContent=sfx.isMuted()?'🔇':'🔊';mute.title=sfx.isMuted()?'Включить звук':'Выключить звук';};
  mute.addEventListener('click',()=>{sfx.unlock();sfx.toggle();label();});label();
  document.getElementById('cantinaBar')?.append(warBar,mute);document.body.append(toastBox);renderWar();
  const [id,code]=location.hash.slice(1).split('/');const inv=net.normCode(code);
  if(games.some(g=>g.id===id))openGame(id,inv&&net.gameOfCode(inv)===id?inv:null);else renderMenu();
 }
 root.VocCantina={register,start,SIDES,other,award,sfx,$,get side(){return side;},get war(){return {...war};},games,net,records};
})();
