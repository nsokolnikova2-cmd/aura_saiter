/* «Сабакк» — упрощённый кореллианский сабакк против дроида-крупье или с другом по сети.
   Цель — сумма карт как можно ближе к нулю (ровно 0 — «Сабакк!»). 3 раунда в раздаче: действие с картами, ставка,
   бросок костей (дубль — «Шифт»: все карты на руках заменяются). 5 раздач или пока у кого-то не кончатся фишки. */
(function(){
 'use strict';
 const C=window.VocCantina;if(!C)return;
 const START=100,ANTE=5,BET=10,ROUNDS=3,HANDS=5,MAX_CARDS=5;
 const sum=h=>h.reduce((a,c)=>a+c.v,0);
 function deck(){const d=[];let id=0;for(const suit of ['◆','▲'])for(let v=1;v<=10;v++){d.push({id:id++,v,suit});d.push({id:id++,v:-v,suit});}d.push({id:id++,v:0,suit:'✦'},{id:id++,v:0,suit:'✦'});return d;}
 // >0 — рука a сильнее, <0 — b сильнее, 0 — ничья.
 function compare(a,b){
  const sa=sum(a),sb=sum(b);
  if(Math.abs(sa)!==Math.abs(sb))return Math.abs(sb)-Math.abs(sa);
  if(sa!==sb)return sa>sb?1:-1;
  if(a.length!==b.length)return b.length-a.length;
  return 0;
 }
 const label=h=>{const s=sum(h);if(s===0&&h.length===2&&h.every(c=>c.v===0))return 'Чистый сабакк!';return s===0?'Сабакк!':'сумма '+(s>0?'+':'')+s+'.';};
 // Ход дроида с картами.
 function botCards(hand){
  const s=sum(hand);if(Math.abs(s)<=1)return {act:'stand'};
  let best=null;for(const c of hand){const r=Math.abs(s-c.v);if(!best||r<best.r)best={c,r};}
  if(best&&best.r<Math.abs(s)&&hand.length>2&&best.r<=2)return {act:'discard',card:best.c};
  if(Math.abs(s)>=3){if(hand.length<MAX_CARDS)return {act:'draw'};const worst=hand.slice().sort((x,y)=>Math.sign(s)*(y.v-x.v))[0];return {act:'replace',card:worst};}
  return {act:'stand'};
 }
 const botRaise=hand=>{const s=Math.abs(sum(hand));return s<=1?Math.random()<.75:s<=3?Math.random()<.25:Math.random()<.08;};
 const botCall=hand=>{const s=Math.abs(sum(hand));return s<=4||Math.random()<.3;};
 const cap=t=>t.charAt(0).toUpperCase()+t.slice(1);
 C.sabaccLogic={deck,sum,compare,label,botCards};

 C.register({id:'sabacc',icon:'🂠',title:'Сабакк',desc:'Карточная игра кантин: соберите сумму как можно ближе к нулю. Против дроида-крупье или с другом по сети.',modes:'дроид-крупье · с другом по сети',
  mount(host,api){
   const {side,other,sfx,$}=api;
   const wrap=$('div',{class:'sabacc'});host.append(wrap);
   const timers=new Set();const later=(fn,ms)=>{const id=setTimeout(()=>{timers.delete(id);fn();},ms*(C.timeScale||1));timers.add(id);};
   const clearTimers=()=>{for(const id of timers)clearTimeout(id);timers.clear();};
   let room=null,G=null,view=null,selected=null,seenLog=0,seenOver=false,sides=[side,other],wantNext=false;
   const leaveRoom=()=>{room?.close();room=null;};
   const guest=()=>Boolean(room&&!room.host);
   const vsBot=()=>!room;
   // ---------- движок (ведёт хозяин комнаты или игра против дроида) ----------
   function newMatch(){G={chips:[START,START],handNo:0,logId:0,log:[]};newHand();}
   function draw(){if(!G.pile.length)G.pile=deck().filter(c=>!G.hands.flat().some(h=>h.id===c.id)).sort(()=>Math.random()-.5);return G.pile.pop();}
   function say(p,you,oth,fx){G.log.push({id:++G.logId,p,you,oth:oth||you,fx:fx||''});if(G.log.length>8)G.log.shift();}
   function newHand(){
    G.handNo++;G.pile=deck().sort(()=>Math.random()-.5);G.hands=[[],[]];G.reveal=false;G.dice=null;
    const ante=[Math.min(ANTE,G.chips[0]),Math.min(ANTE,G.chips[1])];G.chips=G.chips.map((c,i)=>c-ante[i]);G.pot=ante[0]+ante[1];
    for(let k=0;k<2;k++)for(const h of G.hands)h.push(draw());
    G.round=1;G.phase='card';G.turn=0;G.pending=0;
    say(-1,'Раздача '+G.handNo+' из '+HANDS+'. Ставка за вход — '+ANTE+'.',null,'card');commit();
   }
   const stake=()=>Math.min(BET,G.chips[0],G.chips[1]);
   function apply(p,a,cardId){
    if(!G)return;
    if(a==='next'&&G.phase==='handover'){newHand();return;}
    if(a==='new'&&G.phase==='over'){newMatch();return;}
    if(G.turn!==p)return;
    const h=G.hands[p];
    if(G.phase==='card'){
     const idx=h.findIndex(c=>c.id===cardId);
     if(a==='draw'){if(h.length>=MAX_CARDS)return;h.push(draw());say(p,'Вы взяли карту.','{N} берёт карту.','card');}
     else if(a==='replace'){if(idx<0)return;h.splice(idx,1,draw());say(p,'Вы заменили карту.','{N} меняет карту.','card');}
     else if(a==='discard'){if(idx<0||h.length<=1)return;h.splice(idx,1);say(p,'Вы сбросили карту.','{N} сбрасывает карту.','card');}
     else if(a==='stand')say(p,'Вы оставили карты.','{N} оставляет карты.');
     else return;
     if(p===0)G.turn=1;else{G.phase='bet';G.turn=0;}
    }else if(G.phase==='bet'){
     if(a==='fold')return fold(p);
     if(a==='raise'&&stake()>0){const st=stake();G.chips[p]-=st;G.pot+=st;G.pending=st;say(p,'Вы ставите '+st+'.','{N} ставит '+st+'.','chip');G.phase='call';G.turn=1-p;}
     else if(a==='check'){say(p,'Вы: чек.','{N}: чек.');if(p===0)G.turn=1;else return endRound();}
     else return;
    }else if(G.phase==='call'){
     if(a==='fold')return fold(p);
     if(a!=='call')return;
     const st=Math.min(G.pending,G.chips[p]);G.chips[p]-=st;G.pot+=st;say(p,'Вы отвечаете.','{N} отвечает.','chip');return endRound();
    }else return;
    commit();
   }
   function endRound(){
    G.phase='dice';G.turn=-1;say(-1,'Бросок костей…',null,'dice');commit();
    later(()=>{G.dice=[1+Math.floor(Math.random()*6),1+Math.floor(Math.random()*6)];
     if(G.dice[0]===G.dice[1]){G.pile=deck().sort(()=>Math.random()-.5);G.hands=G.hands.map(h=>h.map(()=>null));G.hands=G.hands.map(h=>h.map(()=>draw()));say(-1,'Кости: '+G.dice.join(' и ')+' — ШИФТ! Все карты заменены.',null,'force');}
     else say(-1,'Кости: '+G.dice.join(' и ')+'.');
     if(G.round>=ROUNDS){commit();later(showdown,900);}else{G.round++;G.phase='card';G.turn=0;commit();}
    },800);
   }
   function showdown(){
    G.reveal=true;const r=compare(G.hands[0],G.hands[1]);
    say(-2,'',null);G.log[G.log.length-1].show=[label(G.hands[0]),label(G.hands[1])];
    if(r>0)win(0);else if(r<0)win(1);else{G.chips[0]+=Math.floor(G.pot/2);G.chips[1]+=G.pot-Math.floor(G.pot/2);G.pot=0;say(-1,'Ничья — банк делится.');afterHand();}
   }
   function fold(p){say(p,'Вы сдаётесь.','{N} сдаётся.');win(1-p);}
   function win(i){say(i,'Вы забираете банк: '+G.pot+'.','{N} забирает банк: '+G.pot+'.','chip');G.chips[i]+=G.pot;G.pot=0;afterHand();}
   function afterHand(){
    G.phase='handover';G.turn=-1;G.reveal=true;
    if(G.chips[0]<=0||G.chips[1]<=0||G.handNo>=HANDS){G.phase='over';G.winner=G.chips[0]===G.chips[1]?-1:G.chips[0]>G.chips[1]?0:1;}
    commit();
   }
   function botMove(){
    if(!G||!vsBot()||G.turn!==1)return;const h=G.hands[1];
    if(G.phase==='card'){const b=botCards(h);apply(1,b.act,b.card&&b.card.id);}
    else if(G.phase==='bet')apply(1,stake()>0&&botRaise(h)?'raise':'check');
    else if(G.phase==='call')apply(1,botCall(h)?'call':'fold');
   }
   // Что видит игрок v: свои карты, а карты соперника — только при вскрытии.
   function viewFor(v){
    const o=1-v;
    return {me:v,chips:G.chips,handNo:G.handNo,pot:G.pot,round:G.round,phase:G.phase,turn:G.turn,dice:G.dice,reveal:G.reveal,stake:stake(),pending:G.pending,winner:G.winner,
     my:G.hands[v],opp:G.reveal?G.hands[o]:G.hands[o].length,log:G.log};
   }
   function commit(){
    if(room&&room.host)room.send('st',viewFor(1));
    show(viewFor(0));
    if(vsBot()&&G.turn===1&&['card','bet','call'].includes(G.phase))later(botMove,700);
   }
   // ---------- действия игрока ----------
   function act(a,cardId){
    sfx.click();selected=null;
    if(guest()){room.send('act',{a,card:cardId});if(a==='next'||a==='new'){wantNext=true;show(view);}return;}
    apply(0,a,cardId);
   }
   // ---------- отрисовка ----------
   const oppName=()=>vsBot()?'Крупье':'Друг';
   const lineFor=(e,v)=>e.show?'Вскрытие. '+(v===0?'У вас: '+e.show[0]+' У соперника: '+e.show[1]:'У вас: '+e.show[1]+' У соперника: '+e.show[0]).replace('соперника',vsBot()?'крупье':'друга'):e.p===-1||e.p===v?e.you:e.oth.replace('{N}',oppName());
   function card(c,hidden,selectable){
    if(hidden||!c)return $('div',{class:'card back'},$('span',{},'✦'));
    const cls='card '+(c.v>0?'pos':c.v<0?'neg':'syl')+(selected===c.id?' sel':'');
    const node=$('div',{class:cls,role:selectable?'button':null,tabindex:selectable?'0':null,'aria-pressed':selectable?String(selected===c.id):null},
     $('b',{},c.v>0?'+'+c.v:String(c.v)),$('span',{},c.v===0?'силоп':c.suit));
    if(selectable){const pickIt=()=>{selected=selected===c.id?null:c.id;sfx.click();show(view);};node.addEventListener('click',pickIt);node.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pickIt();}});}
    return node;
   }
   function show(v){
    view=v;if(!v)return;const me=v.me,o=1-me;
    for(const e of v.log)if(e.id>seenLog){seenLog=e.id;if(e.fx&&sfx[e.fx])sfx[e.fx]();}
    if(v.phase!=='over')seenOver=false;
    else if(!seenOver){seenOver=true;
     if(v.winner===me){sfx.win();api.award(sides[me],3,'победа в сабакк');}
     else if(v.winner===o){sfx.lose();if(vsBot())api.award(other,1,'сабакк');else api.award(sides[o],3,'победа в сабакк');}}
    if(v.phase!=='handover'&&v.phase!=='over')wantNext=false;
    if(selected!=null&&!v.my.some(c=>c&&c.id===selected))selected=null;
    const myTurn=v.turn===me,h=v.my;
    const btn=(text,fn,on=true,cls='btn')=>$('button',{type:'button',class:cls,disabled:!on,onclick:fn},text);
    const waitOpp=$('span',{class:'wait'},vsBot()?'Крупье думает…':'Ход друга…');
    const actions=v.phase==='card'?(myTurn?[btn('Взять карту',()=>act('draw'),h.length<MAX_CARDS),btn('Заменить выбранную',()=>act('replace',selected),selected!=null),btn('Сбросить выбранную',()=>act('discard',selected),selected!=null&&h.length>1),btn('Оставить',()=>act('stand'),true,'btn ghost')]:[waitOpp])
     :v.phase==='bet'?(myTurn?[btn('Чек',()=>act('check'),true,'btn ghost'),btn('Ставка +'+v.stake,()=>act('raise'),v.stake>0),btn('Сдаться',()=>act('fold'),true,'btn warn')]:[waitOpp])
     :v.phase==='call'?(myTurn?[$('span',{class:'wait'},(vsBot()?'Крупье':'Друг')+' поставил '+v.pending+'.'),btn('Ответить',()=>act('call')),btn('Сдаться',()=>act('fold'),true,'btn warn')]:[waitOpp])
     :v.phase==='handover'?[wantNext?$('span',{class:'wait'},'Ждём друга…'):btn('Следующая раздача',()=>act('next'))]
     :v.phase==='over'?[wantNext?$('span',{class:'wait'},'Ждём друга…'):btn('Новая партия',()=>act('new')),btn('Сменить режим',chooseMode,true,'btn ghost')]:[$('span',{class:'wait'},'…')];
    const oppCards=Array.isArray(v.opp)?v.opp.map(c=>card(c,false,false)):Array.from({length:v.opp},()=>card(null,true,false));
    const result=v.phase==='over'?$('p',{class:'sb-result'},v.winner===me?'Партия ваша! '+v.chips[me]+' : '+v.chips[o]:v.winner===o?(vsBot()?'Крупье выиграл партию. ':'Друг выиграл партию. ')+v.chips[me]+' : '+v.chips[o]:'Партия вничью.'):null;
    wrap.replaceChildren(
     $('div',{class:'sb-row'+(v.turn===o?' turn':'')},$('span',{class:'sb-name'},(vsBot()?'Дроид-крупье':'Друг · '+api.SIDES[sides[o]].name)+' · фишки: '+v.chips[o]),$('div',{class:'hand'},oppCards),Array.isArray(v.opp)?$('span',{class:'sb-sum'},cap(label(v.opp))):null),
     $('div',{class:'sb-mid'},$('div',{class:'pot'},'БАНК ',$('b',{},String(v.pot))),$('div',{class:'sb-round'},'Раздача '+v.handNo+'/'+HANDS+' · раунд '+v.round+'/'+ROUNDS),
      $('div',{class:'dice'+(v.phase==='dice'?' rolling':'')},v.dice?v.dice.map(d=>$('span',{},'⚀⚁⚂⚃⚄⚅'[d-1])):[$('span',{},'⚀'),$('span',{},'⚀')]),
      $('div',{class:'sb-log',role:'status','aria-live':'polite'},v.log.slice(-6).map(e=>$('p',{},lineFor(e,me))))),
     $('div',{class:'sb-row me'+(myTurn?' turn':'')},$('span',{class:'sb-name'},'Вы · '+api.SIDES[sides[me]].name+' · фишки: '+v.chips[me]),$('div',{class:'hand'},h.map(c=>card(c,false,myTurn&&v.phase==='card'))),$('span',{class:'sb-sum'},cap(label(h)))),
     result,$('div',{class:'acts-row'},actions),
     $('details',{class:'rules'},$('summary',{},'Правила'),$('ul',{},
      $('li',{},'Карты от −10 до +10 и два силопа (0). Цель — сумма как можно ближе к нулю; ровно 0 — «Сабакк!».'),
      $('li',{},'В каждом из 3 раундов по очереди: возьмите карту, замените или сбросьте выбранную (нажмите на карту), либо оставьте как есть. Потом — ставка: чек, ставка или «Сдаться».'),
      $('li',{},'После раунда бросают кости: дубль — «Шифт», все карты на руках заменяются случайными.'),
      $('li',{},'При равенстве побеждает положительная сумма, затем — меньше карт. 5 раздач, начальные фишки — '+START+'.'))));
   }
   // ---------- режимы ----------
   function begin(){clearTimers();seenLog=0;seenOver=false;selected=null;wantNext=false;sides=room?(room.host?[side,room.peer.side]:[room.peer.side,side]):[side,other];
    if(guest()){G=null;view=null;wrap.replaceChildren($('p',{class:'state'},'Друг раздаёт карты…'));}else newMatch();}
   const joined=r=>{room=r;
    r.on('st',d=>{if(room===r&&guest()&&d&&Array.isArray(d.my))show(d);});
    r.on('act',d=>{if(room===r&&r.host&&d)apply(1,String(d.a),d.card);});
    r.onStatus(st=>{if(st==='left'&&room===r){clearTimers();if(G)G.turn=-1;wrap.replaceChildren($('p',{class:'state'},'Друг отключился — партия прервана.'),$('div',{class:'acts-row'},$('button',{type:'button',class:'btn',onclick:chooseMode},'Сменить режим')));}});
    begin();};
   function chooseMode(){
    clearTimers();leaveRoom();G=null;
    wrap.replaceChildren($('div',{class:'mode-pick'},$('p',{},'Как играем?'),
     $('button',{type:'button',class:'btn',onclick:()=>begin()},'🤖 Против дроида-крупье'),
     $('button',{type:'button',class:'btn',onclick:()=>api.lobby(wrap,'sabacc',{onStart:joined,onBack:chooseMode})},'🌐 С другом по сети')),
     $('p',{class:'hint'},'Вдвоём на одном устройстве в сабакк не сыграть — карты соперника должны оставаться тайной. Позовите друга по сети.'));
   }
   if(api.invite)api.lobby(wrap,'sabacc',{invite:api.invite,onStart:joined,onBack:chooseMode});else chooseMode();
   return {destroy:()=>{clearTimers();leaveRoom();}};
  }});
})();
