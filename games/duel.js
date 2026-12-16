/* «Дуэль на световых мечах» — оба бойца тайно выбирают приём, затем приёмы открываются одновременно.
   Удар сверху / снизу, блок сверху / снизу, толчок Силой (после него Сила восстанавливается один раунд). */
(function(){
 'use strict';
 const C=window.VocCantina;if(!C)return;
 const ACTIONS=[
  {id:'hi',label:'Удар сверху',short:'⤒ Удар',keys:['KeyA','KeyH']},
  {id:'lo',label:'Удар снизу',short:'⤓ Удар',keys:['KeyS','KeyJ']},
  {id:'bhi',label:'Блок сверху',short:'▔ Блок',keys:['KeyD','KeyK']},
  {id:'blo',label:'Блок снизу',short:'▁ Блок',keys:['KeyF','KeyL']},
  {id:'force',label:'Толчок Силой',short:'≋ Сила',keys:['KeyG','Semicolon']}
 ];
 const HP=6,ROUND_MS=5000;
 const isAtk=a=>a==='hi'||a==='lo',isBlk=a=>a==='bhi'||a==='blo',height=a=>a==='hi'||a==='bhi'?'hi':'lo';
 // Урон [первому, второму] и описание. null — «замешкался» (не успел выбрать).
 function resolve(a,b){
  if(!a&&!b)return {dmg:[0,0],text:'Оба выжидают.'};
  if(!a)return isAtk(b)?{dmg:[2,0],text:'Первый замешкался — пропускает удар.'}:b==='force'?{dmg:[2,0],text:'Первый замешкался — отброшен Силой.'}:{dmg:[0,0],text:'Первый замешкался.'};
  if(!b){const r=resolve(null,a);return {dmg:[r.dmg[1],r.dmg[0]],text:r.text.replace('Первый','Второй')};}
  if(isAtk(a)&&isAtk(b))return a===b?{dmg:[0,0],text:'Клинки скрестились!',clash:true}:{dmg:[1,1],text:'Обмен ударами — оба задеты.'};
  if(isAtk(a)&&isBlk(b))return height(a)===height(b)?{dmg:[1,0],text:'Блок и ответный удар!',clash:true}:{dmg:[0,2],text:'Защита не там — точный удар!'};
  if(isBlk(a)&&isAtk(b)){const r=resolve(b,a);return {...r,dmg:[r.dmg[1],r.dmg[0]]};}
  if(a==='force'&&b==='force')return {dmg:[0,0],text:'Две волны Силы гасят друг друга.',force:true};
  if(a==='force')return isBlk(b)?{dmg:[0,2],text:'Толчок Силой пробивает блок!',force:true}:{dmg:[1,0],text:'Удар прерывает толчок Силой.',force:true};
  if(b==='force'){const r=resolve(b,a);return {...r,dmg:[r.dmg[1],r.dmg[0]]};}
  return {dmg:[0,0],text:'Оба в обороне.'};
 }
 C.duelLogic={resolve,ACTIONS,HP};

 function pose(ctx,x,dir,act,color,flash,t){
  ctx.save();ctx.translate(x,250);ctx.scale(dir,1);
  ctx.fillStyle=flash?'#fff':'#1d2333';ctx.strokeStyle=flash?'#fff':'#8a93a8';ctx.lineWidth=2;
  ctx.beginPath();ctx.moveTo(-22,70);ctx.lineTo(22,70);ctx.lineTo(10,-10);ctx.lineTo(-10,-10);ctx.closePath();ctx.fill();ctx.stroke(); // плащ
  ctx.beginPath();ctx.arc(0,-26,14,0,7);ctx.fill();ctx.stroke(); // голова
  const hand={idle:[18,4],hi:[26,-30],lo:[28,30],bhi:[12,-40],blo:[14,24],force:[34,-6],hit:[10,10]}[act]||[18,4];
  const ang={idle:-1.0,hi:-.25,lo:.35,bhi:-1.57*0+3.14,blo:3.14,force:-1.9,hit:-2.2}[act]??-1;
  ctx.strokeStyle='#8a93a8';ctx.lineWidth=5;ctx.beginPath();ctx.moveTo(4,-4);ctx.lineTo(hand[0],hand[1]);ctx.stroke();
  // световой меч
  const len=act==='bhi'||act==='blo'?70:78,ex=hand[0]+Math.cos(ang)*len,ey=hand[1]+Math.sin(ang)*len;
  ctx.strokeStyle='#bbb';ctx.lineWidth=5;ctx.beginPath();ctx.moveTo(hand[0],hand[1]);ctx.lineTo(hand[0]+Math.cos(ang)*10,hand[1]+Math.sin(ang)*10);ctx.stroke();
  ctx.shadowColor=color;ctx.shadowBlur=18;ctx.strokeStyle=color;ctx.lineWidth=7;ctx.beginPath();ctx.moveTo(hand[0]+Math.cos(ang)*10,hand[1]+Math.sin(ang)*10);ctx.lineTo(ex,ey);ctx.stroke();
  ctx.shadowBlur=0;ctx.strokeStyle='#fff';ctx.lineWidth=2.5;ctx.beginPath();ctx.moveTo(hand[0]+Math.cos(ang)*10,hand[1]+Math.sin(ang)*10);ctx.lineTo(ex,ey);ctx.stroke();
  if(act==='force'){ctx.strokeStyle='rgba(180,210,255,'+(0.6-t*.5)+')';ctx.lineWidth=3;for(let i=0;i<3;i++){ctx.beginPath();ctx.arc(40,-6,18+i*16+t*70,-.7,.7);ctx.stroke();}}
  ctx.restore();
 }

 C.register({id:'duel',icon:'⚔',title:'Дуэль на световых мечах',desc:'Угадайте приём соперника: удары, блоки и Сила. Против дроида, вдвоём на одном устройстве или с другом по сети.',modes:'1 на 1 · дроид · вдвоём · по сети',
  mount(host,api){
   const {side,other,sfx,$}=api,S=api.SIDES;
   let mode=null,keyRef=null,room=null,onLeft=null;
   const leaveRoom=()=>{room?.close();room=null;};
   const online=()=>{clearTimers();keyRef=null;stop?.();stop=null;leaveRoom();api.lobby(wrap,'duel',{onStart:joined,onBack:chooseMode});};
   const joined=r=>{room=r;r.onStatus(st=>{if(st==='left'&&room===r)onLeft?.();});begin('online');};
   const timers=new Set();
   const later=(fn,ms)=>{const id=setTimeout(()=>{timers.delete(id);fn();},ms*(C.timeScale||1));timers.add(id);};
   const clearTimers=()=>{for(const id of timers)clearTimeout(id);timers.clear();};
   const wrap=$('div',{class:'duel'});host.append(wrap);
   api.listen(document,'keydown',e=>keyRef?.(e));
   function chooseMode(){
    clearTimers();keyRef=null;stop?.();stop=null;leaveRoom();
    wrap.replaceChildren($('div',{class:'mode-pick'},$('p',{},'Как играем?'),
     $('button',{class:'btn',type:'button',onclick:()=>begin('bot')},'🤖 Против дроида'),
     $('button',{class:'btn',type:'button',onclick:()=>begin('local')},'👥 Вдвоём на одном устройстве'),
     $('button',{class:'btn',type:'button',onclick:online},'🌐 С другом по сети')),
     $('div',{class:'rules'},$('b',{},'Правила'),$('ul',{},
      $('li',{},'Оба тайно выбирают приём, потом приёмы открываются одновременно.'),
      $('li',{},'Удар против блока на той же высоте — блок и ответный удар (−1 атакующему). Блок не на той высоте — точный удар (−2).'),
      $('li',{},'Удары на разной высоте — оба задеты (−1 каждому). На одной — клинки скрестились.'),
      $('li',{},'Толчок Силой пробивает любой блок (−2), но удар его прерывает (−1 толкнувшему). После Силы один раунд её нельзя использовать.'),
      $('li',{},'На выбор 5 секунд. Не успели — «замешкались» и пропускаете удар.'),
      $('li',{},'Вдвоём: Игрок 1 — клавиши A S D F G, Игрок 2 — H J K L Ж (;), или кнопки на экране.'),
      $('li',{},'С другом по сети: каждый со своего устройства, клавиши A S D F G или кнопки. Создайте комнату и отправьте другу ссылку.'))));
   }
   let hp,cd,pick,phase,timerEnd,result,revealAt,history,stop=null,anim={acts:['idle','idle'],flash:[0,0],t:0},roundNo;
   // В сетевой игре слева всегда хозяин комнаты (боец 0), справа гость (боец 1).
   const meIdx=()=>mode==='online'&&room&&!room.host?1:0;
   const guest=()=>mode==='online'&&room&&!room.host;
   const sides=()=>mode==='online'&&room?(room.host?[side,room.peer.side]:[room.peer.side,side]):[side,other];
   function begin(m,firstRound){
    clearTimers();mode=m;hp=[HP,HP];cd=[0,0];history=[];roundNo=0;phase='wait';pick=[null,null];
    const names=mode==='bot'?['Вы','Дроид-дуэлянт']:mode==='online'?(meIdx()===0?['Вы','Друг']:['Друг','Вы']):['Игрок 1','Игрок 2'];
    const stage=$('div',{class:'stage-box'}),log=$('p',{class:'duel-log',role:'status','aria-live':'polite'},'Выберите приём.');
    const panel=i=>$('div',{class:'duel-panel p'+i},$('div',{class:'dp-name'},names[i]+' · '+S[sides()[i]].name),$('div',{class:'hp'}),$('div',{class:'dp-state'}),
     $('div',{class:'dp-btns'},(mode==='bot'&&i===1)||(mode==='online'&&i!==meIdx())?[]:ACTIONS.map(a=>{const k=a.keys[mode==='online'?0:i];return $('button',{type:'button',class:'act','data-act':a.id,'data-p':String(i),title:a.label+' ('+k.replace('Key','').replace('Semicolon',';')+')',onclick:()=>choose(i,a.id)},a.short);})));
    const panels=[panel(0),panel(1)];
    wrap.replaceChildren($('div',{class:'duel-top'},panels[0],$('div',{class:'duel-timer'}),panels[1]),stage,log);
    const {ctx}=api.makeCanvas(stage,720,380);
    const render=()=>{
     panels.forEach((p,i)=>{p.querySelector('.hp').replaceChildren(...Array.from({length:HP},(_,k)=>$('i',{class:k<hp[i]?'on':''})));
      p.querySelector('.dp-state').textContent=phase==='choose'?(pick[i]?'✓ приём выбран':'выбирает…'):phase==='wait'?'готовится…':'';
      p.querySelectorAll('.act').forEach(b=>{b.disabled=phase!=='choose'||Boolean(pick[i])||(b.dataset.act==='force'&&cd[i]>0);});});
    };
    function newRound(n,ms){
     if(guest()){roundNo=n;}else roundNo++;
     pick=[null,null];phase='choose';timerEnd=performance.now()+(ms??ROUND_MS);anim.acts=['idle','idle'];
     if(mode==='bot')later(()=>{if(phase==='choose')choose(1,botPick());},600+Math.random()*1800);
     if(mode==='online'&&room.host)room.send('round',{n:roundNo,ms:ROUND_MS,hp,cd});
     log.textContent='Раунд '+roundNo+'. Выберите приём.';render();}
    function botPick(){
     const avail=ACTIONS.map(a=>a.id).filter(a=>!(a==='force'&&cd[1]>0));
     if(history.length>=2&&Math.random()<.55){ // подстраивается под любимый приём игрока
      const counts={};for(const h of history.slice(-6))counts[h]=(counts[h]||0)+1;const fav=Object.entries(counts).sort((x,y)=>y[1]-x[1])[0][0];
      const counter={hi:'bhi',lo:'blo',bhi:'force',blo:'force',force:Math.random()<.5?'hi':'lo'}[fav];if(avail.includes(counter))return counter;}
     return avail[Math.floor(Math.random()*avail.length)];
    }
    function choose(i,act,remote){
     if(phase!=='choose'||pick[i])return;if(act==='force'&&cd[i]>0)return;if(!ACTIONS.some(a=>a.id===act))return;
     if(mode==='online'&&!remote&&i!==meIdx())return;
     pick[i]=act;if(!remote)sfx.click();render();
     if(guest()){room.send('pick',{act});return;}
     if(mode==='online')room.send('picked',{i});
     if(pick[0]&&pick[1])reveal();
    }
    function reveal(given){
     if(guest()&&!given)return;
     phase='reveal';revealAt=performance.now();
     if(given){pick=given.pick;result=given.result;}else{result=resolve(pick[0],pick[1]);if(mode==='online')room.send('reveal',{pick,result});}
     if(pick[0])history.push(pick[0]);
     anim.acts=[pick[0]||'idle',pick[1]||'idle'];
     result.force?sfx.force():result.clash?sfx.clash():sfx.swing();
     later(()=>{
      hp=hp.map((h,i)=>Math.max(0,h-result.dmg[i]));anim.flash=result.dmg.map(d=>d?1:0);if(result.dmg.some(Boolean))sfx.hit();
      cd=cd.map((c,i)=>pick[i]==='force'?2:Math.max(0,c-1));
      const name=k=>ACTIONS.find(a=>a.id===k)?.label||'замешкался';
      log.textContent=names[0]+': '+name(pick[0])+' · '+names[1]+': '+name(pick[1])+' — '+result.text.replace('Первый',names[0]).replace('Второй',names[1]);
      render();
      if(hp[0]===0||hp[1]===0){phase='over';later(finish,900);}else if(!guest())later(()=>newRound(),1700);
     },420);
     render();
    }
    function finish(){
     if(wrap.querySelector('.duel-end'))return;
     const draw=hp[0]===0&&hp[1]===0,win=hp[1]===0&&!draw?0:hp[0]===0&&!draw?1:-1;
     if(win===meIdx()||(mode==='local'&&win===1))sfx.win();else sfx.lose();
     if(win>=0)api.award(sides()[win],3,'победа в дуэли');else if(mode==='bot')api.award(other,1,'дуэль');
     const youWon=names[win]==='Вы';
     log.textContent=draw?'Ничья — оба повержены!':youWon?'Вы победили!':names[win]+' победил!';
     const again=$('button',{class:'btn',type:'button',onclick:()=>{if(guest()){room.send('again');again.disabled=true;again.textContent='Ждём друга…';}else begin(mode);}},'Ещё дуэль');
     wrap.append($('div',{class:'acts-row duel-end'},again,$('button',{class:'btn ghost',type:'button',onclick:chooseMode},'Сменить режим')));
     render();
    }
    if(mode==='online'){
     room.on('pick',d=>{if(room.host&&d)choose(1,d.act,true);});
     room.on('picked',d=>{if(guest()&&d&&phase==='choose'&&!pick[d.i]){pick[d.i]='?';render();}});
     room.on('round',d=>{if(!guest()||!d)return;if(d.n===1&&roundNo>0){begin('online',d);return;}clearTimers();hp=d.hp;cd=d.cd;newRound(d.n,d.ms);});
     room.on('reveal',d=>{if(guest()&&d&&phase==='choose')reveal(d);});
     room.on('again',()=>{if(room.host&&phase==='over')begin('online');});
     onLeft=()=>{if(mode!=='online')return;clearTimers();phase='over';log.textContent='Друг отключился. Дуэль прервана.';render();
      if(!wrap.querySelector('.duel-end'))wrap.append($('div',{class:'acts-row duel-end'},$('button',{class:'btn',type:'button',onclick:chooseMode},'Сменить режим')));};
    }
    keyRef=e=>{if(phase!=='choose')return;for(const a of ACTIONS){if(a.keys[0]===e.code){choose(meIdx(),a.id);e.preventDefault();}if(mode==='local'&&a.keys[1]===e.code){choose(1,a.id);e.preventDefault();}}};
    stop?.();
    const timerNode=wrap.querySelector('.duel-timer');
    stop=api.loop(dt=>{
     if(phase==='choose'){const left=Math.max(0,timerEnd-performance.now());timerNode.textContent=(left/1000).toFixed(1);if(left<=0&&!guest()){if(pick[1]==='?')pick[1]=null;reveal();}}else timerNode.textContent='';
     anim.flash=anim.flash.map(f=>Math.max(0,f-dt*3));anim.t=phase==='reveal'||phase==='over'?Math.min(1,(performance.now()-revealAt)/700):0;
     if(!ctx)return;
     const g=ctx.createLinearGradient(0,0,0,380);g.addColorStop(0,'#0a0f1f');g.addColorStop(1,'#1a1020');ctx.fillStyle=g;ctx.fillRect(0,0,720,380);
     ctx.fillStyle='#262c3d';ctx.fillRect(0,320,720,60);ctx.strokeStyle='rgba(255,255,255,.06)';for(let x=0;x<720;x+=40){ctx.beginPath();ctx.moveTo(x,320);ctx.lineTo(x-80,380);ctx.stroke();}
     const close=phase==='reveal'||phase==='over'?Math.sin(Math.min(1,anim.t*2)*Math.PI/2)*60:0;
     const showActs=phase==='choose'?['idle','idle']:anim.acts;
     pose(ctx,220+close,1,showActs[0],S[sides()[0]].saber,anim.flash[0]>.5,anim.t);
     pose(ctx,500-close,-1,showActs[1],S[sides()[1]].saber,anim.flash[1]>.5,anim.t);
     if(phase==='choose'||phase==='wait'){ctx.fillStyle='rgba(255,255,255,.75)';ctx.font='600 16px system-ui,sans-serif';ctx.textAlign='center';ctx.fillText(phase==='wait'?'Соединение с другом…':'Выбирайте приём…',360,60);}
    });
    if(guest()){render();if(firstRound){hp=firstRound.hp;cd=firstRound.cd;newRound(firstRound.n,firstRound.ms);}}else newRound();
   }
   if(api.invite)api.lobby(wrap,'duel',{invite:api.invite,onStart:joined,onBack:chooseMode});else chooseMode();
   return {destroy:()=>{clearTimers();stop?.();leaveRoom();}};
  }});
})();
