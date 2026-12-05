/* Access roles are server-owned. Profile.role remains a cosmetic public status. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.VocAccess=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const labels={owner:'Главный редактор · Владелец',deputy:'Помощник главного редактора',editor:'Редактор',moderator:'Модератор',member:'Участник',legacy_admin:'Администратор · требуется настройка ролей'};
  const ranks={owner:100,deputy:80,editor:40,moderator:20,member:0,legacy_admin:100};
  function role(user){return user&&typeof user.accessRole==='string'?(Object.hasOwn(labels,user.accessRole)&&user.accessRole!=='legacy_admin'?user.accessRole:'member'):user?.isAdmin?'legacy_admin':'member';}
  function permissions(user){const r=role(user);return {role:r,label:labels[r],rank:ranks[r],edit:['owner','deputy','editor','legacy_admin'].includes(r),settings:['owner','deputy','legacy_admin'].includes(r),manageRoles:['owner','deputy','legacy_admin'].includes(r),moderate:['owner','deputy','moderator','legacy_admin'].includes(r),owner:['owner','legacy_admin'].includes(r)};}
  function assignable(actor,target){const a=permissions(actor),t=permissions(target);if(!a.manageRoles||t.role==='owner'||t.role==='legacy_admin'||actor?.key===target?.key)return [];if(a.role==='deputy'&&t.role==='deputy')return [];return a.owner?['member','moderator','editor','deputy']:['member','moderator','editor'];}
  return {labels,role,permissions,assignable};
});
