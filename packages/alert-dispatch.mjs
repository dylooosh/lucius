import {checkFollowCall} from './followups.mjs';
import{cashFlowRevision,recheckCashFlowAction}from'./cash-flow-alerts.mjs';
import {randomUUID} from 'node:crypto';
import {localDate} from './finance.mjs';
import {recheckAlertAction} from './alert-policy.mjs';
import {paymentRevision} from './alert-queue.mjs';

export const alertSourceFresh=facts=>facts.coverage.length>0&&facts.coverage.every(c=>c.initialized&&!c.error&&!c.stale);

export async function checkAlert(db,{owner,job,policy,transactions,forecasts=[],sourceFresh,now=new Date().toISOString(),liveCalls=false,excludeReservation=null}){
 if(job.payload.follow)return checkFollowCall(db,{owner,job,policy,liveCalls,now,excludeReservation,sourceFresh});
 const event=(await db.query('SELECT * FROM events WHERE owner_id=$1 AND id=$2',[owner.id,job.payload.eventId])).rows[0];
 const question=(await db.query('SELECT * FROM questions WHERE owner_id=$1 AND id=$2 AND event_id=$3',[owner.id,job.question_id,job.payload.eventId])).rows[0];
 const currentTransaction=transactions.find(t=>t.id===job.payload.transactionId);
 const cashFlow=event?.evidence.kind==='cash_flow_shortfall';
 if(cashFlow&&event.evidence.accountId!==job.payload.cashFlowAccountId)return {allowed:false,reason:'invalid_alert_identity'};
 const currentForecast=forecasts.find(f=>f.accountId===job.payload.cashFlowAccountId);
 if(!cashFlow&&(event?.evidence.kind!=='payment_review'||event.evidence.transactionId!==job.payload.transactionId))return {allowed:false,reason:'invalid_alert_identity'};
 // Routine-question suppression never grants payment-alert suppression.
 const expected=false;
 if(job.kind==='event_call'&&(await db.query("SELECT id FROM jobs WHERE owner_id=$1 AND kind='inbound_text' AND state IN ('queued','running') LIMIT 1",[owner.id])).rows.length)return {allowed:false,reason:'pending_owner_message',retryAt:new Date(Date.parse(now)+30000).toISOString()};
 const reservations=(await db.query("SELECT source_id,detail FROM audit_log WHERE owner_id=$1 AND action='alert_call_reserved' AND source_id<>$2",[owner.id,excludeReservation||''])).rows;
 const callsToday=reservations.filter(r=>r.detail.localDate===localDate(now)).length;
 const lastCallAt=reservations.map(r=>r.detail.reservedAt).filter(t=>Number.isFinite(Date.parse(t))).sort().at(-1)||null;
 const result=(cashFlow?recheckCashFlowAction:recheckAlertAction)({forecast:currentForecast,event,question,policy,currentTransaction,sourceFresh:cashFlow?sourceFresh:(currentTransaction?.paymentSourceFresh??sourceFresh),expected,now,callsOptOut:!liveCalls||(owner.settings.callsOptOut===true||owner.settings.callsPausedDate===localDate(now)),callsToday,callCap:policy?.callCap,lastCallAt,callCooldownMs:policy?.callCooldownMs});
 if(job.kind==='event_call'&&result.allowed&&!result.call&&liveCalls&&!owner.settings.callsOptOut&&owner.settings.callsPausedDate!==localDate(now)&&callsToday<policy.callCap&&lastCallAt&&(cashFlow||currentTransaction.amountCents>policy.callThresholdCents)){
  const next=Date.parse(lastCallAt)+Math.max(3600000,policy.callCooldownMs);
  if(next>Date.parse(now))return {allowed:false,reason:'call_cooldown',retryAt:new Date(next).toISOString()};
 }
 return {...result,event,question,currentTransaction,currentForecast};
}

export async function rescheduleAlert(db,job,{reason,retryAt},now=new Date().toISOString()){
 // Quiet hours and source outages do not consume network-attempt budgets.
 const retry=retryAt||new Date(Date.parse(now)+15*60000).toISOString();
 if(job.kind==='event_call'&&reason!=='quiet_hours'){
  const first=job.payload?.originalCallDue||job.due_at;
  if(Date.parse(retry)-new Date(first).getTime()>(reason==='call_cooldown'?3660000:3600000))return db.query("UPDATE jobs SET state='held',lease_until=NULL,lease_token=NULL,payload=payload||$4::jsonb WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running' AND payload->>'dispatchStartedAt' IS NULL",[job.owner_id,job.id,job.lease_token,{heldReason:'expired_call_window',lastBlock:reason}]);
  await db.query("UPDATE jobs SET payload=payload||$4::jsonb WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running'",[job.owner_id,job.id,job.lease_token,{originalCallDue:first,lastBlock:reason}]);
 }
 return db.query("UPDATE jobs SET state='queued',due_at=$4,lease_token=NULL,lease_until=NULL,attempts=GREATEST(0,attempts-1) WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running' AND payload->>'dispatchStartedAt' IS NULL",[job.owner_id,job.id,job.lease_token,retry]);
}

