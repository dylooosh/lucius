import {recoverVoiceReceipts} from '../packages/voice-receipts.mjs';
import {checkDeliveryHealth} from '../packages/alert-health.mjs';
import {combineBacklog,guardBackground,observe} from '../packages/operations.mjs';
import {exclusions,muted,evening} from '../packages/contact-policy.mjs';
import {tickFollowups,followGuard} from '../packages/followups.mjs';
import{handleCodexConversation}from'../packages/codex-conversation.mjs';
import{generateReminderWording}from'../packages/reminder-wording.mjs';
import{guardReportVersion}from'../packages/report-delivery.mjs';
import{recoverWorkerConflict,workerFailureCode}from'../packages/worker-recovery.mjs';
import{refreshCommittedTextReply}from'../packages/text-commit.mjs';
import{queueCashFlowAlerts}from'../packages/cash-flow-alerts.mjs';
import{advanceReminderGate}from'../packages/reminder-launch-gate.mjs';
import{coordinateLaunch}from'../packages/launch-coordinator.mjs';
import{alertQuietTime}from'../packages/alert-policy.mjs';
import{queueReminderDelivery}from'../packages/reminders.mjs';
import{isWorkPause,pauseCallsForWork}from'../packages/work-pause.mjs';
import{handleAlertText}from'../packages/alert-worker.mjs';
import{checkAlertTextDelivery,alertSourceFresh}from'../packages/alert-dispatch.mjs';
import{cleanVoiceTemps}from'../packages/voice-temp.mjs';
import{prepareDeliveryProbe}from'../packages/delivery-probe.mjs';
import{runtimeConfig}from'../packages/runtime-config.mjs';
import{regularReportDay}from'../packages/reports.mjs';
const config=await runtimeConfig();
import{planReply,commitReply,buildFinancialContext}from'../packages/conversation.mjs';
import{readFile}from'node:fs/promises';import{randomUUID}from'node:crypto';import{execFile}from'node:child_process';import{promisify}from'node:util';import pg from'pg';
import{Ledger,PgDatabase}from'../packages/ledger.mjs';import{EncryptedCredentialStore}from'../packages/credential-store.mjs';import{localDate}from'../packages/finance.mjs';import{scheduleReports,persistReport,materialReportChange}from'../packages/reports.mjs';import{deliverOne,recoverInterruptedSends}from'../packages/delivery.mjs';
const run=promisify(execFile),pool=new pg.Pool({user:'lucius',database:'lucius',host:'/var/run/postgresql',max:4}),db=new PgDatabase(pool),ledger=new Ledger(db);
const lock=await pool.connect();const locked=(await lock.query('SELECT pg_try_advisory_lock(719342) AS locked')).rows[0].locked;if(!locked){lock.release();await pool.end();process.exit(0);}
const auth=new EncryptedCredentialStore('/var/lib/lucius/auth',await readFile('/etc/lucius/credential.key'));
const chat=config.chatId;
const refreshBankForReport=async()=>{
 try{await run('/usr/local/bin/node',['/opt/lucius/scripts/sync-bank.mjs'],{timeout:180000,maxBuffer:65536});}
 catch{await db.query("INSERT INTO provider_health(owner_id,provider,status,checked_at,error_class) SELECT id,'plaid','error',now(),'pre_report_sync_incomplete' FROM owners ON CONFLICT(owner_id,provider) DO UPDATE SET status='error',checked_at=now(),error_class='pre_report_sync_incomplete'");}
};
let activeJob=null;
try{
 const owners=(await db.query('SELECT * FROM owners')).rows;if(owners.length!==1)throw Error('owner_configuration');let owner=owners[0];observe(auth,db,owner.id);
 if(config.launchCoordinator?.ownerApproved===true){
  const {facts}=await buildFinancialContext({db,owner});
  const launch=await coordinateLaunch(db,{config,owner,sourceFresh:alertSourceFresh(facts)});
  if(launch.activated){console.log(JSON.stringify({automaticFinancialLaunchActivated:true}));owner=(await db.query('SELECT * FROM owners WHERE id=$1',[owner.id])).rows[0];}
 }
 if(config.alertPolicy?.enabled&&config.launchCoordinator?.finalReminderAcceptance===true){
  try{await advanceReminderGate({db,config,owner,auth});}catch(error){
   const started=new Date(),failures=(owner.settings.reminderAcceptance?.failures||0)+1,delay=error.message==='invalid_reminder_cancel_plan'?60000:15*60000,initial={authorizationId:config.launchCoordinator.authorizationId,createdAt:started.toISOString(),expiresAt:new Date(started.getTime()+86400000).toISOString()};
   await db.query("UPDATE owners SET settings=jsonb_set(settings,'{reminderAcceptance}',COALESCE(settings->'reminderAcceptance',$2::jsonb)||$3::jsonb),version=version+1 WHERE id=$1",[owner.id,JSON.stringify(initial),JSON.stringify({failures,...(failures>=3?{status:'failed'}:{}),nextAttemptAt:new Date(started.getTime()+delay).toISOString()})]);
   await db.query("INSERT INTO provider_health(owner_id,provider,status,checked_at,error_class) VALUES($1,'reminder_launch_gate',$2,now(),'acceptance_validation_or_inference') ON CONFLICT(owner_id,provider) DO UPDATE SET status=excluded.status,checked_at=now(),error_class=excluded.error_class",[owner.id,failures>=3?'error':'degraded']);
   console.log(JSON.stringify({reminderAcceptanceHeld:'validation_or_inference'}));
  }
  owner=(await db.query('SELECT * FROM owners WHERE id=$1',[owner.id])).rows[0];
 }
 let cleanupStatus='healthy';try{await cleanVoiceTemps('/var/lib/lucius/voice-tmp');}catch{cleanupStatus='error';}
 try{await cleanVoiceTemps('/var/lib/lucius/voice-diagnostics',{olderThanMs:48*3600000});}catch{cleanupStatus='error';}
 await db.query("INSERT INTO provider_health(owner_id,provider,status,checked_at) VALUES($1,'voice_scratch_cleanup',$2,now()) ON CONFLICT(owner_id,provider) DO UPDATE SET status=excluded.status,checked_at=now()",[owner.id,cleanupStatus]);
 await recoverInterruptedSends(db);
 if(config.liveReplies)await recoverVoiceReceipts(db,owner.id);
 await checkDeliveryHealth(db,owner.id).catch(()=>console.warn(JSON.stringify({deliveryHealth:'unavailable'})));
 const blocked=await exclusions(db,owner.id);
 await scheduleReports(ledger,owner.id,new Date().toISOString(),{blocked,enabled:config.scheduledReports,regularSchedule:owner.settings.reportSchedule||{}});
 await combineBacklog(db,owner.id);
 const job=await ledger.lease(new Date().toISOString(),new Date(Date.now()+300000).toISOString(),{kinds:['inbound_text','requested_update','delivery_probe',...((config.remindersEnabled===true||config.reminderAcceptanceIds?.length)?['reminder']:[]),...(config.alertPolicy?.enabled?['event_text','cash_flow_reconcile']:[]),...(config.scheduledReports?['daily','month-end','month-end-correction']:[])]});
 activeJob=job;
 if(job){
 if(!['daily','month-end','inbound_text','delivery_probe','month-end-correction','event_text','reminder','cash_flow_reconcile','requested_update'].includes(job.kind))throw Error('unsupported_job');
 let message=job.kind==='requested_update'?'Generate a fresh spending update for the supplied report date. The previous draft became obsolete after ledger changes. If part of it was delivered, acknowledge that figures changed without repeating stale claims.':job.kind==='daily'?'Give the owner their daily spending update naturally in the existing text conversation.':'Give the owner their '+job.kind+' financial review.';
 if(job.kind==='cash_flow_reconcile'){
  const currentOwner=(await db.query('SELECT * FROM owners WHERE id=$1',[owner.id])).rows[0],risk=await buildFinancialContext({db,owner:currentOwner});
  const result=await queueCashFlowAlerts({db,owner:currentOwner,forecasts:risk.context.cashFlow.accounts,policy:config.alertPolicy,sourceFresh:alertSourceFresh(risk.facts)});
  if(result.held)await db.query("UPDATE jobs SET state='queued',due_at=now()+interval '30 seconds',lease_until=NULL,lease_token=NULL,attempts=GREATEST(0,attempts-1) WHERE owner_id=$1 AND id=$2 AND lease_token=$3",[owner.id,job.id,job.lease_token]);
  else await ledger.finish(job);message=null;
 }

 if(job.kind==='reminder'&&config.remindersEnabled!==true&&!config.reminderAcceptanceIds?.includes(job.id)){await db.query("UPDATE jobs SET state='held' WHERE owner_id=$1 AND id=$2 AND lease_token=$3",[owner.id,job.id,job.lease_token]);message=null;}
 else if(job.kind==='reminder'){await queueReminderDelivery(db,{owner:owner.id,job,policy:config.alertPolicy,render:reminder=>generateReminderWording({db,owner:owner.id,auth,reminder})});message=null;}
 if(job.kind==='event_text'){await handleAlertText({db,ledger,owner,job,auth,config});message=null;}
 if(job.kind==='delivery_probe'){
  await run('/usr/local/bin/node',['/opt/lucius/scripts/ingest-messages.mjs'],{timeout:60000,maxBuffer:65536});
  let probe=await prepareDeliveryProbe(db,{owner:owner.id,job,prepareOnly:true});
  if(probe.ready){
   owner=(await db.query('SELECT * FROM owners WHERE id=$1',[owner.id])).rows[0];
   try{const draft=await planReply({db,owner,auth,message:'Write a brief natural check-in greeting and invite any questions or concerns the owner wants to discuss. Do not introduce financial claims, a purchase alert, a reconciliation lecture, or unrelated account questions. Choose your own wording. No mutation.',conversationPhase:'delivery_probe'});
   if(draft.intent)throw Error('unexpected_probe_mutation');
   probe=await prepareDeliveryProbe(db,{owner:owner.id,job,bubbles:draft.bubbles});
   }catch{await db.query("UPDATE jobs SET state='queued',due_at=now()+interval '15 minutes',lease_until=NULL,lease_token=NULL,attempts=GREATEST(0,attempts-1) WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running'",[owner.id,job.id,job.lease_token]);probe={rescheduled:true};console.log(JSON.stringify({inactivityProbeHeld:'generation_unavailable'}));}
  }
  if(!probe.rescheduled)await ledger.finish(job);message=null;
 }

 if(job.kind==='daily'&&(job.payload.date!==localDate(new Date())||!regularReportDay(job.payload.date,owner.settings.reportSchedule||{}))){await ledger.finish(job);message=null;}
 if(job.kind==='inbound_text'){
 const found=(await db.query('SELECT content,created_at FROM messages WHERE owner_id=$1 AND id=$2',[owner.id,job.payload.messageId])).rows[0];if(!found)throw Error('message_missing');message=found.content;
 if(job.payload.combined?.length)message=[message,...job.payload.combined].join('\n');
 console.log(JSON.stringify({inboundQueueSeconds:(Date.now()-Date.parse(found.created_at))/1000}));
 if(/^connect lucius$/i.test(message.trim())){await ledger.finish(job);message=null;}
 if(message&&isWorkPause(message)){
  await pauseCallsForWork(db,{owner:owner.id,job});await ledger.finish(job);message=null;
 }
 if(message&&/\b(?:stop calling|do not call|don['’]t call|no more calls)\b/i.test(message)){
  await ledger.applyStoredIntent({owner:owner.id,messageId:job.payload.messageId,expectedVersion:Number(owner.version),intent:{type:'stop_calls'},ackPayload:{bubbles:['Calls are off.']}});
  await ledger.finish(job);message=null;
 }
 }
 if(['month-end','month-end-correction','daily','requested_update'].includes(job.kind)&&!job.payload.ownerRequested&&muted(blocked,job.key,job.payload.date,job.payload.periodKey)){await ledger.finish(job);message=null;}
 if(message&&['daily','month-end','month-end-correction'].includes(job.kind))await guardBackground(db,owner.id,job.kind);
 if(message){
 if(['daily','month-end','month-end-correction','requested_update'].includes(job.kind))await refreshBankForReport();
 owner=(await db.query('SELECT * FROM owners WHERE id=$1',[owner.id])).rows[0];
 const reportDate=job.kind==='requested_update'?job.payload.date:job.kind==='month-end'?new Date(Date.parse(job.payload.window.end)-86400000).toISOString().slice(0,10):job.kind==='month-end-correction'?job.payload.date:undefined;
 if(job.kind==='month-end-correction'){
  const previous=(await db.query('SELECT facts,version FROM finance_snapshots WHERE owner_id=$1 AND period_key=$2 ORDER BY version DESC LIMIT 1',[owner.id,job.payload.periodKey])).rows[0];
  if(previous){
   const previousKey=Number(previous.version)===1?job.payload.periodKey:job.payload.periodKey+':correction:'+previous.version;
   const delivery=(await db.query('SELECT state FROM outbox WHERE owner_id=$1 AND key=$2',[owner.id,previousKey])).rows[0];
   if(delivery?.state!=='sent'){
    await db.query("UPDATE jobs SET state='queued',due_at=now()+interval '15 minutes',lease_until=NULL,lease_token=NULL,attempts=GREATEST(0,attempts-1) WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running'",[owner.id,job.id,job.lease_token]);message=null;
   }
  }
  if(message){message='A material change to the closed month has already been verified. Write a nonempty, concise corrected monthly spending update for the supplied report date, using the latest facts and explaining any remaining uncertainty. Do not change records or invent the reason for the correction.';const current=(await buildFinancialContext({db,owner,reportDate})).facts;
   if(!previous||!materialReportChange(previous.facts,current,config.reportCorrectionThresholdCents)){await ledger.finish(job);message=null;}
  }
 }
 if(message&&job.kind==='inbound_text'&&config.codexConversationEnabled===true){const routed=await handleCodexConversation({db,owner,messageId:job.payload.messageId,message,auth});if(routed.handled){await ledger.finish(job);message=null;}}
 if(message){
 const {reply,bubbles,questionIds,intent,facts,reportContext,analysisRequest,sourceVersion}=await planReply({db,owner,auth,message,reportDate,refreshForReport:refreshBankForReport,conversationPhase:job.kind==='requested_update'?job.payload.phase||'daily':job.kind,requestedUpdate:job.kind==='requested_update'&&job.payload.ownerRequested===true,channelCapabilities:{operationalNotices:config.liveReplies===true,ownerRequestedCalls:config.ownerRequestedCalls,automaticCalls:config.liveCalls,callsTemporarilyPaused:config.callsTemporarilyPaused===true,remindersEnabled:config.remindersEnabled===true}});
 if(['inbound_text','requested_update'].includes(job.kind)){
 owner=(await db.query('SELECT * FROM owners WHERE id=$1',[owner.id])).rows[0];if(Number(owner.version)!==sourceVersion)throw Error('stale_version');
 const committed=await commitReply({db,ledger,owner,messageId:job.payload.messageId,key:'reply:'+job.key,reply,bubbles,questionIds,intent,reportContext,analysisRequest});
 if(committed?.saved&&['close_purpose_question','answer_question','annotate_transaction','annotate_transactions','acknowledge_event','acknowledge_events','save_cash_flow','delete_cash_flow','confirm_cash_flow_coverage','confirm_available_balance','confirm_cash_flow_basis','save_reimbursement_rule','save_owner_guideline','save_routine_rule','revoke_rule','create_reminder','cancel_reminder'].includes(intent?.type)){
  try{await refreshCommittedTextReply({db,auth,ownerId:owner.id,messageId:job.payload.messageId,message,intent,channelCapabilities:{operationalNotices:config.liveReplies===true,ownerRequestedCalls:config.ownerRequestedCalls,automaticCalls:config.liveCalls,callsTemporarilyPaused:config.callsTemporarilyPaused===true,remindersEnabled:config.remindersEnabled===true}});}
  catch{console.log(JSON.stringify({committedTextReceiptPreserved:true}));}
 }

 }
 else {const persisted=await persistReport(db,{owner:owner.id,key:job.payload.periodKey||job.key,facts,bubbles,materialCorrectionCents:job.kind==='month-end-correction'?config.reportCorrectionThresholdCents:null,now:new Date().toISOString(),currentDate:localDate(new Date()),jobDate:job.payload.date,aiAvailable:true,expectedVersion:Number(owner.version)});
 if(persisted.held){
  await db.query("UPDATE jobs SET state='queued',due_at=now()+interval '15 minutes',lease_until=NULL,lease_token=NULL,attempts=GREATEST(0,attempts-1) WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running'",[owner.id,job.id,job.lease_token]);
 }
 }
 await ledger.finish(job);
 }
 }
 }
 if(!job)try{await tickFollowups({db,owner,auth,config});}catch(error){console.log(JSON.stringify({followupHeld:error.code||'review_failed'}));}
 const transport={send:async({payload})=>{
 if(!Array.isArray(payload.bubbles)||!payload.bubbles.length)throw Error('unrendered_payload');
 const started=Date.now();const {stdout}=await run('/usr/local/bin/linq',['messages','send',chat,'--message',payload.bubbles.join('\n\n'),'--json'],{timeout:60000,maxBuffer:1024*1024});console.log(JSON.stringify({transportMs:Date.now()-started}));const data=JSON.parse(stdout);return{id:data.message?.id||data.id};
 }};
 const delivery=await deliverOne(db,transport,{enabled:config.liveReplies,keyPatterns:['follow:%','reply:%','ack:%','setup:%','operational:%',...((config.remindersEnabled===true||config.reminderAcceptanceIds?.length)?['reminder:%']:[]),...(config.scheduledReports?['daily:%','month-end:%']:[]),...(config.alertPolicy?.enabled?['alert:text:%']:[])],beforeSend:async row=>{
  const routine=row.payload.follow||row.payload.reportContext&&!row.payload.reportContext.ownerRequested||/^(daily|month-end):/.test(row.key);
  if(routine&&muted(await exclusions(db,row.owner_id),row.key,row.payload.reportContext?.date,...row.payload.bubbles))return {allowed:false,cancel:true,reason:'muted_period'};
  if(routine||row.payload.operational||row.payload.codexAttention){
   const instant=new Date().toISOString(),quiet=alertQuietTime(instant,config.alertPolicy);
   if(quiet.quiet){
    const next=routine?evening(instant):row.payload.codexAttention?new Date(Date.parse(quiet.nextAllowedAt)+2*3600000).toISOString():quiet.nextAllowedAt;
    row.payload.notBefore=next;
    await db.query("UPDATE outbox SET payload=payload||jsonb_build_object('notBefore',$3::text) WHERE owner_id=$1 AND id=$2",[row.owner_id,row.id,next]);
    return {allowed:false,reason:'quiet_hours'};
   }
  }
  if(row.key.startsWith('operational:model:recovery:')&&(await db.query("SELECT 1 FROM messages WHERE owner_id=$1 AND direction='outbound' AND provider_key LIKE 'outbound:reply:%' AND created_at>to_timestamp($2::double precision/1000) LIMIT 1",[row.owner_id,row.key.split(':').at(-1)])).rows.length)return {allowed:false,cancel:true,reason:'reply_recovered'};
  if(row.payload.follow)return followGuard(db,row.owner_id,row.payload.follow);
  if(row.payload.reportContext?.phase==='daily'&&!row.payload.reportContext.ownerRequested&&row.payload.reportContext.date!==localDate(new Date()))return{allowed:false,cancel:true,reason:'expired_daily'};
  const reportGuard=await guardReportVersion(db,row);if(!reportGuard.allowed)return reportGuard;
  if(row.payload.reportContext&&!row.payload.reportContext.ownerRequested&&alertQuietTime(new Date().toISOString(),(await runtimeConfig()).alertPolicy).quiet)return{allowed:false,reason:'quiet_hours'};
  if(row.payload.operational){
   const quiet=alertQuietTime(new Date().toISOString(),(await runtimeConfig()).alertPolicy);
   return {allowed:!quiet.quiet,reason:quiet.quiet?'quiet_hours':null};
  }
  if(row.key==='setup:inactivity-delivery-check'){
   if(alertQuietTime(new Date().toISOString(),(await runtimeConfig()).alertPolicy).quiet)return {allowed:false,reason:'quiet_hours'};
   const probe=(await db.query("SELECT payload FROM jobs WHERE owner_id=$1 AND kind='delivery_probe' ORDER BY due_at DESC LIMIT 1",[row.owner_id])).rows[0];
   if(!probe||Date.now()>Date.parse(probe.payload.expiresAt))return {allowed:false,cancel:true,reason:'expired_inactivity_test'};
   const last=(await db.query("SELECT max(created_at) AS at FROM messages WHERE owner_id=$1 AND channel='text'",[row.owner_id])).rows[0].at;
   if(!last||Date.now()-Date.parse(last)<24*3600000)return {allowed:false,reason:'inactivity_not_complete'};
  }
  if(row.key.startsWith('daily:')||row.key.startsWith('month-end:')){
  if(row.key.startsWith('daily:')&&row.key.slice(6)!==localDate(new Date()))return {allowed:false,cancel:true,reason:'expired_daily'};
   const quiet=alertQuietTime(new Date().toISOString(),(await runtimeConfig()).alertPolicy);
   if(quiet.quiet)return {allowed:false,reason:'quiet_hours'};
  }
  if(row.payload.reminderId){
   const current=await runtimeConfig();
   if(!current.remindersEnabled&&row.payload.reminderId!==current.reminderAcceptanceIds?.[0])return {allowed:false,reason:'reminder_gate_pending'};
   const reminder=(await db.query("SELECT state FROM jobs WHERE owner_id=$1 AND id=$2 AND kind='reminder'",[row.owner_id,row.payload.reminderId])).rows[0];
   if(!reminder||reminder.state==='cancelled')return {allowed:false,cancel:true,reason:'cancelled_reminder'};
   const quiet=alertQuietTime(new Date().toISOString(),(await runtimeConfig()).alertPolicy);
   return {allowed:!quiet.quiet,reason:quiet.quiet?'quiet_hours':null};
  }
  if(!row.payload.alert)return {allowed:true};
  const currentConfig=await runtimeConfig(),currentOwner=(await db.query('SELECT * FROM owners WHERE id=$1',[row.owner_id])).rows[0];
  const {facts,transactions,context}=await buildFinancialContext({db,owner:currentOwner});
  return checkAlertTextDelivery(db,{row,owner:currentOwner,policy:currentConfig.alertPolicy,transactions,forecasts:context.cashFlow.accounts,sourceFresh:alertSourceFresh(facts)});
 }});if(!delivery.empty)console.log(JSON.stringify(delivery));
}catch(e){
 let failure={code:workerFailureCode(e),retryable:false};
 try{failure=await recoverWorkerConflict(db,{job:activeJob,error:e});}catch{}
 console.log(JSON.stringify({held:true,error:failure.code,retryable:failure.retryable}));
 if(!failure.retryable)process.exitCode=1;
}finally{await lock.query('SELECT pg_advisory_unlock(719342)');lock.release();await pool.end();}
