export function ownerTextEvent(event,{chatId,phone}){
 if(event?.event_type!=='message.received'||typeof event.event_id!=='string')return null;
 const raw=event.data;
 const d=event.webhook_version==='2025-01-01'?{...raw,id:raw?.message?.id,parts:raw?.message?.parts,sent_at:raw?.message?.sent_at}:raw;
 const sender=d?.sender_handle||d?.from_handle;
 if((d?.chat?.id||d?.chat_id)!==chatId||sender?.handle!==phone||sender.is_me!==false||d.is_from_me===true)return null;
 if(d.direction!==undefined&&d.direction!=='inbound')return null;
 if(typeof d.id!=='string'||!Array.isArray(d.parts))return null;
 const text=d.parts.filter(p=>p?.type==='text'&&typeof p.value==='string').map(p=>p.value).join('\n');
 if(!text||text.length>20000)return null;
 const at=d.sent_at||event.created_at;if(!Number.isFinite(Date.parse(at)))return null;
 return {key:'linq:'+d.id,text,createdAt:at};
}

// History is fetched through the authenticated official CLI, then subjected to
// the same destination, sender, type, length and timestamp checks as the relay.
export function ownerHistoryEvent(message,config){
 if(!message||typeof message!=='object'||message.is_from_me===true||message.from_handle?.is_me===true||message.chat_id!==config.chatId||message.from_handle?.handle!==config.phone)return null;
 const event={event_type:'message.received',event_id:'history:'+message.id,created_at:message.created_at,data:{id:message.id,chat_id:message.chat_id,sender_handle:{handle:message.from_handle.handle,is_me:false},parts:message.parts,sent_at:message.created_at,direction:message.direction}};
 return ownerTextEvent(event,config)?event:null;
}
