import {finishFollowCall} from './followups.mjs';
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
 const plan=await planReply({db,owner,auth,message:job.payload.cashFlowAccountId?'Write a conditional cash-flow warning about activeAlert. Explain the projected shortfall from the supplied projection and its stated basis, the date and account, and ask whether the schedule needs an update. This is not a purchase or a claim of actual overdraft.':'Write a payment-review alert about activeAlert. Ask the owner to check whether this payment was expected, using the current bank observation without presuming they recognize it.',conversationPhase:'event_text',channelCapabilities:{operationalNotices:config.liveReplies===true},alertScope:{eventId:job.payload.eventId,transactionId:job.payload.transactionId,cashFlowAccountId:job.payload.cashFlowAccountId,questionId:job.question_id}});
 const saved=await persistAlertText(db,{...args,plan});
 if(saved.held)await rescheduleAlert(db,job,{reason:saved.held,retryAt:saved.retryAt});
 return saved;
}

export async function handleAlertCall({db,ledger,owner,job,config,run}){
 const {facts,transactions,context}=await buildFinancialContext({db,owner});
 const claim=await claimAlertCall(db,{owner,job,policy:config.alertPolicy,transactions,forecasts:context.cashFlow.accounts,sourceFresh:alertSourceFresh(facts),liveCalls:config.liveCalls});
 if(!claim.allowed){
  if(['quiet_hours','current_source_unavailable','pending_owner_message','followup_pause'].includes(claim.reason))await rescheduleAlert(db,job,claim);
  else await db.query("UPDATE jobs SET state='held',lease_until=NULL,payload=payload||$4::jsonb WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running'",[owner.id,job.id,job.lease_token,{heldReason:claim.reason||'ineligible_call'}]);
  return {held:claim.reason};
 }
 let connected=false,held=null,missed=false;
 const wasConnected=stdout=>String(stdout||'').split('\n').some(line=>{try{return JSON.parse(line).voiceConnected===true;}catch{return false;}});
 try{
  const {stdout}=await run('/usr/local/bin/node',['/opt/lucius/apps/voice-call.mjs','--alert-job',job.id,job.lease_token],{maxBuffer:1024*1024});
  missed=stdout.split('\n').some(line=>{try{return JSON.parse(line).voiceOutcome?.reason==='unanswered';}catch{return false;}});
  connected=wasConnected(stdout);if(!connected)held='call_not_connected';
 }catch(error){connected=wasConnected(error.stdout);held=connected?'conversation_interrupted':'call_unavailable';}
 if(job.payload.follow)await finishFollowCall(db,owner.id,job,missed&&!connected);
 if(held)await db.query("UPDATE jobs SET state='held',lease_until=NULL WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running'",[owner.id,job.id,job.lease_token]);
 else await ledger.finish(job);
 await db.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'alert_call_outcome',$3,$4)",[randomUUID(),owner.id,job.id,{connected,held}]);
 return {connected,held};
}