export async function persistAlertText(db,{owner,job,plan,policy,transactions,forecasts=[],sourceFresh,now=new Date().toISOString()}){
 return db.transaction(async tx=>{
  const current=(await tx.query('SELECT * FROM owners WHERE id=$1 FOR UPDATE',[owner.id])).rows[0];
  if(Number(current.version)!==Number(owner.version))throw Error('stale_version');
  const active=(await tx.query("SELECT * FROM jobs WHERE owner_id=$1 AND id=$2 AND state='running' AND lease_token=$3",[owner.id,job.id,job.lease_token])).rows[0];
  if(!active)return {held:'inactive_alert_job'};
  const check=await checkAlert(tx,{owner:current,job:active,policy,transactions,forecasts,sourceFresh,now});
  if(!check.allowed)return {held:check.reason,retryAt:check.retryAt};
  if(plan.intent||!Array.isArray(plan.bubbles)||!plan.bubbles.length)throw Error('invalid_alert_plan');
  const alert={eventId:job.payload.eventId,questionId:job.question_id,...(job.payload.cashFlowAccountId?{cashFlowAccountId:job.payload.cashFlowAccountId,cashFlowRevision:cashFlowRevision(check.currentForecast)}:{transactionId:job.payload.transactionId,paymentRevision:paymentRevision(check.currentTransaction)})};
  await tx.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'text',$4) ON CONFLICT(owner_id,key) DO UPDATE SET payload=excluded.payload,state='queued' WHERE outbox.state='cancelled' AND excluded.payload->'alert' ? 'cashFlowAccountId' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(outbox.payload->'bubbleDelivery'->'parts','[]'::jsonb)) p WHERE p->>'state'='sent')",[owner.id,randomUUID(),'alert:text:'+job.payload.eventId,{bubbles:plan.bubbles,alert}]);
  await tx.query("UPDATE jobs SET state='done',lease_until=NULL WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running'",[owner.id,job.id,job.lease_token]);
  return {saved:true};
 });
}

export async function claimAlertCall(db,{owner,job,policy,transactions,forecasts=[],sourceFresh,liveCalls,now=new Date().toISOString()}){
 return db.transaction(async tx=>{
  const current=(await tx.query('SELECT * FROM owners WHERE id=$1 FOR UPDATE',[owner.id])).rows[0];
  if(Number(current.version)!==Number(owner.version))throw Error('stale_version');
  const active=(await tx.query("SELECT * FROM jobs WHERE owner_id=$1 AND id=$2 AND state='running' AND lease_token=$3 FOR UPDATE",[owner.id,job.id,job.lease_token])).rows[0];
  if(!active)return {allowed:false,reason:'inactive_alert_job'};
  if(active.payload.dispatchStartedAt)return {allowed:false,reason:'previous_dispatch_uncertain'};
  const check=await checkAlert(tx,{owner:current,job:active,policy,transactions,forecasts,sourceFresh,liveCalls,now});
  if(!check.allowed||!check.call)return {...check,allowed:false,reason:check.reason||'call_policy_limit'};
  // Owner row serializes reservations across workers. Even an unknown/missed
  // provider outcome consumes a slot and this event can never auto-redial.
  await tx.query('UPDATE jobs SET payload=$3 WHERE owner_id=$1 AND id=$2',[owner.id,job.id,{...active.payload,dispatchStartedAt:now,...(check.followIds?{followIds:check.followIds}:{})}]);
  await tx.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail,created_at) VALUES($1,$2,'alert_call_reserved',$3,$4,$5)",[randomUUID(),owner.id,job.id,{localDate:localDate(now),reservedAt:now,eventId:job.payload.eventId},now]);
  return {...check,allowed:true};
 });
}

export async function activeAlertCall(db,{owner,jobId,leaseToken,policy,transactions,forecasts=[],sourceFresh,liveCalls,now=new Date().toISOString()}){
 const job=(await db.query("SELECT * FROM jobs WHERE owner_id=$1 AND id=$2 AND kind='event_call' AND state='running' AND lease_token=$3 AND lease_until>$4",[owner.id,jobId,leaseToken,now])).rows[0];
 if(!job?.payload.dispatchStartedAt)return {allowed:false,reason:'inactive_alert_call'};
 const result=await checkAlert(db,{owner,job,policy,transactions,forecasts,sourceFresh,liveCalls,now,excludeReservation:jobId});
 return {...result,allowed:result.allowed&&result.call===true,job};
}

export async function checkAlertTextDelivery(db,{row,owner,policy,transactions,forecasts=[],sourceFresh,now=new Date().toISOString()}){
 const alert=row.payload.alert;
 if(!alert)return {allowed:true};
 const check=await checkAlert(db,{owner,job:{payload:alert,question_id:alert.questionId},policy,transactions,forecasts,sourceFresh,now});
 if(!check.allowed)return {allowed:false,cancel:!['quiet_hours','current_source_unavailable'].includes(check.reason),reason:check.reason,retryAt:check.retryAt};
 if(alert.cashFlowAccountId?cashFlowRevision(check.currentForecast)!==alert.cashFlowRevision:paymentRevision(check.currentTransaction)!==alert.paymentRevision)return {allowed:false,cancel:true,reason:'revised_payment'};
 return {allowed:true};
}
