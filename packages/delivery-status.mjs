export function ownerDeliveryEvent(event,{chatId}){
 const stage={'message.sent':'sent','message.delivered':'delivered','message.read':'read','message.failed':'failed'}[event?.event_type];
 if(!stage||typeof event.event_id!=='string')return null;
 const raw=event.data,d=event.webhook_version==='2025-01-01'?{...raw,...raw?.message}:raw;
 if((d?.chat?.id||d?.chat_id)!==chatId)return null;
 const sender=d.sender_handle||d.from_handle;
 if(d.direction!==undefined&&d.direction!=='outbound')return null;
 if(d.is_from_me===false||sender?.is_me===false)return null;
 if(d.direction!=='outbound'&&d.is_from_me!==true&&sender?.is_me!==true)return null;
 const at=d[stage+'_at']||event.created_at;
 if(typeof d.id!=='string'||!Number.isFinite(Date.parse(at)))return null;
 return {key:event.event_id,providerId:d.id,stage,at};
}
export function historyDeliveryEvent(message,{chatId}){
 if(message.chat_id!==chatId||!(message.is_from_me||message.from_handle?.is_me))return null;
 const stage=message.read_at?'read':message.delivered_at?'delivered':null;
 if(!stage||typeof message.id!=='string')return null;
 const at=message[stage+'_at'];if(!Number.isFinite(Date.parse(at)))return null;
 return {key:`history:${message.id}:${stage}:${at}`,providerId:message.id,stage,at};
}
export async function recordDelivery(db,owner,event){
 return db.transaction(async tx=>{
  const inserted=await tx.query('INSERT INTO delivery_events VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING event_key',[owner,event.key,event.providerId,event.stage,event.at]);
  if(!inserted.rows.length)return {duplicate:true};
  await tx.query("INSERT INTO message_delivery(owner_id,provider_id,stage) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",[owner,event.providerId,event.stage]);
  const current=(await tx.query('SELECT * FROM message_delivery WHERE owner_id=$1 AND provider_id=$2 FOR UPDATE',[owner,event.providerId])).rows[0];
  const rank={sent:0,failed:1,delivered:2,read:3};
  const stage=rank[event.stage]>rank[current.stage]?event.stage:current.stage;
  // Retain failures separately even when a later receipt proves delivery.
  const field={sent:'sent_at',delivered:'delivered_at',read:'read_at',failed:'failed_at'}[event.stage];
  await tx.query(`UPDATE message_delivery SET stage=$3,${field}=CASE WHEN ${field} IS NULL OR ${field}>$4::timestamptz THEN $4::timestamptz ELSE ${field} END WHERE owner_id=$1 AND provider_id=$2`,[owner,event.providerId,stage,event.at]);
  return {saved:true,stage};
 });
}
