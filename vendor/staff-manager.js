/* Server-authorized staff directory. Never uses cosmetic profile status as a role. */
(function(root){
  'use strict';
  root.VocStaffManager=function({client,user,openModal,confirmAction=message=>confirm(message)}){
    const Access=root.VocAccess;
    let sequence=0;
    return function openStaffManager(){
      const actor=user(),permissions=Access.permissions(actor);
      if(!permissions.manageRoles&&!permissions.moderate)return;
      const identity=actor.key, invocation=++sequence;
      openModal('РЕДАКЦИЯ И УЧАСТНИКИ',`<p class="modal-hint">Роль доступа выдаёт права. «Статус» в профиле — только подпись. Помощников назначает и снимает только владелец.</p>
        <form id="staffSearchForm" class="staff-search"><label for="staffSearch">Никнейм</label><input id="staffSearch" class="voc-input" maxlength="80" placeholder="Найти участника…"><button class="ed-btn" type="submit">Найти</button></form>
        <p id="staffStatus" role="status" aria-live="polite"></p><div id="staffList" class="staff-list"></div>
        <div class="staff-pagination"><button id="staffPrev" class="ed-btn" type="button">← Назад</button><span id="staffPage"></span><button id="staffNext" class="ed-btn" type="button">Далее →</button></div>`,body=>{
          let offset=0,search='',request=0,busy=false;
          const list=body.querySelector('#staffList'),status=body.querySelector('#staffStatus');
          const previous=body.querySelector('#staffPrev'),next=body.querySelector('#staffNext');
          const active=()=>invocation===sequence&&list.isConnected&&body.contains(list)&&user()?.key===identity;
          function button(text,handler){const el=document.createElement('button');el.type='button';el.className='ed-btn';el.textContent=text;el.addEventListener('click',handler);return el;}
          function lock(value){busy=value;body.querySelectorAll('button,input,select').forEach(el=>el.disabled=value);}
          async function mutate(action){
            if(busy||!active())return;
            lock(true);status.textContent='Сохраняем в облаке…';
            try{await action();if(!active())return;await load('Изменение подтверждено облаком.');}
            catch(error){if(active()){lock(false);status.textContent=error.message;}}
          }
          async function load(notice=''){
            const token=++request;lock(true);status.textContent='Загрузка…';
            try{
              const rows=await client().staffMembers(search,offset);
              if(!active()||token!==request)return;
              if(!Array.isArray(rows))throw Error('Неверный ответ облака');
              list.replaceChildren();lock(false);
              rows.slice(0,20).forEach(member=>{
                const row=document.createElement('div');row.className='staff-row';
                const info=document.createElement('div'),name=document.createElement('strong'),role=document.createElement('small');
                name.textContent=member.username;role.textContent=(Access.labels[member.accessRole]||'Участник')+(member.banned?' · Заблокирован':'');info.append(name,role);row.append(info);
                const choices=Access.assignable(user(),member);
                if(choices.length){
                  const select=document.createElement('select');select.className='voc-input';select.setAttribute('aria-label','Роль: '+member.username);
                  choices.forEach(value=>{const option=document.createElement('option');option.value=value;option.textContent=Access.labels[value];select.append(option);});select.value=member.accessRole;
                  row.append(select,button('Сохранить роль',()=>{
                    const value=select.value;
                    if(value===member.accessRole)return;
                    if(confirmAction('Назначить «'+member.username+'»: '+Access.labels[value]+'?'))void mutate(()=>client().setAccessRole(member.key,value,member.accessRole));
                  }));
                }
                const p=Access.permissions(user());
                if(p.moderate&&member.key!==identity&&!['owner','deputy'].includes(member.accessRole)&&(p.role!=='moderator'||member.accessRole==='member')){
                  row.append(button(member.banned?'Разблокировать':'Заблокировать',()=>{
                    if(confirmAction((member.banned?'Разблокировать':'Заблокировать')+' «'+member.username+'»?'))void mutate(()=>client().moderateMember(member.key,!member.banned));
                  }));
                }
                list.append(row);
              });
              previous.disabled=offset===0;next.disabled=rows.length<=20;
              body.querySelector('#staffPage').textContent='Страница '+(offset/20+1);
              status.textContent=notice||(!rows.length?'Участники не найдены.':'Права проверяются облаком при каждом сохранении.');
            }catch(error){if(active()&&token===request){lock(false);status.textContent=error.message;}}
          }
          body.querySelector('#staffSearchForm').addEventListener('submit',event=>{event.preventDefault();if(busy)return;search=body.querySelector('#staffSearch').value.trim();offset=0;void load();});
          previous.addEventListener('click',()=>{if(busy||offset===0)return;offset-=20;void load();});
          next.addEventListener('click',()=>{if(busy)return;offset+=20;void load();});
          void load();
        });
    };
  };
})(typeof globalThis!=='undefined'?globalThis:this);
