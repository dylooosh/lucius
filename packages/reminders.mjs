import{validateReminderWording}from'./reminder-wording.mjs';
import {randomUUID} from 'node:crypto';
import {strictInstant} from './finance.mjs';
import {cardSafeText} from './card-privacy.mjs';
import {alertQuietTime} from './alert-policy.mjs';
export function validateReminder(intent,now=new Date().toISOString()){
 let due;try{due=strictInstant(intent.dueAt);}catch{throw Error('invalid_reminder');}
 if(typeof intent.text!=='string'||!intent.text.trim()||intent.text.length>1000||intent.timeConfirmed!==true||due<=Date.parse(now))throw Error('invalid_reminder');
}
export async function saveReminder(tx,{owner,intent,sourceMessage,policy,now=new Date().toISOString()}){
 validateReminder(intent,now);if(!policy)throw Error('reminder_quiet_policy_missing');
 const dueAt=alertQuietTime(intent.dueAt,policy).nextAllowedAt,id=randomUUID();
 await tx.query("INSERT INTO jobs(owner_id,id,key,kind,payload,due_at) VALUES($1,$2,$3,'reminder',$4,$5)",[owner,id,'reminder:'+sourceMessage,{text:cardSafeText(intent.text),requestedAt:intent.dueAt,sourceMessage},dueAt]);
 return {id,dueAt};
}
export async function queueReminderDelivery(db,{owner,job,policy,now=null,workerId=String(process.pid),render=null}){
 const snapshot=(await db.query("SELECT * FROM jobs WHERE owner_id=$1 AND id=$2 AND kind='reminder' AND state='running' AND lease_token=$3",[owner,job.id,job.lease_token])).rows[0];
 if(!snapshot)return {held:'inactive_reminder'};
 let bubbles=[cardSafeText(snapshot.payload.text)],wordingSource='owner_text';
 if(render&&!alertQuietTime(now||new Date().toISOString(),policy).quiet){try{bubbles=validateReminderWording(await render({text:snapshot.payload.text,requestedAt:snapshot.payload.requestedAt,dueAt:new Date(snapshot.due_at).toISOString()}),snapshot.payload.text);wordingSource='generated';}catch{/* Timely reminders survive model outages without a canned script. */}}
 return db.transaction(async tx=>{
  await tx.query('SELECT id FROM owners WHERE id=$1 FOR UPDATE',[owner]);
  const current=(await tx.query("SELECT * FROM jobs WHERE owner_id=$1 AND id=$2 AND kind='reminder' AND state='running' AND lease_token=$3 FOR UPDATE",[owner,job.id,job.lease_token])).rows[0];
  if(!current)return {held:'inactive_reminder'};
  if(current.payload.text!==snapshot.payload.text)return {held:'reminder_changed'};
  const quiet=alertQuietTime(now||new Date().toISOString(),policy);
  if(quiet.quiet){await tx.query("UPDATE jobs SET state='queued',due_at=$4,lease_until=NULL,lease_token=NULL,attempts=GREATEST(0,attempts-1) WHERE owner_id=$1 AND id=$2 AND lease_token=$3",[owner,job.id,job.lease_token,quiet.nextAllowedAt]);return {held:'quiet_hours'};}
  const peers=(await tx.query("SELECT id,payload FROM jobs WHERE owner_id=$1 AND kind='reminder' AND state='queued' AND due_at=$2 AND payload->>'requestedAt' IS NOT NULL AND coalesce(payload->>'context','')=$3 ORDER BY id FOR UPDATE SKIP LOCKED",[owner,current.due_at,current.payload.context||''])).rows.filter(x=>Date.parse(x.payload.requestedAt)===Date.parse(current.payload.requestedAt)&&!x.payload.private&&!current.payload.private).slice(0,4);
  const group=peers.length?[current,...peers].map(x=>({id:x.id,text:cardSafeText(x.payload.text)})):null;
  if(group){
   bubbles=[group.map(x=>'• '+x.text).join('\n')];wordingSource='owner_text';
   await tx.query("UPDATE jobs SET state='done',lease_until=NULL WHERE owner_id=$1 AND id=ANY($2::text[])",[owner,peers.map(x=>x.id)]);
  }
  await tx.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'text',$4) ON CONFLICT DO NOTHING",[owner,randomUUID(),'reminder:'+job.id,{bubbles,reminderId:job.id,wordingSource,...(group?{group}:{})}]);
  await tx.query("UPDATE jobs SET state='done',lease_until=NULL,payload=$4 WHERE owner_id=$1 AND id=$2 AND lease_token=$3",[owner,job.id,job.lease_token,{...current.payload,deliveryWorker:workerId}]);
  return {queued:true};
 });
}
