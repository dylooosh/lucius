import {randomUUID} from 'node:crypto';
import {planReply} from './conversation.mjs';
import {saveReminder} from './reminders.mjs';

// Explicitly labelled operator acceptance fixtures, never forged owner texts.
// Each stage commits before the next worker invocation. No test is redelivered.
export async function advanceReminderGate({db,config,owner,auth,now=new Date().toISOString(),workerId=String(process.pid),planner=planReply}){
 const grant=config.launchCoordinator;
 if(!config.alertPolicy?.enabled||grant?.ownerApproved!==true||grant.finalReminderAcceptance!==true)return {held:'financial_gate_pending'};
 const gate=owner.settings.reminderAcceptance;
 if(gate&&gate.authorizationId!==grant.authorizationId)return {held:'different_authorization'};
 if(gate?.status==='passed')return {passed:true};
 if(gate?.status==='failed')return {held:'reminder_acceptance_failed'};
 if(gate?.expiresAt&&Date.parse(now)>Date.parse(gate.expiresAt))return {held:'reminder_acceptance_expired'};
 if(gate?.nextAttemptAt&&Date.parse(now)<Date.parse(gate.nextAttemptAt))return {held:'retry_wait'};
 const base={...(gate||{authorizationId:grant.authorizationId,createdAt:now,expiresAt:new Date(Date.parse(now)+86400000).toISOString()}),...(!gate?.deliveryId?{createdByWorker:workerId}:{})};
 async function persist(next,action){
  await db.transaction(async tx=>{
   const current=(await tx.query('SELECT version FROM owners WHERE id=$1 FOR UPDATE',[owner.id])).rows[0];
   if(Number(current.version)!==Number(owner.version))throw Error('stale_version');
   await action?.(tx);
   await tx.query("UPDATE owners SET settings=jsonb_set(settings,'{reminderAcceptance}',$2::jsonb),version=version+1 WHERE id=$1",[owner.id,JSON.stringify(next)]);
   await tx.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'reminder_launch_gate',$3,$4)",[randomUUID(),owner.id,grant.authorizationId,{stage:next.status,testOnly:true}]);
  });
 }
 if(!gate?.deliveryId||!gate?.cancelId){
  const cancellation=!!gate?.deliveryId;
  const dueAt=new Date(Date.parse(now)+(cancellation?10:2)*60000).toISOString();
  const text=cancellation?'[reminder test] This acceptance reminder must be cancelled.':'[reminder test] This is the reminder delivery check. No action is needed.';
  const plan=await planner({db,owner,auth,channelCapabilities:{remindersEnabled:true},message:`Operator-authorized synthetic acceptance test. Create one reminder for exactly ${dueAt} with this text: ${text} The time is explicitly confirmed. Supply create_reminder; do not claim it has committed yet.`,conversationPhase:'reminder_acceptance'});
  if(plan.intent?.type!=='create_reminder'||plan.intent.text!==text||Date.parse(plan.intent.dueAt)!==Date.parse(dueAt))throw Error('invalid_reminder_acceptance_plan');
  const next={...base,status:cancellation?'cancel_created':'delivery_created'};
  await persist(next,async tx=>{
   const saved=await saveReminder(tx,{owner:owner.id,intent:plan.intent,sourceMessage:'operator-reminder-acceptance:'+grant.authorizationId+':'+(cancellation?'cancel':'deliver'),policy:config.alertPolicy,now});
   Object.assign(next,{[cancellation?'cancelId':'deliveryId']:saved.id,...(cancellation?{cancelDueAt:saved.dueAt}:{})});
  });
  return {advanced:true};
 }
 if(gate.status==='cancel_created'){
  if(Date.parse(now)>=Date.parse(gate.cancelDueAt))return {held:'cancellation_window_missed'};
  const plan=await planner({db,owner,auth,channelCapabilities:{remindersEnabled:true},message:`Operator-authorized acceptance test: cancel only reminder ${gate.cancelId}, whose text says it must be cancelled. Supply cancel_reminder with that exact owned ID. Do not claim it has committed yet.`,conversationPhase:'reminder_acceptance'});
  if(plan.intent?.type!=='cancel_reminder'||plan.intent.reminderId!==gate.cancelId)throw Error('invalid_reminder_cancel_plan');
  await persist({...gate,status:'awaiting_delivery'},async tx=>{
   await tx.query("UPDATE jobs SET state='cancelled' WHERE owner_id=$1 AND id=$2 AND kind='reminder' AND state='queued'",[owner.id,gate.cancelId]);
   await tx.query("UPDATE outbox SET state='cancelled' WHERE owner_id=$1 AND payload->>'reminderId'=$2 AND state='queued'",[owner.id,gate.cancelId]);
  });
  return {advanced:true};
 }
 const jobs=(await db.query('SELECT id,state,payload FROM jobs WHERE owner_id=$1 AND id=ANY($2::text[])',[owner.id,[gate.deliveryId,gate.cancelId]])).rows;
 const delivery=jobs.find(j=>j.id===gate.deliveryId),cancelled=jobs.find(j=>j.id===gate.cancelId);
 const outbox=(await db.query('SELECT state,provider_id FROM outbox WHERE owner_id=$1 AND key=$2',[owner.id,'reminder:'+gate.deliveryId])).rows[0];
 const receipt=outbox?.provider_id?(await db.query('SELECT stage FROM message_delivery WHERE owner_id=$1 AND provider_id=$2',[owner.id,outbox.provider_id])).rows[0]:null;
 const cancelledOutbound=(await db.query("SELECT id FROM outbox WHERE owner_id=$1 AND payload->>'reminderId'=$2 AND state IN ('sent','sending','uncertain')",[owner.id,gate.cancelId])).rows;
 if(delivery?.state!=='done'||cancelled?.state!=='cancelled'||cancelledOutbound.length||outbox?.state!=='sent'||!['delivered','read'].includes(receipt?.stage)||!delivery.payload.deliveryWorker||delivery.payload.deliveryWorker===gate.createdByWorker||Date.parse(now)<Date.parse(gate.cancelDueAt))return {held:'acceptance_evidence_pending'};
 await persist({...gate,status:'passed',passedAt:now},async tx=>{
  await tx.query("UPDATE owners SET settings=jsonb_set(jsonb_set(settings,'{remindersEnabled}','true'::jsonb),'{notificationPolicy}',$2::jsonb) WHERE id=$1",[owner.id,JSON.stringify(config.alertPolicy)]);
 });
 await db.query("INSERT INTO provider_health(owner_id,provider,status,checked_at) VALUES($1,'reminder_launch_gate','healthy',now()) ON CONFLICT(owner_id,provider) DO UPDATE SET status='healthy',checked_at=now(),error_class=NULL",[owner.id]);
 return {passed:true};
}
