/* Bound SDK input before validation: prevents collection/depth issue amplification.
   Only needed for the current Activity's small READY/control messages. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.VocDiscordMessageGuard=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  return function boundedMessage(value){
    const stack=[[value,0]],seen=new Set();let nodes=0,characters=0;
    while(stack.length){
      const [item,depth]=stack.pop();
      if(++nodes>4096||depth>24)return false;
      if(typeof item==='string'){characters+=item.length;if(characters>65536)return false;}
      else if(item!==null&&typeof item==='object'){
        if(seen.has(item))return false;seen.add(item);
        if(Array.isArray(item)){
          if(item.length>2048||item.length+nodes>4096)return false;
          for(const child of item)stack.push([child,depth+1]);
        }else{
          if(Object.getPrototypeOf(item)!==Object.prototype&&Object.getPrototypeOf(item)!==null)return false;
          const keys=Object.keys(item);if(keys.length>256||keys.length+nodes>4096)return false;
          for(const key of keys){characters+=key.length;if(characters>65536)return false;stack.push([item[key],depth+1]);}
        }
      }else if(!['number','boolean','undefined'].includes(typeof item)&&item!==null)return false;
    }
    return true;
  };
});
