import {randomUUID} from 'node:crypto';
import {deliverBubbleSequence,recoverBubbleSequences} from './bubble-delivery.mjs';
// An uncertain provider outcome is held for reconciliation, never blindly retried.
export async function deliverOne(db, transport, { enabled = false, channels=['text'], key=null, keyPatterns=null, beforeSend=null } = {}) {
  if (!enabled) return {disabled:true};
  const row=await db.transaction(async tx=>{
    const found=(await tx.query("SELECT * FROM outbox WHERE state='queued' AND channel=ANY($1::text[]) AND ($2::text IS NULL OR key=$2) AND ($3::text[] IS NULL OR key LIKE ANY($3::text[])) ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1",[channels,key,keyPatterns])).rows[0];
    if (!found) return null;
    await tx.query("UPDATE outbox SET state='sending' WHERE owner_id=$1 AND id=$2",[found.owner_id,found.id]);
    return found;
  });
  if (!row) return {empty:true};
  try {
    if(row.channel==='text'&&row.payload.bubbles?.length>1)return await deliverBubbleSequence(db,transport,row,{beforeSend});
    if(beforeSend){
      const guard=await beforeSend(row).catch(()=>({allowed:false,reason:'delivery_guard_unavailable'}));
      if(!guard.allowed){
        await db.query("UPDATE outbox SET state=$3 WHERE owner_id=$1 AND id=$2 AND state='sending'",[row.owner_id,row.id,guard.cancel?'cancelled':'queued']);
        return {held:guard.reason||'delivery_guard'};
      }
    }
    const result=await transport.send({key:row.key,channel:row.channel,payload:row.payload});
    if (!result?.id) throw new Error('missing_delivery_identity');
    await db.transaction(async tx=>{
      await tx.query("UPDATE outbox SET state='sent',provider_id=$3 WHERE owner_id=$1 AND id=$2",[row.owner_id,row.id,result.id]);
      const content=row.channel==='voice'&&typeof result.deliveredContent==='string'?result.deliveredContent:Array.isArray(row.payload.bubbles)?row.payload.bubbles.join('\n\n'):JSON.stringify(row.payload);
      await tx.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES($1,$2,$3,$4,'outbound',$5) ON CONFLICT(owner_id,provider_key) DO NOTHING",[row.owner_id,randomUUID(),`outbound:${row.key}`,row.channel,content]);
    });
    return {sent:true};
  } catch {
    await db.query("UPDATE outbox SET state='uncertain' WHERE owner_id=$1 AND id=$2",[row.owner_id,row.id]);
    return {uncertain:true};
  }
}
export async function recoverInterruptedSends(db,{channels=['text']}={}) {
  if(channels.includes('text'))await recoverBubbleSequences(db);
  await db.query("UPDATE outbox SET state='uncertain' WHERE state='sending' AND channel=ANY($1::text[])",[channels]);
}
