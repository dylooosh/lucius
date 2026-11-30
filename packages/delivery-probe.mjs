import {randomUUID} from 'node:crypto';
export const deliveryProbeText="Hey, it's Lucius. Just checking that I can still reach you here after a quiet day. No need to reply.";
export async function prepareDeliveryProbe(db,{owner,job,now=new Date().toISOString(),prepareOnly=false,bubbles=null}){
 if(job.payload?.ownerApproved!==true||!Number.isFinite(Date.parse(job.payload.expiresAt)))throw Error('probe_not_approved');
 return db.transaction(async tx=>{
  await tx.query('SELECT id FROM owners WHERE id=$1 FOR UPDATE',[owner]);
  const current=(await tx.query('SELECT state,lease_token FROM jobs WHERE owner_id=$1 AND id=$2 FOR UPDATE',[owner,job.id])).rows[0];
  if(current?.state!=='running'||current.lease_token!==job.lease_token)throw Error('stale_lease');
  if(Date.parse(now)>Date.parse(job.payload.expiresAt))return {expired:true};
  const last=(await tx.query("SELECT max(created_at) AS at FROM messages WHERE owner_id=$1 AND channel='text'",[owner])).rows[0].at;
  if(!last)return {held:'missing_history'};
  const due=Date.parse(last)+24*3600000;
  if(Date.parse(now)<due){
   await tx.query("UPDATE jobs SET due_at=$4,state='queued',lease_until=NULL,lease_token=NULL,attempts=GREATEST(0,attempts-1) WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running'",[owner,job.id,job.lease_token,new Date(due).toISOString()]);
   return {rescheduled:true};
  }
  if(prepareOnly)return {ready:true};
  if(bubbles&&(!Array.isArray(bubbles)||!bubbles.length||bubbles.some(b=>typeof b!=='string'||!b.trim())))throw Error('invalid_probe_draft');
  await tx.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,'setup:inactivity-delivery-check','text',$3) ON CONFLICT DO NOTHING",[owner,randomUUID(),{bubbles:bubbles||[deliveryProbeText]}]);
  return {queued:true};
 });
}
