import {createHash,randomUUID} from 'node:crypto';
import {localDate,money} from './finance.mjs';
import {alertQuietTime,validateAlertPolicy} from './alert-policy.mjs';
export const usableCashFlow=f=>f?.certain===true||f?.estimated===true&&f.usable===true;
export const cashFlowMinimum=f=>f?.estimated?f.pessimisticLowestCents:f?.lowestCents;
export const cashFlowRiskDate=f=>f?.estimated?f.pessimisticLowestDate:f?.lowestDate;
export function cashFlowRiskEligible(forecast,policy,now){
 const days=policy.cashFlowLookaheadDays??7;if(!Number.isSafeInteger(days)||days<1||days>31)throw Error('invalid_cash_flow_horizon');
 const today=localDate(now),end=new Date(Date.parse(today+'T00:00Z')+days*86400000).toISOString().slice(0,10);
 return usableCashFlow(forecast)&&Number.isSafeInteger(cashFlowMinimum(forecast))&&cashFlowMinimum(forecast)<0&&cashFlowRiskDate(forecast)>=today&&cashFlowRiskDate(forecast)<=end&&forecast.through>=today;
}
export const cashFlowRevision=f=>createHash('sha256').update(JSON.stringify([f.accountId,f.lowestCents,f.lowestDate,f.availableCents,f.through,f.basis,f.pessimisticLowestCents,f.pessimisticLowestDate,f.optimisticLowestCents,f.confidence,f.timeline?.map(e=>[e.id,e.date,e.deltaCents])])).digest('hex');
export function recheckCashFlowAction({event,question,policy,forecast,sourceFresh,now,callsOptOut,callsToday,callCap,lastCallAt,callCooldownMs}){
 if(policy?.enabled!==true)return {allowed:false,reason:'alerts_disabled'};
 validateAlertPolicy(policy);
 if(event?.status!=='open'||question?.state!=='open')return {allowed:false,reason:'resolved_or_deferred'};
 if(!sourceFresh||!usableCashFlow(forecast))return {allowed:false,reason:'current_source_unavailable'};
 if(forecast.accountId!==event.evidence.accountId||!cashFlowRiskEligible(forecast,policy,now)||cashFlowRiskDate(forecast)!==event.evidence.lowestDate)return {allowed:false,reason:'cash_flow_no_longer_eligible'};
 const quiet=alertQuietTime(now,policy);if(quiet.quiet)return {allowed:false,reason:'quiet_hours',retryAt:quiet.nextAllowedAt};
 const capacity=Number.isSafeInteger(callsToday)&&callsToday>=0&&Number.isSafeInteger(callCap)&&callCap>0&&callsToday<callCap;
 const cooldown=Number.isSafeInteger(callCooldownMs)&&callCooldownMs>=0&&(!lastCallAt||(Number.isFinite(Date.parse(lastCallAt))&&Date.parse(now)-Date.parse(lastCallAt)>=callCooldownMs));
 const strongEstimate=!forecast.estimated||forecast.confidence==='high'&&forecast.optimisticLowestCents<0&&forecast.basis==='estimated_recurring_cached_available_balance';
 return {allowed:true,text:true,call:!callsOptOut&&strongEstimate&&-cashFlowMinimum(forecast)>policy.callThresholdCents&&capacity&&cooldown};
}
export async function queueCashFlowAlerts({db,owner,forecasts,policy,sourceFresh,now=new Date().toISOString()}){
 if(policy?.enabled!==true||!sourceFresh)return {events:0,jobs:0};
 validateAlertPolicy(policy);const quiet=alertQuietTime(now,policy),today=localDate(now);
 return db.transaction(async tx=>{
  const current=(await tx.query('SELECT version FROM owners WHERE id=$1 FOR UPDATE',[owner.id])).rows[0];if(Number(current.version)!==Number(owner.version))return {events:0,jobs:0,held:'stale_version'};
  let events=0,jobs=0,changed=false;
  const existing=(await tx.query("SELECT id,evidence FROM events WHERE owner_id=$1 AND status='open' AND evidence->>'kind'='cash_flow_shortfall'",[owner.id])).rows;
  for(const event of existing){
   const forecast=forecasts.find(f=>f.accountId===event.evidence.accountId);
   if(event.evidence.lowestDate>=today&&(!usableCashFlow(forecast)||(cashFlowRiskEligible(forecast,policy,now)&&cashFlowRiskDate(forecast)===event.evidence.lowestDate)))continue;
   await tx.query("UPDATE events SET status='resolved' WHERE owner_id=$1 AND id=$2",[owner.id,event.id]);
   await tx.query("UPDATE questions SET state='suppressed' WHERE owner_id=$1 AND event_id=$2 AND state IN ('open','deferred')",[owner.id,event.id]);
   await tx.query("UPDATE jobs SET state='cancelled' WHERE owner_id=$1 AND payload->>'eventId'=$2 AND kind IN ('event_text','event_call') AND state IN ('queued','running') AND NOT (kind='event_call' AND state='running' AND payload ? 'connectedAt')",[owner.id,event.id]);
   await tx.query("UPDATE outbox SET state='cancelled' WHERE owner_id=$1 AND payload->'alert'->>'eventId'=$2 AND state='queued'",[owner.id,event.id]);changed=true;
  }
  for(const forecast of forecasts.filter(f=>cashFlowRiskEligible(f,policy,now))){
   const eventId='cash-flow:'+forecast.accountId+':'+cashFlowRiskDate(forecast),questionId='review:'+eventId;
   const previous=(await tx.query('SELECT status,evidence FROM events WHERE owner_id=$1 AND id=$2',[owner.id,eventId])).rows[0];if(previous&&previous.status!=='open')continue;
   const evidence={kind:'cash_flow_shortfall',accountId:forecast.accountId,lowestDate:cashFlowRiskDate(forecast),through:forecast.through,shortfallCents:-cashFlowMinimum(forecast),estimated:forecast.estimated===true,revision:cashFlowRevision(forecast),observedAt:now};
   const inserted=await tx.query("INSERT INTO events(owner_id,id,logical_key,severity,evidence) VALUES($1,$2,$2,'important',$3) ON CONFLICT DO NOTHING RETURNING id",[owner.id,eventId,evidence]);events+=inserted.rows.length;
   if(previous&&previous.evidence.revision!==evidence.revision){
    await tx.query('UPDATE events SET evidence=$3 WHERE owner_id=$1 AND id=$2',[owner.id,eventId,evidence]);changed=true;
    const draft=(await tx.query('SELECT state,payload FROM outbox WHERE owner_id=$1 AND key=$2',[owner.id,'alert:text:'+eventId])).rows[0];
    if(draft?.state==='queued'&&!draft.payload.bubbleDelivery?.parts?.some(p=>p.state==='sent')){
     await tx.query("UPDATE outbox SET state='cancelled' WHERE owner_id=$1 AND key=$2 AND state='queued'",[owner.id,'alert:text:'+eventId]);
     await tx.query("UPDATE jobs SET state='queued',due_at=$3,lease_until=NULL,lease_token=NULL,attempts=0 WHERE owner_id=$1 AND key=$2 AND state='done'",[owner.id,'event_text:'+eventId,quiet.nextAllowedAt]);
    }
   }
   await tx.query("INSERT INTO questions(owner_id,id,event_id,state,text) VALUES($1,$2,$3,'open',$4) ON CONFLICT DO NOTHING",[owner.id,questionId,eventId,`Is there a material cash-flow change for ${forecast.label||'this checking account'} that the projection misses before ${cashFlowRiskDate(forecast)}?`]);
   if((await tx.query('SELECT state FROM questions WHERE owner_id=$1 AND id=$2',[owner.id,questionId])).rows[0]?.state!=='open')continue;
   for(const kind of ['event_text',...(-cashFlowMinimum(forecast)>policy.callThresholdCents&&(!forecast.estimated||forecast.confidence==='high'&&forecast.optimisticLowestCents<0&&forecast.basis==='estimated_recurring_cached_available_balance')?['event_call']:[])]){
    const insertedJob=await tx.query('INSERT INTO jobs(owner_id,id,key,kind,payload,question_id,due_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id',[owner.id,randomUUID(),kind+':'+eventId,kind,{eventId,cashFlowAccountId:forecast.accountId},questionId,quiet.nextAllowedAt]);jobs+=insertedJob.rows.length;
   }
  }
  if(events||jobs||changed){await tx.query('UPDATE owners SET version=version+1 WHERE id=$1',[owner.id]);await tx.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'cash_flow_alerts_reconciled',$3,$4)",[randomUUID(),owner.id,now,{events,jobs,changed}]);}
  return {events,jobs};
 });
}
