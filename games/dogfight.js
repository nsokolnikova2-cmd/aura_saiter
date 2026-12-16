/* «Догфайт» — воздушный бой двух истребителей на арене с астероидами. У каждого 3 жизни.
   Против дроида-пилота или вдвоём на одной клавиатуре (WASD + пробел против стрелок + Enter). */
(function(){
 'use strict';
 const C=window.VocCantina;if(!C)return;
 const W=960,H=600,ROT=3.6,THRUST=270,DRAG=.55,MAXV=330,BV=540,BLIFE=1.1,COOL=.24,LIVES=3,R=14;
 const wrapPos=o=>{o.x=(o.x+W)%W;o.y=(o.y+H)%H;};
 const angDiff=(a,b)=>{let d=b-a;while(d>Math.PI)d-=2*Math.PI;while(d<-Math.PI)d+=2*Math.PI;return d;};
 // Кратчайший вектор с учётом «заворачивания» арены.
 const delta=(a,b)=>{let dx=b.x-a.x,dy=b.y-a.y;if(dx>W/2)dx-=W;if(dx<-W/2)dx+=W;if(dy>H/2)dy-=H;if(dy<-H/2)dy+=H;return {dx,dy,d:Math.hypot(dx,dy)};};
 C.dogfightLogic={angDiff,delta};

 function drawShip(ctx,s,color,sideId){
  if(!s.alive)return;
  if(s.inv>0&&Math.floor(s.inv*10)%2)return;
  ctx.save();ctx.translate(s.x,s.y);ctx.rotate(s.a);
  if(s.thr){ctx.fillStyle=sideId==='rep'?'#8fd0ff':'#ffb36b';ctx.beginPath();ctx.moveTo(-12,-4);ctx.lineTo(-22-Math.random()*8,0);ctx.lineTo(-12,4);ctx.fill();}
  if(sideId==='rep'){ctx.fillStyle='#e8edf4';ctx.beginPath();ctx.moveTo(18,0);ctx.lineTo(-12,-12);ctx.lineTo(-7,0);ctx.lineTo(-12,12);ctx.closePath();ctx.fill();ctx.fillStyle='#c0392b';ctx.fillRect(-6,-9,8,3);ctx.fillRect(-6,6,8,3);ctx.fillStyle=color;ctx.fillRect(4,-2,7,4);}
  else{ctx.fillStyle='#b38b5d';ctx.beginPath();ctx.arc(0,0,7,0,7);ctx.fill();ctx.strokeStyle='#8a6a45';ctx.lineWidth=3;for(const a of [-2.3,2.3,0]){ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(Math.cos(a)*17,Math.sin(a)*17);ctx.stroke();}ctx.fillStyle='#ff3b3b';ctx.beginPath();ctx.arc(4,0,2.5,0,7);ctx.fill();}
  ctx.restore();
 }

 C.register({id:'dogfight',icon:'✈',title:'Догфайт',desc:'Бой двух истребителей среди астероидов. Против дроида-пилота, вдвоём на одной клавиатуре или с другом по сети.',modes:'1 на 1 · дроид · вдвоём · по сети',
  mount(host,api){
   const {side,other,sfx,$}=api,S=api.SIDES;
   const wrap=$('div',{class:'dogfight'});host.append(wrap);
   let stop=null,run=0,room=null,onLeft=null,netH={};
   const leaveRoom=()=>{room?.close();room=null;};
   const joined=r=>{room=r;netH={};for(const ev of ['in','init','snap','over','again'])r.on(ev,d=>netH[ev]?.(d));r.onStatus(st=>{if(st==='left'&&room===r)onLeft?.();});begin('online');};
   const online=()=>{stop?.();stop=null;run++;leaveRoom();api.lobby(wrap,'dogfight',{onStart:joined,onBack:chooseMode});};
   function chooseMode(){
    stop?.();stop=null;run++;leaveRoom();
    wrap.replaceChildren($('div',{class:'mode-pick'},$('p',{},'Как играем?'),
     $('button',{class:'btn',type:'button',onclick:()=>begin('bot')},'🤖 Против дроида-пилота'),
     $('button',{class:'btn',type:'button',onclick:()=>begin('local')},'👥 Вдвоём на одной клавиатуре'),
     $('button',{class:'btn',type:'button',onclick:online},'🌐 С другом по сети')),
     $('div',{class:'rules'},$('b',{},'Управление'),$('ul',{},
      $('li',{},'Против дроида и по сети: ← → или A D — поворот, ↑ или W — газ, пробел — огонь. На телефоне — кнопки внизу.'),
      $('li',{},'Вдвоём: Игрок 1 — A D поворот, W газ, пробел огонь; Игрок 2 — ← → поворот, ↑ газ, Enter огонь.'),
      $('li',{},'Края арены «заворачиваются». Столкновение с астероидом — минус жизнь. У каждого 3 жизни.'))));
   }
   function begin(mode,init){
    stop?.();const myRun=++run;
    const net=mode==='online'&&room,guest=net&&!room.host,me=guest?1:0;
    const sides=net?(room.host?[side,room.peer.side]:[room.peer.side,side]):[side,other];
    const names=mode==='bot'?['Вы','Дроид-пилот']:net?(me===0?['Вы','Друг']:['Друг','Вы']):['Игрок 1','Игрок 2'];
    const hud=$('div',{class:'df-hud'}),stage=$('div',{class:'stage-box wide'}),end=$('div',{class:'acts-row',hidden:true});
    const touch=$('div',{class:'touch',hidden:mode==='local'},['◀','▶','▲','●'].map((t,i)=>$('button',{type:'button','data-k':['left','right','up','fire'][i]},t)));
    wrap.replaceChildren(hud,stage,touch,end);
    const {canvas,ctx}=api.makeCanvas(stage,W,H);
    const ships=[0,1].map(i=>({i,x:i?W-160:160,y:H/2,a:i?Math.PI:0,vx:0,vy:0,lives:LIVES,cool:0,inv:2,alive:true,respawn:0,thr:false}));
    let bullets=[],parts=[],over=false,thrustT=0,events=[],snapT=0,sentIn='',inT=0,remoteIn={};
    const rocks=init&&Array.isArray(init.rocks)?init.rocks.map(r=>({...r,a:0})):guest?[]:Array.from({length:6},()=>{const r=22+Math.random()*26;return {x:W/2+(Math.random()-.5)*420,y:Math.random()*H,vx:(Math.random()-.5)*40,vy:(Math.random()-.5)*40,r,spin:(Math.random()-.5),a:0,pts:Array.from({length:10},(_,k)=>r*(.75+Math.random()*.35))};});
    if(net&&!guest)room.send('init',{rocks:rocks.map(r=>({x:Math.round(r.x),y:Math.round(r.y),vx:+r.vx.toFixed(1),vy:+r.vy.toFixed(1),r:+r.r.toFixed(1),spin:+r.spin.toFixed(2),pts:r.pts.map(v=>+v.toFixed(1))}))});
    const stars=Array.from({length:120},()=>({x:Math.random()*W,y:Math.random()*H,s:Math.random()*1.6}));
    const keys=new Set(),touchKeys=new Set();
    api.listen(document,'keydown',e=>{if(['Space','ArrowUp','ArrowLeft','ArrowRight','ArrowDown','Enter'].includes(e.code))e.preventDefault();keys.add(e.code);});
    api.listen(document,'keyup',e=>keys.delete(e.code));
    for(const b of touch.querySelectorAll('button')){const k=b.dataset.k;b.addEventListener('pointerdown',e=>{e.preventDefault();touchKeys.add(k);});for(const t of ['pointerup','pointerleave','pointercancel'])b.addEventListener(t,()=>touchKeys.delete(k));}
    const solo=()=>({left:keys.has('ArrowLeft')||keys.has('KeyA')||touchKeys.has('left'),right:keys.has('ArrowRight')||keys.has('KeyD')||touchKeys.has('right'),up:keys.has('ArrowUp')||keys.has('KeyW')||touchKeys.has('up'),fire:keys.has('Space')||touchKeys.has('fire')});
    const input=i=>{
     if(mode!=='local')return i===me?solo():remoteIn;
     if(i===0)return {left:keys.has('KeyA'),right:keys.has('KeyD'),up:keys.has('KeyW'),fire:keys.has('Space')};
     return {left:keys.has('ArrowLeft'),right:keys.has('ArrowRight'),up:keys.has('ArrowUp'),fire:keys.has('Enter')||keys.has('NumpadEnter')||keys.has('Slash')};
    };
    // Дроид-пилот: целится с упреждением, обходит астероиды, стреляет, когда прицел близко.
    const brain={jitter:0,t:0};
    const bot=dt=>{
     const me=ships[1],foe=ships[0];if(!me.alive)return {};
     brain.t-=dt;if(brain.t<=0){brain.t=.4+Math.random()*.5;brain.jitter=(Math.random()-.5)*.35;}
     const dd=delta(me,foe),lead=dd.d/BV,tx=dd.dx+(foe.vx-me.vx)*lead,ty=dd.dy+(foe.vy-me.vy)*lead;
     let want=Math.atan2(ty,tx)+brain.jitter;
     for(const r of rocks){const q=delta(me,r);const ahead=Math.cos(angDiff(me.a,Math.atan2(q.dy,q.dx)));if(q.d<r.r+80&&ahead>.4)want=me.a+(angDiff(me.a,Math.atan2(q.dy,q.dx))>0?-1.4:1.4);}
     const diff=angDiff(me.a,want);
     return {left:diff<-.06,right:diff>.06,up:dd.d>230||Math.abs(diff)<.5&&dd.d>150,fire:foe.alive&&Math.abs(angDiff(me.a,Math.atan2(ty,tx)))<.14&&dd.d<520};
    };
    const explode=(x,y,n,c)=>{for(let k=0;k<n;k++)parts.push({x,y,vx:(Math.random()-.5)*360,vy:(Math.random()-.5)*360,life:.5+Math.random()*.7,c});};
    function lose(s){
     if(!s.alive||s.inv>0||over)return;
     s.alive=false;s.lives--;explode(s.x,s.y,46,'#ffb347');sfx.boom(true);events.push(['boom',Math.round(s.x),Math.round(s.y)]);
     if(s.lives<=0){over=true;const winner=s.i===0?1:0;if(net)room.send('over',{winner});setTimeout(()=>{if(myRun===run)finish(winner);},900);}else s.respawn=1.6;
    }
    function finish(winner){
     if(!end.hidden)return;
     if(winner===me||mode==='local')sfx.win();else sfx.lose();
     api.award(sides[winner],3,'победа в догфайте');
     const again=$('button',{class:'btn',type:'button',onclick:()=>{if(guest){room.send('again');again.disabled=true;again.textContent='Ждём друга…';}else begin(mode);}},'Ещё бой');
     end.hidden=false;end.replaceChildren($('b',{},names[winner]==='Вы'?'Вы победили!':names[winner]+' победил!'),again,$('button',{class:'btn ghost',type:'button',onclick:chooseMode},'Сменить режим'));
    }
    if(net){
     netH.in=d=>{if(!guest&&d)remoteIn={left:Boolean(d.l),right:Boolean(d.r),up:Boolean(d.u),fire:Boolean(d.f)};};
     netH.init=d=>{if(guest&&d&&Array.isArray(d.rocks))begin('online',d);};
     netH.again=()=>{if(!guest&&over)begin('online');};
     netH.over=d=>{if(guest&&d){over=true;setTimeout(()=>{if(myRun===run)finish(d.winner===1?1:0);},900);}};
     netH.snap=d=>{
      if(!guest||!d||!Array.isArray(d.s))return;
      d.s.forEach((q,i)=>{const s=ships[i];if(!s||!Array.isArray(q))return;const wasAlive=s.alive;
       Object.assign(s,{x:q[0],y:q[1],a:q[2],vx:q[3],vy:q[4],alive:Boolean(q[5]),inv:q[6],lives:q[7],thr:Boolean(q[8])});if(!wasAlive&&s.alive)s.inv=Math.max(s.inv,.1);});
      bullets=(d.b||[]).map(q=>({x:q[0],y:q[1],vx:q[2],vy:q[3],o:q[4],life:q[5]}));
      (d.r||[]).forEach((q,i)=>{if(rocks[i])Object.assign(rocks[i],{x:q[0],y:q[1],a:q[2]});});
      for(const e of d.e||[]){if(e[0]==='boom'){explode(e[1],e[2],46,'#ffb347');sfx.boom(true);}else if(e[0]==='laser')sfx.laser(e[1]?.85:1);else if(e[0]==='spark')explode(e[1],e[2],6,'#999');}
     };
     onLeft=()=>{if(myRun!==run)return;over=true;end.hidden=false;end.replaceChildren($('b',{},'Друг отключился — бой прерван.'),$('button',{class:'btn',type:'button',onclick:chooseMode},'Сменить режим'));};
    }
    const renderHud=()=>hud.replaceChildren(...[0,1].map(i=>$('span',{class:'df-p',style:'color:'+S[sides[i]].color},names[i]+' · '+S[sides[i]].name+' ',$('b',{},'♥'.repeat(Math.max(0,ships[i].lives))+'♡'.repeat(LIVES-Math.max(0,ships[i].lives))))));
    renderHud();let hudLives='';
    const R2=v=>Math.round(v);
    function simulate(dt){
     for(const s of ships){
      if(!s.alive){if(!over&&s.lives>0){s.respawn-=dt;if(s.respawn<=0){Object.assign(s,{alive:true,x:s.i?W-160:160,y:H/2,vx:0,vy:0,a:s.i?Math.PI:0,inv:2});}}continue;}
      const c=mode==='bot'&&s.i===1?bot(dt):input(s.i);
      if(c.left)s.a-=ROT*dt;if(c.right)s.a+=ROT*dt;s.thr=Boolean(c.up);
      if(c.up){s.vx+=Math.cos(s.a)*THRUST*dt;s.vy+=Math.sin(s.a)*THRUST*dt;if(s.i===me||mode!=='online'){thrustT-=dt;if(thrustT<=0){thrustT=.09;sfx.thrust();}}}
      s.vx*=1-DRAG*dt;s.vy*=1-DRAG*dt;const v=Math.hypot(s.vx,s.vy);if(v>MAXV){s.vx*=MAXV/v;s.vy*=MAXV/v;}
      s.x+=s.vx*dt;s.y+=s.vy*dt;wrapPos(s);s.cool-=dt;s.inv=Math.max(0,s.inv-dt);
      if(c.fire&&s.cool<=0&&!over&&bullets.filter(b=>b.o===s.i).length<5){s.cool=COOL;bullets.push({o:s.i,x:s.x+Math.cos(s.a)*18,y:s.y+Math.sin(s.a)*18,vx:s.vx+Math.cos(s.a)*BV,vy:s.vy+Math.sin(s.a)*BV,life:BLIFE});sfx.laser(s.i?.85:1);events.push(['laser',s.i]);}
     }
     for(const r of rocks){r.x+=r.vx*dt;r.y+=r.vy*dt;r.a+=r.spin*dt;wrapPos(r);for(const s of ships)if(s.alive&&delta(s,r).d<r.r+R*.7)lose(s);}
     for(const b of bullets){b.x+=b.vx*dt;b.y+=b.vy*dt;wrapPos(b);b.life-=dt;
      for(const r of rocks)if(delta(b,r).d<r.r){b.life=0;explode(b.x,b.y,6,'#999');events.push(['spark',R2(b.x),R2(b.y)]);}
      const t=ships[1-b.o];if(t.alive&&t.inv<=0&&delta(b,t).d<R){b.life=0;lose(t);}}
     bullets=bullets.filter(b=>b.life>0);
     if(net){snapT-=dt;if(snapT<=0){snapT=1/10;
      room.send('snap',{s:ships.map(s=>[R2(s.x),R2(s.y),+s.a.toFixed(3),R2(s.vx),R2(s.vy),s.alive?1:0,+s.inv.toFixed(2),s.lives,s.thr?1:0]),b:bullets.map(b=>[R2(b.x),R2(b.y),R2(b.vx),R2(b.vy),b.o,+b.life.toFixed(2)]),r:rocks.map(r=>[R2(r.x),R2(r.y),+r.a.toFixed(2)]),e:events});events=[];}}
     else events=[];
    }
    // У гостя: между снимками хозяина корабли и выстрелы летят по инерции, а свои нажатия уходят хозяину.
    function extrapolate(dt){
     const c=solo(),code=(c.left?'l':'')+(c.right?'r':'')+(c.up?'u':'')+(c.fire?'f':'');inT-=dt;
     if(code!==sentIn||inT<=0){sentIn=code;inT=1;room.send('in',{l:c.left?1:0,r:c.right?1:0,u:c.up?1:0,f:c.fire?1:0});}
     if(c.up&&ships[me].alive){thrustT-=dt;if(thrustT<=0){thrustT=.09;sfx.thrust();}}
     for(const s of ships){if(!s.alive)continue;s.x+=s.vx*dt;s.y+=s.vy*dt;wrapPos(s);s.inv=Math.max(0,s.inv-dt);}
     for(const r of rocks){r.x+=r.vx*dt;r.y+=r.vy*dt;r.a+=r.spin*dt;wrapPos(r);}
     for(const b of bullets){b.x+=b.vx*dt;b.y+=b.vy*dt;wrapPos(b);b.life-=dt;}bullets=bullets.filter(b=>b.life>0);
    }
    stop=api.loop(dt=>{
     if(guest)extrapolate(dt);else simulate(dt);
     for(const p of parts){p.x+=p.vx*dt;p.y+=p.vy*dt;p.life-=dt;}parts=parts.filter(p=>p.life>0);
     const lives=ships.map(s=>s.lives).join();if(lives!==hudLives){hudLives=lives;renderHud();}
     if(!ctx)return;
     ctx.fillStyle='#04060d';ctx.fillRect(0,0,W,H);
     for(const st of stars){ctx.fillStyle='rgba(255,255,255,'+(.3+st.s/3)+')';ctx.fillRect(st.x,st.y,st.s,st.s);}
     for(const r of rocks){ctx.save();ctx.translate(r.x,r.y);ctx.rotate(r.a);ctx.fillStyle='#3a3530';ctx.strokeStyle='#6b6258';ctx.lineWidth=2;ctx.beginPath();
      r.pts.forEach((d,k)=>{const a=k/r.pts.length*Math.PI*2;k?ctx.lineTo(Math.cos(a)*d,Math.sin(a)*d):ctx.moveTo(Math.cos(a)*d,Math.sin(a)*d);});ctx.closePath();ctx.fill();ctx.stroke();ctx.restore();}
     for(const b of bullets){ctx.strokeStyle=S[sides[b.o]].laser;ctx.shadowColor=ctx.strokeStyle;ctx.shadowBlur=10;ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(b.x,b.y);ctx.lineTo(b.x-b.vx*.025,b.y-b.vy*.025);ctx.stroke();}ctx.shadowBlur=0;
     for(const s of ships)drawShip(ctx,s,S[sides[s.i]].color,sides[s.i]);
     if(net){const s=ships[me];if(s.alive){ctx.fillStyle='rgba(255,255,255,.8)';ctx.font='600 12px system-ui,sans-serif';ctx.textAlign='center';ctx.fillText('ВЫ',s.x,s.y-24);}}
     for(const p of parts){ctx.globalAlpha=Math.max(0,Math.min(1,p.life*2));ctx.fillStyle=p.c;ctx.fillRect(p.x,p.y,3,3);}ctx.globalAlpha=1;
    });
    canvas.focus?.();
   }
   if(api.invite)api.lobby(wrap,'dogfight',{invite:api.invite,onStart:joined,onBack:chooseMode});else chooseMode();
   return {destroy:()=>{run++;stop?.();leaveRoom();}};
  }});
})();
