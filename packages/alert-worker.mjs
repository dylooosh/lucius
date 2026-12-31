import {readablePayment,nextDay,finishFollowCall} from './followups.mjs';
import {randomUUID} from 'node:crypto';
import {buildFinancialContext,planReply} from './conversation.mjs';
import {alertSourceFresh,checkAlert,persistAlertText,rescheduleAlert,claimAlertCall} from './alert-dispatch.mjs';

export async function handleAlertText({db,ledger,owner,job,auth,config}){
 const {facts,transactions,context}=await buildFinancialContext({db,owner});
 const args={owner,job,policy:config.alertPolicy,transactions,forecasts:context.cashFlow.accounts,sourceFresh:alertSourceFresh(facts)};
 const check=await checkAlert(db,args);
 if(!check.allowed){
  if(['quiet_hours','current_source_unavailable'].includes(check.reason))await rescheduleAlert(db,job,check);
  else await ledger.finish(job);
  return {held:check.reason};
 }
 const draft=(repair=false)=>planReply({db,owner,auth,message:repair?'Repair the alert. Use every required token verbatim in a short question. Never type amounts or dates manually.':job.payload.cashFlowAccountId?'Write a conditional cash-flow warning about activeAlert. Explain the projected shortfall from the supplied projection and its stated basis, the date and account, and ask whether the schedule needs an update. This is not a purchase or a claim of actual overdraft.':'Write a payment-review alert about activeAlert. Ask the owner to check whether this payment was expected, using the current bank observation without presuming they recognize it.',conversationPhase:'event_text',channelCapabilities:{operationalNotices:config.liveReplies===true},alertScope:{eventId:job.payload.eventId,transactionId:job.payload.transactionId,cashFlowAccountId:job.payload.cashFlowAccountId,questionId:job.question_id}});
 const plan=await repairAlert(draft,check);
 if(plan.repaired)await db.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'alert_repair',$3,$4)",[randomUUID(),owner.id,job.id,{mode:plan.repaired}]);
 const saved=await persistAlertText(db,{...args,plan});
 if(saved.held)await rescheduleAlert(db,job,{reason:saved.held,retryAt:saved.retryAt});
 return saved;
}

export async function handleAlertCall({db,ledger,owner,job,config,run}){
 const {facts,transactions,context}=await buildFinancialContext({db,owner});
 const claim=await claimAlertCall(db,{owner,job,policy:config.alertPolicy,transactions,forecasts:context.cashFlow.accounts,sourceFresh:alertSourceFresh(facts),liveCalls:config.liveCalls});
 if(!claim.allowed){
  if(['quiet_hours','current_source_unavailable','pending_owner_message','call_cooldown'].includes(claim.reason))await rescheduleAlert(db,job,claim);
  else await db.query("UPDATE jobs SET state='held',lease_until=NULL,payload=payload||$4::jsonb WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running'",[owner.id,job.id,job.lease_token,{heldReason:claim.reason||'ineligible_call'}]);
  return {held:claim.reason};
 }
 let connected=false,held=null,missed=false,openingPlayed=false,receivedTurns=0;
 const capture=stdout=>{
  for(const line of String(stdout||'').split('\n')){
   try{const e=JSON.parse(line);if(e.openingPlayed)openingPlayed=true;if(Number.isInteger(e.receivedTurns))receivedTurns=e.receivedTurns;}catch{}
  }
 };
 const wasConnected=stdout=>String(stdout||'').split('\n').some(line=>{try{return JSON.parse(line).voiceConnected===true;}catch{return false;}});
 try{
  const {stdout}=await run('/usr/local/bin/node',['/opt/lucius/apps/voice-call.mjs','--alert-job',job.id,job.lease_token],{maxBuffer:1024*1024});
  capture(stdout);missed=stdout.split('\n').some(line=>{try{return JSON.parse(line).voiceOutcome?.reason==='unanswered';}catch{return false;}});
  connected=wasConnected(stdout);if(!connected)held='call_not_connected';
 }catch(error){capture(error.stdout);connected=wasConnected(error.stdout);held=connected?'conversation_interrupted':'call_unavailable';}
 if(connected&&!openingPlayed&&!receivedTurns)held='opening_unconfirmed';
 if(connected&&openingPlayed&&!receivedTurns&&!held)held='no_recognized_reply';
 if(job.payload.follow&&held&&!missed&&!receivedTurns){
  await db.query("UPDATE followups SET stage='waiting',batch=NULL,due_day=$3 WHERE owner_id=$1 AND batch=$2 AND stage='sent'",[owner.id,job.payload.follow.batch,nextDay(new Date())]);
 }else if(job.payload.follow)await finishFollowCall(db,owner.id,job,missed&&!connected);
 if(held)await db.query("UPDATE jobs SET state='held',lease_until=NULL WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running'",[owner.id,job.id,job.lease_token]);
 else await ledger.finish(job);
 await db.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'alert_call_outcome',$3,$4)",[randomUUID(),owner.id,job.id,{connected,openingPlayed,receivedTurns,held}]);
 return {connected,held};
}

// Only formatting failures are retried here. Never disguise provider downtime,
// stale state, identity failures or mutations as a successfully generated alert.
export async function repairAlert(draft,check){
 for(let n=0;n<2;n++){
  try{const plan=await draft(n===1);return n?{...plan,repaired:'regenerated'}:plan;}
  catch(e){
   if(!['invalid_alert_question_binding','unreferenced_financial_amount','unknown_fact_reference','empty_reply','invalid_fact_reference'].includes(e.message))throw e;
   if(n===1){
    const t=check.currentTransaction,q=check.question;
    if(!check.allowed||!t||(q?.id!=='alert:'+t.id&&(!t.pendingId||q?.id!=='alert:'+t.pendingId))||q.state!=='open'||!q.text)throw e;
    return {bubbles:[readablePayment(q.text)],intent:null,repaired:'verified_question'};
   }
  }
 }
}
