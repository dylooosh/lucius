import {randomUUID,createHash} from 'node:crypto';
const signature=bubbles=>createHash('sha256').update(JSON.stringify(bubbles)).digest('hex');
export function bubbleProgress(payload){
 const bubbles=payload.bubbles,existing=payload.bubbleDelivery;
 if(!Array.isArray(bubbles)||!bubbles.length||bubbles.some(text=>typeof text!=='string'||!text.trim()))throw Error('invalid_bubble_payload');
 if(!existing)return {version:1,signature:signature(bubbles),parts:bubbles.map(()=>({state:'queued'}))};
 if(existing.version!==1||existing.signature!==signature(bubbles)||existing.parts.length!==bubbles.length||existing.parts.some(p=>!['queued','sending','sent','uncertain'].includes(p.state)||(p.state==='sent'&&(typeof p.providerId!=='string'||!p.providerId))))throw Error('invalid_bubble_checkpoint');
 let unsent=false;for(const part of existing.parts){if(part.state!=='sent')unsent=true;else if(unsent)throw Error('invalid_bubble_order');}
 return structuredClone(existing);
}
async function checkpoint(db,row,progress,{state='sending',providerId=null,message=null}={}){
 return db.transaction(async tx=>{
  const current=(await tx.query('SELECT state FROM outbox WHERE owner_id=$1 AND id=$2 FOR UPDATE',[row.owner_id,row.id])).rows[0];
  if(current?.state!=='sending')throw Error('inactive_bubble_delivery');
  await tx.query('UPDATE outbox SET payload=$3,state=$4,provider_id=$5 WHERE owner_id=$1 AND id=$2',[row.owner_id,row.id,{...row.payload,bubbleDelivery:progress},state,providerId]);
  if(message)await tx.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES($1,$2,$3,'text','outbound',$4) ON CONFLICT(owner_id,provider_key) DO NOTHING",[row.owner_id,randomUUID(),`outbound:${row.key}:bubble:${message.index}`,row.payload.bubbles[message.index]]);
 });
}
export async function deliverBubbleSequence(db,transport,row,{beforeSend=null}={}){
 const progress=bubbleProgress(row.payload);
 if(progress.parts.some(p=>['sending','uncertain'].includes(p.state)))throw Error('uncertain_bubble_delivery');
 try{
 for(let index=0;index<progress.parts.length;index++){
  const part=progress.parts[index];if(part.state==='sent')continue;
  if(beforeSend){
   const guard=await beforeSend(row).catch(()=>({allowed:false,reason:'delivery_guard_unavailable'}));
   if(!guard.allowed){
    await checkpoint(db,row,progress,{state:guard.cancel?'cancelled':'queued'});
    return {held:guard.reason||'delivery_guard'};
   }
  }
  part.state='sending';await checkpoint(db,row,progress);
  const result=await transport.send({key:`${row.key}:bubble:${index}`,channel:'text',payload:{...row.payload,bubbleDelivery:undefined,bubbles:[row.payload.bubbles[index]]}});
  if(!result?.id)throw Error('missing_delivery_identity');
  part.state='sent';part.providerId=result.id;
  await checkpoint(db,row,progress,{message:{index}});
 }
 await checkpoint(db,row,progress,{state:'sent',providerId:progress.parts.at(-1).providerId});
 return {sent:true};
 }catch(error){
  for(const part of progress.parts)if(part.state==='sending')part.state='uncertain';
  try{await checkpoint(db,row,progress,{state:'uncertain'});}catch{}
  throw error;
 }
}
export async function recoverBubbleSequences(db){
 return db.transaction(async tx=>{
  const rows=(await tx.query("SELECT * FROM outbox WHERE state='sending' AND channel='text' AND payload ? 'bubbleDelivery' FOR UPDATE")).rows;
  for(const row of rows){
   let progress;try{progress=bubbleProgress(row.payload);}catch{continue;}
   for(const part of progress.parts)if(part.state==='sending')part.state='uncertain';
   const uncertain=progress.parts.some(p=>p.state==='uncertain'),complete=progress.parts.every(p=>p.state==='sent');
   await tx.query('UPDATE outbox SET state=$3,payload=$4,provider_id=$5 WHERE owner_id=$1 AND id=$2',[row.owner_id,row.id,uncertain?'uncertain':complete?'sent':'queued',{...row.payload,bubbleDelivery:progress},complete?progress.parts.at(-1).providerId:null]);
  }
 });
}
