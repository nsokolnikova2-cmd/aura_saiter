/* «Прорыв блокады» — в духе Flappy Bird: импульс двигателя пробелом / касанием, пролёт между корпусами крейсеров. */
(function(){
 'use strict';
 const C=window.VocCantina;if(!C)return;
 const W=480,H=640,G=1500,FLAP=-430,R=13;
 // Чистая логика (для тестов): ширина зазора и скорость от счёта.
 const gapFor=score=>Math.max(122,186-score*2.6);
 const speedFor=score=>Math.min(300,170+score*4.5);
 const hitRect=(x,y,r,rx,ry,rw,rh)=>{const cx=Math.max(rx,Math.min(x,rx+rw)),cy=Math.max(ry,Math.min(y,ry+rh));return (x-cx)**2+(y-cy)**2<r*r;};
 // Детерминированный генератор: в гонке у обоих игроков одна и та же трасса.
 const mulberry=seed=>()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296;};
 C.flappyLogic={gapFor,speedFor,hitRect,mulberry};

 function drawShip(ctx,side,x,y,angle,flame){
  ctx.save();ctx.translate(x,y);ctx.rotate(angle);
  if(flame){ctx.fillStyle=side==='rep'?'rgba(120,190,255,.9)':'rgba(255,160,80,.9)';ctx.beginPath();ctx.moveTo(-18,-4);ctx.lineTo(-30-Math.random()*10,0);ctx.lineTo(-18,4);ctx.fill();}
  if(side==='rep'){ // ARC-170: белый корпус, красные полосы, широкие крылья
   ctx.fillStyle='#e9edf3';ctx.beginPath();ctx.moveTo(22,0);ctx.lineTo(-16,-6);ctx.lineTo(-18,6);ctx.closePath();ctx.fill();
   ctx.fillStyle='#cfd6e0';ctx.fillRect(-14,-16,16,4);ctx.fillRect(-14,12,16,4);
   ctx.fillStyle='#c0392b';ctx.fillRect(-10,-16,8,4);ctx.fillRect(-10,12,8,4);ctx.fillRect(2,-2,10,4);
   ctx.fillStyle='#6fc3ff';ctx.fillRect(6,-3,6,3);
  }else{ // дроид-стервятник: коричневый корпус, раздвоенные крылья
   ctx.fillStyle='#b38b5d';ctx.beginPath();ctx.moveTo(18,0);ctx.lineTo(-6,-5);ctx.lineTo(-6,5);ctx.closePath();ctx.fill();
   ctx.strokeStyle='#8a6a45';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(-4,-4);ctx.lineTo(-18,-16);ctx.moveTo(-4,4);ctx.lineTo(-18,16);ctx.moveTo(2,-3);ctx.lineTo(-8,-14);ctx.moveTo(2,3);ctx.lineTo(-8,14);ctx.stroke();
   ctx.fillStyle='#ffb347';ctx.beginPath();ctx.arc(10,0,2.5,0,7);ctx.fill();
  }
  ctx.restore();
 }
 function drawHull(ctx,enemy,x,y,w,h,top){
  const base=enemy==='cis'?'#6d6457':'#c9ced6',dark=enemy==='cis'?'#4a4339':'#8e96a3',light=enemy==='cis'?'#ff5a3c':'#ff3b3b';
  ctx.fillStyle=base;ctx.fillRect(x,y,w,h);ctx.fillStyle=dark;
  for(let yy=(top?y+h-18:y+6);top?yy>y:yy<y+h;yy+=top?-26:26)ctx.fillRect(x+4,yy,w-8,3);
  ctx.fillRect(x+w/2-2,y,4,h);
  ctx.fillStyle=dark;ctx.fillRect(x-6,top?y+h-14:y,w+12,14);
  ctx.fillStyle=light;for(let i=0;i<3;i++){ctx.globalAlpha=.5+.5*Math.sin(performance.now()/300+i+x/50);ctx.fillRect(x+8+i*((w-20)/2),top?y+h-9:y+5,4,4);}ctx.globalAlpha=1;
 }

 C.register({id:'blockade',icon:'🚀',title:'Прорыв блокады',desc:'Пролетите сквозь флот противника. Пробел, ↑ или касание — импульс двигателя. Можно устроить гонку с другом.',modes:'рекорд · гонка с другом по сети',
  mount(host,api){
   const {side,other,sfx}=api;const enemy=other;
   const $=api.$;
   const info=$('p',{class:'hint'},'Пробел / ↑ / W или касание экрана — импульс. Каждые 10 пролётов — очко вашей стороне в «Войне за эфир».');
   const box=$('div',{class:'stage-box'}),lobbyBox=$('div',{hidden:true});
   const raceBtn=$('button',{type:'button',class:'btn'},'🌐 Гонка с другом по сети'),soloBtn=$('button',{type:'button',class:'btn ghost',hidden:true},'← Одиночный полёт');
   host.append($('div',{class:'acts-row'},raceBtn,soloBtn),box,lobbyBox,info);
   // Общая таблица рекордов обеих Кантин (только зарегистрированные; на сервер уходит лучший результат).
   let runP=null;
   const table=api.board?api.board(host,'blockade',{onData:data=>{const s=data&&data.me&&data.me.score|0;if(s>best)best=s;}}):null;
   const beginRun=()=>{runP=api.records?api.records.begin('blockade'):null;};
   function sendRun(final){
    const p=runP;runP=null;if(!p||!api.records||final<1)return;
    api.records.finish('blockade',p,final).then(res=>{
     if(!res)return;if(res.best>best)best=res.best|0;
     if(res.improved)api.toast('🏆 Новый личный рекорд в таблице: '+final+(res.place?' · место №'+res.place:''));
     table?.refresh();
    },err=>{if(/GAME_SCORE_REJECTED/.test(String(err&&err.message)))api.toast('Результат не принят таблицей рекордов');});
   }
   const {canvas,ctx}=api.makeCanvas(box,W,H);
   if(!ctx){box.append(api.$('p',{class:'state'},'Холст не поддерживается этим браузером.'));return {};}
   const bestKey='voc_cantina_blockade_best_'+side;
   let best=Number(localStorage.getItem(bestKey)||0),state='ready',score=0,ship,pipes,parts,stars,shake=0,deadAt=0,clock=0,rand=Math.random;
   // Гонка: room — комната, friend — что известно о полёте друга, countAt — когда старт.
   let room=null,friend=null,countAt=0,posT=0,raceDone=false,wantAgain=false,seq=0;
   const reset=()=>{runP=null;ship={x:120,y:H/2,vy:0};pipes=[];parts=[];score=0;state='ready';shake=0;clock=0;rand=Math.random;};
   stars=[1,2,3].map(layer=>Array.from({length:30},()=>({x:Math.random()*W,y:Math.random()*H,l:layer})));
   reset();
   const spawn=()=>{const n=pipes.idx=(pipes.idx||0)+1,lvl=room?n-1:score,gap=gapFor(lvl),gy=80+rand()*(H-160-gap);const mine=lvl>=10&&rand()<.35;const moving=lvl>=6&&rand()<.4,ph=rand()*6;pipes.push({x:W+20,gy,gap,w:72,passed:false,moving,ph,mine,my:0});};
   const boom=()=>{for(let i=0;i<40;i++)parts.push({x:ship.x,y:ship.y,vx:(Math.random()-.5)*420,vy:(Math.random()-.5)*420,life:.6+Math.random()*.6,c:Math.random()<.5?'#ffb347':'#ff4b2b'});};
   function die(){
    if(state!=='play')return;state='dead';deadAt=performance.now();shake=14;boom();sfx.boom(true);
    if(score>best){best=score;try{localStorage.setItem(bestKey,String(best));}catch(_){}}
    sendRun(score);
    const pts=Math.floor(score/10);if(pts)api.award(side,pts,'Прорыв блокады: '+score+' пролётов');
    if(room){room.send('pos',{y:Math.round(ship.y),s:score,dead:1,q:seq});checkRace();}
   }
   function checkRace(){
    if(!room||raceDone||state!=='dead'||!friend||!friend.dead)return;
    raceDone=true;const r=score>friend.s?1:score<friend.s?-1:0;
    if(r>0){sfx.win();api.award(side,2,'победа в гонке');}else if(r<0){sfx.lose();api.award(room.peer.side,2,'гонка');}
   }
   function startRace(seed,n){
    reset();seq=n;rand=mulberry(seed);friend={y:H/2,ty:H/2,s:0,dead:false};raceDone=false;wantAgain=false;state='count';countAt=performance.now()+3000;
   }
   function flap(){
    if(room){
     if(state==='dead'&&raceDone&&performance.now()-deadAt>600){if(room.host)hostGo();else if(!wantAgain){wantAgain=true;room.send('again');}}
     if(state!=='play')return;
    }
    if(state==='dead'){if(performance.now()-deadAt>600)reset();return;}
    if(state==='ready'){state='play';spawn();beginRun();}
    ship.vy=FLAP;sfx.flap();for(let i=0;i<6;i++)parts.push({x:ship.x-18,y:ship.y,vx:-120-Math.random()*120,vy:(Math.random()-.5)*60,life:.3,c:side==='rep'?'#8fd0ff':'#ffb36b'});
   }
   const hostGo=()=>{const seed=Math.floor(Math.random()*2**31),n=seq+1;room.send('go',{seed,n});startRace(seed,n);};
   const toSolo=()=>{room?.close();room=null;friend=null;lobbyBox.hidden=true;box.hidden=false;raceBtn.hidden=false;soloBtn.hidden=true;reset();};
   const joined=r=>{
    room=r;lobbyBox.hidden=true;box.hidden=false;raceBtn.hidden=true;soloBtn.hidden=false;
    r.on('go',d=>{if(room===r&&!r.host&&d&&Number.isFinite(d.seed))startRace(d.seed,d.n|0);});
    r.on('again',()=>{if(room===r&&r.host&&raceDone)hostGo();});
    r.on('pos',d=>{if(room!==r||!friend||!d||(d.q|0)!==seq)return;friend.ty=Number(d.y)||friend.ty;friend.s=d.s|0;if(d.dead&&!friend.dead){friend.dead=true;checkRace();}});
    r.onStatus(st=>{if(st==='left'&&room===r){friend=friend||{y:H/2,ty:H/2,s:0};friend.left=true;friend.dead=true;if(state==='count'||state==='wait'){state='dead';deadAt=performance.now();}checkRace();}});
    if(r.host)hostGo();else{reset();state='wait';}
   };
   raceBtn.addEventListener('click',()=>{box.hidden=true;lobbyBox.hidden=false;raceBtn.hidden=true;soloBtn.hidden=false;api.lobby(lobbyBox,'blockade',{onStart:joined,onBack:toSolo});});
   soloBtn.addEventListener('click',toSolo);
   api.listen(document,'keydown',e=>{if(box.hidden)return;if(['Space','ArrowUp','KeyW'].includes(e.code)){e.preventDefault();flap();}});
   api.listen(canvas,'pointerdown',e=>{e.preventDefault();flap();});
   const stop=api.loop(dt=>{
    const speed=speedFor(score);
    for(const s of stars.flat()){s.x-=speed*.12*s.l*dt;if(s.x<0){s.x=W;s.y=Math.random()*H;}}
    if(state==='count'&&performance.now()>=countAt){state='play';spawn();beginRun();ship.vy=FLAP;sfx.flap();}
    if(room&&friend){friend.y+=(friend.ty-friend.y)*Math.min(1,dt*12);if(state==='play'){posT-=dt;if(posT<=0){posT=.1;room.send('pos',{y:Math.round(ship.y),s:score,dead:0,q:seq});}}}
    if(state==='play'){
     clock+=dt;ship.vy+=G*dt;ship.y+=ship.vy*dt;
     if(!pipes.length||pipes[pipes.length-1].x<W-235)spawn();
     for(const p of pipes){p.x-=speed*dt;if(p.moving){p.ph+=dt*1.6;p.gy+=Math.sin(p.ph)*40*dt;p.gy=Math.max(60,Math.min(H-60-p.gap,p.gy));}
      if(p.mine)p.my=Math.sin(clock*2+p.ph)*(p.gap/2-22);
      if(!p.passed&&p.x+p.w<ship.x){p.passed=true;score++;sfx.score();}
      if(hitRect(ship.x,ship.y,R,p.x,0,p.w,p.gy)||hitRect(ship.x,ship.y,R,p.x,p.gy+p.gap,p.w,H-p.gy-p.gap))die();
      if(p.mine){const mx=p.x+p.w/2,my=p.gy+p.gap/2+p.my;if((ship.x-mx)**2+(ship.y-my)**2<(R+10)**2)die();}}
     pipes=pipes.filter(p=>p.x>-100);
     if(ship.y>H-R||ship.y<R)die();
    }else if(state==='ready'||state==='count'||state==='wait'){ship.y=H/2+Math.sin(performance.now()/300)*10;}
    for(const p of parts){p.x+=p.vx*dt;p.y+=p.vy*dt;p.life-=dt;}parts=parts.filter(p=>p.life>0);
    // рисование
    ctx.save();if(shake>0){ctx.translate((Math.random()-.5)*shake,(Math.random()-.5)*shake);shake=Math.max(0,shake-dt*30);}
    const g=ctx.createLinearGradient(0,0,0,H);g.addColorStop(0,'#050914');g.addColorStop(1,side==='rep'?'#0d1a33':'#1d0d10');ctx.fillStyle=g;ctx.fillRect(-20,-20,W+40,H+40);
    for(const s of stars.flat()){ctx.fillStyle='rgba(255,255,255,'+(.25*s.l)+')';ctx.fillRect(s.x,s.y,s.l,s.l);}
    for(const p of pipes){drawHull(ctx,enemy,p.x,0,p.w,p.gy,true);drawHull(ctx,enemy,p.x,p.gy+p.gap,p.w,H-p.gy-p.gap,false);
     if(p.mine){const mx=p.x+p.w/2,my=p.gy+p.gap/2+p.my;ctx.fillStyle='#444';ctx.beginPath();ctx.arc(mx,my,10,0,7);ctx.fill();ctx.fillStyle=Math.sin(performance.now()/120)>0?'#ff3b3b':'#661111';ctx.beginPath();ctx.arc(mx,my,3.5,0,7);ctx.fill();
      ctx.strokeStyle='#666';ctx.lineWidth=2;for(let a=0;a<6;a++){ctx.beginPath();ctx.moveTo(mx+Math.cos(a)*10,my+Math.sin(a)*10);ctx.lineTo(mx+Math.cos(a)*15,my+Math.sin(a)*15);ctx.stroke();}}}
    for(const p of parts){ctx.globalAlpha=Math.max(0,Math.min(1,p.life*2));ctx.fillStyle=p.c;ctx.fillRect(p.x,p.y,3,3);}ctx.globalAlpha=1;
    if(room&&friend&&!friend.dead&&state!=='wait'){ctx.globalAlpha=.45;drawShip(ctx,room.peer.side,ship.x,friend.y,0,false);ctx.globalAlpha=1;ctx.fillStyle='rgba(255,255,255,.7)';ctx.font='600 11px system-ui,sans-serif';ctx.textAlign='center';ctx.fillText('ДРУГ',ship.x,friend.y-22);}
    if(state!=='dead')drawShip(ctx,side,ship.x,ship.y,Math.max(-.5,Math.min(.9,ship.vy/700)),state==='play'&&ship.vy<0);
    ctx.restore();
    if(room&&friend){ctx.textAlign='right';ctx.font='700 15px system-ui,sans-serif';ctx.fillStyle=api.SIDES[room.peer.side].color;ctx.fillText('Друг: '+friend.s+(friend.left?' (вышел)':friend.dead?' ✖':''),W-14,28);}
    ctx.fillStyle='#fff';ctx.textAlign='center';ctx.font='800 44px system-ui,sans-serif';ctx.fillText(String(score),W/2,70);
    ctx.font='600 14px system-ui,sans-serif';ctx.fillStyle='rgba(255,255,255,.7)';ctx.fillText(room?'гонка с другом':'рекорд: '+best,W/2,94);
    if(room&&state!=='play'){
     ctx.fillStyle='rgba(0,0,0,.6)';ctx.fillRect(40,H/2+40,W-80,150);ctx.fillStyle='#fff';ctx.textAlign='center';ctx.font='800 22px system-ui,sans-serif';
     if(state==='wait'){ctx.fillText('Друг готовит старт…',W/2,H/2+90);}
     else if(state==='count'){const n=Math.ceil((countAt-performance.now())/1000);ctx.font='900 64px system-ui,sans-serif';ctx.fillText(String(Math.max(1,n)),W/2,H/2+120);ctx.font='15px system-ui,sans-serif';ctx.fillText('Гонка! Летите дальше друга',W/2,H/2+160);}
     else if(state==='dead'&&!raceDone){ctx.fillText('Корабль потерян — '+score,W/2,H/2+80);ctx.font='16px system-ui,sans-serif';ctx.fillText('Друг ещё летит: '+(friend?friend.s:0)+'…',W/2,H/2+112);}
     else if(state==='dead'){const r=score>friend.s?'Вы победили!':score<friend.s?'Друг победил':'Ничья';ctx.fillText(r,W/2,H/2+80);ctx.font='16px system-ui,sans-serif';ctx.fillText('Вы: '+score+'   ·   Друг: '+friend.s,W/2,H/2+110);
      ctx.fillStyle='rgba(255,255,255,.75)';ctx.fillText(friend.left?'Друг вышел из гонки':wantAgain?'Ждём друга…':'Пробел или касание — реванш',W/2,H/2+150);}
    }else if(state!=='play'){ctx.fillStyle='rgba(0,0,0,.55)';ctx.fillRect(40,H/2+40,W-80,state==='dead'?150:96);ctx.fillStyle='#fff';ctx.font='800 22px system-ui,sans-serif';
     if(state==='ready'){ctx.fillText(side==='rep'?'ARC-170 на позиции':'Дроид-стервятник готов',W/2,H/2+78);ctx.font='15px system-ui,sans-serif';ctx.fillText('Пробел или касание — старт',W/2,H/2+108);}
     else{ctx.fillText('Корабль потерян',W/2,H/2+78);ctx.font='16px system-ui,sans-serif';ctx.fillText('Пролётов: '+score+'   ·   рекорд: '+best,W/2,H/2+108);
      ctx.fillText(Math.floor(score/10)?'+'+Math.floor(score/10)+' очк. стороне «'+api.SIDES[side].name+'»':'Очко стороне — за каждые 10 пролётов',W/2,H/2+134);ctx.fillStyle='rgba(255,255,255,.7)';ctx.fillText('Пробел или касание — ещё раз',W/2,H/2+164);}}
   });
   if(api.invite){box.hidden=true;lobbyBox.hidden=false;raceBtn.hidden=true;soloBtn.hidden=false;api.lobby(lobbyBox,'blockade',{invite:api.invite,onStart:joined,onBack:toSolo});}
   return {destroy:()=>{stop();room?.close();room=null;}};
  }});
})();
