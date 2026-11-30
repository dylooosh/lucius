import{randomUUID}from'node:crypto';
// Launch authorization is private operator configuration. No conversational
// intent can alter this grant or the activation record.
export function launchReadiness({config,owner,probe,receipt,sourceFresh,now=new Date().toISOString()}){
 const grant=config.launchCoordinator;
 if(grant?.ownerApproved!==true||typeof grant.authorizationId!=='string'||!grant.authorizationId)return {ready:false,reason:'launch_not_authorized'};
 if(grant.conversationAccepted!==true)return {ready:false,reason:'conversation_acceptance_pending'};
 if(!sourceFresh||owner.settings.accountCoverageConfirmed!==true)return {ready:false,reason:'bank_coverage_not_current'};
 if(probe?.state!=='sent'||!['delivered','read'].includes(receipt?.stage))return {ready:false,reason:grant.deliveryAcceptance==='verified_device_delivery'?'device_delivery_pending':'inactivity_delivery_pending'};
 const acceptedAt=receipt.delivered_at||receipt.read_at;
 if(!acceptedAt||!Number.isFinite(Date.parse(acceptedAt))||Date.parse(acceptedAt)>Date.parse(now))return {ready:false,reason:'invalid_delivery_evidence'};
 return {ready:true,authorizationId:grant.authorizationId,activatedAt:new Date(now).toISOString()};
}
export async function coordinateLaunch(db,{config,owner,sourceFresh,now=new Date().toISOString()}){
 if(config.launchCoordinator?.ownerApproved!==true)return {ready:false,reason:'launch_not_authorized'};
 return db.transaction(async tx=>{
  const current=(await tx.query('SELECT * FROM owners WHERE id=$1 FOR UPDATE',[owner.id])).rows[0];
  if(Number(current.version)!==Number(owner.version))return {ready:false,reason:'source_version_changed'};
  if(current.settings.automaticLaunch?.authorizationId===config.launchCoordinator.authorizationId)return {ready:true,alreadyActivated:true};
  const evidenceKey=config.launchCoordinator.deliveryAcceptance==='verified_device_delivery'&&config.launchCoordinator.inactivityTestDeferred===true?config.launchCoordinator.deliveryEvidenceKey:'setup:inactivity-delivery-check';
  if(typeof evidenceKey!=='string'||!evidenceKey)return {ready:false,reason:'missing_delivery_evidence_key'};
  const probe=(await tx.query("SELECT state,provider_id FROM outbox WHERE owner_id=$1 AND key=$2 AND channel='text'",[owner.id,evidenceKey])).rows[0];
  const receipt=probe?.provider_id?(await tx.query('SELECT * FROM message_delivery WHERE owner_id=$1 AND provider_id=$2',[owner.id,probe.provider_id])).rows[0]:null;
  const result=launchReadiness({config,owner:current,probe,receipt,sourceFresh,now});
  if(!result.ready)return result;
  const activation={authorizationId:result.authorizationId,activatedAt:result.activatedAt,deliveryEvidenceKey:evidenceKey,inactivityDeliveryVerified:evidenceKey==='setup:inactivity-delivery-check'};
  await tx.query("UPDATE owners SET settings=jsonb_set(settings,'{automaticLaunch}',$2::jsonb),version=version+1 WHERE id=$1",[owner.id,JSON.stringify(activation)]);
  await tx.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'automatic_financial_launch',$3,$4)",[randomUUID(),owner.id,result.authorizationId,{...activation,remindersEnabled:false}]);
  return {...result,activated:true};
 });
}
export function applyAutomaticLaunch(config,activation,reminderGate=null){
 const grant=config.launchCoordinator;
 if(grant?.ownerApproved!==true||activation?.authorizationId!==grant.authorizationId||!Number.isFinite(Date.parse(activation.activatedAt)))return config;
 const matchingReminderGate=grant.finalReminderAcceptance===true&&reminderGate?.authorizationId===grant.authorizationId&&reminderGate.status!=='failed'&&(reminderGate.status==='passed'||!reminderGate.expiresAt||Date.parse(reminderGate.expiresAt)>Date.now());
 return {...config,remindersEnabled:matchingReminderGate&&reminderGate.status==='passed',reminderAcceptanceIds:matchingReminderGate?[reminderGate.deliveryId,reminderGate.cancelId].filter(Boolean):[],scheduledReports:grant.enableScheduledReports===true,liveCalls:true,alertPolicy:{...config.alertPolicy,enabled:true,activatedAt:activation.activatedAt}};
}
