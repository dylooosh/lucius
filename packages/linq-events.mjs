export function ownerTextEvent(event,{chatId,phone}){
 if(event?.event_type!=='message.received'||typeof event.event_id!=='string')return null;
 const raw=event.data;
 const d=event.webhook_version==='2025-01-01'?{...raw,id:raw?.message?.id,parts:raw?.message?.parts,sent_at:raw?.message?.sent_at}:raw;
 const sender=d?.sender_handle||d?.from_handle;
 if((d?.chat?.id||d?.chat_id)!==chatId||sender?.handle!==phone||sender.is_me!==false||d.is_from_me===true)return null;
 if(d.direction!==undefined&&d.direction!=='inbound')return null;
 if(typeof d.id!=='string'||!Array.isArray(d.parts))return null;
 const text=d.parts.filter(p=>p.type==='text'&&typeof p.value==='string').map(p=>p.value).join('\n');
 if(!text||text.length>20000)return null;
 const at=d.sent_at||event.created_at;if(!Number.isFinite(Date.parse(at)))return null;
 return {key:'linq:'+d.id,text,createdAt:at};
}
