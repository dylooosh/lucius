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
export async function queueReminderDelivery(db,{owner,job,policy,now=new Date().toISOString(),workerId=String(process.pid)}){
 return db.transaction(async tx=>{
  await tx.query('SELECT id FROM owners WHERE id=$1 FOR UPDATE',[owner]);
  const current=(await tx.query("SELECT * FROM jobs WHERE owner_id=$1 AND id=$2 AND kind='reminder' AND state='running' AND lease_token=$3 FOR UPDATE",[owner,job.id,job.lease_token])).rows[0];
  if(!current)return {held:'inactive_reminder'};
  const quiet=alertQuietTime(now,policy);
  if(quiet.quiet){await tx.query("UPDATE jobs SET state='queued',due_at=$4,lease_until=NULL,lease_token=NULL,attempts=GREATEST(0,attempts-1) WHERE owner_id=$1 AND id=$2 AND lease_token=$3",[owner,job.id,job.lease_token,quiet.nextAllowedAt]);return {held:'quiet_hours'};}
  await tx.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'text',$4) ON CONFLICT DO NOTHING",[owner,randomUUID(),'reminder:'+job.id,{bubbles:[cardSafeText('Reminder: '+current.payload.text)],reminderId:job.id}]);
  await tx.query("UPDATE jobs SET state='done',lease_until=NULL,payload=$4 WHERE owner_id=$1 AND id=$2 AND lease_token=$3",[owner,job.id,job.lease_token,{...current.payload,deliveryWorker:workerId}]);
  return {queued:true};
 });
}
